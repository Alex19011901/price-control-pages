'use strict';
const assert=require('node:assert/strict');
const {paginationBody,validateRows,normalizeRow,invoiceIdentity,Reconciliation,verifyPriorCoverage,supplierName}=require('./invoice_registry');
assert.deepEqual(JSON.parse(paginationBody('{"start":0,"length":200,"draw":1,"simpleCrit":{"date":"keep"}}','application/json',200,200,2)),{start:200,length:200,draw:2,simpleCrit:{date:'keep'}});
const form=new URLSearchParams(paginationBody('start=0&length=200&draw=1&simpleCrit%5Bdate%5D=keep','application/x-www-form-urlencoded',200,200,2));
assert.equal(form.get('start'),'200');assert.equal(form.get('simpleCrit[date]'),'keep');
assert.throws(()=>validateRows({data:[{}],recordsFiltered:330},330,130));
assert.throws(()=>validateRows({data:[],recordsFiltered:329},330,0));
assert.equal(supplierName('ООО "Айсберг" (9710085189 / 771001001)'),'ООО "Айсберг"');
const make=(id,n,s,extra={})=>normalizeRow({DT_RowId:id,innerNumber:'DX'+id,date:'09.12.2026 03:43',number:n,supplier:s,invoiceVersion:'01',status:'Обработана калькулятором',...extra});
const rows=[make('1','ПЭ-43378','ООО "Парадис Экзотика" (7720417680 / 772701001)'),make('83097103','0000-012528','ООО "Айсберг" (9710085189 / 771001001)'),make('3','0000185041','ООО "ЛУДИНГ" (7730107662 / 775101001)',{egaisId:'TTN-0989510328'}),make('4','cancel','ООО "Тест"',{status:'Аннулирована'})];
const r=new Reconciliation(rows,'2026-12-09');
const s={date:'09.12.2026',supplier:'ООО "Парадис Экзотика" ',number:'ПЭ-43378'},i={number:'ПЭ-43378',publicId:'abc'};
assert.equal(r.noteBeta(s,i,{title:'Накладная № ПЭ-43378 (вер.01)'},{id:'1',inner:''}),true);
assert.equal(r.noteBeta(s,i,{title:'Накладная № ПЭ-43378 (вер.01)'},{id:'1',inner:''}),false);
assert.equal(r.noteBeta({date:'09.12.2026',supplier:'ООО "ЛУДИНГ"',number:'0000185041'},{number:'TTN-0989510328',publicId:'def'},{title:'Накладная № 0000185041 (вер.01)'},{id:'3',inner:''}),true);
const tasks=r.missingTasks();assert.equal(tasks.length,1);assert.equal(tasks[0].registryId,'83097103');
assert.throws(()=>r.verify());
r.noteLegacy(tasks[0],{title:'Накладная № 0000-012528 (вер.01)'},invoiceIdentity('https://dxbx.ru/index#app/edit/invoice/83097103'));
r.verify();
assert.throws(()=>verifyPriorCoverage({invoices:[{date:'09.12.2026',supplier:'ООО "Айсберг"',invoice:'0000-012528'}]},[],'2026-12-09'));
verifyPriorCoverage({invoices:[{date:'09.12.2026',supplier:'ООО "Айсберг"',invoice:'0000-012528'}]},[{date:'09.12.2026',supplier:'ООО "Айсберг"',invoice:'0000-012528'}],'2026-12-09');
const ambiguity=new Reconciliation([rows[0],make('5','ПЭ-43378','ООО "Парадис Экзотика" (7720417680)')],'2026-12-09');
assert.throws(()=>ambiguity.noteBeta(s,i,{title:'Накладная № ПЭ-43378 (вер.01)'},{id:'',inner:''}));
console.log('REGISTRY_REGRESSION_TESTS_PASSED');

