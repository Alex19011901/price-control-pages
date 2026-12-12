'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process'),crypto=require('node:crypto');
const stage=__dirname,root=path.resolve(stage,'../..'),pc=path.join(root,'price-control');
const read=n=>JSON.parse(fs.readFileSync(path.join(pc,n),'utf8')),write=(n,d)=>fs.writeFileSync(path.join(pc,n),JSON.stringify(d,null,2)+'\n');
const fixture=JSON.parse(fs.readFileSync(path.join(stage,'fixture.json'),'utf8'));
const replacements=JSON.parse(fs.readFileSync(path.join(stage,'replacements.json'),'utf8'));
for(const [file,x] of Object.entries(replacements)){
 const target=path.join(root,file),old=fs.readFileSync(target),sha=crypto.createHash('sha1').update('blob '+old.length+'\0').update(old).digest('hex');
 assert.equal(sha,x.oldSha,'Source changed since reviewed patch: '+file);
 fs.writeFileSync(target,x.content);
}
const M=require(path.join(pc,'mix_catalog')),P=require(path.join(pc,'produce-core')),H=require(path.join(pc,'purchase-history-widget'));
const {factSignature}=require(path.join(pc,'actual_invoice_rows'));
const date='11.12.2026',day='2026-12-11',newIds=new Set(['beef_ribeye','borodinsky_700','pistachio_peeled','jubilee_cookies_403','pasta_horns_450','pasta_picolletti_450','pickled_cornichons_18l','blackcurrant_frozen','rice_parboiled_900','herring_matias_1kg','vanilla_sugar_1kg','powdered_sugar_1kg']);
assert.equal(M.PRODUCTS.length,101);assert.equal(M.PRODUCTS.filter(p=>!p.displayOnly).length,67);
assert.ok(M.PRODUCTS.filter(p=>newIds.has(p.id)).every(p=>p.displayOnly));assert.equal(fixture.uniqueRows,21);
assert.equal(fixture.verification.registryRead,3);assert.equal(fixture.verification.activeRegistry,3);
const oldMix=read('mix_receipts.json'),oldProduce=read('produce_receipts.json'),oldData=read('mix_data.json');
const mix=JSON.parse(JSON.stringify(oldMix)),produce=JSON.parse(JSON.stringify(oldProduce));
const key=d=>[d.date,M.norm(d.supplier),d.invoice].join('\0');
function add(d,target,item){
 const k=key(d);let dst=target.invoices.find(x=>key(x)===k);
 if(!dst){dst={date:d.date,supplier:d.supplier,invoice:d.invoice,version:d.version,items:[]};target.invoices.push(dst);}
 assert.equal(dst.version,d.version);
 const old=dst.items.find(i=>i.line===item.line);
 if(old)assert.deepEqual(old,item,'Existing receipt line differs');
 else dst.items.push(item);
 dst.items.sort((a,b)=>a.line-b.line);
}
let newArchived=0;
for(const a of fixture.archive){
 assert.ok(newIds.has(a.item.productId));assert.equal(M.classify(a.item.name)?.id,a.item.productId);
 assert.ok(M.iso(a.date)<day);const before=mix.invoices.flatMap(x=>x.items).length;add(a,mix,a.item);newArchived+=mix.invoices.flatMap(x=>x.items).length-before;
}
assert.equal(newArchived,10);
let mixCount=0,produceCount=0;
for(const d of fixture.docs){
 assert.equal(d.date,date);assert.equal(d.version,1);assert.equal(new Set(d.items.map(i=>i.line)).size,d.items.length);
 for(const r of d.items){
  assert.ok(r.qty>0&&r.qty===r.posted&&Math.abs(r.sum/r.qty-r.price)<=.011);
  const a=M.classify(r.name),b=P.classify(r.name);assert.ok(Boolean(a)!==Boolean(b),'Unknown/double classified product '+r.name);
  const item={line:r.line,productId:(a||b).id,name:r.name,unit:r.unit,qty:r.qty,sum:r.sum};
  if(a){add(d,mix,item);mixCount++;}else{add(d,produce,item);produceCount++;}
 }
}
assert.equal(mixCount,5);assert.equal(produceCount,16);
const archivedKey=d=>key(d);
const sort=d=>d.invoices.sort((a,b)=>M.iso(a.date).localeCompare(M.iso(b.date))||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
for(const x of [mix,produce]){sort(x);assert.equal(new Set(x.invoices.map(key)).size,x.invoices.length);x.matchedInvoices=x.invoices.length;x.generatedAt=fixture.generatedAt;x.factQuantityFrom=day;x.repairVerification={auditRunId:fixture.auditRunId,uniqueDocs:2,uniqueRows:21};}
mix.catalogRevision=12;mix.products=101;
for(const d of oldMix.invoices){const now=mix.invoices.find(x=>key(x)===key(d));assert.ok(now);assert.deepEqual({...now,items:now.items.filter(i=>!newIds.has(i.productId))},d,'Established Mix facts changed');}
for(const d of oldProduce.invoices){const now=produce.invoices.find(x=>key(x)===key(d));assert.ok(now);const same=now.items.filter(i=>d.items.some(j=>j.line===i.line));assert.deepEqual({...now,items:same},d,'Established produce facts changed');}
assert.deepEqual(produce.invoices.filter(d=>d.date!==date),oldProduce.invoices.filter(d=>d.date!==date));
write('mix_receipts.json',mix);write('produce_receipts.json',produce);
cp.execFileSync(process.execPath,[path.join(pc,'mix_build.js'),path.join(pc,'mix_receipts.json'),path.join(pc,'mix_data.json')],{stdio:'inherit'});
const data=read('mix_data.json');
for(const p of oldData.products){const next=data.products.find(x=>x.id===p.id);assert.ok(next);assert.deepEqual(next.deliveries,p.deliveries,'Established Mix history changed: '+p.id);}
assert.deepEqual(data.index,oldData.index,'Established Mix index changed');
assert.equal(data.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso===day)).length,5);
for(const id of newIds){const p=data.products.find(x=>x.id===id);assert.ok(p&&p.count>0&&p.indexUnit===null&&p.indexedDeliveries===0,'New category missing or indexed '+id);}
const full=read('full.json'),slices=read('invoice_price_slices.json');assert.equal(full.currentKey,day);
const previousPeriods=full.periods.filter(p=>p.key!==day),oldIndex=JSON.stringify(full.indexGroups),oldSlices=slices.slices.filter(s=>s.supplyDate!==date);
const price=fixture.price,d=fixture.docs.find(d=>d.invoice==='ПЭ-43686'),rules=new Map(price.rows.map(r=>[r.sku,r]));
const rows=[],sr=[],round=n=>Math.floor(n*100+.5+1e-8)/100;let pos=0;
for(const i of d.items){
 const m=i.name.match(/^(.*),\s*([^,]+?)\s*\(([^()]*)\)$/);assert.ok(m,i.name);const p=rules.get(m[3]),name=m[1].trim();
 assert.ok(p&&p.line===i.line&&M.norm(p.name)===M.norm(name)&&M.norm(p.unit)===M.norm(i.unit),i.name);
 const qty=Math.round(i.qty*1000),sum=Math.round(i.sum*100),list=Math.round(p.price*100);
 assert.ok(Math.abs(qty/1000-i.qty)<1e-8&&Math.abs(sum/100-i.sum)<1e-8&&Math.abs(list/100-p.price)<1e-8);
 const v=sum*1000-list*qty;pos+=Math.max(0,v);
 const fact=round(i.sum/i.qty),delta=round(fact-p.price),impact=round(v/100000);
 rows.push([i.name,date,d.invoice,i.qty,i.unit,p.price,fact,delta,impact,delta>0?'ABOVE':delta<0?'BELOW':'EQUAL']);
 sr.push({name,unit:i.unit,price:p.price,priceSourceName:p.name,sourceRow:p.sourceRow,sourceUnit:p.unit,matchMethod:'exact normalized name + unit'});
}
assert.equal(rows.length,18);
const period={key:day,label:'Поставка 11.12',supplier:'Парадис Экзотика',start:date,end:date,docs:1,rows:rows.length,above:rows.filter(r=>r[9]==='ABOVE').length,below:rows.filter(r=>r[9]==='BELOW').length,equal:rows.filter(r=>r[9]==='EQUAL').length,unmatched:0,overpay:round(pos/100000),priceDocumentDate:price.sourceValidDate,indexGroup:'paradis_return',rowsData:rows};
full.currentKey=day;full.generatedAt=fixture.generatedAt;full.periods=[period,...previousPeriods];
slices.slices=[...oldSlices,{invoice:d.invoice,supplyDate:date,supplier:price.supplier,source:price.source,sourceValidDate:price.sourceValidDate,rows:sr}];
assert.equal(JSON.stringify(full.indexGroups),oldIndex);
assert.equal(new Set(full.periods.flatMap(p=>[...new Set(p.rowsData.map(r=>r[2]))])).size,full.periods.reduce((n,p)=>n+p.docs,0));
const view=P.buildHistory(read('purchase_history.json'),full,produce);
assert.equal(view.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso===day)).length,16);
const history=H.combinedHistoryDeliveries(full,read('purchase_history.json'),produce,data);
assert.equal(H.baseDeliveries(period,d.invoice).length,18);
assert.ok(H.baseDeliveries(period,d.invoice).every(b=>H.previousForProduct(history,b).every(r=>r.key===b.key&&r.unit===b.unit)));
write('full.json',full);write('current.json',{generatedAt:fixture.generatedAt,week:period});write('invoice_price_slices.json',slices);
console.log('DEC11_ALL_FACT_ROWS_VERIFIED',JSON.stringify({uniqueRows:21,mix:mixCount,produce:produceCount,archiveAdded:newArchived,categories:data.products.length,indexUnchanged:true,overpay:period.overpay,priceRows:period.rows}));
console.log('DEC11_REPAIRED_PRICE_ROWS',JSON.stringify(rows));
