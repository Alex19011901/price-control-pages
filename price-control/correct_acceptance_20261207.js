'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process');
const root=__dirname,read=n=>JSON.parse(fs.readFileSync(path.join(root,n),'utf8')),write=(n,d)=>fs.writeFileSync(path.join(root,n),JSON.stringify(d,null,2)+'\n');
const first='2026-12-04',last='2026-12-07',audit=read('import_20261204_07_accepted.json');
assert.equal(audit.acceptanceVerified,true);
const M=require('./mix_catalog'),P=require('./produce-core');
assert.equal(audit.unreadable,0);assert.equal(audit.pagesScanned,80);assert.equal(audit.invoices.length,8);
const oldMix=read('mix_data.json'),oldProduce=read('produce_receipts.json');
const isRecent=d=>M.iso(d.date)>=first&&M.iso(d.date)<=last;
const supplier=s=>M.norm(s).replace(/\s+/g,' ');
const canonical=d=>{
 const n=String(d.invoice||d.number).trim();
 return supplier(d.supplier).includes('айш гарден')?n.toLowerCase().replace(/^утаг0*/,''):n;
};
const key=d=>[d.date,supplier(d.supplier),canonical(d)].join('\0');
assert.equal(new Set(audit.invoices.map(key)).size,audit.invoices.length);
// Price / source identity checks for the exact existing-category additions.
assert.equal(M.classify('150Г СЫР МОЦАРЕЛЛА 45% GALBANI МИНИ БЗМЖ,ШТ (279224)').id,'mozzarella_mini_150');
assert.equal(M.classify('Филе грудки утки б/к с кожей Халяль 1/10кг Китай,кг (УТ-0014915)').id,'duck_fillet_china');
assert.equal(M.classify('!/Икра Лососевая ИМИТИРОВАННАЯ 220г,шт (00-00006407)'),null);
assert.equal(P.classify('Картофель сладкий (Батат),кг. (00000002496)').label,'Батат');
assert.equal(P.classify('Редис Дайкон,кг. (00000002604)').label,'Дайкон');
assert.equal(P.classify('Яблоки голден, сорт 1,кг. (00000002733)').label,'Яблоки Гольден');
function merge(filename,C,kind){
 const raw=read(filename),oldHistory=raw.invoices.filter(d=>!isRecent(d));
 const before=JSON.stringify(oldHistory);
 const prior=new Map();
 for(const d of raw.invoices.filter(isRecent)){
  const k=key(d),p=prior.get(k)||[];p.push(d);prior.set(k,p);
 }
 const merged=[],rows=[];
 for(const d of audit.invoices){
  assert.ok(isRecent(d)&&d.number&&Number.isInteger(d.version)&&Array.isArray(d.items));
  assert.equal(new Set(d.items.map(x=>x.line)).size,d.items.length);
  const old=prior.get(key(d))||[];prior.delete(key(d));
  const items=d.items.flatMap(i=>{assert.ok(i.count>0&&i.sum>=0&&i.name&&i.unit);
   const p=C.classify(i.name);return p?[{line:i.line,productId:p.id,name:i.name,unit:i.unit,qty:i.count,sum:M.round2(i.sum)}]:[];
  });
  const receipt={date:d.date,supplier:d.supplier,invoice:d.number,version:d.version,items};
  if(!items.length)continue;
  merged.push(receipt);
  rows.push(...items.map(i=>({date:receipt.date,invoice:receipt.invoice,id:i.productId,name:i.name,qty:i.qty,unit:i.unit,sum:i.sum})));
 }
 assert.equal(prior.size,0,'Previously verified recent receipt missing: '+JSON.stringify([...prior.keys()]));
 raw.invoices=oldHistory.concat(merged).sort((a,b)=>M.iso(a.date).localeCompare(M.iso(b.date))||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
 assert.equal(new Set(merged.map(key)).size,merged.length);
 assert.equal(JSON.stringify(raw.invoices.filter(d=>!isRecent(d))),before,'Closed source history changed');
 Object.assign(raw,{generatedAt:audit.generatedAt,scanStart:first,lastSupplyIso:last,suppliesScanned:audit.selectedSupplies,invoicesScanned:audit.auditedInvoiceCount,invoiceErrors:0,matchedInvoices:raw.invoices.length});
 if(kind==='MIX'){
   // Only the newly requested exact cheese family may be added before 04.12.
   const archive=new Map(raw.invoices.map(d=>[key(d),d]));
   for(const d of audit.cheeseHistory){
     const k=key(d),prev=archive.get(k);
     const items=d.items.map(i=>({line:i.line,productId:'mozzarella_tropolini_2kg',name:i.name,unit:i.unit,qty:i.count,sum:M.round2(i.sum)}));
     assert.ok(items.every(i=>M.classify(i.name)?.id==='mozzarella_tropolini_2kg'));
     if(prev){assert.ok(!prev.items.some(i=>i.productId==='mozzarella_tropolini_2kg'));prev.items.push(...items)}
     else{const x={date:d.date,supplier:d.supplier,invoice:d.number,version:d.version,items};raw.invoices.push(x);archive.set(k,x)}
   }
   raw.catalogRevision=9;raw.products=M.PRODUCTS.length;
   raw.invoices.sort((a,b)=>M.iso(a.date).localeCompare(M.iso(b.date))||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
   raw.matchedInvoices=raw.invoices.length;
 }
 write(filename,raw);
 console.log('DECEMBER_'+kind+' '+JSON.stringify({rows:rows.length,docs:merged.length,byDate:Object.fromEntries(['04.12.2026','05.12.2026','06.12.2026','07.12.2026'].map(d=>[d,rows.filter(r=>r.date===d).length])),detail:rows}));
 return {raw,rows};
}
const mix=merge('mix_receipts.json',M,'MIX'),produce=merge('produce_receipts.json',P,'PRODUCE');
cp.execFileSync(process.execPath,[path.join(root,'mix_build.js'),path.join(root,'mix_receipts.json'),path.join(root,'mix_data.json')],{stdio:'inherit'});
const data=read('mix_data.json');
for(const old of oldMix.products){
 const cur=data.products.find(p=>p.id===old.id);
 assert.deepEqual(cur.deliveries.filter(r=>r.dateIso<first),old.deliveries.filter(r=>r.dateIso<first),'Closed Mix history changed: '+old.id);
}
assert.deepEqual(data.index.points.filter(p=>p.dateIso<first),oldMix.index.points.filter(p=>p.dateIso<first),'Closed Mix index changed');
const pview=P.buildHistory(read('purchase_history.json'),read('full.json'),produce.raw);
const pv=pview.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso>=first&&r.dateIso<=last).map(r=>({label:p.label,date:r.date,price:r.price,name:r.name,invoice:r.invoice})));
assert.equal(pv.length,produce.rows.length,'Accepted produce rows not rendered exactly once');
assert.ok(!pv.some(r=>audit.excluded.some(x=>x.date===r.date&&x.invoice===r.invoice&&x.name===r.name)),'Rejected produce visible');
const blue=data.products.find(p=>p.id==='mozzarella_tropolini_2kg');
assert.equal(blue.indexUnit,null);
assert.ok(blue.deliveries.some(r=>r.date==='04.12.2026'&&r.fact===675)&&blue.deliveries.some(r=>r.date==='06.12.2026'&&r.fact===675));
assert.ok(!data.products.find(p=>p.id==='gouda').deliveries.some(r=>r.date==='06.12.2026'&&/BIBERTALER/i.test(r.name)),'Rejected cheese visible');
assert.ok(!data.products.find(p=>p.id==='puff_pastry').deliveries.some(r=>r.date==='05.12.2026'),'Rejected pastry visible');
console.log('TROPOLINI_VERIFIED '+JSON.stringify(blue.deliveries));
assert.ok(pv.some(r=>r.label==='Батат')&&pv.some(r=>r.label==='Дайкон')&&pv.some(r=>r.label==='Яблоки Гольден'));
console.log('DECEMBER_PRODUCE_VIEW '+JSON.stringify({rows:pv,stats:pview.stats}));
const view=data.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso>=first&&r.dateIso<=last).map(r=>({label:p.label,date:r.date,price:r.displayFact??r.fact,name:r.name,invoice:r.invoice})));
console.log('DECEMBER_MIX_VIEW '+JSON.stringify(view));
