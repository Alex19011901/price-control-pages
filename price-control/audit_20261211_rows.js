'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {readRegistry,Reconciliation,readIdentity,openRegistryReceipt}=require('./invoice_registry');
const {readAccepted,readAcceptanceTable}=require('./accepted_invoice_rows');
const M=require('./mix_catalog'),P=require('./produce-core');
const START='2026-12-11',AUDIT_FROM=START,ru='11.12.2026',origin='https://dxbx.ru';
const emit=(label,data)=>console.log(label+'='+Buffer.from(JSON.stringify(data)).toString('base64'));
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.MIX_CHROME_EXECUTABLE?{executablePath:process.env.MIX_CHROME_EXECUTABLE}:{})});
 const context=await browser.newContext({storageState:process.env.DOCSINBOX_STORAGE_STATE});
 try{
 const seed=await context.newPage();
 await seed.goto(origin+'/fe/supplies?offset=0',{waitUntil:'domcontentloaded',timeout:60000});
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

 const supplies=listing.supplies.filter(s=>s.date===ru);
 const registry=await readRegistry(context,START);
 const rows=registry.rows.filter(r=>r.date===ru);
 const reconciliation=new Reconciliation(rows,START);
 emit('DAY_LIST',{date:ru,beta:supplies.length,registry:rows.length,diagnostics:registry.diagnostics,betaDiagnostics:listing.diagnostics});
 const tasks=supplies.flatMap(s=>s.invoices.map(i=>({supply:s,invoice:i})));
 const docs=[];
 async function read(task){
   const {supply,invoice}=task;
   if(task.registryId){await openRegistryReceipt(seed,task);}
   else{
     const u=new URL(invoice.link,origin);assert.equal(u.origin,origin);
     await seed.goto('about:blank');
     await seed.goto(u.href,{waitUntil:'domcontentloaded',timeout:60000});
     await seed.waitForFunction(()=>[...document.querySelectorAll('table')].some(t=>{const h=[...t.querySelectorAll('th')].map(e=>e.textContent.trim());return h.includes('Номер')&&h.includes('Сумма')&&h.includes('Кол.')&&h.includes('Номенклатура');}),undefined,{timeout:30000});
   }
   const detail=await readAccepted(seed),id=await readIdentity(seed);
   assert.ok(detail.originalCount,'EMPTY_INVOICE');
   const raw=await seed.evaluate(readAcceptanceTable);
   const auditRows=raw.items.map(i=>{
     const accepted=detail.rows.find(r=>r.line===i.line),excluded=detail.excluded.find(r=>r.line===i.line);
     assert.ok(accepted||excluded,'UNACCOUNTED_ROW');
     const tableRow=raw.fullRows.find(r=>Number(r[0].text)===i.line);
     return {...i,accepted:accepted?.qty??0,acceptedSum:accepted?.sum??0,mappingQty:tableRow?.[7]?.inputs?.[0]?.value??null,mappingUnit:tableRow?.[8]?.text??null,coefficient:tableRow?.[9]?.inputs?.[0]?.value??null,mix:M.classify(i.name)?.id??null,produce:P.classify(i.name)?.id??null};
   });
   emit('DEC11_ORDERED_DOC',{supplier:supply.supplier,invoice:invoice.number||supply.number,original:detail.originalCount,accepted:detail.rows.length,excluded:detail.excluded.length});
   for(const r of auditRows)emit('DEC11_ORDERED_ROW',{supplier:supply.supplier,invoice:invoice.number||supply.number,...r});
   if(task.registryId)reconciliation.noteLegacy(task,detail,id);
   else if(!reconciliation.noteBeta(supply,invoice,detail,id))return;
   const version=Number(detail.title.match(/\(вер\.\s*(\d+)\)/i)?.[1]??-1);
   const doc={date:supply.date,supplier:supply.supplier.trim(),invoice:invoice.number||supply.number,version,rows:detail.rows.map(r=>({...r,mix:M.classify(r.name)?.id??null,produce:P.classify(r.name)?.id??null})),excluded:detail.excluded.length,partial:detail.partial.length};
   docs.push(doc);
   emit('DAY_DOC',{...doc,rows:undefined,count:doc.rows.length});
   for(const r of doc.rows)emit('DAY_ROW',{supplier:doc.supplier,invoice:doc.invoice,version,...r});
   // Inspect only the read-only view tab, never submit or save receipt fields.
   try{
     const tab=seed.getByText(/^При[её]мка$/i,{exact:true});
     if(await tab.count()!==1)throw Error('ACCEPTANCE_VIEW_TAB_NOT_UNIQUE');
     await tab.click({timeout:5000});
     await seed.waitForFunction(()=>{
       const clean=x=>String(x??'').replace(/\s+/g,' ').trim().toLowerCase();
       return [...document.querySelectorAll('table')].some(t=>{const h=[...t.querySelectorAll('th')].map(e=>clean(e.textContent));return h.some(x=>x.includes('кол. факт'))&&h.some(x=>x.includes('кол. пост'))&&h.some(x=>x==='цена');});
     },undefined,{timeout:10000});
     const v=await seed.evaluate(()=>{
       const clean=x=>String(x??'').replace(/\s+/g,' ').trim();
       const tables=[...document.querySelectorAll('table')];
       const t=tables.find(t=>{const h=[...t.querySelectorAll('th')].map(e=>clean(e.textContent).toLowerCase());return h.some(x=>x.includes('кол. факт'))&&h.some(x=>x.includes('кол. пост'))&&h.some(x=>x==='цена');});
       return {headers:[...t.querySelectorAll('th')].map(e=>clean(e.textContent)),rows:[...t.querySelectorAll('tr')].map(r=>[...r.querySelectorAll(':scope > td')]).filter(c=>c.length>=7&&/^\d+$/.test(clean(c[0].textContent))).map(c=>c.map(e=>({text:clean(e.textContent),value:e.querySelector('input:not([type=password])')?.value??null})))};
     });
     for(const r of v.rows)emit('DEC11_VIEW_ROW',{supplier:doc.supplier,invoice:doc.invoice,headers:v.headers,row:r});
   }catch(e){emit('DEC11_VIEW_UNAVAILABLE',{supplier:doc.supplier,invoice:doc.invoice,reason:String(e.message||e).split('\n')[0].slice(0,100)});}
 }
 for(const t of tasks)await read(t);
 for(const t of reconciliation.missingTasks())await read(t);
 const verification=reconciliation.verify();
 emit('DAY_COMPLETE',{generatedAt:new Date().toISOString(),date:ru,docs:docs.length,rows:docs.reduce((n,d)=>n+d.rows.length,0),excluded:docs.reduce((n,d)=>n+d.excluded,0),verification});
 }finally{await context.close();await browser.close();}
})().catch(e=>{console.error(String(e.message||e).slice(0,350));process.exit(1);});
