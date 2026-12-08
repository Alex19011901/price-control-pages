#!/usr/bin/env python3
"""Append verified December 8 Aish deliveries only; use the attached 08.12 price."""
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
def norm_unit(n): return n.lower().strip().rstrip(".")
day="2026-12-08"; date="08.12.2026"
audit=read("import_20261208_accepted.json"); price=read("price_20261208_selected.json")
assert audit["auditRunId"]==48065278428 and price["sourceValidDate"]==date
assert price["originalSha256"]=="f729a945a97b84811f98cf07579cb1d736f570e53c522064c42ef2e60f6eabb0"
docs=[d for d in audit["invoices"] if "айш гарден" in d["supplier"].lower()]
assert len(docs)==1 and docs[0]["number"]=="УТАГ0003570" and len(docs[0]["items"])==29
rules={r["line"]:r for r in price["rows"]}; assert len(rules)==29
full=read("full.json"); slices=read("invoice_price_slices.json")
assert full["currentKey"] in ("2026-12-06",day)
closed=deepcopy([p for p in full["periods"] if p["key"]<day])
assert len(closed)==len([p for p in full["periods"] if p["key"]!=day])
old_slices=deepcopy([s for s in slices["slices"] if s["supplyDate"]!=date])
old_indices=deepcopy(full["indexGroups"])
d=docs[0]; rows=[]; sr=[]; overpay=Decimal(0)
for i in d["items"]:
    q,total=dec(i["count"]),dec(i["sum"]); assert q>0 and total>=0
    m=re.fullmatch(r"(.*),\s*"+re.escape(i["unit"])+r"\s*\(([^()]*)\)",i["name"])
    assert m, i["name"]
    name,sku=m.group(1).strip(),m.group(2)
    fact=r2(total/q)
    if i["line"] in rules:
        p=rules[i["line"]];assert p["sku"]==sku and p["receiptName"]==name
        factor=dec(p["factor"]); unit=norm_unit(i["unit"])
        assert (factor==1 and unit==p["unit"]) or (factor==Decimal(".25") and unit=="шт" and p["unit"]=="кг" and "250 гр" in name)
        value=r2(dec(p["price"])*factor)
        delta=r2(dec(fact)-dec(value));impact=total-dec(value)*q
        overpay+=max(Decimal(0),impact)
        status="ABOVE" if delta>0 else "BELOW" if delta<0 else "EQUAL"
        row={"name":name,"unit":i["unit"],"price":value,"priceSourceName":p["name"],"sourceRow":p["sourceRow"],"sourceUnit":p["unit"],"matchMethod":"verified exact product and unit"}
        if p.get("confirmation"):row["matchMethod"]=p["confirmation"]
        if factor!=1:row.update(sourcePrice=p["price"],formula=f'{p["price"]} ₽/кг × {factor} кг',matchMethod="confirmed exact package weight")
    else:
        p=price["unmatched"][0];assert (p["line"],p["sku"],p["name"])==(i["line"],sku,name)
        value=delta=None;impact=Decimal(0);status="UNMATCHED"
        row={"name":name,"unit":i["unit"],"unmatched":True,"reason":p["reason"]}
    rows.append([i["name"],date,d["number"],i["count"],i["unit"],value,fact,delta,r2(impact),status]);sr.append(row)
period={"key":day,"label":"Поставка 08.12","supplier":"Айш Гарден","start":date,"end":date,"docs":1,"rows":len(rows),"above":sum(r[9]=="ABOVE" for r in rows),"below":sum(r[9]=="BELOW" for r in rows),"equal":sum(r[9]=="EQUAL" for r in rows),"unmatched":sum(r[9]=="UNMATCHED" for r in rows),"overpay":r2(overpay),"priceDocumentDate":date,"indexGroup":"aish_garden","rowsData":rows}
assert period["rows"]==29 and period["unmatched"]==0
tree=ast.parse((PC/"build_full_history.py").read_text(encoding="utf-8"))
names={"_norm","_core_name","_period_price_qty_map","_fresh_produce_price_qty_map","_weighted_index_change"}
funcs=[node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name in names]
assert len(funcs)==len(names)
exec(compile(ast.Module(body=funcs,type_ignores=[]),str(PC/"build_full_history.py"),"exec"),globals())
all_periods={p["key"]:p for p in closed+[period]}
for group in ("aish_garden","unified_produce"):
    index=full["indexGroups"][group];old=deepcopy([p for p in index["points"] if p["key"]<day]);assert old
    baseline=next(p for p in reversed(old) if p["value"] is not None)
    factor,common=_weighted_index_change(all_periods[baseline["key"]],period)
    value=round(baseline["value"]*factor,1) if factor is not None else None
    point={"key":day,"label":"08.12","value":value,"commonProducts":common,"includedProducts":len(_fresh_produce_price_qty_map(period)),**({"noComparableProducts":True} if factor is None else {"comparisonBaseKey":baseline["key"]})}
    index["points"]=old+[point]
    index.update(current=value,prevChange=round((value/baseline["value"]-1)*100,1) if value is not None else None,periodChange=round(value-100,1) if value is not None else None,commonProducts=common,previousCommonProducts=baseline.get("commonProducts"))
    if group=="unified_produce":index["sinceSupplierChange"]=round((value/index["transition"]["before"]-1)*100,1) if value is not None else None
    assert index["points"][:-1]==old
full["currentKey"]=day;full["generatedAt"]=audit["generatedAt"];full["periods"]=[period]+closed
slices["slices"]=old_slices+[{"invoice":d["number"],"supplyDate":date,"source":price["source"],"sourceValidDate":date,"rows":sr}]
assert full["periods"][1:]==closed and slices["slices"][:-1]==old_slices
assert full["indexGroups"]["paradis"]==old_indices["paradis"] and full["indexGroups"]["interfood"]==old_indices["interfood"]
assert len({r[2] for p in full["periods"] for r in p["rowsData"]})==sum(p["docs"] for p in full["periods"])
write("full.json",full);write("current.json",{"generatedAt":audit["generatedAt"],"week":period});write("invoice_price_slices.json",slices)
print("DEC08_PRICE_RECONCILED "+json.dumps({k:v for k,v in period.items() if k!="rowsData"},ensure_ascii=False))
print("DEC08_PRICE_ROWS "+json.dumps(rows,ensure_ascii=False))
