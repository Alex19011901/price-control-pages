from copy import deepcopy
from weekly_produce_index import read,write,freeze,build,METHOD,ROOT
import json
full=read("full.json")
before=deepcopy(full)
source=read("produce_receipts.json")
name="weekly_produce_index_receipts.json"
old=read(name) if (ROOT/name).exists() else None
snapshot=freeze(source,old)
assert snapshot is not None
if old is not None and snapshot==old:
    assert full["indexGroups"]["unified_produce"]==build(old)
    print("WEEKLY_INDEX_UNCHANGED "+old["through"])
else:
    if old is None:
        backup=read("index_backup_20261209_before_weekly.json")
        assert full["indexGroups"]["unified_produce"]==backup["index"]
    index=build(snapshot)
    if old is not None:
        assert index["points"][:len(before["indexGroups"]["unified_produce"]["points"])]==before["indexGroups"]["unified_produce"]["points"]
    full["indexGroups"]["unified_produce"]=index
    assert full["periods"]==before["periods"]
    assert all(full["indexGroups"][k]==before["indexGroups"][k] for k in before["indexGroups"] if k!="unified_produce")
    assert all(full[k]==before[k] for k in full if k!="indexGroups")
    write(name,snapshot)
    write("full.json",full)
    print("WEEKLY_INDEX_RECALCULATED "+json.dumps({k:v for k,v in index.items() if k not in ("points","excludedProducts")},ensure_ascii=False))
    print("WEEKLY_SERIES "+json.dumps([[p["label"],p["value"],p["commonProducts"],p["includedProducts"],p["previousWeekProducts"]] for p in index["points"]],ensure_ascii=False))
