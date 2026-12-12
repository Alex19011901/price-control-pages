'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const pc=path.resolve(__dirname,'../../price-control');
const {readActual,factSignature,dedupeExactGlobal}=require(path.join(pc,'actual_invoice_rows'));
const {readRegistry,Reconciliation,readIdentity,openRegistryReceipt,day,paginationBody,validateRows,normalizeRow}=require(path.join(pc,'invoice_registry'));
const M=require(path.join(pc,'mix_catalog')),P=require(path.join(pc,'produce-core'));
const origin='https://dxbx.ru',START='2026-01-01',AUDIT_FROM=START,WORKERS=5;
const read=n=>JSON.parse(fs.readFileSync(path.join(pc,n),'utf8'));
const out=process.env.AUDIT_OUTPUT||'/tmp/price-control-history-audit';
fs.mkdirSync(out,{recursive:true});
const norm=s=>M.norm(s).replace(/[«»"]/g,'').trim();
const supplier=s=>{const n=norm(s).replace(/\*+/g,'').trim();if(n.includes('глобал фудс'))return 'глобал фудс';if(n.includes('парадис экзотика'))return 'парадис экзотика';if(n.includes('айш гарден'))return 'айш гарден';return n.replace(/^ооо\s+/,'').replace(/\s+/g,' ').trim();};
const unit=s=>M.unit(s);
const sku=s=>String(s??'').match(/\(([^()]*)\)\s*$/)?.[1];
const product=s=>sku(s)?'sku:'+norm(sku(s)):'name:'+norm(s);
const invoice=d=>supplier(d.supplier)==='айш гарден'&&/^(?:УТАГ)?0*\d+$/i.test(d.invoice)?String(d.invoice).toUpperCase().replace(/^УТАГ/,'').replace(/^0+/,''):String(d.invoice);
const docKey=d=>[d.date,supplier(d.supplier),invoice(d)].join('\0');
const rowKey=(d,r)=>[docKey(d),product(r.name),unit(r.unit)].join('\0');
function add(map,d,r){
 const k=rowKey(d,r);if(!map.has(k))map.set(k,{date:d.date,supplier:d.supplier,invoice:d.invoice,name:r.name,unit:r.unit,qty:0,sum:0,lines:0});
 const g=map.get(k);g.qty+=Number(r.qty);g.sum+=Number(r.sum);g.lines++;
}
const files={mix:read('mix_receipts.json'),produce:read('produce_receipts.json'),history:read('purchase_history.json'),price:read('full.json'),weekly:read('weekly_produce_index_receipts.json')};
const archiveDates=[...files.mix.invoices,...files.produce.invoices,...files.history.invoices].map(d=>day(d.date)).filter(Boolean);
const version=detail=>Number(String(detail.title||'').match(/\(вер\.\s*(\d+)\)/i)?.[1]??-1);
const same=(a,b)=>Math.abs(a.qty-b.qty)<=1e-6&&Math.abs(a.sum-b.sum)<=.0100001;
function groupStored(docs){
 const m=new Map(),seen=new Set(),duplicates=[];
 for(const d of docs){
  const key=docKey(d),signature=key+'\0'+factSignature(d.items);
  if(seen.has(signature)){duplicates.push({date:d.date,supplier:d.supplier,invoice:d.invoice});continue;}seen.add(signature);
  for(const r of d.items)add(m,d,r);
 }
 return {map:m,duplicates};
}
function summarize(expected,stored,checkedKeys,errors,scope){
 const missing=[],different=[],extra=[],unverified=[];let matched=0;
 for(const [k,r] of expected){const b=stored.map.get(k);if(!b)missing.push(r);else if(!same(r,b))different.push({source:r,dashboard:b,qtyDiff:M.round2(r.qty-b.qty),sumDiff:M.round2(r.sum-b.sum)});else matched++;}
 for(const [k,r] of stored.map){if(expected.has(k))continue;const key=k.split('\0').slice(0,3).join('\0');if(checkedKeys.has(key))extra.push(r);else unverified.push(r);}
 const monthly={};for(const [kind,rows] of Object.entries({missing,different,extra,unverified})){for(const z of rows){const r=z.source||z,month=day(r.date).slice(0,7)||'unknown';if(!monthly[month])monthly[month]={missing:0,different:0,extra:0,unverified:0};monthly[month][kind]++;}}
 return {scope,expected:expected.size,stored:stored.map.size,matched,missing:missing.length,different:different.length,extra:extra.length,unverified:unverified.length,duplicateStoredDocuments:stored.duplicates.length,monthly,details:{missing,different,extra,unverified,duplicateStoredDocuments:stored.duplicates}};
}

async function fullRegistry(context,desired){
 const p=await context.newPage(),pathName='/app/invoice/search';
 const predicate=r=>new URL(r.url()).origin===origin&&new URL(r.url()).pathname===pathName&&r.request().method()==='POST';
 try{
  const first=p.waitForResponse(predicate,{timeout:45000});
  await p.goto(origin+'/index#app/list/invoice',{waitUntil:'domcontentloaded',timeout:60000});
  let response=await first;assert.equal(response.status(),200);
  const pattern=/^\d{2}\.\d{2}\.\d{4}\s*[-–—]\s*\d{2}\.\d{2}\.\d{4}$/;
  const period=async()=>{const v=await p.evaluate(()=>[...document.querySelectorAll('input')].filter(e=>e.getBoundingClientRect().width>0&&/^\d{2}\.\d{2}\.\d{4}\s*[-–—]\s*\d{2}\.\d{2}\.\d{4}$/.test(e.value)).map(e=>e.value));assert.equal(new Set(v).size,1,'AUDIT_REGISTRY_AMBIGUOUS_PERIOD');return v[0].split(/\s*[-–—]\s*/).map(day);};
  await p.waitForFunction(()=>[...document.querySelectorAll('input')].some(e=>e.getBoundingClientRect().width>0&&/^\d{2}\.\d{2}\.\d{4}\s*[-–—]\s*\d{2}\.\d{2}\.\d{4}$/.test(e.value)),undefined,{timeout:15000});
  let [from,to]=await period(),extensionError=null;
  if(from>desired){
   const initialFrom=from,initialTo=to;
   try{
    // Use the actual date-range widget discovered on the registry page,
    // not guessed backend parameters. Change only a search filter.
    const hasPicker=await p.evaluate(()=>{const $=window.jQuery||window.$;if(typeof $!=='function')return false;const inputs=[...document.querySelectorAll('input')].filter(e=>e.getBoundingClientRect().width>0&&/^\d{2}\.\d{2}\.\d{4}\s*[-–—]\s*\d{2}\.\d{2}\.\d{4}$/.test(e.value));return inputs.length===1&&!!$(inputs[0]).data('daterangepicker')});
    if(!hasPicker)throw Error('REGISTRY_RANGE_WIDGET_NOT_DISCOVERED');
    const changed=p.waitForResponse(predicate,{timeout:30000}).catch(()=>null);
    const applied=await p.evaluate(({from,to})=>{
     const $=window.jQuery||window.$;const input=[...document.querySelectorAll('input')].find(e=>e.getBoundingClientRect().width>0&&/^\d{2}\.\d{2}\.\d{4}\s*[-–—]\s*\d{2}\.\d{2}\.\d{4}$/.test(e.value));
     const picker=$(input).data('daterangepicker');
     if(!picker||typeof picker.setStartDate!=='function'||typeof picker.setEndDate!=='function'||typeof picker.clickApply!=='function')return false;
     const date=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d,12);};
     picker.setStartDate(date(from));picker.setEndDate(date(to));picker.clickApply();return true;
    },{from:desired,to});
    if(!applied)throw Error('REGISTRY_RANGE_WIDGET_UNSUPPORTED');
    const next=await changed;assert.ok(next&&next.ok(),'REGISTRY_RANGE_REQUEST_NOT_CONFIRMED');
    const updated=await period();assert.ok(updated[0]<=desired&&updated[1]>=initialTo,'REGISTRY_RANGE_NOT_EXTENDED');
    response=next;[from,to]=updated;
   }catch(e){extensionError=String(e.message||e).split('\n')[0].slice(0,200);from=initialFrom;to=initialTo;console.log('AUDIT_REGISTRY_RANGE_LIMITATION '+JSON.stringify({requestedFrom:desired,coveredFrom:from,coveredTo:to,reason:extensionError}));}
  }
  const req=response.request(),ct=req.headers()['content-type']||'',body=req.postData(),url=new URL(req.url());
  assert.equal(url.origin,origin);assert.equal(url.pathname,pathName);assert.ok(body&&ct);
  const query=/application\/json/i.test(ct)?JSON.parse(body):Object.fromEntries(new URLSearchParams(body));
  const size=Number(query.length),start=Number(query.start),draw=Number(query.draw);assert.ok(Number.isInteger(size)&&size>0&&size<=2000&&start===0&&Number.isInteger(draw));
  assert.equal(String(query.search?.value??query['search[value]']??'').trim(),'');
  const json=await response.json(),total=validateRows(json);assert.equal(json.data.length,Math.min(size,total));assert.ok(total<=50000);
  const headers={'content-type':ct,accept:'application/json',origin,referer:origin+'/index'};for(const k of ['x-requested-with','x-csrf-token','x-xsrf-token'])if(req.headers()[k])headers[k]=req.headers()[k];
  const all=json.data.slice();let pages=1;
  for(let offset=size;offset<total;offset+=size){const r=await context.request.post(url.href,{data:paginationBody(body,ct,offset,size,draw+pages),headers,timeout:30000,maxRedirects:0});try{assert.equal(r.status(),200);const j=await r.json();validateRows(j,total,Math.min(size,total-offset));all.push(...j.data);pages++;}finally{await r.dispose();}}
  assert.equal(all.length,total);const rows=all.map(normalizeRow);assert.equal(new Set(rows.map(r=>r.id)).size,total);assert.ok(rows.every(r=>r.iso>=from&&r.iso<=to),'REGISTRY_DATE_FILTER_NOT_VERIFIED');
  const diagnostics={requestedFrom:desired,from,to,total,pages,complete:from<=desired&&!extensionError,extensionError};
  console.log('AUDIT_REGISTRY_LIST '+JSON.stringify(diagnostics));return {rows,diagnostics};
 }finally{await p.close();}
}

