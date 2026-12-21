'use strict';
// Read-only candidate audit. No dashboard file, source receipt, or index is written.
// A completed targeted read is not a claim that every historical receipt was re-read.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const I=require('./inventory_matcher_20261220');
const FROM='2026-01-01',TO='2026-12-20',OTHER_FROM='2026-12-12',ORIGIN='https://dxbx.ru';
const aliasNumbers=new Set(['3679','3703','3710','3714']);
const isAlias=d=>I.supplierKey(d.supplier)==='known:aish'&&I.dateIso(d)>='2026-12-18'&&I.dateIso(d)<=TO&&aliasNumbers.has(I.invoiceCandidateNumber(d));
const egais=d=>/^TTN[-\s]/i.test(String(d.invoice??d.number??''));
const safeError=e=>String(e?.message||e).split('\n').slice(0,2).join(' ').slice(0,450);
function validateInventory(s){
 assert.equal(s.registry?.complete,true,'SOURCE_REGISTRY_NOT_COMPLETE');
 assert.ok(s.registry.from<=FROM&&s.registry.to>=TO,'SOURCE_REGISTRY_RANGE_INCOMPLETE');
 assert.ok(Array.isArray(s.registryInventory)&&Array.isArray(s.betaInventory),'SOURCE_INVENTORY_MISSING');
 assert.equal(new Set(s.registryInventory.map(r=>r.id)).size,s.registryInventory.length,'SOURCE_DUPLICATE_REGISTRY_ID');
 assert.equal(new Set(s.registryInventory.map(r=>r.inner)).size,s.registryInventory.length,'SOURCE_DUPLICATE_INTERNAL_ID');
 for(const r of s.registryInventory){
  assert.ok(/^\d+$/.test(r.id)&&r.inner&&Number.isInteger(r.version)&&r.version>=0,'INVALID_SOURCE_REGISTRY_IDENTITY');
  assert.ok(I.dateIso(r)>=FROM&&I.dateIso(r)<=TO,'SOURCE_INVENTORY_OUTSIDE_APPROVED_RANGE');
 }
 for(const s1 of s.betaInventory)assert.ok(I.dateIso(s1)>=FROM&&I.dateIso(s1)<=TO,'SOURCE_BETA_OUTSIDE_APPROVED_RANGE');
}
function buildPlan(source,saved,mode){
 validateInventory(source);assert.ok(['aliases','missing'].includes(mode),'INVALID_AUDIT_MODE');
 const review=I.inventoryReview(source.registryInventory,saved,{from:FROM,to:TO});
 const missing=new Set(review.missing.map(r=>r.key));
 const savedKeys=new Set(saved.map(I.candidateKey));
 const listedKeys=new Set(source.registryInventory.map(I.candidateKey));
 const beta=source.betaInventory.flatMap(s=>s.invoices.filter(i=>!egais({invoice:i.number})).map(i=>({supply:s,invoice:i})));
 const tasks=[],seen=new Set();
 const add=t=>{if(seen.has(t.taskId))return;seen.add(t.taskId);tasks.push(t);};
 for(const r of source.registryInventory){
  if(I.norm(r.status)==='аннулирована'||egais(r))continue;
  const choose=mode==='aliases'?isAlias(r):missing.has(I.candidateKey(r));
  if(!choose)continue;
  for(let pass=1;pass<=(mode==='aliases'?2:1);pass++)add({
   taskId:'registry:'+r.id+':'+pass,surface:'registry',pass,registryId:r.id,registry:r,
   date:r.date,supplier:r.supplier,invoice:r.number,candidateKey:I.candidateKey(r),aliasGroup:isAlias(r)?I.candidateKey(r):null,
   supply:{date:r.date,supplier:r.supplier,number:r.number},
   invoiceInput:{number:r.number,publicId:'registry:'+r.id,link:ORIGIN+'/index#app/edit/invoice/'+r.id}
  });
 }
 for(const t of beta){
  const d={date:t.supply.date,supplier:t.supply.supplier,invoice:t.invoice.number||t.supply.number};
  const key=I.candidateKey(d);
  // A genuinely Beta-only missing document must also be read. A key listed
  // only as annulled is not Beta-only, and never enters this branch.
  const betaOnlyMissing=!savedKeys.has(key)&&!listedKeys.has(key);
  const choose=mode==='aliases'?isAlias(d):(missing.has(key)||betaOnlyMissing);
  if(!choose)continue;
  const u=new URL(t.invoice.link,ORIGIN);assert.equal(u.origin,ORIGIN,'UNTRUSTED_BETA_ORIGIN');
  for(let pass=1;pass<=(mode==='aliases'?2:1);pass++)add({
   taskId:'beta:'+(t.invoice.publicId||u.href)+':'+pass,surface:'beta',pass,registryId:null,registry:null,
   date:d.date,supplier:d.supplier,invoice:d.invoice,candidateKey:key,aliasGroup:isAlias(d)?key:null,betaOnlyMissing,
   supply:{date:t.supply.date,supplier:t.supply.supplier,number:t.supply.number},invoiceInput:t.invoice
  });
 }
 return {mode,bounds:{from:FROM,to:TO},inventoryCounts:review.counts,
  candidateGroups:mode==='missing'?review.missing:[],existingGroupsNotReaudited:review.present.length+review.review.length,
  existingGroupsRequiringSeparateReview:review.review.map(r=>({key:r.key,date:r.date,supplier:r.supplier,invoice:r.invoice,reasons:r.reasons})),
  tasks};
}
function storedRecords(pc){
 const read=n=>JSON.parse(fs.readFileSync(path.join(pc,n),'utf8'));
 const mix=read('mix_receipts.json'),produce=read('produce_receipts.json'),history=read('purchase_history.json');
 return [['mix',mix.invoices],['produce',produce.invoices],['other',mix.otherReceipts||[]],['purchase_history',history.invoices,history.supplier]]
  .flatMap(([source,docs,defaultSupplier])=>docs.map(d=>({...d,supplier:d.supplier||defaultSupplier,source,rows:d.items.length})));
}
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
async function run(){
 const mode=process.env.AUDIT_MODE||process.argv[2]||'missing';
 const input=process.env.SOURCE_INVENTORY_FILE||'/tmp/source-inventory/price-control-range-actual.json';
 const output=process.env.AUDIT_RESULT_FILE||('/tmp/targeted-missing/'+(mode==='aliases'?'alias-proof.json':'missing-audit.json'));
 const pc=process.env.PRICE_CONTROL_DIR||path.resolve(__dirname,'../../price-control');
 const source=JSON.parse(fs.readFileSync(input,'utf8')),saved=storedRecords(pc),plan=buildPlan(source,saved,mode);
 const {chromium}=require('playwright'),F=require(path.join(pc,'food_scope')),A=require(path.join(pc,'actual_invoice_rows')),
  R=require(path.join(pc,'invoice_registry')),M=require(path.join(pc,'mix_catalog')),P=require(path.join(pc,'produce-core')),
  {readAcceptanceTable}=require(path.join(pc,'accepted_invoice_rows'));
 const lookup={byId:new Map(source.registryInventory.map(r=>[r.id,r])),byInner:new Map(source.registryInventory.map(r=>[r.inner,r]))};
 const readings=[],errors=[],startedAt=new Date().toISOString();
 const state={schema:'price-control-targeted-readonly-v1',mode,bounds:plan.bounds,sourceInventoryRunId:50765345345,
  sourceInventory:{generatedAt:source.generatedAt,receiptAuditComplete:source.complete,stage:source.stage,registry:source.registry,
   registryRows:source.registryInventory.length,betaSupplies:source.betaInventory.length},
  sourceCommit:process.env.GITHUB_SHA||null,startedAt,plan,wholeYearAcceptanceVerified:false,allowsPublication:false,
  readings,errors,selectedTaskCoverage:{expected:plan.tasks.length,completed:0,successful:0,failed:0,complete:false},aliasComparisons:[]};
 fs.mkdirSync(path.dirname(output),{recursive:true});
 function checkpoint(){
  state.updatedAt=new Date().toISOString();state.selectedTaskCoverage={expected:plan.tasks.length,completed:readings.length+errors.length,
   successful:readings.length,failed:errors.length,complete:readings.length===plan.tasks.length&&errors.length===0};
  state.aliasComparisons=aliasComparisons(readings);
  fs.writeFileSync(output+'.tmp',JSON.stringify(state,null,2)+'\n');fs.renameSync(output+'.tmp',output);
 }
 checkpoint();
 console.log('TARGETED_PLAN '+JSON.stringify({mode,tasks:plan.tasks.length,registryTasks:plan.tasks.filter(t=>t.surface==='registry').length,
  betaTasks:plan.tasks.filter(t=>t.surface==='beta').length,inventory:plan.inventoryCounts,existingGroupsNotReaudited:plan.existingGroupsNotReaudited}));
 const browser=await chromium.launch({headless:true,...(process.env.MIX_CHROME_EXECUTABLE?{executablePath:process.env.MIX_CHROME_EXECUTABLE}:{})});
 const context=await browser.newContext({storageState:process.env.DOCSINBOX_STORAGE_STATE});
 let next=0;
 async function readOne(page,t){
  assert.ok(I.dateIso(t)>=FROM&&I.dateIso(t)<=TO,'READ_OUTSIDE_APPROVED_RANGE');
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
  let fact;
  try{fact=await F.readFoodActual(page,task,identity,lookup);}
  catch(e){
   // Preserve only already-observed invoice identity and nomenclature.
   // No mapped/ordered quantity is substituted for an unreadable fact.
   e.auditDiagnostic={identity,registry:registry||null,title:original.title,originalNames:namesOnly,visibleMetadata:metadata};
   throw e;
  }
  const result={taskId:t.taskId,surface:t.surface,pass:t.pass,aliasGroup:t.aliasGroup,date:t.date,supplier:t.supplier,invoice:t.invoice,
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
  const prices=view?unitPrices(view):new Map();
  const actualRows=detail.rows.map(r=>{
   assert.ok(prices.has(r.line),'ACCEPTANCE_PRICE_NOT_CAPTURED');
   return {...r,acceptancePrice:prices.get(r.line)};
  });
  result.detail={...detail,rows:actualRows};
  result.acceptanceView=view;
  const eligible=[],otherCandidates=[],historicalUnknown=[],excluded=[],scopeReview=[];
  for(const r of actualRows){
   const scopeReason=F.isAlcohol(r.name)?'alcohol':F.isJuice(r.name)?'juice':F.isHouseholdSupply(r.name)?'household':null;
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
 async function worker(){
  const page=await context.newPage();
  try{while(true){
   const pos=next++;if(pos>=plan.tasks.length)break;const task=plan.tasks[pos];
   let result=null,problem=null;
   for(let attempt=1;attempt<=2;attempt++){
    try{result=await readOne(page,task);problem=null;break;}
    catch(e){problem=e;}
   }
   if(result)readings.push(result);
   else errors.push({taskId:task.taskId,surface:task.surface,pass:task.pass,registryId:task.registryId,date:task.date,
    supplier:task.supplier,invoice:task.invoice,reason:safeError(problem),diagnostic:problem?.auditDiagnostic||null,capturedAt:new Date().toISOString()});
   checkpoint();
   const done=readings.length+errors.length;
   if(mode==='aliases'||done%20===0||done===plan.tasks.length)console.log('TARGETED_PROGRESS '+JSON.stringify({mode,done,total:plan.tasks.length,
    successful:readings.length,failed:errors.length,last:{taskId:task.taskId,date:task.date,invoice:task.invoice}}));
  }}finally{await page.close();}
 }
 try{
  await Promise.all(Array.from({length:Math.min(3,Math.max(1,plan.tasks.length))},worker));
 }finally{
  await context.close();await browser.close();checkpoint();
 }
 const totals={eligibleCatalogRows:0,otherCandidateRows:0,historicalUnknownRows:0,excludedNonFoodRows:0,scopeReviewRows:0,zeroRows:0,alcoholOnlyDocuments:0};
 for(const r of readings){
  if(r.alcoholOnly){totals.alcoholOnlyDocuments++;continue;}
  for(const k of Object.keys(totals))if(k!=='alcoholOnlyDocuments')totals[k]+=r.classification?.[k]?.length||0;
 }
 state.finishedAt=new Date().toISOString();state.summary={mode,...state.selectedTaskCoverage,totals,
  aliasGroups:state.aliasComparisons.length,aliasPairsWithDifferences:state.aliasComparisons.reduce((s,g)=>s+g.pairs.filter(p=>p.differences.length).length,0),
  skippedExistingHistoricalGroups:plan.existingGroupsNotReaudited,wholeYearAcceptanceVerified:false,allowsPublication:false};
 checkpoint();console.log('TARGETED_AUDIT_RESULT '+JSON.stringify(state.summary));
 if(errors.length)process.exitCode=2;
}
module.exports={buildPlan,validateInventory,compareRows,aliasComparisons};
if(require.main===module)run().catch(e=>{console.error('TARGETED_AUDIT_FATAL '+safeError(e));process.exitCode=1;});

