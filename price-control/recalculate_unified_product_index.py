from copy import deepcopy
from weekly_produce_index import read,write,freeze,build,METHOD,ROOT
import json

full=read("full.json")
before=deepcopy(full)
source=read("produce_receipts.json")
name="weekly_produce_index_receipts.json"
old=read(name)
assert old is not None, "Verified receipt snapshot required"
current=full["indexGroups"]["unified_produce"]
assert current["method"]==METHOD, "Method migration must be explicitly verified before regular weekly refresh"
# A completed week is immutable once published. Reproduce the current
# approved index exactly before extending the immutable receipt snapshot.
assert current==build(old), "Published weekly price-only index does not match frozen receipts"
snapshot=freeze(source,old)
assert snapshot is not None
if snapshot==old:
    print("WEEKLY_INDEX_UNCHANGED "+old["through"])
else:
    index=build(snapshot)
    assert index["points"][:len(current["points"])]==current["points"], "Closed weekly price-only history changed"
    full["indexGroups"]["unified_produce"]=index
    assert full["periods"]==before["periods"]
    assert all(full["indexGroups"][k]==before["indexGroups"][k] for k in before["indexGroups"] if k!="unified_produce")
    assert all(full[k]==before[k] for k in full if k!="indexGroups")
    write(name,snapshot)
    write("full.json",full)
    print("WEEKLY_INDEX_RECALCULATED "+json.dumps({k:v for k,v in index.items() if k not in ("points","excludedProducts")},ensure_ascii=False))
    print("WEEKLY_SERIES "+json.dumps([[p["label"],p["value"],p["commonProducts"],p["includedProducts"],p["previousWeekProducts"]] for p in index["points"]],ensure_ascii=False))
