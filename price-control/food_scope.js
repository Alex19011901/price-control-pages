'use strict';
// Food-only scope. An EGAIS representation is not an independent food receipt.
// The ordinary invoice linked to it can still contain real food rows.
const {readAcceptanceTable}=require('./accepted_invoice_rows');
const {readActual}=require('./actual_invoice_rows');
const clean=x=>String(x??'').toLowerCase().replace(/ё/g,'е').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
const isEgaisRepresentation=n=>/^ttn[-\s]/i.test(clean(n));
// Explicit beverage type, not a supplier blacklist. Avoid misclassifying
// food such as wine vinegar, beer yeast, cooking sauces and rum-flavoured food.
function isAlcohol(name){
 const n=clean(name);
 if(/(?:уксус|дрожжи|маринад|соус|конфет|шоколад|десерт|печенье|торт|пирожн|ароматизатор|экстракт|сыр|мороженое|приправа)/.test(n))return false;
 return /(?:^|[^а-яa-z])(?:вино|вина|водка|коньяк|виски|ром|текила|джин|пиво|сидр|шампанское|ликер|вермут|бренди|кальвадос|саке|настойка|наливка|абсент|алкогольная продукция|алкогольный напиток|винный напиток)(?=$|[^а-яa-z])/i.test(n);
}
function isAlcoholOnly(original,registryRow){
 return Boolean(registryRow?.egais)&&original.items.length>0&&original.items.every(r=>isAlcohol(r.name));
}
function selectRegistry(rows){return rows.filter(r=>!isEgaisRepresentation(r.number));}
function lookupRegistryRow(reconciliation,task,identity){
 const a=identity.id&&reconciliation.byId.get(identity.id),b=identity.inner&&reconciliation.byInner.get(identity.inner);
 if(a&&b&&a.id!==b.id)throw Error('REGISTRY_CONFLICTING_IDENTITIES');
 const row=a||b||(task.registryId&&reconciliation.byId.get(task.registryId));
 if(row&&task.registryId&&row.id!==task.registryId)throw Error('REGISTRY_SUPPLEMENT_ID_MISMATCH');
 return row||null;
}
async function readFoodActual(page,task,identity,reconciliation){
 const row=lookupRegistryRow(reconciliation,task,identity);
 // Read names solely to establish that a linked ordinary invoice has no food.
 // Do not use any quantities, sums or prices from the mapping table.
 if(row?.egais){
  const original=await page.evaluate(readAcceptanceTable);
  if(isAlcoholOnly(original,row))return {alcoholOnly:true,detail:{title:original.title},foodRows:[],excludedAlcoholRows:original.items.length};
 }
 const detail=await readActual(page,{allowEgaisDuplicateFact:Boolean(row?.egais)});
 const foodRows=detail.rows.filter(r=>!isAlcohol(r.name));
 return {alcoholOnly:false,detail,foodRows,excludedAlcoholRows:detail.rows.length-foodRows.length};
}
// Preserve the previously verified scope: dry peppercorns are a spice,
// not fresh produce. This does not change catalog or historical index inputs.
const isDryPepper=name=>/^перец (?:черный|белый)\s*\(горошек\)/i.test(clean(name));
module.exports={isEgaisRepresentation,isAlcohol,isAlcoholOnly,selectRegistry,lookupRegistryRow,readFoodActual,isDryPepper};