(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.MIX_CHROME_EXECUTABLE?{executablePath:process.env.MIX_CHROME_EXECUTABLE}:{})});
 const context=await browser.newContext({storageState:process.env.DOCSINBOX_STORAGE_STATE});
 const docs=[],errors=[],unclassified=new Map(),classificationErrors=[],coverage={};let reconciliation;
 try{
 const seed=await context.newPage();await seed.goto(origin+'/fe/supplies?offset=0',{waitUntil:'domcontentloaded',timeout:60000});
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
          const archivedTail=rows.every(r=>Boolean(toIso(r.date)));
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
          else{recentDates[day.slice(0,7)]=(recentDates[day.slice(0,7)]||0)+1;if(oldSeen)olderBeforeRecent++;}
          out.push(row);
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
 const supplies=listing.supplies;const betaDates=supplies.map(s=>day(s.date)).sort();const desired=[START,...archiveDates,betaDates[0]].filter(Boolean).sort()[0];
 const diagnostics={...listing.diagnostics,from:betaDates[0],to:betaDates.at(-1),invoiceTasks:supplies.reduce((n,s)=>n+s.invoices.length,0)};
 console.log('AUDIT_BETA_LIST '+JSON.stringify(diagnostics));
 await seed.close();
 const reg=await fullRegistry(context,desired);reconciliation=new Reconciliation(reg.rows,desired);
 const tasks=supplies.flatMap(s=>s.invoices.map(i=>({supply:s,invoice:i})));
 // Read one bounded group of browser workers inside a single read-only job.
 // Failure of one invoice never silently removes it from the coverage report.
 let processed=0;
 async function batch(tasks,phase){
 let next=0;
 async function worker(){
  const p=await context.newPage();
  try{while(true){const index=next++;if(index>=tasks.length)break;const task=tasks[index],s=task.supply,i=task.invoice;
    let err=null;
    for(let attempt=0;attempt<2;attempt++){
     try{
      if(task.registryId)await openRegistryReceipt(p,task);
      else{
       assert.ok(i.link,'AUDIT_INVOICE_LINK_MISSING');const u=new URL(i.link,origin);assert.equal(u.origin,origin);
       await p.goto('about:blank');await p.goto(u.href,{waitUntil:'domcontentloaded',timeout:60000});
       await p.waitForFunction(()=>[...document.querySelectorAll('table')].some(t=>{const h=[...t.querySelectorAll('th')].map(e=>e.textContent.trim());return h.includes('Номер')&&h.includes('Сумма')&&h.includes('Кол.')&&h.includes('Номенклатура');}),undefined,{timeout:25000});
      }
      const identity=await readIdentity(p),detail=await readActual(p);
      assert.ok(detail.originalCount>0,'AUDIT_NO_ITEM_ROWS_REVIEW');
      assert.equal(detail.rows.length+detail.excluded.length,detail.originalCount,'AUDIT_ROW_COVERAGE');
      if(task.registryId)reconciliation.noteLegacy(task,detail,identity);
      else if(!reconciliation.noteBeta(s,i,detail,identity)){err=null;break;}
      docs.push({date:s.date,supplier:s.supplier,invoice:i.number||s.number,version:version(detail),items:detail.rows,excluded:detail.excluded.length,originalCount:detail.originalCount,partial:detail.partial.length,factSignature:factSignature(detail.rows)});
      err=null;break;
     }catch(e){err=String(e.message||e).split('\n')[0].slice(0,180);if(attempt===0)await p.waitForTimeout(300);}
    }
    if(err)errors.push({phase,date:s.date,supplier:s.supplier,invoice:i.number||s.number,reason:err});
    processed++;if(processed%100===0||index===tasks.length-1)console.log('AUDIT_PROGRESS '+JSON.stringify({phase,processed,read:docs.length,errors:errors.length}));
   }}finally{await p.close();}
 }
 await Promise.all(Array.from({length:Math.min(WORKERS,tasks.length)},worker));
 }
 await batch(tasks,'beta');
 const supplement=reconciliation.missingTasks();console.log('AUDIT_REGISTRY_SUPPLEMENTS '+JSON.stringify({count:supplement.length}));
 await batch(supplement,'original_registry');
 const unresolved=reconciliation.missingTasks().map(t=>({date:t.supply.date,supplier:t.supply.supplier,invoice:t.invoice.number}));
 coverage.registry={...reg.diagnostics,active:reg.rows.filter(r=>r.iso>=desired&&norm(r.status)!=='аннулирована').length,seen:reconciliation.seen.size,betaOnly:reconciliation.betaOnly.size,duplicatesRemoved:reconciliation.duplicates,unresolved};
 coverage.beta=diagnostics;coverage.errors=errors;coverage.tasks=processed;
 // Identical aliases may be removed; conflicting aliases/versions are reported,
 // not guessed or combined into invented receipts.
 const unique=[],identical=new Set(),duplicateConflicts=[],byDoc=new Map();
 for(const d of docs){
  const k=docKey(d),sig=k+'\0'+d.version+'\0'+d.factSignature;
  if(identical.has(sig))continue;identical.add(sig);
  if(byDoc.has(k)){duplicateConflicts.push({date:d.date,supplier:d.supplier,invoice:d.invoice,versions:[byDoc.get(k).version,d.version]});continue;}
  byDoc.set(k,d);unique.push(d);
 }
 const conflictKeys=new Set(duplicateConflicts.map(docKey));
 const checked=unique.filter(d=>!conflictKeys.has(docKey(d)));
 const checkedKeys=new Set(checked.map(docKey));
 const expectedMix=new Map(),expectedProduce=new Map(),expectedHistory=new Map(),expectedPrice=new Map(),expectedWeekly=new Map();
 const historyDocs=files.history.invoices.map(d=>({...d,supplier:d.supplier||files.history.supplier}));
 const priceDocs=[];for(const p of files.price.periods){const map=new Map();for(const r of p.rowsData){const k=[r[1],r[2]].join('\0');if(!map.has(k))map.set(k,{date:r[1],supplier:p.supplier,invoice:r[2],items:[]});if(r[6]!==null&&Number.isFinite(Number(r[6])))map.get(k).items.push({name:r[0],unit:r[4],qty:Number(r[3]),sum:M.round2(Number(r[3])*Number(r[6]))});}priceDocs.push(...map.values());}
 const weeklyDocs=files.weekly.invoices;
 const scopeKeys={history:new Set(historyDocs.map(docKey)),price:new Set(priceDocs.map(docKey)),weekly:new Set(weeklyDocs.map(docKey))};
 let totalRows=0,zeros=0,partial=0,untracked=0,overlap=0;
 for(const d of checked){
  zeros+=d.excluded;partial+=d.partial;totalRows+=d.items.length;
  for(const r of d.items){
   let a,b;try{a=M.classify(r.name);b=P.classify(r.name);}catch(e){classificationErrors.push({date:d.date,invoice:d.invoice,name:r.name,reason:String(e.message||e).slice(0,180)});continue;}
   if(a)add(expectedMix,d,r);if(b)add(expectedProduce,d,r);
   if(a&&b)overlap++;
   if(!a&&!b){untracked++;const k=[product(r.name),norm(r.name),unit(r.unit)].join('\0');const v=unclassified.get(k)||{name:r.name,unit:r.unit,count:0,first:day(d.date),last:day(d.date)};v.count++;v.first=[v.first,day(d.date)].sort()[0];v.last=[v.last,day(d.date)].sort().at(-1);unclassified.set(k,v);}
   if(scopeKeys.history.has(docKey(d)))add(expectedHistory,d,r);
   if(scopeKeys.price.has(docKey(d)))add(expectedPrice,d,r);
   if(b&&day(d.date)>='2026-05-20'&&day(d.date)<=files.weekly.through)add(expectedWeekly,d,r);
  }
 }
 const scopes={mix:summarize(expectedMix,groupStored(files.mix.invoices),checkedKeys,errors,'all classified Mix'),produce:summarize(expectedProduce,groupStored(files.produce.invoices),checkedKeys,errors,'all classified fresh produce'),history:summarize(expectedHistory,groupStored(historyDocs),checkedKeys,errors,'existing purchase-history invoices only'),price:summarize(expectedPrice,groupStored(priceDocs),checkedKeys,errors,'existing price-comparison invoices only; amounts reconstructed from displayed price'),weekly:summarize(expectedWeekly,groupStored(weeklyDocs),checkedKeys,errors,'frozen weekly produce input window; report only')};
 const summary={generatedAt:new Date().toISOString(),sourceCommit:process.env.GITHUB_SHA,coverage:{...coverage,errors:errors.length,registry:{...coverage.registry,unresolved:unresolved.length}},uniqueDocs:checked.length,duplicateConflicts:duplicateConflicts.length,actualRows:totalRows,zeroRows:zeros,partialRows:partial,untrackedRows:untracked,untrackedNames:unclassified.size,overlappingClassifications:overlap,classificationErrors:classificationErrors.length,complete:reg.diagnostics.complete&&errors.length===0&&unresolved.length===0&&duplicateConflicts.length===0&&classificationErrors.length===0,scopes:Object.fromEntries(Object.entries(scopes).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).filter(([a])=>a!=='details'))]))};
 fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(summary,null,2)+'\n');
 fs.writeFileSync(path.join(out,'discrepancies.json'),JSON.stringify({sourceCommit:summary.sourceCommit,errors,unresolved,duplicateConflicts,classificationErrors,scopes:Object.fromEntries(Object.entries(scopes).map(([k,v])=>[k,v.details])),uncataloguedProducts:[...unclassified.values()].sort((a,b)=>b.count-a.count)},null,2)+'\n');
 console.log('FULL_ACCEPTANCE_AUDIT_SUMMARY '+JSON.stringify(summary));
 for(const [k,v] of Object.entries(scopes)){console.log('AUDIT_SCOPE '+JSON.stringify({scope:k,expected:v.expected,stored:v.stored,matched:v.matched,missing:v.missing,different:v.different,extra:v.extra,unverified:v.unverified,duplicates:v.duplicateStoredDocuments}));}
 if(!summary.complete)process.exitCode=2;
 }finally{await context.close();await browser.close();}
})().catch(e=>{console.error('AUDIT_FATAL '+String(e.message||e).slice(0,400));process.exit(1);});
