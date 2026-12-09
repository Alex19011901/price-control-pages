'use strict';
const fs=require('node:fs');const {chromium}=require('playwright');
const origin='https://dxbx.ru';const auth=process.env.DOCSINBOX_STORAGE_STATE;
const clean=v=>String(v??'').replace(/\s+/g,' ').trim();
const safeUrl=v=>{try{const u=new URL(v,origin);return u.origin===origin?u.pathname:''}catch{return ''}};
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.MIX_CHROME_EXECUTABLE?{executablePath:process.env.MIX_CHROME_EXECUTABLE}:{})});
 const context=await browser.newContext({storageState:auth});const page=await context.newPage();
 try{
  if(fs.readFileSync(require('node:path').join(__dirname,'inspect.trigger'),'utf8').includes('registry-reconcile=yes')){
   await page.goto(origin+'/fe/supplies?offset=0',{waitUntil:'domcontentloaded',timeout:45000});
   const beta=await page.evaluate(async()=>{const r=await fetch('/api/front/supplies?offset=0',{credentials:'include'});const j=await r.json();return j.data.filter(x=>x.date==='09.12.2026').map(s=>({date:s.date,supplier:s.supplier?.name,number:s.number,invoices:s.invoices.map(i=>({number:i.number,publicId:i.publicId,link:i.link}))}));});
   console.log('REGISTRY_BETA_ID_B64='+Buffer.from(JSON.stringify(beta)).toString('base64'));
   const reg=await context.newPage();
   const response=reg.waitForResponse(r=>new URL(r.url()).origin===origin&&new URL(r.url()).pathname==='/app/invoice/search'&&r.ok(),{timeout:30000});
   await reg.goto(origin+'/index#app/list/invoice',{waitUntil:'domcontentloaded',timeout:45000});
   const res=await response,j=await res.json();
   const meta={method:res.request().method(),queryKeys:[...new URL(res.url()).searchParams.keys()],postKeys:[],recordsFiltered:j.recordsFiltered,count:j.data?.length};
   try{const b=res.request().postDataJSON();meta.postKeys=Object.keys(b||{});}catch{}
   const selected=j.data.filter(x=>String(x.date).startsWith('09.12.2026')).map(x=>({date:x.date,number:x.number,innerNumber:x.innerNumber,supplier:x.supplier,version:x.invoiceVersion,status:x.status,sum:x.sum,rowId:x.DT_RowId}));
   console.log('REGISTRY_META '+JSON.stringify(meta));
   console.log('REGISTRY_LEGACY_ID_B64='+Buffer.from(JSON.stringify(selected)).toString('base64'));
   await reg.waitForTimeout(1000);
   console.log('REGISTRY_PAGINATION '+JSON.stringify(await reg.evaluate(()=>[...document.querySelectorAll('a,button')].filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&/next|paginate/i.test(String(e.className)+' '+String(e.id))).map(e=>({label:e.innerText,className:e.className,id:e.id})).slice(0,40))));
   await reg.close();return;
  }
  if(fs.readFileSync(require('node:path').join(__dirname,'inspect.trigger'),'utf8').includes('legacy-only=yes')){
   const assert=require('node:assert/strict');
   const {readAcceptanceTable,convertAudit}=require('./accepted_invoice_rows');
   const registry='https://dxbx.ru/index#app/list/invoice';
   const targets=[];
   page.on('response',async res=>{try{const u=new URL(res.url());if(u.origin!==origin||u.pathname!=='/app/invoice/search'||!res.ok())return;const j=await res.json();for(const x of (j.data||[])){if(String(x.date).startsWith('09.12.2026'))targets.push({date:x.date,number:x.number,innerNumber:x.innerNumber,supplier:x.supplier,version:x.invoiceVersion,status:x.status,sum:x.sum,rowId:x.DT_RowId});}}catch{}});
   await page.goto(registry,{waitUntil:'domcontentloaded',timeout:45000});
   await page.waitForLoadState('networkidle',{timeout:15000}).catch(()=>{});
   await page.waitForTimeout(1500);
   console.log('LEGACY_DAY_ALL_B64='+Buffer.from(JSON.stringify(targets)).toString('base64'));
   const record=targets.find(x=>x.innerNumber==='DX001868A'&&x.number==='0000-012528');
   assert.ok(record,'MISSING_ICEBERG_REGISTRY_ROW');
   const row=page.locator('tbody tr').filter({hasText:'DX001868A'}).filter({hasText:'0000-012528'});
   assert.equal(await row.count(),1,'AMBIGUOUS_INVOICE_ROW');
   console.log('LEGACY_TARGET_ROW '+JSON.stringify(await row.evaluate(r=>({attributes:[...r.attributes].map(a=>[a.name,a.value]),cells:[...r.cells].map(e=>({text:e.innerText,links:[...e.querySelectorAll('a')].map(a=>({href:a.getAttribute('href'),text:a.innerText})),className:e.className})),clickable:[...r.querySelectorAll('[onclick],[data-href],[role=link]')].map(e=>({tag:e.tagName,text:e.innerText,href:e.getAttribute('data-href')}))}))));
   const cell=row.getByText('0000-012528',{exact:true});
   const open=await cell.count()===1?cell:row;
   await open.click({timeout:5000});
   await page.waitForTimeout(1800);
   let pages=context.pages();let detailPage=pages[pages.length-1];
   const header=()=>detailPage.getByText(/Накладная №.*0000-012528/i).first();
   if(!await header().isVisible().catch(()=>false)&&await row.count()===1){await open.dblclick({timeout:5000}).catch(()=>{});await page.waitForTimeout(1800);pages=context.pages();detailPage=pages[pages.length-1];}
   console.log('LEGACY_OPENED '+JSON.stringify({path:new URL(detailPage.url()).pathname,hash:new URL(detailPage.url()).hash,excerpt:(await detailPage.locator('body').innerText()).slice(0,2000)}));
   await detailPage.waitForFunction(()=>[...document.querySelectorAll('table')].some(t=>{const h=[...t.querySelectorAll('th')].map(e=>e.textContent.trim());return h.includes('Номер')&&h.includes('Сумма')&&h.includes('Кол.')&&h.includes('Номенклатура');}),undefined,{timeout:15000});
   const raw=await detailPage.evaluate(readAcceptanceTable);
   assert.ok(raw.title.includes('0000-012528')&&raw.items.length>0,'WRONG_OR_EMPTY_INVOICE');
   const version=Number(raw.title.match(/\(вер\.(\d+)\)/i)?.[1]||record.version||1);
   const doc={date:'09.12.2026',supplier:'ООО "Айсберг"',number:record.number,version,...raw};
   const accepted=convertAudit(doc);
   console.log('LEGACY_ACCEPTANCE_HEADER_B64='+Buffer.from(JSON.stringify({date:doc.date,supplier:doc.supplier,number:doc.number,version:doc.version,title:doc.title,allHeaders:doc.allHeaders,items:doc.items})).toString('base64'));
   for(const fullRow of doc.fullRows)console.log('LEGACY_ACCEPTANCE_ROW_B64='+Buffer.from(JSON.stringify(fullRow)).toString('base64'));
   console.log('LEGACY_ACCEPTED_B64='+Buffer.from(JSON.stringify(accepted)).toString('base64'));
   return;
  }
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
