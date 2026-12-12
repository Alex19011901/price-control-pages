'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),cp=require('node:child_process');
const root=path.resolve(__dirname,'../..'),pc=path.join(root,'price-control');
const M=require(path.join(pc,'mix_catalog')),P=require(path.join(pc,'produce-core'));
const read=n=>JSON.parse(fs.readFileSync(path.join(pc,n),'utf8')),write=(n,d)=>fs.writeFileSync(path.join(pc,n),JSON.stringify(d,null,2)+'\n');
const oldReport=JSON.parse(fs.readFileSync('/tmp/pc-prior-audit/discrepancies.json','utf8'));
const audit=JSON.parse(fs.readFileSync('/tmp/pc-target-audit/target_resolution.json','utf8'));
const expectedShas=JSON.parse(fs.readFileSync(path.join(__dirname,'historical_baseline.json'),'utf8'));
for(const [f,sha] of Object.entries(expectedShas)){const b=fs.readFileSync(path.join(root,f));assert.equal(crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex'),sha,'BASELINE_CHANGED:'+f);}
assert.equal(oldReport.sourceCommit,'00d3626d9f3b720d30030160ef61bd688ef1d5ae');
assert.equal(audit.counts.sourceCommit,'47f8372c26dfe51de837d3ec0b1302774d7d8886');
assert.equal(audit.counts.tasks,380);assert.equal(audit.counts.read,380);assert.equal(audit.counts.errors,0);assert.equal(audit.resolved.length,250);assert.equal(audit.ambiguous.length,45);
assert.equal(audit.registry.complete,true);assert.equal(audit.registry.from,'2026-01-01');
const from='2026-01-01',through='2026-12-12';
const norm=s=>M.norm(s).replace(/[«»"]/g,'').trim();
const supplier=s=>{const n=norm(s).replace(/\*+/g,'').trim();if(n.includes('глобал фудс'))return 'глобал фудс';if(n.includes('парадис экзотика'))return 'парадис экзотика';if(n.includes('айш гарден'))return 'айш гарден';return n.replace(/^ооо\s+/,'').replace(/\s+/g,' ').trim();};
const invoice=d=>supplier(d.supplier)==='айш гарден'&&/^(?:УТАГ)?0*\d+$/i.test(d.invoice)?String(d.invoice).toUpperCase().replace(/^УТАГ/,'').replace(/^0+/,''):String(d.invoice);
const key=d=>[d.date,supplier(d.supplier),invoice(d)].join('\0');
const unit=s=>{const n=M.unit(s);return ({штука:'шт',штуки:'шт',упаковка:'уп',упак:'уп',коробка:'кор',короб:'кор'})[n]||n;};
const sku=s=>String(s??'').match(/\(([^()]*)\)\s*$/)?.[1];
const product=s=>sku(s)?'sku:'+norm(sku(s)):'name:'+norm(s);
const cents=n=>Math.round(Number(n)*100),qnum=n=>Math.round(Number(n)*1e9);
const rawKey=r=>[product(r.name),unit(r.unit),r.productId??''].join('\0');
function aggregate(rows,mode='sku'){
 const g=new Map();
 for(const r of rows){
  const k=JSON.stringify([mode==='line'?r.line:product(r.name),unit(r.unit),r.mix??r.productId??null,r.produce??null]);
  if(!g.has(k))g.set(k,[0,0]);const a=g.get(k);a[0]+=qnum(r.qty);a[1]+=cents(r.sum);
 }
 return JSON.stringify([...g].sort((a,b)=>a[0].localeCompare(b[0])));
}
function group(rows){
 const g=new Map();for(const r of rows){const k=rawKey(r);if(!g.has(k))g.set(k,{qty:0,sum:0,rows:[]});const v=g.get(k);v.qty+=qnum(r.qty);v.sum+=cents(r.sum);v.rows.push(r);}return g;
}
function sig(rows){return JSON.stringify([...group(rows)].map(([k,v])=>[k,v.qty,v.sum]).sort((a,b)=>a[0].localeCompare(b[0])));}
const oldMix=read('mix_receipts.json'),oldProduce=read('produce_receipts.json'),oldData=read('mix_data.json'),oldHistory=read('purchase_history.json');
assert.equal(oldMix.catalogRevision,12);assert.equal(M.PRODUCTS.length,101);assert.equal(M.PRODUCTS.filter(x=>!x.displayOnly).length,67);
const oldByScope={mix:new Map(),produce:new Map()};
for(const [scope,data] of Object.entries({mix:oldMix,produce:oldProduce}))for(const d of data.invoices){const k=key(d);if(!oldByScope[scope].has(k))oldByScope[scope].set(k,[]);oldByScope[scope].get(k).push(d);}
const selected=[...audit.resolved],aliasProof=[],cancelled=[],priceOnly=[],protectedDocs=[];
const chooseScore=d=>{
 const old=[...(oldByScope.mix.get(d.key)||[]),...(oldByScope.produce.get(d.key)||[])].flatMap(x=>x.items);
 let score=0;for(const r of d.rows){if(old.some(x=>product(x.name)===product(r.name)&&unit(x.unit)===unit(r.unit)&&qnum(x.qty)===qnum(r.qty)&&cents(x.sum)===cents(r.sum)))score++;}
 return score;
};
for(const a of audit.ambiguous){
 if(a.reason==='protected_user_confirmed_Ecor_version'){assert.equal(a.invoice,'ЭКУТ-066963');protectedDocs.push(a);continue;}
 if(a.reason==='no_active_readable_invoice'){
  const excluded=audit.excluded.filter(x=>x.key===a.key);
  if(excluded.length&&excluded.every(x=>x.reason==='annulled')&&!audit.variants.some(v=>v.key===a.key)){
   assert.equal(supplier(a.supplier),'интерфуд');cancelled.push({...a,records:excluded});continue;
  }
  assert.ok(a.reasons.every(x=>x.startsWith('price:')),'UNRESOLVED_PRODUCT_INVOICE:'+a.invoice);priceOnly.push(a);continue;
 }
 assert.equal(a.reason,'conflicting_actual_facts');
 const variants=audit.variants.filter(d=>d.key===a.key);assert.ok(variants.length>=2);
 const latestVersion=Math.max(...variants.map(d=>d.version)),latest=variants.filter(d=>d.version===latestVersion);
 assert.equal(latest.length,2,'ALIAS_VARIANT_COUNT');
 assert.ok(latest.every(d=>!d.issues.length&&d.rows.every(r=>!r.classificationError)&&d.zero.length===0&&d.returns.length===0));
 const s=supplier(a.supplier);
 let mode='sku';
 if(s==='амд компани'){
  mode='line'; // same document, same line numbers, exact category, unit, qty and total
 }else if(s==='глобал фудс'&&a.invoice==='ТД2105/0665'){
  mode='line'; // second copy lacks SKU 79488; complete copy proves exact line
  assert.ok(latest.some(d=>d.rows.some(r=>sku(r.name)==='79488')));
 }else assert.ok(s==='глобал фудс'||s==='арктика','UNAPPROVED_ALIAS_SUPPLIER');
 assert.ok(latest.every(d=>aggregate(d.rows,mode)===aggregate(latest[0].rows,mode)),'ALIAS_FACTS_NOT_EQUAL:'+a.invoice);
 // Prefer the established detailed Global supplier representation; for AMD,
 // choose the actual copy which retains the maximum previously verified SKUs.
 const sorted=[...latest].sort((a,b)=>{
  if(s==='глобал фудс'){const x=Number(norm(b.supplier).includes('торговый дом'))-Number(norm(a.supplier).includes('торговый дом'));if(x)return x;}
  return chooseScore(b)-chooseScore(a)||b.rows.reduce((n,r)=>n+String(r.name).length,0)-a.rows.reduce((n,r)=>n+String(r.name).length,0)||String(a.registryId).localeCompare(String(b.registryId));
 });
 const chosen=sorted[0];
 selected.push({...chosen,reason:'verified_identical_receipt_alias',variantCount:latest.length});
 aliasProof.push({date:a.date,invoice:a.invoice,supplier:a.supplier,chosen:chosen.registryId,other:sorted[1].registryId,mode,version:latestVersion});
}
assert.equal(aliasProof.length,20);assert.equal(cancelled.length,6);assert.equal(priceOnly.length,18);assert.equal(protectedDocs.length,1);assert.equal(selected.length,270);
assert.equal(new Set(selected.map(key)).size,270);
const protectedKeys=new Set(protectedDocs.map(key));
function asItems(d,scope){
 const out=[];
 for(const r of d.rows){
  assert.ok(r.qty>0&&r.sum>=0&&Number.isFinite(r.qty)&&Number.isFinite(r.sum),'INVALID_VERIFIED_FACT');
  const classified=scope==='mix'?M.classify(r.name)?.id:P.classify(r.name)?.id;
  assert.equal(classified??null,r[scope]??null,'CATALOG_CHANGED:'+r.name);
  if(!classified)continue;
  out.push({line:r.line,productId:classified,name:r.name,unit:r.unit,qty:r.qty,sum:M.round2(r.sum)});
 }
 assert.equal(new Set(out.map(r=>r.line)).size,out.length,'DUPLICATE_SOURCE_LINE');
 return out.sort((a,b)=>a.line-b.line);
}
function mostCompleteExisting(docs){
 if(!docs.length)return null;
 return [...docs].sort((a,b)=>Number(b.version??-1)-Number(a.version??-1)||b.items.length-a.items.length||b.items.reduce((s,r)=>s+r.name.length,0)-a.items.reduce((s,r)=>s+r.name.length,0))[0];
}
function reconcile(scope,old){
 const sourceMap=new Map(selected.map(d=>[key(d),d]));
 const cancelledSet=new Set(cancelled.map(key));const updates=[],removedCancelled=[],unresolved=[],proof=[];
 const grouped=oldByScope[scope],result=[];
 for(const d of old.invoices)if(!sourceMap.has(key(d))&&!cancelledSet.has(key(d)))result.push(d);
 for(const d of selected){
  const k=key(d);assert.ok(!protectedKeys.has(k));
  assert.ok(M.iso(d.date)>=from&&M.iso(d.date)<=through);
  const oldDocs=grouped.get(k)||[],actual=asItems(d,scope);
  if(oldDocs.some(x=>Number(x.version??-1)>d.version)){unresolved.push({date:d.date,invoice:d.invoice,supplier:d.supplier,scope,reason:'saved_version_newer_than_verified'});result.push(...oldDocs);continue;}
  if(oldDocs.length===1&&sig(oldDocs[0].items)===sig(actual)){
   // Already has exact factual quantities, sums, units and SKU set. Keep
   // the original saved representation and date without needless rewriting.
   result.push(oldDocs[0]);proof.push({key:k,signature:sig(actual),unchanged:true});continue;
  }
  if(!actual.length&&!oldDocs.length){proof.push({key:k,signature:sig(actual),unchanged:true});continue;}
  const existing=mostCompleteExisting(oldDocs),oldGroups=group(existing?.items||[]),actualGroups=group(actual);
  let added=0,corrected=0,removed=0;
  for(const [id,v] of actualGroups){const p=oldGroups.get(id);if(!p)added++;else if(p.qty!==v.qty||p.sum!==v.sum)corrected++;}
  for(const [id] of oldGroups)if(!actualGroups.has(id))removed++;
  // Rebuild this exact logical invoice only from its selected actual source.
  // Empty authoritative produce docs prevent obsolete archive fallbacks.
  if(actual.length||(scope==='produce'&&oldDocs.length)){
   result.push({date:d.date,supplier:d.supplier,invoice:d.invoice,version:d.version,items:actual});
  }
  updates.push({date:d.date,invoice:d.invoice,supplier:d.supplier,registryId:d.registryId,version:d.version,oldDocuments:oldDocs.length,newDocuments:actual.length||(scope==='produce'&&oldDocs.length)?1:0,oldRows:oldDocs.reduce((n,x)=>n+x.items.length,0),newRows:actual.length,addedGroups:added,correctedGroups:corrected,removedGroups:removed,duplicateDocuments:Math.max(0,oldDocs.length-1)});
  proof.push({key:k,signature:sig(actual),unchanged:false});
 }
 for(const d of cancelled){
  const docs=grouped.get(key(d))||[];
  if(docs.length)removedCancelled.push({date:d.date,supplier:d.supplier,invoice:d.invoice,documents:docs.length,rows:docs.reduce((n,x)=>n+x.items.length,0),registryIds:d.records.map(x=>x.registryId??null)});
 }
 assert.equal(unresolved.length,0,'UNRESOLVED_NEWER_HISTORY:'+JSON.stringify(unresolved));
 result.sort((a,b)=>M.iso(a.date).localeCompare(M.iso(b.date))||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
 const finalGroups=new Map();for(const d of result){const k=key(d);if(!finalGroups.has(k))finalGroups.set(k,[]);finalGroups.get(k).push(d);}
 for(const p of proof){const docs=finalGroups.get(p.key)||[];assert.ok(docs.length<=1,'TARGET_DUPLICATE_REMAINS');assert.equal(sig(docs.flatMap(d=>d.items)),p.signature,'FINAL_FACTS_MISMATCH');}
 for(const k of cancelledSet)assert.ok(!finalGroups.has(k),'CANCELLED_INVOICE_REMAINS');
 for(const d of old.invoices)if(!sourceMap.has(key(d))&&!cancelledSet.has(key(d)))assert.ok(result.some(x=>x===d),'UNRELATED_RECEIPT_CHANGED');
 const last=[old.lastSupplyIso,...result.map(d=>M.iso(d.date))].sort().at(-1);
 const payload={...old,invoices:result,matchedInvoices:result.length,lastSupplyIso:last,generatedAt:new Date().toISOString(),historicalAcceptanceAudit:{from,through,sourceRunId:48990115756,reconciliationRunId:48995145269,verifiedTargetDocuments:270,verifiedAliasDocuments:20,annulledDocuments:6,protectedUserConfirmedDocuments:1,readErrors:0,closedIndexPreserved:true}};
 const stats={scope,oldRows:old.invoices.reduce((n,d)=>n+d.items.length,0),newRows:result.reduce((n,d)=>n+d.items.length,0),updatedDocuments:updates.length,addedGroups:updates.reduce((n,x)=>n+x.addedGroups,0),correctedGroups:updates.reduce((n,x)=>n+x.correctedGroups,0),removedGroups:updates.reduce((n,x)=>n+x.removedGroups,0),duplicateDocuments:updates.reduce((n,x)=>n+x.duplicateDocuments,0),cancelledDocuments:removedCancelled.reduce((n,x)=>n+x.documents,0),cancelledRows:removedCancelled.reduce((n,x)=>n+x.rows,0)};
 return {payload,stats,updates,removedCancelled,proof};
}
const mix=reconcile('mix',oldMix),produce=reconcile('produce',oldProduce);
write('mix_receipts.json',mix.payload);write('produce_receipts.json',produce.payload);
// Correct the exact source quantities in existing historical purchase rows.
// Non-food entries and unrelated archive documents are left untouched.
const selectedMap=new Map(selected.map(d=>[key(d),d]));let historyRowsUpdated=0,historyDocsUpdated=0;
const history={...oldHistory,invoices:oldHistory.invoices.map(doc=>{
 const d={...doc,supplier:doc.supplier||oldHistory.supplier},source=selectedMap.get(key(d));
 if(!source)return doc;
 const oldBy=new Map(),newBy=new Map();
 const k=r=>[product(r.name),unit(r.unit)].join('\0');
 for(const r of doc.items){const x=k(r);if(!oldBy.has(x))oldBy.set(x,[]);oldBy.get(x).push(r);}
 for(const r of source.rows){const x=k(r);if(!newBy.has(x))newBy.set(x,[]);newBy.get(x).push(r);}
 const out=[],replaced=new Set();let changed=false;
 for(const r of doc.items){
  const id=k(r);if(replaced.has(id))continue;
  const a=oldBy.get(id),b=newBy.get(id);
  if(!b){out.push(...a);replaced.add(id);continue;}
  const total=rs=>[rs.reduce((n,x)=>n+qnum(x.qty),0),rs.reduce((n,x)=>n+cents(x.sum),0)];
  if(JSON.stringify(total(a))===JSON.stringify(total(b))){out.push(...a);replaced.add(id);continue;}
  const replacement=b.map(x=>({line:x.line,name:x.name,qty:x.qty,unit:x.unit,sum:M.round2(x.sum),fact:x.price}));
  out.push(...replacement);replaced.add(id);changed=true;historyRowsUpdated+=replacement.length;
 }
 if(!changed)return doc;
 historyDocsUpdated++;return {...doc,items:out.sort((a,b)=>a.line-b.line)};
})};
if(historyDocsUpdated){history.generatedAt=mix.payload.generatedAt;history.historicalAcceptanceAudit={from,through,reconciliationRunId:48995145269};write('purchase_history.json',history);}
const indexArchive={schemaVersion:1,through,sourceCommit:'00d3626d9f3b720d30030160ef61bd688ef1d5ae',reason:'Preserve already approved Mix index while repairing historical factual receipts; same index algorithm, future dates only',invoices:oldMix.invoices.filter(d=>M.iso(d.date)<=through),index:oldData.index};
assert.ok(oldData.index.points.every(p=>p.dateIso<=through));assert.ok(!fs.existsSync(path.join(pc,'mix_index_frozen_receipts.json')));
write('mix_index_frozen_receipts.json',indexArchive);
const builder=path.join(pc,'mix_build.js'),src=fs.readFileSync(builder,'utf8');
const anchor="fs.writeFileSync(OUT,JSON.stringify(output,null,2)+'\\n');";
assert.ok(src.includes(anchor));const freeze=fs.readFileSync(path.join(__dirname,'frozen_index_patch.txt'),'utf8');fs.writeFileSync(builder,src.replace(anchor,freeze+'\n'+anchor));
cp.execFileSync(process.execPath,[builder,path.join(pc,'mix_receipts.json'),path.join(pc,'mix_data.json')],{stdio:'inherit'});
const data=read('mix_data.json');assert.deepEqual(data.index,oldData.index,'MIX_INDEX_CHANGED');assert.equal(data.products.length,101);
assert.equal(data.index.points.at(-1)?.value,oldData.index.points.at(-1)?.value);
for(const p of oldData.products)assert.ok(data.products.some(x=>x.id===p.id));
const full=read('full.json'),H=require(path.join(pc,'purchase-history-widget'));
const view=P.buildHistory(history,full,produce.payload);
const all=H.combinedHistoryDeliveries(full,history,produce.payload,data);
assert.ok(view.products.flatMap(p=>p.deliveries).some(r=>r.dateIso==='2026-12-10'&&r.invoice==='УТАГ0003589'&&/лук зелен/i.test(r.name)&&r.qty===.2&&r.sum===75.6),'GREEN_ONION_REGRESSION');
assert.ok(data.products.find(p=>p.id==='beef_ribeye').deliveries.some(r=>r.dateIso==='2026-12-11'&&r.invoice==='ТД1112/0507'&&r.fact===2994.47),'RIBEYE_REGRESSION');
assert.ok(data.products.find(p=>p.id==='beef_ribeye').deliveries.some(r=>r.dateIso==='2026-05-21'&&r.invoice==='ТД2105/0665'&&r.sum===15465.69),'HISTORICAL_RIBEYE_REGRESSION');
assert.ok(view.products.flatMap(p=>p.deliveries).some(r=>r.dateIso==='2026-12-11'&&/ежевика/i.test(r.name)&&r.qty===.125&&r.sum===997.88),'BLACKBERRY_REGRESSION');
for(const f of ['price-control/full.json','price-control/current.json','price-control/weekly_produce_index_receipts.json','price-control/invoice_price_slices.json']){const b=fs.readFileSync(path.join(root,f));assert.equal(crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex'),expectedShas[f],'CLOSED_PRICE_PERIOD_CHANGED:'+f);}
const report={generatedAt:new Date().toISOString(),scope:{from,through,only:'food'},sourceAuditRun:48990115756,targetedAuditRun:48995145269,readErrors:0,verifiedDocuments:270,aliasesVerified:20,cancelledDocuments:6,oldPriceIdentifiers:priceOnly.length,protectedUserConfirmed:protectedDocs.length,mix:mix.stats,produce:produce.stats,history:{rowsCorrected:historyRowsUpdated,documentsCorrected:historyDocsUpdated},catalogUnchanged:true,mixIndexUnchanged:true,weeklyProduceIndexUnchanged:true,closedPricePeriodsUnchanged:true,details:{mix:mix.updates,produce:produce.updates,cancelledMix:mix.removedCancelled,cancelledProduce:produce.removedCancelled,aliasProof,priceOnly,protectedDocs}};
const out='/tmp/pc-historical-repair';fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2)+'\n');
console.log('HISTORICAL_ACCEPTANCE_REPAIR_VERIFIED '+JSON.stringify(Object.fromEntries(Object.entries(report).filter(([k])=>k!=='details'))));
