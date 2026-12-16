'use strict';
// Read-only, all-supplier DocsInBox Mix scan. Keeps only the 30 selected product families.
// Incremental updates re-read 45 days and retain earlier verified matches.
const {chromium}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
const {classify,PRODUCTS,iso,round2,norm}=require('./mix_catalog');
const {classify:classifyProduce}=require('./produce-core');
const {mergeOtherReceipts}=require('./other_products');
const {factSignature,dedupeExactGlobal,assertUniqueAish}=require('./actual_invoice_rows');
const {isEgaisRepresentation,selectRegistry,readFoodActual,isDryPepper}=require('./food_scope');
const {readRegistry,Reconciliation,readIdentity,openRegistryReceipt,verifyPriorCoverage,activeStart}=require('./invoice_registry');
const AUTH=process.env.DOCSINBOX_STORAGE_STATE;
const OUT=process.argv[2]||path.join(__dirname,'mix_receipts.json');
const MIN_DATE='2026-01-01';
const RECHECK_DAYS=45;
const CATALOG_REVISION=12; // Correct the verified December Knyaz Igor cheese classification.
const WORKERS=5;
if(!AUTH||!fs.existsSync(AUTH))throw new Error('DOCSINBOX_AUTH_MISSING');
const old=fs.existsSync(OUT)?JSON.parse(fs.readFileSync(OUT,'utf8')):null;
function pastDays(isoDate,days){
  return new Date(Date.parse(isoDate+'T12:00:00Z')-days*86400000).toISOString().slice(0,10);
}
if(old?.catalogRevision!==CATALOG_REVISION)throw Error('MIX_ARCHIVE_MIGRATION_REQUIRED');
const START=activeStart('2026-12-11',RECHECK_DAYS);
const PROTECTED_BEFORE=START;
const AUDIT_FROM='2026-11-28';
function versionOrder(a,b){
  const av=Number.isFinite(a.version)?a.version:-1;
  const bv=Number.isFinite(b.version)?b.version:-1;
  return av-bv || String(a.publicId||'').localeCompare(String(b.publicId||''));
}
// User-confirmed receipt: the accepted salmon row exists in v1 but is absent
// from v2. Retain the complete audited v1 ONLY for this exact invoice,
// with v2 recorded as the newer source. No merging of arbitrary old versions.
function selectConfirmedEcorReceipt(latest,docs,oldInvoices){
  const isTarget=d=>d.date==='04.12.2026'&&d.invoice==='ЭКУТ-066963'&&norm(d.supplier).includes('птк экор');
  if(!isTarget(latest))return latest;
  const isSalmon=x=>x.productId==='salmon_fillet'&&norm(x.name).endsWith('(ут-00012139)')&&norm(x.unit).replace(/\./g,'')==='кг'&&x.qty===19.16&&round2(x.sum)===40542.56;
  if(latest.items.some(isSalmon))return latest;
  if(latest.version!==2)throw Error('MIX_CONFIRMED_ECOR_REVIEW_REQUIRED: unexpected version');
  const signature=x=>JSON.stringify([x.productId,norm(x.name),norm(x.unit).replace(/\./g,''),x.qty,round2(x.sum)]);
  const other=latest.items.map(signature).sort();
  const candidates=[...docs,...oldInvoices].filter(d=>isTarget(d)&&d.version===1&&d.items.filter(isSalmon).length===1);
  const source=candidates.find(d=>d.items.length===6&&latest.items.length===5&&JSON.stringify(d.items.filter(x=>!isSalmon(x)).map(signature).sort())===JSON.stringify(other));
  if(!source)throw Error('MIX_CONFIRMED_ECOR_REVIEW_REQUIRED: accepted version no longer matches');
  return {...source,supplier:latest.supplier,latestSourceVersion:2,receiptConfirmation:'accepted_v1_user_confirmed_2026-12-07'};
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
    const registry=await readRegistry(context,START);
    const scopedRegistry=selectRegistry(registry.rows);
    const reconciliation=new Reconciliation(scopedRegistry,START);
    let excludedEgaisBeta=0;
    const excludedEgaisRegistry=registry.rows.filter(r=>r.iso>=START&&isEgaisRepresentation(r.number)).length;
    const excludedAlcoholDocs=new Set();
    console.log('MIX_PAGINATION_VERIFIED '+JSON.stringify(listing.diagnostics));
    await seed.close();
    const tasks=[];
    for(const supply of supplies){
      for(const invoice of supply.invoices){
        if(isEgaisRepresentation(invoice.number)){excludedEgaisBeta++;continue;}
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
      if(task.registryId){await openRegistryReceipt(page,task);}
      else{
      const url=new URL(link,'https://dxbx.ru');
      if(url.origin!=='https://dxbx.ru')throw new Error('MIX_UNTRUSTED_INVOICE_LINK');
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
      if(!detail.originalCount)throw new Error('MIX_NO_INVOICE_ROWS');
      const version=detail.title.match(/\(вер\.(\d+)\)/i);
      const items=[];
      for(const row of foodRows){
        const match=classify(row.name);
        if(!match)continue;
        items.push({...row,productId:match.id});
      }
      const sourceDate=detail.title.match(/(?:^|\s)от\s+(\d{2}\.\d{2}\.\d{4})/i)?.[1]||null;
      if(iso(supply.date)>=AUDIT_FROM||(sourceDate&&iso(sourceDate)>=AUDIT_FROM)){
        console.log('MIX_RECEIPT_AUDIT '+JSON.stringify({date:supply.date,sourceDate,supplier:supply.supplier,invoice:invoice.number||supply.number,version:version?Number(version[1]):-1,rows:foodRows.length,excludedAlcoholRows,selected:items.map(x=>({name:x.name,id:x.productId,qty:x.qty,unit:x.unit,sum:x.sum})),originalRows:detail.originalCount,zeroFactRows:detail.excluded.length,notSelected:foodRows.length-items.length,untracked:foodRows.filter(r=>!classify(r.name)&&(!classifyProduce(r.name)||isDryPepper(r.name))).map(r=>({name:r.name,qty:r.qty,sum:r.sum,unit:r.unit}))}));
      }
      if(task.registryId)reconciliation.noteLegacy(task,detail,identity);
      else if(!reconciliation.noteBeta(supply,invoice,detail,identity))return;
      const otherItems=foodRows.filter(r=>!classify(r.name)&&(!classifyProduce(r.name)||isDryPepper(r.name)));
      docs.push({
        date:supply.date,supplier:supply.supplier,
        invoice:invoice.number||supply.number,version:version?Number(version[1]):-1,
        publicId:invoice.publicId,factSignature:factSignature(foodRows),items,otherItems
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
    if(errors.length)throw Error('MIX_BETA_SCAN_ERRORS:'+errors.length+':'+JSON.stringify(errors.slice(0,3)));
    const supplements=reconciliation.missingTasks();
    console.log('MIX_REGISTRY_SUPPLEMENTS '+JSON.stringify(supplements.map(t=>({date:t.supply.date,supplier:t.supply.supplier,invoice:t.invoice.number}))));
    const betaCount=tasks.length;
    if(supplements.length){
      tasks.push(...supplements);
      next=betaCount;
      await Promise.all(Array.from({length:Math.min(WORKERS,supplements.length)},(_,i)=>worker(i+1)));
    }
    if(errors.length)throw new Error('MIX_INVOICE_SCAN_ERRORS:'+errors.length+':'+JSON.stringify(errors.slice(0,3)));
    const registryVerification=reconciliation.verify();
    const foodScope={excludedEgaisBeta,excludedEgaisRegistry,excludedAlcoholOnlyDocuments:excludedAlcoholDocs.size};
    console.log('MIX_FOOD_SCOPE_VERIFIED '+JSON.stringify(foodScope));
    verifyPriorCoverage(old,docs,START);
    verifyPriorCoverage({invoices:old?.otherReceipts||[]},docs,START);
    const newest=new Map();
    for(const d of docs){
      const key=norm(d.supplier)+'\u0000'+d.invoice+'\u0000'+d.date;
      const prev=newest.get(key);
      if(prev&&d.version===prev.version&&d.factSignature!==prev.factSignature)throw Error('SAME_VERSION_FACTS_CONFLICT:'+d.invoice);
      if(!prev||versionOrder(d,prev)>0)newest.set(key,d);
    }
    const uniqueDocs=dedupeExactGlobal([...newest.values()]);
    const otherReceipts=mergeOtherReceipts(old?.otherReceipts,uniqueDocs,START);
    const fresh=uniqueDocs.map(d=>selectConfirmedEcorReceipt(d,docs,old?.invoices||[])).filter(x=>x.items.length).map(d=>({
      date:d.date,supplier:d.supplier,invoice:d.invoice,version:d.version,
      ...(d.latestSourceVersion?{latestSourceVersion:d.latestSourceVersion,receiptConfirmation:d.receiptConfirmation}:{}),
      items:d.items.map(x=>({line:x.line,productId:x.productId,name:x.name,unit:x.unit,qty:x.qty,sum:round2(x.sum)}))
    }));
    const unitForBackfill=u=>norm(u).replace(/\./g,'');
    const docKey=d=>[norm(d.supplier),d.invoice,d.date].join('\0');
    let preserved=(old?.invoices||[]).filter(d=>iso(d.date)<PROTECTED_BEFORE);
    let incoming=fresh.filter(d=>iso(d.date)>=PROTECTED_BEFORE);
    const invoices=preserved.concat(incoming).sort((a,b)=>iso(a.date).localeCompare(iso(b.date))||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
    const keys=invoices.map(d=>norm(d.supplier)+'\0'+d.invoice+'\0'+d.date);
    if(keys.length!==new Set(keys).size)throw new Error('MIX_DUPLICATE_INVOICE');
    const lastSupplyIso=[...supplies.map(s=>iso(s.date)),...supplements.map(t=>iso(t.supply.date)),old?.lastSupplyIso,START].filter(Boolean).sort().at(-1);
    assertUniqueAish(invoices);
    assertUniqueAish(otherReceipts);
    const payload={
      schemaVersion:1,catalogRevision:CATALOG_REVISION,generatedAt:new Date().toISOString(),from:MIN_DATE,
      scanStart:START,lastSupplyIso,
      products:PRODUCTS.length,suppliesScanned:supplies.length,invoicesScanned:scanned,
      registryVerification:{...registryVerification,...registry.diagnostics,supplementInvoices:supplements.length},
      quantitySource:'Приёмка: Кол. факт',foodScope,invoiceErrors:0,nonItemDocuments:nonItemDocs.length,
      nonItemSuppliers:[...new Set(nonItemDocs.map(x=>x.supplier))].sort((a,b)=>a.localeCompare(b,'ru')),
      matchedInvoices:invoices.length,
      invoices,otherReceipts
    };
    console.log('OTHER_RECEIPTS_VERIFIED '+JSON.stringify({docs:otherReceipts.length,rows:otherReceipts.reduce((n,d)=>n+d.items.length,0),from:'2026-12-12'}));
    fs.writeFileSync(OUT,JSON.stringify(payload,null,2)+'\n');
    console.log('MIX_SCAN_OK',JSON.stringify({scanStart:START,protectedBefore:PROTECTED_BEFORE,acceptanceVerified:true,lastSupplyIso,matchedInvoices:invoices.length,items:invoices.reduce((n,d)=>n+d.items.length,0),suppliers:new Set(invoices.map(d=>d.supplier)).size,nonItemDocs:nonItemDocs.length,nonItemSuppliers:[...new Set(nonItemDocs.map(x=>x.supplier))]}));
  }finally{
    await context.close();
    await browser.close();
  }
})().catch(e=>{console.error(e.stack||String(e));process.exit(1);});
