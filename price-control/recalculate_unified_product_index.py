from pathlib import Path
from copy import deepcopy
import json
from unified_product_index import update_unified_index
p=Path(__file__).resolve().parent/"full.json"
data=json.loads(p.read_text(encoding="utf-8"))
assert data["currentKey"]=="2026-12-09"
before=deepcopy(data)
period=next(p for p in data["periods"] if p["key"]==data["currentKey"])
point=update_unified_index(data["indexGroups"]["unified_produce"],data["periods"],period)
assert point["commonProducts"]>=4 and point["value"] is not None
assert data["periods"]==before["periods"]
for k in data["indexGroups"]:
    if k!="unified_produce":assert data["indexGroups"][k]==before["indexGroups"][k]
assert data["indexGroups"]["unified_produce"]["points"][:-1]==before["indexGroups"]["unified_produce"]["points"][:-1]
p.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
print("PRODUCT_INDEX_RECALCULATED "+json.dumps(point,ensure_ascii=False))
