"""Weekly fresh-produce price index: arithmetic mean of accepted unit prices; no volume weights."""
import json,re
from collections import defaultdict, Counter
from datetime import date,timedelta,datetime,timezone
from decimal import Decimal
from pathlib import Path
from unified_product_index import identity as legacy_identity, core_name, name_key, norm
METHOD="weekly_docs_equal_prices_v2"
# Receipt snapshot schema is independent of the price aggregation method.
SNAPSHOT_SCHEMA="weekly_docs_actual_v1"
START=date(2026,5,20)
ROOT=Path(__file__).resolve().parent
def read(n):return json.loads((ROOT/n).read_text(encoding="utf-8"))
def write(n,d):(ROOT/n).write_text(json.dumps(d,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
def dec(x):return Decimal(str(x))
def day(s):return datetime.strptime(s,"%d.%m.%Y").date()
def monday(d):return d-timedelta(days=d.weekday())
def supplier(s):
    n=norm(s)
    for k in ("айш гарден","интерфуд","парадис экзотика","органик стандарт"):
        if k in n:return k
    return n
def sku(item):
    m=re.search(r"\(([^()]*)\)\s*$",item["name"])
    return m.group(1).lower() if m else ""
def invoice_number(d):
    n=norm(d["invoice"])
    n=re.sub(r"\s*\(вер\.\s*\d+\)\s*$","",n)
    if supplier(d["supplier"])=="айш гарден" and re.fullmatch(r"(?:утаг)?0*\d+",n):
        n="утаг"+str(int(re.sub("^утаг","",n)))
    return n
def signature(d):
    return sorted((sku(i),name_key(core_name(i["name"],i["unit"])),norm(i["unit"]).rstrip("."),dec(i["qty"]),dec(i["sum"])) for i in d["items"])
def deduplicate(docs):
    grouped=defaultdict(list)
    for d in docs:
        grouped[(d["date"],supplier(d["supplier"]),invoice_number(d))].append(d)
    selected=[];audit=[]
    for k,ds in sorted(grouped.items()):
        # Prefer the official Aish invoice when equivalent numeric IDs overlap;
        # higher document versions take precedence. No merging of ordered quantities.
        def rank(d):
            return (int(d.get("version",-1)),bool(re.match(r"утаг",norm(d["invoice"]))),len(d["items"]),d["invoice"])
        chosen=max(ds,key=rank)
        selected.append(chosen)
        for d in ds:
            if d is not chosen:audit.append({"date":d["date"],"supplier":d["supplier"],"excluded":d["invoice"],"kept":chosen["invoice"],"reason":"same supplier/date/normalized invoice ID; latest version/official copy"})
    # Interfood's archived ЦБ and ИФЦБ records are paired only when the
    # entire retained product/SKU/quantity/sum multiset is identical.
    out=[]
    for d in selected:
        if supplier(d["supplier"])=="интерфуд" and re.match(r"цб-",norm(d["invoice"])):
            matches=[x for x in selected if x["date"]==d["date"] and supplier(x["supplier"])=="интерфуд" and re.match(r"ифцб-",norm(x["invoice"])) and signature(x)==signature(d)]
            if len(matches)==1:
                audit.append({"date":d["date"],"supplier":d["supplier"],"excluded":d["invoice"],"kept":matches[0]["invoice"],"reason":"identical full fresh-produce signature of Interfood ЦБ/ИФЦБ pair"})
                continue
        out.append(d)
    return out,audit

# Specific documented equivalences for loose Hass and the existing produce catalogue.
# Pack sizes and different varieties remain distinct; no fuzzy matching.
ALIASES={}
def group(c,*names):
    for n in (c,*names):ALIASES[name_key(n)]=c
group("авокадо хасс","авокадо хаас","авокадо хас","авокадо хасс стандарт","авокадо хаас стандарт","авокадо хасс кг","авокадо хасс 18*","авокадо хасс 12-16*")
group("авокадо зеленое","авокадо зеленое стандарт")
group("ананас дель монте спелые 5-6","ананас del monte","ананас дель монте спелые (5-6)")
group("ананас голд","ананас сорт голд","ананас голд стандарт")
group("баклажаны импорт","баклажаны импортные","баклажаны имп стандарт","баклажаны импорт стандарт","баклажаны импорт в пленке")
group("огурцы длинноплодные","огурцы длиноплодные")
group("лайм","лайм стандарт","лайм вес","лайм 54-60*")
group("корень имбиря","имбирь корень","имбирь стандарт","имбирь")
group("петрушка листовая","петрушка","петрушка стандарт","петрушка выс/кат")
group("укроп","укроп свежий","укроп выс/кат","укроп стандарт")
group("яблоки голден","яблоки гольден бушель","яблоки гольден бушель стандарт","яблоки голден сорт 1","яблоки голден","яблоки гольден")
group("грибы вешенки","грибы вешенка","вешенки","грибы вешенки стандарт")
group("шпинат","шпинат свежий","шпинат выс/кат","шпинат стандарт")
group("салат романо","салат романо импорт","салат романо упакованный","романо стандарт","романо")
group("салат айсберг","айсберг стандарт","салат айсберг упакованный","айсберг")
group("редис дайкон","дайкон стандарт","дайкон")
group("томаты черри красные 250 г","томаты черри красные 250г 1-кат","томаты черри красные 250г стандарт","помидоры черри красные 250г/шт","томаты черри красные 250 гр","томат черри красные 250 г")
group("томаты черри красные вес","томаты черри красные вес стандарт")
group("руккола 125 г","руккола 125 г стандарт","руккола 125 гр")
group("тыква баттернат","тыква баттернат стандарт")
group("виноград кримсон б/к","виноград красный кримсон б/к","виноград розовый кримсон б/к выс/кат")
group("эстрагон тархун","эстрагон тархун стандарт")
group("щавель","щавель стандарт")
group("дыня медовая","дыня медовая желтая","дыня медовая стандарт")
group("горошек сладкий 250 г","горошек сладкий 250г/шт")
group("лук зеленый","лук зеленый стандарт")
group("перец чили красный","перец чили красный стандарт")
group("морковь мытая","морковь мытая стандарт")
group("салат радичио","радиччо стандарт","салат радичио")
group("картофель сладкий батат","картофель батат стандарт","картофель батат","батат")
# Explicit packaged fresh products in METRO; do not collapse into loose kg.
PACKED={"700 г авокадо hass":"авокадо хасс 700 г","50 г мята":"мята 50 г",
        "5 кг свекла сетка":"свекла сетка 5 кг","5кг свекла сетка":"свекла сетка 5 кг"}
ADDITIONAL=("брокколи свежие","корн 125 г","кукуруза мини 125 г/шт","маракуйя col","корень имбиря","лук резанец сибулет","лимонник лемонграсс")
def product(item):
    name=item["name"];unit=norm(item["unit"]).rstrip(".")
    raw=name_key(core_name(name,item["unit"]))
    raw=re.sub(r"^~","",raw)
    # Reject known non-fresh false positives in the broad produce catalogue.
    if re.search(r"перец (?:черный|зеленый).*(?:дроблен|горошк)|mutti|томатная паста|заморож|морожен|с/м|маринован|солен|квашен|консерв|сушен|сухофрукт",raw):
        return None
    if sku(item)=="00000002596" and raw=="петрушка":raw="петрушка кудрявая"
    if sku(item)=="00000002421" and raw=="апельсины":raw="апельсины для сока"
    if sku(item)=="00-00000087" and raw=="руккола 125" and unit=="шт":raw="руккола 125 г"
    # Exact packaging aliases, including printed weights. No kg conversion for
    # differently packed goods. Kilogram-priced produce stays in kilograms.
    if raw in PACKED:return (PACKED[raw],unit)
    if raw in ALIASES:return (ALIASES[raw],unit)
    if raw in ADDITIONAL:return (raw,unit)
    if raw=="морковь очищенная в/у 1 кг стандарт":return (raw,unit)
    return legacy_identity(name,item["unit"])

def totals(docs):
    groups=defaultdict(lambda:{"qty":Decimal(0),"sum":Decimal(0),"price_sum":Decimal(0),"observation_count":0,"sources":[]})
    excluded=Counter()
    for d in docs:
        for i in d["items"]:
            k=product(i);q=dec(i["qty"]);s=dec(i["sum"])
            if k is None or q<=0 or s<=0:
                excluded[i["name"]]+=1
                continue
            # The immutable receipt snapshot stores quantity and accepted total.
            # Recover each factual unit price independently; quantity is NOT
            # a weight, neither inside the week nor between product groups.
            unit_price=s/q
            g=groups[k];g["qty"]+=q;g["sum"]+=s
            g["price_sum"]+=unit_price;g["observation_count"]+=1
            g["sources"].append({"date":d["date"],"supplier":d["supplier"],"invoice":d["invoice"],"line":i.get("line"),"name":i["name"],"qty":float(q),"sum":float(s),"price":float(unit_price)})
    return {k:{**g,"price":g["price_sum"]/Decimal(g["observation_count"])} for k,g in groups.items()},excluded

def cutoff_from_scan(source):
    # A successful scan after Monday 00:00 Moscow proves the prior calendar
    # week was in the scanned interval, even if there were no Sunday receipts.
    assert source.get("invoiceErrors")==0 and source.get("schemaVersion")==1
    t=datetime.fromisoformat(source["generatedAt"].replace("Z","+00:00"))
    local=t.astimezone(timezone(timedelta(hours=3))).date()
    return monday(local)-timedelta(days=1)

def freeze(source,old=None):
    cutoff=cutoff_from_scan(source)
    prior=date.fromisoformat(old["through"]) if old else START-timedelta(days=1)
    if cutoff<=prior:return old
    # Freeze all completed weeks once; subsequent daily uploads do not
    # silently alter the existing weekly index.
    if old:
        assert date.fromisoformat(source["scanStart"])<=prior+timedelta(days=1), "Scan does not cover the new week"
    docs=[d for d in source["invoices"] if max(START,prior+timedelta(days=1))<=day(d["date"])<=cutoff]
    chosen,audit=deduplicate(docs)
    return {"schema":SNAPSHOT_SCHEMA,"through":cutoff.isoformat(),"sourceGeneratedAt":source["generatedAt"],
            "invoices":(old["invoices"] if old else [])+chosen,
            "duplicateAudit":(old["duplicateAudit"] if old else [])+audit}

def build(snapshot):
    through=date.fromisoformat(snapshot["through"])
    assert through.weekday()==6 and through>=START
    by_week=defaultdict(list)
    for d in snapshot["invoices"]:
        dt=day(d["date"])
        assert START<=dt<=through
        by_week[monday(dt)].append(d)
    latest={};points=[];base=Decimal(100);last_value=base;excluded=Counter();seen=set();compared=set()
    w=monday(START)
    while w<=through:
        first=max(w,START);end=w+timedelta(days=6)
        g,ex=totals(by_week[w]);excluded.update(ex);seen.update(g)
        matches=[];unmatched=[];ratios=[]
        for k,v in sorted(g.items()):
            if k not in latest:
                unmatched.append({"name":k[0],"unit":k[1],"price":float(v["price"]),"qty":float(v["qty"])})
                continue
            old_week,old=latest[k]
            ratios.append(v["price"]/old["price"])
            compared.add(k)
            matches.append({"name":k[0],"unit":k[1],"oldWeek":old_week.isoformat(),
                            "oldDate":max(day(s["date"]) for s in old["sources"]).isoformat(),
                            "oldPrice":float(old["price"]),"newPrice":float(v["price"]),
                            "qty":float(v["qty"]),"sum":float(v["sum"]),
                            "previousObservations":old["observation_count"],"currentObservations":v["observation_count"],
                            "previousSources":old["sources"],"currentSources":v["sources"],
                            "previousWeek":old_week==w-timedelta(days=7)})
        if not points:
            assert g, "Base week has no receipts"
            value=100.0;change=None
        elif ratios:
            # Every product contributes one equally weighted price relative.
            # Each accepted price observation also has equal weight within its week.
            factor=sum(ratios,Decimal(0))/Decimal(len(ratios));last_value*=factor
            value=float(round(last_value,1));change=float(round((factor-1)*100,1))
        else:
            value=None;change=None
        point={"key":first.isoformat(),"weekStart":w.isoformat(),"weekEnd":end.isoformat(),
               "label":first.strftime("%d.%m")+"–"+end.strftime("%d.%m"),
               "value":value,"change":change,"includedProducts":len(g),"commonProducts":len(matches),
               "previousWeekProducts":sum(m["previousWeek"] for m in matches),
               "comparisonMethod":METHOD,"matches":matches,"unmatchedProducts":unmatched}
        if not points:point["basePoint"]=True
        if value is None:point["noComparableProducts"]=True
        points.append(point)
        for k,v in g.items():latest[k]=(w,v)
        w+=timedelta(days=7)
    last=points[-1]
    return {"method":METHOD,"aggregation":"equal_product_weight","withinWeekAggregation":"arithmetic_mean_unit_prices","missingPricePolicy":"last_observed_week_exclude_absent","methodFrom":START.isoformat(),"baseKey":START.isoformat(),"baseLabel":points[0]["label"],
            "supplier":"Все поставщики · DocsInBox","scope":"fresh_produce","scopeLabel":"Фрукты / овощи / салаты",
            "through":through.isoformat(),"current":last["value"],"prevChange":last["change"],
            "periodChange":round(last["value"]-100,1) if last["value"] is not None else None,
            "commonProducts":last["commonProducts"],"uniqueProducts":len(seen),"uniqueComparedProducts":len(compared),
            "receiptCount":len(snapshot["invoices"]),"excludedDuplicateCount":len(snapshot["duplicateAudit"]),
            "excludedProducts":dict(sorted(excluded.items())),"points":points}
