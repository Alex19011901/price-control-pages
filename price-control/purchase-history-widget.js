(function(){
  'use strict';
  const ReceiptPresentation=typeof module==='object'&&module.exports?require('./receipt-presentation'):window.ReceiptPresentation;

  const DATA_URL='./full.json';
  const HISTORY_URL='./purchase_history.json';
  const PRODUCE_URL='./produce_receipts.json';
  const MIX_URL='./mix_data.json';
  const MAX_PREVIOUS=5;
  const state={data:null,history:null,produce:null,mix:null};

  function esc(v){
    return String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }
  function fmt(v){
    if(v===null||v===undefined||!Number.isFinite(Number(v)))return '—';
    return Number(v).toLocaleString('ru-RU',{minimumFractionDigits:0,maximumFractionDigits:2});
  }
  function money(v,unit){
    if(v===null||v===undefined||!Number.isFinite(Number(v)))return '—';
    return fmt(v)+' ₽/'+esc(unit||'ед.');
  }
  function normName(v){
    return String(v==null?'':v)
      .toLowerCase()
      .replace(/ё/g,'е')
      .replace(/\u00a0/g,' ')
      .replace(/^\s*\d{4,}\s*[·|:]\s*/,'')
      .replace(/\s+/g,' ')
      .trim();
  }
  function normUnit(v){
    const u=String(v??'').toLowerCase().replace(/\u00a0/g,' ').replace(/\./g,'').trim();
    return ['штука','штуки'].includes(u)?'шт':u;
  }
  const HISTORY_CODE_ALIASES=new Map([
    ['00-00000091','lollo-rossa'],['00-00009441','lollo-rossa'],
    ['00-00000087','rukola-125'],['00-00009451','rukola-125'],
    ['00-00000082','petrushka-kudryavaya'],['00-00009404','petrushka-kudryavaya'],
    ['00-00000019','red-globe'],['00-00009316','red-globe'],
    ['00-00000042','kiwi'],['00-00009357','kiwi'],['00-00000332','kiwi'],
    ['00-00009304','avocado-haas'],['00-00000325','avocado-haas'],
    ['00-00009388','cucumber-kurazh'],['00-00000074','cucumber-kurazh'],['00-00001354','cucumber-kurazh'],
    ['00-00009422','red-radish']
  ]);
  // Existing ProduceCore fresh-berry groups, restricted to reviewed source identities.
  // History only: exact supplier, SKU and name; the kg guard is applied below.
  const KG_BERRY_HISTORY_ALIASES=new Map([
    ['aish:ут000000037',['ежевика свежая кг','blackberry-fresh']],
    ['paradis:00-00000028',['ежевика','blackberry-fresh']],
    ['paradis:00-00009337',['ежевика стандарт','blackberry-fresh']],
    ['aish:00000002536',['малина свежая кг','raspberry-fresh']],
    ['paradis:00-00000062',['малина','raspberry-fresh']],
    ['paradis:00-00009377',['малина стандарт','raspberry-fresh']]
  ]);
  function productCode(v){
    const m=String(v??'').match(/\(([а-яa-z]{0,3}-?\d[\d-]{4,})\)\s*$/i);
    return m?m[1].toLowerCase():'';
  }
  function coreName(name){
    let n=normName(name).replace(/^[!/*+\s]+/,'');
    if(productCode(n))n=n.replace(/\([^()]*\)\s*$/,'').trim();
    n=n.replace(/,\s*(?:кг|шт|штука|штуки|уп|упак|упаковка|яч|г|гр|л|бут|кор|меш)\.?\s*$/i,'');
    n=n.replace(/(?<=\d),(?=\d)/g,'.');
    n=n.replace(/[<>(),]/g,' ').replace(/\.(?=\s|$)/g,' ').replace(/\s+/g,' ').trim();
    return n.replace(/(?<=\d)\s*(?:гр|г)(?=\s|\/|$)/g,' г');
  }
  // Verified exact names and selected grade-label variants for history ONLY.
  // Never apply to supplier-price reconciliation or indices.
  const KG_ALIASES=[
    ['pear-conference',/^груш[аи] конференц(?: стандарт)?$/],
    ['ginger-root',/^имбирь(?: корень)?(?: стандарт)?$/],
    ['thyme-fresh',/^тимьян(?: свежий| стандарт)?$/],
    ['eggplant-import',/^баклажаны (?:импорт|импортные|имп)(?: стандарт| в пленке)?$/],
    ['white-cabbage',/^капуста (?:белокочанная|б\/к)(?: стандарт)?$/],
    ['mint',/^мята(?: свежая| стандарт)?$/],
    ['sweet-red-pepper',/^перец (?:сладкий красный|болгарский красный|красный)(?: стандарт| 1-кат)?$/],
    ['sweet-yellow-pepper',/^перец (?:сладкий желтый|болгарский желтый|желтый)(?: стандарт| 1-кат)?$/],
    ['parsley-leaf',/^петрушка(?: листовая| стандарт)?$/],
    ['petrushka-kudryavaya',/^петрушка кудрявая(?: стандарт| выс\/кат)?$/],
    ['lollo-rossa',/^(?:салат )?лолло росс[ао](?: кг)?(?: стандарт)?$/],
    ['frisee',/^(?:салат )?фризе(?: кг| желтый| желтое)?(?: стандарт)?$/],
    ['romano',/^(?:салат )?романо(?: импорт| стандарт| упакованный)?$/],
    ['pumpkin-seeds',/^(?:тыквенные семечки|семечки тыквы|семена тыквы) очищенные$/],
    ['dill',/^укроп(?: свежий| стандарт)?$/],
    ['potato',/^картофель(?: стандарт)?$/],
    ['potato-mini',/^картофель мини(?: стандарт)?$/],
    ['frozen-cauliflower',/^(?:овощи )?капуста цветная с\/м(?: вес)?$/],
    ['orange-juice',/^апельсины (?:для сока|д\/с|сок)(?: стандарт)?$/],
    ['grapefruit',/^грейпфрут[ы]?(?: стандарт)?$/],
    ['green-basil',/^базилик зеленый(?: импорт| стандарт)?$/],
    ['red-globe',/^виноград (?:красный ред глоб|ред глоб|розовый ред глоб с\/к)(?: стандарт| выс\/кат)?$/],
    ['cilantro',/^кинза(?: стандарт| выс\/кат)?$/],
    ['leek',/^лук[- ]порей(?: стандарт)?$/],
    ['tomato-pink',/^(?:томаты|помидоры) розовые(?: стандарт)?$/],
    ['tomato-branch',/^(?:томаты|помидоры) на ветке$/],
    ['pumpkin-round',/^тыква круглая(?: стандарт)?$/],
    ['spinach',/^шпинат(?: свежий| стандарт| выс\/кат)?$/],
    ['oyster-mushrooms',/^(?:грибы )?вешенк[аи](?: стандарт)?$/],
    ['fennel',/^фенхель(?: стандарт)?$/],
    ['avocado-haas',/^авокадо х(?:аас|асс|ас)(?: кг| стандарт)?$/],
    ['cucumber-kurazh',/^огурцы кураж(?:\s|$)/],
    ['kiwi',/^киви(?: стандарт)?$/],
    // December 4–6 archive: explicit fresh product names. Not used for
    // price-list matching or any index. Keep frozen berries, other apple
    // varieties, different olive sizes and mini mandarins separate.
    ['pineapple-gold',/^ананас (?:сорт )?голд(?: стандарт)?$/],
    ['blueberry-fresh',/^голубика(?: свежая)?(?: кг| стандарт| 125 г\/шт)?$/],
    ['strawberry-fresh',/^клубника(?: свежая| стандарт| 250 г\/шт)?$/],
    ['sweet-potato',/^(?:картофель (?:сладкий )?)?батат(?: стандарт| 10 % ндс)?$/],
    ['daikon',/^(?:редис )?дайкон(?: стандарт)?$/],
    ['carrot-raw',/^морковь(?: отеч| отечественная| мытая| немытая)?(?: стандарт)?$/],
    ['golden-apple',/^яблоки гол[ь]?ден(?: бушель)?(?: стандарт| сорт 1| 1 сорт)?$/],
    ['rosemary',/^розмарин(?: стандарт)?$/],
    ['asparagus-green-fresh',/^спаржа зеленая(?: кг| свежая)?(?: стандарт)?$/],
    ['radicchio',/^(?:салат )?радич(?:ио|чо|чио)(?: стандарт)?$/],
    ['champignon',/^(?:грибы )?шампиньоны(?: средние)?(?: стандарт| 1-кат)?$/],
    ['lemon',/^лимон[ы]?(?: стандарт)?$/],
    ['iceberg',/^(?:салат )?айсберг(?: стандарт| упакованный| иран)?$/],
    ['beet',/^свекла(?: стандарт)?$/],
    ['mandarin-regular',/^мандарины(?: б\/к)?(?: стандарт)?$/],
    ['red-radish',/^редис красный(?: стандарт| рф| вес)?$/]
  ];
  function supplierKey(s){
    const n=normName(s);
    if(n.includes('айш гарден'))return 'aish';
    if(n.includes('парадис экзотика'))return 'paradis';
    if(n.includes('интерфуд'))return 'interfood';
    if(n.includes('амд компани'))return 'amd';
    if(n.includes('метро')&&(n.includes('кэш')||n==='метро'))return 'metro';
    if(n.includes('глобал фудс'))return 'global';
    return n;
  }
  function supplierLabel(s){
    return ({aish:'Айш Гарден',paradis:'Парадис Экзотика',interfood:'Интерфуд',amd:'АМД Компани',metro:'МЕТРО',global:'Глобал Фудс'})[supplierKey(s)]||String(s||'');
  }
  function productIdentity(name,unit,supplier){
    const code=productCode(name),u=normUnit(unit),n=coreName(name),sk=supplierKey(supplier);
    let alias=null,compareUnit=u,factor=1;
    if(sk==='paradis')alias=HISTORY_CODE_ALIASES.get(code)||null;
    if(u==='кг'){
      const berry=KG_BERRY_HISTORY_ALIASES.get(sk+':'+code);
      if(berry&&n===berry[0])alias=berry[1];
      if(sk==='aish'&&code==='00000002421'&&n==='апельсины')alias='orange-juice';
      if(sk==='aish'&&code==='00000002596'&&(n==='петрушка'||n==='петрушка кудрявая'))alias='petrushka-kudryavaya';
      if(!alias){
        const found=KG_ALIASES.find(([,pattern])=>pattern.test(n));
        if(found)alias=found[0];
      }
    }
    // Same user-approved small-can group: 280–300 g / 300 ml. Match only
    // pitted olives, and never mix black with green or with large cans.
    if(u==='шт'){
      const small=/(?:^|[^\d])(?:280|300)\s*(?:г(?:р)?|мл)(?=$|[^а-яa-z])/.test(n);
      const pitted=/без косточки|без косточек|б\/к/.test(n);
      const big=/(?:^|[^\d])(?:820|850|900|950|1750|3000|3100)\s*(?:г(?:р)?|мл)|(?:^|[^\d])(?:[1-9](?:[.,]\d+)?)\s*кг/.test(n);
      if(small&&pitted&&!big){
        if(/маслины|оливки черные|оливки черн/.test(n))alias='black-olives-small-pitted';
        else if(/оливки/.test(n))alias='green-olives-small-pitted';
      }
    }
    if(u==='шт'&&/^(?:салат )?руккола(?: фас)? 125 г(?: стандарт)?$/.test(n))alias='rukola-125';
    if(u==='шт'&&/^(?:томаты|помидоры) черри красные (?:250 г(?:\/шт)?(?: стандарт)?|1\*0[,.]25 кг)$/.test(n))alias='red-cherry-250';
    if(['яч','уп','упак','упаковка','шт'].includes(u)&&/^яйцо перепелиное 20\s*шт(?:\/уп(?:ак)?)?$/.test(n)){
      alias='quail-eggs-20';compareUnit='уп. 20 шт';
    }
    // User-authorized frozen-pea history uses kg, including exact package
    // weights. This does not add frozen products to the fresh-produce widget.
    if(/горошек/.test(n)&&/зеленый/.test(n)&&/с\/м|замороженн/.test(n)&&!/консерв/.test(n)){
      if(u==='кг'){alias='frozen-peas';compareUnit='кг'}
      else if(['шт','уп','упак','упаковка'].includes(u)){
        const weights=[...n.matchAll(/(\d+(?:[.,]\d+)?)\s*(кг|г)(?=$|[^а-яa-z])/g)];
        if(weights.length===1){
          const value=Number(weights[0][1].replace(',','.'))*(weights[0][2]==='кг'?1:.001);
          if(value>0){alias='frozen-peas';compareUnit='кг';factor=value}
        }
      }
    }
    const pack=ReceiptPresentation.kgPackIdentity(name,unit,supplier);
    if(pack){compareUnit=pack.unit;factor=pack.factor;}
    return {key:(alias?'alias:'+alias:'name:'+n)+'\u0000'+compareUnit,unit:compareUnit,factor};
  }
  function productKeyFromValues(name,unit,supplier){return productIdentity(name,unit,supplier).key;}
  function productKey(row,supplier){return productKeyFromValues(row[0],row[4],supplier)}
  function invoiceKey(invoice,supplier){
    const n=normName(invoice).split(/\s*·\s*/)[0].replace(/\s*\(вер\.\s*\d+\)\s*$/,'').trim();
    if(supplierKey(supplier)==='aish'){
      const m=n.match(/^(?:утаг)?0*(\d+)$/);if(m)return 'утаг'+m[1];
    }
    return n;
  }
  function dateKey(v){
    const m=String(v||'').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    return m?m[3]+m[2]+m[1]:String(v||'');
  }
  function invoiceRank(v){
    const s=String(v||'');
    const nums=s.match(/\d+/g);
    const n=nums&&nums.length?Number(nums[nums.length-1]):NaN;
    return {n:Number.isFinite(n)?n:-1,s};
  }
  function compareInvoiceDesc(a,b){
    const ra=invoiceRank(a),rb=invoiceRank(b);
    if(ra.n!==rb.n)return rb.n-ra.n;
    return rb.s.localeCompare(ra.s,'ru');
  }
  function compareDeliveryDesc(a,b){
    const dd=dateKey(b.date).localeCompare(dateKey(a.date));
    return dd||compareInvoiceDesc(a.invoice,b.invoice);
  }
  function isBefore(delivery,base){
    const d=dateKey(delivery.date),b=dateKey(base.date);
    if(d!==b)return d<b;
    return supplierKey(delivery.supplier)===supplierKey(base.supplier)&&invoiceKey(delivery.invoice,delivery.supplier)!==invoiceKey(base.invoice,base.supplier)&&compareInvoiceDesc(delivery.invoice,base.invoice)>0;
  }
  function priceForRows(rows){
    let qty=0,total=0,fallback=null;
    for(const r of rows){
      const q=Number(r[3]),p=r[6]==null?NaN:Number(r[6]);
      if(Number.isFinite(p)&&q>0)fallback=p;
      if(Number.isFinite(q)&&q>0&&Number.isFinite(p)){
        qty+=q;
        total+=q*p;
      }
    }
    if(qty>0)return total/qty;
    return fallback;
  }

  function installStyles(){
    if(document.getElementById('purchaseHistoryStyles'))return;
    const style=document.createElement('style');
    style.id='purchaseHistoryStyles';
    style.textContent=`
      .purchase-history-card{margin-top:10px;overflow:hidden}
      .purchase-history-head{padding:12px 14px;border-bottom:1px solid var(--line2);display:flex;justify-content:space-between;gap:12px;align-items:center}
      .purchase-history-head strong{font-size:16px}
      .purchase-history-date{font-size:11px;color:var(--muted);white-space:nowrap}
      .purchase-history-wrap{overflow-x:auto}
      .purchase-history-table{width:100%;min-width:1080px;border-collapse:collapse;table-layout:fixed;font-size:10px}
      .purchase-history-table th,.purchase-history-table td{padding:8px 7px;border-bottom:1px solid var(--line2);white-space:nowrap;vertical-align:middle;text-align:right}
      .purchase-history-table th{position:static;background:#0f1a28;color:#aebdd0;font-weight:600}
      .purchase-history-table th:first-child,.purchase-history-table td:first-child{text-align:left;width:270px}
      .purchase-history-table th:not(:first-child),.purchase-history-table td:not(:first-child){width:135px}
      .purchase-history-name{font-size:11px;font-weight:600;overflow:hidden;text-overflow:ellipsis}
      .purchase-history-current{font-size:11px;font-weight:800;color:var(--text)}
      .purchase-history-past{color:#c4cfdb}
      .purchase-history-past-date{font-size:8px;color:var(--muted);margin-right:5px}
      .purchase-history-supplier{display:block;color:var(--muted);font-size:9px;overflow:hidden;text-overflow:ellipsis}
      .purchase-history-empty{padding:16px 14px;color:var(--muted);font-size:12px}
      .purchase-history-note{padding:9px 14px 11px;color:var(--muted);font-size:10px;line-height:1.35}
      @media(max-width:900px){
        .purchase-history-head{align-items:flex-start;flex-direction:column;gap:3px}
      }
    `;
    document.head.appendChild(style);
  }

  function buildShell(){
    if(document.getElementById('purchaseHistoryCard'))return true;
    const anchor=document.querySelector('.table-card');
    if(!anchor)return false;
    const section=document.createElement('section');
    section.id='purchaseHistoryCard';
    section.className='card purchase-history-card';
    section.innerHTML=`
      <div class="purchase-history-head">
        <strong>История цен прихода</strong>
        <span class="purchase-history-date" id="purchaseHistoryDate">—</span>
      </div>
      <div class="purchase-history-wrap">
        <table class="purchase-history-table">
          <thead><tr>
            <th>Товар</th>
            <th id="purchaseHistoryBaseHead">Выбранная</th>
            <th>Пред. 1</th>
            <th>Пред. 2</th>
            <th>Пред. 3</th>
            <th>Пред. 4</th>
            <th>Пред. 5</th>
          </tr></thead>
          <tbody id="purchaseHistoryBody"></tbody>
        </table>
      </div>
      <div class="purchase-history-note">Фактические цены из сохранённых накладных DocsInBox, «Растительности», «Микса» и поставок дашборда. Для истории объединены подтверждённые варианты наименований; сорта, фасовки и свежие/замороженные продукты сохраняются отдельно. Горошек с/м и подтверждённые упаковки кальмара, бри, сливок 33%, грецкого ореха, наггетсов, крыльев, прошутто и сладкого горошка — в ₽/кг по подтверждённому весу; яйца в одинаковой упаковке 20 шт. — за упаковку. Поставщик указан под каждой предыдущей ценой. Прочерк — нет подтверждённой сопоставимой закупки. На расчёт переплат и индексы это не влияет.</div>
    `;
    anchor.insertAdjacentElement('afterend',section);
    return true;
  }

  function collapseDeliveries(rows,supplier){
    const groups=new Map();
    for(const row of rows){
      const identity=productIdentity(row[0],row[4],supplier);
      const key=[identity.key,coreName(row[0]),productCode(row[0]),row[1],row[2]].join('\u0000');
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(row);
    }
    const deliveries=[];
    for(const group of groups.values()){
      const r=group[0],identity=productIdentity(r[0],r[4],supplier);
      const price=priceForRows(group);
      if(price==null||!Number.isFinite(price))continue;
      deliveries.push({key:identity.key,name:String(r[0]||''),unit:identity.unit,date:String(r[1]||''),invoice:String(r[2]||''),supplier:supplierLabel(supplier),price:price/identity.factor});
    }
    return deliveries;
  }
  function collapseHistoryDeliveries(history){
    const out=[];
    const docs=new Map();
    for(const inv of history?.invoices||[]){
      const supplier=inv.supplier||history.supplier;
      const key=[dateKey(inv.date),supplierKey(supplier),invoiceKey(inv.invoice,supplier)].join('\u0000');
      const old=docs.get(key),v=Number(inv.version??-1),ov=Number(old?.version??-1);
      if(!old||v>ov||(v===ov&&(inv.items||[]).length>(old.items||[]).length))docs.set(key,{...inv,supplier});
    }
    for(const inv of docs.values()){
      const date=String(inv.date||''),invoice=String(inv.invoice||''),supplier=inv.supplier;
      if(!date||!invoice)continue;
      const groups=new Map();
      for(const item of inv.items||[]){
        const name=String(item.name||''),unit=String(item.unit||'');
        if(!name||!unit)continue;
        const identity=productIdentity(name,unit,supplier);
        const key=[identity.key,coreName(name),productCode(name)].join('\u0000');
        if(!groups.has(key))groups.set(key,{name,unit:identity.unit,key:identity.key,qty:0,sum:0,fallback:null});
        const g=groups.get(key),qty=Number(item.qty),sum=item.sum==null?NaN:Number(item.sum),fact=item.fact==null?NaN:Number(item.fact);
        if(Number.isFinite(fact)&&qty>0)g.fallback=fact/identity.factor;
        if(Number.isFinite(qty)&&qty>0&&Number.isFinite(sum)){g.qty+=qty*identity.factor;g.sum+=sum}
      }
      for(const g of groups.values()){
        const price=g.qty>0?g.sum/g.qty:g.fallback;
        if(price==null||!Number.isFinite(price))continue;
        out.push({key:g.key,name:g.name,unit:g.unit,date,invoice,supplier:supplierLabel(supplier),price});
      }
    }
    return out;
  }
  function combinedHistoryDeliveries(data,history,produce,mix){
    const combined=new Map();
    const add=(d,priority)=>{
      if(!d.invoice||!d.date||!d.key||d.price==null||!Number.isFinite(d.price))return;
      const k=[d.key,dateKey(d.date),supplierKey(d.supplier),invoiceKey(d.invoice,d.supplier),productCode(d.name)||coreName(d.name)].join('\u0000');
      const old=combined.get(k);
      if(!old||priority>old.priority)combined.set(k,{...d,priority});
    };
    for(const p of data.periods||[])for(const d of collapseDeliveries(p.rowsData||[],p.supplier))add(d,1);
    for(const d of collapseHistoryDeliveries(history))add(d,3);
    for(const d of collapseHistoryDeliveries(produce))add(d,4);
    for(const product of [...(mix?.products||[]),...(mix?.otherProducts||[])])for(const r of product.deliveries||[]){
      const i=productIdentity(r.name,r.unit,r.supplier);
      const qty=Number(r.qty),sum=r.sum==null?NaN:Number(r.sum);
      if(!(qty>0))continue;
      const price=Number.isFinite(sum)?sum/(qty*i.factor):r.fact==null?NaN:Number(r.fact)/i.factor;
      add({key:i.key,name:r.name,unit:i.unit,date:r.date,invoice:r.invoice,supplier:supplierLabel(r.supplier),price},2);
    }
    return [...combined.values()];
  }

  function selectedPeriod(data){
    const week=document.getElementById('weekFilter');
    const key=week&&week.value?week.value:data.currentKey;
    return (data.periods||[]).find(p=>p.key===key)||((data.periods||[])[0]||null);
  }

  function latestInvoiceInPeriod(period){
    if(!period)return '';
    const seen=new Map();
    for(const r of (period.rowsData||[])){
      const invoice=String(r[2]||'');
      const date=String(r[1]||'');
      if(!invoice)continue;
      const old=seen.get(invoice);
      if(!old||dateKey(date)>dateKey(old.date))seen.set(invoice,{invoice,date});
    }
    return [...seen.values()].sort(compareDeliveryDesc)[0]?.invoice||'';
  }

  function baseInvoice(period){
    const filter=document.getElementById('invoiceFilter');
    const selected=filter&&filter.value?filter.value:'';
    return selected||latestInvoiceInPeriod(period);
  }

  function baseDeliveries(period,invoice){
    if(!period||!invoice)return [];
    return collapseDeliveries((period.rowsData||[]).filter(r=>String(r[2]||'')===invoice),period.supplier);
  }

  function previousForProduct(allDeliveries,base){
    const candidates=allDeliveries.filter(d=>d.key===base.key&&isBefore(d,base));
    const latestByDay=new Map();
    for(const d of candidates){
      const old=latestByDay.get(d.date);
      if(!old||compareInvoiceDesc(d.invoice,old.invoice)<0)latestByDay.set(d.date,d);
    }
    return [...latestByDay.values()].sort(compareDeliveryDesc).slice(0,MAX_PREVIOUS);
  }

  function render(data){
    const body=document.getElementById('purchaseHistoryBody');
    const dateEl=document.getElementById('purchaseHistoryDate');
    const baseHead=document.getElementById('purchaseHistoryBaseHead');
    if(!body||!dateEl||!baseHead)return;

    const period=selectedPeriod(data);
    const invoice=baseInvoice(period);
    const base=baseDeliveries(period,invoice);
    const deliveries=combinedHistoryDeliveries(data,state.history,state.produce,state.mix);

    if(!invoice||!base.length){
      dateEl.textContent='Нет данных';
      baseHead.textContent='Выбранная';
      body.innerHTML='<tr><td colspan="7"><div class="purchase-history-empty">В выбранной накладной нет товаров</div></td></tr>';
      return;
    }

    const baseDate=base[0].date||'';
    dateEl.textContent=invoice+(baseDate?' · '+baseDate:'');
    baseHead.textContent=invoice;

    body.innerHTML=base.map(current=>{
      const previous=previousForProduct(deliveries,current);
      const cells=[];
      cells.push('<td class="purchase-history-name" title="'+esc(current.name)+'">'+esc(current.name)+'</td>');
      cells.push('<td class="purchase-history-current">'+money(current.price,current.unit)+'</td>');
      for(let i=0;i<MAX_PREVIOUS;i++){
        const d=previous[i];
        cells.push(d
          ?'<td class="purchase-history-past" title="'+esc((d.supplier?d.supplier+' · ':'')+d.invoice+' · '+d.name)+'"><span class="purchase-history-past-date">'+esc(String(d.date).slice(0,5))+'</span>'+money(d.price,d.unit)+'<span class="purchase-history-supplier">'+esc(d.supplier)+'</span></td>'
          :'<td class="purchase-history-past">—</td>');
      }
      return '<tr>'+cells.join('')+'</tr>';
    }).join('');
  }

  function showError(){
    const body=document.getElementById('purchaseHistoryBody');
    const dateEl=document.getElementById('purchaseHistoryDate');
    if(dateEl)dateEl.textContent='Ошибка загрузки';
    if(body)body.innerHTML='<tr><td colspan="7"><div class="purchase-history-empty">Не удалось загрузить историю поставок из DocsInBox</div></td></tr>';
  }

  async function fetchJson(url){
    const r=await fetch(url+'?cb='+Date.now(),{cache:'no-store'});
    if(!r.ok)throw new Error('HTTP '+r.status+' '+url);
    return r.json();
  }

  async function load(){
    try{
      const [data,history,produce,mix]=await Promise.all([fetchJson(DATA_URL),fetchJson(HISTORY_URL),fetchJson(PRODUCE_URL),fetchJson(MIX_URL)]);
      if(!data||!Array.isArray(data.periods))throw new Error('Некорректные данные даша');
      if(!history||!Array.isArray(history.invoices))throw new Error('Некорректная история DocsInBox');
      state.data=data;
      if(!Array.isArray(produce?.invoices)||!Array.isArray(mix?.products))throw Error('Неполная история закупок');
      state.history=history;
      state.produce=produce;
      state.mix=mix;
      render(data);
    }catch(e){
      showError();
    }
  }

  function bindFilters(){
    document.addEventListener('change',event=>{
      const target=event.target;
      if(!target)return;
      if(target.id==='weekFilter'||target.id==='invoiceFilter'){
        requestAnimationFrame(()=>{
          const mainWrap=document.querySelector('.table-card .table-wrap');
          if(mainWrap)mainWrap.scrollTop=0;
          if(state.data)render(state.data);
        });
      }
    },true);

    const observer=new MutationObserver(mutations=>{
      if(mutations.some(m=>m.type==='attributes'&&m.attributeName==='data-last-applied-generated-at'))load();
    });
    observer.observe(document.body,{attributes:true,attributeFilter:['data-last-applied-generated-at']});
  }

  function init(){
    installStyles();
    if(buildShell()){
      bindFilters();
      load();
    }
  }

  if(typeof module==='object'&&module.exports){module.exports={productIdentity,collapseDeliveries,combinedHistoryDeliveries,previousForProduct,baseDeliveries};return;}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})();
