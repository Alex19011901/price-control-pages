'use strict';
// Check completeness of the two published-range receipt records. Log counts only.
const {chromium}=require('playwright');
const fs=require('node:fs');
const crypto=require('node:crypto');
const publicKey="-----BEGIN PUBLIC KEY-----\nMIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAkg7sI/cHFxVUM8az9bMk\nA/lmWr+mKMKuuv/jDJulHMuNCyN/o+oIIl3KOs0rQdJVcib/u6BtTV6seSBYGuho\nkMjvSw6dNptzClC9QOGT6xenLqFrWPG5T8jK8Ymyym2p8FUxFU/C6zpA4ba1dh/1\nEbJh/doq4RAUgs+bRSe9+OgbT9ZgX9fIZ63MIIpuZmIlygSZp1Zk4tX8Ouv33XeW\ncAetgbJCSwx7sCceB9n8nUiyaPxL8KXyKMLbfoYTUAF8UvyYeeDnkBWniljlfsqj\n3EBB1aDPMVNhvAP9m/FkV1eIpBO7vbZ3WXISJaRI9qFpCbZr6PpLS2MbxjSoouNt\njGQtHDtE+F1wzkImnVORO8Z29vDTzFu1c0YAZ+sIhQiEcFFQx8yF3IJmpIdoQx03\nJ5wGdSFCTc9UkOxy4x9FUMuT1qhjDx1nI3FvjRSyCOKB9aNkgCnzqj5BzX1jjXsQ\npStCxeuHzKyQ0yceLDWFvKg5y08Mb0UgWTUd4w8feBUXAgMBAAE=\n-----END PUBLIC KEY-----";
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
    const num=x=>Number(clean(x).replace(/\u00a0|\s/g,'').replace(',','.'));
    const items=rows.map(c=>({line:num(c[0].textContent),sum:num(c[1].textContent),qty:num(c[2].textContent),unit:clean(c[3].textContent),name:clean(c[4].textContent)}));
    if(items.some(r=>!Number.isFinite(r.sum)||!Number.isFinite(r.qty)||r.qty<=0||!r.unit))throw Error('AUDIT_INVALID_LINE');
    return {rows:rows.length,version,items};
  });
  if(!summary.rows)throw Error('AUDIT_EMPTY_INVOICE');
  const label=String(inv.number||supply.number);
  results.push({date:supply.date,invoice:label,supplier:supply.supplier,version:summary.version,items:summary.items});
 }
 const key=crypto.randomBytes(32), iv=crypto.randomBytes(12);
 const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 const selection={from:'2026-12-01',to:'2026-12-03',supplier:'Aish Garden',documents:results};
 const data=Buffer.concat([cipher.update(JSON.stringify(selection),'utf8'),cipher.final()]);
 const blob={key:crypto.publicEncrypt({key:publicKey,oaepHash:'sha256',padding:crypto.constants.RSA_PKCS1_OAEP_PADDING},key).toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')};
 fs.writeFileSync('/tmp/price-control-receipts.encrypted.json',JSON.stringify(blob),{mode:0o600});
 console.log('AISH_ENCRYPTED_EXPORT_READY documents='+results.length);
 }finally{await browser.close();}
})().catch(e=>{console.error(/^AUDIT_[A-Z0-9_]+$/.test(e?.message||'')?e.message:'AUDIT_FAILED');process.exitCode=1;});
