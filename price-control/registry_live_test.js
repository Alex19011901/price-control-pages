'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {readRegistry,Reconciliation,readIdentity}=require('./invoice_registry');
const {readAccepted}=require('./accepted_invoice_rows');
const ORIGIN='https://dxbx.ru';
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.MIX_CHROME_EXECUTABLE?{executablePath:process.env.MIX_CHROME_EXECUTABLE}:{})});
 const context=await browser.newContext({storageState:process.env.DOCSINBOX_STORAGE_STATE});
 try{
  const reg=await readRegistry(context,'2026-12-04');
  const r=new Reconciliation(reg.rows,'2026-12-09');
  const seed=await context.newPage();
  await seed.goto(ORIGIN+'/fe/supplies?offset=0',{waitUntil:'domcontentloaded'});
  const data=await seed.evaluate(async()=>{const res=await fetch('/api/front/supplies?offset=0',{credentials:'include'});if(!res.ok)throw Error('BETA_HTTP');return (await res.json()).data;});
  const supplies=data.filter(s=>s.date==='09.12.2026');
  assert.ok(supplies.length>=12&&data.some(s=>s.date!=='09.12.2026'),'BETA_TEST_FIRST_PAGE_INCOMPLETE');
  for(const s of supplies)for(const i of s.invoices){
   const u=new URL(i.link,ORIGIN);assert.equal(u.origin,ORIGIN);
   await seed.goto(u.href,{waitUntil:'domcontentloaded',timeout:60000});
   await seed.waitForFunction(()=>[...document.querySelectorAll('table')].some(t=>{const h=[...t.querySelectorAll('th')].map(e=>e.textContent.trim());return h.includes('Номер')&&h.includes('Сумма')&&h.includes('Кол.')&&h.includes('Номенклатура');}),undefined,{timeout:30000});
   const detail=await readAccepted(seed),id=await readIdentity(seed);
   r.noteBeta({date:s.date,supplier:s.supplier?.name,number:s.number},i,detail,id);
   console.log('REGISTRY_BETA_LINK_VERIFIED '+JSON.stringify({number:i.number,identityAvailable:!!(id.id||id.inner)}));
  }
  const missing=r.missingTasks().filter(t=>t.supply.date==='09.12.2026');
  console.log('REGISTRY_TODAY_SUPPLEMENTS '+JSON.stringify(missing.map(t=>({supplier:t.supply.supplier,number:t.invoice.number}))));
  assert.ok(missing.some(t=>t.invoice.number==='0000-012528'),'ICEBERG_REGRESSION_MISSING');
  for(const task of missing){
   await seed.goto(task.invoice.link,{waitUntil:'domcontentloaded',timeout:60000});
   await seed.waitForFunction(()=>[...document.querySelectorAll('table')].some(t=>{const h=[...t.querySelectorAll('th')].map(e=>e.textContent.trim());return h.includes('Номер')&&h.includes('Сумма')&&h.includes('Кол.')&&h.includes('Номенклатура');}),undefined,{timeout:30000});
   const detail=await readAccepted(seed);
   r.noteLegacy(task,detail,await readIdentity(seed));
   if(task.invoice.number==='0000-012528')assert.deepEqual(detail.rows.map(x=>[x.qty,x.sum]),[[10,9160],[5,11750],[10.115,5522.79]]);
  }
  assert.equal(r.missingTasks().filter(t=>t.supply.date==='09.12.2026').length,0);
  console.log('REGISTRY_LIVE_REGRESSION_PASSED');
 }finally{await context.close();await browser.close();}
})().catch(e=>{console.error(String(e.message||e).slice(0,350));process.exit(1);});
