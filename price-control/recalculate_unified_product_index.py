from pathlib import Path
from copy import deepcopy
import json
from unified_product_index import rebuild_unified_index, METHOD

root=Path(__file__).resolve().parent
path=root/"full.json"
data=json.loads(path.read_text(encoding="utf-8"))
before=deepcopy(data)
backup=json.loads((root/"index_backup_20261209_before_recalc.json").read_text(encoding="utf-8"))
if data["indexGroups"]["unified_produce"].get("method") != METHOD:
    assert data["indexGroups"] == backup["indexGroups"]
    assert data["currentKey"] == backup["currentKey"]
    assert len(data["periods"]) == backup["periodCount"]
new=rebuild_unified_index(data["periods"])
data["indexGroups"]["unified_produce"]=new
assert data["periods"]==before["periods"]
for k in data["indexGroups"]:
    if k!="unified_produce":assert data["indexGroups"][k]==before["indexGroups"][k]
for k in data:
    if k!="indexGroups":assert data[k]==before[k]
assert len(new["points"])==len(data["periods"])
assert new["points"][0]["value"]==100 and new["points"][0]["key"]=="2026-05-20"
assert new["current"] is not None and new["commonProducts"]>=5
path.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
print("FULL_INDEX_RECALCULATED "+json.dumps({"method":new["method"],"points":len(new["points"]),"current":new["current"],"prevChange":new["prevChange"],"periodChange":new["periodChange"],"commonProducts":new["commonProducts"],"missing":sum(p["value"] is None for p in new["points"]),"series":[[p["key"],p["value"],p["commonProducts"]] for p in new["points"]]},ensure_ascii=False))
