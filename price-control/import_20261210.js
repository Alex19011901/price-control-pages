'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process');
const root=__dirname,read=n=>JSON.parse(fs.readFileSync(path.join(root,n),'utf8')),write=(n,d)=>fs.writeFileSync(path.join(root,n),JSON.stringify(d,null,2)+'\n');
const M=require('./mix_catalog'),P=require('./produce-core');
const day='2026-12-10',date='10.12.2026',raw=read('import_20261210_audit.json'),price=read('price_aish_20261210_selected.json');
assert.equal(raw.auditRunId,48610299570);assert.equal(raw.docs.length,2);assert.equal(raw.rows,17);assert.equal(raw.excluded,3);
assert.equal(raw.verification.registryRead,raw.verification.activeRegistry);assert.equal(raw.verification.registryRead,2);
assert.equal(price.sourceValidDate,'08.12.2026');assert.equal(price.originalSha256,'f729a945a97b84811f98cf07579cb1d736f570e53c522064c42ef2e60f6eabb0');
const invoices=raw.docs.map(d=>{
 assert.equal(d.date,date);assert.equal(d.count,d.rows.length);assert.equal(d.partial,0);
 assert.equal(new Set(d.rows.map(r=>r.line)).size,d.count);
 return {date:d.date,supplier:d.supplier,number:d.invoice,version:d.version,items:d.rows.map(r=>{
  assert.ok(r.qty>0&&r.sum>=0);assert.equal(M.classify(r.name)?.id??null,r.mix);assert.equal(P.classify(r.name)?.id??null,r.produce);
  assert.ok(Boolean(r.mix)!==Boolean(r.produce),'Unclassified or double classified: '+r.name);
  return {line:r.line,name:r.name,count:r.qty,unit:r.unit,sum:r.sum};
 }),excludedCount:d.excluded,partialCount:d.partial};
});
assert.equal(invoices.reduce((n,d)=>n+d.items.length,0),17);
assert.equal(new Set(invoices.map(d=>d.supplier+'\0'+d.number)).size,2);
write('import_20261210_accepted.json',{generatedAt:raw.generatedAt,auditRunId:raw.auditRunId,verification:raw.verification,invoices});
const priorMix=read('mix_data.json');
function merge(filename,C,kind,expected){
 const d=read(filename),old=d.invoices.filter(x=>M.iso(x.date)!==day),closed=JSON.stringify(old);
 assert.ok(d.invoices.every(x=>M.iso(x.date)<=day),'Unexpected newer history');
 const rows=[],fresh=invoices.flatMap(x=>{
  const items=x.items.flatMap(i=>{const p=C.classify(i.name);return p?[{line:i.line,productId:p.id,name:i.name,unit:i.unit,qty:i.count,sum:M.round2(i.sum)}]:[]});
  rows.push(...items.map(i=>({...i,invoice:x.number,supplier:x.supplier})));
  return items.length?[{date:x.date,supplier:x.supplier,invoice:x.number,version:x.version,items}]:[];
 });
 for(const existing of d.invoices.filter(x=>M.iso(x.date)===day)){
  const found=fresh.find(f=>f.invoice===existing.invoice&&f.supplier===existing.supplier);
  assert.ok(found,'Existing receipt would be lost: '+existing.invoice);
  for(const item of existing.items)assert.ok(found.items.some(i=>i.line===item.line&&i.productId===item.productId&&i.qty===item.qty&&i.sum===item.sum),'Existing accepted row would be lost');
 }
 assert.equal(rows.length,expected);
 d.invoices=old.concat(fresh).sort((a,b)=>M.iso(a.date).localeCompare(M.iso(b.date))||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
 assert.equal(JSON.stringify(d.invoices.filter(x=>M.iso(x.date)!==day)),closed,'Closed receipt history changed');
 Object.assign(d,{generatedAt:raw.generatedAt,scanStart:day,lastSupplyIso:day,suppliesScanned:raw.listing.beta,invoicesScanned:raw.docs.length,registryVerification:{...raw.verification,...raw.listing.diagnostics,supplementInvoices:raw.verification.activeRegistry-raw.listing.beta},invoiceErrors:0,matchedInvoices:d.invoices.length});
 write(filename,d);console.log('DEC10_'+kind,JSON.stringify({docs:fresh.length,rows:rows.length,detail:rows}));return {d,rows};
}
const mix=merge('mix_receipts.json',M,'MIX',6),produce=merge('produce_receipts.json',P,'PRODUCE',11);
cp.execFileSync(process.execPath,[path.join(root,'mix_build.js'),path.join(root,'mix_receipts.json'),path.join(root,'mix_data.json')],{stdio:'inherit'});
const data=read('mix_data.json');
for(const old of priorMix.products){const cur=data.products.find(p=>p.id===old.id);assert.ok(cur);assert.deepEqual(cur.deliveries.filter(r=>r.dateIso<day),old.deliveries.filter(r=>r.dateIso<day),'Closed Mix history changed: '+old.id);}
assert.deepEqual(data.index.points.filter(p=>p.dateIso<day),priorMix.index.points.filter(p=>p.dateIso<day),'Closed Mix index changed');
assert.equal(data.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso===day)).length,6);
const full=read('full.json'),slices=read('invoice_price_slices.json');
assert.ok(full.currentKey==='2026-12-09'||full.currentKey===day);
const closed=full.periods.filter(p=>p.key!==day),oldSlices=slices.slices.filter(s=>s.supplyDate!==date);
assert.ok(closed.every(p=>p.key<day));const frozen=JSON.stringify(full.indexGroups);
const d=invoices.find(x=>x.number==='УТАГ0003589'),rules=new Map(price.rows.map(r=>[r.sku,r])),rows=[],sr=[];
let overpay=0;
for(const i of d.items.filter(i=>P.classify(i.name))){
 const m=i.name.match(/^(.*),\s*([^,]+?)\s*\(([^()]*)\)$/);assert.ok(m,i.name);
 const name=m[1].trim(),sku=m[3],p=rules.get(sku);assert.ok(p&&p.receiptName===name&&p.line===i.line,i.name);
 const unit=i.unit.toLowerCase().trim().replace(/\.$/,'');
 assert.ok((p.factor===1&&unit===p.unit)||(p.factor===.25&&unit==='шт'&&p.unit==='кг'&&name.includes('250 гр')));
 const value=M.round2(p.price*p.factor),fact=M.round2(i.sum/i.count),delta=M.round2(fact-value);
 const impact=M.round2(i.sum-value*i.count+1e-9);overpay+=Math.max(0,i.sum-value*i.count);
 const status=delta>0?'ABOVE':delta<0?'BELOW':'EQUAL';
 rows.push([i.name,date,d.number,i.count,i.unit,value,fact,delta,impact,status]);
 const row={name,unit:i.unit,price:value,priceSourceName:p.name,sourceRow:p.sourceRow,sourceUnit:p.unit,matchMethod:p.confirmation||'verified exact product and unit'};
 if(p.factor!==1)Object.assign(row,{sourcePrice:p.price,formula:p.price+' ₽/кг × '+p.factor+' кг',matchMethod:'confirmed exact package weight'});
 sr.push(row);
}
assert.equal(rows.length,11);assert.equal(sr.length,rules.size);
const period={key:day,label:'Поставка 10.12',supplier:'Айш Гарден',start:date,end:date,docs:1,rows:rows.length,above:rows.filter(r=>r[9]==='ABOVE').length,below:rows.filter(r=>r[9]==='BELOW').length,equal:rows.filter(r=>r[9]==='EQUAL').length,unmatched:0,overpay:M.round2(overpay+1e-9),priceDocumentDate:price.sourceValidDate,indexGroup:'aish_garden',rowsData:rows};
full.currentKey=day;full.generatedAt=raw.generatedAt;full.periods=[period,...closed];
slices.slices=[...oldSlices,{invoice:d.number,supplyDate:date,supplier:'Айш Гарден',source:price.source,sourceValidDate:price.sourceValidDate,rows:sr}];
assert.equal(JSON.stringify(full.indexGroups),frozen,'Frozen weekly index changed');
assert.equal(new Set(full.periods.flatMap(p=>[...new Set(p.rowsData.map(r=>r[2]))])).size,full.periods.reduce((n,p)=>n+p.docs,0),'Duplicate price invoice');
write('full.json',full);write('current.json',{generatedAt:raw.generatedAt,week:period});write('invoice_price_slices.json',slices);
const view=P.buildHistory(read('purchase_history.json'),full,produce.d);
const today=view.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso===day));
assert.equal(today.length,11,'Produce displayed rows mismatch');
console.log('DEC10_RECONCILED',JSON.stringify(period));console.log('DEC10_PRODUCE_VIEW',JSON.stringify(today));console.log('DEC10_IMPORT_VERIFIED');