const food=require('./food_scope');
assert.equal(food.isEgaisRepresentation('TTN-0990355889'),true);
assert.equal(food.isEgaisRepresentation(' ttn 0990389308 '),true);
assert.equal(food.isEgaisRepresentation('УТАГ0003619'),false);
const egaisRow=make('6','TTN-0990355889','ООО "СИМПЛ"');
const linked=rows[2];
assert.deepEqual(food.selectRegistry([egaisRow,linked,rows[0]]),[linked,rows[0]]);
assert.equal(food.isAlcoholOnly({items:[{name:'Вино красное сухое 0,75 л'},{name:'Виски 0,7 л'}]},linked),true);
assert.equal(food.isAlcoholOnly({items:[{name:'Вино красное сухое'},{name:'Сыр моцарелла'}]},linked),false);
assert.equal(food.isAlcoholOnly({items:[{name:'Вино красное сухое'}]},rows[0]),false);
assert.equal(food.isAlcoholOnly({items:[]},linked),false);
for(const n of ['Уксус винный','Соус с вином','Сыр с ромом','Пивные дрожжи','Виноград розовый','Куриное филе','Клюква замороженная'])assert.equal(food.isAlcohol(n),false,n);
assert.equal(food.isDryPepper('Перец черный (горошек) 500 гр.,шт. (УТ000001324)'),true);
assert.equal(food.isDryPepper('Перец болгарский красный,кг'),false);

const ar=make('42','УТАГ0009123','ООО "АЙШ ГАРДЕН"');
const aliasRecon=new Reconciliation([ar],'2026-12-09');
const aliasSupply={date:'09.12.2026',supplier:'ООО "АЙШ ГАРДЕН"',number:'9123'};
assert.equal(aliasRecon.noteBeta(aliasSupply,{number:'9123',publicId:'a'},{title:'Накладная № 9123 (вер.01)'},{id:'42',inner:''}),false);
assert.equal(aliasRecon.missingTasks().length,1);
aliasRecon.noteLegacy(aliasRecon.missingTasks()[0],{title:'Накладная № УТАГ0009123 (вер.01)'},{id:'42',inner:''});
assert.equal(aliasRecon.verify().registryRead,1);
console.log('REGISTRY_AISH_ALIAS_DIRECT_READ_TEST_PASSED');
console.log('FOOD_SCOPE_REGRESSION_TESTS_PASSED');

// December 17: real household receipt must never be treated as food.
const household20261217=["Бумага офисная А4 500л 1/5,упак (59-02024)","Бумага протирочная Protissue 2-сл 350м 1000л (35х35см) синий 1/2 ,шт (60-08009)","Газ универсальный 220г/520см3 (всесезонный) OKKE 1/32,шт (58-02031)","Лента чековая (80х40) ЭКО (40) 1/(6)/102,шт (59-04041)","Мешки для мусора ПВД 240л / 80мкм (110х140см) 50шт усиленные 1/2,упак.. (40-06009)","Миска С-144 375мл (d144хh47мм) черный ПП СПК 1/50/300 ,шт (32-13032)","Освежитель INNER Breeze Ягодное мороженое 300мл 1/28,шт (20-05080)","Пакеты вак. 300х400 ПЭТ/ПЭ 72 мкм 1/100/800,шт (53-04020)","Перчатки нитриловые ЧЕРНЫЕ L 200шт 1/10,упак (41-03074)","Салфетки 33х33 2-сл 1/8 слож БигПак БЕЛЫЙ 200шт 1/9,упак.. (61-05046)","Ср-во моющ. БЫТ. ЗОЛУШКА д/мытья посуды Лимон 5л ПЭТ 1/4,шт.. (20-12016)","Т/б PAPIA PROFESSIONAL 3-сл 8рул 16,8м белая 1/7,упак.. (60-12010)","Топливо для мармитов 6 часов горения 190-240гр (ABHS) 1/24,шт (58-04004)","Фонтан-фейерверк 12см 4шт 1/160,упак (61-07027)"];
for(const name of household20261217){assert.equal(food.isHouseholdSupply(name),true,name);assert.equal(food.isFoodRow({name}),false,name);}
const acceptedFood20261217=["Баклажаны (импорт),кг. (00000002428)","Виноград красный <Ред Глоб>,кг. (00000002443)","Кинза,кг. (00000002500)","Лимоны,кг. (00000002515)","Вешенки,кг. (00000002437)","Огурцы миринда,кг. (00000002571)","Перец сладкий (красный),кг. (00000002587)","Перец сладкий (желтый),кг. (00000002585)","Петрушка листовая,кг. (00000002597)","Руккола 125 гр.,шт. (00000002618)","Салат Лолло Россо кг.,кг. (00000002644)","Салат микс 125 гр.,шт. (00000002645)","Салат Фризе кг.,кг. (00000002650)","Томаты розовые,кг. (00000002682)","Тыква круглая,кг. (00000002694)","Тыквенные семечки очищенные,кг. (00000003817)","Укроп свежий,кг. (00000002698)","Шампиньоны,кг. (00000002726)","Голубика свежая, кг,кг. (00000002448)","Клубника свежая,кг. (00000002502)","Томаты черри (красные) 250 гр.,шт. (00000002689)","Петрушка кудрявая,кг. (00000002596)","Мята свежая,кг. (00000002563)","~2КГ СЫР МОЦАРЕЛЛА 40% ALTI GOURMET Д/ПИЦЦЫ БЗМЖ,КГ (122602)","100Г КАКАО RIOBA НАТУРАЛЬНЫЙ,ШТ (131815)","1КГ ПАПРИКА ARO КРАСНАЯ МОЛОТАЯ,ШТ (136252)","5КГ САХАР ARO БЕЛЫЙ КРИСТАЛЛИЧЕСКИЙ ТС2,ШТ (210381)","10КГ МУКА METRO CHEF ДЛЯ ПИЦЦЫ В/C,ШТ (223479)","500Г ЖЕЛТОК ЯИЧНЫЙ METRO CHEF ПАСТЕРИЗОВАННЫЙ БУТ ОХЛ,ШТ (253395)","950Г МОЛОКО У/ПАСТ 3,2% ДОМИК В ДЕРЕВНЕ БЗМЖ,ШТ (317126)","450Г МАСЛО СЛИВОЧНОЕ 82,5% METRO CHEF ТРАДИЦИОННОЕ ГОСТ БЗМЖ,ШТ (347030)","2,5КГ ГОРОШЕК METRO CHEF ЗЕЛЕНЫЙ ЗАМОРОЖЕННЫЙ,ШТ (557900)","Ягодное мороженое 300 г","Рисовая бумага","Молоко 950 г","Лимон","Апельсины для сока","Паприка ARO красная молотая","Сыр моцарелла","Какао натуральный","Тыквенные семечки очищенные","Крабовые палочки","Салат Фризе","Мука для пиццы","Перец красный","Горошек зеленый замороженный","Говядина рибай","Сыр с ромом","Винный уксус"];
for(const name of acceptedFood20261217){assert.equal(food.isHouseholdSupply(name),false,name);assert.equal(food.isFoodRow({name}),true,name);}
assert.equal(food.isFoodRow({name:"Вино красное сухое"}),false);
assert.equal(food.isFoodRow({name:"Сок яблочный,шт"}),false);
console.log("HOUSEHOLD_SCOPE_20261217_VERIFIED");

