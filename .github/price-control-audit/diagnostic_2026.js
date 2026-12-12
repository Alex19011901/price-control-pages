'use strict';
const {chromium}=require('playwright');
const origin='https://dxbx.ru',assert=require('node:assert/strict');
const emit=(label,data)=>console.log(label+'='+Buffer.from(JSON.stringify(data)).toString('base64'));
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.MIX_CHROME_EXECUTABLE?{executablePath:process.env.MIX_CHROME_EXECUTABLE}:{})});
 const context=await browser.newContext({storageState:process.env.DOCSINBOX_STORAGE_STATE});
 try{
 const p=await context.newPage();
 const request=p.waitForResponse(r=>new URL(r.url()).origin===origin&&new URL(r.url()).pathname==='/app/invoice/search'&&r.request().method()==='POST',{timeout:45000});
 await p.goto(origin+'/index#app/list/invoice',{waitUntil:'domcontentloaded',timeout:60000});
 const res=await request;assert.equal(res.status(),200);
 await p.waitForFunction(()=>[...document.querySelectorAll('input')].some(e=>e.getBoundingClientRect().width>0&&/^\d{2}\.\d{2}\.\d{4}\s*[-–—]\s*\d{2}\.\d{2}\.\d{4}$/.test(e.value)),undefined,{timeout:15000});
 const req=res.request();
 const safeRequest=()=>{try{const data=req.postDataJSON();return Object.entries(data).filter(([k,v])=>/date|period|from|to|start|end/i.test(k)&&typeof v!=='object').map(([k,v])=>[k,v]);}catch{return [];}};
 emit('DATE_FILTER',await p.evaluate(()=>{
 const e=[...document.querySelectorAll('input')].find(x=>x.getBoundingClientRect().width>0&&/^\d{2}\.\d{2}\.\d{4}\s*[-–—]\s*\d{2}\.\d{2}\.\d{4}$/.test(x.value));
 const $=window.jQuery||window.$;
 return {attrs:[...e.attributes].map(a=>[a.name,a.value]),parent:e.parentElement.outerHTML.slice(0,8000),jquery:typeof $,plugins:typeof $==='function'?Object.keys($(e).data()||{}):[],calendar:[...document.querySelectorAll('[class*="calendar"],[class*="daterange"],[class*="datepicker"]')].map(e=>({tag:e.tagName,id:e.id,cls:String(e.className)})).slice(0,25)};
 }));
 emit('DATE_REQUEST',safeRequest());
 const field=p.locator('input').filter({visible:true});const dateInput=p.locator('input').filter({visible:true}).evaluateAll(es=>es.findIndex(x=>/^\d{2}\.\d{2}\.\d{4}\s*[-–—]\s*\d{2}\.\d{2}\.\d{4}$/.test(x.value)));const i=await dateInput;if(i>=0){await field.nth(i).click({timeout:5000});await p.waitForTimeout(600);}
 emit('DATE_CONTROLS',await p.evaluate(()=>{const vis=e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0;return [...document.querySelectorAll('input,button,select,a,[role=button],label,td,th')].filter(e=>vis(e)&&(/календар|сегодня|вчера|недел|месяц|год|дата|период|примен|выбрать|начало|конец|отмен|январ|декабр|date|calendar|range/i.test([e.innerText,e.className,e.name,e.placeholder,e.getAttribute('aria-label')].join(' '))||e.closest('[class*="datepicker"],[class*="daterange"],[class*="calendar"]'))).map(e=>({tag:e.tagName,text:(e.innerText||'').trim().slice(0,120),value:e.tagName==='INPUT'?e.value:undefined,name:e.name,id:e.id,cls:String(e.className).slice(0,180),type:e.type})).slice(0,160)}));
 await p.close();
 const b=await context.newPage();await b.goto(origin+'/fe/supplies?offset=0',{waitUntil:'domcontentloaded',timeout:60000});
 const tasks=await b.evaluate(async()=>{let offset=0;const matches=[],wanted=['TTN-0990355889','TTN-0987540861','ПЭ-43686','УТАГ0003589'];for(let i=0;i<8;i++){const r=await fetch('/api/front/supplies?offset='+offset,{credentials:'include'});if(!r.ok)break;const a=(await r.json()).data||[];if(!a.length)break;for(const s of a)for(const x of s.invoices||[])if(wanted.includes(x.number))matches.push({date:s.date,supplier:s.supplier?.name,invoice:x.number,link:x.link});offset+=a.length;if(matches.length>=4)break;}return matches;});
 for(const t of tasks){const u=new URL(t.link,origin);assert.equal(u.origin,origin);await b.goto('about:blank');await b.goto(u.href,{waitUntil:'domcontentloaded',timeout:60000});await b.waitForFunction(()=>[...document.querySelectorAll('h1,h2,h3,h4')].some(e=>/Накладная №/i.test(e.textContent)),undefined,{timeout:15000}).catch(()=>{});await b.waitForTimeout(500);
 const layout=()=>b.evaluate(()=>{const clean=x=>String(x??'').replace(/\s+/g,' ').trim(),vis=e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0;return {heading:[...document.querySelectorAll('h1,h2,h3,h4')].filter(vis).map(e=>clean(e.textContent)).slice(0,10),nav:[...document.querySelectorAll('a,button,[role=tab],li')].filter(e=>vis(e)&&/^(При[её]мка|Сопоставление|ЕГАИС|Позиции|Товары|Основное|Накладная)$/i.test(clean(e.innerText))).map(e=>({text:clean(e.innerText),tag:e.tagName,cls:String(e.className)})).slice(0,20),tables:[...document.querySelectorAll('table')].filter(vis).map(t=>({headers:[...t.querySelectorAll('th')].map(e=>clean(e.innerText)),count:t.querySelectorAll('tbody tr').length})),status:[...document.querySelectorAll('label,dt,dd')].filter(vis).map(e=>clean(e.innerText)).filter(s=>/статус|прием|приём|егаиc|егаис/i.test(s)).slice(0,20)}});
 emit('DOC_LAYOUT',{date:t.date,supplier:t.supplier,invoice:t.invoice,before:await layout()});
 const tab=b.getByText(/^При[её]мка$/i,{exact:true});if(await tab.count()===1){await tab.click({timeout:5000});await b.waitForTimeout(1000);emit('DOC_ACCEPTANCE_LAYOUT',{invoice:t.invoice,after:await layout()});}
 }
 }finally{await context.close();await browser.close();}
})().catch(e=>{console.error(String(e.message||e).slice(0,300));process.exit(1);});
