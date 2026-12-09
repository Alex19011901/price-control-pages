#!/usr/bin/env python3
"""Append verified Paradis receipts for December 9, using only the supplied 08.12 price."""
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
def norm(s): return re.sub(r"\s+"," ",s.replace("\u00a0"," ").strip().lower().replace("ё","е"))
day="2026-12-09"; date="09.12.2026"
audit=read("import_20261209_accepted.json"); price=read("price_paradis_20261208_selected.json")
assert audit["auditRunId"]==48280803509 and price["sourceValidDate"]=="08.12.2026"
assert price["originalSha256"]=="8b3565b2eefc0677ef5250cdf143f6a68cfc7d9198a4199f6049c964686d0ef3"
assert not any("айш гарден" in d["supplier"].lower() for d in audit["invoices"])
docs=[d for d in audit["invoices"] if "парадис экзотика" in d["supplier"].lower()]
assert len(docs)==1 and docs[0]["number"]=="ПЭ-43378" and len(docs[0]["items"])==9
rules={r["sku"]:r for r in price["rows"]}; assert len(rules)==7
full=read("full.json"); slices=read("invoice_price_slices.json")
assert full["currentKey"] in ("2026-12-08",day)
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
    p=rules[sku]; assert norm(name)==norm(p["name"]) and norm(i["unit"])==norm(p["unit"]), (name,p)
    fact=r2(total/q); value=r2(dec(p["price"]))
    delta=r2(dec(fact)-dec(value));impact=total-dec(value)*q
    overpay+=max(Decimal(0),impact)
    status="ABOVE" if delta>0 else "BELOW" if delta<0 else "EQUAL"
    row={"name":name,"unit":i["unit"],"price":value,"priceSourceName":p["name"],"sourceRow":p["sourceRow"],"sourceUnit":p["unit"],"matchMethod":"exact normalized name + unit"}
    if not any(r["name"]==name and r["unit"]==i["unit"] for r in sr):sr.append(row)
    rows.append([i["name"],date,d["number"],i["count"],i["unit"],value,fact,delta,r2(impact),status])
period={"key":day,"label":"Поставка 09.12","supplier":"Парадис Экзотика","start":date,"end":date,"docs":1,"rows":len(rows),"above":sum(r[9]=="ABOVE" for r in rows),"below":sum(r[9]=="BELOW" for r in rows),"equal":sum(r[9]=="EQUAL" for r in rows),"unmatched":0,"overpay":r2(overpay),"priceDocumentDate":"08.12.2026","indexGroup":"paradis_return","rowsData":rows}
assert period["rows"]==9 and len(sr)==7
# Keep the historical supplier series exactly intact. Extend only the unified
# chronological series using the existing exact-name/unit weighted calculation.
# No grade, package or supplier alias is introduced for the index.
tree=ast.parse((PC/"build_full_history.py").read_text(encoding="utf-8"))
names={"_norm","_core_name","_period_price_qty_map","_fresh_produce_price_qty_map","_weighted_index_change"}
funcs=[node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name in names]
assert len(funcs)==len(names)
exec(compile(ast.Module(body=funcs,type_ignores=[]),str(PC/"build_full_history.py"),"exec"),globals())
all_periods={p["key"]:p for p in closed+[period]}
index=full["indexGroups"]["unified_produce"];old=deepcopy([p for p in index["points"] if p["key"]<day]);assert old
baseline=next(p for p in reversed(old) if p["value"] is not None)
factor,common=_weighted_index_change(all_periods[baseline["key"]],period)
value=round(baseline["value"]*factor,1) if factor is not None else None
point={"key":day,"label":"09.12","value":value,"commonProducts":common,"includedProducts":len(_fresh_produce_price_qty_map(period)),**({"noComparableProducts":True} if factor is None else {"comparisonBaseKey":baseline["key"]})}
index["points"]=old+[point]
index.update(current=value,prevChange=round((value/baseline["value"]-1)*100,1) if value is not None else None,periodChange=round(value-100,1) if value is not None else None,commonProducts=common,previousCommonProducts=baseline.get("commonProducts"))
index["sinceSupplierChange"]=round((value/index["transition"]["before"]-1)*100,1) if value is not None else None
assert index["points"][:-1]==old
full["currentKey"]=day;full["generatedAt"]=audit["generatedAt"];full["periods"]=[period]+closed
slices["slices"]=old_slices+[{"invoice":d["number"],"supplyDate":date,"supplier":price["supplier"],"source":price["source"],"sourceValidDate":price["sourceValidDate"],"rows":sr}]
assert full["periods"][1:]==closed and slices["slices"][:-1]==old_slices
for group in ("paradis","interfood","aish_garden"):assert full["indexGroups"][group]==old_indices[group]
assert len({r[2] for p in full["periods"] for r in p["rowsData"]})==sum(p["docs"] for p in full["periods"])
write("full.json",full);write("current.json",{"generatedAt":audit["generatedAt"],"week":period});write("invoice_price_slices.json",slices)
print("DEC09_PRICE_RECONCILED "+json.dumps({k:v for k,v in period.items() if k!="rowsData"},ensure_ascii=False))
print("DEC09_PRICE_ROWS "+json.dumps(rows,ensure_ascii=False))
print("DEC09_INDEX "+json.dumps(point,ensure_ascii=False))
