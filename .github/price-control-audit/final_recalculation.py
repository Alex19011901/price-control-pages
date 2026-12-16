from pathlib import Path
import json,re,copy,subprocess,os,datetime
from decimal import Decimal,ROUND_HALF_UP
import sys
ROOT=Path(__file__).resolve().parents[2]
PC=ROOT/"price-control"
sys.path.insert(0,str(PC))
from weekly_produce_index import freeze,build
def read(n):return json.loads((PC/n).read_text(encoding="utf-8"))
def write(n,d):(PC/n).write_text(json.dumps(d,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
def dec(x):return Decimal(str(x))
def money(x):return float(x.quantize(Decimal(".01"),rounding=ROUND_HALF_UP))
def norm(x):return re.sub(r"\s+"," ",str(x or "").replace("\u00a0"," ").lower().replace("ё","е")).strip()
def unit(x):
    v=norm(x).rstrip(".")
    return {"штука":"шт","штуки":"шт","упаковка":"уп","упак":"уп","коробка":"кор","короб":"кор"}.get(v,v)
def supplier(s):
    v=norm(s)
    for k in ("айш гарден","парадис экзотика","интерфуд"):
        if k in v:return k
    return v
def core(name,u):
    n=re.sub(r"\s*\([^()]*\)\s*$","",str(name)).strip()
    n=re.sub(r",\s*"+re.escape(str(u).strip())+r"\s*$","",n,flags=re.I)
    return norm(re.sub(r"^[!/*+\s]+","",n))
def key(name,u):return (core(name,u),unit(u))
def slice_key(name,u):return (norm(re.sub(r"^[!/*+\s]+","",str(name))),unit(u))
def iso(s):return datetime.datetime.strptime(s,"%d.%m.%Y").date().isoformat()
def stamp():return datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00","Z")
full=read("full.json");old=copy.deepcopy(full)
# The archived workflow must not replace the explicitly approved newer method.
assert full["indexGroups"]["unified_produce"]["method"] != "weekly_docs_equal_prices_v2", "Archived December 12 recalculation must not overwrite the approved price-only index"
facts_paths=list(Path("/tmp/price-control-history-audit").rglob("price_facts.json"))
assert len(facts_paths)==1,("Expected exactly one completed actual-acceptance artifact",facts_paths)
audit=json.loads(facts_paths[0].read_text())
assert audit["sourceCommit"]=="f79796ca0bdc4514601e4bdf708118f6e5b10517"
assert audit["counts"]["resolved"]==113 and audit["counts"]["errors"]==0 and audit["counts"]["ambiguous"]==0
assert audit["registry"]["complete"] and audit["counts"]["periods"]==len(old["periods"])
assert audit["counts"]["requests"]==audit["counts"]["resolved"]+audit["counts"]["ambiguous"]
sources={d["key"]:d for d in audit["resolved"]}
assert len(sources)==len(audit["resolved"])
# Original list prices are already bound to verified supplier, price document
# and exact product+unit. Never derive a list price from an invoice fact.
price_map={}
def add_price(s,date,k,price,evidence):
    if price is None:return
    q=price_map.setdefault((supplier(s),date,k),{})
    q.setdefault(dec(price),evidence)
for p in old["periods"]:
    for r in p["rowsData"]:
        add_price(p["supplier"],p["priceDocumentDate"],key(r[0],r[4]),r[5],{"kind":"existing verified price row","period":p["key"],"invoice":r[2],"name":r[0]})
for sl in read("invoice_price_slices.json")["slices"]:
    matches={p["supplier"] for p in old["periods"] if p["priceDocumentDate"]==sl["sourceValidDate"] and any(r[1]==sl["supplyDate"] and r[2]==sl["invoice"] for r in p["rowsData"])}
    sl_supplier=sl.get("supplier") or (next(iter(matches)) if len(matches)==1 else None)
    if sl_supplier is None:continue
    for r in sl["rows"]:
        if r.get("unmatched") or r.get("price") is None:continue
        add_price(sl_supplier,sl["sourceValidDate"],slice_key(r["name"],r["unit"]),r["price"],{"kind":"archived original price slice","invoice":sl["invoice"],"source":sl.get("source"),"sourceRow":r.get("sourceRow"),"sourceName":r.get("priceSourceName"),"sourceUnit":r.get("sourceUnit")})
# Directly verified price-list row from the original Aish 08.12 workbook
# (index 12, worksheet row 14): exact product name and kg.
add_price("Айш Гарден","08.12.2026",("лук зеленый","кг"),378,{"kind":"original workbook exact match","source":"ПРАЙС-СВЕТЛЫЙ 08.12.2026(2).xlsx","sourceRow":14,"sourceName":"Лук зеленый","sourceUnit":"кг"})
# These are explicit literal product/brand/pack equivalences from archived
# 01.12 source rows; no fuzzy matching or substitutions of fat %, pack, brand.
p1=read("price_20261201_selected.json")
for receipt,source_name,source_row in [
    ("Тесто слоеное бездрожжевое <Звездное> 1 кг","Тесто слоеное бездр. \"Звездное\" 1 кг",460),
    ("Сельдь филе <Матиас>, 400 гр. (синяя упаковка)","Филе Сельди Матиас 400г",585)]:
    r=next(r for r in p1["rows"] if r["sourceRow"]==source_row and r["name"]==source_name and r["unit"]=="шт")
    add_price("Айш Гарден","01.12.2026",(norm(receipt),"шт"),r["price"],{"kind":"exact named product and pack; explicit abbreviation only","source":p1["source"],"sourceRow":source_row,"sourceName":source_name,"sourceUnit":"шт"})
# Prefer the original approved invoice-specific price, then unambiguous exact
# product/unit in that very same price document. Null remains unmatched.
def lookup(period,oldrows,r):
    k=key(r["name"],r["unit"])
    direct={dec(z[5]) for z in oldrows if key(z[0],z[4])==k and z[5] is not None}
    if len(direct)==1:
        return next(iter(direct)),{"kind":"existing verified invoice price"}
    m=price_map.get((supplier(period["supplier"]),period["priceDocumentDate"],k),{})
    if len(m)==1:
        p=next(iter(m));return p,m[p]
    return None,{"kind":"no unambiguous exact price in applicable source"}
def actual_key(r):return (key(r["name"],r["unit"]),dec(r["qty"]),dec(r["sum"]))
def doc_signature(d):return sorted(actual_key(r) for r in d["rows"] if not r.get("nonFood"))
changed=[];blocked=[];unmatched_new=[];price_evidence=[];dedup=[];total_verified=0
for period in full["periods"]:
    original=copy.deepcopy(period)
    grouped={}
    for r in original["rowsData"]:grouped.setdefault((r[1],r[2]),[]).append(r)
    rebuilt=[];positive=Decimal(0)
    prior_groups={}
    for (date,label),rows in grouped.items():
        d=sources.get(period["key"]+"\0"+date+"\0"+label)
        if d is None:continue
        prior_groups[(date,label)]=d
    # Explicit, historically stored archive suffixes can be distinct receipts.
    # Remove only equal full factual signatures, or the same legal invoice's
    # explicitly superseded version. Keep separately verified distinct copies.
    removed=set()
    by_identity={}
    for k,d in prior_groups.items():
        ident=(d["date"],supplier(d["supplier"]),d["number"])
        by_identity.setdefault(ident,[]).append((k,d))
    for ident,ds in by_identity.items():
        if len(ds)<2:continue
        max_version=max(d["version"] for _,d in ds)
        keep=[(k,d) for k,d in ds if d["version"]==max_version]
        for k,d in ds:
            if d["version"]<max_version:
                removed.add(k);dedup.append({"period":period["key"],"invoice":k[1],"reason":"superseded explicit version","kept":[x[0][1] for x in keep]})
        seen={}
        for k,d in keep:
            sig=repr(doc_signature(d))
            if sig in seen:
                removed.add(k);dedup.append({"period":period["key"],"invoice":k[1],"reason":"exact identical acceptance facts","kept":seen[sig][1]})
            else:seen[sig]=k
    # Documented Interfood ЦБ / ИФЦБ alias: only exact full acceptance facts.
    for k,d in prior_groups.items():
        if k in removed or supplier(d["supplier"])!="интерфуд" or not norm(d["number"]).startswith("цб-"):continue
        same=[(k2,x) for k2,x in prior_groups.items() if k2 not in removed and x["date"]==d["date"] and norm(x["number"]).startswith("ифцб-") and doc_signature(x)==doc_signature(d)]
        if len(same)==1:
            removed.add(k);dedup.append({"period":period["key"],"invoice":k[1],"reason":"verified Interfood identical full acceptance alias","kept":same[0][0][1]})
    for (date,label),rows in grouped.items():
        if (date,label) in removed:continue
        d=prior_groups.get((date,label))
        if d is None:
            # No invented quantities or prices. Retain the previously approved
            # period rows, flag this exact invoice as not reverified.
            blocked.append({"period":period["key"],"date":date,"invoice":label})
            rebuilt.extend(rows)
            positive+=sum((max(Decimal(0),dec(z[8] or 0)) for z in rows if z[9]=="ABOVE"),Decimal(0))
            continue
        total_verified+=1
        if norm(d["status"])=="аннулирована":
            dedup.append({"period":period["key"],"invoice":label,"reason":"officially annulled exact registry record"})
            continue
        # The audit is food-only; explicit beverage/non-food rows are not
        # counted in corrected product totals. Preserve product-only scope.
        fact_rows=[r for r in d["rows"] if not r.get("nonFood")]
        for r in fact_rows:
            q,amount=dec(r["qty"]),dec(r["sum"])
            assert q>0 and amount>=0
            fact=dec(r["price"]).quantize(Decimal(".01"),rounding=ROUND_HALF_UP)
            assert abs(fact-amount/q)<=Decimal(".011") or abs(amount-fact*q)<=Decimal(".021")
            p,e=lookup(period,rows,r)
            if p is None:
                delta=None;impact=0;status="UNMATCHED"
                if not any(key(z[0],z[4])==key(r["name"],r["unit"]) for z in rows):
                    unmatched_new.append({"period":period["key"],"date":date,"invoice":label,"name":r["name"],"qty":r["qty"],"unit":r["unit"],"actualPrice":float(fact),"sum":float(amount),"reason":e["kind"]})
            else:
                dlt=fact-p;raw=amount-p*q
                delta=money(dlt);impact=money(raw);positive+=max(Decimal(0),raw)
                status="ABOVE" if delta>0 else "BELOW" if delta<0 else "EQUAL"
                price_evidence.append({"period":period["key"],"invoice":label,"line":r["line"],"name":r["name"],"unit":r["unit"],"price":float(p),"evidence":e})
            rebuilt.append([r["name"],date,label,r["qty"],r["unit"],None if p is None else float(p),float(fact),delta,impact,status])
    period["rowsData"]=rebuilt
    period["rows"]=len(rebuilt);period["docs"]=len({r[2] for r in rebuilt})
    for status in ("ABOVE","BELOW","EQUAL","UNMATCHED"):period[status.lower()]=sum(r[9]==status for r in rebuilt)
    period["overpay"]=money(positive)
    if period!=original:
        changed.append({"key":period["key"],"supplier":period["supplier"],"rowsBefore":original["rows"],"rowsAfter":period["rows"],"docsBefore":original["docs"],"docsAfter":period["docs"],"overpayBefore":original["overpay"],"overpayAfter":period["overpay"],"unmatchedBefore":original["unmatched"],"unmatchedAfter":period["unmatched"]})
    assert period["rows"]==sum(period[k] for k in ("above","below","equal","unmatched"))
assert [p["key"] for p in full["periods"]]==[p["key"] for p in old["periods"]]
assert total_verified+len(blocked)+sum(1 for r in dedup if r["reason"] in ("superseded explicit version","exact identical acceptance facts","verified Interfood identical full acceptance alias"))==audit["counts"]["requests"]
# No silent gap in the 11 December and 10 December source correction.
p10=next(p for p in full["periods"] if p["key"]=="2026-12-10")
assert p10["rows"]==14 and any("Лук зеленый" in r[0] and r[3]==.2 and r[5]==378 and r[6]==378 for r in p10["rowsData"])
p11=next(p for p in full["periods"] if p["key"]=="2026-12-11")
assert p11["rows"]==18 and any("Ежевика" in r[0] and r[3]==.125 for r in p11["rowsData"])
p8=next(p for p in full["periods"] if p["key"]=="2026-12-08")
assert p8["rows"]==27 and not any("00000002464" in r[0] or "00000002569" in r[0] for r in p8["rowsData"])
# Rebuild the weekly snapshot from corrected actual produce receipts, preserving
# the approved May 20 base and only completed calendar weeks.
old_weekly=read("weekly_produce_index_receipts.json")
produce=read("produce_receipts.json")
snapshot=freeze(produce,None)
assert snapshot and snapshot["through"]==old_weekly["through"]
weekly=build(snapshot)
assert weekly["aggregation"]=="equal_product_weight" and weekly["points"][0]["value"]==100
full["indexGroups"]["unified_produce"]=weekly
full["generatedAt"]=stamp()
write("weekly_produce_index_receipts.json",snapshot)
write("full.json",full);write("current.json",{"generatedAt":full["generatedAt"],"week":next(p for p in full["periods"] if p["key"]==full["currentKey"])})
# Re-run the exact Mix algorithm on corrected historical facts (not old frozen
# inputs), then freeze this corrected baseline for ordinary future imports.
old_mix=read("mix_data.json");mix_raw=read("mix_receipts.json")
env={**os.environ,"PC_MIX_INDEX_CHILD":"1"}
subprocess.run(["node",str(PC/"mix_build.js"),str(PC/"mix_receipts.json"),str(PC/"mix_data.json")],env=env,check=True)
mix=read("mix_data.json")
assert mix["stats"]["selectedProducts"]==old_mix["stats"]["selectedProducts"]==101
assert all(p["totalProducts"]==67 for p in mix["index"]["points"])
assert [p["deliveries"] for p in mix["products"]]==[p["deliveries"] for p in old_mix["products"]],"Mix factual display changed"
through="2026-12-12"
assert all(p["dateIso"]<=through for p in mix["index"]["points"])
write("mix_index_frozen_receipts.json",{"schemaVersion":1,"through":through,"sourceCommit":os.environ.get("GITHUB_SHA"),"reason":"User-authorized rebuild from corrected actual acceptance history; original Mix formula retained","invoices":[d for d in mix_raw["invoices"] if iso(d["date"])<=through],"index":mix["index"]})
# Confirm the regular builder now reproduces the corrected frozen index.
subprocess.run(["node",str(PC/"mix_build.js"),str(PC/"mix_receipts.json"),str(PC/"mix_data.json")],check=True)
assert read("mix_data.json")["index"]==mix["index"]
report={"generatedAt":stamp(),"scope":{"from":"2026-01-01","to":"2026-12-12","foodOnly":True},"pricePeriods":len(full["periods"]),"changedPeriods":len(changed),"priceFacts":audit["counts"],"verifiedInvoices":total_verified,"blocked":blocked,"duplicatesExcluded":dedup,"rowsBefore":sum(p["rows"] for p in old["periods"]),"rowsAfter":sum(p["rows"] for p in full["periods"]),"overpayBefore":money(sum((dec(p["overpay"]) for p in old["periods"]),Decimal(0))),"overpayAfter":money(sum((dec(p["overpay"]) for p in full["periods"]),Decimal(0))),"unmatchedRows":sum(p["unmatched"] for p in full["periods"]),"newUnmatched":unmatched_new,"mix":{"before":old_mix["index"]["current"],"after":mix["index"]["current"],"points":len(mix["index"]["points"]),"formula":"unchanged"},"produce":{"before":old["indexGroups"]["unified_produce"]["current"],"after":weekly["current"],"points":len(weekly["points"]),"through":weekly["through"],"products":weekly["uniqueProducts"],"weights":"equal product weights; quantities only for weekly average unit price"},"changed":changed,"priceEvidence":price_evidence}
out=Path("/tmp/pc-final-recalc");out.mkdir(exist_ok=True)
(out/"result.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n")
print("FINAL_RECALC_RESULT "+json.dumps({k:v for k,v in report.items() if k not in ("priceEvidence","changed","newUnmatched","duplicatesExcluded")},ensure_ascii=False))
for p in changed:print("PRICE_PERIOD_RECALCULATED "+json.dumps(p,ensure_ascii=False))
for p in unmatched_new:print("PRICE_NEW_UNMATCHED "+json.dumps(p,ensure_ascii=False))
