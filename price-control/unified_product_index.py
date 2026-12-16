"""Continuous supplier-independent fresh-produce price index.

Use verified price-list prices on archived receipt rows, not their actual
invoice price. Current quantities weight the comparison; each product uses
its latest verified comparable price before the current period, with no
lookback limit. Historical receipts, reconciliation and overpayments are
never changed by the index calculation.
"""
from collections import defaultdict
from copy import deepcopy
from datetime import datetime
from decimal import Decimal
import re
from fresh_produce_scope import is_fresh_produce

METHOD = "latest_product_price_v2"
START = "2026-05-20"

def norm(s):
    return re.sub(r"\s+", " ", str(s or "").replace("\u00a0"," ").lower().replace("ё","е")).strip()

def name_key(s):
    s = norm(s)
    s = re.sub(r"^[!/*+\s]+", "", s)
    s = re.sub(r"(?<=\d),(?=\d)", ".", s)
    s = re.sub(r"[<>(),]", " ", s)
    s = re.sub(r"(?<=\d)\s*(?:гр|г)(?=\s|/|\.|$)", " г", s)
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

# Additional exact name variants already documented in the purchase-history
# catalogue. Keep origins/brands/sizes and material preparation distinct.
group("перец сладкий красный", "перец красный", "перец красный 1-кат", "перец болгарский красный стандарт")
group("перец сладкий желтый", "перец желтый", "перец желтый 1-кат", "перец болгарский желтый стандарт")
group("петрушка листовая", "петрушка", "петрушка стандарт")
group("грибы вешенки", "грибы вешенка", "грибы вешенки стандарт")
group("грибы шампиньоны", "грибы шампиньоны средние", "грибы шампиньоны средние 1-кат", "грибы шампиньоны средние стандарт")
group("виноград ред глоб", "виноград ред глоб выс/кат", "виноград розовый ред глоб с/к")
group("мята", "мята выс/кат")
group("шпинат", "шпинат выс/кат")
group("салат радичио", "радиччо стандарт", "радиччо")
group("капуста белокочанная", "капуста б/к стандарт")
group("картофель сладкий батат", "картофель батат стандарт")
group("апельсины для сока", "апельсины для сока стандарт", "апельсины сок", "апельсины д/с")
group("томаты средние", "помидоры")
group("лук красный", "лук красный стандарт")
group("лук репчатый", "лук репчатый стандарт")
group("лук зеленый", "лук зеленый стандарт")
group("лук шалот", "лук шалот стандарт")
group("лук порей", "лук-порей", "лук порей стандарт")
group("лайм", "лайм стандарт")
group("кабачки", "кабачки стандарт")
group("тыква круглая", "тыква круглая стандарт")
group("сельдерей стебель", "стебель сельдерей стандарт")
group("корень сельдерея", "корень сельдерей стандарт")
group("морковь мытая", "морковь мытая стандарт")
group("томаты плам сливовидные", "томаты плам сливовидные стандарт")
group("томаты красные", "томаты красные стандарт")
group("дыня торпеда", "дыня торпеда стандарт")
group("огурцы бакинские выс/кат", "огурцы бакинские выс/кат")
group("голубика свежая", "голубика стандарт", "голубика свежая кг")
group("клубника свежая", "клубника стандарт")
group("авокадо зеленое", "авокадо зеленое стандарт")
group("абрикос", "абрикос стандарт")
group("ежевика", "ежевика стандарт")
group("малина", "малина стандарт")
group("капуста цветная", "капуста цветная стандарт")
group("мандарины", "мандарины б/к")
group("салат айсберг", "айсберг стандарт")
group("томат черри красные 250 г", "томаты черри красные 250г стандарт", "помидоры черри красные 250г/шт")
group("руккола 125 г", "руккола 125г стандарт")

