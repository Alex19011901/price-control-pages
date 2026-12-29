 'use strict';
// Diagnostic only. No dashboard/source receipt is written. Read December 25-29 acceptance; December 30+ is excluded.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const I=require(process.env.AUDIT_MATCHER_PATH||'./inventory_matcher_20261220');
const pc=process.env.PRICE_CONTROL_DIR||path.resolve(__dirname,'../../price-control');
const R=require(path.join(pc,'invoice_registry')),A=require(path.join(pc,'actual_invoice_rows')),F=require(path.join(pc,'food_scope')),
 M=require(path.join(pc,'mix_catalog')),P=require(path.join(pc,'produce-core')),
 {readAcceptanceTable}=require(path.join(pc,'accepted_invoice_rows'));
const {day,paginationBody,validateRows,normalizeRow}=R;
const origin='https://dxbx.ru',ORIGIN=origin,FROM='2026-01-01',START='2026-12-25',TO='2026-12-29',OTHER_FROM='2026-12-12';
const previousTo='2026-12-25',MAX_TASKS=240;
// Pin the original December 25 attempt 2 artifact. Prior reviewed conflicts remain visible; no previous alias or household resolution is applied to fresh evidence.
const PREVIOUS_RUN=51783629453,PREVIOUS_SHA256='0324c0df9dda221ad60d8415013a9c9c29299c7479d8993f4b3e620c0b27b746';
const RECONCILIATION_FILE='receipt_reconciliation_20261225.json',RECONCILIATION_SHA256='1c4fac807cfd374ef9046d728ab3bfaa7d1b2e6f65f69b1af4429e16126211fb';
const CLASSIFICATION_FILE='receipt_scope_resolution_20261225.json',CLASSIFICATION_SHA256='e6d3abd58ba9e983b5e244feddf8dcae99217a8e6b3392469fa2287595daa03a';
const PREVIOUS_SUMMARY_FILE='receipt_audit_20261225_summary.json',PREVIOUS_SUMMARY_SHA256='9cefd283894a3fdb9787b0e8819f3de9538acc4a012ce4b211fa944d2474b70c';
const REVISION_SUMMARY_FILE='receipt_audit_20261224_revision_20261225_summary.json',REVISION_SUMMARY_SHA256='373b0c06a1ff68d2f2a01a729491e56b58cb8c7f9c19acf3fa379b1fde2c8971';
const LEGACY_SCOPE_PROOF_FILE='receipt_scope_resolution_20261221.json',LEGACY_SCOPE_PROOF_SHA256='72869a5fdf33992904e651574458478af5ecf964fa50da6bcfe38c07705092e9';
const LEGACY_SCOPE_RUN=51001561732,LEGACY_SCOPE_SOURCE_SHA256='36f83ee921f7d2bed0429561038630fc12f74ef374102b44d46f086756ba6256';
const SOURCE_BOUNDARY={from:START,through:TO,throughInclusive:true,includedToday:TO,excludedFrom:'2026-12-30'};
const egais=d=>/^TTN[-\s]/i.test(String(d.invoice??d.number??''));
const annulled=r=>I.norm(r.status)==='аннулирована';
const safeError=e=>String(e?.message||e).replace(/\s+/g,' ').slice(0,1200)+' '+(String(e?.stack||'').split('\n').find(x=>x.includes('audit_through_20261229.js'))||'').trim();
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const cleanFacts=rows=>(rows||[]).map(r=>[r.line,I.clean(r.name),I.norm(r.unit).replace(/\./g,''),r.qty,r.sum,r.acceptancePrice??null]).sort((a,b)=>a[0]-b[0]);
const factsEqual=(a,b)=>JSON.stringify(cleanFacts(a))===JSON.stringify(cleanFacts(b));
let lookup;
const registryTrace=[];
function capturePrices(detail,view){
 const prices=unitPrices(view),h=view.headers.map(I.norm),ni=h.indexOf('номенклатура'),ui=h.indexOf('ед. изм.'),li=h.indexOf('номер');
 assert.ok(ni>=0&&ui>=0&&li>=0,'EXPLICIT_PRICE_IDENTITY_COLUMNS_MISSING');
 assert.equal(view.rows.length,detail.originalCount,'EXPLICIT_PRICE_ROW_COVERAGE');
 for(const r of detail.rows){const cells=view.rows.filter(x=>Number(x[li].text)===r.line);assert.equal(cells.length,1,'EXPLICIT_PRICE_LINE_AMBIGUOUS');
  assert.equal(I.norm(cells[0][ni].text),I.norm(r.name),'EXPLICIT_PRICE_NAME_MISMATCH');
  assert.equal(I.norm(cells[0][ui].text).replace(/\./g,''),I.norm(r.unit).replace(/\./g,''),'EXPLICIT_PRICE_UNIT_MISMATCH');}
 return prices;
}
function baseline(pc){const load=n=>JSON.parse(fs.readFileSync(path.join(pc,n),'utf8'));const m=load('mix_receipts.json'),p=load('produce_receipts.json'),h=load('purchase_history.json');
 return [...m.invoices,...(m.otherReceipts||[]),...p.invoices,...h.invoices.map(x=>({...x,supplier:x.supplier||h.supplier}))];}
