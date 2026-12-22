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
 // An explicit EGAIS alcohol type code is decisive, regardless of flavor
 // words such as "десертный", "шоколадный" or "кофе" in the product name.
 if(/(?:^|[^а-яa-z])код\s+вида\s+алкогольной\s+продукции\s*:\s*\d+(?=$|[^\d])/.test(n))return true;
 // A named liqueur is a beverage, not a dessert. Do not match adjectives
 // such as "ликерный" or food names such as "конфеты с ликером".
 const head=n.replace(/^[~!*+/\s]*(?:\d+(?:[.,]\d+)?\s*(?:л|мл)\s*)?/,'');
 if(/^ликер(?=$|[\s,("<«])/.test(head))return true;
 if(/(?:уксус|дрожжи|маринад|соус|конфет|шоколад|десерт|печенье|торт|пирожн|ароматизатор|экстракт|сыр|мороженое|приправа)/.test(n))return false;
 return /(?:^|[^а-яa-z])(?:вино|вина|водка|коньяк|виски|ром|текила|джин|пиво|сидр|шампанское|ликер|вермут|бренди|кальвадос|саке|настойка|наливка|абсент|алкогольная продукция|алкогольный напиток|винный напиток)(?=$|[^а-яa-z])/i.test(n);
}
// Exclude drinks explicitly confirmed by the user, and unmistakable household consumables.
function isJuice(name){
 const n=clean(name).replace(/^[~!*+/\s]*(?:\d+(?:[.,]\d+)?\s*(?:кг|гр|г|мл|л)\s*)?/,'');
 return /^(?:сок|соки|нектар)(?=$|[^а-яa-z])/.test(n)||/^(?:апельсиновый|яблочный|томатный|виноградный|грейпфрутовый|ананасовый|персиковый|гранатовый|мультифруктовый)\s+сок(?=$|[^а-яa-z])/.test(n);
}
function isHouseholdSupply(name){
 const n=clean(name).replace(/^[~!*+/\s]*(?:\d+(?:[.,]\d+)?\s*(?:шт|кг|гр|г|мл|л)\s*)?/,'');
 // Match explicit household goods, never the supplier or a bare food word
 // in a label (for example "ягодное мороженое" in an air freshener).
 return /^(?:бумажн[а-я]*\s+полотенц|салфетк|перчатк|пакет[а-я]*\s+мусорн|меш[окк][а-я]*\s+для мусор|моющ[а-я]*\s+средств|туалетн[а-я]*\s+бумаг)/.test(n)
  ||/^(?:бумага\s+(?:офисная|протирочная|туалетная|чековая)|лента\s+чековая|т\/б\s|газ\s+универсальный|освежител[ьяи]|пакет[а-я]*\s+вак(?:\.|\s|уум)|(?:ср-во|средство)\s+моющ|топливо\s+для\s+мармит|фонтан[- ]фейерверк)/.test(n)
  ||/^шпажки\s+<узелок\s+9\s*см>\s+100\s*шт\.(?=,|\s|$)/.test(n)
  ||/^пика\s+континентпак\s+узелок\s+9\s*см\s+бамбук(?=,|\s|$)/.test(n)
  ||/^миска\s+(?:с-\d+(?=\s|,|$)|одноразов)/.test(n)
  ||/^миска\s.*(?:^|[\s,(])(?:пп|пэт|полипропилен|одноразов[а-я]*)(?=$|[\s,/)])/.test(n);
}
function isNonFoodService(name){
 return /^(?:дезинсекция|дератизация)(?=$|[\s,])/.test(clean(name));
}
function isFoodRow(row){
 return !isAlcohol(row.name)&&!isJuice(row.name)&&!isHouseholdSupply(row.name)&&!isNonFoodService(row.name);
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
 const excludedAlcoholRows=detail.rows.filter(r=>isAlcohol(r.name)).length;
 const foodRows=detail.rows.filter(isFoodRow);
 return {alcoholOnly:false,detail,foodRows,excludedAlcoholRows,excludedOtherRows:detail.rows.length-foodRows.length-excludedAlcoholRows};
}
// Preserve the previously verified scope: dry peppercorns are a spice,
// not fresh produce. This does not change catalog or historical index inputs.
const isDryPepper=name=>/^перец (?:черный|белый)\s*\(горошек\)/i.test(clean(name));
module.exports={isEgaisRepresentation,isAlcohol,isAlcoholOnly,selectRegistry,lookupRegistryRow,readFoodActual,isDryPepper,isJuice,isHouseholdSupply,isNonFoodService,isFoodRow};

