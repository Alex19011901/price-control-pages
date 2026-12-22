'use strict';
// Build the public Mix widgets without modifying the original price dashboard.
const fs=require('node:fs'),path=require('node:path');
const {PRODUCTS,GROUPS,iso,unit,round2,norm}=require('./mix_catalog');
const {buildOtherProducts}=require('./other_products');
const assert=require('node:assert/strict');
const INDEX_METHOD='mix_daily_equal_prices_v2';
const INPUT=process.argv[2]||path.join(__dirname,'mix_receipts.json');
const OUT=process.argv[3]||path.join(__dirname,'mix_data.json');
const data=JSON.parse(fs.readFileSync(INPUT,'utf8'));
if(data.schemaVersion!==1||!Array.isArray(data.invoices)||data.invoiceErrors!==0)throw new Error('MIX_INVALID_RECEIPTS');
const knownIds=new Set(PRODUCTS.map(p=>p.id));
const indexProductCount=PRODUCTS.filter(p=>!p.displayOnly).length;
const displayOnlyIds=new Set(PRODUCTS.filter(p=>p.displayOnly).map(p=>p.id));
function normalizeIndexQty(r,id){
  const qty=Number(r.qty),u=unit(r.unit),name=String(r.name||'').toLowerCase().replace(/ё/g,'е');
  if(!Number.isFinite(qty)||qty<=0)return null;
  if(u==='кг'||u==='kg')return{u:'кг',qty};
  if(u==='г'||u==='гр')return{u:'кг',qty:qty/1000};
  if(u==='л'||u==='литр'||u==='литры')return{u:'л',qty};
  if(u==='мл')return{u:'л',qty:qty/1000};
  // DocsInBox can call a tray 'яч.' while specifying its exact egg count.
  // Only multiply when the receipt explicitly says how many eggs are in it.
  if(id==='quail_egg'&&u==='яч'){
    const tray=name.match(/\(\s*(\d{1,3})\s*шт\.?\s*\)/);
    const pieces=tray?Number(tray[1]):null;
    return pieces>=2&&pieces<=360?{u:'шт',qty:qty*pieces}:null;
  }
  // For package goods, convert only exact printed content. Never guess volume/weight.
  if(['шт','штука','штуки','упак','упаковка','уп','пак','бут','бутылка','банка'].includes(u)){
    const eggs=id==='chicken_egg'||id==='quail_egg';
    if(eggs){
      // Metro may sell a whole 180-piece carton with invoice count=1 "шт".
      // Interfood sometimes writes "360шт" but counts individual eggs.
      const prefix=name.match(/^\s*(\d{2,4})\s*шт(?=\s|[,;/()]|$)/);
      const pack=name.match(/(\d{1,4})\s*шт(?:ук)?\s*\/\s*уп(?:ак|аковк(?:а|у|и)?)?/);
      const pieces=prefix?Number(prefix[1]):pack?Number(pack[1]):null;
      const isPiece=['шт','штука','штуки'].includes(u);
      if(isPiece){
        if(pieces>=2&&pieces<=360&&qty<pieces)return{u:'шт',qty:qty*pieces};
        return{u:'шт',qty};
      }
      if(pieces>=2&&pieces<=360)return{u:'шт',qty:qty*pieces};
      return null;
    }
    // No conversion for composite packs (6x1л, 12*500г, etc.)
    if(/\d+\s*[xх*]\s*\d+\s*(?:мл|л|гр|г|кг)/.test(name))return null;
    const found=[...name.matchAll(/(\d+(?:[.,]\d+)?)\s*(мл|литр|л|кг|гр|г)(?=[^а-яa-z]|$)/g)];
    const stable=found.filter(m=>{
      // Ignore 33% or fat percentages (the token pattern excludes %, but keep defensive check).
      const v=Number(m[1].replace(',','.'));
      return Number.isFinite(v)&&v>0;
    });
    if(stable.length===1){
      const m=stable[0],v=Number(m[1].replace(',','.'));
      if(m[2]==='л'||m[2]==='литр')return{u:'л',qty:qty*v};
      if(m[2]==='мл')return{u:'л',qty:qty*v/1000};
      if(m[2]==='кг')return{u:'кг',qty:qty*v};
      if(m[2]==='г'||m[2]==='гр')return{u:'кг',qty:qty*v/1000};
    }
    return{u,qty};
  }
  return null;
}
function byDateAsc(a,b){
 return a.dateIso.localeCompare(b.dateIso)||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru');
}
const grouped=new Map();
// Global Foods publishes identical invoice numbers/dates via two aliases:
// "ТД ГЛОБАЛ ФУДС" and "Торговый дом Глобал Фудс".
function supplierIdentity(s){
 const n=norm(s);
 return n.includes('глобал фудс')?'global-foods-alias':n;
}
function sourceVersion(d){const v=Number(d.version);return Number.isFinite(v)?v:-1;}
function detailScore(d){return (d.items||[]).reduce((n,x)=>n+String(x.name||'').length,0);}
const uniqueInvoices=new Map();
for(const d of data.invoices){
 const key=[iso(d.date),String(d.invoice||''),supplierIdentity(d.supplier)].join('\u0000');
 const prev=uniqueInvoices.get(key);
 if(!prev||sourceVersion(d)>sourceVersion(prev)||
   (sourceVersion(d)===sourceVersion(prev)&&detailScore(d)>detailScore(prev)))
      uniqueInvoices.set(key,d);
}
// DocsInBox can expose the same Aish Garden invoice as "3367" and
// "УТАГ0003367". Collapse these aliases ONLY if date, supplier and every
// line (SKU, quantity and sum) are identical. Different contents are separate.
function aishInvoiceNumber(d){
 if(!norm(d.supplier).includes('айш гарден'))return null;
 const m=String(d.invoice||'').toUpperCase().replace(/\s/g,'').match(/^(?:УТАГ)?0*(\d+)$/);
 return m?m[1]:null;
}
function invoiceItemsSignature(d){
 // Row numbers can differ between DocsInBox representations of the same
 // supplier invoice. Compare the complete selected SKU/quantity/total instead.
 return JSON.stringify((d.items||[]).map(x=>[
   x.productId,norm(x.name),unit(x.unit),Number(x.qty),round2(Number(x.sum))
 ]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
}
const distinctInvoices=[];
const identicalAishInvoices=new Map();
for(const doc of uniqueInvoices.values()){
 const n=aishInvoiceNumber(doc);
 if(n===null){distinctInvoices.push(doc);continue;}
 const key=[iso(doc.date),supplierIdentity(doc.supplier),n,invoiceItemsSignature(doc)].join('\u0000');
 if(!identicalAishInvoices.has(key)){
   identicalAishInvoices.set(key,distinctInvoices.length);
   distinctInvoices.push(doc);
 }else{
   const idx=identicalAishInvoices.get(key);
   if(String(doc.invoice).length>String(distinctInvoices[idx].invoice).length)
     distinctInvoices[idx]=doc;
 }
}
const duplicateDocumentsRemoved=data.invoices.length-distinctInvoices.length;
for(const invoice of distinctInvoices){
 const date=String(invoice.date||''),dateIso=iso(date),supplier=String(invoice.supplier||'').trim(),number=String(invoice.invoice||'').trim();
 if(!dateIso||!supplier||!number)throw new Error('MIX_BAD_INVOICE');
 for(const item of invoice.items||[]){
   if(!knownIds.has(item.productId))throw new Error('MIX_UNKNOWN_PRODUCT_ID:'+item.productId);
   const q=Number(item.qty),sum=Number(item.sum),rawUnit=unit(item.unit);
   if(!(q>0)||!(sum>=0)||!Number.isFinite(sum)||!rawUnit)throw new Error('MIX_BAD_RECEIPT_ROW');
   // Keep separate receipt lines for different products/units even inside same invoice.
   const key=[item.productId,date,supplier,number,rawUnit,norm(item.name)].join('\u0000');
   if(!grouped.has(key))grouped.set(key,{productId:item.productId,date,dateIso,supplier,invoice:number,qty:0,sum:0,unit:rawUnit,names:new Set(),priceRows:[]});
   const g=grouped.get(key);g.qty+=q;g.sum+=sum;g.names.add(String(item.name||''));
   // Keep the accepted source lines separate for the price index. The
   // combined receipt totals remain for the display only.
   g.priceRows.push({qty:q,sum});
 }
}
// Special invoice convention: one 3 kg wholesale pack contains 24 individual
// mozzarella portions of 125 g. Show the price per 125 g piece, while leaving
// the original package-level SKU index and the original invoice totals intact.
function mozzarella125Pieces(name){
 const s=String(name||'').toLowerCase().replace(/ё/g,'е').replace(/\u00a0/g,' ');
 if(!/125\s*(?:гр|г|g)(?=$|[^а-яa-z])/.test(s))return null;
 const packs=[...s.matchAll(/(?:^|[\s,(])уп\.?\s*(\d+(?:[.,]\d+)?)\s*(кг|гр|г)(?=$|[^а-яa-z])/g)];
 if(packs.length!==1)return null;
 const x=packs[0],massG=Number(x[1].replace(',','.'))*(x[2]==='кг'?1000:1);
 const count=massG/125;
 return Number.isInteger(count)&&count>=2&&count<=240?count:null;
}
// User-confirmed DocsInBox exception for 19 Nov Aish Garden:
// "Горошек зеленый с/м" 0.8 kg = two retail 400 g packs.
 // Convert only the DISPLAY; keep the source kg/qty/sum and the index as-is.
function confirmedFrozenPeaPacks(x,name){
  const document=String(x.invoice||'').toUpperCase().replace(/\s+/g,'');
  const correctDocument=/^(?:УТАГ0*)?3351$/.test(document);
  if(x.productId!=='frozen_peas'||x.dateIso!=='2026-11-19'||
    !norm(x.supplier).includes('айш гарден')||!correctDocument||
    !name.includes('(00000003057)')||x.unit!=='кг'||
    round2(x.qty)!==0.8||round2(x.sum)!==162.56)return null;
  return {pieces:2,gramsPerPack:400};
}
// Four user-selected categories: display actual RUB/kg without changing invoice facts or index.
const DISPLAY_KG_IDS=new Set(['ciabatta_frozen','cranberry_frozen','cherry_frozen_pitted','french_fries','blackcurrant_frozen']);
function displayKgQuantity(x,name,n){
 if(!DISPLAY_KG_IDS.has(x.productId))return null;
 if(n?.u==='кг'&&Number.isFinite(n.qty)&&n.qty>0)return n.qty;
 const s=norm(name);
 // An explicitly described carton of N pieces of declared weight is one invoice unit.
 if(['шт','штука','штуки','упак','упаковка','кор','короб','коробка'].includes(x.unit)&&/короб/.test(s)){
   const m=s.match(/^\s*(\d+)\s*[xх×*]\s*(\d+(?:[.,]\d+)?)\s*(кг|гр|г)(?=$|[^а-яa-z])/);
   if(m){const q=Number(m[1])*Number(m[2].replace(',','.'))*(m[3]==='кг'?1:0.001)*x.qty;
     if(Number.isFinite(q)&&q>0)return q;}
 }
 if(['кор','короб','коробка','коробки','ящик'].includes(x.unit)){
   const m=[...s.matchAll(/(\d+(?:[.,]\d+)?)\s*кг\s*\/\s*(?:кор(?:обк[ауеи])?|ящик)(?=$|[^а-яa-z])/g)];
   if(m.length===1){const q=Number(m[0][1].replace(',','.'))*x.qty;if(Number.isFinite(q)&&q>0)return q;}
 }
 return null;
}
const priceObservations=new Map();
const entries=[...grouped.values()].map(x=>{
 const name=[...x.names].sort((a,b)=>a.localeCompare(b,'ru'))[0];
 const n=normalizeIndexQty({name,qty:x.qty,unit:x.unit},x.productId);
 // Flour and lump sugar: a package has an exact declared weight, so display
 // the actual price per kg. Butter is deliberately left per pack, as approved.
 const flourOrSugar=(x.productId==='wheat_flour'||x.productId==='cube_sugar'||x.productId==='aro_crystal_sugar'||x.productId==='honey'||x.productId==='pork_neck'||x.productId==='chicken_thigh')&&n?.u==='кг';
 const normalizedDisplay=(x.productId==='chicken_egg'||x.productId==='quail_egg'||x.productId==='tiger_shrimp'||flourOrSugar)&&n&&n.qty>0;
 const mozzaPieces=x.productId==='mozzarella_125'&&['шт','штука','штуки'].includes(x.unit)?mozzarella125Pieces(name):null;
 const mozzaTotalPieces=mozzaPieces&&x.qty>0?x.qty*mozzaPieces:null;
 const peaPacks=confirmedFrozenPeaPacks(x,name);
 const displayKg=displayKgQuantity(x,name,n);
 const entry={
   productId:x.productId,date:x.date,dateIso:x.dateIso,supplier:x.supplier,
   // Preserve accepted quantity precision for newly imported receipts. Closed
   // historical display records and the independent price index stay unchanged.
   invoice:x.invoice,qty:x.dateIso>='2026-12-21'?Number(x.qty.toFixed(9)):round2(x.qty),sum:round2(x.sum),unit:x.unit,
   fact:round2(x.sum/x.qty),name,
   // Actual price per egg; shrimp as before; flour/sugar per confirmed kg.
   displayFact:displayKg!==null?round2(x.sum/displayKg):peaPacks?round2(x.sum/peaPacks.pieces):mozzaTotalPieces?round2(x.sum/mozzaTotalPieces):normalizedDisplay?round2(x.sum/n.qty):null,
   displayUnit:displayKg!==null?'кг':peaPacks?'шт':mozzaTotalPieces?'шт':normalizedDisplay?n.u:null,
   displayPack:peaPacks?'2 пачки по 400 г':null,
   indexUnit:n?.u||null,indexQty:n?Number(n.qty.toFixed(6)):null
 };
 // Retain every factual unit-price observation, before the display
 // grouping. Quantity only recovers a unit price from that line's total.
 // Use the existing exact pack/physical-unit conversions; fail closed if
 // grouping a pack creates an inconsistent interpretation of its unit.
 const observations=[];
 if(n&&n.qty>0&&entry.indexQty>0){
   const conversion=n.qty/x.qty;
   for(const r of x.priceRows){
     const normalized=normalizeIndexQty({name,qty:r.qty,unit:x.unit},x.productId);
     assert.ok(normalized&&normalized.u===n.u&&Math.abs(normalized.qty/r.qty-conversion)<=1e-8*Math.max(1,Math.abs(conversion)),'MIX_INDEX_AMBIGUOUS_PACK_QUANTITY:'+x.invoice);
     if(r.sum===0)continue;
     const price=r.sum/normalized.qty;
     assert.ok(Number.isFinite(price)&&price>0,'MIX_INDEX_INVALID_SOURCE_UNIT_PRICE');
     observations.push(price);
   }
 }
 priceObservations.set(entry,observations);
 return entry;
}).sort(byDateAsc);
const byProduct=new Map(PRODUCTS.map(p=>[p.id,[]]));
for(const e of entries)byProduct.get(e.productId).push(e);
const products=PRODUCTS.map(p=>{
 const deliveries=byProduct.get(p.id);
 // Keep only comparable units in the aggregate index. Never mix pieces, kg and liters.
 const counts=new Map();
 for(const r of deliveries)if(r.indexUnit&&r.indexQty>0)counts.set(r.indexUnit,(counts.get(r.indexUnit)||0)+1);
 const dominant=p.displayOnly?null:[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0]?.[0]||null;
 return {id:p.id,label:p.label,group:p.group,indexUnit:dominant,
   deliveries:[...deliveries].reverse(),count:deliveries.length,
   indexedDeliveries:p.displayOnly?0:deliveries.filter(r=>r.indexUnit===dominant).length};
});
const indexedProducts=products.filter(p=>p.indexUnit&&p.indexedDeliveries>0);
// Only compare identical catalog rows from the same supplier in the same
// normalized physical unit. Broader product family/group is for display only;
// different brands, pack sizes, grades and suppliers must never be priced as
// if they were identical purchases.
const daily=new Map();
for(const p of indexedProducts){
  for(const r of byProduct.get(p.id)){
    if(r.indexUnit!==p.indexUnit||!(r.indexQty>0)||!(r.sum>0))continue;
    const sku=[p.id,norm(r.supplier),norm(r.name),r.indexUnit].join('\u0000');
    if(!daily.has(r.dateIso))daily.set(r.dateIso,new Map());
    const day=daily.get(r.dateIso);
    const prices=priceObservations.get(r);
    assert.ok(prices&&prices.length>0,'MIX_INDEX_MISSING_PRICE_OBSERVATIONS');
    if(!day.has(sku))day.set(sku,{productId:p.id,sku,priceSum:0,observationCount:0});
    const v=day.get(sku);
    for(const price of prices){v.priceSum+=price;v.observationCount++;}
    // No sum/quantity pooling: each accepted price has weight 1.
  }
}
const lastSkuPrices=new Map();
const activeProductIds=new Set();
const points=[];
let value=100;
for(const [dateIso,day] of [...daily].sort((a,b)=>a[0].localeCompare(b[0]))){
  const productsBefore=activeProductIds.size;
  const comparableByProduct=new Map();
  let comparableSkus=0,newSkus=0;
  for(const [sku,item] of day){
    const price=item.priceSum/item.observationCount;
    if(!(price>0)||!Number.isFinite(price))throw new Error('MIX_INDEX_INVALID_SKU_PRICE');
    const previous=lastSkuPrices.get(sku);
    if(previous!==undefined){
      const ratio=price/previous;
      if(!(ratio>0)||!Number.isFinite(ratio))throw new Error('MIX_INDEX_INVALID_SKU_RATIO');
      if(!comparableByProduct.has(item.productId))comparableByProduct.set(item.productId,[]);
      comparableByProduct.get(item.productId).push(ratio);
      comparableSkus++;
    }else newSkus++;
  }
  // Geometric mean across independently comparable SKUs of one product.
  // Arithmetic equal-weight mean across the already observed approved product families.
  // Unchanged products contribute 1; a new SKU begins at its first verified
  // purchase with ratio 1, never generating a synthetic price jump.
  if(productsBefore>0){
    let deviation=0;
    for(const ratios of comparableByProduct.values()){
      const rel=Math.exp(ratios.reduce((sum,ratio)=>sum+Math.log(ratio),0)/ratios.length);
      deviation+=rel-1;
    }
    const factor=1+deviation/productsBefore;
    if(!(factor>0)||!Number.isFinite(factor))throw new Error('MIX_INDEX_INVALID_DAY_FACTOR');
    value*=factor;
  }
  for(const [sku,item] of day){
    lastSkuPrices.set(sku,item.priceSum/item.observationCount);
    activeProductIds.add(item.productId);
  }
  if(!(value>0)||!Number.isFinite(value))throw new Error('MIX_INDEX_NONFINITE');
  points.push({date:dateIso.slice(8,10)+'.'+dateIso.slice(5,7)+'.'+dateIso.slice(0,4),
    dateIso,value:round2(value),coverage:activeProductIds.size,
    compared:comparableSkus,comparedProducts:comparableByProduct.size,
    newProducts:activeProductIds.size-productsBefore,newSkus,totalProducts:indexProductCount});
}
const suppliers=[...new Set(entries.map(x=>x.supplier))].sort((a,b)=>a.localeCompare(b,'ru'));
const output={
 schemaVersion:1,generatedAt:data.generatedAt,source:'DocsInBox',start:data.from,
 methodology:'Индекс Микс: база 100, ежедневный цепной расчёт, равный вес товарных групп. Цена одинаковой номенклатуры за день — простое арифметическое среднее фактических цен за единицу по строкам закупок, без веса по количеству и сумме закупки. Сравнение с последней доступной ценой той же номенклатуры у того же поставщика в сопоставимой единице. Разные сорта, бренды, упаковки и поставщики не сравниваются друг с другом. Внутри товарной группы — геометрическое среднее изменений сопоставимых номенклатур. При отсутствии повторной закупки вклад товарной группы равен нулю, новые позиции включаются без скачка. История показывает все найденные товары и поставщиков.',
 groups:GROUPS,products,suppliers,
 stats:{selectedProducts:PRODUCTS.length,productsWithData:products.filter(p=>p.count>0).length,
   indexedProducts:indexedProducts.length,suppliers:suppliers.length,
   matchedDeliveries:entries.length,matchedInvoices:distinctInvoices.length,
   rawMatchedInvoices:data.matchedInvoices,duplicateDocumentsRemoved,
   lastSupplyIso:data.lastSupplyIso,scanStart:data.scanStart},
 index:{method:INDEX_METHOD,observationAggregation:'arithmetic_mean_unit_prices',familyAggregation:'geometric_mean_sku_ratios_equal_active_family_weight',baseDate:points[0]?.date||null,base:100,current:points.at(-1)?.value??null,
   coverage:points.at(-1)?.coverage||0,productsWithNoIndex:products.filter(x=>!x.indexUnit&&!displayOnlyIds.has(x.id)).map(x=>x.id),
   points}
};

// The historical acceptance audit can correct the displayed receipt history.
// Closed index inputs remain the previously approved immutable snapshot;
// the approved price-only index algorithm is run on that snapshot plus new dates.
const archivePath=path.join(__dirname,'mix_index_frozen_receipts.json');
if(fs.existsSync(archivePath)&&process.env.PC_MIX_INDEX_CHILD!=='1'){
 const assert=require('node:assert/strict'),os=require('node:os'),cp=require('node:child_process');
 const frozen=JSON.parse(fs.readFileSync(archivePath,'utf8'));
 assert.equal(frozen.schemaVersion,1);
 assert.equal(frozen.index?.method,INDEX_METHOD,'MIX_INDEX_METHOD_MIGRATION_REQUIRED');
 assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(frozen.through)&&Array.isArray(frozen.invoices)&&Array.isArray(frozen.index?.points));
 assert.ok(frozen.invoices.every(d=>iso(d.date)<=frozen.through),'FROZEN_INDEX_INPUT_OUTSIDE_PERIOD');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mix-closed-index-'));
 try{
  const input=path.join(tmp,'input.json'),result=path.join(tmp,'output.json');
  fs.writeFileSync(input,JSON.stringify({...data,invoices:[...frozen.invoices,...data.invoices.filter(d=>iso(d.date)>frozen.through)]}));
  cp.execFileSync(process.execPath,[__filename,input,result],{env:{...process.env,PC_MIX_INDEX_CHILD:'1'},stdio:['ignore','ignore','pipe']});
  const indexData=JSON.parse(fs.readFileSync(result,'utf8'));
  assert.deepEqual(indexData.index.points.filter(p=>p.dateIso<=frozen.through),frozen.index.points,'CLOSED_MIX_INDEX_CHANGED');
  output.index=indexData.index;
  output.stats.indexedProducts=indexData.stats.indexedProducts;
  for(const p of output.products){
   const indexed=indexData.products.find(x=>x.id===p.id);assert.ok(indexed,'INDEX_PRODUCT_MISSING');
   p.indexUnit=indexed.indexUnit;p.indexedDeliveries=indexed.indexedDeliveries;
  }
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}

output.otherProducts=buildOtherProducts(data.otherReceipts||[],data.invoices);
output.stats.otherProducts=output.otherProducts.length;
output.stats.otherReceiptRows=output.otherProducts.reduce((n,p)=>n+p.deliveries.reduce((m,r)=>m+r.sourceLines.length,0),0);
fs.writeFileSync(OUT,JSON.stringify(output,null,2)+'\n');
console.log('MIX_BUILD_OK',JSON.stringify(output.stats),'index=',output.index.current,'points=',points.length);