function inventoryDelta(current,beta,previous){
 assert.equal(previous.registry?.complete,true,'PREVIOUS_INVENTORY_NOT_COMPLETE');assert.ok(previous.registry.from<=FROM&&previous.registry.to>=previousTo);
 const old=new Map(previous.registryInventory.map(x=>[x.id,x])),now=new Map(current.map(x=>[x.id,x]));
 const factMeta=r=>JSON.stringify([r.inner,r.date,r.supplier,r.number,r.version,r.egais,annulled(r)]);
 const betaKey=(s,i)=>JSON.stringify([I.dateIso(s),I.supplierKey(s.supplier),i.number||s.number,i.publicId||i.link]);
 const oldBeta=new Set(previous.betaInventory.flatMap(s=>s.invoices.map(i=>betaKey(s,i))));
 return {addedRegistry:current.filter(r=>!old.has(r.id)),changedRegistry:current.filter(r=>old.has(r.id)&&factMeta(r)!==factMeta(old.get(r.id))).map(r=>({before:old.get(r.id),after:r})),statusChanges:current.filter(r=>old.has(r.id)&&r.status!==old.get(r.id).status).map(r=>({id:r.id,before:old.get(r.id).status,after:r.status,date:r.date,invoice:r.number})),missingPriorRegistry:previous.registryInventory.filter(r=>!now.has(r.id)),newBetaInvoices:beta.flatMap(s=>s.invoices.filter(i=>!oldBeta.has(betaKey(s,i))).map(i=>({date:s.date,supplier:s.supplier,invoice:i.number||s.number,publicId:i.publicId,link:i.link}))),historicalRowsRead:false};
}
function historicalCandidates(delta){
 return {newRegistry:delta.addedRegistry.filter(r=>r.iso<START),changedRegistry:delta.changedRegistry.filter(x=>x.after.iso<START),newBeta:delta.newBetaInvoices.filter(x=>I.dateIso(x)<START),missingPriorRegistry:delta.missingPriorRegistry.filter(r=>r.iso<START)};
}
function buildPlan(registry,beta,delta){
 const older=historicalCandidates(delta),reasons=new Map(),tasks=[],seen=new Map();
 const select=(d,why)=>{const date=I.dateIso(d);if(date<FROM||date>TO||egais(d))return;const key=I.candidateKey(d);if(!reasons.has(key))reasons.set(key,new Set());reasons.get(key).add(why);};
 for(const r of registry)if(r.iso>=START)select(r,'overlap_or_target_day');
 for(const s of beta)if(I.dateIso(s)>=START)for(const i of s.invoices)select({date:s.date,supplier:s.supplier,invoice:i.number||s.number},'overlap_or_target_day');
 for(const r of older.newRegistry)select(r,'older_new_registry_record');
 for(const x of older.changedRegistry)select(x.after,'older_changed_registry_identity_version_or_annulment');
 for(const r of older.newBeta)select(r,'older_new_beta_invoice');
 const add=t=>{assert.ok(I.dateIso(t)>=FROM&&I.dateIso(t)<=TO,'TASK_OUTSIDE_FIXED_INVENTORY_RANGE');
  t.readScope=I.dateIso(t)<START?'historical_inventory_delta':'overlap_or_target_day';t.scopeReasons=[...reasons.get(t.candidateKey)];
  assert.ok(t.scopeReasons.length>0,'TASK_HAS_NO_REVIEWED_SCOPE_REASON');
  if(seen.has(t.taskId)){assert.equal(seen.get(t.taskId).candidateKey,t.candidateKey,'DUPLICATE_ROUTE_CONFLICTING_METADATA');return;}
  seen.set(t.taskId,t);tasks.push(t);};
 // Read all available versions and aliases of each changed historical group,
 // plus both registry routes. The reader never mutates closed dashboard data.
 for(const r of registry){if(r.iso<FROM||r.iso>TO||annulled(r)||egais(r)||!reasons.has(I.candidateKey(r)))continue;const aish=I.supplierKey(r.supplier)==='known:aish';
  for(let pass=1;pass<=(aish?2:1);pass++)add({taskId:'registry:'+r.id+':'+pass,surface:'registry',pass,registryId:r.id,registry:r,date:r.date,supplier:r.supplier,invoice:r.number,candidateKey:I.candidateKey(r),aliasGroup:aish?I.candidateKey(r):null,supply:{date:r.date,supplier:r.supplier,number:r.number},invoiceInput:{number:r.number,publicId:'registry:'+r.id,link:origin+'/index#app/edit/invoice/'+r.id}});}
 for(const s of beta){if(I.dateIso(s)<FROM||I.dateIso(s)>TO)continue;for(const i of s.invoices){const d={date:s.date,supplier:s.supplier,invoice:i.number||s.number};if(egais(d)||!reasons.has(I.candidateKey(d)))continue;assert.ok(i.link,'BETA_INVOICE_LINK_MISSING');const u=new URL(i.link,origin);assert.equal(u.origin,origin);const aish=I.supplierKey(s.supplier)==='known:aish';
  for(let pass=1;pass<=(aish?2:1);pass++)add({taskId:'beta:'+(i.publicId||u.href)+':'+pass,surface:'beta',pass,registryId:null,registry:null,...d,candidateKey:I.candidateKey(d),aliasGroup:aish?I.candidateKey(d):null,supply:{date:s.date,supplier:s.supplier,number:s.number},invoiceInput:i});}}
 return {from:START,to:TO,inventoryFrom:FROM,taskCount:tasks.length,registryTasks:tasks.filter(x=>x.surface==='registry').length,betaTasks:tasks.filter(x=>x.surface==='beta').length,historicalTasks:tasks.filter(x=>x.readScope==='historical_inventory_delta').length,historicalCandidateKeys:[...reasons.keys()].filter(k=>k.slice(0,10)<START),selectedCandidateKeys:[...reasons.keys()],tasks};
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
  if(from!==desired||to!==TO){
   const initialFrom=from,initialTo=to;
   try{
    // Diagnostic 48989707331 identified the actual dateRangePicker plugin
    // and the search-date input. Change the observed UI filter only.
    const input=p.locator('input[name="search-date"]');
    assert.equal(await input.count(),1,'REGISTRY_DATE_FILTER_NOT_UNIQUE');
    const changed=p.waitForResponse(predicate,{timeout:30000}).catch(()=>null);
    const applied=await input.evaluate((e,{from,to})=>{
     const $=window.jQuery||window.$,picker=$(e).data('dateRangePicker');
     if(!picker||typeof picker.setDateRange!=='function')return false;
     const fmt=s=>s.split('-').reverse().join('.');
     picker.setDateRange(fmt(from),fmt(to));
     if(typeof picker.close==='function')picker.close();
     return true;
    },{from:desired,to:TO});
    if(!applied)throw Error('REGISTRY_RANGE_WIDGET_UNSUPPORTED');
    let next=await changed;
    if(!next){
     const pending=p.waitForResponse(predicate,{timeout:20000}).catch(()=>null);
     await input.evaluate(e=>{e.dispatchEvent(new Event('change',{bubbles:true}));});
     next=await pending;
    }
    assert.ok(next&&next.ok(),'REGISTRY_RANGE_REQUEST_NOT_CONFIRMED');
    const updated=await period();assert.ok(updated[0]===desired&&updated[1]===TO,'REGISTRY_RANGE_NOT_BOUNDED_TO_CUTOFF');
    response=next;[from,to]=updated;
   }catch(e){extensionError=String(e.message||e).split('\n')[0].slice(0,200);from=initialFrom;to=initialTo;console.log('AUDIT_REGISTRY_RANGE_LIMITATION '+JSON.stringify({requestedFrom:desired,coveredFrom:from,coveredTo:to,reason:extensionError}));}
  }
  const req=response.request(),ct=req.headers()['content-type']||'',observedBody=req.postData(),url=new URL(req.url());
  assert.equal(url.origin,origin);assert.equal(url.pathname,pathName);assert.ok(observedBody&&ct);
  const isJson=/application\/json/i.test(ct),query=isJson?JSON.parse(observedBody):Object.fromEntries(new URLSearchParams(observedBody));
  const size=Number(query.length),start=Number(query.start),draw=Number(query.draw);assert.ok(Number.isInteger(size)&&size>0&&size<=2000&&start===0&&Number.isInteger(draw));
  assert.equal(String(query.search?.value??query['search[value]']??'').trim(),'','REGISTRY_SEARCH_FILTER_ACTIVE');
  const columns=Array.isArray(query.columns)?query.columns.map((c,index)=>({index,data:c.data,name:c.name,orderable:c.orderable})):Object.keys(query).filter(k=>/^columns\[\d+\]\[data\]$/.test(k)).map(k=>{const index=Number(k.match(/^columns\[(\d+)\]/)[1]);return {index,data:query[k],name:query['columns['+index+'][name]'],orderable:query['columns['+index+'][orderable]']};});
  const innerColumns=columns.filter(c=>c.data==='innerNumber'||c.name==='innerNumber');
  registryTrace.push({stage:'observed_sort_columns',from,to,size,columns});
  assert.equal(innerColumns.length,1,'REGISTRY_UNIQUE_INNER_NUMBER_SORT_COLUMN_UNAVAILABLE');
  const chosen=innerColumns[0];assert.ok(chosen.orderable===true||chosen.orderable==='true','REGISTRY_INNER_NUMBER_COLUMN_NOT_ORDERABLE');
  let body;
  if(isJson){const ordered=structuredClone(query);ordered.order=[{column:typeof query.order?.[0]?.column==='string'?String(chosen.index):chosen.index,dir:'asc'}];body=JSON.stringify(ordered);}
  else{const ordered=new URLSearchParams(observedBody);for(const k of [...ordered.keys()])if(/^order\[\d+\]\[/.test(k))ordered.delete(k);ordered.set('order[0][column]',String(chosen.index));ordered.set('order[0][dir]','asc');body=ordered.toString();}
  const headers={'content-type':ct,accept:'application/json',origin,referer:origin+'/index'};for(const k of ['x-requested-with','x-csrf-token','x-xsrf-token'])if(req.headers()[k])headers[k]=req.headers()[k];
  const observedTotal=validateRows(await response.json());assert.ok(observedTotal>0&&observedTotal<=2000,'REGISTRY_SINGLE_RESPONSE_LIMIT');
  const requestSize=observedTotal;registryTrace.push({stage:'atomic_inventory_request',observedTotal,requestSize,originalOrder:query.order??null});
  const firstOrdered=await context.request.post(url.href,{data:paginationBody(body,ct,0,requestSize,draw+1),headers,timeout:30000,maxRedirects:0});
  let json,total;
  try{assert.equal(firstOrdered.status(),200,'REGISTRY_STABLE_FIRST_PAGE_HTTP_ERROR');json=await firstOrdered.json();total=validateRows(json,observedTotal,observedTotal);assert.equal(json.data.length,total,'REGISTRY_ATOMIC_RESPONSE_INCOMPLETE');assert.ok(total<=2000);}finally{await firstOrdered.dispose();}
  const all=json.data.slice();let pages=1;
  registryTrace.push({stage:'stable_page',offset:0,size:requestSize,total,received:json.data.length,sortColumn:chosen.data||chosen.name,direction:'asc'});
  registryTrace.push({stage:'atomic_inventory_received',total,received:all.length,duplicateIds:all.map(normalizeRow).map(r=>r.id).filter((id,i,ids)=>ids.indexOf(id)!==i)});
  assert.equal(all.length,total);const rows=all.map(normalizeRow);assert.equal(new Set(rows.map(r=>r.id)).size,total,'REGISTRY_DUPLICATE_OR_REPEATED_PAGE');assert.equal(new Set(rows.map(r=>r.inner)).size,total,'REGISTRY_DUPLICATE_INTERNAL_NUMBER');assert.ok(rows.every(r=>r.iso>=from&&r.iso<=to),'REGISTRY_DATE_FILTER_NOT_VERIFIED');registryTrace.push({stage:'atomic_inventory_verified',orderMonotonic:rows.every((r,i)=>i===0||rows[i-1].inner<r.inner),uniqueIds:rows.length,uniqueInner:rows.length});
  const diagnostics={requestedFrom:desired,from,to,total,pages,complete:from===desired&&to===TO&&!extensionError,extensionError};
  console.log('AUDIT_REGISTRY_LIST '+JSON.stringify(diagnostics));return {rows,diagnostics};
 }finally{await p.close();}
}
async function readBetaInventory(context){const seed=await context.newPage();try{await seed.goto(origin+'/fe/supplies?offset=0',{waitUntil:'domcontentloaded',timeout:60000});
 return await seed.evaluate(async({startIso,auditFrom})=>{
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
          const archivedTail=rows.every(r=>Boolean(toIso(r.date))&&toIso(r.date)<startIso);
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
    },{startIso:START,auditFrom:FROM});
}finally{await seed.close();}}

