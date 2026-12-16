'use strict';
// Regression tests for equal observation weights at every input level.
// Also verify that the published archive is reproducible with the active code.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),cp=require('node:child_process');
const root=__dirname,method='mix_daily_equal_prices_v2';
const read=n=>JSON.parse(fs.readFileSync(path.join(root,n),'utf8'));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'mix-price-only-test-'));
function build(data,child=true){
 const input=path.join(temp,'input.json'),output=path.join(temp,'output.json');
 fs.writeFileSync(input,JSON.stringify(data));
 const env={...process.env};
 if(child)env.PC_MIX_INDEX_CHILD='1';else delete env.PC_MIX_INDEX_CHILD;
 cp.execFileSync(process.execPath,[path.join(root,'mix_build.js'),input,output],{env,stdio:['ignore','pipe','pipe']});
 return JSON.parse(fs.readFileSync(output,'utf8'));
}
function doc(date,supplier,invoice,items){return {date,supplier,invoice,version:1,items:items.map(([productId,name,unit,qty,price],i)=>({line:i+1,productId,name,unit,qty,sum:qty*price}))};}
const name='Филе грудки курицы,кг (SKU-A)',otherName='Крылья куриные,кг (SKU-B)';
const A=(qty,price,n=name)=>['chicken_fillet',n,'кг',qty,price];
const B=(qty,price)=>['chicken_wings',otherName,'кг',qty,price];
const synthetic=[
 doc('01.01.2026','Поставщик A','A1',[A(1,100),A(90,200),B(1,200)]),
 doc('01.01.2026','Поставщик A','A2',[A(7,300)]),
 doc('02.01.2026','Поставщик A','A3',[A(1,220),A(100,220),A(1,9900,'Филе грудки курицы Бренд 2,кг (SKU-C)')]),
 doc('02.01.2026','Поставщик B','B1',[A(12,10000)]),
 doc('01.02.2026','Поставщик A','A4',[B(50,400)]),
 doc('02.02.2026','Поставщик A','A5',[A(1,220)]),
 doc('02.02.2026','Поставщик B','B2',[A(1,10000)])
];
try{
 const sample={schemaVersion:1,invoiceErrors:0,generatedAt:'2026-02-02T10:00:00Z',from:'2026-01-01',matchedInvoices:synthetic.length,lastSupplyIso:'2026-02-02',scanStart:'2026-01-01',invoices:synthetic,otherReceipts:[]};
 const result=build(sample);
 assert.equal(result.index.method,method);
 assert.equal(result.index.observationAggregation,'arithmetic_mean_unit_prices');
 // Day 1 SKU-A: (100+200+300)/3 = 200, NOT a quantity-weighted price.
 // Day 2 SKU-A: 220/200=1.1. Wings are absent, neutral. A new
 // brand and new supplier are not comparable and cannot change the index.
 assert.deepEqual(result.index.points.map(p=>p.value),[100,105,157.5,157.5]);
 assert.deepEqual(result.index.points.map(p=>p.compared),[0,1,1,2]);
 assert.deepEqual(result.index.points.map(p=>p.comparedProducts),[0,1,1,1]);
 assert.equal(result.index.points[1].newSkus,2);
 const scaled=JSON.parse(JSON.stringify(sample));
 for(const [di,d] of scaled.invoices.entries())for(const [ri,r] of d.items.entries()){
   const factor=2+((di*7+ri*3)%11);
   r.qty*=factor;r.sum*=factor;
 }
 assert.deepEqual(build(scaled).index,result.index,'Synthetic quantity-invariance failed');
 // An exact package unit price (one 180-piece carton) must stay per egg.
 const egg=doc('01.01.2026','Поставщик A','E1',[['chicken_egg','180ШТ ЯЙЦО КУРИНОЕ,ШТ (EGG)','ШТ',1,1800]]);
 const egg2=doc('02.01.2026','Поставщик A','E2',[['chicken_egg','180ШТ ЯЙЦО КУРИНОЕ,ШТ (EGG)','ШТ',2,1980]]);
 const eggs=build({...sample,invoices:[egg,egg2],matchedInvoices:2});
 assert.equal(eggs.index.current,110);
 assert.equal(eggs.products.find(p=>p.id==='chicken_egg').deliveries[0].displayFact,11);
 console.log('MIX_PRICE_ONLY_REGRESSION_OK',JSON.stringify({values:result.index.points.map(p=>p.value),quantityInvariant:true,newSupplierNoJump:true,newBrandNoJump:true,rarePurchase:true,eggUnitPreserved:true}));
 if(process.env.PC_MIX_VERIFY_PUBLISHED==='1'){
   const raw=read('mix_receipts.json'),frozen=read('mix_index_frozen_receipts.json'),published=read('mix_data.json');
   assert.equal(frozen.index.method,method);
   assert.equal(published.index.method,method);
   assert.deepEqual(build(raw,false),published,'Published Mix differs from reproducible price-only result');
   const combined={...raw,invoices:[...frozen.invoices,...raw.invoices.filter(d=>d.date.split('.').reverse().join('-')>frozen.through)]};
   const actual=build(combined);
   assert.deepEqual(actual.index,published.index);
   // Vary each non-egg purchase volume separately while retaining its
   // exact unit price. Egg carton/count conventions intentionally remain
   // unchanged; they have their own regression above.
   const varied=JSON.parse(JSON.stringify(combined));
   let changed=0;
   for(const [di,d] of varied.invoices.entries())for(const [ri,r] of d.items.entries()){
     if(r.productId==='chicken_egg'||r.productId==='quail_egg')continue;
     const k=2+(di+ri*5)%9;r.qty*=k;r.sum*=k;changed++;
   }
   assert.deepEqual(build(varied).index,actual.index,'Real archived price index depends on purchase quantities');
   console.log('MIX_PRICE_ONLY_ARCHIVE_VERIFIED',JSON.stringify({points:actual.index.points.length,volumeVariedRows:changed,base:actual.index.baseDate,current:actual.index.current,closedArchiveUnchanged:true}));
 }
}finally{fs.rmSync(temp,{recursive:true,force:true});}
