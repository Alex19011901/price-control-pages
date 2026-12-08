'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process');
const root=__dirname,read=n=>JSON.parse(fs.readFileSync(path.join(root,n),'utf8')),write=(n,d)=>fs.writeFileSync(path.join(root,n),JSON.stringify(d,null,2)+'\n');
const M=require('./mix_catalog'),P=require('./produce-core'),{convertAudit}=require('./accepted_invoice_rows');
const target='2026-12-08',raw=read('import_20261208_audit.json');
assert.equal(raw.docs.length,3);assert.equal(raw.pagesScanned,80);assert.equal(raw.selectedSupplies,3);
assert.ok(raw.docs.every(d=>M.iso(d.date)===target));
const invoices=raw.docs.map(convertAudit);
assert.equal(invoices.reduce((n,d)=>n+d.items.length,0),47);
assert.equal(invoices.reduce((n,d)=>n+d.excluded.length,0),15);
assert.ok(invoices.some(d=>d.number==='УТАГ0003570'&&d.items.length===29&&d.excluded.length===0&&d.items.some(i=>i.line===15&&i.count===7.6&&i.sum===3693.6)));
assert.ok(invoices.some(d=>d.number==='ОСУТ-024120'&&d.items.length===2));
assert.ok(invoices.some(d=>d.number==='9610984480199'&&d.items.length===16&&d.excluded.length===15));
const earlier=read('import_20261208_accepted.json');
for(const old of earlier.invoices){const cur=invoices.find(d=>d.number===old.number&&d.supplier===old.supplier);assert.ok(cur);for(const item of old.items)assert.deepEqual(cur.items.find(i=>i.line===item.line),item,'Previously accepted row changed unexpectedly');}
write('import_20261208_accepted.json',{generatedAt:raw.generatedAt,auditRunId:raw.auditRunId,invoices});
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
 d.invoices=old.concat(fresh).sort((a,b)=>M.iso(a.date).localeCompare(M.iso(b.date))||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
 assert.equal(JSON.stringify(d.invoices.filter(x=>M.iso(x.date)!==target)),closed,'Closed receipt history changed');
 Object.assign(d,{generatedAt:raw.generatedAt,scanStart:target,lastSupplyIso:target,suppliesScanned:raw.selectedSupplies,invoicesScanned:raw.docs.length,invoiceErrors:0,matchedInvoices:d.invoices.length});
 write(filename,d);console.log('DEC08_'+kind+' '+JSON.stringify({docs:fresh.length,rows:rows.length,detail:rows}));return {d,rows};
}
if(process.argv[2]==='--normalize')process.exit(0);
const mix=merge('mix_receipts.json',M,'MIX'),produce=merge('produce_receipts.json',P,'PRODUCE');
assert.ok(produce.rows.some(x=>x.invoice==='ОСУТ-024120'&&x.name.includes('авокадо'))&&produce.rows.some(x=>x.invoice==='ОСУТ-024120'&&x.name.includes('лайм')),'Organic receipts missing from fresh produce');
cp.execFileSync(process.execPath,[path.join(root,'mix_build.js'),path.join(root,'mix_receipts.json'),path.join(root,'mix_data.json')],{stdio:'inherit'});
const data=read('mix_data.json');
for(const old of priorMix.products){const cur=data.products.find(p=>p.id===old.id);assert.ok(cur);assert.deepEqual(cur.deliveries.filter(r=>r.dateIso<target),old.deliveries.filter(r=>r.dateIso<target),'Closed Mix history changed: '+old.id);}
assert.deepEqual(data.index.points.filter(p=>p.dateIso<target),priorMix.index.points.filter(p=>p.dateIso<target),'Closed Mix index changed');
const pview=P.buildHistory(read('purchase_history.json'),read('full.json'),produce.d);
console.log('DEC08_PRODUCE_VIEW '+JSON.stringify(pview.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso===target).map(r=>({label:p.label,date:r.date,price:r.price,name:r.name,invoice:r.invoice})))));
