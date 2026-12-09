"""Supplier-independent fresh-produce price index from last verified prices.

Only today's open point is recalculated. Historical receipt reconciliation,
price sources, and archived index points are immutable. Never use fuzzy
matching or receipt prices in place of verified price-list prices.
"""
from collections import defaultdict
from copy import deepcopy
from datetime import datetime
from decimal import Decimal
import re
from fresh_produce_scope import is_fresh_produce

METHOD = "latest_product_price_v1"
START = "2026-12-09"

def norm(s):
    return re.sub(r"\s+", " ", str(s or "").replace("\u00a0"," ").lower().replace("ё","е")).strip()

def name_key(s):
    s = norm(s)
    s = re.sub(r"^[!/*+\s]+", "", s)
    s = re.sub(r"[<>(),]", " ", s)
    s = re.sub(r"\.(?=\s|$)", " ", s)
    return re.sub(r"\s+", " ", s).strip()

def core_name(name, unit):
    s = str(name or "").strip()
    u = re.escape(str(unit or ""))
    s = re.sub(r",\s*"+u+r"\s*\([^()]*\)\s*$","",s,flags=re.I)
    s = re.sub(r",\s*"+u+r"\s*$","",s,flags=re.I)
    return s.strip()

# Explicit product identities already present in the approved purchase-history
# and produce views. These are name equivalences, not fuzzy price-list matching.
# Distinct sorts, brands, sizes, origin-specific tomato groups and elite potato
# are kept separate. No supplier enters the product key.
ALIASES = {}
def group(canonical, *names):
    for name in (canonical, *names):
        k = name_key(name)
        assert k not in ALIASES or ALIASES[k] == canonical
        ALIASES[k] = canonical

group("груша конференц", "груши конференц", "груша конференц стандарт", "груша конференц 1-кат")
group("салат лолло росса", "лолло росса", "лолло россо", "салат лолло россо кг.", "салат лолло россо", "лолло росса стандарт", "салат лолло росса стандарт")
group("огурцы кураж", "огурцы кураж выс/кат", "огурцы кураж короткоплодные стандарт", "огурцы кураж тепличные", "огурцы кураж стандарт")
group("редис красный", "редис красный стандарт", "редис красный рф", "редис красный вес")
group("ананас дель монте спелые 5-6", "ананас дель монте спелые (5-6)")
group("базилик зеленый", "базилик зеленый стандарт", "базилик зеленый импорт")
group("мята", "мята свежая", "мята стандарт")
group("укроп", "укроп свежий", "укроп стандарт")
group("имбирь", "имбирь корень", "имбирь стандарт")
group("тимьян", "тимьян свежий", "тимьян стандарт")
group("капуста белокочанная", "капуста б/к", "капуста белокочанная стандарт")
group("салат романо", "романо", "салат романо импорт", "салат романо стандарт")
group("салат радичио", "салат радиччо", "салат радичо", "радичио", "салат радичио стандарт")
group("авокадо хасс", "авокадо хаас", "авокадо хас", "авокадо хаас стандарт", "авокадо хасс стандарт")
group("виноград ред глоб", "виноград красный ред глоб", "виноград ред глоб стандарт")
group("грибы вешенки", "вешенки", "вешенки стандарт")
group("грибы шампиньоны", "шампиньоны", "шампиньоны стандарт")
group("картофель мини", "картофель мини стандарт")
group("картофель сладкий батат", "батат", "картофель батат")
group("редис дайкон", "дайкон", "редис дайкон стандарт")
group("огурцы длинноплодные", "огурцы длиноплодные", "огурцы длинноплодные стандарт")
group("томаты розовые", "помидоры розовые", "томаты розовые стандарт")
group("томаты розовые дагестан", "помидоры розовые дагестан")
group("томаты на ветке", "помидоры на ветке")
group("томат черри красные 250 г", "томаты черри красные 250 гр", "томаты черри красные 250 г", "помидоры черри красные 250 гр")
group("руккола 125 г", "руккола 125 гр.", "руккола 125 г стандарт", "салат руккола 125 гр")
group("яблоки голден", "яблоки голден сорт 1", "яблоки гольден", "яблоки голден стандарт")
group("мандарины", "мандарин", "мандарины стандарт")
group("грейпфрут", "грейпфруты", "грейпфрут стандарт")
group("фенхель", "фенхель стандарт")
group("кинза", "кинза стандарт", "кинза выс/кат")
group("розмарин", "розмарин стандарт")
group("свекла", "свекла стандарт")
group("картофель", "картофель стандарт")
group("киви", "киви стандарт")
group("лимоны", "лимон", "лимоны стандарт", "лимон стандарт")
group("шпинат", "шпинат свежий", "шпинат стандарт")
group("петрушка кудрявая", "петрушка кудрявая стандарт", "петрушка кудрявая выс/кат")
group("петрушка листовая", "петрушка листовая стандарт")
group("салат айсберг", "айсберг", "салат айсберг стандарт")
group("ананас голд", "ананас сорт голд", "ананас голд стандарт")
group("баклажаны импорт", "баклажаны импортные", "баклажаны имп", "баклажаны импорт стандарт")

