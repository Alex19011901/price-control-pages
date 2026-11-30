'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const H=require('./purchase-history-widget'),M=require('./mix-widget'),P=require('./produce-core');
const read=n=>JSON.parse(fs.readFileSync(path.join(__dirname,n),'utf8'));
const full=read('full.json'),history=read('purchase_history.json'),produce=read('produce_receipts.json'),mix=read('mix_data.json');
const key=(n,u,s)=>H.productIdentity(n,u,s).key;
assert.equal(key('Капуста белокочанная,кг. (00000002478)','кг.','Айш Гарден'),key('Капуста б/к Стандарт,кг (00-00009341)','кг','Парадис Экзотика'));
assert.equal(key('Петрушка листовая,кг. (00000002597)','кг.','Айш Гарден'),key('Петрушка Стандарт,кг (00-00009403)','кг','Парадис Экзотика'));
assert.notEqual(key('Петрушка листовая,кг','кг','Айш Гарден'),key('Петрушка,кг. (00000002596)','кг.','Айш Гарден'));
assert.notEqual(key('Картофель мини,кг','кг','Айш Гарден'),key('Картофель,кг','кг','Айш Гарден'));
assert.notEqual(key('Капуста цветная,кг','кг','Айш Гарден'),key('Капуста цветная с/м,кг','кг','Айш Гарден'));
assert.notEqual(key('Кукуруза консервированная 400 гр.,шт','шт','Айш Гарден'),key('Кукуруза консервированная 420 г,шт','шт','Айш Гарден'));
assert.notEqual(key('Томаты розовые,кг','кг','Айш Гарден'),key('Томаты на ветке,кг','кг','Айш Гарден'));
assert.equal(H.productIdentity('Горошек зеленый 4 Сезона 0,400 кг с/м,шт (00000000253)','шт','АМД Компани').factor,.4);
assert.equal(H.productIdentity('Горошек зеленый Хортекс 400г с/м,шт (ЦБ-00003428)','шт','Интерфуд').factor,.4);
assert.equal(H.productIdentity('Горошек зеленый с/м,кг. (00000003057)','кг.','Айш Гарден').factor,1);
const all=H.combinedHistoryDeliveries(full,history,produce,mix);
const p=full.periods.find(p=>p.key==='2026-11-29');
if(p){
 const rows=H.baseDeliveries(p,'3468').map(b=>({name:b.name,previous:H.previousForProduct(all,b).map(d=>({date:d.date,price:Number(d.price.toFixed(2)),unit:d.unit,supplier:d.supplier,invoice:d.invoice}))}));
 for(const name of ['Баклажаны','Капуста белокочанная','Мята','Перец сладкий (красный)','Перец сладкий (желтый)','Петрушка листовая','Салат Лолло','Салат Романо','Укроп','Картофель,','Яйцо перепелиное','Горошек зеленый с/м']){
  const r=rows.find(r=>r.name.startsWith(name));assert.ok(r&&r.previous.length>=3,JSON.stringify(r||name));
 }
 const eggplant=rows.find(r=>r.name.startsWith('Баклажаны'));
 assert.equal(eggplant.previous[0].date,'23.11.2026');
 assert.equal(eggplant.previous[0].supplier,'Айш Гарден');
 const egg=rows.find(r=>r.name.startsWith('Яйцо перепелиное'));
 assert.equal(egg.previous[0].date,'23.11.2026');assert.equal(egg.previous[0].price,177.8);
 const pea=rows.find(r=>r.name.startsWith('Горошек зеленый с/м'));
 assert.equal(pea.previous[0].date,'19.11.2026');assert.equal(pea.previous[0].price,203.2);
 assert.ok(pea.previous.every(r=>r.unit==='кг'));
 console.log('PURCHASE_HISTORY_VERIFIED '+JSON.stringify({rows:rows.length,filled:rows.reduce((n,r)=>n+r.previous.length,0),empty:rows.filter(r=>!r.previous.length).map(r=>r.name),details:rows.map(r=>({name:r.name,count:r.previous.length,latest:r.previous[0]||null}))}));
}
const peas=mix.products.find(p=>p.id==='frozen_peas').deliveries;
assert.ok(peas.length>=23);
for(const r of peas){
 const v=M.visiblePrice(r);assert.equal(v.unit,'кг');assert.ok(Math.abs(v.fact-r.sum/r.indexQty)<1e-8,r.name);
 assert.equal(P.classify(r.name),null,'Frozen peas must remain outside fresh produce');
}
console.log('FROZEN_PEAS_KG_VERIFIED '+JSON.stringify({count:peas.length,latest:peas.slice(0,5).map(r=>({date:r.date,price:Number((M.visiblePrice(r).fact+1e-9).toFixed(2)),unit:'кг',name:r.name}))}));
