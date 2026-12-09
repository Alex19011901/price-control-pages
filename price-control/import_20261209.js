'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process');
const root=__dirname,read=n=>JSON.parse(fs.readFileSync(path.join(root,n),'utf8')),write=(n,d)=>fs.writeFileSync(path.join(root,n),JSON.stringify(d,null,2)+'\n');
const M=require('./mix_catalog'),P=require('./produce-core'),{convertAudit}=require('./accepted_invoice_rows');
const target='2026-12-09',raw=read('import_20261209_audit.json');
assert.equal(raw.auditRunId,48280803509);assert.equal(raw.pagesScanned,80);assert.equal(raw.selectedSupplies,11);assert.equal(raw.docs.length,4);assert.equal(raw.nonFoodDocs.length,7);
assert.ok(raw.docs.every(d=>M.iso(d.date)===target));
const corrections=[];
function normalize(d){
 const x=JSON.parse(JSON.stringify(d));
 // Exact one-off resolution of DocsInBox's 3-decimal displayed conversion:
 // 2.408 invoice kg * 0.6 = 1.4448, displayed as 1.445. Do not inflate quantity.
 if(x.number==='9610987590199'){
  const i=x.items.find(i=>i.line===5),row=x.fullRows.find(r=>Number(r[0].text)===5);
  assert.ok(i.name.includes('(653646)')&&i.count===2.408&&i.sum===3007.6&&row[7].inputs[0].value==='1.445'&&Number(row[9].inputs[0].value)===0.6);
  assert.equal(Number((i.count*0.6).toFixed(3)),1.445);
  row[7].inputs[0].value=String(i.count*0.6);
  corrections.push({invoice:x.number,line:5,displayedAccepted:1.445,coefficient:0.6,invoiceQty:2.408,reason:'Accepted display rounded to 3 decimals; exact ordered quantity retained'});
 }
 return convertAudit(x);
}
const converted=raw.docs.map(normalize);
const global=converted.filter(d=>/глобал фудс/i.test(d.supplier));
assert.equal(global.length,2);assert.ok(global.every(d=>d.number==='ТД0912/0496'&&d.version===1));
const sku=i=>String(i.name).match(/\(([^()]*)\)\s*$/)?.[1];
const original=raw.docs.filter(d=>/глобал фудс/i.test(d.supplier));
const ordered=d=>d.items.map(i=>[i.line,sku(i),i.count,i.sum]).sort((a,b)=>a[0]-b[0]);
assert.deepEqual(ordered(original[0]),ordered(original[1]),'Global invoice aliases disagree');
const chosen=global.find(d=>d.items.length===5),less=global.find(d=>d.items.length===2);
assert.ok(chosen&&less);for(const i of less.items){const j=chosen.items.find(j=>sku(j)===sku(i));assert.ok(j&&j.count===i.count&&j.sum===i.sum);}
const invoices=converted.filter(d=>!/глобал фудс/i.test(d.supplier)).concat(chosen);
assert.equal(invoices.length,3);assert.equal(invoices.reduce((n,d)=>n+d.items.length,0),17);
assert.ok(invoices.some(d=>d.number==='ПЭ-43378'&&d.items.length===9));
assert.ok(invoices.some(d=>d.number==='9610987590199'&&d.items.length===3&&d.excluded.length===3));
write('import_20261209_accepted.json',{generatedAt:raw.generatedAt,auditRunId:raw.auditRunId,invoices,corrections,duplicateInvoice:{number:chosen.number,keptSupplier:chosen.supplier,excludedSupplier:less.supplier,reason:'Same date, number, ordered SKU, quantity and totals; complete accepted copy retained'}});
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
for(const id of ['beef_eye','beef_topside','beef_tenderloin','flounder','parmesan','chicken_egg','wheat_flour','suluguni'])assert.ok(mix.rows.some(x=>x.productId===id),'Missing Mix category: '+id);
assert.equal(produce.rows.filter(x=>x.invoice==='ПЭ-43378').length,9);
cp.execFileSync(process.execPath,[path.join(root,'mix_build.js'),path.join(root,'mix_receipts.json'),path.join(root,'mix_data.json')],{stdio:'inherit'});
const data=read('mix_data.json');
for(const old of priorMix.products){const cur=data.products.find(p=>p.id===old.id);assert.ok(cur);assert.deepEqual(cur.deliveries.filter(r=>r.dateIso<target),old.deliveries.filter(r=>r.dateIso<target),'Closed Mix history changed: '+old.id);}
assert.deepEqual(data.index.points.filter(p=>p.dateIso<target),priorMix.index.points.filter(p=>p.dateIso<target),'Closed Mix index changed');
const pview=P.buildHistory(read('purchase_history.json'),read('full.json'),produce.d);
console.log('DEC09_PRODUCE_VIEW '+JSON.stringify(pview.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso===target).map(r=>({label:p.label,date:r.date,price:r.price,name:r.name,invoice:r.invoice})))));
console.log('DEC09_MIX_VIEW '+JSON.stringify(data.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso===target).map(r=>({label:p.label,price:r.displayFact??r.fact,unit:r.displayUnit??r.unit,name:r.name,invoice:r.invoice})))));