def identity(name, unit):
    raw = core_name(name, unit)
    n = name_key(raw)
    u = norm(unit).rstrip(".")
    # Verified existing catalogue mappings for otherwise ambiguous short names.
    # Supplier is never part of the resulting comparable-product key.
    code_match = re.search(r"\(([^()]*)\)\s*$", str(name))
    code = code_match.group(1).lower() if code_match else ""
    if code == "00000002421" and n == "апельсины":
        n = "апельсины для сока"
    if code == "00-00000087" and n == "руккола 125" and u == "шт":
        n = "руккола 125 г"
    canonical = ALIASES.get(n, n)
    if not is_fresh_produce(canonical) and canonical != "мандарины":
        return None
    return (canonical, u)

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
    start, end = day(current["start"]), day(current.get("end", current["start"]))
    assert start <= end
    current_rows = [(current,r) for r in current["rowsData"] if start <= day(r[1]) <= end]
    assert len(current_rows) == len(current["rowsData"]), (current["key"], "rows outside period")
    current_map = aggregate(current_rows)
    by_day = defaultdict(list)
    for p in periods:
        for r in p.get("rowsData", []):
            d = day(r[1])
            if d < start:
                by_day[d].append((p,r))
    latest = {}
    for d in sorted(by_day, reverse=True):
        for k,v in aggregate(by_day[d]).items():
            if k not in latest:
                latest[k]=(d,v)
    numerator=denominator=Decimal(0)
    matches=[];unmatched=[]
    for k,v in sorted(current_map.items()):
        if k not in latest:
            unmatched.append({"name":k[0],"unit":k[1],"price":float(v["price"]),"qty":float(v["qty"])})
            continue
        d,previous=latest[k]
        numerator+=v["price"]*v["qty"]
        denominator+=previous["price"]*v["qty"]
        matches.append({"name":k[0],"unit":k[1],"oldDate":d,"oldPrice":float(previous["price"]),"newPrice":float(v["price"]),"qty":float(v["qty"]),"previousSources":previous["sources"],"currentSources":v["sources"]})
    return (float(numerator/denominator) if denominator>0 else None,matches,unmatched)

def rebuild_unified_index(periods):
    ordered = sorted(periods, key=lambda p:p["key"])
    assert ordered and ordered[0]["key"] == START
    assert len({p["key"] for p in ordered}) == len(ordered)
    points=[]
    for i, current in enumerate(ordered):
        start = day(current["start"])
        end = day(current.get("end", current["start"]))
        assert current["key"] == start and start <= end
        if i:
            assert day(ordered[i-1].get("end",ordered[i-1]["start"])) < start, "Overlapping periods"
        label = current["start"][:5] if start == end else current["start"][:5]+"–"+current["end"][:5]
        if i == 0:
            initial = aggregate([(current,r) for r in current["rowsData"]])
            assert initial
            points.append({"key":current["key"],"label":label,"value":100,
                           "commonProducts":0,"includedProducts":len(initial),"comparisonMethod":METHOD,
                           "basePoint":True})
            continue
        factor,matches,unmatched = calculate(ordered[:i],current)
        baseline = next(p for p in reversed(points) if p["value"] is not None)
        value = round(baseline["value"]*factor,1) if factor is not None else None
        point = {"key":current["key"],"label":label,"value":value,
                 "commonProducts":len(matches),"includedProducts":len(matches)+len(unmatched),
                 "comparisonMethod":METHOD,"comparisonBaseKey":baseline["key"],
                 "matches":matches,"unmatchedProducts":unmatched}
        if value is None:
            point["noComparableProducts"]=True
        points.append(point)
    last = points[-1]
    prior = next((p for p in reversed(points[:-1]) if p["value"] is not None), None)
    value = last["value"]
    return {"supplier":"Все поставщики","scope":"fresh_produce","scopeLabel":"Фрукты / овощи / салаты",
            "baseKey":START,"baseLabel":points[0]["label"],"method":METHOD,"methodFrom":START,
            "current":value,
            "prevChange":round((value/prior["value"]-1)*100,1) if value is not None and prior else None,
            "periodChange":round(value-100,1) if value is not None else None,
            "commonProducts":last["commonProducts"],
            "previousCommonProducts":prior["commonProducts"] if prior else None,"points":points}

def update_unified_index(index, periods, current):
    if index.get("method") in ("weekly_docs_actual_v1", "weekly_docs_equal_prices_v2"):
        # Daily price-list imports must never change the closed weekly index.
        return index["points"][-1]
    key=current["key"]
    assert key>=START
    assert not any(p["key"]>key for p in index["points"]), "Cannot modify an earlier point"
    assert not any(p["key"]>key for p in periods)
    all_periods=[p for p in periods if p["key"]!=key]+[current]
    rebuilt=rebuild_unified_index(all_periods)
    if index.get("method")==METHOD:
        assert [p for p in rebuilt["points"] if p["key"]<key] == [p for p in index["points"] if p["key"]<key], "Historical index inputs changed"
    index.clear()
    index.update(rebuilt)
    return index["points"][-1]
