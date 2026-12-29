(function(root,factory){
  'use strict';
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else if(typeof define==='function'&&define.amd)define([],factory);
  else root.ReceiptPresentation=factory();
})(typeof window==='object'?window:globalThis,function(){
  'use strict';

  // Presentation only. These exact verified receipt names state the weight
  // of one invoice piece. Never replace receipt facts or index quantities.
  const normalize=value=>String(value??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim().toUpperCase();
  const metroSuppliers=[
    'ТЦ№ 19, ООО "МЕТРО КЭШ ЭНД КЕРРИ"',
    'ООО "МЕТРО Кэш энд Керри"'
  ];
  const packs=new Map([
    ['600Г КАЛЬМАР ОКЕАНРЫБФЛОТ ФИЛЕ КОМАНДОРСК С/М,ШТ (39525)',600,metroSuppliers],
    ['125Г СЫР БРИ 60% METRO CHEF БЗМЖ,шт (216771)',125,metroSuppliers],
    ['1КГ СЫР БРИ 50% METRO CHEF БЗМЖ,ШТ (208847)',1000,metroSuppliers],
    ['1КГ СЛИВКИ У/ПАСТ 33% ПЕТМОЛ Д/ВЗБИВАНИЯ БЗМЖ,ШТ (387199)',1000,metroSuppliers],
    ['1КГ ГРЕЦКИЙ ОРЕХ METRO CHEF ОЧИЩЕННЫЙ,ШТ (325479)',1000,metroSuppliers],
    ['1,115КГ НАГГЕТСЫ КЛАССИЧЕСКИЕ ХАЛЯЛЬ ЗАМ,ШТ (87361)',1115,['ООО "МЕТРО Кэш энд Керри"']],
    ['Куриное крыло 2-х фаланговое 2 части разр Имперские 2,5кг/пакет ДарПтица Кура-Ру Россия (КОД 20427) (-18°С),шт (20427)',2500,['ООО "Торговый дом "Глобал Фудс" ***']],
    ['Куриное крыло 2-х фаланговое 2 части разр Имперские 2,5кг/пакет ДарПтица Кура-Ру Россия ,шт (20427)',2500,['ООО "ТД "ГЛОБАЛ ФУДС"']],
    ['/Окорок сыровяленный Прошутто 100 гр (Пармская),шт (00-00002723)',100,['ООО "Парадис Экзотика"']],
    ['Горошек сладкий 250г ,шт (00-00000022)',250,['ООО "Парадис Экзотика"']]
  ].map(([name,packGrams,suppliers])=>[normalize(name),{packGrams,suppliers:new Set(suppliers.map(normalize))}]));

  function kgPackIdentity(name,unit,supplier){
    if(normalize(unit)!=='ШТ')return null;
    const pack=packs.get(normalize(name));
    if(!pack||!pack.suppliers.has(normalize(supplier)))return null;
    const {packGrams}=pack;
    return {unit:'кг',factor:packGrams/1000,packGrams};
  }

  return {kgPackIdentity};
});
