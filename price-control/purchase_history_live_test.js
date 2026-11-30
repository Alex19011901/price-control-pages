'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const base='https://alex19011901.github.io/price-control-pages/';
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PROBE_CHROME?{executablePath:process.env.PROBE_CHROME}:{})});
 try{
  const page=await browser.newPage({viewport:{width:1366,height:900}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const response=await page.goto(base+'?history-verify='+Date.now(),{waitUntil:'domcontentloaded',timeout:30000});
  assert.equal(response.status(),200);
  await page.waitForFunction(()=>document.querySelector('#purchaseHistoryBody .purchase-history-current')&&document.querySelector('#mixRows .mix-prod'),undefined,{timeout:30000});
  const hasNov29=await page.locator('#weekFilter option[value="2026-11-29"]').count();
  if(hasNov29){
   await page.selectOption('#weekFilter','2026-11-29');
   await page.waitForFunction(()=>document.getElementById('purchaseHistoryDate')?.textContent.includes('3468')&&document.querySelector('#purchaseHistoryBody .purchase-history-supplier'),undefined,{timeout:15000});
   const info=await page.evaluate(()=>{
    const rows=[...document.querySelectorAll('#purchaseHistoryBody tr')];
    return {rows:rows.length,filled:document.querySelectorAll('#purchaseHistoryBody .purchase-history-past-date').length,items:rows.map(r=>({name:r.querySelector('.purchase-history-name')?.textContent,count:r.querySelectorAll('.purchase-history-past-date').length}))};
   });
   assert.equal(info.rows,16);assert.ok(info.filled>=50,JSON.stringify(info));
   assert.ok(info.items.some(r=>r.name?.startsWith('Баклажаны')&&r.count===5));
   console.log('PURCHASE_HISTORY_LIVE_OK '+JSON.stringify(info));
  }
  await page.fill('#mixSearch','Горошек с/м');
  await page.waitForFunction(()=>[...document.querySelectorAll('#mixRows .mix-prod')].some(x=>x.textContent.trim()==='Горошек с/м'),undefined,{timeout:10000});
  const pea=await page.evaluate(()=>{
   const row=[...document.querySelectorAll('#mixRows tr')].find(r=>r.querySelector('.mix-prod')?.textContent.trim()==='Горошек с/м');
   return [...row.querySelectorAll('.mix-price')].map(e=>e.textContent);
  });
  assert.ok(pea.length>=5);assert.ok(pea.every(s=>s.includes('₽/кг')),JSON.stringify(pea));
  assert.deepEqual(errors,[]);
  console.log('FROZEN_PEAS_LIVE_OK '+JSON.stringify(pea));
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
