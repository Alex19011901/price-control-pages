'use strict';
// "Сопоставление" is an accounting mapping, not proof of actual quantity.
// Read the supplier rows there solely to validate the acceptance-tab identity,
// row coverage, and original unit price. Never substitute the mapped quantity.
const assert=require('node:assert/strict');
const {readAcceptanceTable}=require('./accepted_invoice_rows');
const clean=x=>String(x??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
const norm=x=>clean(x).toLowerCase().replace(/ё/g,'е');
const unit=x=>norm(x).replace(/\./g,'');
const num=x=>{const s=clean(x).replace(/\s/g,'').replace(',','.');assert.ok(/^-?\d+(?:\.\d+)?$/.test(s),'FACT_NUMBER_MISSING_OR_INVALID');const n=Number(s);assert.ok(Number.isFinite(n));return n;};
const round2=n=>Math.round((n+1e-10)*100)/100;
function convertFactTable(original,view){
 assert.ok(original.title&&view.title===original.title,'FACT_WRONG_INVOICE');
 const h=view.headers.map(norm),index={};
 for(const k of ['номер','номенклатура','ед. изм.','кол. пост.','кол. факт','цена','сумма']){
  assert.equal(h.filter(x=>x===k).length,1,'FACT_COLUMN_MISSING_OR_AMBIGUOUS:'+k);index[k]=h.indexOf(k);
 }
 assert.equal(view.rows.length,original.items.length,'FACT_ROW_COUNT_MISMATCH');
 const originals=new Map(original.items.map(r=>[r.line,r]));
 assert.equal(originals.size,original.items.length,'FACT_DUPLICATE_ORIGINAL_LINE');
 const seen=new Set(),rows=[],excluded=[],partial=[];
 for(const r of view.rows){
  const cell=k=>r[index[k]],line=num(cell('номер').text),i=originals.get(line);
  assert.ok(i&&!seen.has(line),'FACT_MISSING_OR_DUPLICATE_LINE');seen.add(line);
  assert.ok(norm(cell('номенклатура').text)===norm(i.name)&&unit(cell('ед. изм.').text)===unit(i.unit),'FACT_LINE_IDENTITY_MISMATCH');
  const posted=num(cell('кол. пост.').text),factCell=cell('кол. факт');
  assert.ok(factCell.inputs.length<=1,'FACT_AMBIGUOUS_INPUT');
  const rawFact=factCell.inputs.length===1?factCell.inputs[0].value:factCell.text;
  const fact=num(rawFact),price=num(cell('цена').text),sum=num(cell('сумма').text);
  assert.ok(i.count>0&&i.sum>=0&&posted>=0&&fact>=0&&fact<=i.count+1e-6&&price>=0&&sum>=0,'FACT_INVALID_QUANTITY_OR_PRICE');
  // A received/posted count may be reduced by a partial acceptance; verify the
  // supplier original quantity against "Кол. до приемки" when present.
  const before=h.indexOf('кол. до приемки');
  assert.ok(Math.abs(posted-i.count)<1e-6||(before>=0&&Math.abs(num(r[before].text)-i.count)<1e-6),'FACT_SUPPLIER_QUANTITY_MISMATCH');
  assert.ok(Math.abs(price-i.sum/i.count)<=.011,'FACT_SUPPLIER_PRICE_MISMATCH');
  if(fact===0){excluded.push({line,name:i.name,ordered:i.count,unit:i.unit,orderedSum:i.sum,accepted:0});continue;}
  const qty=Math.abs(fact-i.count)<1e-6?i.count:fact;
  const actualSum=qty===i.count?i.sum:round2(i.sum*qty/i.count);
  if(Math.abs(posted-qty)<1e-6)assert.ok(Math.abs(sum-actualSum)<=.021,'FACT_RECEIPT_SUM_MISMATCH');
  rows.push({line,name:i.name,unit:i.unit,qty,sum:actualSum});
  if(qty!==i.count)partial.push({line,name:i.name,ordered:i.count,accepted:qty,unit:i.unit,sum:actualSum});
 }
 assert.equal(seen.size,originals.size,'FACT_UNACCOUNTED_ORIGINAL_LINES');
 assert.equal(rows.length+excluded.length,original.items.length,'FACT_UNACCOUNTED_LINES');
 return {title:original.title,rows,originalCount:original.items.length,excluded,partial,quantitySource:'Приёмка: Кол. факт'};
}
function readFactView(allowEgaisDuplicateFact=false){
 const c=x=>String(x??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
 const title=c([...document.querySelectorAll('h1,h2,h3,h4')].find(x=>/Накладная №/i.test(c(x.textContent)))?.textContent);
 const tables=[...document.querySelectorAll('table')].filter(t=>t.getBoundingClientRect().width>0&&t.getBoundingClientRect().height>0).filter(t=>{const h=[...t.querySelectorAll('th')].map(e=>c(e.textContent).toLowerCase());return h.includes('кол. факт')&&(h.includes('кол. пост.')||(allowEgaisDuplicateFact&&h.filter(x=>x==='кол. факт').length===2))&&h.includes('цена')&&h.includes('сумма');});
 if(tables.length!==1)throw Error('FACT_TABLE_MISSING_OR_AMBIGUOUS');
 const t=tables[0];
 return {title,headers:[...t.querySelectorAll('th')].map(e=>c(e.textContent)),rows:[...t.querySelectorAll('tr')].map(r=>[...r.querySelectorAll(':scope > td')]).filter(cells=>cells.length>=7&&/^\d+$/.test(c(cells[0].textContent))).map(cells=>cells.map(e=>({text:c(e.textContent),inputs:[...e.querySelectorAll('input:not([type=password])')].map(i=>({value:i.value}))})))};
}
// Some ordinary invoices linked to EGAIS repeat the 'Кол. факт' header.
// Only the uniquely editable actual column is accepted, and convertFactTable
// independently verifies the posted quantity against the supplier row.
function normalizeFactColumns(view,allowEgaisDuplicateFact=false){
 const h=view.headers.map(norm);
 if(!allowEgaisDuplicateFact||h.includes('кол. пост.'))return view;
 const facts=h.map((x,i)=>x==='кол. факт'?i:-1).filter(i=>i>=0);
 if(facts.length!==2)return view;
 assert.ok(view.rows.length>0,'FACT_DOUBLE_COLUMN_EMPTY');
 const actual=facts.filter(i=>view.rows.every(r=>r[i]?.inputs?.length===1));
 assert.equal(actual.length,1,'FACT_DOUBLE_COLUMN_UNRESOLVED');
 const other=facts.find(i=>i!==actual[0]);
 assert.ok(view.rows.every(r=>r[other]?.inputs?.length===0),'FACT_DOUBLE_COLUMN_AMBIGUOUS');
 const headers=view.headers.slice();headers[other]='Кол. пост.';
 return {...view,headers};
}
async function readActual(page,{allowEgaisDuplicateFact=false}={}){
 const original=await page.evaluate(readAcceptanceTable);
 if(!original.items.length)return {title:original.title,rows:[],originalCount:0,excluded:[],partial:[],quantitySource:'Приёмка: Кол. факт'};
 const tab=page.getByText(/^При[её]мка$/i,{exact:true});
 assert.equal(await tab.count(),1,'FACT_TAB_MISSING_OR_AMBIGUOUS');
 await tab.click({timeout:10000});
 await page.waitForFunction(allow=>[...document.querySelectorAll('table')].some(t=>{const h=[...t.querySelectorAll('th')].map(e=>String(e.textContent??'').replace(/\s+/g,' ').trim().toLowerCase());return t.getBoundingClientRect().width>0&&h.includes('кол. факт')&&(h.includes('кол. пост.')||(allow&&h.filter(x=>x==='кол. факт').length===2))&&h.includes('цена')&&h.includes('сумма');}),allowEgaisDuplicateFact,{timeout:15000});
 const view=await page.evaluate(readFactView,allowEgaisDuplicateFact);
 return convertFactTable(original,normalizeFactColumns(view,allowEgaisDuplicateFact));
}
function factSignature(rows){
 return JSON.stringify(rows.map(r=>[r.line,String(r.name).match(/\(([^()]*)\)\s*$/)?.[1]??norm(r.name),unit(r.unit),r.qty,round2(r.sum)]).sort((a,b)=>a[0]-b[0]));
}
function dedupeExactGlobal(docs){
 const result=[],keys=new Map();
 for(const d of docs){
  if(!norm(d.supplier).includes('глобал фудс')){result.push(d);continue;}
  const key=[d.date,d.invoice,d.version].join('\0'),prev=keys.get(key);
  if(!prev){keys.set(key,d);result.push(d);continue;}
  assert.equal(d.factSignature,prev.factSignature,'GLOBAL_ALIAS_FACTS_CONFLICT:'+d.invoice);
  if(norm(d.supplier).includes('торговый дом')&&!norm(prev.supplier).includes('торговый дом')){
   result[result.indexOf(prev)]=d;keys.set(key,d);
  }
 }
 return result;
}
module.exports={readActual,convertFactTable,factSignature,dedupeExactGlobal};
if(require.main===module){
 const t={title:'Накладная № X',items:[{line:1,name:'Рибай (73175)',unit:'кг',count:10.33,sum:30932.92},{line:2,name:'Тест (2)',unit:'кг',count:8,sum:100},{line:3,name:'Тест (3)',unit:'шт',count:2,sum:20}]};
 const cell=(text,inputs=[])=>({text:String(text),inputs});
 const row=(i,n,p,q,f,price,sum)=>[cell(i),cell(n),cell(p),cell(q),cell('',[{value:f}]),cell(price),cell(sum)];
 const view={title:t.title,headers:['Номер','Номенклатура','Ед. изм.','Кол. пост.','Кол. факт','Цена','Сумма'],rows:[row(1,t.items[0].name,'кг',10.33,'10.33',2994.47,30932.92),row(2,t.items[1].name,'кг',8,'4',12.5,100),row(3,t.items[2].name,'шт',2,'0',10,20)]};
 const out=convertFactTable(t,view);assert.deepEqual(out.rows.map(r=>[r.line,r.qty,r.sum]),[[1,10.33,30932.92],[2,4,50]]);assert.equal(out.excluded.length,1);assert.equal(out.partial.length,1);
 assert.throws(()=>convertFactTable(t,{...view,rows:view.rows.slice(1)}),/FACT_ROW_COUNT/);
 const blank=JSON.parse(JSON.stringify(view));blank.rows[0][4].inputs[0].value='';assert.throws(()=>convertFactTable(t,blank),/FACT_NUMBER/);
 const wrong=JSON.parse(JSON.stringify(view));wrong.rows[0][1].text='Другой товар';assert.throws(()=>convertFactTable(t,wrong),/FACT_LINE_IDENTITY/);
 const dual={...view,headers:view.headers.map(h=>h==='Кол. пост.'?'Кол. факт':h)};
 assert.deepEqual(convertFactTable(t,normalizeFactColumns(dual,true)),out);
 assert.throws(()=>convertFactTable(t,normalizeFactColumns(dual,false)),/FACT_COLUMN/);
 const ambiguous=JSON.parse(JSON.stringify(dual));ambiguous.rows.forEach(r=>{r[3].inputs=[{value:r[3].text}]});
 assert.throws(()=>normalizeFactColumns(ambiguous,true),/FACT_DOUBLE_COLUMN_UNRESOLVED/);
 console.log('ACTUAL_RECEIPT_RULES_VERIFIED');
}
