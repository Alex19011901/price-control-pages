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
  for(const [day,invoice,n] of [['2026-12-04','3535',17],['2026-12-05','3543',12],['2026-12-06','3543',12]]){
    if(!await page.locator('#weekFilter option[value="'+day+'"]').count())continue;
    await page.selectOption('#weekFilter',day);
    const date=day.split('-').reverse().join('.');
    await page.waitForFunction(({date,n})=>document.getElementById('purchaseHistoryDate')?.textContent.includes(date)&&document.querySelectorAll('#purchaseHistoryBody .purchase-history-current').length===n,{date,n},{timeout:15000});
    const result=await page.evaluate(()=>{
      const rows=[...document.querySelectorAll('#purchaseHistoryBody tr')];
      return rows.map(r=>({name:r.querySelector('.purchase-history-name')?.textContent,count:r.querySelectorAll('.purchase-history-past-date').length,previous:[...r.querySelectorAll('.purchase-history-past')].filter(e=>e.querySelector('.purchase-history-past-date')).map(e=>({text:e.innerText,title:e.title}))}));
    });
    assert.equal(result.length,n);assert.ok(result.every(r=>r.count>0||/Тесто слоеное|Сельдь филе|Сыр Моцарелла <Трополини>|Батон <Нарезной>|Сыр <Гауда>/i.test(r.name)),JSON.stringify(result.filter(r=>r.count===0)));
    if(day==='2026-12-04')assert.ok(result.every(r=>r.count===5||/Сыр Моцарелла <Трополини> \(Экстра\), 2кг/i.test(r.name)),JSON.stringify(result.filter(r=>r.count<5)));
    console.log('DECEMBER_HISTORY_BROWSER_OK '+JSON.stringify({day,rows:n,filled:result.reduce((a,r)=>a+r.count,0),missing:result.filter(r=>r.count<5).map(r=>({name:r.name,count:r.count})),examples:result.filter(r=>/голубика|маслины целые|яблоки голден/i.test(r.name))}));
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
