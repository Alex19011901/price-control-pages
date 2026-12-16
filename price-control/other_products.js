'use strict';
// A display-only supplement. Never add these receipts to the approved Mix
// catalog or to an index; exact source SKU, supplier, packaging and unit stay separate.
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {iso,norm,unit,round2}=require('./mix_catalog');
const {isAlcohol,isJuice,isHouseholdSupply,isEgaisRepresentation}=require('./food_scope');
const {receiptIdentityKey,assertUniqueAish}=require('./actual_invoice_rows');
const FLOOR='2026-12-12';
const GROUP={id:'other_food',label:'Прочие продукты (вне индекса)'};
const byDate=(a,b)=>a.dateIso.localeCompare(b.dateIso)||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru');
const docKey=d=>receiptIdentityKey(d);
function mergeOtherReceipts(previous,docs,start){
 const prior=(previous||[]).filter(d=>iso(d.date)<start);
 const incoming=docs.filter(d=>iso(d.date)>=start&&iso(d.date)>=FLOOR&&(d.otherItems||[]).length).map(d=>({
  date:d.date,supplier:d.supplier,invoice:d.invoice,version:d.version,
  items:d.otherItems.map(r=>({line:r.line,name:r.name,unit:r.unit,qty:r.qty,sum:round2(r.sum)}))
 }));
 const all=prior.concat(incoming).sort((a,b)=>iso(a.date).localeCompare(iso(b.date))||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
 assert.equal(new Set(all.map(docKey)).size,all.length,'OTHER_DUPLICATE_INVOICE');
 return all;
}
function buildOtherProducts(receipts,tracked=[]){
 assertUniqueAish(receipts||[]);
 const groups=new Map(),seen=new Set(),trackedLines=new Set(tracked.flatMap(d=>d.items.map(r=>docKey(d)+'\0'+r.line)));
 for(const d of receipts||[]){
  const dateIso=iso(d.date);assert.ok(dateIso>=FLOOR&&d.supplier&&d.invoice&&!isEgaisRepresentation(d.invoice),'OTHER_INVALID_INVOICE');
  const perInvoice=new Map();
  for(const r of d.items){
   const lineKey=docKey(d)+'\0'+r.line;
   assert.ok(Number.isInteger(r.line)&&r.line>0&&!seen.has(lineKey)&&!trackedLines.has(lineKey),'OTHER_DUPLICATE_ROW');seen.add(lineKey);
   assert.ok(r.name&&unit(r.unit)&&Number.isFinite(r.qty)&&r.qty>0&&Number.isFinite(r.sum)&&r.sum>=0,'OTHER_INVALID_FACT');
   assert.ok(!isAlcohol(r.name)&&!isJuice(r.name)&&!isHouseholdSupply(r.name),'OTHER_OUT_OF_SCOPE');
   const sku=String(r.name).match(/\(([^()]*)\)\s*$/)?.[1]||'';
   // No fuzzy matches or weight conversions. Keep each exact supplier SKU
   // and invoice unit distinct, including the 200 g and 1 kg crab-stick packs.
   const key=[norm(d.supplier),sku,norm(r.name),unit(r.unit)].join('\0');
   let p=groups.get(key);
   if(!p){
    const id='other_'+createHash('sha256').update(key).digest('hex').slice(0,24);
    const label=String(r.name).replace(/\s*\([^()]*\)\s*$/,'').replace(/,\s*(?:кг|шт|уп|упак|л|мл|г|гр)\.?\s*$/i,'').trim();
    p={id,label:label||r.name,group:GROUP.id,displayOnly:true,indexUnit:null,indexedDeliveries:0,searchLabels:r.name,deliveries:[]};groups.set(key,p);
   }
   let v=perInvoice.get(key);
   if(!v){v={productId:p.id,date:d.date,dateIso,supplier:d.supplier,invoice:d.invoice,name:r.name,unit:unit(r.unit),qty:0,sum:0,sourceLines:[]};perInvoice.set(key,v);}
   v.qty+=r.qty;v.sum+=r.sum;v.sourceLines.push(r.line);
  }
  for(const [key,v] of perInvoice){
   v.qty=Number(v.qty.toFixed(9));v.sum=round2(v.sum);v.fact=round2(v.sum/v.qty);groups.get(key).deliveries.push(v);
  }
 }
 const products=[...groups.values()].sort((a,b)=>a.label.localeCompare(b.label,'ru')||a.id.localeCompare(b.id));
 for(const p of products){p.deliveries.sort((a,b)=>byDate(b,a));p.count=p.deliveries.length;}
 assert.equal(products.reduce((n,p)=>n+p.deliveries.reduce((m,r)=>m+r.sourceLines.length,0),0),seen.size,'OTHER_ROW_LOSS');
 return products;
}
module.exports={FLOOR,GROUP,mergeOtherReceipts,buildOtherProducts};
