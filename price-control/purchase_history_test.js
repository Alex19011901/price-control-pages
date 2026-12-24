'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const H=require('./purchase-history-widget'),M=require('./mix-widget'),P=require('./produce-core');
const read=n=>JSON.parse(fs.readFileSync(path.join(__dirname,n),'utf8'));
const full=read('full.json'),history=read('purchase_history.json'),produce=read('produce_receipts.json'),mix=read('mix_data.json');
// Publishing must reject cross-registry aliases even if an importer was bypassed.
const F=require('./actual_invoice_rows'),rawMix=read('mix_receipts.json');
const receiptSets=[rawMix.invoices,rawMix.otherReceipts||[],produce.invoices];
for(const docs of receiptSets)F.assertUniqueAish(docs);
const lines=new Set();
for(const docs of receiptSets)for(const d of docs){
 const k=F.aishKey(d);if(k===null||P.iso(d.date)<'2026-12-12')continue;
 for(const r of d.items){
  const line=k+'\0'+r.line;
  assert.ok(!lines.has(line),'PUBLISH_DUPLICATE_AISH_LINE:'+d.date+' '+d.invoice+' '+r.line);lines.add(line);
 }
}
const verified=receiptSets.flat().filter(d=>d.date==='13.12.2026'&&F.aishNumber(d)==='3619');
assert.ok(verified.every(d=>d.invoice==='УТАГ0003619'));
assert.equal(verified.reduce((n,d)=>n+d.items.length,0),16);
assert.equal(Math.round(verified.reduce((n,d)=>n+d.items.reduce((s,r)=>s+r.sum,0),0)*100),1501437);
const basil=verified.flatMap(d=>d.items).find(r=>r.line===2);
assert.equal(basil.qty,0.295);assert.equal(basil.sum,736.76);
console.log('PUBLISH_AISH_ALIAS_AND_EXACT_FACTS_VERIFIED');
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

