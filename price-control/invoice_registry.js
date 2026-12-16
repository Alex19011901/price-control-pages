'use strict';
// Read-only cross-check of the original DocsInBox invoice registry and Beta supplies.
// The registry's real DataTables request is captured from the UI; only pagination is replayed.
const assert=require('node:assert/strict');
const {aishKey,factSignature}=require('./actual_invoice_rows');
const ORIGIN='https://dxbx.ru';
const REGISTRY=ORIGIN+'/index#app/list/invoice';
const SEARCH='/app/invoice/search';
const clean=x=>String(x??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
const supplierName=x=>clean(x).replace(/\s+\(\d{10,12}(?:\s*\/[^)]*)?\)\s*$/,'').trim();
const norm=x=>clean(x).toLowerCase().replace(/ё/g,'е');
const day=x=>{const m=String(x??'').match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s|$)/);return m?m[3]+'-'+m[2]+'-'+m[1]:'';};
const ru=x=>String(x??'').slice(0,10);
const todayMsk=()=>new Date(Date.now()+10800000).toISOString().slice(0,10);
const activeStart=(floor,days=45)=>[floor,new Date(Date.parse(todayMsk()+'T12:00:00Z')-days*86400000).toISOString().slice(0,10)].sort().at(-1);
const annulled=r=>norm(r.status)==='аннулирована';
function paginationBody(body,contentType,start,length,draw){
 if(/application\/json/i.test(contentType)){
  const obj=JSON.parse(body);
  for(const k of ['start','length','draw'])assert.ok(Object.hasOwn(obj,k),'REGISTRY_PAGING_FIELD_MISSING');
  for(const [k,v] of Object.entries({start,length,draw}))obj[k]=typeof obj[k]==='string'?String(v):v;
  return JSON.stringify(obj);
 }
 if(/application\/x-www-form-urlencoded/i.test(contentType)){
  const q=new URLSearchParams(body);
  for(const [k,v] of Object.entries({start,length,draw})){assert.ok(q.has(k),'REGISTRY_PAGING_FIELD_MISSING');q.set(k,String(v));}
  return q.toString();
 }
 throw Error('REGISTRY_UNSUPPORTED_REQUEST_ENCODING');
}
function validateRows(json,expectedTotal,expectedCount){
 assert.ok(json&&Array.isArray(json.data),'REGISTRY_INVALID_RESPONSE');
 const total=Number(json.recordsFiltered);
 assert.ok(Number.isSafeInteger(total)&&total>=0,'REGISTRY_INVALID_TOTAL');
 if(expectedTotal!==undefined)assert.equal(total,expectedTotal,'REGISTRY_CHANGED_DURING_PAGINATION');
 if(expectedCount!==undefined)assert.equal(json.data.length,expectedCount,'REGISTRY_INCOMPLETE_PAGE');
 return total;
}
function normalizeRow(x){
 const r={id:String(x.DT_RowId??''),inner:clean(x.innerNumber),date:ru(x.date),iso:day(x.date),number:clean(x.number),egais:clean(x.egaisId),supplier:supplierName(x.supplier),version:Number(x.invoiceVersion),status:clean(x.status)};
 assert.ok(/^\d+$/.test(r.id)&&r.inner&&r.iso&&r.number&&r.supplier&&Number.isInteger(r.version)&&r.version>=0&&r.status,'REGISTRY_INVALID_ROW');
 return r;
}
async function readRegistry(context,startIso){
 const p=await context.newPage();
 try{
  const response=p.waitForResponse(r=>{const u=new URL(r.url());return u.origin===ORIGIN&&u.pathname===SEARCH&&r.request().method()==='POST';},{timeout:45000});
  await p.goto(REGISTRY,{waitUntil:'domcontentloaded',timeout:60000});
  const first=await response;
  assert.equal(first.status(),200,'REGISTRY_HTTP_ERROR');
  const req=first.request(),url=new URL(req.url());
  assert.equal(url.origin,ORIGIN);
  assert.equal(url.pathname,SEARCH);
  const headers=req.headers(),ct=headers['content-type']||'';
  const original=req.postData();
  assert.ok(original&&ct,'REGISTRY_REQUEST_MISSING');
  const query=/application\/json/i.test(ct)?JSON.parse(original):Object.fromEntries(new URLSearchParams(original));
  const size=Number(query.length),start=Number(query.start),draw=Number(query.draw);
  assert.ok(Number.isInteger(size)&&size>0&&size<=2000&&start===0&&Number.isInteger(draw),'REGISTRY_UNEXPECTED_FIRST_PAGE');
  const search=query.search?.value??query['search[value]']??'';
  assert.equal(clean(search),'','REGISTRY_SEARCH_FILTER_ACTIVE');
  const body=await first.json(),total=validateRows(body);
  assert.equal(body.data.length,Math.min(size,total),'REGISTRY_INCOMPLETE_FIRST_PAGE');
  // Verify the visible date period covers the complete interval requested by the importer.
  await p.waitForFunction(()=>[...document.querySelectorAll('input')].some(e=>e.getBoundingClientRect().width>0&&/^\d{2}\.\d{2}\.\d{4}\s*[-–—]\s*\d{2}\.\d{2}\.\d{4}$/.test(e.value)),undefined,{timeout:15000});
  const periods=await p.evaluate(()=>[...document.querySelectorAll('input')].filter(e=>e.getBoundingClientRect().width>0&&/^\d{2}\.\d{2}\.\d{4}\s*[-–—]\s*\d{2}\.\d{2}\.\d{4}$/.test(e.value)).map(e=>e.value));
  assert.equal(new Set(periods).size,1,'REGISTRY_AMBIGUOUS_DATE_PERIOD');
  const [from,to]=periods[0].split(/\s*[-–—]\s*/).map(day);
  assert.ok(from&&to&&from<=startIso&&to>=todayMsk(),'REGISTRY_DATE_RANGE_INCOMPLETE');
  const replayHeaders={'content-type':ct,accept:'application/json',origin:ORIGIN,referer:ORIGIN+'/index'};
  for(const k of ['x-requested-with','x-csrf-token','x-xsrf-token'])if(headers[k])replayHeaders[k]=headers[k];
  const all=body.data.slice();
  assert.ok(total<=50000,'REGISTRY_PAGINATION_LIMIT');
  let pages=1;
  for(let offset=size;offset<total;offset+=size){
   const res=await context.request.post(url.href,{data:paginationBody(original,ct,offset,size,draw+pages),headers:replayHeaders,timeout:30000,maxRedirects:0});
   try{
    assert.equal(res.status(),200,'REGISTRY_PAGE_HTTP_ERROR');
    const json=await res.json();
    validateRows(json,total,Math.min(size,total-offset));
    all.push(...json.data);pages++;
   }finally{await res.dispose();}
  }
  assert.equal(all.length,total,'REGISTRY_COUNT_MISMATCH');
  const rows=all.map(normalizeRow);
  assert.equal(new Set(rows.map(r=>r.id)).size,total,'REGISTRY_DUPLICATE_OR_REPEATED_PAGE');
  assert.equal(new Set(rows.map(r=>r.inner)).size,total,'REGISTRY_DUPLICATE_INTERNAL_NUMBER');
  assert.ok(rows.every(r=>r.iso>=from&&r.iso<=to),'REGISTRY_ROW_OUTSIDE_DATE_FILTER');
  const diagnostics={pages,total,from,to,requestedFrom:startIso,active:rows.filter(r=>r.iso>=startIso&&!annulled(r)).length};
  console.log('REGISTRY_PAGINATION_VERIFIED '+JSON.stringify(diagnostics));
  return {rows,diagnostics};
 }finally{await p.close();}
}
function invoiceIdentity(url,text=''){
 const u=new URL(url,ORIGIN);
 assert.equal(u.origin,ORIGIN,'REGISTRY_UNTRUSTED_ORIGIN');
 const id=u.hash.match(/^#app\/edit\/invoice\/(\d+)(?:[/?&]|$)/)?.[1]||'';
 const inner=String(text).match(/(?:^|\n)\s*Внутренний номер\s*\n\s*([A-ZА-Я0-9-]+)\s*(?:\n|$)/i)?.[1]||'';
 return {id,inner};
}
async function readIdentity(page){
 const id=invoiceIdentity(page.url());
 if(id.id)return id;
 const text=await page.locator('body').innerText({timeout:10000});
 return invoiceIdentity(page.url(),text);
}
// A direct hash change may leave the previous invoice table visible. Force a
// new document navigation and wait for the intended heading before reading.
async function openRegistryReceipt(page,task){
 const url=new URL(task.invoice.link,ORIGIN);
 assert.equal(url.origin,ORIGIN,'REGISTRY_UNTRUSTED_ORIGIN');
 assert.equal(url.hash,'#app/edit/invoice/'+task.registryId,'REGISTRY_UNTRUSTED_SUPPLEMENT_LINK');
 await page.goto('about:blank');
 await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:60000});
 await page.waitForFunction(number=>{
  const c=s=>String(s??'').replace(/\s+/g,' ').trim();
  const heading=[...document.querySelectorAll('h1,h2,h3,h4')].find(e=>/Накладная №/i.test(c(e.textContent))&&c(e.textContent).includes(number));
  const table=[...document.querySelectorAll('table')].find(t=>{const h=[...t.querySelectorAll('th')].map(e=>c(e.textContent));return h.includes('Номер')&&h.includes('Сумма')&&h.includes('Кол.')&&h.includes('Номенклатура');});
  return !!heading&&!!table&&[...table.querySelectorAll('tr')].some(tr=>tr.querySelectorAll(':scope > td').length>=5);
 },task.invoice.number,{timeout:30000});
}
const invoiceVersion=detail=>Number(String(detail.title||'').match(/\(вер\.\s*(\d+)\)/i)?.[1]??-1);
const docKey=(s,i)=>[ru(s.date),norm(supplierName(s.supplier)),clean(i.number||s.number)].join('\0');
class Reconciliation{
 constructor(rows,startIso){
  this.rows=rows;this.startIso=startIso;this.byId=new Map(rows.map(r=>[r.id,r]));this.byInner=new Map(rows.map(r=>[r.inner,r]));this.seen=new Map();this.seenFacts=new Map();this.betaOnly=new Set();this.duplicates=0;
 }
 candidates(s,i){
  const n=clean(i.number||s.number),supplyNum=clean(s.number);
  return this.rows.filter(r=>norm(r.supplier)===norm(supplierName(s.supplier))&&(r.number===n||r.egais===n||(n.startsWith('TTN-')&&r.number===supplyNum)));
 }
 noteBeta(s,i,detail,identity){
  const byId=this.byId.get(identity.id),byInner=this.byInner.get(identity.inner);
  if(byId&&byInner)assert.equal(byId.id,byInner.id,'REGISTRY_CONFLICTING_IDENTITIES');
  const candidates=this.candidates(s,i),version=invoiceVersion(detail);
  let row=byId||byInner;
  if(!row){
   // Only an exact supplier + document number (or exact EGAIS ID) + date + version
   // may substitute when the UI does not expose an internal identifier.
   const exact=candidates.filter(r=>r.date===ru(s.date)&&r.version===version);
   if(exact.length===1&&!identity.id&&!identity.inner)row=exact[0];
   else if(candidates.length)throw Error('REGISTRY_BETA_IDENTITY_UNRESOLVED');
  }
  const key=docKey(s,i);
  if(!row){
   const k=identity.id?'id:'+identity.id:identity.inner?'inner:'+identity.inner:'public:'+String(i.publicId||i.link);
   assert.ok(k!=='public:undefined','REGISTRY_BETA_DOCUMENT_ID_MISSING');
   if(this.betaOnly.has(k)){this.duplicates++;return false;}
   this.betaOnly.add(k);return true;
  }
  // If the internal ID proves this is the same Aish document, but Beta
  // shows a different number format, independently read the registry
  // document directly. Never publish the rounded Beta representation.
  if(!candidates.some(r=>r.id===row.id)){
   const betaKey=aishKey({date:ru(s.date),supplier:s.supplier,invoice:i.number||s.number});
   const registryKey=aishKey({date:row.date,supplier:row.supplier,invoice:row.number});
   assert.ok(betaKey!==null&&betaKey===registryKey&&version===row.version,'REGISTRY_BETA_DOCUMENT_MISMATCH');
   console.log('REGISTRY_AISH_ALIAS_DIRECT_READ '+JSON.stringify({date:row.date,beta:i.number,registry:row.number}));
   return false;
  }
  assert.equal(version,row.version,'REGISTRY_BETA_VERSION_MISMATCH');
  const prior=this.seen.get(row.id);
  if(prior!==undefined){
   assert.equal(prior,key,'REGISTRY_SAME_DOCUMENT_DIFFERENT_SUPPLY');
   if(Array.isArray(detail.rows)&&this.seenFacts.has(row.id))assert.equal(factSignature(detail.rows),this.seenFacts.get(row.id),'REGISTRY_SAME_ID_FACTS_CONFLICT');
   this.duplicates++;return false;
  }
  if(Array.isArray(detail.rows))this.seenFacts.set(row.id,factSignature(detail.rows));
  this.seen.set(row.id,key);
  return !annulled(row);
 }
 missingTasks(){
  return this.rows.filter(r=>r.iso>=this.startIso&&!annulled(r)&&!this.seen.has(r.id)).map(r=>({registryId:r.id,supply:{date:r.date,supplier:r.supplier,number:r.number},invoice:{number:r.number,publicId:'registry:'+r.id,link:ORIGIN+'/index#app/edit/invoice/'+r.id}}));
 }
 noteLegacy(task,detail,identity){
  const row=this.byId.get(task.registryId);
  assert.ok(row&&!annulled(row)&&!this.seen.has(row.id),'REGISTRY_UNEXPECTED_SUPPLEMENT');
  assert.ok(identity.id===row.id||identity.inner===row.inner,'REGISTRY_SUPPLEMENT_ID_MISMATCH');
  assert.equal(invoiceVersion(detail),row.version,'REGISTRY_SUPPLEMENT_VERSION_MISMATCH');
  assert.ok(String(detail.title).includes(row.number),'REGISTRY_SUPPLEMENT_NUMBER_MISMATCH');
  this.seen.set(row.id,docKey(task.supply,task.invoice));
 }
 verify(){
  const missing=this.missingTasks();
  assert.equal(missing.length,0,'REGISTRY_ACTIVE_INVOICES_NOT_READ');
  const summary={registryRead:this.seen.size,betaOnly:this.betaOnly.size,duplicatesRemoved:this.duplicates,activeRegistry:this.rows.filter(r=>r.iso>=this.startIso&&!annulled(r)).length};
  console.log('REGISTRY_COMPLETENESS_VERIFIED '+JSON.stringify(summary));return summary;
 }
}
// Never erase a previously verified invoice solely because a source stopped returning it.
function verifyPriorCoverage(old,docs,startIso){
 const current=new Set(docs.map(d=>docKey({date:d.date,supplier:d.supplier},{number:d.invoice})));
 const missing=(old?.invoices||[]).filter(d=>{
  if(day(d.date)<startIso||current.has(docKey({date:d.date,supplier:d.supplier},{number:d.invoice})))return false;
  const k=aishKey(d);if(k===null)return true;
  // A changed display number is not a lost receipt, but only when the
  // same version and every previously saved row are independently present.
  return !docs.some(n=>aishKey(n)===k&&n.version===d.version&&d.items.every(r=>[...(n.items||[]),...(n.otherItems||[])].some(x=>factSignature([x])===factSignature([r]))));
 });
 assert.equal(missing.length,0,'REGISTRY_PREVIOUS_RECEIPT_MISSING:'+missing.map(d=>d.date+' '+d.invoice).join(','));
}
module.exports={paginationBody,validateRows,normalizeRow,readRegistry,readIdentity,openRegistryReceipt,invoiceIdentity,Reconciliation,verifyPriorCoverage,activeStart,day,supplierName};
