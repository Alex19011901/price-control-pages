'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const R=require('./receipt-presentation');
const read=name=>JSON.parse(fs.readFileSync(path.join(__dirname,name),'utf8'));
const metro='ТЦ№ 19, ООО "МЕТРО КЭШ ЭНД КЕРРИ"';
const olderMetro='ООО "МЕТРО Кэш энд Керри"';
const paradis='ООО "Парадис Экзотика"';
const globalLong='ООО "Торговый дом "Глобал Фудс" ***';
const globalShort='ООО "ТД "ГЛОБАЛ ФУДС"';
const cases=[
  {sku:'39525',date:'28.12.2026',invoice:'9611056880199',name:'600Г КАЛЬМАР ОКЕАНРЫБФЛОТ ФИЛЕ КОМАНДОРСК С/М,ШТ (39525)',factor:.6,packGrams:600,price:1165},
  {sku:'216771',date:'28.12.2026',invoice:'9611056880199',name:'125Г СЫР БРИ 60% METRO CHEF БЗМЖ,шт (216771)',factor:.125,packGrams:125,price:1752},
  {sku:'208847',date:'18.12.2026',invoice:'9611019130199',name:'1КГ СЫР БРИ 50% METRO CHEF БЗМЖ,ШТ (208847)',factor:1,packGrams:1000,price:1499},
  {sku:'387199',date:'28.12.2026',invoice:'9611056880199',name:'1КГ СЛИВКИ У/ПАСТ 33% ПЕТМОЛ Д/ВЗБИВАНИЯ БЗМЖ,ШТ (387199)',factor:1,packGrams:1000,price:449},
  {sku:'325479',date:'24.12.2026',invoice:'9611042160199',name:'1КГ ГРЕЦКИЙ ОРЕХ METRO CHEF ОЧИЩЕННЫЙ,ШТ (325479)',factor:1,packGrams:1000,price:999}
];
for(const c of cases){c.supplier=metro;c.suppliers=[metro,olderMetro];}
// Approved archive fixtures, bound to exact full-name/supplier pairs. The two
// Global Foods representations deliberately do not share supplier allowlists.
cases.push(
  {sku:'87361',date:'23.10.2026',invoice:'9610822360119',name:'1,115КГ НАГГЕТСЫ КЛАССИЧЕСКИЕ ХАЛЯЛЬ ЗАМ,ШТ (87361)',supplier:olderMetro,suppliers:[olderMetro],factor:1.115,packGrams:1115,price:517.5},
  {sku:'20427',date:'09.10.2026',invoice:'ТД0910/0400',name:'Куриное крыло 2-х фаланговое 2 части разр Имперские 2,5кг/пакет ДарПтица Кура-Ру Россия (КОД 20427) (-18°С),шт (20427)',supplier:globalLong,suppliers:[globalLong],factor:2.5,packGrams:2500,price:349.2},
  {sku:'20427',date:'22.09.2026',invoice:'ТД2209/0194',name:'Куриное крыло 2-х фаланговое 2 части разр Имперские 2,5кг/пакет ДарПтица Кура-Ру Россия ,шт (20427)',supplier:globalShort,suppliers:[globalShort],factor:2.5,packGrams:2500,price:349.2},
  {sku:'00-00002723',date:'23.09.2026',invoice:'ПЭ-34998',name:'/Окорок сыровяленный Прошутто 100 гр (Пармская),шт (00-00002723)',supplier:paradis,suppliers:[paradis],factor:.1,packGrams:100,price:4144.3},
  {sku:'00-00000022',date:'14.11.2026',invoice:'ПЭ-40641',name:'Горошек сладкий 250г ,шт (00-00000022)',supplier:paradis,suppliers:[paradis],factor:.25,packGrams:250,price:2368.28}
);
const round2=value=>Math.round((value+Number.EPSILON)*100)/100;
const expected=c=>({unit:'кг',factor:c.factor,packGrams:c.packGrams});
for(const c of cases){
  for(const supplier of c.suppliers){
    assert.deepEqual(R.kgPackIdentity(c.name,'ШТ',supplier),expected(c),c.sku);
    assert.deepEqual(R.kgPackIdentity(' '+c.name.toLowerCase().replace(/ /g,'\u00a0  ')+' ',' шт ',supplier.toLowerCase().replace(/ /g,'  ')),expected(c),'Harmless case/space normalization: '+c.sku);
  }
  for(const supplier of ['МЕТРО','METRO',metro+' ФИЛИАЛ','Другой поставщик','',null])
    assert.equal(R.kgPackIdentity(c.name,'шт',supplier),null,'Unreviewed supplier: '+c.sku);
  for(const supplier of [metro,olderMetro,paradis,globalLong,globalShort].filter(s=>!c.suppliers.includes(s)))
    assert.equal(R.kgPackIdentity(c.name,'шт',supplier),null,'Cross-supplier conversion forbidden: '+c.sku+' '+supplier);
  for(const unit of ['кг','КГ','г','шт.','штука','уп','',null])
    assert.equal(R.kgPackIdentity(c.name,unit,c.supplier),null,'Unreviewed source unit: '+c.sku+' '+unit);
  for(const name of [
    c.name.replace('('+c.sku+')','(999999)'),
    c.name.replace(/\d+(?:[.,]\d+)?\s*(?:кг|гр|г)(?=$|[^а-яa-z])/i,'200Г'),
    c.name.replace(/\d+(?:[.,]\d+)?\s*(?:кг|гр|г)(?=$|[^а-яa-z])/i,'~$&'),
    '~'+c.name,
    '2Х'+c.name,
    c.name+' другой товар'
  ])assert.equal(R.kgPackIdentity(name,'шт',c.supplier),null,'Unreviewed name or weight: '+name);
}
assert.equal(R.kgPackIdentity(undefined,undefined,undefined),null);
// Every call returns an independent result, so consumers cannot change a rule.
const changed=R.kgPackIdentity(cases[0].name,'шт',metro);changed.factor=99;
assert.deepEqual(R.kgPackIdentity(cases[0].name,'шт',metro),expected(cases[0]));

