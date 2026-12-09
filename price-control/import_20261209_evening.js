'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process');
const root=__dirname,read=n=>JSON.parse(fs.readFileSync(path.join(root,n),'utf8')),write=(n,d)=>fs.writeFileSync(path.join(root,n),JSON.stringify(d,null,2)+'\n');
const M=require('./mix_catalog'),P=require('./produce-core'),{convertAudit}=require('./accepted_invoice_rows');
const target='2026-12-09',beta=read('import_20261209_evening_audit.json'),legacy=read('import_20261209_legacy_supplement.json');
assert.equal(beta.auditRunId,48370984831);assert.equal(beta.pagesScanned,80);assert.equal(beta.selectedSupplies,12);assert.equal(beta.docs.length,4);assert.equal(beta.nonFoodDocs.length,8);
assert.equal(legacy.auditRunId,48378505120);assert.equal(legacy.innerNumber,'DX001868A');assert.equal(legacy.doc.number,'0000-012528');assert.equal(legacy.doc.items.length,3);
assert.deepEqual(convertAudit(legacy.doc),legacy.accepted);
assert.equal(M.round2(legacy.accepted.items.reduce((s,i)=>s+i.sum,0)),26432.79);
assert.ok(!beta.docs.some(d=>d.number===legacy.doc.number),'Legacy invoice already in beta audit');
const raw={...beta,generatedAt:legacy.generatedAt,auditRunId:legacy.auditRunId,selectedSupplies:beta.selectedSupplies+1,docs:beta.docs.concat(legacy.doc)};
assert.ok(raw.docs.every(d=>M.iso(d.date)===target));
const corrections=[];
const converted=raw.docs.map(convertAudit);
const global=converted.filter(d=>/глобал фудс/i.test(d.supplier));
assert.equal(global.length,2);assert.ok(global.every(d=>d.number==='ТД0912/0496'&&d.version===1));
const sku=i=>String(i.name).match(/\(([^()]*)\)\s*$/)?.[1];
const original=raw.docs.filter(d=>/глобал фудс/i.test(d.supplier));
const ordered=d=>d.items.map(i=>[i.line,sku(i),i.count,i.sum]).sort((a,b)=>a[0]-b[0]);
assert.deepEqual(ordered(original[0]),ordered(original[1]),'Global invoice aliases disagree');
const chosen=global.find(d=>/торговый дом/i.test(d.supplier)),other=global.find(d=>d!==chosen);
assert.ok(chosen&&other&&chosen.items.length===5&&other.items.length===5);
for(const i of other.items){const j=chosen.items.find(j=>sku(j)===sku(i));assert.ok(j&&j.count===i.count&&j.sum===i.sum);}
const invoices=converted.filter(d=>!/глобал фудс/i.test(d.supplier)).concat(chosen);
assert.equal(invoices.length,4);assert.equal(invoices.reduce((n,d)=>n+d.items.length,0),23);
assert.ok(invoices.some(d=>d.number==='ПЭ-43378'&&d.items.length===9));
assert.ok(invoices.some(d=>d.number==='9610987590199'&&d.items.length===6&&d.excluded.length===0));
const previous=read('import_20261209_accepted.json');
for(const old of previous.invoices){const cur=invoices.find(d=>d.number===old.number&&d.supplier===old.supplier);assert.ok(cur);for(const item of old.items)assert.deepEqual(cur.items.find(i=>i.line===item.line),item,'Previously accepted row changed unexpectedly');}
const classified=invoices.flatMap(x=>x.items.map(i=>({invoice:x.number,supplier:x.supplier,line:i.line,name:i.name,qty:i.count,unit:i.unit,sum:i.sum,mix:M.classify(i.name)?.id??null,produce:P.classify(i.name)?.id??null})));
console.log('DEC09_ALL_ACCEPTED_CLASSIFIED '+JSON.stringify(classified));
write('import_20261209_accepted.json',{generatedAt:raw.generatedAt,auditRunId:raw.auditRunId,sourceAuditRunIds:[beta.auditRunId,legacy.auditRunId],invoices,corrections,duplicateInvoice:{number:chosen.number,keptSupplier:chosen.supplier,excludedSupplier:other.supplier,reason:'Same date, number, ordered SKU, quantity and totals; complete official accepted copy retained'},classified});
if(process.argv[2]==='--normalize')process.exit(0);
const priorMix=read('mix_data.json');
function merge(filename,C,kind){
 const d=read(filename),old=d.invoices.filter(x=>M.iso(x.date)!==target);
 assert.ok(d.invoices.every(x=>M.iso(x.date)<=target),'Unexpected newer history');
 const closed=JSON.stringify(old);
 const rows=[];
 const fresh=invoices.flatMap(x=>{
  const items=x.items.flatMap(i=>{assert.ok(i.count>0&&i.sum>=0);const p=C.classify(i.name);return p?[{line:i.line,productId:p.id,name:i.name,unit:i.unit,qty:i.count,sum:M.round2(i.sum)}]:[]});
  rows.push(...items.map(i=>({...i,invoice:x.number,supplier:x.supplier})));
  return items.length?[{date:x.date,supplier:x.supplier,invoice:x.number,version:x.version,items}]:[];
 });
 for(const existing of d.invoices.filter(x=>M.iso(x.date)===target)){
  const found=fresh.find(f=>f.invoice===existing.invoice);
  assert.ok(found,'Existing receipt would be lost: '+existing.invoice);
  for(const item of existing.items)assert.ok(found.items.some(i=>i.line===item.line&&i.productId===item.productId&&i.qty===item.qty&&i.sum===item.sum),'Existing accepted row would be lost: '+existing.invoice);
 }
 d.invoices=old.concat(fresh).sort((a,b)=>M.iso(a.date).localeCompare(M.iso(b.date))||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
 assert.equal(JSON.stringify(d.invoices.filter(x=>M.iso(x.date)!==target)),closed,'Closed receipt history changed');
 Object.assign(d,{generatedAt:raw.generatedAt,scanStart:target,lastSupplyIso:target,suppliesScanned:raw.selectedSupplies,invoicesScanned:raw.selectedSupplies,invoiceErrors:0,matchedInvoices:d.invoices.length});
 write(filename,d);console.log('DEC09_'+kind+' '+JSON.stringify({docs:fresh.length,rows:rows.length,detail:rows}));return {d,rows};
}
const mix=merge('mix_receipts.json',M,'MIX'),produce=merge('produce_receipts.json',P,'PRODUCE');
for(const id of ['beef_eye','beef_topside','beef_tenderloin','flounder','parmesan','chicken_egg','wheat_flour','suluguni','puff_pastry'])assert.ok(mix.rows.some(x=>x.productId===id),'Missing Mix category: '+id);
assert.equal(produce.rows.filter(x=>x.invoice==='ПЭ-43378').length,9);
assert.deepEqual(mix.rows.filter(x=>x.invoice===legacy.doc.number).map(x=>[x.productId,x.qty,x.sum]),[['dorado',10,9160],['scallops',5,11750],['chicken_fillet',10.115,5522.79]]);
cp.execFileSync(process.execPath,[path.join(root,'mix_build.js'),path.join(root,'mix_receipts.json'),path.join(root,'mix_data.json')],{stdio:'inherit'});
const data=read('mix_data.json');
for(const old of priorMix.products){const cur=data.products.find(p=>p.id===old.id);assert.ok(cur);assert.deepEqual(cur.deliveries.filter(r=>r.dateIso<target),old.deliveries.filter(r=>r.dateIso<target),'Closed Mix history changed: '+old.id);}
assert.deepEqual(data.index.points.filter(p=>p.dateIso<target),priorMix.index.points.filter(p=>p.dateIso<target),'Closed Mix index changed');
const pview=P.buildHistory(read('purchase_history.json'),read('full.json'),produce.d);
console.log('DEC09_PRODUCE_VIEW '+JSON.stringify(pview.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso===target).map(r=>({label:p.label,date:r.date,price:r.price,name:r.name,invoice:r.invoice})))));
console.log('DEC09_MIX_VIEW '+JSON.stringify(data.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso===target).map(r=>({label:p.label,price:r.displayFact??r.fact,unit:r.displayUnit??r.unit,name:r.name,invoice:r.invoice})))));
