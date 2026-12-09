'use strict';
const fs=require('node:fs');const {chromium}=require('playwright');
const origin='https://dxbx.ru';const auth=process.env.DOCSINBOX_STORAGE_STATE;
const clean=v=>String(v??'').replace(/\s+/g,' ').trim();
const safeUrl=v=>{try{const u=new URL(v,origin);return u.origin===origin?u.pathname:''}catch{return ''}};
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.MIX_CHROME_EXECUTABLE?{executablePath:process.env.MIX_CHROME_EXECUTABLE}:{})});
 const context=await browser.newContext({storageState:auth});const page=await context.newPage();
 try{
  await page.goto(origin+'/fe/supplies?offset=0',{waitUntil:'domcontentloaded',timeout:45000});
  await page.waitForLoadState('networkidle',{timeout:15000}).catch(()=>{});
  await page.waitForTimeout(1500);
  // Read-only diagnosis: compare the visible workspace/navigation with the supply-list API.
  const workspace=await page.evaluate(async()=>{
    const clean=v=>String(v??'').replace(/\s+/g,' ').trim();
    const vis=e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height;
    const nav=[...document.querySelectorAll('a,button,[role=menuitem],[role=button],select')].filter(vis).map(e=>({label:clean(e.innerText||e.getAttribute('aria-label')||e.title).slice(0,120),href:(e.getAttribute('href')||'').split('?')[0],tag:e.tagName})).filter(x=>x.label).slice(0,90);
    const response=await fetch('/api/front/supplies?offset=0',{credentials:'include'});
    const j=await response.json();const data=Array.isArray(j.data)?j.data:[];
    return {path:location.pathname,headings:[...document.querySelectorAll('h1,h2,h3,h4')].filter(vis).map(e=>clean(e.innerText)).slice(0,15),nav,excerpt:clean(document.body.innerText).slice(0,1800),supplyApi:{http:response.status,keys:Object.keys(j),rowKeys:Object.keys(data[0]||{}),pagination:Object.fromEntries(Object.entries(j).filter(([k,v])=>/total|count|offset|limit|page/i.test(k)&&typeof v==='number')),firstPage:data.map(s=>({date:s.date,supplier:s.supplier?.name,number:s.number,invoiceCount:s.invoices?.length}))}};
  });
  console.log('WORKSPACE_DIAGNOSTIC '+JSON.stringify(workspace));
  const links=async()=>await page.evaluate(()=>[...document.querySelectorAll('a,button,[role=menuitem]')].filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height).map(e=>({label:String(e.innerText||e.getAttribute('aria-label')||e.title||'').replace(/\s+/g,' ').trim().slice(0,100),href:e.getAttribute('href')||''})).filter(x=>x.label));
  const menu=await links();console.log('REPORT_MENU '+JSON.stringify(menu.filter(x=>/отчет|отчёт|закупоч|цен/i.test(x.label)).map(x=>({...x,href:safeUrl(x.href)}))));
  const reports=page.getByText(/^Отч[её]ты$/i,{exact:true});
  for(let i=0;i<await reports.count();i++){const report=reports.nth(i);if(await report.isVisible()){await report.click();await page.waitForTimeout(1200);break;}}
  const priceLink=page.getByText(/^Закупочные цены$/i,{exact:true});
  console.log('REPORT_LINKS '+JSON.stringify((await links()).filter(x=>/отчет|отчёт|закупоч|цен/i.test(x.label)).map(x=>({...x,href:safeUrl(x.href)}))));
  let visiblePrice=null;for(let i=0;i<await priceLink.count();i++){if(await priceLink.nth(i).isVisible()){visiblePrice=priceLink.nth(i);break;}}
  if(!visiblePrice){console.log('PURCHASE_PRICES_MENU_NOT_AVAILABLE '+JSON.stringify(await links()));return;}
  await visiblePrice.click();await page.waitForTimeout(1600);
  if(new URL(page.url()).origin!==origin)throw Error('UNEXPECTED_ORIGIN');
  console.log('PURCHASE_PRICES_PATH '+safeUrl(page.url()));
  const detail=async()=>await page.evaluate(()=>{
    const c=s=>String(s??'').replace(/\s+/g,' ').trim();
    const vis=e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height;
    return {headings:[...document.querySelectorAll('h1,h2,h3,h4')].filter(vis).map(e=>c(e.innerText)).slice(0,15),
     controls:[...document.querySelectorAll('input,select,button,[role=combobox]')].filter(vis).map(e=>({tag:e.tagName,type:e.getAttribute('type'),placeholder:e.getAttribute('placeholder'),label:c(e.getAttribute('aria-label')||e.innerText||e.title).slice(0,90),name:e.getAttribute('name'),value:e.tagName==='INPUT'&&e.type!=='password'?String(e.value).slice(0,80):undefined})).slice(0,65),
     tables:[...document.querySelectorAll('table')].filter(vis).map(t=>({heads:[...t.querySelectorAll('th')].map(e=>c(e.textContent)),rowCount:t.querySelectorAll('tbody tr').length,rows:[...t.querySelectorAll('tr')].filter(tr=>/гребеш|дорадо|сибас|09\.12\.2026|гауда|bibertaler/i.test(tr.innerText)).map(tr=>c(tr.innerText)).slice(0,30)})),
     excerpt:c(document.body.innerText).slice(0,1500)};
  });
  const first=await detail();console.log('PURCHASE_PRICES_UI '+JSON.stringify(first));
  // These two visible controls select all restaurants and all suppliers in the report only.
  const selects=page.getByText(/^Выбрать всех$/i,{exact:true});
  for(let i=0;i<await selects.count();i++){const el=selects.nth(i);if(await el.isVisible()){await el.click();await page.waitForTimeout(600);}}
  await page.waitForLoadState('networkidle',{timeout:20000}).catch(()=>{});
  await page.waitForTimeout(3000);
  console.log('PURCHASE_PRICES_SELECTED '+JSON.stringify(await detail()));
  // If the summary offers expandable commodity rows, read their visible detailed invoice rows.
  const targetRows=page.locator('table tr').filter({hasText:/гребеш|дорадо|сибас/i});
  for(let i=0;i<Math.min(await targetRows.count(),20);i++){const row=targetRows.nth(i);if(!await row.isVisible())continue;const links=row.locator('a,button,[role=button]');if(await links.count()===1&&await links.first().isVisible()){await links.first().click().catch(()=>{});await page.waitForTimeout(700);console.log('PURCHASE_PRICES_DETAIL '+JSON.stringify(await detail()));}}
  // Compare the original invoice registry, reached through its observed navigation link.
  const legacy=await context.newPage();
  const apiInfo=[];
  legacy.on('response',async res=>{try{const u=new URL(res.url());if(u.origin!==origin||!/(invoice|supply|document|list)/i.test(u.pathname)||!res.headers()['content-type']?.includes('json'))return;const j=await res.json();const arr=Array.isArray(j)?j:[j.data,j.rows,j.items,j.result].find(Array.isArray);if(!arr)return;apiInfo.push({path:u.pathname,status:res.status(),keys:Object.keys(j),count:arr.length,rowKeys:Object.keys(arr[0]||{}),sample:arr.slice(0,30).map(x=>Object.fromEntries(Object.entries(x).filter(([k,v])=>/date|number|supplier|status|restaurant|buyer/i.test(k)&&['string','number'].includes(typeof v))))});}catch{}});
  await legacy.goto(origin+'/index#app/list/invoice',{waitUntil:'domcontentloaded',timeout:45000});
  await legacy.waitForLoadState('networkidle',{timeout:20000}).catch(()=>{});
  await legacy.waitForTimeout(3500);
  const old=await legacy.evaluate(()=>{const c=v=>String(v??'').replace(/\s+/g,' ').trim();const vis=e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height;return {path:location.pathname+location.hash,headings:[...document.querySelectorAll('h1,h2,h3,h4')].filter(vis).map(e=>c(e.innerText)),controls:[...document.querySelectorAll('input,select,button,[role=combobox]')].filter(vis).map(e=>({tag:e.tagName,type:e.getAttribute('type'),placeholder:e.getAttribute('placeholder'),label:c(e.innerText||e.getAttribute('aria-label')||e.title).slice(0,100),value:e.tagName==='INPUT'&&e.type!=='password'?String(e.value).slice(0,100):undefined})).slice(0,65),tables:[...document.querySelectorAll('table')].filter(vis).map(t=>({heads:[...t.querySelectorAll('th')].map(e=>c(e.innerText)),rows:[...t.querySelectorAll('tbody tr')].filter(vis).slice(0,50).map(e=>({text:c(e.innerText).slice(0,450),links:[...e.querySelectorAll('a[href]')].map(a=>a.getAttribute('href')).filter(h=>h&&/invoice/i.test(h)).slice(0,3)}))})),excerpt:c(document.body.innerText).slice(0,1600)}});
  console.log('LEGACY_INVOICE_LIST '+JSON.stringify(old));
  console.log('LEGACY_INVOICE_API '+JSON.stringify(apiInfo));
  await legacy.close();
  // Search via the visible report's own product field, never an invented API.
  const inputs=page.locator('input:visible');
  const candidates=[];
  for(let i=0;i<await inputs.count();i++){
    const el=inputs.nth(i),info=await el.evaluate(e=>({placeholder:e.placeholder,name:e.name,aria:e.getAttribute('aria-label'),type:e.type}));
    if(/номенклатур|товар|поиск|наименован/i.test([info.placeholder,info.name,info.aria].join(' '))&&['text','search'].includes(info.type))candidates.push(i);
  }
  if(candidates.length===1){
    const search=inputs.nth(candidates[0]);for(const term of ['Гребешок','Дорадо','Сибас','Гауда']){await search.fill(term);await page.waitForTimeout(1600);console.log('PURCHASE_PRICES_PRODUCT '+JSON.stringify({term,view:await detail()}));}
  }
 }finally{await context.close();await browser.close()}
})().catch(e=>{console.error(String(e.message||e).slice(0,200));process.exit(1)});
