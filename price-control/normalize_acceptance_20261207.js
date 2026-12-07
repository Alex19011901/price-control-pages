'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {convertAudit}=require('./accepted_invoice_rows'),M=require('./mix_catalog');
const root=__dirname,read=n=>JSON.parse(fs.readFileSync(path.join(root,n),'utf8'));
const prior=read('import_20261204_07_source.json'),raw=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const first='2026-12-04',last='2026-12-07';
const norm=M.norm, canonical=(d)=>norm(d.supplier).includes('айш гарден')?String(d.number).toLowerCase().replace(/^утаг0*/,''):String(d.number);
const key=d=>[d.date,norm(d.supplier),canonical(d)].join('\0');
const rowSig=i=>JSON.stringify([i.name,i.unit,i.count,i.sum]);
const sortedSig=items=>items.map(rowSig).sort().join('\n');
const choose=(rows)=>rows.slice().sort((a,b)=>(b.version??-1)-(a.version??-1)||b.items.length-a.items.length||String(b.number).localeCompare(String(a.number),'ru'))[0];
const recent=raw.docs.filter(d=>M.iso(d.date)>=first&&M.iso(d.date)<=last);
const grouped=new Map();
for(const d of recent){const k=key(d),p=grouped.get(k)||[];p.push(d);grouped.set(k,p)}
const corrected=[],excluded=[],partial=[];
for(const old of prior.invoices){
 const variants=grouped.get(key(old))||[];assert.ok(variants.length,'MISSING_LIVE_RECEIPT:'+old.number);
 const d=choose(variants);
 assert.equal(sortedSig(d.items),sortedSig(old.items),'RECEIPT_CONTENT_CHANGED:'+old.number);
 const result=convertAudit(d);
 corrected.push({date:result.date,supplier:result.supplier,number:old.number,version:d.version,items:result.items});
 excluded.push(...result.excluded.map(i=>({...i,date:d.date,invoice:old.number,supplier:d.supplier})));
 partial.push(...result.partial.map(i=>({...i,date:d.date,invoice:old.number,supplier:d.supplier})));
}
assert.equal(corrected.length,8);
assert.ok(excluded.some(r=>r.date==='06.12.2026'&&r.name.includes('BIBERTALER')));
assert.ok(excluded.some(r=>r.date==='06.12.2026'&&r.name.includes('Матиас')));
const extra=recent.filter(d=>/айш гарден|парадис экзотика|метро кэш|айсберг|птк экор/i.test(d.supplier)&&!prior.invoices.some(o=>key(o)===key(d)));
assert.equal(extra.length,0,'NEW_FOOD_RECEIPTS_REQUIRE_SEPARATE_AUDIT');
const history=new Map();
for(const d of raw.docs.filter(d=>M.iso(d.date)<first&&norm(d.supplier).includes('айш гарден'))){
 const k=key(d),p=history.get(k)||[];p.push(d);history.set(k,p);
}
const cheese=[];
for(const variants of history.values()){
 const d=choose(variants);
 if(!d.items.some(i=>M.classify(i.name)?.id==='mozzarella_tropolini_2kg'))continue;
 const r=convertAudit(d);
 const items=r.items.filter(i=>M.classify(i.name)?.id==='mozzarella_tropolini_2kg');
 if(items.length)cheese.push({date:r.date,supplier:r.supplier,number:r.number,version:r.version,items});
}
const audit={...prior,generatedAt:raw.generatedAt,acceptanceVerified:true,acceptanceRunId:Number(process.env.GITHUB_RUN_ID||0),pagesScanned:raw.pagesScanned,allSuppliesScanned:raw.allSuppliesScanned,invoices:corrected,excluded,partial,cheeseHistory:cheese,cheeseHistoryAishDocuments:history.size};
fs.writeFileSync(path.join(root,'import_20261204_07_accepted.json'),JSON.stringify(audit,null,2)+'\n');
console.log('ACCEPTANCE_RESULT '+JSON.stringify({docs:corrected.map(d=>({date:d.date,invoice:d.number,items:d.items.length})),excluded,partial,cheese:cheese.map(d=>({date:d.date,invoice:d.number,items:d.items})),historyDocs:history.size}));