// The same pure API is available before either browser widget is loaded.
const browser={window:{}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'receipt-presentation.js'),'utf8'),browser);
assert.equal(typeof browser.window.ReceiptPresentation.kgPackIdentity,'function');
assert.equal(JSON.stringify(browser.window.ReceiptPresentation.kgPackIdentity(cases[0].name,'шт',metro)),JSON.stringify(expected(cases[0])));

const mix=read('mix_data.json');
const all=mix.products.flatMap(p=>p.deliveries);
const sourceRows=cases.map(c=>{
  const row=all.find(r=>r.name===c.name&&r.supplier===c.supplier&&r.date===c.date&&r.invoice===c.invoice);
  assert.ok(row,'Confirmed receipt missing: '+c.sku);
  assert.equal(row.unit,'шт');
  assert.equal(row.indexUnit,'кг');
  assert.ok(Math.abs(row.qty*c.factor-row.indexQty)<1e-8,'Source pack weight disagrees with established normalized quantity: '+c.sku);
  assert.equal(round2(row.sum/(row.qty*c.factor)),c.price,'Accepted amount/quantity: '+c.sku);
  return row;
});
const exceptions=[
  ['butter_450',469,'28.12.2026','9611056880199'],
  ['butter_330',309,'22.10.2026','9610817560119'],
  ['mozzarella_125',116.88,'21.12.2026','УН-2461'],
  ['black_olives',89,'28.12.2026','9611056880199'],
  ['green_olives',89,'28.12.2026','9611056880199']
].map(([id,price,date,invoice])=>{
  const row=mix.products.find(p=>p.id===id).deliveries.find(r=>r.date===date&&r.invoice===invoice);
  assert.ok(row,'Confirmed pack exception receipt missing: '+id);
  assert.equal(R.kgPackIdentity(row.name,row.unit,row.supplier),null,'Approved pack display must remain separate: '+id);
  return {id,price,row};
});
console.log('RECEIPT_PRESENTATION_RULES_OK '+JSON.stringify({exactSkus:new Set(cases.map(c=>c.sku)).size,exactNameRules:cases.length,perRuleSuppliers:true,browserApi:true,negativeBoundaries:true,packExceptions:exceptions.length}));

