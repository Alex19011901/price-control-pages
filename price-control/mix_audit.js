'use strict';
// Read-only pagination check. Print aggregate diagnostics, never invoice rows or credentials.
const { chromium } = require('playwright');
const fs = require('node:fs');
const state = process.env.DOCSINBOX_STORAGE_STATE;
if (!state || !fs.existsSync(state)) throw Error('AUDIT_AUTH_MISSING');
(async () => {
  const browser = await chromium.launch({headless:true,
    ...(process.env.MIX_CHROME_EXECUTABLE ? {executablePath:process.env.MIX_CHROME_EXECUTABLE} : {})});
  try {
    const context = await browser.newContext({storageState:state});
    const page = await context.newPage();
    await page.goto('https://dxbx.ru/fe/supplies?offset=0',{waitUntil:'domcontentloaded',timeout:60000});
    const summary = await page.evaluate(async () => {
      if (location.origin !== 'https://dxbx.ru' || !location.pathname.startsWith('/fe/supplies')) throw Error('AUDIT_LOGIN_REQUIRED');
      const toIso = (value) => {
        const match = String(value || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
        return match ? match[3]+'-'+match[2]+'-'+match[1] : '';
      };
      const remember = new Map(), recent = {}, tails = [];
      const safeMeta = (j) => {
        const out = {};
        for (const [prefix, o] of [['',j],['meta.',j?.meta],['pagination.',j?.pagination],['meta.pagination.',j?.meta?.pagination]]) {
          for (const [k,v] of Object.entries(o || {})) {
            if (/^(total|count|totalCount|total_count|limit|offset|nextOffset|next_offset|hasMore|has_more|page|pages|pageSize|lastPage)$/i.test(k) &&
                (typeof v === 'boolean' || typeof v === 'number' || v === null)) out[prefix+k]=v;
          }
        }
        return out;
      };
      const get = async (offset) => {
        const r = await fetch('/api/front/supplies?offset='+offset,{credentials:'include',cache:'no-store'});
        if(!r.ok) throw Error('AUDIT_SUPPLIES_HTTP_'+r.status);
        const j = await r.json();
        if (!Array.isArray(j.data)) throw Error('AUDIT_INVALID_RESPONSE');
        const signature = JSON.stringify(j.data.map(x => [x.number,x.date,x.supplier?.name,(x.invoices||[]).map(i=>[i.number,i.publicId])]));
        return {rows:j.data,signature,meta:safeMeta(j)};
      };
      let offset=0, stop='limit', repeatAt=null, repeatsOffset=null;
      for(let n=0;n<400;n++) {
        const {rows,signature,meta} = await get(offset);
        const days=rows.map(x=>toIso(x.date)).filter(Boolean);
        if(n===0 || n%25===0) tails.push({offset,count:rows.length,min:[...days].sort()[0]||null,max:[...days].sort().at(-1)||null,meta});
        if(!rows.length){ stop='empty'; tails.push({offset,count:0,meta}); break; }
        if(remember.has(signature)) {
          stop='repeat'; repeatAt=offset; repeatsOffset=remember.get(signature);
          for(const probe of [offset,offset+rows.length,offset+50]) {
            const p = await get(probe);
            tails.push({offset:probe,count:p.rows.length,same:p.signature===signature,seenAt:remember.get(p.signature)??null,meta:p.meta});
          }
          break;
        }
        remember.set(signature,offset);
        for(const day of days) if(day>='2026-11-30' && day<='2026-12-03') recent[day]=(recent[day]||0)+1;
        offset+=rows.length;
      }
      return {stop,repeatAt,repeatsOffset,uniquePages:remember.size,tail:tails,recent};
    });
    console.log('DOCSINBOX_PAGINATION_DIAGNOSTIC '+JSON.stringify(summary));
  } finally { await browser.close(); }
})().catch(error=>{console.error(/^AUDIT_[A-Z0-9_]+$/.test(error?.message||'')?error.message:'AUDIT_FAILED');process.exitCode=1;});
