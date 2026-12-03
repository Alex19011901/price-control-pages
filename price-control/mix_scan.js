'use strict';
// Read-only, all-supplier DocsInBox Mix scan. Keeps only the 30 selected product families.
// Incremental updates re-read 45 days and retain earlier verified matches.
const {chromium}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
const {classify,PRODUCTS,iso,round2,norm}=require('./mix_catalog');
const AUTH=process.env.DOCSINBOX_STORAGE_STATE;
const OUT=process.argv[2]||path.join(__dirname,'mix_receipts.json');
const MIN_DATE='2026-01-01';
const RECHECK_DAYS=45;
const CATALOG_REVISION=8; // Backfill mascarpone as display-only; keep all old index products unchanged.
const WORKERS=5;
if(!AUTH||!fs.existsSync(AUTH))throw new Error('DOCSINBOX_AUTH_MISSING');
const old=fs.existsSync(OUT)?JSON.parse(fs.readFileSync(OUT,'utf8')):null;
function pastDays(isoDate,days){
  return new Date(Date.parse(isoDate+'T12:00:00Z')-days*86400000).toISOString().slice(0,10);
}
const MASCARPONE_BACKFILL=old?.catalogRevision===7;
const START=(old?.catalogRevision===CATALOG_REVISION&&old?.lastSupplyIso)?([MIN_DATE,pastDays(old.lastSupplyIso,RECHECK_DAYS)].sort().at(-1)):MIN_DATE;
const PROTECTED_BEFORE=MASCARPONE_BACKFILL?'2026-11-28':START;
const AUDIT_FROM='2026-11-28';
function versionOrder(a,b){
  const av=Number.isFinite(a.version)?a.version:-1;
  const bv=Number.isFinite(b.version)?b.version:-1;
  return av-bv || String(a.publicId||'').localeCompare(String(b.publicId||''));
}
function clean(s){return String(s??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();}
function num(s){
  const t=clean(s).replace(/\s/g,'').replace(',','.').replace(/[^\d.-]/g,'');
  const x=Number(t);
  return t&&Number.isFinite(x)?x:null;
}
(async()=>{
  const browser=await chromium.launch({
    headless:true,
    ...(process.env.MIX_CHROME_EXECUTABLE?{executablePath:process.env.MIX_CHROME_EXECUTABLE}:{})
  });
  const context=await browser.newContext({storageState:AUTH});
  try{
    const seed=await context.newPage();
    await seed.goto('https://dxbx.ru/fe/supplies?offset=0',{waitUntil:'domcontentloaded',timeout:60000});
    const listing=await seed.evaluate(async({startIso,auditFrom})=>{
      const toIso=s=>{const m=String(s||'').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);return m?m[3]+'-'+m[2]+'-'+m[1]:'';};
      const out=[],pageKeys=new Set(),recentDates={};
      let offset=0,pages=0,shortPages=0,finished=false,olderBeforeRecent=0,oldSeen=false;
      let lastSignature=null,maxPageSize=0,tailProbes=0,uniqueSupplies=0;
      for(let pageNo=0;pageNo<1000;pageNo++){
        const response=await fetch('/api/front/supplies?offset='+offset,{credentials:'include'});
        if(!response.ok)throw new Error('MIX_SUPPLIES_HTTP_'+response.status);
        const json=await response.json(),rows=json.data;
        if(!Array.isArray(rows))throw Error('MIX_SUPPLIES_INVALID_SHAPE');
        if(!rows.length){finished=true;break;}
        const sig=JSON.stringify(rows.map(r=>[r.number,r.date,r.supplier?.name,(r.invoices||[]).map(i=>[i.number,i.publicId])]));
        if(pageKeys.has(sig)){
          // DocsInBox can repeat the last short page for several offsets.
          // Probe only an identical adjacent tail whose dates are all outside
          // this refresh. Require an actual empty page before publishing.
          const archivedTail=rows.every(r=>{const day=toIso(r.date);return day && day<startIso;});
          if(sig!==lastSignature || rows.length>=maxPageSize || !archivedTail || tailProbes>=64){
            throw Error('MIX_SUPPLIES_REPEATED_PAGE offset='+offset);
          }
          tailProbes++;offset++;continue;
        }
        if(tailProbes)throw Error('MIX_SUPPLIES_DATA_AFTER_REPEATED_TAIL offset='+offset);
        pageKeys.add(sig);lastSignature=sig;maxPageSize=Math.max(maxPageSize,rows.length);
        uniqueSupplies+=rows.length;pages++;if(rows.length<10)shortPages++;
        for(const row of rows){
          const day=toIso(row.date);
          if(!day)throw Error('MIX_SUPPLIES_INVALID_DATE');
          if(day<auditFrom)oldSeen=true;
          else{recentDates[day]=(recentDates[day]||0)+1;if(oldSeen)olderBeforeRecent++;}
          if(day>=startIso)out.push(row);
        }
        // Do not infer the final page from its length or stop just because
        // supply dates temporarily become older. Read until an empty page.
        offset+=rows.length;
      }
      if(!finished)throw Error('MIX_SUPPLIES_PAGINATION_LIMIT');
      return {supplies:out.map(s=>({date:s.date,supplier:String(s.supplier?.name||'').replace(/\s+/g,' ').trim()||'Не указан',
        number:s.number||'',invoices:(s.invoices||[]).map(i=>({number:i.number||'',link:i.link||'',publicId:i.publicId||''}))})),
        diagnostics:{pages,scannedSupplies:uniqueSupplies,shortPages,olderBeforeRecent,recentDates,tailProbes}};
    },{startIso:START,auditFrom:AUDIT_FROM});
    const supplies=listing.supplies;
    console.log('MIX_PAGINATION_VERIFIED '+JSON.stringify(listing.diagnostics));
    await seed.close();
    const tasks=[];
    for(const supply of supplies){
      for(const invoice of supply.invoices){
        if(!invoice.link)throw new Error('MIX_INVOICE_LINK_MISSING:'+invoice.number);
        tasks.push({supply,invoice});
      }
    }
    console.log('MIX_SCAN start='+START+' supplies='+supplies.length+' invoices='+tasks.length);
    const docs=[],errors=[],nonItemDocs=[];
    let next=0,scanned=0;
    async function parse(page,task){
      const {supply,invoice}=task;
      const link=String(invoice.link||'');
      if(!/^https:\/\/dxbx\.ru\//i.test(link)&&!link.startsWith('/'))throw new Error('MIX_UNTRUSTED_INVOICE_LINK');
      await page.goto(link.startsWith('/')?'https://dxbx.ru'+link:link,{waitUntil:'domcontentloaded',timeout:60000});
      await page.waitForFunction(()=>{
        const c=s=>String(s||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
        const table=[...document.querySelectorAll('table')].find(t=>{
          const heads=[...t.querySelectorAll('th')].map(x=>c(x.textContent));
          return heads.includes('Сумма')&&heads.includes('Кол.')&&heads.some(x=>/Номенклатура/i.test(x));
        });
        return table&&[...table.querySelectorAll('tr')].some(tr=>tr.querySelectorAll(':scope > td').length>=5);
      },undefined,{timeout:30000});
      const detail=await page.evaluate(()=>{
        const c=s=>String(s??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
        const n=s=>{const v=c(s).replace(/\s/g,'').replace(',','.').replace(/[^\d.-]/g,'');return v&&Number.isFinite(Number(v))?Number(v):null;};
        const title=c([...document.querySelectorAll('h1,h2,h3,h4')].find(x=>/Накладная №/i.test(c(x.textContent)))?.textContent);
        const table=[...document.querySelectorAll('table')].find(t=>{
          const h=[...t.querySelectorAll('th')].map(x=>c(x.textContent));
          return h.includes('Сумма')&&h.includes('Кол.')&&h.some(x=>/Номенклатура/i.test(x));
        });
        const rows=[];
        for(const tr of table.querySelectorAll('tr')){
          const td=[...tr.querySelectorAll(':scope > td')];
          if(td.length<5)continue;
          const line=n(td[0].textContent),sum=n(td[1].textContent),qty=n(td[2].textContent),unit=c(td[3].textContent),name=c(td[4].textContent);
          if(line==null||sum==null||qty==null||!unit||!name)continue;
          rows.push({line,name,unit,qty,sum});
        }
        return{title,rows};
      });
      if(!detail.rows.length)throw new Error('MIX_NO_INVOICE_ROWS');
      const version=detail.title.match(/\(вер\.(\d+)\)/i);
      const items=[];
      for(const row of detail.rows){
        const match=classify(row.name);
        if(!match)continue;
        items.push({...row,productId:match.id});
      }
      const sourceDate=detail.title.match(/(?:^|\s)от\s+(\d{2}\.\d{2}\.\d{4})/i)?.[1]||null;
      if(iso(supply.date)>=AUDIT_FROM||(sourceDate&&iso(sourceDate)>=AUDIT_FROM)){
        console.log('MIX_RECEIPT_AUDIT '+JSON.stringify({date:supply.date,sourceDate,supplier:supply.supplier,invoice:invoice.number||supply.number,version:version?Number(version[1]):-1,rows:detail.rows.length,selected:items.map(x=>({name:x.name,id:x.productId,qty:x.qty,unit:x.unit,sum:x.sum})),notSelected:detail.rows.length-items.length}));
      }
      docs.push({
        date:supply.date,supplier:supply.supplier,
        invoice:invoice.number||supply.number,version:version?Number(version[1]):-1,
        publicId:invoice.publicId,items
      });
    }
    async function worker(no){
      const page=await context.newPage();
      while(true){
        const i=next++;if(i>=tasks.length)break;
        const task=tasks[i];let error=null;
        for(let attempt=0;attempt<2;attempt++){
          try{await parse(page,task);error=null;break;}
          catch(err){error=err;if(attempt===0)await page.waitForTimeout(400);}
        }
        if(error){
          const reason=String(error.message||error).slice(0,150);
          const item={date:task.supply.date,supplier:task.supply.supplier,invoice:task.invoice.number,error:reason};
          // Utility/service documents can have no product-table rows. Log
          // separately; never treat them as food deliveries or fabricate lines.
          if(reason==='MIX_NO_INVOICE_ROWS')nonItemDocs.push(item);
          else errors.push(item);
        }
        scanned++;
        if(scanned%100===0||scanned===tasks.length)console.log('MIX_SCAN_PROGRESS',scanned,'/',tasks.length,'errors',errors.length,'nonItemDocs',nonItemDocs.length);
      }
      await page.close();
    }
    await Promise.all(Array.from({length:Math.min(WORKERS,Math.max(1,tasks.length))},(_,i)=>worker(i+1)));
    if(errors.length)throw new Error('MIX_INVOICE_SCAN_ERRORS:'+errors.length+':'+JSON.stringify(errors.slice(0,3)));
    const newest=new Map();
    for(const d of docs){
      const key=norm(d.supplier)+'\u0000'+d.invoice+'\u0000'+d.date;
      const prev=newest.get(key);
      if(!prev||versionOrder(d,prev)>0)newest.set(key,d);
    }
    const fresh=[...newest.values()].filter(x=>x.items.length).map(d=>({
      date:d.date,supplier:d.supplier,invoice:d.invoice,version:d.version,
      items:d.items.map(x=>({line:x.line,productId:x.productId,name:x.name,unit:x.unit,qty:x.qty,sum:round2(x.sum)}))
    }));
    const unitForBackfill=u=>norm(u).replace(/\./g,'');
    const docKey=d=>[norm(d.supplier),d.invoice,d.date].join('\0');
    let preserved=(old?.invoices||[]).filter(d=>iso(d.date)<PROTECTED_BEFORE);
    let incoming=fresh.filter(d=>iso(d.date)>=PROTECTED_BEFORE);
    if(MASCARPONE_BACKFILL){
      const archive=new Map(preserved.map(d=>[docKey(d),d]));
      for(const d of fresh.filter(d=>iso(d.date)<PROTECTED_BEFORE)){
        const newItems=d.items.filter(i=>i.productId==='mascarpone');
        if(!newItems.length)continue;
        const k=docKey(d),prev=archive.get(k);
        if(prev){
          const existing=prev.items.filter(i=>i.productId==='mascarpone');
          if(existing.length){
            // Preserve the verified seeded rows, only accept the source if all
            // product lines, units, quantities and totals agree.
            const sig=items=>JSON.stringify(items.map(i=>[i.name,unitForBackfill(i.unit),i.qty,round2(i.sum)]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
            if(sig(existing)!==sig(newItems))throw Error('MASCARPONE_SOURCE_MISMATCH '+d.invoice);
          }else archive.set(k,{...prev,items:prev.items.concat(newItems)});
        }else archive.set(k,{...d,items:newItems});
      }
      preserved=[...archive.values()];
      const foundKeys=new Set(incoming.map(docKey));
      const canonical=d=>{
        const n=norm(d.supplier).includes('айш гарден')?String(d.invoice).toLowerCase().replace(/^утаг0*/,''):String(d.invoice);
        return [norm(d.supplier),d.date,n].join('\0');
      };
      const foundCanonical=new Set(incoming.map(canonical));
      for(const d of old.invoices.filter(d=>iso(d.date)>=PROTECTED_BEFORE)){
        if(!foundKeys.has(docKey(d))&&!foundCanonical.has(canonical(d)))throw Error('MIX_PREVIOUS_RECENT_RECEIPT_NOT_FOUND '+d.invoice);
      }
    }
    const invoices=preserved.concat(incoming).sort((a,b)=>iso(a.date).localeCompare(iso(b.date))||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
    const keys=invoices.map(d=>norm(d.supplier)+'\0'+d.invoice+'\0'+d.date);
    if(keys.length!==new Set(keys).size)throw new Error('MIX_DUPLICATE_INVOICE');
    const lastSupplyIso=supplies.map(s=>iso(s.date)).filter(Boolean).sort().at(-1)||old?.lastSupplyIso||START;
    const payload={
      schemaVersion:1,catalogRevision:CATALOG_REVISION,generatedAt:new Date().toISOString(),from:MIN_DATE,
      scanStart:START,lastSupplyIso,
      products:PRODUCTS.length,suppliesScanned:supplies.length,invoicesScanned:scanned,
      invoiceErrors:0,nonItemDocuments:nonItemDocs.length,
      nonItemSuppliers:[...new Set(nonItemDocs.map(x=>x.supplier))].sort((a,b)=>a.localeCompare(b,'ru')),
      matchedInvoices:invoices.length,
      invoices
    };
    fs.writeFileSync(OUT,JSON.stringify(payload,null,2)+'\n');
    console.log('MIX_SCAN_OK',JSON.stringify({scanStart:START,protectedBefore:PROTECTED_BEFORE,mascarponeBackfill:MASCARPONE_BACKFILL,lastSupplyIso,matchedInvoices:invoices.length,items:invoices.reduce((n,d)=>n+d.items.length,0),suppliers:new Set(invoices.map(d=>d.supplier)).size,nonItemDocs:nonItemDocs.length,nonItemSuppliers:[...new Set(nonItemDocs.map(x=>x.supplier))]}));
  }finally{
    await context.close();
    await browser.close();
  }
})().catch(e=>{console.error(e.stack||String(e));process.exit(1);});