function rawAcceptanceView(){
 const c=x=>String(x??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
 const ts=[...document.querySelectorAll('table')].filter(t=>t.getBoundingClientRect().width>0&&t.getBoundingClientRect().height>0)
  .filter(t=>{const h=[...t.querySelectorAll('th')].map(e=>c(e.textContent).toLowerCase());return h.includes('кол. факт')&&h.includes('цена')&&h.includes('сумма');});
 if(ts.length!==1)return {tableCount:ts.length,headers:[],rows:[]};
 const t=ts[0];
 return {tableCount:1,headers:[...t.querySelectorAll('th')].map(e=>c(e.textContent)),rows:[...t.querySelectorAll('tr')]
  .map(r=>[...r.querySelectorAll(':scope > td')]).filter(cs=>cs.length>=7&&/^\d+$/.test(c(cs[0].textContent)))
  .map(cs=>cs.map(e=>({text:c(e.textContent),inputs:[...e.querySelectorAll('input:not([type=password])')].map(i=>({value:i.value,readOnly:i.readOnly,disabled:i.disabled}))})))};
}
function unitPrices(view){
 assert.equal(view.tableCount,1,'DIAGNOSTIC_FACT_TABLE_MISSING');
 const h=view.headers.map(I.norm),index=n=>{const a=h.flatMap((x,i)=>x===n?[i]:[]);assert.equal(a.length,1,'DIAGNOSTIC_COLUMN_AMBIGUOUS:'+n);return a[0];};
 const li=index('номер'),pi=index('цена'),out=new Map();
 for(const r of view.rows){
  const line=Number(r[li].text),raw=I.clean(r[pi].text).replace(/\s/g,'').replace(',','.');
  assert.ok(Number.isInteger(line)&&line>0&&!out.has(line)&&/^-?\d+(?:\.\d+)?$/.test(raw),'DIAGNOSTIC_PRICE_INVALID');
  out.set(line,Number(raw));
 }
 return out;
}
function compareRows(a,b){
 const rowKey=r=>JSON.stringify([r.line,String(r.name).match(/\(([^()]*)\)\s*$/)?.[1]||I.norm(r.name),I.norm(r.unit).replace(/\./g,'')]);
 const ma=new Map(a.map(r=>[rowKey(r),r])),mb=new Map(b.map(r=>[rowKey(r),r])),differences=[];
 for(const k of new Set([...ma.keys(),...mb.keys()])){
  const x=ma.get(k),y=mb.get(k);
  if(!x||!y||x.qty!==y.qty||x.sum!==y.sum||x.acceptancePrice!==y.acceptancePrice)
   differences.push({key:k,left:x||null,right:y||null});
 }
 return differences;
}
function aliasComparisons(readings){
 const good=readings.filter(r=>r.aliasGroup&&r.status==='read'&&r.detail);
 const groups=[];
 for(const key of new Set(good.map(r=>r.aliasGroup))){
  const all=good.filter(r=>r.aliasGroup===key),routes=[];
  for(const route of new Set(all.map(r=>r.surface+':'+(r.registryId||r.publicId)))){
   const rs=all.filter(r=>r.surface+':'+(r.registryId||r.publicId)===route).sort((a,b)=>a.pass-b.pass);
   const difference=rs.length===2?compareRows(rs[0].detail.rows,rs[1].detail.rows):null;
   routes.push({route,taskIds:rs.map(r=>r.taskId),readCount:rs.length,stable:rs.length===2&&difference.length===0,
    differences:difference,registryId:rs[0].registryId,identities:rs.map(r=>r.identity),versions:rs.map(r=>r.version)});
  }
  const firsts=all.filter(r=>r.pass===1),pairs=[];
  for(let a=0;a<firsts.length;a++)for(let b=a+1;b<firsts.length;b++){
   const x=firsts[a],y=firsts[b];
   pairs.push({left:x.taskId,right:y.taskId,leftRegistryId:x.registryId,rightRegistryId:y.registryId,
    sameRegistryId:Boolean(x.registryId&&x.registryId===y.registryId),sameInner:Boolean(x.identity.inner&&x.identity.inner===y.identity.inner),
    versions:[x.version,y.version],rows:[x.detail.rows.length,y.detail.rows.length],
    sums:[x.detail.rows.reduce((s,r)=>s+Math.round(r.sum*100),0)/100,y.detail.rows.reduce((s,r)=>s+Math.round(r.sum*100),0)/100],
    differences:compareRows(x.detail.rows,y.detail.rows)});
  }
  groups.push({key,date:all[0].date,number:I.invoiceCandidateNumber(all[0]),routes,pairs});
 }
 return groups;
}

 async function readOne(page,t){
  assert.ok(I.dateIso(t)>=FROM&&I.dateIso(t)<=TO,'READ_OUTSIDE_APPROVED_RANGE');
  assert.ok(I.dateIso(t)>=START||(t.readScope==='historical_inventory_delta'&&t.scopeReasons?.length>0),'HISTORICAL_READ_NOT_IN_DELTA_PLAN');
  const task={registryId:t.registryId||undefined,supply:t.supply,invoice:t.invoiceInput};
  if(t.surface==='registry')await R.openRegistryReceipt(page,task);
  else{
   const u=new URL(t.invoiceInput.link,ORIGIN);assert.equal(u.origin,ORIGIN);
   await page.goto('about:blank');await page.goto(u.href,{waitUntil:'domcontentloaded',timeout:60000});
   await page.waitForFunction(()=>[...document.querySelectorAll('table')].some(t0=>{
    const h=[...t0.querySelectorAll('th')].map(e=>e.textContent.trim());
    return h.includes('Номер')&&h.includes('Сумма')&&h.includes('Кол.')&&h.includes('Номенклатура');
   }),undefined,{timeout:25000});
  }
  const body=await page.locator('body').innerText({timeout:15000});
  const identity=R.invoiceIdentity(page.url(),body),original=await page.evaluate(readAcceptanceTable);
  const registry=F.lookupRegistryRow(lookup,task,identity);
  if(t.surface==='registry'){
   assert.ok(identity.id===t.registryId||identity.inner===t.registry.inner,'REGISTRY_IDENTITY_NOT_CONFIRMED');
   assert.equal(registry?.id,t.registryId,'REGISTRY_LOOKUP_DIFFERENT');
  }
  if(registry){
   assert.ok(I.dateIso(registry)>=FROM&&I.dateIso(registry)<=TO,'OBSERVED_REGISTRY_DATE_OUTSIDE_RANGE');
   assert.equal(I.candidateKey(registry),t.candidateKey,'OBSERVED_REGISTRY_DOCUMENT_DIFFERENT');
  }
  const headingVersion=Number(String(original.title||'').match(/\(вер\.\s*(\d+)\)/i)?.[1]??-1);
  const headingDate=String(original.title||'').match(/(?:^|\s)от\s+(\d{2}\.\d{2}\.\d{4})/i)?.[1];
  assert.equal(headingDate,t.date,'OBSERVED_INVOICE_DATE_DIFFERENT');
  if(registry)assert.equal(headingVersion,registry.version,'OBSERVED_VERSION_CHANGED_SINCE_INVENTORY');
  if(t.surface==='registry')assert.ok(String(original.title).includes(t.registry.number),'OBSERVED_REGISTRY_NUMBER_DIFFERENT');
  const namesOnly=original.items.map(r=>({line:r.line,name:r.name,unit:r.unit}));
  const lines=body.split('\n').map(I.clean).filter(Boolean);
  const metadata={};
  for(const label of ['Внутренний номер','Поставщик','Статус','Получатель']){
   const j=lines.findIndex(x=>I.norm(x)===I.norm(label));if(j>=0)metadata[label]=lines.slice(j+1,j+3);
  }
  if(registry&&I.norm(registry.status)==='аннулирована')return {taskId:t.taskId,surface:t.surface,pass:t.pass,aliasGroup:t.aliasGroup,date:t.date,supplier:t.supplier,invoice:t.invoice,version:headingVersion,registryId:registry.id,identity,status:'excluded_annulled',registry,originalNames:namesOnly};
  let fact;
  try{fact=await F.readFoodActual(page,task,identity,lookup);}
  catch(e){
   // Preserve only already-observed invoice identity and nomenclature.
   // No mapped/ordered quantity is substituted for an unreadable fact.
   e.auditDiagnostic={identity,registry:registry||null,title:original.title,originalNames:namesOnly,visibleMetadata:metadata,acceptanceView:await page.evaluate(rawAcceptanceView).catch(()=>null)};
   throw e;
  }
  const result={taskId:t.taskId,surface:t.surface,pass:t.pass,readScope:t.readScope,scopeReasons:t.scopeReasons,aliasGroup:t.aliasGroup,date:t.date,supplier:t.supplier,invoice:t.invoice,
   version:headingVersion,registryId:registry?.id||t.registryId||null,publicId:t.invoiceInput.publicId||null,
   registry:registry||null,identity,capturedAt:new Date().toISOString(),status:'read',visibleMetadata:metadata,
   mappingIdentity:{title:original.title,items:original.items},originalNames:namesOnly,detail:null,acceptanceView:null,classification:null};
  if(fact.alcoholOnly){
   assert.ok(registry?.egais&&namesOnly.length>0&&namesOnly.every(r=>F.isAlcohol(r.name)),'ALCOHOL_ONLY_EXCLUSION_NOT_PROVEN');
   result.alcoholOnly=true;result.exclusion={reason:'ordinary_invoice_linked_to_EGAIS_all_names_explicitly_alcohol',rows:namesOnly};
   return result;
  }
  const detail=fact.detail;
  assert.equal(detail.rows.length+detail.excluded.length,detail.originalCount,'ACTUAL_ROW_COVERAGE_INCOMPLETE');
  const view=detail.originalCount?await page.evaluate(rawAcceptanceView):null;
  const prices=view?capturePrices(detail,view):new Map();
  const actualRows=detail.rows.map(r=>{
   assert.ok(prices.has(r.line),'ACCEPTANCE_PRICE_NOT_CAPTURED');
   return {...r,acceptancePrice:prices.get(r.line)};
  });
  result.detail={...detail,rows:actualRows};
  result.acceptanceView=view;
  const eligible=[],otherCandidates=[],historicalUnknown=[],excluded=[],scopeReview=[];
  for(const r of actualRows){
   const scopeReason=F.isAlcohol(r.name)?'alcohol':F.isJuice(r.name)?'juice':F.isHouseholdSupply(r.name)?'household':F.isNonFoodService(r.name)?'service':null;
   if(scopeReason){excluded.push({...r,reason:scopeReason});continue;}
   const mix=M.classify(r.name)?.id??null,produce=F.isDryPepper(r.name)?null:(P.classify(r.name)?.id??null);
   if(mix&&produce){scopeReview.push({...r,reason:'catalog_overlap',mix,produce});continue;}
   const knownSkewers=I.supplierKey(t.supplier)==='known:aish'&&t.date==='20.12.2026'&&I.invoiceCandidateNumber(t)==='3710'
    &&/\(00000002370\)\s*$/.test(r.name)&&/^шпажки\s*<узелок 9 см>\s*100 шт\./i.test(I.norm(r.name));
   if(knownSkewers){scopeReview.push({...r,reason:'explicit_household_skewers_not_yet_recognized_by_shared_filter'});continue;}
   const row={...r,mix,produce};
   if(mix||produce)eligible.push(row);
   else if(I.dateIso(t)>=OTHER_FROM)otherCandidates.push(row);
   else historicalUnknown.push(row);
  }
  result.classification={eligibleCatalogRows:eligible,otherCandidateRows:otherCandidates,historicalUnknownRows:historicalUnknown,
   excludedNonFoodRows:excluded,scopeReviewRows:scopeReview,zeroRows:detail.excluded,
   foodRowsSignature:A.factSignature(fact.foodRows),allAcceptedRowsSignature:A.factSignature(detail.rows),
   sourceScope:'F.readFoodActual; classifications are diagnostic, no import performed'};
  if(!detail.originalCount)result.requiresReview='recognized_mapping_table_contains_no_numeric_product_rows';
  return result;
 }


function reconfirmAlcoholScope(rs,key,published){
 const p=published.alcoholConflictScopeResolution;
 assert.equal(p?.disposition,'excluded_alcohol_all_representations','PRIOR_SCOPE_DISPOSITION_CHANGED');
 assert.equal(p.selectedRegistryId,null);assert.equal(p.selectedFacts,null);assert.equal(p.foodRowsAcrossAllRepresentations,0);
 const n=p.namesOnlyRepresentation,d=p.actualRepresentation;
 assert.equal(key,p.originalConflict.key);assert.equal(rs.length,2,'PRIOR_ALCOHOL_REPRESENTATION_COUNT_CHANGED');
 assert.deepEqual(rs.map(r=>r.registryId).sort(),[n.registryId,d.registryId].sort(),'PRIOR_ALCOHOL_IDENTITIES_CHANGED');
 const names=rs.find(r=>r.registryId===n.registryId),actual=rs.find(r=>r.registryId===d.registryId);
 for(const [fresh,proof] of [[names,n],[actual,d]]){
  assert.deepEqual(fresh.identity,proof.identity,'PRIOR_ALCOHOL_IDENTITY_CHANGED');assert.equal(fresh.version,proof.version,'PRIOR_ALCOHOL_VERSION_CHANGED');
  assert.equal(fresh.date,n.date);assert.equal(fresh.supplier,n.supplier);assert.equal(fresh.invoice,proof.invoice);
 }
 assert.equal(names.alcoholOnly,true);assert.equal(names.detail,null);assert.ok(names.registry?.egais);
 assert.equal(names.originalNames.length,n.originalCount);assert.deepEqual(names.originalNames,n.namesOnlyEvidence,'PRIOR_ALCOHOL_NAMES_CHANGED');
 assert.ok(names.originalNames.every(r=>F.isAlcohol(r.name)),'PRIOR_ALCOHOL_NAMES_NOT_ALL_ALCOHOL');
 assert.ok(!actual.alcoholOnly&&actual.detail);assert.equal(actual.detail.originalCount,d.originalCount);assert.deepEqual(actual.detail.excluded,[]);assert.deepEqual(actual.detail.partial,[]);
 const exact=rows=>rows.map(r=>({line:r.line,name:r.name,unit:r.unit,qty:r.qty,sum:r.sum,acceptancePrice:r.acceptancePrice}));
 assert.deepEqual(exact(actual.detail.rows),exact(d.rows),'PRIOR_ALCOHOL_ACTUAL_FACTS_CHANGED');
 assert.ok(actual.detail.rows.length>0&&actual.detail.rows.every(r=>F.isAlcohol(r.name)&&!F.isFoodRow(r)),'PRIOR_ALCOHOL_ACTUAL_NOT_ALL_ALCOHOL');
 return {key,kind:'previous_exact_alcohol_exclusion_reconfirmed',proofFile:'price-control/'+LEGACY_SCOPE_PROOF_FILE,proofSha256:LEGACY_SCOPE_PROOF_SHA256,registryIds:[n.registryId,d.registryId],selectedRegistryId:null,selectedFacts:null,foodRowsAcrossAllRepresentations:0,namesOnlyEvidence:{taskId:names.taskId,identity:names.identity,version:names.version,originalNames:names.originalNames},actualEvidence:{taskId:actual.taskId,identity:actual.identity,version:actual.version,detail:actual.detail}};
}
function reconfirmPublishedVersionGroup(state,rs,proof){
 assert.equal(proof.key,'2026-12-23\u0000known:aish\u00003753','PRIOR_REVIEWED_VERSION_KEY_CHANGED');
 assert.equal(rs.length,proof.documents.length,'PRIOR_REVIEWED_VERSION_COUNT_CHANGED');
 assert.deepEqual(rs.map(r=>r.registryId).sort(),proof.documents.map(d=>d.registryId).sort(),'PRIOR_REVIEWED_VERSION_IDENTITIES_CHANGED');
 for(const saved of proof.documents){
  const fresh=rs.find(r=>r.registryId===saved.registryId);
  assert.equal(fresh.surface,'registry','PRIOR_REVIEWED_VERSION_DIRECT_REGISTRY_MISSING');
  assert.deepEqual(fresh.identity,saved.identity,'PRIOR_REVIEWED_VERSION_INTERNAL_ID_CHANGED');
  assert.equal(fresh.version,saved.version);assert.equal(fresh.date,saved.date);
  assert.equal(fresh.registry?.number||fresh.invoice,saved.invoice);
  assert.equal(fresh.registry?.supplier||fresh.supplier,saved.supplier);
  assert.ok(fresh.detail&&!fresh.alcoholOnly);assert.equal(fresh.detail.originalCount,saved.originalCount);
  assert.ok(factsEqual(fresh.detail.rows,saved.items),'PRIOR_REVIEWED_VERSION_FACTS_CHANGED');
  assert.deepEqual(fresh.detail.excluded,saved.excluded);assert.deepEqual(fresh.detail.partial,saved.partial);
  const readings=state.readings.filter(r=>r.status==='read'&&r.registryId===saved.registryId);
  for(const surface of new Set(readings.map(r=>r.surface))){
   const pair=readings.filter(r=>r.surface===surface);
   assert.equal(pair.length,2,'PRIOR_REVIEWED_VERSION_REPEAT_COVERAGE');assert.deepEqual(pair.map(r=>r.pass).sort(),[1,2]);
   for(const r of pair){assert.equal(r.version,saved.version);assert.ok(factsEqual(r.detail?.rows,saved.items),'PRIOR_REVIEWED_VERSION_REPEAT_FACTS_CHANGED');assert.deepEqual(r.detail?.excluded,saved.excluded);assert.deepEqual(r.detail?.partial,saved.partial);}
  }
 }
 const canonical=rs.find(r=>r.registryId===proof.canonicalRegistryId);
 assert.equal(canonical.version,2);assert.equal(canonical.registry?.number,'УТАГ0003753');return canonical;
}
function reconcileReadings(state,known,published,reviewedVersionProof=null){
 const conflicts=[],revisions=[],scopeResolutions=[],docs=[],unique=[],byId=new Map();
 for(const r of state.readings.filter(x=>x.status==='read')){const k=(r.registryId||r.publicId)+'|v'+r.version;if(!byId.has(k))byId.set(k,[]);byId.get(k).push(r);}
 const sig=r=>r.alcoholOnly?JSON.stringify(r.originalNames):JSON.stringify({facts:cleanFacts(r.detail.rows),excluded:r.detail.excluded});
 for(const [key,rs] of byId){if(new Set(rs.map(sig)).size!==1)conflicts.push({type:'same_identity_changed_facts',key,taskIds:rs.map(x=>x.taskId)});unique.push(rs.find(x=>x.surface==='registry')||rs[0]);}
 const groups=new Map();for(const r of unique){const k=I.candidateKey(r);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
 const docOf=r=>({date:r.date,supplier:r.registry?.supplier||r.supplier,invoice:r.registry?.number||r.invoice,registryId:r.registryId,identity:r.identity,version:r.version,items:(r.detail?.rows||[]).map(x=>({...x,mix:M.classify(x.name)?.id??null,produce:F.isDryPepper(x.name)?null:(P.classify(x.name)?.id??null),nonFood:!F.isFoodRow(x)})),originalCount:r.detail?.originalCount??r.originalNames.length,excluded:r.detail?.excluded||[],partial:r.detail?.partial||[],factSignature:r.classification?.foodRowsSignature||null,alcoholOnly:!!r.alcoholOnly});
 for(const [key,rs] of groups){
  if(key===published?.alcoholConflictScopeResolution?.originalConflict?.key){
   try{scopeResolutions.push(reconfirmAlcoholScope(rs,key,published));}catch(e){conflicts.push({type:'previous_alcohol_scope_proof_changed',key,registryIds:rs.map(r=>r.registryId),reason:safeError(e)});}continue;
  }
  if(key===reviewedVersionProof?.key){
   try{const kept=reconfirmPublishedVersionGroup(state,rs,reviewedVersionProof);docs.push(docOf(kept));revisions.push({key,kind:'previous_exact_version_replacement_reconfirmed',keptRegistryId:kept.registryId,keptVersion:kept.version,discardedRegistryIds:rs.filter(r=>r!==kept).map(r=>r.registryId),proofFile:'price-control/'+RECONCILIATION_FILE,proofSha256:RECONCILIATION_SHA256});}
   catch(e){conflicts.push({type:'previous_version_proof_changed',key,registryIds:rs.map(r=>r.registryId),reason:safeError(e)});}continue;
  }
  const isAish=I.supplierKey(rs[0].supplier)==='known:aish',max=Math.max(...rs.map(r=>r.version));let current=rs.filter(r=>r.version===max);
  if(isAish){for(const r of rs){const routes=state.readings.filter(x=>x.registryId===r.registryId&&x.status==='read');for(const surface of new Set(routes.map(x=>x.surface))){const pair=routes.filter(x=>x.surface===surface);if(pair.length!==2||new Set(pair.map(x=>x.pass)).size!==2||new Set(pair.map(sig)).size!==1)conflicts.push({type:'aish_repeat_not_stable',key,registryId:r.registryId,surface,taskIds:pair.map(x=>x.taskId)});}}
   const exactKnown=(known.cases||[]).find(c=>c.date===rs[0].date&&rs.some(r=>r.registryId===c.canonicalRegistryId)&&rs.some(r=>r.registryId===c.discardedRegistryId));
   if(exactKnown&&rs.some(r=>![exactKnown.canonicalRegistryId,exactKnown.discardedRegistryId].includes(r.registryId)&&r.version>=exactKnown.canonicalVersion)){conflicts.push({type:'additional_aish_version_requires_review',key,registryIds:rs.map(r=>r.registryId)});continue;}
   if(exactKnown){const full=rs.find(r=>r.registryId===exactKnown.canonicalRegistryId),short=rs.find(r=>r.registryId===exactKnown.discardedRegistryId);
    if(full.version===exactKnown.canonicalVersion&&short.version===exactKnown.discardedVersion&&factsEqual(full.detail?.rows,exactKnown.canonicalFacts)&&factsEqual(short.detail?.rows,exactKnown.aliasFacts)){current=[full];revisions.push({key,kind:'previous_exact_alias_resolution_reconfirmed',keptRegistryId:full.registryId,discardedRegistryId:short.registryId,versions:rs.map(r=>({id:r.registryId,version:r.version}))});}
    else {conflicts.push({type:'previous_alias_proof_changed',key,registryIds:rs.map(r=>r.registryId)});continue;}
   }else if(rs.length>1){
    if(new Set(rs.map(r=>r.version)).size!==1||new Set(rs.map(sig)).size!==1){conflicts.push({type:'new_aish_alias_or_version_difference_requires_review',key,registryIds:rs.map(r=>r.registryId)});continue;}
    const full=rs.filter(r=>/^УТАГ/i.test(r.registry?.number||r.invoice));if(full.length!==1){conflicts.push({type:'aish_full_source_not_unique',key});continue;}current=full;
    revisions.push({key,kind:'identical_full_and_short_facts',keptRegistryId:full[0].registryId,discardedRegistryIds:rs.filter(r=>r!==full[0]).map(r=>r.registryId)});
   }else if(!/^УТАГ/i.test(rs[0].registry?.number||rs[0].invoice)){conflicts.push({type:'aish_full_source_missing',key});continue;}
  }else if(current.length>1){if(new Set(current.map(sig)).size!==1){conflicts.push({type:'same_version_conflicting_representations',key,registryIds:current.map(r=>r.registryId)});continue;}revisions.push({key,kind:'identical_same_version_representations',registryIds:current.map(r=>r.registryId)});current=[current.find(r=>r.surface==='registry')||current[0]];}
  if(rs.some(r=>r.version<max))revisions.push({key,kind:'separately_read_source_versions',retainedVersion:max,versions:rs.map(r=>({registryId:r.registryId,invoice:r.invoice,version:r.version,rows:r.detail?.rows||[],excluded:r.detail?.excluded||[]}))});
  for(const r of current)if(!r.alcoholOnly)docs.push(docOf(r));
 }
 return {conflicts,revisions,scopeResolutions,docs,rawDocs:unique.filter(r=>!r.alcoholOnly).map(docOf),nonFoodDocs:unique.filter(r=>r.alcoholOnly).map(r=>({...docOf(r),excludedNames:r.originalNames}))};
}
function verifyPreviousEvidence(previousText,reconciliationText,classificationText,summaryText,revisionSummaryText,legacyScopeText){
 // This validates the already-published December 25 evidence as an inventory
 // baseline. Fresh source conflicts must still be reviewed independently.
 assert.equal(hash(previousText),PREVIOUS_SHA256,'PREVIOUS_INVENTORY_BYTES_CHANGED');
 const previous=JSON.parse(previousText);
 assert.equal(previous.complete,false,'PREVIOUS_RAW_COMPLETION_STATE_CHANGED');
 assert.equal(previous.allowsPublication,false);assert.equal(previous.wholeYearAcceptanceVerified,false);
 assert.equal(previous.registry?.complete,true,'PREVIOUS_INVENTORY_NOT_COMPLETE');
 assert.equal(previous.registryInventory.length,1287);assert.equal(new Set(previous.registryInventory.map(r=>r.id)).size,1287);assert.equal(new Set(previous.registryInventory.map(r=>r.inner)).size,1287);assert.equal(previous.betaInventory.length,1068);
 assert.equal(previous.registry.from,FROM);assert.equal(previous.registry.to,previousTo);assert.ok(previous.registryInventory.every(r=>r.iso>=FROM&&r.iso<=previousTo));
 assert.deepEqual(previous.errors,[],'PREVIOUS_SOURCE_HAS_UNREVIEWED_READ_ERRORS');assert.deepEqual(previous.fatalErrors,[],'PREVIOUS_SOURCE_HAS_UNREVIEWED_FATAL_ERRORS');
 assert.deepEqual(previous.selectedTaskCoverage,{expected:25,completed:25,successful:25,failed:0});
 assert.equal(previous.plan.tasks.length,25);assert.equal(previous.readings.length,25);assert.ok(previous.readings.every(r=>r.status==='read'));
 assert.equal(new Set(previous.readings.map(r=>r.taskId)).size,25);assert.deepEqual(previous.readings.map(r=>r.taskId).sort(),previous.plan.tasks.map(t=>t.taskId).sort());
 assert.equal(previous.rawDocs.length,8);assert.equal(new Set(previous.rawDocs.map(d=>d.registryId)).size,8);
 assert.equal(hash(reconciliationText),RECONCILIATION_SHA256,'PUBLISHED_RECONCILIATION_CHANGED');
 const reconciliation=JSON.parse(reconciliationText);
 assert.equal(reconciliation.schema,'price-control-exact-correction-reconciliation-v1');
 assert.equal(reconciliation.sourceRunId,PREVIOUS_RUN);assert.equal(reconciliation.sourceAttempt,2);assert.equal(reconciliation.sourceArtifactId,17904496031);assert.equal(reconciliation.sourceJsonSha256,PREVIOUS_SHA256);
 assert.equal(reconciliation.sourceCommit,previous.sourceCommit);assert.equal(reconciliation.sourceComplete,false);assert.equal(reconciliation.sourceWorkflowConclusion,'failure');
 assert.equal(reconciliation.reviewed,true);assert.equal(reconciliation.allSourceReadsSucceeded,true);assert.deepEqual(reconciliation.sourceReadCoverage,previous.selectedTaskCoverage);
 assert.equal(reconciliation.unresolvedFoodConflicts,0);assert.equal(reconciliation.sourceConflicts.length,2);assert.deepEqual(previous.conflicts,reconciliation.sourceConflicts,'PREVIOUS_SOURCE_HAS_UNREVIEWED_CONFLICTS');
 assert.deepEqual(reconciliation.sourceDocuments,previous.rawDocs,'PREVIOUS_REVIEW_RAW_DOCUMENTS_CHANGED');
 assert.deepEqual(reconciliation.historicalInventoryDeltaCandidates,previous.olderDeltaCandidates);assert.ok(Object.values(previous.olderDeltaCandidates).every(a=>Array.isArray(a)&&a.length===0));
 assert.equal(reconciliation.olderFactsReread,false);assert.equal(reconciliation.wholeYearAcceptanceVerified,false);
 assert.deepEqual(reconciliation.selectedRegistryIds,['84186432','84047697','84112354','84155467']);
 const exactFacts=rows=>rows.map(r=>[r.line,r.name,r.unit,r.qty,r.sum,r.acceptancePrice]);
 const selected=new Set(reconciliation.selectedRegistryIds),rawById=new Map(previous.rawDocs.map(d=>[d.registryId,d]));
 assert.equal(reconciliation.aliasReviews.length,2);
 const expectedAliases=[['24.12.2026','84186432','84160560'],['25.12.2026','84155467','84228092']];
 for(const [date,fullId,shortId] of expectedAliases){
  const review=reconciliation.aliasReviews.find(r=>r.selectedRegistryId===fullId&&r.rejectedRegistryId===shortId);assert.ok(review,'PREVIOUS_EXACT_ALIAS_REVIEW_MISSING');
  assert.equal(review.date,date);assert.equal(review.exactDuplicate,false);
  const full=rawById.get(fullId),short=rawById.get(shortId);assert.ok(full&&short);assert.equal(full.date,date);assert.equal(short.date,date);assert.equal(I.candidateKey(full),I.candidateKey(short));
  assert.equal(full.items.length,short.items.length);const differences=[];
  for(let i=0;i<full.items.length;i++){const a=full.items[i],b=short.items[i],changed={};assert.equal(a.line,b.line);assert.equal(a.unit,b.unit);assert.equal(a.sum,b.sum);
   for(const f of ['line','name','unit','qty','sum','acceptancePrice','mix','produce','nonFood'])if(a[f]!==b[f])changed[f]={selectedFull:a[f],rejectedShort:b[f]};
   if(Object.keys(changed).length)differences.push({line:a.line,sku:String(a.name).match(/\(([^()]*)\)\s*$/)[1],differences:changed});}
  assert.deepEqual(review.differences,differences,'PREVIOUS_ALIAS_DIFFERENCES_CHANGED');
 }
 const replacement=reconciliation.openVersionReplacement,old=rawById.get('84062131'),current=rawById.get('84186432');
 assert.deepEqual([replacement.previousRegistryId,replacement.selectedRegistryId],['84062131','84186432']);assert.equal(old.version,1);assert.equal(current.version,2);
 assert.equal(replacement.date,'24.12.2026');assert.equal(replacement.invoice,'УТАГ0003760');
 assert.deepEqual(replacement.removedRows,old.items.filter(r=>r.line===6));assert.equal(replacement.removedRows.length,1);
 assert.deepEqual(exactFacts(replacement.removedRows),[[6,'Киви,кг. (00000002498)','кг.',3.5,1342.6,383.6]]);
 const retained=old.items.filter(r=>r.line!==6);assert.equal(retained.length,26);assert.equal(current.items.length,26);
 assert.deepEqual(exactFacts(retained).map(r=>r.slice(1)),exactFacts(current.items).map(r=>r.slice(1)),'PREVIOUS_V2_CHANGED_MORE_THAN_REVIEWED_KIWI');
 assert.equal(hash(classificationText),CLASSIFICATION_SHA256,'PUBLISHED_HOUSEHOLD_SCOPE_PROOF_CHANGED');
 const classification=JSON.parse(classificationText),household=rawById.get('84175627');
 assert.equal(classification.schema,'price-control-exact-household-scope-review-v1');assert.equal(classification.sourceRunId,PREVIOUS_RUN);assert.equal(classification.sourceAttempt,2);assert.equal(classification.sourceJsonSha256,PREVIOUS_SHA256);assert.equal(classification.reviewed,true);
 assert.equal(classification.generalFilterChanged,false);assert.equal(classification.supplierWideExclusion,false);assert.equal(classification.acceptedFoodRows,0);assert.equal(classification.excludedRows,15);assert.equal(classification.excludedAmount,31893.1);
 assert.deepEqual(classification.document,Object.fromEntries(Object.entries(household).filter(([k])=>k!=='items')));
 assert.deepEqual(exactFacts(classification.rows),exactFacts(household.items));assert.ok(classification.rows.every(r=>r.reviewedScope==='household'));assert.deepEqual(classification.manualScopeLines,[2,5,10,11]);
 assert.equal(reconciliation.householdScopeReview,CLASSIFICATION_FILE);
 assert.equal(hash(summaryText),PREVIOUS_SUMMARY_SHA256,'PUBLISHED_PREVIOUS_DAY_SUMMARY_CHANGED');
 assert.equal(hash(revisionSummaryText),REVISION_SUMMARY_SHA256,'PUBLISHED_REVISED_OVERLAP_SUMMARY_CHANGED');
 const summary=JSON.parse(summaryText),revisionSummary=JSON.parse(revisionSummaryText),summaries=[summary,revisionSummary],publishedIds=[];
 const controls={'24.12.2026':{documents:3,rows:37,amount:85160.11,counts:{produce:26,other:4,mix:7},excludedZero:1,excludedNonFood:0},'25.12.2026':{documents:1,rows:18,amount:43443.33,counts:{produce:16,other:1,mix:1},excludedZero:0,excludedNonFood:15}};
 const datesSeen=new Set();
 for(const s of summaries){
  assert.equal(s.sourceRunId,PREVIOUS_RUN);assert.equal(s.sourceAttempt,2);assert.equal(s.sourceArtifactId,17904496031);assert.equal(s.sourceAuditSha256,PREVIOUS_SHA256);assert.equal(s.sourceCommit,previous.sourceCommit);assert.equal(s.sourceWorkflowConclusion,'failure');
  assert.equal(s.sourceConflictsReviewed,2);assert.equal(s.unresolvedFoodConflicts,0);assert.equal(s.reconciliationFile,RECONCILIATION_FILE);
  assert.equal(s.registry.inventoryRows,1287);assert.equal(s.registry.betaInventorySupplies,1068);assert.equal(s.registry.selectedReadTasks,25);assert.equal(s.registry.selectedReadTasksSuccessful,25);assert.equal(s.registry.selectedReadErrors,0);assert.equal(s.registry.wholeYearAcceptanceVerified,false);
  assert.equal(s.existingFactsThrough23Unchanged,true);assert.equal(s.pricePeriodsThrough23Unchanged,true);
  assert.equal(s.auditDocuments.length,s.dates.length);assert.equal(new Set(s.auditDocuments.map(d=>d.registryId)).size,s.auditDocuments.length);
  const dates=new Set(s.auditDocuments.map(d=>d.date));assert.equal(dates.size,1);const date=[...dates][0],control=controls[date];assert.ok(control);assert.ok(!datesSeen.has(date));datesSeen.add(date);
  assert.equal(s.auditDocuments.length,control.documents);assert.equal(s.accepted,control.rows);assert.equal(s.amount,control.amount);assert.deepEqual(s.counts,control.counts);assert.equal(s.excludedZero,control.excludedZero);assert.equal(s.excludedNonFood,control.excludedNonFood);
  for(const d of s.auditDocuments){const raw=rawById.get(d.registryId);assert.ok(raw&&selected.has(d.registryId),'PREVIOUS_SUMMARY_DOCUMENT_NOT_SELECTED');
   for(const f of ['date','supplier','invoice','version','originalCount'])assert.equal(d[f],raw[f]);assert.deepEqual(d.identity,raw.identity);
   assert.deepEqual(exactFacts(d.rows),exactFacts(raw.items),'PREVIOUS_SUMMARY_FACTS_DIFFER_FROM_RAW');assert.deepEqual(d.zeroRows,raw.excluded);assert.deepEqual(d.partial,raw.partial);publishedIds.push(d.registryId);}
  assert.equal(s.auditDocuments.reduce((n,d)=>n+d.rows.length,0),s.accepted);assert.equal(s.auditDocuments.reduce((n,d)=>n+d.rows.reduce((c,r)=>c+Math.round(r.sum*100),0),0),Math.round(s.amount*100));
 }
 assert.deepEqual([...datesSeen].sort(),['24.12.2026','25.12.2026']);assert.deepEqual(publishedIds.sort(),[...selected].sort());
 assert.equal(hash(legacyScopeText),LEGACY_SCOPE_PROOF_SHA256,'LEGACY_ALCOHOL_SCOPE_PROOF_CHANGED');
 const legacyPublished=JSON.parse(legacyScopeText);assert.equal(legacyPublished.sourceRunId,LEGACY_SCOPE_RUN);assert.equal(legacyPublished.sourceJsonSha256,LEGACY_SCOPE_SOURCE_SHA256);
 // No fresh conflict is bypassed using the stored December 24/25 reviews.
 return {previous,reconciliation,classification,summary,revisionSummary,legacyPublished,reviewedVersionProof:null};
}
async function run(){
 const output=process.env.AUDIT_RESULT_FILE||'/tmp/price-control-through-20261229/price-control-range-actual.json';
 const input=process.env.SOURCE_INVENTORY_FILE||'/tmp/source-inventory/price-control-range-actual.json';
 const state={schema:'price-control-bounded-actual-audit-v1',complete:false,allowsPublication:false,wholeYearAcceptanceVerified:false,sourceCommit:process.env.GITHUB_SHA||null,from:START,to:TO,inventoryFrom:FROM,sourceBoundary:SOURCE_BOUNDARY,todayIncluded:true,excludedToday:null,excludedFrom:'2026-12-30',startedAt:new Date().toISOString(),stage:'starting',readings:[],errors:[],fatalErrors:[],docs:[],rawDocs:[],registryInventory:[],betaInventory:[],aliasComparisons:[]};
 fs.mkdirSync(path.dirname(output),{recursive:true});const checkpoint=()=>{state.registryTrace=registryTrace;state.updatedAt=new Date().toISOString();state.aliasComparisons=aliasComparisons(state.readings);state.selectedTaskCoverage={expected:state.plan?.tasks.length||0,completed:state.readings.length+state.errors.length,successful:state.readings.length,failed:state.errors.length};fs.writeFileSync(output+'.tmp',JSON.stringify(state,null,2)+'\n');fs.renameSync(output+'.tmp',output);};
 let browser,context;
 try{
  checkpoint();const previousText=fs.readFileSync(input,'utf8'),reconciliationText=fs.readFileSync(path.join(pc,RECONCILIATION_FILE),'utf8'),classificationText=fs.readFileSync(path.join(pc,CLASSIFICATION_FILE),'utf8'),summaryText=fs.readFileSync(path.join(pc,PREVIOUS_SUMMARY_FILE),'utf8'),revisionSummaryText=fs.readFileSync(path.join(pc,REVISION_SUMMARY_FILE),'utf8'),legacyScopeText=fs.readFileSync(path.join(pc,LEGACY_SCOPE_PROOF_FILE),'utf8'),saved=baseline(pc);
  const {previous,legacyPublished,reviewedVersionProof}=verifyPreviousEvidence(previousText,reconciliationText,classificationText,summaryText,revisionSummaryText,legacyScopeText);
  assert.equal(typeof F.isNonFoodService,'function','APPROVED_SERVICE_SCOPE_MISSING');
  state.previousInventory={runId:PREVIOUS_RUN,jsonSha256:hash(previousText),registryRows:previous.registryInventory.length,betaSupplies:previous.betaInventory.length,sourceComplete:previous.complete,inventoryComplete:previous.registry.complete};
  state.previousReconciliationProof={file:'price-control/'+RECONCILIATION_FILE,sha256:hash(reconciliationText),previousRawSha256:PREVIOUS_SHA256,previousNormalizationApplied:false,originalSourceComplete:false,originalConflictCount:2,appliedToCurrentEvidence:false};
  state.previousClassificationProof={file:'price-control/'+CLASSIFICATION_FILE,sha256:hash(classificationText),appliedToCurrentEvidence:false};
  state.previousPublicationSummaries=[{file:'price-control/'+PREVIOUS_SUMMARY_FILE,sha256:hash(summaryText)},{file:'price-control/'+REVISION_SUMMARY_FILE,sha256:hash(revisionSummaryText)}];
  state.legacyNonFoodScopeProof={file:'price-control/'+LEGACY_SCOPE_PROOF_FILE,sha256:hash(legacyScopeText)};
  state.historicalCoverageBoundary={priorFinalScopeLedger:'price-control/receipt_missing_audit_20261220_summary.json',priorCandidateGroupsAccounted:395,priorStoredReviewGroupsNotReread:69,priorLegacyScopeProof:'price-control/receipt_legacy_scope_resolution_20261220.json',unchangedHistoricalFactsReread:false,wholeYearAcceptanceVerified:false,newHistoricalScope:'Only metadata additions or identity/version/annulment changes since run '+PREVIOUS_RUN+'; read all available representations for each affected group.'};
  state.baseline={referenceCommit:'3222ca62c41a2509f9e071e030c32f37b80ecca2',savedCandidateGroups:new Set(saved.map(I.candidateKey)).size,latestReceiptDate:saved.map(I.dateIso).sort().at(-1),containsTargetDay:saved.some(d=>I.dateIso(d)===TO)};assert.ok(state.baseline.latestReceiptDate<=TO,'BASELINE_CONTAINS_RECEIPTS_AFTER_CUTOFF');
  const {chromium}=require('playwright');browser=await chromium.launch({headless:true,...(process.env.MIX_CHROME_EXECUTABLE?{executablePath:process.env.MIX_CHROME_EXECUTABLE}:{})});context=await browser.newContext({storageState:process.env.DOCSINBOX_STORAGE_STATE});
  state.stage='reading_inventory';checkpoint();const reg=await fullRegistry(context,FROM);state.registry=reg.diagnostics;
  assert.ok(reg.diagnostics.complete&&reg.diagnostics.from===FROM&&reg.diagnostics.to===TO,'FULL_REGISTRY_INCOMPLETE');state.registryInventory=reg.rows.filter(r=>r.iso>=FROM&&r.iso<=TO);
  assert.equal(new Set(state.registryInventory.map(x=>x.id)).size,state.registryInventory.length);checkpoint();
  const beta=await readBetaInventory(context);state.beta=beta.diagnostics;state.betaInventory=beta.supplies.filter(s=>I.dateIso(s)>=FROM&&I.dateIso(s)<=TO);
  state.inventoryDelta=inventoryDelta(state.registryInventory,state.betaInventory,previous);state.inventoryReview=I.inventoryReview(state.registryInventory,saved,{from:FROM,to:TO});
  state.olderDeltaCandidates=historicalCandidates(state.inventoryDelta);
  state.plan=buildPlan(state.registryInventory,state.betaInventory,state.inventoryDelta);
  state.excludedRegistry=state.registryInventory.filter(r=>state.plan.selectedCandidateKeys.includes(I.candidateKey(r))&&(annulled(r)||egais(r)));
  state.betaEgais=state.betaInventory.filter(s=>I.dateIso(s)>=START).flatMap(s=>s.invoices.filter(egais).map(i=>({date:s.date,supplier:s.supplier,invoice:i.number})));
  state.stage='inventory_verified_reading_receipts';lookup={byId:new Map(state.registryInventory.map(r=>[r.id,r])),byInner:new Map(state.registryInventory.map(r=>[r.inner,r]))};checkpoint();assert.ok(state.plan.tasks.length<=MAX_TASKS,'BOUNDED_TASK_LIMIT_EXCEEDED');
  console.log('BOUNDED_PLAN '+JSON.stringify({from:START,to:TO,inventoryRows:state.registryInventory.length,betaSupplies:state.betaInventory.length,tasks:state.plan.taskCount,olderNewRegistry:state.olderDeltaCandidates.newRegistry.length,olderChangedRegistry:state.olderDeltaCandidates.changedRegistry.length,olderNewBeta:state.olderDeltaCandidates.newBeta.length,historicalReadTasks:state.plan.historicalTasks}));
  let next=0;async function worker(){const page=await context.newPage();try{while(next<state.plan.tasks.length){const t=state.plan.tasks[next++];let result,problem;for(let attempt=0;attempt<2;attempt++){try{result=await readOne(page,t);break;}catch(e){problem=e;}}if(result)state.readings.push(result);else state.errors.push({taskId:t.taskId,surface:t.surface,pass:t.pass,registryId:t.registryId,date:t.date,supplier:t.supplier,invoice:t.invoice,reason:safeError(problem),diagnostic:problem?.auditDiagnostic||null});checkpoint();}}finally{await page.close();}}
  const workers=await Promise.allSettled(Array.from({length:3},worker));for(const w of workers)if(w.status==='rejected')state.fatalErrors.push(safeError(w.reason));
  const known=JSON.parse(fs.readFileSync(path.join(pc,'receipt_alias_resolution_20261220.json'),'utf8'));Object.assign(state,reconcileReadings(state,known,legacyPublished,reviewedVersionProof));state.previousReconciliationProof.reconfirmedCurrentVersionGroups=state.revisions.filter(r=>r.kind==='previous_exact_version_replacement_reconfirmed').map(r=>r.key);state.previousReconciliationProof.appliedToCurrentEvidence=state.previousReconciliationProof.reconfirmedCurrentVersionGroups.length>0;state.previousReconciliationProof.factsCopiedFromPreviousEvidence=false;
  if(state.inventoryDelta.missingPriorRegistry.length)state.conflicts.push({type:'prior_inventory_records_disappeared',registryIds:state.inventoryDelta.missingPriorRegistry.map(r=>r.id)});
  const olderTasks=state.plan.tasks.filter(t=>t.readScope==='historical_inventory_delta'),doneIds=new Set(state.readings.map(r=>r.taskId));
  state.olderDeltaReadCoverage={expectedTasks:olderTasks.length,completedTasks:olderTasks.filter(t=>doneIds.has(t.taskId)).length,errors:state.errors.filter(e=>olderTasks.some(t=>t.taskId===e.taskId)),unaccountedTaskIds:olderTasks.filter(t=>!doneIds.has(t.taskId)).map(t=>t.taskId),excludedRegistry:state.excludedRegistry.filter(r=>r.iso<START),excludedBetaTTN:state.olderDeltaCandidates.newBeta.filter(egais),requiresReviewBeforeHistoricalChanges:true};
  state.inventoryDelta.historicalRowsRead=state.readings.some(r=>I.dateIso(r)<START&&r.status==='read'&&r.detail);
  state.olderDocuments=state.docs.filter(d=>day(d.date)<START);state.stage='source_evidence_complete';
  state.complete=state.readings.length===state.plan.tasks.length&&!state.errors.length&&!state.fatalErrors.length&&!state.conflicts.length;state.finishedAt=new Date().toISOString();
  state.summary={complete:state.complete,readTasks:state.plan.tasks.length,successful:state.readings.length,errors:state.errors.length,conflicts:state.conflicts.length,canonicalDocuments:state.docs.length,canonicalAcceptedRows:state.docs.reduce((n,d)=>n+d.items.length,0),newDayDocuments:state.docs.filter(d=>day(d.date)===TO).length,overlapDocuments:state.docs.filter(d=>day(d.date)===START).length,historicalReadTasks:state.plan.historicalTasks,historicalDocuments:state.olderDocuments.length,historicalUnaccountedTasks:state.olderDeltaReadCoverage.unaccountedTaskIds.length,previousExactScopeResolutions:state.scopeResolutions.length,wholeYearAcceptanceVerified:false,allowsPublication:false};checkpoint();console.log('BOUNDED_AUDIT_RESULT '+JSON.stringify(state.summary));if(!state.complete)process.exitCode=1;
 }catch(e){state.fatalErrors.push(safeError(e));state.stage='failed_with_partial_evidence';checkpoint();console.error('BOUNDED_AUDIT_ERROR '+safeError(e));process.exitCode=1;}
 finally{if(context)await context.close();if(browser)await browser.close();}
}
module.exports={buildPlan,inventoryDelta,historicalCandidates,reconcileReadings,reconfirmAlcoholScope,capturePrices,verifyPreviousEvidence,reconfirmPublishedVersionGroup,SOURCE_BOUNDARY};
if(require.main===module)run();
