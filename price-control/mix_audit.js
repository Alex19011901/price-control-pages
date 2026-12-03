'use strict';
// Check completeness of the two published-range receipt records. Log counts only.
const {chromium}=require('playwright');
const fs=require('node:fs');
const state=process.env.DOCSINBOX_STORAGE_STATE;
if(!state||!fs.existsSync(state))throw Error('AUDIT_AUTH_MISSING');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.MIX_CHROME_EXECUTABLE?{executablePath:process.env.MIX_CHROME_EXECUTABLE}:{})});
 try{
 const context=await browser.newContext({storageState:state});
 const seed=await context.newPage();
 await seed.goto('https://dxbx.ru/fe/supplies?offset=0',{waitUntil:'domcontentloaded',timeout:60000});
 const listing=await seed.evaluate(async({startIso,auditFrom})=>{
      const toIso=s=>{const m=String(s||'').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);return m?m[3]+'-'+m[2]+'-'+m[1]:'';};
      const out=[],pageKeys=new Set(),recentDates={};
      let offset=0,pages=0,shortPages=0,finished=false,olderBeforeRecent=0,oldSeen=false;
      let lastSignature=null,maxPageSize=0,tailProbes=0,uniqueSupplies=0;
      for(let pageNo=0;pageNo<1000;pageNo++){
        const response=await fetch('/api/front/supplies?offset='+offset,{credentials:'include'});
        if(!response.ok)throw new Error('MIX_SUPPLIES_HTTP_'+response.status);
        const json=await response.json(),rows=json.data;
        if(!Array.isArray(rows))throw Error('MIX_SUPPLIES_INVALID_SHAPE');
        if(!rows.length){finished=true;break;}
        const sig=JSON.stringify(rows.map(r=>[r.number,r.date,r.supplier?.name,(r.invoices||[]).map(i=>[i.number,i.publicId])]));
        if(pageKeys.has(sig)){
          // DocsInBox can repeat the last short page for several offsets.
          // Probe only an identical adjacent tail whose dates are all outside
          // this refresh. Require an actual empty page before publishing.
          const archivedTail=rows.every(r=>{const day=toIso(r.date);return day && day<startIso;});
          if(sig!==lastSignature || rows.length>=maxPageSize || !archivedTail || tailProbes>=64){
            throw Error('MIX_SUPPLIES_REPEATED_PAGE offset='+offset);
          }
          tailProbes++;offset++;continue;
        }
        if(tailProbes)throw Error('MIX_SUPPLIES_DATA_AFTER_REPEATED_TAIL offset='+offset);
        pageKeys.add(sig);lastSignature=sig;maxPageSize=Math.max(maxPageSize,rows.length);
        uniqueSupplies+=rows.length;pages++;if(rows.length<10)shortPages++;
        for(const row of rows){
          const day=toIso(row.date);
          if(!day)throw Error('MIX_SUPPLIES_INVALID_DATE');
          if(day<auditFrom)oldSeen=true;
          else{recentDates[day]=(recentDates[day]||0)+1;if(oldSeen)olderBeforeRecent++;}
          if(day>=startIso)out.push(row);
        }
        // Do not infer the final page from its length or stop just because
        // supply dates temporarily become older. Read until an empty page.
        offset+=rows.length;
      }
      if(!finished)throw Error('MIX_SUPPLIES_PAGINATION_LIMIT');
      return {supplies:out.map(s=>({date:s.date,supplier:String(s.supplier?.name||'').replace(/\s+/g,' ').trim()||'Не указан',
        number:s.number||'',invoices:(s.invoices||[]).map(i=>({number:i.number||'',link:i.link||'',publicId:i.publicId||''}))})),
        diagnostics:{pages,scannedSupplies:uniqueSupplies,shortPages,olderBeforeRecent,recentDates,tailProbes}};
    },{startIso:'2026-12-01',auditFrom:'2026-12-01'});
 const current=listing.supplies.filter(d=>/айш гарден/i.test(d.supplier)&&/^0[1-3]\.12\.2026$/.test(d.date));
 const results=[];
 for(const supply of current) for(const inv of supply.invoices){
  const u=new URL(inv.link,'https://dxbx.ru/');
  if(u.origin!=='https://dxbx.ru')throw Error('AUDIT_WRONG_ORIGIN');
  await seed.goto(u.href,{waitUntil:'domcontentloaded',timeout:60000});
  const tableSelector={timeout:15000};
  await seed.waitForFunction(()=>[...document.querySelectorAll('table')].some(t=>[...t.querySelectorAll('th')].some(h=>/Номенклатура/i.test(h.textContent))&&[...t.querySelectorAll('tr')].some(tr=>tr.querySelectorAll(':scope > td').length>=5)),undefined,tableSelector);
  const summary=await seed.evaluate(()=>{
    const clean=x=>String(x||'').trim();
    const t=[...document.querySelectorAll('table')].find(t=>{const h=[...t.querySelectorAll('th')].map(e=>clean(e.textContent));return h.includes('Сумма')&&h.includes('Кол.')&&h.some(x=>/Номенклатура/i.test(x));});
    if(!t)throw Error('AUDIT_TABLE_MISSING');
    const rows=[...t.querySelectorAll('tr')].map(tr=>[...tr.querySelectorAll(':scope > td')]).filter(c=>c.length>=5&&/^\d+$/.test(clean(c[0].textContent))&&clean(c[4].textContent));
    const version=Number((clean(document.querySelector('h1,h2')?.textContent).match(/\(вер\.(\d+)\)/i)||[])[1])||null;
    return {rows:rows.length,version};
  });
  if(!summary.rows)throw Error('AUDIT_EMPTY_INVOICE');
  const label=String(inv.number||supply.number);
  results.push({date:supply.date,match:label==='УТАГ0003506'?'dec2':label==='УТАГ0003524'?'dec3':'other',rows:summary.rows,version:summary.version});
 }
 console.log('AISH_ACTUAL_COVERAGE '+JSON.stringify({results,supplies:current.length}));
 }finally{await browser.close();}
})().catch(e=>{console.error(/^AUDIT_[A-Z0-9_]+$/.test(e?.message||'')?e.message:'AUDIT_FAILED');process.exitCode=1;});
