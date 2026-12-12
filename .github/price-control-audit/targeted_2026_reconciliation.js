'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const pc=path.resolve(__dirname,'../../price-control');
const {convertFactTable,factSignature}=require(path.join(pc,'actual_invoice_rows'));
const {readAcceptanceTable}=require(path.join(pc,'accepted_invoice_rows'));
const {readRegistry,Reconciliation,readIdentity,openRegistryReceipt,day,paginationBody,validateRows,normalizeRow}=require(path.join(pc,'invoice_registry'));
const M=require(path.join(pc,'mix_catalog')),P=require(path.join(pc,'produce-core'));
const origin='https://dxbx.ru',START='2026-01-01',END='2026-12-12',AUDIT_FROM=START,WORKERS=5;
const egais=s=>/^TTN[-\s]/i.test(String(s??''));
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

const sourcePath=process.env.PREVIOUS_AUDIT_DIR||'/tmp/price-control-prior-audit';
const summary=JSON.parse(fs.readFileSync(path.join(sourcePath,'summary.json'),'utf8'));
const prior=JSON.parse(fs.readFileSync(path.join(sourcePath,'discrepancies.json'),'utf8'));
assert.equal(summary.sourceCommit,'00d3626d9f3b720d30030160ef61bd688ef1d5ae');
assert.equal(prior.sourceCommit,summary.sourceCommit);
assert.equal(summary.scope.from,START);assert.equal(summary.scope.to,END);
assert.equal(summary.uniqueDocs,922);assert.equal(summary.coverage.registry.complete,true);
assert.equal(prior.unresolved.length,6);assert.equal(prior.duplicateConflicts.length,42);
const targets=new Map();
function target(r,reason){
 const k=docKey(r);
 if(!targets.has(k))targets.set(k,{date:r.date,supplier:r.supplier,invoice:r.invoice,reasons:[]});
 const t=targets.get(k);if(!t.reasons.includes(reason))t.reasons.push(reason);
}
for(const [scope,x] of Object.entries(prior.scopes))for(const [kind,rows] of Object.entries(x))for(const item of rows)target(item.source||item,scope+':'+kind);
for(const r of prior.unresolved)target(r,'unresolved');
for(const r of prior.duplicateConflicts)target(r,'conflict');
const clean=x=>String(x??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
const num=x=>{const s=clean(x).replace(/\s/g,'').replace(',','.');assert.ok(/^-?\d+(?:\.\d+)?$/.test(s),'INVALID_OR_EMPTY_NUMERIC_FIELD');const n=Number(s);assert.ok(Number.isFinite(n));return n;};
const round=x=>Math.round((x+1e-10)*100)/100;
const titleVersion=s=>Number(String(s).match(/\(вер\.\s*(\d+)\)/i)?.[1]??-1);
const nameCore=s=>norm(String(s).replace(/\s*\([^()]*\)\s*$/,'')).replace(/\s*,\s*/g,',');
const ledgerKey=r=>[product(r.name),unit(r.unit),r.qty,round(r.sum)];
const signature=rows=>JSON.stringify(rows.map(ledgerKey).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
const strictNameSignature=rows=>JSON.stringify(rows.map(r=>[nameCore(r.name),unit(r.unit),r.qty,round(r.sum)]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
const nonFood=s=>/(?:^|[^а-яa-z])(?:вино|водка|коньяк|виски|ром|текила|джин|пиво|сидр|шампанское|ликер|вермут|бренди|кальвадос|напиток|нектар|сок|лимонад|минеральная вода|питьевая вода|вода питьевая|вода минеральная|bona aqua|бумажн[а-я]* полотенц[а-я]*|салфетк[а-я]*|перчатк[а-я]*|пакет[а-я]* мусорн[а-я]*|моющ[а-я]* средств[а-я]*|форм[а-я]* для фуршета|форм[а-я]* д\/фуршета)(?=$|[^а-яa-z])/i.test(norm(s));
function classify(r){
 try{
 const mix=M.classify(r.name)?.id??null,produce=P.classify(r.name)?.id??null;
 return {...r,mix,produce,nonFood:!mix&&!produce&&nonFood(r.name)};
 }catch(e){return {...r,classificationError:String(e.message||e).slice(0,180),mix:null,produce:null,nonFood:false};}
}
async function acceptance(page,entry){
 // Accounting table is used for row-identity verification only.
 const original=await page.evaluate(readAcceptanceTable);
 assert.ok(original.title,'MISSING_ORIGINAL_TITLE');
 const tab=page.getByText(/^При[её]мка$/i,{exact:true});assert.equal(await tab.count(),1,'FACT_TAB_MISSING_OR_AMBIGUOUS');
 await tab.click({timeout:10000});
 await page.waitForFunction(()=>[...document.querySelectorAll('table')].some(t=>{const h=[...t.querySelectorAll('th')].map(e=>String(e.textContent??'').replace(/\s+/g,' ').trim().toLowerCase());return t.getBoundingClientRect().width>0&&h.includes('кол. факт')&&h.includes('цена')&&h.includes('сумма')&&h.includes('номенклатура');}),undefined,{timeout:15000});
 const v=await page.evaluate(()=>{
  const c=x=>String(x??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
  const title=c([...document.querySelectorAll('h1,h2,h3,h4')].find(x=>/Накладная №/i.test(c(x.textContent)))?.textContent);
  const ts=[...document.querySelectorAll('table')].filter(t=>t.getBoundingClientRect().width>0&&t.getBoundingClientRect().height>0).filter(t=>{const h=[...t.querySelectorAll('th')].map(e=>c(e.textContent).toLowerCase());return h.includes('кол. факт')&&h.includes('цена')&&h.includes('сумма')&&h.includes('номенклатура');});
  if(ts.length!==1)throw Error('FACT_TABLE_MISSING_OR_AMBIGUOUS');
  return {title,headers:[...ts[0].querySelectorAll('th')].map(e=>c(e.textContent)),rows:[...ts[0].querySelectorAll('tr')].map(r=>[...r.querySelectorAll(':scope > td')]).filter(cs=>cs.length>=7&&/^\d+$/.test(c(cs[0].textContent))).map(cs=>cs.map(e=>({text:c(e.textContent),inputs:[...e.querySelectorAll('input:not([type=password])')].map(i=>({value:i.value,readOnly:i.readOnly,disabled:i.disabled}))})))};
 });
 assert.equal(v.title,original.title,'FACT_WRONG_INVOICE');
 assert.equal(titleVersion(v.title),entry.version,'FACT_WRONG_VERSION');
 assert.ok(v.title.includes(entry.number),'FACT_WRONG_NUMBER');
 const h=v.headers.map(x=>clean(x).toLowerCase());
 const find=k=>{const a=h.map((x,i)=>x===k?i:-1).filter(i=>i>=0);assert.equal(a.length,1,'COLUMN_MISSING_OR_AMBIGUOUS:'+k);return a[0];};
 const li=find('номер'),ni=find('номенклатура'),ui=find('ед. изм.'),pi=find('цена'),si=find('сумма');
 const facts=h.map((x,i)=>x==='кол. факт'?i:-1).filter(i=>i>=0);
 let fi;
 if(facts.length===1)fi=facts[0];
 else{
  const actual=facts.filter(i=>v.rows.every(r=>r[i]?.inputs?.length===1));
  assert.equal(actual.length,1,'FACT_DOUBLE_COLUMN_UNRESOLVED');
  assert.ok(facts.filter(i=>i!==actual[0]).every(i=>v.rows.every(r=>r[i]?.inputs?.length===0)),'FACT_DOUBLE_COLUMN_AMBIGUOUS');
  fi=actual[0];
 }
 const before=h.indexOf('кол. до приемки'),posted=h.indexOf('кол. пост.');
 const originals=new Map(original.items.map(r=>[r.line,r]));
 assert.equal(originals.size,original.items.length,'DUPLICATE_MAPPING_LINE');
 assert.equal(v.rows.length,original.items.length,'FACT_ROW_COUNT_MISMATCH');
 const rows=[],zero=[],returns=[],issues=[],seen=new Set(),partial=[];
 for(const a of v.rows){
  const line=num(a[li].text),o=originals.get(line);assert.ok(o&&!seen.has(line),'FACT_MISSING_OR_DUPLICATE_LINE');seen.add(line);
  const name=a[ni].text,u=a[ui].text;
  assert.equal(norm(name),norm(o.name),'FACT_LINE_NAME_MISMATCH');
  assert.equal(unit(u),unit(o.unit),'FACT_LINE_UNIT_MISMATCH');
  const raw={line,name,unit:u,fact:a[fi].inputs.length===1?a[fi].inputs[0].value:a[fi].text,price:a[pi].text,sum:a[si].text,before:before>=0?a[before].text:null,posted:posted>=0?a[posted].text:null};
  try{
   assert.ok(a[fi].inputs.length<=1,'FACT_MULTIPLE_INPUTS');
   const qty=num(raw.fact),price=num(raw.price),sum=num(raw.sum);
   const item=classify({line,name,unit:u,qty,price,sum:round(sum)});
   if(qty===0){zero.push(item);continue;}
   // Return/negative invoices are not positive food purchases. Keep their
   // exact facts in the review evidence; never infer a positive receipt.
   if(qty<0||price<0||sum<0){returns.push(item);continue;}
   assert.ok(Math.abs(sum/qty-price)<=.011||Math.abs(sum-qty*price)<=.021,'FACT_AMOUNT_DOES_NOT_MATCH_ACTUAL_QUANTITY');
   if(raw.before!==null&&num(raw.before)!==qty)partial.push({line,qty,before:num(raw.before)});
   rows.push(item);
  }catch(e){issues.push({...raw,reason:String(e.message||e).slice(0,160)});}
 }
 assert.equal(seen.size,originals.size);
 assert.equal(rows.length+zero.length+returns.length+issues.length,originals.size);
 return {rows,zero,returns,issues,partial,originalCount:originals.size};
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
    },{from:desired,to});
    if(!applied)throw Error('REGISTRY_RANGE_WIDGET_UNSUPPORTED');
    let next=await changed;
    if(!next){
     const pending=p.waitForResponse(predicate,{timeout:20000}).catch(()=>null);
     await input.evaluate(e=>{e.dispatchEvent(new Event('change',{bubbles:true}));});
     next=await pending;
    }
    assert.ok(next&&next.ok(),'REGISTRY_RANGE_REQUEST_NOT_CONFIRMED');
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
 const results=[],errors=[],notFound=[],excluded=[],resolution=[],ambiguous=[];
 try{
 const reg=await fullRegistry(context,START);assert.ok(reg.diagnostics.complete,'REGISTRY_2026_NOT_COMPLETE');
 const scoped=reg.rows.filter(r=>r.iso>=START&&r.iso<=END);
 const candidateMap=new Map();
 for(const r of scoped){
  const d={date:r.date,supplier:r.supplier,invoice:r.number};const k=docKey(d);
  if(!targets.has(k))continue;
  if(!candidateMap.has(k))candidateMap.set(k,[]);
  candidateMap.get(k).push(r);
 }
 for(const [k,t] of targets){if(!candidateMap.has(k))notFound.push(t);}
 const tasks=[];
 for(const [k,entries] of candidateMap){
  for(const entry of entries){
   if(norm(entry.status)==='аннулирована'||egais(entry.number)){excluded.push({key:k,date:entry.date,supplier:entry.supplier,invoice:entry.number,version:entry.version,status:entry.status,reason:norm(entry.status)==='аннулирована'?'annulled':'EGAIS'});continue;}
   tasks.push({key:k,entry});
  }
 }
 console.log('TARGET_AUDIT_SCOPE '+JSON.stringify({targets:targets.size,registry:reg.diagnostics,matchedTargets:candidateMap.size,notFound:notFound.length,tasks:tasks.length,excluded:excluded.length}));
 let next=0,done=0;
 async function worker(){
  const p=await context.newPage();
  try{while(true){
   const idx=next++;if(idx>=tasks.length)break;
   const {key,entry}=tasks[idx];let err;
   for(let attempt=0;attempt<2;attempt++){
    try{
     await openRegistryReceipt(p,{registryId:entry.id,invoice:{number:entry.number,link:origin+'/index#app/edit/invoice/'+entry.id}});
     const id=await readIdentity(p);assert.ok(id.id===entry.id||id.inner===entry.inner,'FACT_REGISTRY_IDENTITY_MISMATCH');
     const detail=await acceptance(p,entry);
     results.push({key,date:entry.date,supplier:entry.supplier,invoice:entry.number,version:entry.version,registryId:entry.id,inner:entry.inner,egaisId:entry.egais,status:entry.status,...detail});
     err=null;break;
    }catch(e){err=String(e.message||e).split('\n')[0].slice(0,240);if(attempt===0)await p.waitForTimeout(300);}
   }
   if(err)errors.push({key,date:entry.date,supplier:entry.supplier,invoice:entry.number,version:entry.version,registryId:entry.id,reason:err});
   done++;if(done%50===0||done===tasks.length)console.log('TARGET_PROGRESS '+JSON.stringify({done,total:tasks.length,read:results.length,errors:errors.length}));
  }}finally{await p.close();}
 }
 await Promise.all(Array.from({length:Math.min(WORKERS,tasks.length)},worker));
 const byKey=new Map();for(const d of results){if(!byKey.has(d.key))byKey.set(d.key,[]);byKey.get(d.key).push(d);}
 function pick(variants){
  const sorted=[...variants].sort((a,b)=>b.version-a.version||Number(!!a.egaisId)-Number(!!b.egaisId)||b.rows.reduce((s,r)=>s+r.name.length,0)-a.rows.reduce((s,r)=>s+r.name.length,0));
  const latest=sorted.filter(x=>x.version===sorted[0].version);
  const relevant=d=>d.rows.filter(r=>r.mix||r.produce);
  // All relevant facts must agree. EGAIS-only copies are distinguished by an
  // explicit registry EGAIS identifier AND zero food rows, not supplier name.
  const ordinary=latest.filter(d=>!(d.egaisId&&!relevant(d).length&&!d.issues.some(r=>{const c=classify(r);return c.mix||c.produce;})));
  const candidates=ordinary.length?ordinary:latest;
  const bad=candidates.filter(d=>d.issues.length||d.rows.some(r=>r.classificationError));
  if(bad.length)return {reason:'unresolved_fact_rows',candidates};
  const a=candidates[0];
  const sig=signature(a.rows),nameSig=strictNameSignature(a.rows);
  if(candidates.every(d=>signature(d.rows)===sig))return {chosen:a,reason:'exact_same_facts'};
  if(candidates.every(d=>strictNameSignature(d.rows)===nameSig))return {chosen:a,reason:'exact_same_names_units_and_facts'};
  // A copy with EGAIS may list only beverages. No merging of arbitrary
  // subsets: choose a unique ordinary document only when every other
  // variant is explicitly EGAIS and its tracked food facts match or are empty.
  const noEgais=candidates.filter(d=>!d.egaisId);
  if(noEgais.length===1&&candidates.filter(d=>d!==noEgais[0]).every(d=>d.egaisId&&(relevant(d).length===0||signature(relevant(d))===signature(relevant(noEgais[0])))))return {chosen:noEgais[0],reason:'ordinary_invoice_not_EGAIS_copy'};
  return {reason:'conflicting_actual_facts',candidates};
 }
 for(const [key,t] of targets){
  const variants=byKey.get(key)||[];
  const failed=errors.filter(e=>e.key===key);
  if(failed.length||!variants.length){ambiguous.push({...t,key,reason:failed.length?'read_error':'no_active_readable_invoice'});continue;}
  const selected=pick(variants);
  if(!selected.chosen){ambiguous.push({...t,key,reason:selected.reason,variants:selected.candidates.map(d=>({registryId:d.registryId,version:d.version,invoice:d.invoice,supplier:d.supplier,status:d.status,egaisId:d.egaisId,rows:d.rows.length,foodRows:d.rows.filter(r=>r.mix||r.produce).length,issues:d.issues,returns:d.returns.length}))});continue;}
  const d=selected.chosen;
  if(d.date==='04.12.2026'&&d.invoice==='ЭКУТ-066963'){ambiguous.push({...t,key,reason:'protected_user_confirmed_Ecor_version'});continue;}
  resolution.push({key,reason:selected.reason,date:d.date,supplier:d.supplier,invoice:d.invoice,version:d.version,registryId:d.registryId,status:d.status,egaisId:d.egaisId,variantCount:variants.length,rows:d.rows.filter(r=>!r.nonFood),zero:d.zero.filter(r=>!r.nonFood),returns:d.returns.filter(r=>!r.nonFood),partial:d.partial,originalCount:d.originalCount});
 }
 const counts={sourceCommit:process.env.GITHUB_SHA,priorCommit:summary.sourceCommit,targets:targets.size,registryRecords:reg.rows.length,matchedTargets:candidateMap.size,tasks:tasks.length,read:results.length,errors:errors.length,notFound:notFound.length,resolved:resolution.length,ambiguous:ambiguous.length,excluded:excluded.length,resolutionTypes:Object.fromEntries([...new Set(resolution.map(x=>x.reason))].map(k=>[k,resolution.filter(x=>x.reason===k).length])),ambiguityTypes:Object.fromEntries([...new Set(ambiguous.map(x=>x.reason))].map(k=>[k,ambiguous.filter(x=>x.reason===k).length])),actualFoodRows:resolution.reduce((n,d)=>n+d.rows.filter(r=>r.mix||r.produce).length,0)};
 fs.writeFileSync(path.join(out,'target_summary.json'),JSON.stringify(counts,null,2)+'\n');
 fs.writeFileSync(path.join(out,'target_resolution.json'),JSON.stringify({counts,registry:reg.diagnostics,targets:[...targets.values()],resolved:resolution,ambiguous,errors,notFound,excluded,variants:results.filter(d=>ambiguous.some(x=>x.key===d.key)).map(d=>({...d,rows:d.rows.filter(r=>!r.nonFood),zero:d.zero.filter(r=>!r.nonFood),returns:d.returns.filter(r=>!r.nonFood)}))},null,2)+'\n');
 console.log('TARGET_AUDIT_RESULT '+JSON.stringify(counts));
 for(const x of ambiguous)console.log('TARGET_REVIEW '+JSON.stringify({date:x.date,supplier:x.supplier,invoice:x.invoice,reason:x.reason,variants:x.variants?.map(v=>({status:v.status,version:v.version,foodRows:v.foodRows,egais:!!v.egaisId,issues:v.issues?.length}))}));
 }finally{await context.close();await browser.close();}
})().catch(e=>{console.error('TARGET_AUDIT_FATAL '+String(e.message||e).slice(0,400));process.exit(1);});
