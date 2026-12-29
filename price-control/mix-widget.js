(function(){
'use strict';
const ReceiptPresentation=typeof module==='object'&&module.exports?require('./receipt-presentation'):window.ReceiptPresentation;
const URL='./mix_data.json', NS='http://www.w3.org/2000/svg', MAX=5;
let state=null;
const id=k=>document.getElementById(k);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(v,n=2)=>v==null||!Number.isFinite(Number(v))?'—':Number(v).toLocaleString('ru-RU',{maximumFractionDigits:n});
const svg=(tag,attrs={},value)=>{const x=document.createElementNS(NS,tag);Object.entries(attrs).forEach(([k,v])=>x.setAttribute(k,String(v)));if(value!=null)x.textContent=String(value);return x};

const DUCK_SKIN_IDS=new Set(['duck_fillet_oz500','duck_fillet_oz400','duck_fillet_myasko','duck_fillet_china']);
// Size-specific Mix table display only; raw receipts and index remain untouched.
const OLIVE_PRODUCT_IDS=new Set(['black_olives','green_olives']);
const OLIVE_GROUP_IDS=new Set(['olives_black','olives_green']);
const OLIVE_VIEW_GROUPS=[
 {id:'olives_850',label:'Оливки 850 г'},
 {id:'black_olives_820',label:'Маслины 820 г'},
 {id:'olives_300',label:'Оливки 300 г'},
 {id:'black_olives_300',label:'Маслины 300 г'}
];
function exactOliveSize(name,grams){
 const s=String(name||'').toLowerCase().replace(/ё/g,'е');
 return new RegExp('(?:^|[^\\d])'+grams+'\\s*г(?:р(?:амм)?)?(?=$|[^а-яa-z])').test(s);
}
function oliveTableProducts(all){
 const receipts=all.filter(p=>OLIVE_PRODUCT_IDS.has(p.id)).flatMap(p=>p.deliveries);
 const byDate=(a,b)=>b.dateIso.localeCompare(a.dateIso)||
   a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru');
 const cans=(productId,grams)=>all.filter(p=>p.id===productId).flatMap(p=>p.deliveries)
   .filter(r=>exactOliveSize(r.name,grams))
   .map(r=>({...r,displayFact:r.fact,displayUnit:'банка'})).sort(byDate);
 const smallCans=id=>all.filter(p=>p.id===id).flatMap(p=>p.deliveries)
   .filter(r=>{
     const n=String(r.name||'').toLowerCase();
     const small=exactOliveSize(n,300)||exactOliveSize(n,280)||/(?:^|[^\d])300\s*мл(?=$|[^а-яa-z])/.test(n);
     const big=/(?:^|[^\d])(?:820|850|900|950|1750|3000|3100)\s*(?:г(?:р)?|мл)|(?:^|[^\d])(?:[1-9](?:[.,]\d+)?)\s*кг/.test(n);
     return small&&!big;
   })
   .map(r=>({...r,displayFact:r.fact,displayUnit:'шт'})).sort(byDate);
 return [
  {id:'olive_850_view',label:'Оливки 850 г',group:'olives_850',deliveries:cans('green_olives',850)},
  {id:'black_olive_820_view',label:'Маслины 820 г',group:'black_olives_820',deliveries:cans('black_olives',820)},
  {id:'olive_300_view',label:'Оливки 300 г',group:'olives_300',deliveries:smallCans('green_olives')},
  {id:'black_olive_300_view',label:'Маслины 300 г',group:'black_olives_300',deliveries:smallCans('black_olives')}
 ];
}
function duckSkinOther(row){
 const name=String(row.name||'').toLowerCase().replace(/ё/g,'е');
 return !/(?:без\s+кожи|б\/к)/.test(name)&&/(?:на\s+коже|с\s+кожей|н\/к)/.test(name);
}
// Combine only the visible purchase-history rows, preserving exact SKU indexing.
function isChickenThigh(row){const n=String(row.name||'').toLowerCase().replace(/ё/g,'е');return /(?:куриц|курин|цыплен|бройлер|(?:^|[^\p{L}])кур[аы](?=$|[^\p{L}])).{0,100}бедр|бедр.{0,100}(?:куриц|курин|цыплен|бройлер|кур[аы](?=$|[^\p{L}]))/u.test(n)&&!/индюш|индейк|утк|утин|свин|говяж|окороч|крыл|грудк|наг[г]?ет|сосиск|ассорти|набор/.test(n);}
function thighDisplay(row){return row.indexUnit==='кг'&&row.indexQty>0?{...row,displayFact:Math.round((row.sum/row.indexQty+Number.EPSILON)*100)/100,displayUnit:'кг'}:row;}
function tableProducts(){
 const all=state.products;
 const chicken=all.find(p=>p.id==='chicken_fillet');
 const thigh=all.find(p=>p.id==='chicken_thigh');
 const thighRows=[...(thigh?.deliveries||[]),...(chicken?.deliveries||[]).filter(isChickenThigh)].map(thighDisplay).sort((a,b)=>b.dateIso.localeCompare(a.dateIso)||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
 const oliveProducts=oliveTableProducts(all);
 const other=all.find(p=>p.id==='duck_fillet_other');
 const duck=all.filter(p=>DUCK_SKIN_IDS.has(p.id));
 const history=duck.flatMap(p=>p.deliveries)
   .concat(other?other.deliveries.filter(duckSkinOther):[])
   .sort((a,b)=>b.dateIso.localeCompare(a.dateIso)||a.supplier.localeCompare(b.supplier,'ru')||a.invoice.localeCompare(b.invoice,'ru'));
 let inserted=false;
 return all.flatMap(p=>{
   if(DUCK_SKIN_IDS.has(p.id)){
     if(inserted)return [];
     inserted=true;
     return [{id:'duck_fillet_skin',label:'Филе утки на коже',group:p.group,
       deliveries:history,searchLabels:duck.map(x=>x.label).join(' ')}];
   }
   if(p.id==='duck_fillet_other'){
     const remaining=p.deliveries.filter(row=>!duckSkinOther(row));
     return remaining.length?[{...p,deliveries:remaining}]:[];
   }
   if(thigh&&p.id==='chicken_fillet'){const deliveries=p.deliveries.filter(r=>!isChickenThigh(r));return [{...p,deliveries,count:deliveries.length}];}
   if(p.id==='chicken_thigh')return [{...p,deliveries:thighRows,count:thighRows.length}];
   if(p.id==='black_olives')return oliveProducts;
   if(p.id==='green_olives')return [];
   if(p.id==='cube_sugar'){
     // Display only the user-selected ARO sugar SKU, never mixing brands
     // or their separate pack sizes in the visible purchase history.
     // All original DocsInBox receipts and the exact-SKU index are preserved.
     const aro=p.deliveries.filter(r=>/\bARO\b/i.test(String(r.name||'')));
     return [{...p,label:'Сахар кусковой ARO',deliveries:aro,count:aro.length}];
   }
   return [p];
 });
}
// Box prices are comparable per kg only when the box's exact weight is printed.
function boxWeightKg(row){
 const u=String(row.unit||'').toLowerCase().replace(/ё/g,'е').replace(/\./g,'').trim();
 if(!['кор','короб','коробка','коробки','ящик'].includes(u))return null;
 const name=String(row.name||'').toLowerCase().replace(/ё/g,'е').replace(/\u00a0/g,' ');
 const matches=[...name.matchAll(/(\d+(?:[.,]\d+)?)\s*кг\s*\/\s*(?:кор(?:обк[ауеи])?|монолит|ящик)(?=$|[^а-яa-z])/g)];
 if(matches.length!==1)return null;
 const weight=Number(matches[0][1].replace(',','.'));
 return Number.isFinite(weight)&&weight>0?weight:null;
}
// This exact Metro SKU declares a 150 g pack in the acceptance row.
// Convert its visible price only; receipt quantities, sums and index stay intact.
function metroPistachio150g(row){
 const name=String(row.name||'').replace(/\s+/g,' ').trim().toUpperCase();
 const supplier=String(row.supplier||'').replace(/\s+/g,' ').trim().toUpperCase();
 const unit=String(row.unit||'').replace(/\./g,'').trim().toLowerCase();
 if(row.productId!=='pistachio_peeled'||
    name!=='150Г ЯДРО ФИСТАШКИ METRO CHEF ОЧИЩЕННОЕ,ШТ (249710)'||
    supplier!=='ТЦ№ 19, ООО "МЕТРО КЭШ ЭНД КЕРРИ"'||unit!=='шт'||
    !Number.isFinite(row.qty)||row.qty<=0||!Number.isFinite(row.sum)||row.sum<0)return null;
 return {fact:row.sum/(row.qty*0.15),unit:'кг',boxKg:null,
   packFact:row.sum/row.qty,packGrams:150};
}
function visiblePrice(row){
 const pistachio=metroPistachio150g(row);if(pistachio)return pistachio;
 const pack=ReceiptPresentation.kgPackIdentity(row.name,row.unit,row.supplier);
 if(pack&&Number.isFinite(Number(row.qty))&&Number(row.qty)>0&&row.sum!=null&&Number.isFinite(Number(row.sum))&&Number(row.sum)>=0)
   return {fact:Number(row.sum)/(Number(row.qty)*pack.factor),unit:pack.unit,boxKg:null,
     packFact:Number(row.sum)/Number(row.qty),packGrams:pack.packGrams};
 // Display all frozen-pea purchases per kg using the already verified index
 // weight; preserve the source receipt, confirmed packaging and index.
 if(row.productId==='frozen_peas'&&row.indexUnit==='кг'&&Number(row.indexQty)>0&&row.sum!=null&&Number.isFinite(Number(row.sum)))
   return {fact:Number(row.sum)/Number(row.indexQty),unit:'кг',boxKg:null};
 const weight=boxWeightKg(row),sum=Number(row.sum),qty=Number(row.qty);
 if(weight&&Number.isFinite(sum)&&qty>0)
   return {fact:sum/(qty*weight),unit:'кг',boxKg:weight};
 return {fact:row.displayFact==null?row.fact:row.displayFact,
   unit:row.displayUnit||row.unit,boxKg:null};
}
function install(){
 if(id('mixCard'))return;
 const style=document.createElement('style');style.id='mixStyles';
 style.textContent=[
 '.mix-card,.mix-index-card{margin-top:12px;padding:14px;min-width:0}',
 '.mix-title{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap}',
 '.mix-title h2{font-size:17px;font-weight:800;margin:0;color:var(--text)}',
 '.mix-muted,.mix-note{font-size:11px;color:var(--muted);line-height:1.45}',
 '.mix-note{margin-top:9px}.mix-meta{margin-top:7px;font-size:12px;color:var(--muted)}',
 '.mix-tools{display:flex;gap:10px;flex-wrap:wrap;margin:12px 0}',
 '.mix-tools label{display:flex;flex-direction:column;gap:5px;font-size:11px;color:var(--muted)}',
 '.mix-tools select,.mix-tools input{border:1px solid var(--line2);border-radius:8px;background:#0d1825;color:var(--text);padding:7px 9px;min-width:150px;font:inherit}',
 '.mix-table-scroll{overflow-x:auto;border:1px solid var(--line2);border-radius:10px}',
 '.mix-table{width:100%;min-width:1080px;border-collapse:collapse;table-layout:fixed;font-size:11px}',
 '.mix-table th,.mix-table td{text-align:right;vertical-align:top;padding:8px;border-bottom:1px solid var(--line2)}',
 '.mix-table th{background:#101b2a;color:#aebdd0;font-weight:700}',
 '.mix-table td:first-child,.mix-table th:first-child{text-align:left;width:220px}',
 '.mix-group-row td{background:#182838;color:#dce8f5;font-weight:800;text-align:left!important}',
 '.mix-prod{font-weight:700}.mix-price{font-weight:700}',
 '.mix-pack{font-size:10px;color:var(--muted);line-height:1.35;margin-top:3px}',
 '.mix-date,.mix-supplier{font-size:10px;color:var(--muted)}',
 '.mix-date.mix-date-today,.mix-date.mix-date-yesterday,.mix-date.mix-date-before-yesterday{display:inline-block;padding:2px 5px;border-radius:4px;font-weight:800}',
 '.mix-date.mix-date-today{background:#2bd673;color:#082016}',
 '.mix-date.mix-date-yesterday{background:#ffd24c;color:#302100}',
 '.mix-date.mix-date-before-yesterday{background:#9254ef;color:#fff}',
 '.mix-supplier{display:block;text-overflow:ellipsis;overflow:hidden;white-space:nowrap;margin-top:3px;max-width:135px;color:#aebdd0}',
 '.mix-empty{color:var(--muted)}',
 '.mix-stats{display:flex;gap:28px;flex-wrap:wrap;margin:10px 0}',
 '.mix-stats span{display:flex;flex-direction:column;gap:2px;font-size:11px;color:var(--muted)}',
 '.mix-stats b{font-size:20px;color:var(--text)}',
 '.mix-graph-frame{background:#0d1825;border:1px solid var(--line2);border-radius:10px;padding:9px}',
 '.mix-graph-frame svg{display:block;width:100%;height:auto;max-height:278px}',
 '.mix-axis{font-size:10px;fill:#9fb0c5}.mix-grid{stroke:#314155;stroke-width:1;stroke-dasharray:3 4}',
 '.mix-path{fill:none;stroke:#a38bff;stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round}',
 '.mix-dot{fill:#a38bff;stroke:#0d1825;stroke-width:1.4}',
 '@media(max-width:700px){.mix-card,.mix-index-card{padding:10px}.mix-tools label{min-width:130px;flex:1}.mix-tools select{width:100%}}'
 ].join('\n');
 document.head.appendChild(style);
 const anchor=id('purchaseHistoryCard')||document.querySelector('.table-card');
 if(!anchor)return;
 const a=document.createElement('section');a.id='mixCard';a.className='card mix-card';
 a.innerHTML=
 '<div class="mix-title"><h2>Виджет Микс</h2><span class="mix-muted" id="mixUpdated">Загрузка DocsInBox…</span></div>'+
 '<div id="mixMeta" class="mix-meta">Закупки выбранных товаров от всех поставщиков</div>'+
 '<div class="mix-tools"><label>Категория<select id="mixGroup"><option value="">Все категории</option></select></label>'+
 '<label>Поставщик<select id="mixSupplier"><option value="">Все поставщики</option></select></label>'+
 '<label>Название<input id="mixSearch" placeholder="Поиск товара" type="search"></label></div>'+
 '<div class="mix-table-scroll"><table class="mix-table"><thead><tr>'+
 '<th>Товар</th><th>Последняя закупка</th><th>Пред. 1</th><th>Пред. 2</th><th>Пред. 3</th><th>Пред. 4</th><th>Пред. 5</th>'+
 '</tr></thead><tbody id="mixRows"><tr><td colspan="7">Загрузка истории…</td></tr></tbody></table></div>'+
 '<div class="mix-note">История закупок DocsInBox по всем поставщикам. В каждом столбце дата, фактическая цена и поставщик; номер накладной и полное название видны при наведении. Несколько строк одного товара в одной накладной объединяются по сумме и количеству только для отображения истории; индекс использует отдельные фактические цены за единицу без взвешивания. Яйца показываются по цене за 1 шт; креветки и коробки с указанным весом — за 1 кг. Для подтверждённых упаковок кальмара, бри, сливок 33%, грецкого ореха, наггетсов, крыльев, прошутто и сладкого горошка показана цена за кг; рядом — цена и вес упаковки. Варианты филе утки на коже собраны в одну строку. В остальных случаях сохраняется единица накладной. Сахар ARO кусковой и кристаллический показаны отдельно, цена за 1 кг. Кристаллический сахар, мёд, свиная шея и отдельная строка куриного бедра добавлены в историю закупок без изменения индекса. Цены по этим позициям показываются за кг, когда вес подтверждён накладной. Оливки 850 г и маслины 820 г показаны отдельно (цена за банку); оливки 300 г — за штуку. Фасовки другого веса здесь не показываются. Прочие продукты с 12.12.2026 показываются отдельно, по точной номенклатуре, поставщику и единице накладной, без включения в индекс.</div>';
 const b=document.createElement('section');b.id='mixIndexCard';b.className='card mix-index-card';
 b.innerHTML=
 '<div class="mix-title"><h2>Индекс Микс</h2><span class="mix-muted">База 100</span></div>'+
 '<div class="mix-stats"><span>Индекс сейчас<b id="mixIndexValue">—</b></span>'+
 '<span>Товаров с ценой<b id="mixIndexCoverage">—</b></span>'+
 '<span>Начало<b id="mixIndexStart">—</b></span></div>'+
 '<div class="mix-graph-frame"><svg id="mixGraph" viewBox="0 0 920 260" role="img" aria-label="Кривая изменения индекса Микс"></svg></div>'+
 '<div class="mix-note">Ежедневный цепной индекс с базой 100. Цена одинаковой номенклатуры за день — простое среднее фактических цен за единицу по строкам закупок. Количество и сумма закупок не используются как веса. Сравнение с последней доступной ценой той же номенклатуры у того же поставщика в сопоставимой единице. Разные марки, сорта, упаковки и поставщики друг с другом не сравниваются. Равный вес товарных групп, внутри группы — геометрическое среднее изменений сопоставимых номенклатур. Без повторной закупки вклад группы равен нулю, новые позиции не создают искусственного скачка. Фильтры таблицы на индекс не влияют.</div>';
 anchor.insertAdjacentElement('afterend',a);a.insertAdjacentElement('afterend',b);
 for(const k of ['mixGroup','mixSupplier','mixSearch'])id(k).addEventListener(k==='mixSearch'?'input':'change',renderTable);
}
// Dates are highlighted only in the Last Purchase column, based on Moscow's current date.
function moscowTodayIso(){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const get=kind=>parts.find(p=>p.type===kind)?.value;
 return get('year')+'-'+get('month')+'-'+get('day');
}
function recentDateClass(iso,today){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(String(iso||'')))return '';
 const dayDiff=Math.round((Date.parse(today+'T00:00:00Z')-Date.parse(iso+'T00:00:00Z'))/86400000);
 return dayDiff===0?'mix-date-today':dayDiff===1?'mix-date-yesterday':dayDiff===2?'mix-date-before-yesterday':'';
}
function cell(row,isLatest=false,today=''){
 if(!row)return '<td class="mix-empty">—</td>';
 const shown=visiblePrice(row);
 const priceText=shown.packGrams!=null?Number(shown.fact).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2}):fmt(shown.fact);
 const info=shown.packGrams!=null?'Фасовка: '+fmt(shown.packGrams)+' г · Цена за упаковку: '+fmt(shown.packFact)+' ₽/уп. · Цена за кг: '+fmt(shown.fact)+' ₽':
   shown.boxKg!=null?'Вес коробки: '+fmt(shown.boxKg)+' кг · Цена за кг: '+fmt(shown.fact)+' ₽':
   row.displayFact!=null?'Цена за '+shown.unit+': '+fmt(shown.fact)+' ₽':'';
 const title=[row.date,row.supplier,row.invoice,row.name,
   'В накладной: '+row.qty+' '+row.unit+' на '+fmt(row.sum)+' ₽',
   row.displayPack?'Подтверждено: '+row.displayPack:null,info].filter(Boolean).join(' · ');
 const dateClass=isLatest?recentDateClass(row.dateIso,today):'';
 return '<td title="'+esc(title)+'"><span class="mix-date'+(dateClass?' '+dateClass:'')+'">'+esc(row.date.slice(0,5))+'</span>'+
 '<div class="mix-price">'+priceText+' ₽/'+esc(shown.unit)+'</div>'+
 (shown.packGrams!=null?'<div class="mix-pack">'+fmt(shown.packFact)+' ₽/уп. · '+fmt(shown.packGrams)+' г</div>':'')+
 '<span class="mix-supplier">'+esc(row.supplier)+'</span></td>';
}
function renderTable(){
 if(!state)return;
 const gsel=id('mixGroup').value,ssel=id('mixSupplier').value,query=id('mixSearch').value.toLowerCase().replace(/ё/g,'е').trim();
 const today=moscowTodayIso();
 let html='',found=0;
 for(const group of state.groups){
  if(gsel&&group.id!==gsel)continue;
  const products=tableProducts().filter(p=>p.group===group.id&&[p.label,p.searchLabels||''].join(' ').toLowerCase().replace(/ё/g,'е').includes(query));
  if(!products.length)continue;
  html+='<tr class="mix-group-row"><td colspan="7">'+esc(group.label)+'</td></tr>';
  for(const p of products){
   const entries=p.deliveries.filter(r=>!ssel||r.supplier===ssel);
   html+='<tr><td><div class="mix-prod">'+esc(p.label)+'</div><div class="mix-date">'+entries.length+' поставок</div></td>';
   for(let i=0;i<=MAX;i++)html+=cell(entries[i],i===0,today);
   html+='</tr>';found++;
  }
 }
 id('mixRows').innerHTML=found?html:'<tr><td colspan="7" class="mix-empty">Подходящих товаров нет</td></tr>';
}
function draw(){
 const chart=id('mixGraph');while(chart.firstChild)chart.removeChild(chart.firstChild);
 const idx=state.index||{},points=idx.points||[];
 id('mixIndexValue').textContent=fmt(idx.current);
 id('mixIndexCoverage').textContent=(idx.coverage||0)+' / '+(idx.points?.at(-1)?.totalProducts||state.stats.selectedProducts);
 id('mixIndexStart').textContent=idx.baseDate||'—';
 if(!points.length){chart.appendChild(svg('text',{x:460,y:120,'text-anchor':'middle',class:'mix-axis'},'Нет данных для индекса'));return;}
 const W=920,H=260,L=56,R=22,T=18,B=40;
 const begin=Date.parse(points[0].dateIso+'T00:00:00Z'),end=Date.parse(points.at(-1).dateIso+'T00:00:00Z');
 const values=points.map(p=>Number(p.value)).filter(Number.isFinite);
 const lo=Math.floor((Math.min(...values,100)-3)/5)*5,hi=Math.ceil((Math.max(...values,100)+3)/5)*5;
 const X=d=>L+(begin===end?(W-L-R)/2:(Date.parse(d+'T00:00:00Z')-begin)/(end-begin)*(W-L-R));
 const Y=v=>T+(hi-v)/(hi-lo||1)*(H-T-B);
 for(let i=0;i<=4;i++){
  const v=lo+(hi-lo)*i/4,y=Y(v);
  chart.appendChild(svg('line',{x1:L,x2:W-R,y1:y,y2:y,class:'mix-grid'}));
  chart.appendChild(svg('text',{x:L-8,y:y+4,'text-anchor':'end',class:'mix-axis'},fmt(v,1)));
 }
 chart.appendChild(svg('path',{d:points.map((p,i)=>(i?'L':'M')+X(p.dateIso).toFixed(1)+','+Y(p.value).toFixed(1)).join(' '),class:'mix-path'}));
 const ticks=Math.min(6,points.length),last=points.length-1;
 const seen=new Set();
 for(let k=0;k<ticks;k++){
  const i=Math.round(k*last/Math.max(1,ticks-1)),p=points[i];if(seen.has(i))continue;seen.add(i);
  chart.appendChild(svg('text',{x:X(p.dateIso),y:H-11,'text-anchor':i===0?'start':i===last?'end':'middle',class:'mix-axis'},p.date.slice(0,5)));
 }
 const every=Math.max(1,Math.ceil(points.length/70));
 for(let i=0;i<points.length;i++){
  if(i%every&&i!==last)continue;
  const p=points[i],dot=svg('circle',{cx:X(p.dateIso),cy:Y(p.value),r:i===last?4:2.5,class:'mix-dot'});
  dot.appendChild(svg('title',{},p.date+' · '+fmt(p.value)+' · товаров '+p.coverage+' · изменилось '+p.compared));
  chart.appendChild(dot);
 }
}
async function load(){
 const r=await fetch(URL+'?cb='+Date.now(),{cache:'no-store'});
 if(!r.ok)throw new Error('HTTP '+r.status);
 const j=await r.json();
 if(!Array.isArray(j.products)||!Array.isArray(j.groups)||!j.index)throw new Error('Неверный формат данных');
 const other=Array.isArray(j.otherProducts)?j.otherProducts:[];
 state={...j,products:[...j.products,...other],groups:[...j.groups.filter(g=>!OLIVE_GROUP_IDS.has(g.id)),...OLIVE_VIEW_GROUPS,...(other.length?[{id:'other_food',label:'Прочие продукты (вне индекса)'}]:[])]};
 const suppliers=[...new Set([...j.suppliers,...other.flatMap(p=>p.deliveries.map(r=>r.supplier))])].sort((a,b)=>a.localeCompare(b,'ru'));
 id('mixGroup').innerHTML='<option value="">Все категории</option>'+state.groups.map(g=>'<option value="'+esc(g.id)+'">'+esc(g.label)+'</option>').join('');
 id('mixSupplier').innerHTML='<option value="">Все поставщики</option>' +suppliers.map(s=>'<option value="'+esc(s)+'">'+esc(s)+'</option>').join('');
 id('mixUpdated').textContent='По '+(j.stats.lastSupplyIso||'—');
 id('mixMeta').textContent='Выбрано '+j.stats.selectedProducts+' · с закупками '+j.stats.productsWithData+' · поставщиков '+j.stats.suppliers+' · записей '+j.stats.matchedDeliveries+(other.length?' · прочих продуктов '+other.length+' (вне индекса)':'');
 renderTable();draw();
}
function init(){
 install();
 // An open dashboard also rolls the highlight window forward at midnight Moscow time.
 let previousDay=moscowTodayIso();
 setInterval(()=>{const day=moscowTodayIso();if(day!==previousDay){previousDay=day;renderTable();}},60000);
 load().catch(e=>{
  if(id('mixRows'))id('mixRows').innerHTML='<tr><td colspan="7" class="mix-empty">Данные Микс пока недоступны: '+esc(e.message)+'</td></tr>';
  if(id('mixUpdated'))id('mixUpdated').textContent='Ожидается обновление';
 });
}
if(typeof module==='object'&&module.exports){module.exports={visiblePrice};return;}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
