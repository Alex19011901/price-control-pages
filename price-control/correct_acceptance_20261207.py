#!/usr/bin/env python3
"""Append verified Aish invoices December 4–6 and preserve all pre-4 December data."""
import ast, json, re
from decimal import Decimal, ROUND_FLOOR
from pathlib import Path
from copy import deepcopy
from fresh_produce_scope import is_fresh_produce

PC=Path(__file__).resolve().parent
def read(n): return json.loads((PC/n).read_text(encoding="utf-8"))
def write(n,d): (PC/n).write_text(json.dumps(d,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
def dec(n): return Decimal(str(n))
def r2(n): return float((n*100+Decimal("0.5")).to_integral_value(rounding=ROUND_FLOOR)/100)
def iso(n): return "-".join(reversed(n.split(".")))
def core_name(name,unit):
    s=re.sub(r"\s+"," ",name.replace("\u00a0"," ")).strip()
    s=re.sub(r",\s*"+re.escape(unit)+r"\s*\([^)]*\)\s*$","",s,flags=re.I)
    return re.sub(r",\s*"+re.escape(unit)+r"\s*$","",s,flags=re.I).strip()
def code(name):
    m=re.search(r"\(([^()]*)\)\s*$",name)
    assert m, name
    return m.group(1)
audit=read("import_20261204_07_accepted.json")
assert audit["acceptanceVerified"]
price=read("price_20261201_selected.json")
assert (audit["startIso"],audit["endIso"],audit["unreadable"],audit["pagesScanned"],audit["auditedInvoiceCount"])==("2026-12-04","2026-12-07",0,80,13)
assert len(audit["invoices"])==8 and price["sourceValidDate"]=="01.12.2026"
assert price["originalSha256"]=="930e2d4c2fb736044a1092c00e245ac68e2bd80f20517d5d2eb3aba22f44e1e9"
prices={r["sourceRow"]:r for r in price["rows"]}
assert len(prices)==len(price["rows"])
# Exact source SKU plus verified product name and unit/pack. No matching by receipt price.
# The receipt SKU retains the actual item identity; prices refer to the supplied 01.12 workbook.
rules={
 "00000002418":(101,1),"00000002421":(102,1),"00000002426":(86,1),
 "00000002448":(121,1),"00000002502":(122,1),"00000002496":(29,1),
 "00000002551":(36,1),"00000000178":(165,1),"00000002604":(53,1),
 "00000002611":(92,1),"00000002618":(73,.125),"00000002644":(68,1),
 "00000002647":(71,1),"00000002689":(52,.25),"00000002726":(10,1),
 "00000002428":(19,1),"00000002443":(120,1),"00000002545":(111,1),
 "00000002571":(41,1),"00000002597":(15,1),"00000002605":(54,1),
 "00000002631":(64,1),"00000002698":(17,1),"00000002464":(106,1),
 "00000000621":(460,1),"00000002472":(20,1),"00000002489":(26,1),
 "00000002493":(27,1),"00000002515":(109,1),"00000002653":(57,1),
 "УТ000001275":(585,1),"00000000144":(159,1),"00000002733":(113,1)
}
unmatched={
 "00000001289":"Моцарелла Трополини Экстра 2 кг: в прайсе другие марки или фасовка.",
 "00000003255":"Батон Нарезной 400 г нарезанный: в прайсе белый батон 400 г без указания нарезки.",
 "УТ000000523":"Гауда BIBERTALER 45%: в прайсе Гауда 48%; разные характеристики."
}
aliases=read("aish_price_aliases.json")
assert any(r["receiptName"]=="Апельсины" and r["priceName"]=="Апельсины для сока" for r in aliases["aliases"])
assert any(r["receiptName"]=="Оливки целые, без косточки, ж/б, 300 мл. / 280 гр." and r["priceName"]=="Оливки Слер б/к 280гр" for r in aliases["aliases"])
full=read("full.json"); slices=read("invoice_price_slices.json")
assert full["currentKey"]=="2026-12-06"
cutoff="2026-12-04"
closed=deepcopy([p for p in full["periods"] if p["key"]<cutoff])
old_slices=deepcopy([s for s in slices["slices"] if iso(s["supplyDate"])<cutoff])
old_indices=deepcopy(full["indexGroups"])
old_04=next(p for p in full["periods"] if p["key"]==cutoff)
old_04_slice=next(s for s in slices["slices"] if s["invoice"]=="УТАГ0003535")
# Assert that previously verified exact prices survive; approved aliases were
# wrongly excluded on 04.12 and are restored using the current source rows.
for r in old_04_slice["rows"]:
    if not r.get("unmatched"):
        source=prices[r["sourceRow"]]
        assert source["name"].strip()==r["priceSourceName"].strip() and source["unit"]==r["sourceUnit"],r
        assert dec(source["price"])==dec(r.get("sourcePrice",r["price"])),r
docs=sorted([d for d in audit["invoices"] if "айш гарден" in d["supplier"].lower()],key=lambda d:iso(d["date"]))
assert [(d["date"],d["number"]) for d in docs]==[("04.12.2026","УТАГ0003535"),("05.12.2026","УТАГ0003543"),("06.12.2026","3543")]
new_periods=[];new_slices=[];summary=[]
for d in docs:
    rows=[];sr=[];overpay=Decimal(0)
    for i in d["items"]:
        name=core_name(i["name"],i["unit"]);sku=code(i["name"])
        # Explicit user exclusions from the price comparison only.
        if sku in {"00000001289","00000003255"}: continue
        q,total=dec(i["count"]),dec(i["sum"])
        assert q>0 and total>=0
        fact=r2(total/q)
        if sku in rules:
            src,weight=rules[sku];p=prices[src]
            u=i["unit"].lower().rstrip(".")
            assert (weight==1 and u==p["unit"]) or (weight in (.125,.25) and u=="шт" and p["unit"]=="кг")
            if weight==.125: assert "125 гр" in name.lower()
            if weight==.25: assert "250 гр" in name.lower()
            value=r2(dec(p["price"])*dec(weight))
            delta=r2(dec(fact)-dec(value));impact=total-dec(value)*q
            overpay+=max(Decimal(0),impact)
            status="ABOVE" if delta>0 else "BELOW" if delta<0 else "EQUAL"
            row={"name":name,"unit":i["unit"],"price":value,"priceSourceName":p["name"].strip(),"sourceRow":src,"sourceUnit":p["unit"],"matchMethod":"verified exact product and unit"}
            if weight!=1:
                row.update(sourcePrice=p["price"],formula=f'{p["price"]} ₽/кг × {weight} кг',matchMethod="confirmed exact package weight")
            if sku in {"00000002421","00000000178","00000000144","00000002733"}:row["matchMethod"]="user-confirmed exact alias"
        else:
            assert sku in unmatched,(sku,name)
            value=delta=None;impact=Decimal(0);status="UNMATCHED"
            row={"name":name,"unit":i["unit"],"unmatched":True,"reason":unmatched[sku]}
        sr.append(row)
        rows.append([i["name"],d["date"],d["number"],i["count"],i["unit"],value,fact,delta,r2(impact),status])
    day=iso(d["date"])
    p={"key":day,"label":"Поставка "+d["date"][:5],"supplier":"Айш Гарден","start":d["date"],"end":d["date"],"docs":1,"rows":len(rows),"above":sum(r[9]=="ABOVE" for r in rows),"below":sum(r[9]=="BELOW" for r in rows),"equal":sum(r[9]=="EQUAL" for r in rows),"unmatched":sum(r[9]=="UNMATCHED" for r in rows),"overpay":r2(overpay),"priceDocumentDate":"01.12.2026","indexGroup":"aish_garden","rowsData":rows}
    new_periods.append(p)
    new_slices.append({"invoice":d["number"],"supplyDate":d["date"],"source":price["source"],"sourceValidDate":price["sourceValidDate"],"rows":sr})
    summary.append({"date":d["date"],"rows":p["rows"],"matched":p["rows"]-p["unmatched"],"above":p["above"],"below":p["below"],"equal":p["equal"],"unmatched":p["unmatched"],"overpay":p["overpay"],"unmatchedRows":[r[0] for r in rows if r[9]=="UNMATCHED"],"aboveRows":[r for r in rows if r[9]=="ABOVE"]})
assert [p["rows"] for p in new_periods]==[sum(code(i["name"]) not in {"00000001289","00000003255"} for i in d["items"]) for d in docs]
assert all(p["unmatched"]==0 and p["overpay"]==0 for p in new_periods)
assert any("Маслины" in r[0] and r[5]==104 and r[9]=="EQUAL" for r in new_periods[0]["rowsData"])
assert any("Яблоки голден" in r[0] and r[5]==234 and r[9]=="EQUAL" for r in new_periods[0]["rowsData"])
assert not any("BIBERTALER" in r[0] or "Матиас" in r[0] for p in new_periods for r in p["rowsData"] if r[1]=="06.12.2026")
assert not any("Тесто слоеное" in r[0] for r in new_periods[1]["rowsData"])
assert new_periods[1]["overpay"]==0
# Reuse the exact existing approved index mathematics, without executing the
# historical importer (which is pinned to November) or rebuilding closed points.
tree=ast.parse((PC/"build_full_history.py").read_text(encoding="utf-8"))
names={"_norm","_core_name","_period_price_qty_map","_fresh_produce_price_qty_map","_weighted_index_change"}
funcs=[node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name in names]
assert len(funcs)==len(names)
exec(compile(ast.Module(body=funcs,type_ignores=[]),str(PC/"build_full_history.py"),"exec"),globals())
all_periods={p["key"]:p for p in closed+new_periods}
for group in ("aish_garden","unified_produce"):
    index=full["indexGroups"][group]
    old=deepcopy([p for p in index["points"] if p["key"]<cutoff])
    index["points"]=deepcopy(old)
    baseline=next(p for p in reversed(old) if p["value"] is not None)
    for p in new_periods:
        factor,common=_weighted_index_change(all_periods[baseline["key"]],p)
        value=round(baseline["value"]*factor,1) if factor is not None else None
        point={"key":p["key"],"label":p["start"][:5],"value":value,"commonProducts":common,
            "includedProducts":len(_fresh_produce_price_qty_map(p)),
            **({"noComparableProducts":True} if factor is None else {"comparisonBaseKey":baseline["key"]})}
        index["points"].append(point)
        index.update(current=value,prevChange=round((value/baseline["value"]-1)*100,1) if value is not None else None,periodChange=round(value-100,1) if value is not None else None,commonProducts=common,previousCommonProducts=baseline.get("commonProducts"))
        if value is not None: baseline=point
    if group=="unified_produce":
        index["sinceSupplierChange"]=round((index["current"]/index["transition"]["before"]-1)*100,1) if index["current"] is not None else None
    assert index["points"][:len(old)]==old
full["currentKey"]=new_periods[-1]["key"];full["generatedAt"]=audit["generatedAt"]
full["periods"]=list(reversed(new_periods))+closed
slices["slices"]=old_slices+new_slices
assert [p for p in full["periods"] if p["key"]<cutoff]==closed
assert full["indexGroups"]["paradis"]==old_indices["paradis"] and full["indexGroups"]["interfood"]==old_indices["interfood"]
assert len({r[2] for p in full["periods"] for r in p["rowsData"]})==sum(p["docs"] for p in full["periods"])
write("full.json",full);write("current.json",{"generatedAt":audit["generatedAt"],"week":new_periods[-1]})
write("invoice_price_slices.json",slices)
print("DECEMBER_PRICE_RECONCILED "+json.dumps(summary,ensure_ascii=False))
print("DECEMBER_INDEX "+json.dumps({g:full["indexGroups"][g]["points"][-3:] for g in ("aish_garden","unified_produce")},ensure_ascii=False))