// Actual EGAIS-linked receipt 17.12.2026: drink metadata overrides flavor words.
const alcohol20261217=["i Код вида алкогольной продукции: 21214 Объём: 0.7 л Крепость: 25.0% Импортер: Общество с ограниченной ответственностью \"С-Импортс\" Ликер десертный \"Кофе\",бут (0.7 л) (0300004290750008062)","i Код вида алкогольной продукции: 21214 Объём: 0.7 л Крепость: 25.0% Импортер: Общество с ограниченной ответственностью \"С-Импортс\" Ликер десертный \"Амаретто\",бут (0.7 л) (0300004290750008070)","i Код вида алкогольной продукции: 440 Объём: 0.75 л Крепость: 10.0% Импортер: Общество с ограниченной ответственностью \"С-Импортс\" Вино игристое брют белое \"Бруни Просекко\",бут (0.75 л) (0300004290750007991)","Ликёр десертный \"Кофе\"","Ликер десертный \"Амаретто\"","Ликер шоколадный 0.7 л","0,7 л Ликёр сливочный","Вино игристое"];
for(const name of alcohol20261217){assert.equal(food.isAlcohol(name),true,name);assert.equal(food.isFoodRow({name}),false,name);}
const foodAlcoholWords20261217=["Шоколадные конфеты с ликером","Десерт с ликером","Винный уксус","Сыр с ромом","Пивные дрожжи","Соус с вином","Кофе натуральный","Ликерный сироп для кофе","Конфеты с ликером","Ликерные конфеты"];
for(const name of foodAlcoholWords20261217){assert.equal(food.isAlcohol(name),false,name);assert.equal(food.isFoodRow({name}),true,name);}
assert.equal(food.isAlcoholOnly({items:alcohol20261217.map(name=>({name}))},{egais:"TTN-0991716267"}),true);
assert.equal(food.isAlcoholOnly({items:[{name:alcohol20261217[0]},{name:"Сыр моцарелла"}]},{egais:"TTN-0991716267"}),false);
console.log("ALCOHOL_SCOPE_20261217_VERIFIED");
