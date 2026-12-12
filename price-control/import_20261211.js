'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=__dirname,read=n=>JSON.parse(fs.readFileSync(path.join(root,n),'utf8')),write=(n,d)=>fs.writeFileSync(path.join(root,n),JSON.stringify(d,null,2)+'\n');
const P=require('./produce-core'),H=require('./purchase-history-widget');
const date='11.12.2026',day='2026-12-11',price=read('price_paradis_20261211_selected.json');
assert.equal(price.sourceValidDate,'08.12.2026');assert.equal(price.originalSha256,'8b3565b2eefc0677ef5250cdf143f6a68cfc7d9198a4199f6049c964686d0ef3');
const produce=read('produce_receipts.json'),mix=read('mix_receipts.json'),mixData=read('mix_data.json');
assert.equal(produce.invoiceErrors,0);assert.equal(mix.invoiceErrors,0);
for(const v of [produce,mix]){assert.ok(v.registryVerification.registryRead>=v.registryVerification.activeRegistry);assert.ok(v.lastSupplyIso>=day);}
const docs=produce.invoices.filter(d=>d.date===date);
assert.equal(docs.length,1);const d=docs[0];assert.equal(d.invoice,'ПЭ-43686');assert.equal(d.items.length,10);
const mixRows=mix.invoices.filter(x=>x.date===date).flatMap(x=>x.items);
assert.equal(mixRows.length,2);assert.ok(mixRows.every(x=>x.productId==='chicken_fillet'));
assert.equal(mixData.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso===day)).length,2);
assert.equal(price.rows.length,10);const rules=new Map(price.rows.map(r=>[r.sku,r]));
const full=read('full.json'),slices=read('invoice_price_slices.json');
assert.ok(full.currentKey==='2026-12-10'||full.currentKey===day,'Unexpected current period');
const closed=full.periods.filter(p=>p.key!==day),oldSlices=slices.slices.filter(s=>s.supplyDate!==date);
assert.ok(closed.every(p=>p.key<day));const frozen=JSON.stringify(full.indexGroups);
const norm=s=>String(s).toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ').trim();
const round=n=>Math.floor(n*100+0.5+1e-8)/100;
// Source amounts and quantities are finite decimals. Use integer arithmetic
// on hundredths of ruble and thousandths of unit for exact total variance.
const rows=[],sr=[];let positiveMilliKopecks=0;
for(const i of d.items){
 const m=i.name.match(/^(.*),\s*([^,]+?)\s*\(([^()]*)\)$/);assert.ok(m,i.name);
 const name=m[1].trim(),sku=m[3],p=rules.get(sku);
 assert.ok(p&&p.line===i.line&&norm(p.name)===norm(name)&&norm(i.unit)===norm(p.unit),i.name);
 assert.ok(P.classify(i.name)&&i.qty>0&&i.sum>=0);
 const q=Math.round(i.qty*1000),sum=Math.round(i.sum*100),list=Math.round(p.price*100);
 assert.ok(Math.abs(q/1000-i.qty)<1e-8&&Math.abs(sum/100-i.sum)<1e-8&&Math.abs(list/100-p.price)<1e-8);
 const variance=sum*1000-list*q;positiveMilliKopecks+=Math.max(0,variance);
 const fact=round(i.sum/i.qty),delta=round(fact-p.price),impact=round(variance/100000);
 const status=delta>0?'ABOVE':delta<0?'BELOW':'EQUAL';
 rows.push([i.name,date,d.invoice,i.qty,i.unit,p.price,fact,delta,impact,status]);
 sr.push({name,unit:i.unit,price:p.price,priceSourceName:p.name,sourceRow:p.sourceRow,sourceUnit:p.unit,matchMethod:'exact normalized name + unit'});
}
const period={key:day,label:'Поставка 11.12',supplier:'Парадис Экзотика',start:date,end:date,docs:1,rows:rows.length,above:rows.filter(r=>r[9]==='ABOVE').length,below:rows.filter(r=>r[9]==='BELOW').length,equal:rows.filter(r=>r[9]==='EQUAL').length,unmatched:0,overpay:round(positiveMilliKopecks/100000),priceDocumentDate:price.sourceValidDate,indexGroup:'paradis_return',rowsData:rows};
assert.equal(period.rows,10);assert.equal(period.overpay,308.52);
full.currentKey=day;full.generatedAt=produce.generatedAt;full.periods=[period,...closed];
slices.slices=[...oldSlices,{invoice:d.invoice,supplyDate:date,supplier:'Парадис Экзотика',source:price.source,sourceValidDate:price.sourceValidDate,rows:sr}];
assert.equal(JSON.stringify(full.indexGroups),frozen,'Frozen index changed');
assert.equal(new Set(full.periods.flatMap(p=>[...new Set(p.rowsData.map(r=>r[2]))])).size,full.periods.reduce((n,p)=>n+p.docs,0),'Duplicate price invoice');
const view=P.buildHistory(read('purchase_history.json'),full,produce);
assert.equal(view.products.flatMap(p=>p.deliveries.filter(r=>r.dateIso===day)).length,10,'Produce displayed rows mismatch');
const all=H.combinedHistoryDeliveries(full,read('purchase_history.json'),produce,mixData);
assert.equal(H.baseDeliveries(period,d.invoice).length,10);
assert.ok(H.baseDeliveries(period,d.invoice).every(b=>H.previousForProduct(all,b).every(r=>r.key===b.key&&r.unit===b.unit)));
write('full.json',full);write('current.json',{generatedAt:produce.generatedAt,week:period});write('invoice_price_slices.json',slices);
console.log('DEC11_RECONCILED',JSON.stringify(period));console.log('DEC11_IMPORT_VERIFIED');
