'use strict';
// A DocsInBox receipt has ordered quantity in the left table and actually
// received quantity + the unit-conversion coefficient in the right table.
// Keep prices in the supplier's original unit. Never substitute ordered qty
// for a missing/zero accepted quantity.
const assert=require('node:assert/strict');
const clean=v=>String(v??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
const number=v=>{
 const s=clean(v).replace(/\s/g,'').replace(',','.');
 if(!/^-?\d+(?:\.\d+)?$/.test(s)||!Number.isFinite(Number(s)))throw Error('INVALID_RECEIPT_NUMBER');
 return Number(s);
};
const round2=n=>Math.round((n+Number.EPSILON)*100)/100;
function acceptedLine(item,rightQty,rightUnit,coefficient){
 const ordered=Number(item.count??item.qty),total=Number(item.sum),u=clean(rightUnit);
 if(!(ordered>0)||!Number.isFinite(total)||total<0)throw Error('INVALID_ORDERED_LINE');
 const raw=clean(rightQty);
 if(!raw||number(raw)===0)return null;
 const accepted=number(raw),factor=number(coefficient);
 if(!(accepted>0)||!(factor>0)||!u)throw Error('INVALID_ACCEPTANCE_MAPPING');
 let qty=accepted/factor;
 if(Math.abs(qty-ordered)<1e-6)qty=ordered;
 else qty=Number(qty.toFixed(9));
 if(qty>ordered+1e-6)throw Error('ACCEPTED_QUANTITY_EXCEEDS_DOCUMENT');
 return {...item,count:qty,qty,sum:qty===ordered?total:round2(total*qty/ordered)};
}
function convertAudit(doc){
 const h=doc.allHeaders;
 assert.deepEqual(h.slice(0,10),['Номер','Сумма','Кол.','Eд. изм.','Номенклатура','','Номенклатура','Кол.','Eд. изм.','Коэф.']);
 const rows=doc.fullRows.filter(r=>/^\d+$/.test(r[0]?.text||''));
 assert.equal(rows.length,doc.items.length,'ORDERED_ROW_COUNT_MISMATCH');
 const items=[],excluded=[],partial=[];
 for(const i of doc.items){
   const r=rows.find(x=>Number(x[0].text)===i.line);
   assert.ok(r&&r.length>=10&&r[4].text===i.name&&number(r[2].text)===i.count&&number(r[1].text)===i.sum);
   assert.equal(r[7].inputs.length,1,'ACCEPTANCE_FIELD_MISSING');
   assert.equal(r[9].inputs.length,1,'COEFFICIENT_FIELD_MISSING');
   const accepted=acceptedLine(i,r[7].inputs[0].value,r[8].text,r[9].inputs[0].value);
   if(!accepted){excluded.push({line:i.line,name:i.name,ordered:i.count,unit:i.unit,orderedSum:i.sum,accepted:0});continue}
   const {qty,...out}=accepted;items.push(out);
   if(qty!==i.count)partial.push({line:i.line,name:i.name,ordered:i.count,accepted:qty,unit:i.unit,sum:out.sum});
 }
 return {date:doc.date,supplier:clean(doc.supplier),number:doc.number,version:doc.version,items,excluded,partial};
}
// Browser extraction used by the routine scans. The expected two quantity
// columns and live input fields are mandatory; fail closed if UI changes.
function readAcceptanceTable(){
 const c=v=>String(v??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
 const num=v=>{const s=c(v).replace(/\s/g,'').replace(',','.');return /^-?\d+(?:\.\d+)?$/.test(s)?Number(s):null;};
 const title=c([...document.querySelectorAll('h1,h2,h3,h4')].find(x=>/Накладная №/i.test(c(x.textContent)))?.textContent);
 const table=[...document.querySelectorAll('table')].find(t=>{const h=[...t.querySelectorAll('th')].map(e=>c(e.textContent));return h.includes('Номер')&&h.includes('Сумма')&&h.includes('Кол.')&&h.includes('Номенклатура');});
 if(!table)throw Error('ACCEPTANCE_TABLE_MISSING');
 const allHeaders=[...table.querySelectorAll('th')].map(e=>c(e.textContent));
 const fullRows=[...table.querySelectorAll('tr')].filter(tr=>tr.querySelectorAll(':scope > td').length>=5).map(tr=>[...tr.querySelectorAll(':scope > td')].map(e=>({text:c(e.textContent),inputs:[...e.querySelectorAll('input')].map(i=>({value:i.type==='password'?'':i.value}))})));
 const items=fullRows.filter(r=>/^\d+$/.test(r[0]?.text||'')).map(r=>({line:num(r[0].text),sum:num(r[1].text),count:num(r[2].text),unit:r[3].text,name:r[4].text}));
 return {title,items,allHeaders,fullRows};
}
async function readAccepted(page){
 const raw=await page.evaluate(readAcceptanceTable);
 if(!raw.items.length)return {title:raw.title,rows:[],originalCount:0,excluded:[],partial:[]};
 const data=convertAudit(raw);
 return {title:raw.title,rows:data.items.map(({count,...r})=>({...r,qty:count})),originalCount:raw.items.length,excluded:data.excluded,partial:data.partial};
}
module.exports={acceptedLine,convertAudit,readAcceptanceTable,readAccepted};
if(require.main===module){
 const t={line:1,name:'Test',unit:'шт',count:8,sum:1144};
 assert.equal(acceptedLine(t,'','',1),null);
 assert.equal(acceptedLine(t,'0','Кг',.25),null);
 assert.equal(acceptedLine(t,'2','Кг',.25).count,8);
 assert.equal(acceptedLine(t,'2','Кг',.25).sum,1144);
 assert.equal(acceptedLine(t,'1.5','Кг',.25).count,6);
 assert.equal(acceptedLine(t,'1.5','Кг',.25).sum,858);
 assert.throws(()=>acceptedLine(t,'1','',1));
 assert.throws(()=>acceptedLine(t,'1','Кг',0));
 assert.throws(()=>acceptedLine(t,'9','Штука',1));
 console.log('ACCEPTANCE_RULES_VERIFIED');
}