// December: check every visible receipt line, not just a single November invoice.
const id=(n,u,s)=>H.productIdentity(n,u,s).key;
for(const [a,b,u] of [
 ['Голубика свежая, кг,кг. (00000002448)','Голубика Стандарт,кг (00-00009318)','кг'],
 ['Яблоки голден, сорт 1,кг. (00000002733)','Яблоки Гольден (Бушель) стандарт,кг (00-00009895)','кг'],
 ['Маслины целые, без косточки, ж/б, 300 мл/280 гр.,шт (00000000144)','300Г ОЛИВКИ ЧЕРНЫЕ ARO БЕЗ КОСТОЧКИ,ШТ (367495)','шт'],
 ['Оливки целые, без косточки, ж/б, 300 мл. / 280 гр.,шт (00000000178)','300Г ОЛИВКИ ЗЕЛЕНЫЕ ARO БЕЗ КОСТОЧКИ,ШТ (367496)','шт'],
 ['Картофель сладкий (Батат),кг. (00000002496)','Картофель Батат Стандарт,кг (00-00009352)','кг'],
 ['Редис Дайкон,кг. (00000002604)','Дайкон Стандарт,кг (00-00009333)','кг'],
 ['Клубника свежая,кг. (00000002502)','Клубника Стандарт,кг (00-00009359)','кг'],
 ['Ананас, сорт <Голд>,кг. (00000002418)','Ананас Голд Стандарт,кг (00-00009305)','кг'],
 ['Морковь,кг. (00000002551)','Морковь мытая Стандарт,кг (00-00013434)','кг'],
 ['Шампиньоны,кг. (00000002726)','Грибы Шампиньоны средние Стандарт,кг (00-00009328)','кг']
])assert.equal(id(a,u,'Айш Гарден'),id(b,u,'Парадис Экзотика'),a);
for(const [a,b,u] of [
 ['Голубика свежая, кг,кг. (00000002448)','Голубика с/м,кг','кг'],
 ['Клубника свежая,кг','Клубника с/м,кг','кг'],
 ['Яблоки голден, сорт 1,кг','Яблоки Гренни Смит,кг','кг'],
 ['Маслины целые, без косточки, ж/б, 300 мл/280 гр.,шт','300Г ОЛИВКИ ЗЕЛЕНЫЕ ARO БЕЗ КОСТОЧКИ,ШТ','шт'],
 ['Маслины целые, без косточки, ж/б, 300 мл/280 гр.,шт','300Г ОЛИВКИ ЧЕРНЫЕ ARO С КОСТОЧКОЙ,ШТ','шт'],
 ['Маслины целые, без косточки, ж/б, 300 мл/280 гр.,шт','Маслины б/к 820г,шт','шт'],
 ['Мандарины,кг','Мандарины мини,кг','кг'],
 ['Огурцы миринда,кг','Огурцы Кураж,кг','кг'],
 ['Морковь,кг','Морковь очищенная в/у 1 кг,кг','кг']
])assert.notEqual(id(a,u,'Айш Гарден'),id(b,u,'Парадис Экзотика'),b);
const decRows=[];
for(const day of ['2026-12-04','2026-12-05','2026-12-06']){
 const p=full.periods.find(p=>p.key===day);if(!p)continue;
 const rows=[...new Set(p.rowsData.map(r=>r[2]))].flatMap(inv=>H.baseDeliveries(p,inv)).map(b=>{
  const previous=H.previousForProduct(all,b);
  const newlyRecovered=/Тесто слоеное|Сельдь филе|Сыр Моцарелла <Трополини>|Батон <Нарезной>|Сыр <Гауда>/i.test(b.name);
  if(!newlyRecovered)assert.ok(previous.length>0,'Missing known December history: '+b.name);
  assert.ok(previous.every(x=>x.key===b.key&&x.unit===b.unit&&Number.isFinite(x.price)),b.name);
  return {name:b.name,count:previous.length,prior:previous.map(x=>({date:x.date,invoice:x.invoice,supplier:x.supplier,price:Number(x.price.toFixed(2)),name:x.name}))};
 });
 if(day==='2026-12-04'){
   assert.equal(rows.length,17);
   for(const re of [/Голубика/i,/Маслины целые/i,/Яблоки голден/i])assert.ok(rows.find(r=>re.test(r.name))?.count>=3,'Missing requested history '+re);
   assert.ok(rows.every(r=>r.count===5||/Сыр Моцарелла <Трополини> \(Экстра\), 2кг/i.test(r.name)),'Incomplete 04.12 verified history '+JSON.stringify(rows.filter(r=>r.count<5)));
 }
 if(day==='2026-12-05')assert.equal(rows.length,12);
 if(day==='2026-12-06')assert.equal(rows.length,12);
 decRows.push({day,rows:rows.length,filled:rows.reduce((n,r)=>n+r.count,0),missing:rows.filter(r=>r.count<5).map(r=>({name:r.name,count:r.count})),examples:rows.filter(r=>/голубика|маслины целые|яблоки голден/i.test(r.name))});
}
console.log('DECEMBER_ALL_HISTORY_VERIFIED '+JSON.stringify(decRows));
// Verify the active Mix formula and its published frozen history before deployment.
process.env.PC_MIX_VERIFY_PUBLISHED='1';
require('./mix_index_price_test.js');
delete process.env.PC_MIX_VERIFY_PUBLISHED;

// December 17: exact history identity for Frisee and completeness of the selected invoice.
{
 const date='2026-12-17',inv='УТАГ0003669';
 const day=full.periods.find(p=>p.key===date);
 if(day){
  const fr='Салат Фризе кг.,кг. (00000002650)';
  assert.equal(id(fr,'кг.','Айш Гарден'),id('Фризе желтый Стандарт,кг (00-00009453)','кг','Парадис Экзотика'));
  assert.equal(id(fr,'кг.','Айш Гарден'),id('Салат Фризе желтое,кг (00-00000220)','кг','Интерфуд'));
  assert.notEqual(id(fr,'кг','Айш Гарден'),id('Салат Фризе зеленый,кг','кг','Парадис Экзотика'));
  assert.notEqual(id(fr,'кг','Айш Гарден'),id('Салат Фризе,шт','шт','Парадис Экзотика'));
  const base=H.baseDeliveries(day,inv),frisee=base.find(b=>b.name.includes('Фризе'));
  assert.equal(base.length,23);assert.ok(frisee);
  assert.deepEqual(H.previousForProduct(all,frisee).map(d=>d.date),['04.10.2026','09.07.2026','05.07.2026','17.05.2026']);
  assert.ok(base.every(b=>H.previousForProduct(all,b).length===(b===frisee?4:5)));
  assert.equal(day.overpay,24.51);assert.ok(day.rowsData.filter(r=>r[9]==='EQUAL').every(r=>r[8]===0));
 }
}