if(!process.argv.includes('--unit-only')){
  const M=require('./mix-widget'),H=require('./purchase-history-widget');
  for(const [index,row] of sourceRows.entries()){
    const c=cases[index],snapshot=JSON.stringify(row),shown=M.visiblePrice(row);
    assert.equal(shown.unit,'кг','Mix unit: '+c.sku);
    const exactPrice=row.sum/(row.qty*c.factor);
    assert.ok(Math.abs(shown.fact-exactPrice)<1e-8,'Unrounded Mix price: '+c.sku);
    assert.equal(round2(shown.fact),c.price,'Displayed Mix price: '+c.sku);
    const identity=H.productIdentity(row.name,row.unit,row.supplier);
    assert.equal(identity.unit,'кг','History unit: '+c.sku);
    assert.equal(identity.factor,c.factor,'History factor: '+c.sku);
    // All history sources, including the selected period, must use the same
    // representation before precedence is resolved.
    const period={supplier:c.supplier,rowsData:[[row.name,row.date,row.invoice,row.qty,row.unit,null,row.fact,null,null,'UNMATCHED']]};
    const selected=H.collapseDeliveries(period.rowsData,c.supplier)[0];
    const invoice={date:row.date,invoice:row.invoice,supplier:c.supplier,version:1,items:[{name:row.name,unit:row.unit,qty:row.qty,sum:row.sum,fact:row.fact}]};
    const combined=H.combinedHistoryDeliveries({periods:[period]},{invoices:[invoice]},{invoices:[]},{products:[{deliveries:[row]}]});
    assert.equal(selected.unit,'кг');
    assert.ok(Math.abs(selected.price-row.fact/c.factor)<1e-8,'Selected-period source price: '+c.sku);
    assert.equal(round2(selected.price),c.price,'Displayed selected-period price: '+c.sku);
    assert.equal(combined.length,1,'Equivalent source representations must deduplicate: '+c.sku);
    assert.equal(combined[0].unit,'кг');
    assert.equal(combined[0].key,selected.key);
    assert.ok(Math.abs(combined[0].price-exactPrice)<1e-8,'Higher-priority history price: '+c.sku);
    assert.equal(JSON.stringify(row),snapshot,'Presentation mutated a receipt: '+c.sku);
  }
  const squid=sourceRows[0];
  for(const changed of [
    {supplier:'Другой поставщик'},
    {name:squid.name.replace('(39525)','(999999)')},
    {name:squid.name.replace('600Г','500Г')},
    {name:'~'+squid.name}
  ]){
    const row={...squid,...changed},shown=M.visiblePrice(row),identity=H.productIdentity(row.name,row.unit,row.supplier);
    assert.equal(shown.fact,row.fact);assert.equal(shown.unit,'шт');
    assert.equal(identity.factor,1);assert.equal(identity.unit,'шт');
  }
  for(const {id,price,row} of exceptions){
    const shown=M.visiblePrice(row);
    assert.equal(shown.unit,'шт','Pack exception unit: '+id);
    assert.equal(shown.fact,price,'Pack exception price: '+id);
    assert.equal(H.productIdentity(row.name,row.unit,row.supplier).factor,1);
  }
  assert.notEqual(H.productIdentity(cases[1].name,'шт',metro).key,H.productIdentity(cases[2].name,'шт',metro).key,'125 g and 1 kg brie must not become one history SKU');
  const historicalKg=mix.products.find(p=>p.id==='brie_camembert').deliveries.find(r=>r.date==='03.12.2026'&&r.invoice==='УН-2265');
  assert.ok(historicalKg,'Closed kg receipt missing');
  assert.equal(historicalKg.qty,4.96);assert.equal(historicalKg.indexQty,4.956);
  assert.equal(historicalKg.fact,1800);
  assert.equal(M.visiblePrice(historicalKg).fact,1800,'Do not recompute a closed kg price from rounded display quantity');
  assert.equal(M.visiblePrice(historicalKg).unit,'кг');
  assert.equal(H.productIdentity(historicalKg.name,historicalKg.unit,historicalKg.supplier).factor,1);
  console.log('RECEIPT_PRESENTATION_WIDGETS_OK '+JSON.stringify({verifiedSkus:new Set(cases.map(c=>c.sku)).size,verifiedFixtures:cases.length,unroundedPrices:true,selectedAndPriorHistory:true,sourcePrecedence:true,sourceFactsUnchanged:true,closedKgPrice:1800,packExceptions:exceptions.length}));
}
