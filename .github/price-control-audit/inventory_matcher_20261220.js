'use strict';
// Candidate discovery only. This module never authorizes merges, exclusions,
// writes, or the statement that a stored invoice is row-complete.
const assert=require('node:assert/strict');
const clean=x=>String(x??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
const norm=x=>clean(x).toLowerCase().replace(/ё/g,'е');
const supplierName=x=>clean(x).replace(/\s+\(\d{10,12}(?:\s*\/[^)]*)?\)\s*$/,'').trim();
const aliasGroups={
 aish:['ооо айш гарден','айш гарден'],
 paradis:['ооо парадис экзотика','парадис экзотика'],
 interfood:['ооо интерфуд','интерфуд'],
 global:['ооо тд глобал фудс','ооо торговый дом глобал фудс','ооо торговый дом глобал фудс ***']
};
const aliases=new Map(Object.entries(aliasGroups).flatMap(([k,vs])=>vs.map(v=>[v,k])));
function supplierKey(s){
 const n=norm(supplierName(s)).replace(/[«»"]/g,'');
 return aliases.has(n)?'known:'+aliases.get(n):'exact:'+n;
}
function invoiceCandidateNumber(d){
 const n=clean(d.invoice??d.number);
 if(supplierKey(d.supplier)==='known:aish'){
  const m=n.match(/^(?:утаг)?0*(\d+)$/i);if(m)return m[1];
 }
 return n;
}
function dateIso(d){
 const s=clean(d.date??d.iso),m=s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
 return m?m[3]+'-'+m[2]+'-'+m[1]:/^\d{4}-\d{2}-\d{2}$/.test(s)?s:'';
}
function candidateKey(d){
 const date=dateIso(d);assert.ok(date,'INVALID_INVENTORY_DATE');
 return [date,supplierKey(d.supplier),invoiceCandidateNumber(d)].join('\0');
}
function inventoryReview(registry,saved,{from='2026-01-01',to='2026-12-20'}={}){
 const bySaved=new Map(),bySource=new Map();
 for(const d of saved){const k=candidateKey(d);if(!bySaved.has(k))bySaved.set(k,[]);bySaved.get(k).push(d);}
 const inRange=registry.filter(r=>dateIso(r)>=from&&dateIso(r)<=to);
 const annulled=inRange.filter(r=>norm(r.status)==='аннулирована');
 const egais=inRange.filter(r=>/^ttn[-\s]/i.test(clean(r.number??r.invoice)));
 const active=inRange.filter(r=>!annulled.includes(r)&&!egais.includes(r));
 for(const r of active){const k=candidateKey(r);if(!bySource.has(k))bySource.set(k,[]);bySource.get(k).push(r);}
 const present=[],missing=[],review=[];
 for(const [key,rows] of bySource){
  const stored=bySaved.get(key)||[],latest=Math.max(...rows.map(r=>Number(r.version)));
  const entry={key,date:rows[0].date,supplier:rows[0].supplier,invoice:rows[0].number,
   registry:rows.map(r=>({id:r.id,inner:r.inner,version:r.version,status:r.status,number:r.number,supplier:r.supplier,egais:r.egais})),
   saved:stored.map(d=>({source:d.source,supplier:d.supplier,invoice:d.invoice,version:d.version,rows:d.rows,latestSourceVersion:d.latestSourceVersion,receiptConfirmation:d.receiptConfirmation})),
   latestSourceVersion:latest,reasons:[]};
  if(!stored.length){entry.reasons.push('no_saved_candidate_key');missing.push(entry);continue;}
  const protectedEcor=rows[0].date==='04.12.2026'&&rows[0].number==='ЭКУТ-066963'
   &&stored.some(d=>d.receiptConfirmation==='accepted_v1_user_confirmed_2026-12-07'&&d.version===1&&d.latestSourceVersion===2);
  if(stored.some(d=>Number(d.version)<latest)&&!protectedEcor)entry.reasons.push('a_saved_section_has_older_version');
  if(new Set(stored.map(d=>d.version)).size>1&&!protectedEcor)entry.reasons.push('saved_sections_have_different_versions');
  const sameLatest=rows.filter(r=>Number(r.version)===latest);
  if(new Set(sameLatest.map(r=>r.id)).size>1)entry.reasons.push('multiple_registry_ids_for_same_candidate_key_and_latest_version');
  if(protectedEcor)entry.protectedUserConfirmedReceipt=true;
  (entry.reasons.length?review:present).push(entry);
 }
 return {bounds:{from,to},counts:{registry:inRange.length,activeRecords:active.length,annulled:annulled.length,egais:egais.length,
  presentCandidateGroups:present.length,missingCandidateGroups:missing.length,reviewCandidateGroups:review.length},
  missing,review,present,annulled,egais};
}
module.exports={clean,norm,supplierName,supplierKey,invoiceCandidateNumber,dateIso,candidateKey,inventoryReview};

