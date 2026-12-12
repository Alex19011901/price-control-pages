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
 const full=JSON.parse(fs.readFileSync(path.join(pc,'full.json'),'utf8'));
 const prior=JSON.parse(fs.readFileSync('/tmp/pc-target-audit/target_resolution.json','utf8'));
 assert.equal(prior.counts.sourceCommit,'47f8372c26dfe51de837d3ec0b1302774d7d8886');
 const browser=await chromium.launch({headless:true,...(process.env.MIX_CHROME_EXECUTABLE?{executablePath:process.env.MIX_CHROME_EXECUTABLE}:{})});
 const context=await browser.newContext({storageState:process.env.DOCSINBOX_STORAGE_STATE});
 const docs=[],errors=[],tasks=[],requests=[];
 try{
 const reg=await fullRegistry(context,START);assert.ok(reg.diagnostics.complete,'REGISTRY_2026_INCOMPLETE');
 for(const period of full.periods){
  const invs=new Map();
  for(const r of period.rowsData){
   const k=[r[1],r[2]].join('\0');
   if(!invs.has(k))invs.set(k,{date:r[1],label:r[2],rows:[]});
   invs.get(k).rows.push(r);
  }
  for(const t of invs.values()){
   const idSuffix=t.label.match(/^(.*?)\s+·\s+(\d+)$/),vSuffix=t.label.match(/^(.*?)\s+\(вер\.(\d+)\)$/i);
   const number=(idSuffix||vSuffix)?.[1]?.trim()||t.label;
   const canonical=invoice({supplier:period.supplier,invoice:number});
   const req={key:period.key+'\0'+t.date+'\0'+t.label,period:period.key,date:t.date,label:t.label,supplier:period.supplier,number,explicitId:idSuffix?.[2]||null,explicitVersion:vSuffix?Number(vSuffix[2]):null};
   const pool=reg.rows.filter(r=>r.date===t.date&&supplier(r.supplier)===supplier(period.supplier)&&invoice({supplier:r.supplier,invoice:r.number})===canonical&&!egais(r.number));
   let candidates=pool.filter(r=>norm(r.status)!=='аннулирована');
   if(idSuffix)candidates=pool.filter(r=>r.id===idSuffix[2]);
   else if(vSuffix)candidates=pool.filter(r=>r.version===Number(vSuffix[2]));
   else if(candidates.length){
    const v=Math.max(...candidates.map(r=>r.version));candidates=candidates.filter(r=>r.version===v);
   }
   if(!candidates.length){
    errors.push({...req,reason:'NO_ACTIVE_EXACT_REGISTRY_INVOICE',registryVariants:pool.map(r=>({id:r.id,version:r.version,status:r.status}))});
    requests.push({...req,expected:0});continue;
   }
   requests.push({...req,expected:candidates.length});
   for(const entry of candidates)tasks.push({req,entry});
  }
 }
 console.log('PRICE_AUDIT_SCOPE '+JSON.stringify({periods:full.periods.length,requests:requests.length,tasks:tasks.length,registry:reg.diagnostics,notFound:errors.length}));
 let next=0,done=0;
 async function worker(){const p=await context.newPage();try{while(true){
  const i=next++;if(i>=tasks.length)break;const {req,entry}=tasks[i];let error;
  for(let attempt=0;attempt<2;attempt++){
   try{
    await openRegistryReceipt(p,{registryId:entry.id,invoice:{number:entry.number,link:origin+'/index#app/edit/invoice/'+entry.id}});
    const id=await readIdentity(p);assert.ok(id.id===entry.id||id.inner===entry.inner,'FACT_REGISTRY_IDENTITY_MISMATCH');
    const d=await acceptance(p,entry);
    docs.push({...req,registryId:entry.id,registryNumber:entry.number,registrySupplier:entry.supplier,version:entry.version,status:entry.status,egaisId:entry.egais,...d});
    error=null;break;
   }catch(e){error=String(e.message||e).split('\n')[0].slice(0,200);if(attempt===0)await p.waitForTimeout(300);}
  }
  if(error)errors.push({...req,registryId:entry.id,version:entry.version,reason:error});
  done++;if(done%20===0||done===tasks.length)console.log('PRICE_AUDIT_PROGRESS '+JSON.stringify({done,total:tasks.length,read:docs.length,errors:errors.length}));
 }}finally{await p.close();}}
 await Promise.all(Array.from({length:Math.min(WORKERS,tasks.length)},worker));
 const resolved=[],ambiguous=[];
 for(const req of requests){
  const variants=docs.filter(d=>d.key===req.key);
  if(!variants.length||variants.length!==req.expected||errors.some(e=>e.key===req.key)){ambiguous.push({...req,reason:'INCOMPLETE_REGISTRY_READ'});continue;}
  const valid=variants.filter(d=>d.issues.length===0&&d.rows.every(r=>!r.classificationError));
  if(!valid.length){ambiguous.push({...req,reason:'FACT_ROW_REVIEW',variants:variants.map(d=>({registryId:d.registryId,issues:d.issues}))});continue;}
  const exact=valid.every(d=>signature(d.rows)===signature(valid[0].rows)&&signature(d.zero)===signature(valid[0].zero)&&signature(d.returns)===signature(valid[0].returns));
  let chosen=null,reason='exact facts';
  if(valid.length===variants.length&&exact){
   chosen=[...valid].sort((a,b)=>a.registryId.localeCompare(b.registryId))[0];
  }else{
   // Prior reconciliation was a complete re-read of this exact invoice.
   // Use its recorded identity only when the facts still match.
   const confirmed=prior.resolved.filter(d=>d.date===req.date&&supplier(d.supplier)===supplier(req.supplier)&&invoice(d)===invoice({supplier:req.supplier,invoice:req.number}));
   const matches=valid.filter(d=>confirmed.some(c=>c.registryId===d.registryId&&signature(c.rows)===signature(d.rows.filter(r=>!r.nonFood))));
   if(matches.length===1){chosen=matches[0];reason='prior independently verified registry identity';}
  }
  if(!chosen){ambiguous.push({...req,reason:'CONFLICTING_ACTUAL_FACTS',variants:variants.map(d=>({registryId:d.registryId,version:d.version,status:d.status,rows:d.rows.length,issues:d.issues}))});continue;}
  resolved.push({...chosen,selectionReason:reason});
 }
 const counts={periods:full.periods.length,requests:requests.length,tasks:tasks.length,read:docs.length,errors:errors.length,resolved:resolved.length,ambiguous:ambiguous.length};
 fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'price_facts.json'),JSON.stringify({counts,registry:reg.diagnostics,resolved,ambiguous,errors,sourceCommit:process.env.GITHUB_SHA},null,2)+'\n');
 console.log('PRICE_FACT_AUDIT_RESULT '+JSON.stringify(counts));
 for(const a of ambiguous)console.log('PRICE_FACT_REVIEW '+JSON.stringify(a));
 }finally{await context.close();await browser.close();}
})().catch(e=>{console.error('PRICE_AUDIT_FATAL '+String(e.message||e).slice(0,400));process.exit(1);});