// December 24: fresh berries retain known earlier purchases across suppliers.
// This joins factual history only; missing Aish quotations remain unmatched.
{
 const day=full.periods.find(p=>p.key==='2026-12-24');
 assert.ok(day,'Missing verified 24 December receipt');
 const base=H.baseDeliveries(day,'УТАГ0003760');
 for(const [sku,price] of [['УТ000000037',7983.04],['00000002536',5174.16]]){
  const row=base.find(r=>r.name.endsWith('('+sku+')'));
  assert.ok(row,'Missing fresh berry '+sku);
  const previous=H.previousForProduct(all,row);
  assert.ok(previous.length>0,'Missing known berry history '+sku);
  assert.equal(previous[0].date,'11.12.2026');
  assert.equal(previous[0].supplier,'Парадис Экзотика');
  assert.equal(previous[0].invoice,'ПЭ-43686');
  assert.equal(previous[0].unit,'кг');
  assert.equal(Number(previous[0].price.toFixed(2)),price);
  const quoted=day.rowsData.find(r=>r[0].endsWith('('+sku+')'));
  assert.equal(quoted[5],null);assert.equal(quoted[7],null);
  assert.equal(quoted[8],null);assert.equal(quoted[9],'UNMATCHED');
 }
 const raspberry=id('Малина свежая, кг,кг. (00000002536)','кг.','Айш Гарден');
 const blackberry=id('Ежевика свежая, кг,кг. (УТ000000037)','кг.','Айш Гарден');
 assert.notEqual(raspberry,blackberry);
 for(const name of ['Малина (Класс 1) с/м','Пюре Малина Агробар 1 кг','Малина свежемороженая 300 гр.'])
  assert.notEqual(raspberry,id(name,'кг','Айш Гарден'),name);
 assert.notEqual(blackberry,id('Ежевика замороженная','кг','Парадис Экзотика'));
 assert.notEqual(raspberry,id('Малина,шт (00-00000062)','шт','Парадис Экзотика'));
 console.log('FRESH_BERRY_HISTORY_20261224_VERIFIED');
}

// Metro receipt: four 150 g packs cost 2475.96, not 618.99 per kg.
// Only the confirmed pack has a kg display; source facts and other packs stay intact.
{
 const product=mix.products.find(p=>p.id==='pistachio_peeled');
 const row=product.deliveries.find(r=>r.date==='24.12.2026'&&r.invoice==='9611042160199'&&r.name.endsWith('(249710)'));
 assert.ok(row,'Missing verified Metro pistachio receipt');
 assert.equal(row.qty,4);assert.equal(row.sum,2475.96);
 assert.equal(row.fact,618.99);assert.equal(row.unit,'шт');
 assert.equal(row.indexQty,.6);assert.equal(product.indexedDeliveries,0);
 const shown=M.visiblePrice(row);
 assert.equal(shown.unit,'кг');assert.ok(Math.abs(shown.fact-4126.6)<1e-8);
 const previous=product.deliveries.find(r=>r.date==='11.12.2026');
 assert.equal(M.visiblePrice(previous).unit,'кг');assert.equal(M.visiblePrice(previous).fact,4866.45);
 for(const changed of [
  {name:row.name.replace('150Г','200Г')},
  {name:row.name.replace('(249710)','(999999)')},
  {productId:'walnut'},
  {supplier:'Другой поставщик'}
 ]){
  const unknown=M.visiblePrice({...row,...changed});
  assert.equal(unknown.unit,'шт');assert.equal(unknown.fact,618.99);
 }
 console.log('PISTACHIO_150G_PRICE_DISPLAY_20261224_VERIFIED');
}
