'use strict';
// Read-only, all-supplier fresh-produce scan; never changes Mix data or its index.
// Preserve audited November history; refresh later receipts and append verified overlaps.
const {chromium}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
const {classify,PRODUCTS,iso,round2,norm}=require('./produce-core');
const {factSignature,dedupeExactGlobal,assertUniqueAish}=require('./actual_invoice_rows');
const {isEgaisRepresentation,selectRegistry,readFoodActual,isDryPepper}=require('./food_scope');
const {readRegistry,Reconciliation,readIdentity,openRegistryReceipt,verifyPriorCoverage,activeStart}=require('./invoice_registry');
const AUTH=process.env.DOCSINBOX_STORAGE_STATE;
const OUT=process.argv[2]||path.join(__dirname,'produce_receipts.json');
const MIN_DATE='2026-01-01';
const RECHECK_DAYS=45;
const AUDIT_START='2026-12-11';
const ARCHIVE_THROUGH='2026-12-03';
const CATALOG_REVISION=1; // Separate fresh-produce catalog.
const WORKERS=5;
if(!AUTH||!fs.existsSync(AUTH))throw new Error('DOCSINBOX_AUTH_MISSING');
const old=fs.existsSync(OUT)?JSON.parse(fs.readFileSync(OUT,'utf8')):null;
function pastDays(isoDate,days){
  return new Date(Date.parse(isoDate+'T12:00:00Z')-days*86400000).toISOString().slice(0,10);
}
if(!old||old.catalogRevision!==CATALOG_REVISION)throw Error('PRODUCE_ARCHIVE_MIGRATION_REQUIRED');
const START=activeStart(AUDIT_START,RECHECK_DAYS);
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
        if(!response.ok)throw new Error('PRODUCE_SUPPLIES_HTTP_'+response.status);
        const json=await response.json(),rows=json.data;
        if(!Array.isArray(rows))throw Error('PRODUCE_SUPPLIES_INVALID_SHAPE');
        if(!rows.length){finished=true;break;}
        const sig=JSON.stringify(rows.map(r=>[r.number,r.date,r.supplier?.name,(r.invoices||[]).map(i=>[i.number,i.publicId])]));
        if(pageKeys.has(sig)){
          // DocsInBox can repeat the last short page for several offsets.
          // Probe only an identical adjacent tail whose dates are all outside
          // this refresh. Require an actual empty page before publishing.
          const archivedTail=rows.every(r=>{const day=toIso(r.date);return day && day<startIso;});
          if(sig!==lastSignature || rows.length>=maxPageSize || !archivedTail || tailProbes>=64){
            throw Error('PRODUCE_SUPPLIES_REPEATED_PAGE offset='+offset);
          }
          tailProbes++;offset++;continue;
        }
        if(tailProbes)throw Error('PRODUCE_SUPPLIES_DATA_AFTER_REPEATED_TAIL offset='+offset);
        pageKeys.add(sig);lastSignature=sig;maxPageSize=Math.max(maxPageSize,rows.length);
        uniqueSupplies+=rows.length;pages++;if(rows.length<10)shortPages++;
        for(const row of rows){
          const day=toIso(row.date);
          if(!day)throw Error('PRODUCE_SUPPLIES_INVALID_DATE');
          if(day<auditFrom)oldSeen=true;
          else{recentDates[day]=(recentDates[day]||0)+1;if(oldSeen)olderBeforeRecent++;}
          if(day>=startIso)out.push(row);
        }
        // Do not infer the final page from its length or stop just because
        // supply dates temporarily become older. Read until an empty page.
        offset+=rows.length;
      }
      if(!finished)throw Error('PRODUCE_SUPPLIES_PAGINATION_LIMIT');
      return {supplies:out.map(s=>({date:s.date,supplier:String(s.supplier?.name||'').replace(/\s+/g,' ').trim()||'Не указан',
        number:s.number||'',invoices:(s.invoices||[]).map(i=>({number:i.number||'',link:i.link||'',publicId:i.publicId||''}))})),
        diagnostics:{pages,scannedSupplies:uniqueSupplies,shortPages,olderBeforeRecent,recentDates,tailProbes}};
    },{startIso:START,auditFrom:AUDIT_START});
    const supplies=listing.supplies;
    const registry=await readRegistry(context,START);
    const scopedRegistry=selectRegistry(registry.rows);
    const reconciliation=new Reconciliation(scopedRegistry,START);
    let excludedEgaisBeta=0;
    const excludedEgaisRegistry=registry.rows.filter(r=>r.iso>=START&&isEgaisRepresentation(r.number)).length;
    const excludedAlcoholDocs=new Set();
    console.log('PRODUCE_PAGINATION_VERIFIED '+JSON.stringify(listing.diagnostics));
    await seed.close();
    const tasks=[];
    for(const supply of supplies){
      for(const invoice of supply.invoices){
        if(isEgaisRepresentation(invoice.number)){excludedEgaisBeta++;continue;}
        if(!invoice.link)throw new Error('PRODUCE_INVOICE_LINK_MISSING:'+invoice.number);
        tasks.push({supply,invoice});
      }
    }
    console.log('PRODUCE_SCAN start='+START+' supplies='+supplies.length+' invoices='+tasks.length);
    const docs=[],errors=[],nonItemDocs=[];
    let next=0,scanned=0;
    async function parse(page,task){
      const {supply,invoice}=task;
      const link=String(invoice.link||'');
      if(task.registryId){await openRegistryReceipt(page,task);}
      else{
      const url=new URL(link,'https://dxbx.ru');
      if(url.origin!=='https://dxbx.ru')throw new Error('PRODUCE_UNTRUSTED_INVOICE_LINK');
      await page.goto('about:blank');
      await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:60000});
      await page.waitForFunction(()=>{
        const c=s=>String(s||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
        const table=[...document.querySelectorAll('table')].find(t=>{
          const heads=[...t.querySelectorAll('th')].map(x=>c(x.textContent));
          return heads.includes('Сумма')&&heads.includes('Кол.')&&heads.some(x=>/Номенклатура/i.test(x));
        });
        return table&&[...table.querySelectorAll('tr')].some(tr=>tr.querySelectorAll(':scope > td').length>=5);
      },undefined,{timeout:30000});
      }
      const identity=await readIdentity(page);
      const result=await readFoodActual(page,task,identity,reconciliation);
      const {detail,foodRows,excludedAlcoholRows}=result;
      if(result.alcoholOnly){
        if(task.registryId)reconciliation.noteLegacy(task,detail,identity);
        else if(!reconciliation.noteBeta(supply,invoice,detail,identity))return;
        excludedAlcoholDocs.add([supply.date,norm(supply.supplier),invoice.number||supply.number].join('\0'));
        return;
      }
      if(detail.rows.length+detail.excluded.length!==detail.originalCount)throw Error('FACT_ROW_COVERAGE_INCOMPLETE');
      if(!detail.originalCount)throw new Error('PRODUCE_NO_INVOICE_ROWS');
      const version=detail.title.match(/\(вер\.(\d+)\)/i);
      const items=[];
      for(const row of foodRows){
        if(isDryPepper(row.name))continue;
        const match=classify(row.name);
        if(!match)continue;
        items.push({...row,productId:match.id});
      }
      if(task.registryId)reconciliation.noteLegacy(task,detail,identity);
      else if(!reconciliation.noteBeta(supply,invoice,detail,identity))return;
      docs.push({
        date:supply.date,supplier:supply.supplier,
        invoice:invoice.number||supply.number,version:version?Number(version[1]):-1,
        publicId:invoice.publicId,factSignature:factSignature(foodRows),items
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
          if(reason==='PRODUCE_NO_INVOICE_ROWS')nonItemDocs.push(item);
          else errors.push(item);
        }
        scanned++;
        if(scanned%100===0||scanned===tasks.length)console.log('PRODUCE_SCAN_PROGRESS',scanned,'/',tasks.length,'errors',errors.length,'nonItemDocs',nonItemDocs.length);
      }
      await page.close();
    }
    await Promise.all(Array.from({length:Math.min(WORKERS,Math.max(1,tasks.length))},(_,i)=>worker(i+1)));
    if(errors.length)throw Error('PRODUCE_BETA_SCAN_ERRORS:'+errors.length+':'+JSON.stringify(errors.slice(0,3)));
    const supplements=reconciliation.missingTasks();
    console.log('PRODUCE_REGISTRY_SUPPLEMENTS '+JSON.stringify(supplements.map(t=>({date:t.supply.date,supplier:t.supply.supplier,invoice:t.invoice.number}))));
    const betaCount=tasks.length;
    if(supplements.length){
      tasks.push(...supplements);
      next=betaCount;
      await Promise.all(Array.from({length:Math.min(WORKERS,supplements.length)},(_,i)=>worker(i+1)));
    }
    if(errors.length)throw new Error('PRODUCE_INVOICE_SCAN_ERRORS:'+errors.length+':'+JSON.stringify(errors.slice(0,3)));
    const registryVerification=reconciliation.verify();
    const foodScope={excludedEgaisBeta,excludedEgaisRegistry,excludedAlcoholOnlyDocuments:excludedAlcoholDocs.size};
    console.log('PRODUCE_FOOD_SCOPE_VERIFIED '+JSON.stringify(foodScope));
    verifyPriorCoverage(old,docs,START);
    const newest=new Map();
    for(const d of docs){
      const key=norm(d.supplier)+'\u0000'+d.invoice+'\u0000'+d.date;
      const prev=newest.get(key);
      if(prev&&d.version===prev.version&&d.factSignature!==prev.factSignature)throw Error('SAME_VERSION_FACTS_CONFLICT:'+d.invoice);
      if(!prev||versionOrder(d,prev)>0)newest.set(key,d);
    }
    const fresh=dedupeExactGlobal([...newest.values()]).filter(x=>x.items.length).map(d=>({
      date:d.date,supplier:d.supplier,invoice:d.invoice,version:d.version,
      items:d.items.map(x=>({line:x.line,productId:x.productId,name:x.name,unit:x.unit,qty:x.qty,sum:round2(x.sum)}))
    }));
    const receiptKey=d=>norm(d.supplier)+'\u0000'+d.invoice+'\u0000'+d.date;
    const protectedDocs=old.invoices.filter(d=>iso(d.date)<START);
    const merged=new Map(protectedDocs.map(d=>[receiptKey(d),d]));
    if(merged.size!==protectedDocs.length)throw Error('PRODUCE_DUPLICATE_ARCHIVED_INVOICE');
    for(const d of fresh){
      const key=receiptKey(d), previous=merged.get(key), day=iso(d.date);
      if(!day)throw Error('PRODUCE_INVALID_INVOICE_DATE');
      if(!previous || (day>=START && versionOrder(d,previous)>=0))merged.set(key,d);
    }
    const invoices=[...merged.values()].sort((a,b)=>iso(a.date).localeCompare(iso(b.date))||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
    const keys=invoices.map(d=>norm(d.supplier)+'\0'+d.invoice+'\0'+d.date);
    if(keys.length!==new Set(keys).size)throw new Error('PRODUCE_DUPLICATE_INVOICE');
    const lastSupplyIso=[...supplies.map(s=>iso(s.date)),...supplements.map(t=>iso(t.supply.date)),old?.lastSupplyIso,START].filter(Boolean).sort().at(-1);
    assertUniqueAish(invoices);
    const payload={
      schemaVersion:1,catalogRevision:CATALOG_REVISION,generatedAt:new Date().toISOString(),from:MIN_DATE,
      scanStart:START,lastSupplyIso,
      products:PRODUCTS.length,suppliesScanned:supplies.length,invoicesScanned:scanned,
      registryVerification:{...registryVerification,...registry.diagnostics,supplementInvoices:supplements.length},
      quantitySource:'Приёмка: Кол. факт',foodScope,invoiceErrors:0,nonItemDocuments:nonItemDocs.length,
      nonItemSuppliers:[...new Set(nonItemDocs.map(x=>x.supplier))].sort((a,b)=>a.localeCompare(b,'ru')),
      matchedInvoices:invoices.length,
      invoices
    };
    fs.writeFileSync(OUT,JSON.stringify(payload,null,2)+'\n');
    console.log('PRODUCE_SCAN_OK',JSON.stringify({scanStart:START,lastSupplyIso,matchedInvoices:invoices.length,items:invoices.reduce((n,d)=>n+d.items.length,0),suppliers:new Set(invoices.map(d=>d.supplier)).size,nonItemDocs:nonItemDocs.length,nonItemSuppliers:[...new Set(nonItemDocs.map(x=>x.supplier))]}));
  }finally{
    await context.close();
    await browser.close();
  }
})().catch(e=>{console.error(e.stack||String(e));process.exit(1);});