def identity(name, unit):
    raw = core_name(name, unit)
    n = name_key(raw)
    if not is_fresh_produce(n):
        return None
    u = norm(unit).rstrip(".")
    return (ALIASES.get(n,n), u)

def day(s):
    return datetime.strptime(s,"%d.%m.%Y").date().isoformat()

def dec(v):
    return Decimal(str(v))

def aggregate(rows):
    # For same product/unit on the same day, weight multiple prices by accepted
    # quantity, rather than choosing an arbitrary supplier.
    totals = defaultdict(lambda: {"qty":Decimal(0),"cost":Decimal(0),"sources":[]})
    for p,r in rows:
        if len(r)<10 or r[5] is None: continue
        k = identity(r[0],r[4])
        if k is None: continue
        q, price = dec(r[3]),dec(r[5])
        if not (q>0 and price>0): continue
        a = totals[k]
        a["qty"] += q; a["cost"] += q*price
        a["sources"].append({"name":r[0],"supplier":p.get("supplier"),"invoice":r[2],"date":r[1],"price":float(price),"qty":float(q)})
    return {k:{**v,"price":v["cost"]/v["qty"]} for k,v in totals.items()}

def calculate(periods, current):
    target = day(current["start"])
    current_rows = [(current,r) for r in current["rowsData"] if day(r[1])==target]
    current_map = aggregate(current_rows)
    by_day = defaultdict(list)
    for p in periods:
        for r in p.get("rowsData",[]):
            d = day(r[1])
            if d<target: by_day[d].append((p,r))
    latest = {}
    for d in sorted(by_day,reverse=True):
        for k,v in aggregate(by_day[d]).items():
            if k not in latest: latest[k]=(d,v)
    numerator=denominator=Decimal(0);matches=[];unmatched=[]
    for k,v in sorted(current_map.items()):
        if k not in latest:
            unmatched.append({"name":k[0],"unit":k[1],"price":float(v["price"]),"qty":float(v["qty"])})
            continue
        d,previous=latest[k]
        numerator+=v["price"]*v["qty"]
        denominator+=previous["price"]*v["qty"]
        matches.append({"name":k[0],"unit":k[1],"oldDate":d,"oldPrice":float(previous["price"]),"newPrice":float(v["price"]),"qty":float(v["qty"]),"previousSources":previous["sources"],"currentSources":v["sources"]})
    return (float(numerator/denominator) if denominator>0 else None,matches,unmatched)

def update_unified_index(index, periods, current):
    key=current["key"]
    assert key>=START, "Closed legacy methodology must not be rewritten"
    assert not any(p["key"]>key for p in index["points"]), "Cannot modify an earlier point"
    old=deepcopy([p for p in index["points"] if p["key"]<key])
    baseline=next(p for p in reversed(old) if p["value"] is not None)
    factor,matches,unmatched=calculate(periods,current)
    value=round(baseline["value"]*factor,1) if factor is not None else None
    point={"key":key,"label":current["start"][:5],"value":value,
           "commonProducts":len(matches),"includedProducts":len(matches)+len(unmatched),
           "comparisonMethod":METHOD,"comparisonBaseKey":baseline["key"],
           "matches":matches,"unmatchedProducts":unmatched}
    if value is None: point["noComparableProducts"]=True
    index["points"]=old+[point]
    index.update(method=METHOD,methodFrom=START,current=value,
                 prevChange=round((value/baseline["value"]-1)*100,1) if value is not None else None,
                 periodChange=round(value-100,1) if value is not None else None,
                 commonProducts=len(matches),previousCommonProducts=baseline.get("commonProducts"))
    if index.get("transition"):
        index["sinceSupplierChange"]=round((value/index["transition"]["before"]-1)*100,1) if value is not None else None
    assert index["points"][:-1]==old
    return point
