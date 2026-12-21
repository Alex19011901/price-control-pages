'use strict';
// Diagnostic only. Only the six named historical invoice records are opened.
// No fallback parser, accepted-quantity inference, dashboard write or publication.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const pc=process.env.PRICE_CONTROL_DIR||path.resolve(__dirname,'../../price-control');
const R=require(path.join(pc,'invoice_registry')),F=require(path.join(pc,'food_scope'));
const M=require(path.join(pc,'mix_catalog')),P=require(path.join(pc,'produce-core'));
const {readAcceptanceTable}=require(path.join(pc,'accepted_invoice_rows'));
const IDS=['67271550','67223269','65946476','64737813','64632263','64272448'];
const source=JSON.parse(fs.readFileSync(process.env.SOURCE_INVENTORY_FILE||'/tmp/source-inventory/price-control-range-actual.json','utf8'));
const missing=JSON.parse(fs.readFileSync(process.env.MISSING_AUDIT_FILE||'/tmp/missing-source/missing-audit.json','utf8'));
const output=process.env.AUDIT_RESULT_FILE||'/tmp/six-diagnostic/targeted-six-diagnostic.json';
const safeError=e=>String(e?.message||e).split('\n')[0].slice(0,250);
assert.equal(source.registry.complete,true);assert.equal(missing.mode,'missing');
const failedIds=[...new Set(missing.errors.map(e=>String(e.registryId||e.diagnostic?.identity?.id||'')))].sort();
assert.deepEqual(failedIds,IDS.slice().sort(),'EXPECTED_SIX_SOURCE_ERRORS_CHANGED');
const byId=new Map(source.registryInventory.map(r=>[String(r.id),r]));
const lookup={byId,byInner:new Map(source.registryInventory.map(r=>[r.inner,r]))};
const selected=IDS.map(id=>{const r=byId.get(id);assert.ok(r&&r.iso>='2026-01-01'&&r.iso<='2026-12-20'&&!/^TTN[-\s]/i.test(r.number));return r;});
// Read only visible invoice headings and visible table cells. Do not collect
// cookies, storage, requests, form data, hidden/password inputs or body HTML.
function visibleInvoiceTables(){
 const clean=v=>String(v??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
 const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden';};
 const headings=[...document.querySelectorAll('h1,h2,h3,h4')].filter(e=>visible(e)&&/Накладная №/i.test(clean(e.innerText))).map(e=>clean(e.innerText));
 const tables=[...document.querySelectorAll('table')].filter(visible).map((table,index)=>({
  index,headers:[...table.querySelectorAll('th')].filter(visible).map(e=>clean(e.innerText)),
  rows:[...table.querySelectorAll('tr')].filter(visible).map(tr=>[...tr.querySelectorAll(':scope > th,:scope > td')].filter(visible).map(cell=>({
   tag:cell.tagName,colSpan:cell.colSpan,rowSpan:cell.rowSpan,text:clean(cell.innerText),
   inputs:[...cell.querySelectorAll('input:not([type=password]):not([type=hidden])')].filter(e=>visible(e)&&!/pass|token|secret|csrf|auth/i.test(String(e.name||'')+' '+String(e.id||''))).map(e=>({type:e.type,value:e.value,checked:['checkbox','radio'].includes(e.type)?e.checked:undefined,readOnly:e.readOnly,disabled:e.disabled}))
  }))).filter(row=>row.length)
 }));
 const tabs=[...document.querySelectorAll('a,button,[role=tab]')].filter(e=>visible(e)&&/^При[её]мка$/i.test(clean(e.innerText))).map(e=>({tag:e.tagName,text:clean(e.innerText),role:e.getAttribute('role'),selected:e.getAttribute('aria-selected')}));
 return {headings,tabs,tables};
}
const result={schema:'price-control-six-table-diagnostic-v1',sourceInventoryRunId:50765345345,missingAuditRunId:50766951165,sourceCommit:process.env.GITHUB_SHA||null,startedAt:new Date().toISOString(),ids:IDS,records:[],errors:[],allowsPublication:false,quantityFallbackUsed:false};
fs.mkdirSync(path.dirname(output),{recursive:true});
function save(){result.updatedAt=new Date().toISOString();fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');}
async function main(){
 const browser=await chromium.launch({headless:true,...(process.env.MIX_CHROME_EXECUTABLE?{executablePath:process.env.MIX_CHROME_EXECUTABLE}:{})});
 const context=await browser.newContext({storageState:process.env.DOCSINBOX_STORAGE_STATE});
 let next=0;save();
 async function worker(){
  const page=await context.newPage();
  try{while(true){const pos=next++;if(pos>=selected.length)break;const row=selected[pos];
   const task={registryId:row.id,supply:{date:row.date,supplier:row.supplier,number:row.number},invoice:{number:row.number,publicId:'registry:'+row.id,link:'https://dxbx.ru/index#app/edit/invoice/'+row.id}};
   const item={registry:row,capturedAt:new Date().toISOString(),identity:null,mappingIdentity:null,scopeNames:null,standardReader:{success:false},afterAcceptanceClick:null};
   try{
    await R.openRegistryReceipt(page,task);
    const identity=await R.readIdentity(page);assert.equal(String(identity.id),String(row.id),'WRONG_INVOICE_ID');item.identity=identity;
    const original=await page.evaluate(readAcceptanceTable);
    assert.ok(original.title.includes(row.number)&&original.title.includes('от '+row.date),'WRONG_INVOICE_HEADING');
    assert.equal(Number(original.title.match(/\(вер\.\s*(\d+)\)/i)?.[1]),row.version,'WRONG_INVOICE_VERSION');
    item.mappingIdentity={title:original.title,items:original.items};
    item.scopeNames=original.items.map(r=>({line:r.line,name:r.name,unit:r.unit,mix:M.classify(r.name)?.id??null,produce:F.isDryPepper(r.name)?null:(P.classify(r.name)?.id??null),alcohol:F.isAlcohol(r.name),juice:F.isJuice(r.name),household:F.isHouseholdSupply(r.name)}));
    try{
     const approved=await F.readFoodActual(page,task,identity,lookup);
     item.standardReader={success:true,alcoholOnly:approved.alcoholOnly,detail:approved.detail,foodRows:approved.foodRows};
    }catch(e){item.standardReader={success:false,error:safeError(e)};}
    item.afterStandardReader=await page.evaluate(visibleInvoiceTables);
    if(!item.standardReader.success){
     const tab=page.getByText(/^При[её]мка$/i,{exact:true});item.acceptanceTabCount=await tab.count();
     if(item.acceptanceTabCount===1){
      try{await tab.click({timeout:10000});await page.waitForTimeout(1000);item.diagnosticAcceptanceClick='clicked';}
      catch(e){item.diagnosticAcceptanceClick={error:safeError(e)};}
     }
     item.afterAcceptanceClick=await page.evaluate(visibleInvoiceTables);
    }
    item.finishedAt=new Date().toISOString();result.records.push(item);
    console.log('SIX_DIAGNOSTIC_RECORD '+JSON.stringify({id:row.id,date:row.date,invoice:row.number,mappingRows:original.items.length,standardSuccess:item.standardReader.success,standardError:item.standardReader.error||null,catalogNames:item.scopeNames.filter(r=>r.mix||r.produce).length,headers:(item.afterAcceptanceClick||item.afterStandardReader).tables.map(t=>t.headers)}));
   }catch(e){
    item.error=safeError(e);try{item.visibleOnError=await page.evaluate(visibleInvoiceTables);}catch{}
    result.records.push(item);result.errors.push({id:row.id,error:item.error});
    console.log('SIX_DIAGNOSTIC_ERROR '+JSON.stringify({id:row.id,error:item.error}));
   }
   save();
  }}finally{await page.close();}
 }
 try{await Promise.all([worker(),worker()]);}
 finally{await context.close();await browser.close();}
 result.finishedAt=new Date().toISOString();result.summary={expected:6,captured:result.records.length,diagnosticErrors:result.errors.length,standardAccepted:result.records.filter(r=>r.standardReader.success).length,standardUnresolved:result.records.filter(r=>!r.standardReader.success).length,catalogCandidateNames:result.records.reduce((n,r)=>n+(r.scopeNames||[]).filter(x=>x.mix||x.produce).length,0),allowsPublication:false};
 assert.equal(result.records.length,6,'SIX_DIAGNOSTIC_COVERAGE_INCOMPLETE');save();console.log('SIX_DIAGNOSTIC_COMPLETE '+JSON.stringify(result.summary));
}
main().catch(e=>{result.fatal=safeError(e);save();console.error('SIX_DIAGNOSTIC_FATAL '+result.fatal);process.exitCode=1;});
