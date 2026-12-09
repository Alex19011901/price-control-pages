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
