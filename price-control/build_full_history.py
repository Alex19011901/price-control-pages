#!/usr/bin/env python3
import base64
import gzip
import json
from pathlib import Path

from fresh_produce_scope import is_fresh_produce

ROOT = Path(__file__).resolve().parents[1]
PC = ROOT / "price-control"
HISTORY = PC / "history"
PARTS = PC / "history-parts"


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_gzip_b64(paths):
    text = "".join(Path(p).read_text(encoding="utf-8").strip() for p in paths)
    raw = gzip.decompress(base64.b64decode(text))
    return json.loads(raw.decode("utf-8"))


def normalize_hist(src, *, key, label, start, end, price_date):
    rows_data = src["rowsData"]
    out = {
        "key": key,
        "label": label,
        "supplier": "Парадис Экзотика",
        "start": start,
        "end": end,
        "docs": int(src["docs"]),
        "rows": len(rows_data),
        "above": int(src["above"]),
        "below": int(src["below"]),
        "equal": int(src.get("equal", 0)),
        "unmatched": int(src["unmatched"]),
        "overpay": float(src["overpay"]),
        "priceDocumentDate": price_date,
        "indexGroup": "paradis",
        "rowsData": rows_data,
    }
    assert out["rows"] == out["above"] + out["below"] + out["equal"] + out["unmatched"]
    return out


def _norm(v):
    import re
    s = str(v or "").replace("\u00a0", " ").replace("ё", "е").lower()
    s = re.sub(r"^[!/*+\s]+", "", s)
    s = re.sub(r"\s+([,.;:])", r"\1", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def _core_name(display_name, unit):
    import re
    s = str(display_name or "").replace("\u00a0", " ")
    s = re.sub(r"\s+", " ", s).strip()
    eu = re.escape(str(unit or ""))
    if eu:
        s = re.sub(r",\s*" + eu + r"\s*\([^)]*\)\s*$", "", s, flags=re.I)
        s = re.sub(r",\s*" + eu + r"\s*$", "", s, flags=re.I)
    return s.strip()


def _period_price_qty_map(period):
    out = {}
    for row in period.get("rowsData", []):
        try:
            price = float(row[5]) if row[5] is not None else None
            qty = float(row[3]) if row[3] is not None else 0.0
        except (TypeError, ValueError):
            continue
        if price is None or price <= 0 or qty <= 0:
            continue
        key = _norm(_core_name(row[0], row[4])) + "\0" + _norm(row[4])
        item = out.setdefault(key, {"price": price, "qty": 0.0})
        if round(item["price"], 2) != round(price, 2):
            continue
        item["qty"] += qty
    return out


def _fresh_produce_price_qty_map(period):
    """Only fresh produce receipt prices qualify for the price index."""
    return {
        key: item for key, item in _period_price_qty_map(period).items()
        if is_fresh_produce(key.split("\0", 1)[0])
    }


def _weighted_index_change(prev_period, curr_period):
    prev = _fresh_produce_price_qty_map(prev_period)
    curr = _fresh_produce_price_qty_map(curr_period)
    num = den = 0.0
    common = 0
    for key, cur in curr.items():
        old = prev.get(key)
        if not old:
            continue
        w = cur["qty"]
        num += cur["price"] * w
        den += old["price"] * w
        common += 1
    if common == 0 or den <= 0:
        return None, 0
    return num / den, common


def _bridge_price_qty_map(period):
    """Deterministic May Interfood -> June Paradis catalog-name normalization.

    Remove *only* the terminal product qualifier 'Стандарт' (not fuzzy match),
    retaining the unit. If two names collapse to one key, exclude that key
    rather than guessing which SKU/price should be compared.
    """
    source = _fresh_produce_price_qty_map(period)
    result = {}
    ambiguous = set()
    for key, item in source.items():
        name, unit = key.split("\0", 1)
        if name.endswith(" стандарт"):
            name = name[:-len(" стандарт")]
        canonical = name + "\0" + unit
        if canonical in result:
            ambiguous.add(canonical)
        else:
            result[canonical] = item
    for key in ambiguous:
        result.pop(key, None)
    return result


def build_combined_price_index(periods):
    """One supplier across the Interfood -> Paradis name transition.

    May 2026 is the common 100-point base. Every subsequent price-period
    value is chained from the previous one using verified receipt rows,
    with strictly identical normalized fresh-produce names and units.
    Grocery, frozen, preserved and processed items are excluded.
    Only the May/June transition strips terminal 'Стандарт'.
    """
    relevant = sorted(
        (p for p in periods if p.get("indexGroup") in {"paradis", "interfood"}),
        key=lambda p: p["key"],
    )
    assert relevant and relevant[0]["key"] == "2026-05-20", "Missing Interfood base"
    assert len({p["key"] for p in relevant}) == len(relevant), "Duplicate index period"
    assert relevant[0].get("indexGroup") == "interfood", "Unexpected historical index base"
    index = {
        "supplier": "Парадис Экзотика / Интерфуд",
        "scope": "fresh_produce",
        "scopeLabel": "Фрукты / овощи / салаты",
        "baseKey": "2026-05-20",
        "baseLabel": "20.05–26.05",
        "points": [{
            "key": "2026-05-20", "label": "20.05–26.05", "value": 100.0,
            "includedProducts": len(_fresh_produce_price_qty_map(relevant[0])),
        }],
        "current": 100.0,
        "prevChange": None,
        "periodChange": 0.0,
        "commonProducts": None,
        "previousCommonProducts": None,
    }
    previous = relevant[0]
    previous_value = 100.0
    previous_common = None

    for period in relevant[1:]:
        is_bridge = previous["key"] == "2026-05-20" and period["key"] == "2026-06-26"
        if is_bridge:
            prior_map = _bridge_price_qty_map(previous)
            current_map = _bridge_price_qty_map(period)
            numerator = denominator = 0.0
            common = 0
            for key, item in current_map.items():
                old = prior_map.get(key)
                if old is None:
                    continue
                weight = item["qty"]
                numerator += item["price"] * weight
                denominator += old["price"] * weight
                common += 1
            factor = numerator / denominator if common and denominator > 0 else None
            assert common >= 10, "May/June bridge lacks reliable exact matches"
        else:
            factor, common = _weighted_index_change(previous, period)
        if factor is None:
            # A receipt may have no fresh products common with the last
            # comparable period. Record an unavailable index point, never
            # manufacture a 0% price movement or alter closed periods.
            index["points"].append({
                "key": period["key"],
                "label": period["start"][:5],
                "value": None,
                "commonProducts": 0,
                "includedProducts": len(_fresh_produce_price_qty_map(period)),
                "noComparableProducts": True,
            })
            index["current"] = None
            index["prevChange"] = None
            index["periodChange"] = None
            index["previousCommonProducts"] = previous_common
            index["commonProducts"] = 0
            print("PRICE_INDEX_UNAVAILABLE", previous["key"], period["key"])
            continue  # Keep the last comparable period as the numeric baseline.
        new_value = round(previous_value * factor, 1)
        index["points"].append({
            "key": period["key"],
            "label": period["start"][:5],
            "value": new_value,
            "commonProducts": common,
            "includedProducts": len(_fresh_produce_price_qty_map(period)),
        })
        index["current"] = new_value
        index["prevChange"] = round(
            (new_value / previous_value - 1.0) * 100.0, 1
        )
        index["periodChange"] = round(new_value - 100.0, 1)
        index["previousCommonProducts"] = previous_common
        index["commonProducts"] = common
        previous, previous_value, previous_common = period, new_value, common
    return index


def _aish_transition_price_map(periods, start, end):
    """Latest unambiguous matched price for the same produce name/unit.

    Only a terminal 'Стандарт' and a unit's trailing dot are normalized
    for the supplier transition. Never merge different varieties or sizes.
    Prices come from verified receipt rows' matched price-list column.
    """
    from datetime import datetime
    by_day = {}
    for period in periods:
        for row in period.get("rowsData", []):
            if row[5] is None:
                continue
            try:
                price, qty = float(row[5]), float(row[3])
                day = datetime.strptime(row[1], "%d.%m.%Y").date().isoformat()
            except (TypeError, ValueError):
                continue
            if not (price > 0 and qty > 0 and start <= day <= end):
                continue
            name = _norm(_core_name(row[0], row[4]))
            unit = _norm(row[4])
            if not is_fresh_produce(name):
                continue
            canonical = (name.removesuffix(" стандарт"), unit.rstrip("."))
            key = (canonical, day)
            old = by_day.get(key)
            if old is None:
                by_day[key] = {
                    "name": name, "unit": unit, "price": price, "qty": qty,
                    "date": day, "periodKey": period["key"], "ambiguous": False,
                }
            elif (old["name"], old["unit"], old["price"]) != (name, unit, price):
                old["ambiguous"] = True
            else:
                old["qty"] += qty
    result = {}
    for (key, day), row in by_day.items():
        if key not in result or day > result[key]["date"]:
            result[key] = row
    # Do not fall back to a stale price if the latest match is ambiguous.
    return {k: v for k, v in result.items() if not v["ambiguous"]}


def build_unified_produce_index(periods, historic):
    """Continue the entire May index through the Aish supplier transition.

    Keep every earlier index point intact. Bridge the first Aish period
    to the last valid historic index using the latest matched Paradis /
    Interfood price per exactly comparable product within 30 calendar days.
    Use the first Aish delivery quantities as weights. Thereafter apply
    the existing strict period-to-period calculation, skipping unavailable
    periods as numeric baselines without inventing any index value.
    """
    import copy
    from datetime import date, timedelta
    result = copy.deepcopy(historic)
    aish = sorted(
        (p for p in periods if p.get("indexGroup") == "aish_garden"),
        key=lambda p: p["key"],
    )
    if not aish:
        return result
    result["supplier"] = "Интерфуд / Парадис Экзотика / Айш Гарден"
    first = aish[0]
    before = next(p for p in reversed(historic["points"]) if p["value"] is not None)
    old = [p for p in periods if p.get("indexGroup") in {"paradis", "interfood"} and p["key"] < first["key"]]
    transition_date = date.fromisoformat(first["key"])
    start = (transition_date - timedelta(days=30)).isoformat()
    end = (transition_date - timedelta(days=1)).isoformat()
    old_map = _aish_transition_price_map(old, start, end)
    current_map = _aish_transition_price_map(
        [first], first["key"], date.fromisoformat("-".join(reversed(first["end"].split(".")))).isoformat()
    )
    matches = []
    for key in sorted(set(old_map) & set(current_map)):
        prior, cur = old_map[key], current_map[key]
        matches.append({
            "name": key[0], "unit": key[1], "oldName": prior["name"],
            "oldPrice": prior["price"], "oldDate": prior["date"],
            "oldPeriodKey": prior["periodKey"], "newName": cur["name"],
            "newPrice": cur["price"], "newDate": cur["date"], "qty": cur["qty"],
        })
    numerator = sum(x["newPrice"] * x["qty"] for x in matches)
    denominator = sum(x["oldPrice"] * x["qty"] for x in matches)
    factor = numerator / denominator if matches and denominator > 0 else None
    value = round(before["value"] * factor, 1) if factor is not None else None
    common = len(matches)
    result["transition"] = {
        "key": first["key"], "previousKey": before["key"],
        "windowStart": start, "windowEnd": end,
        "before": before["value"], "after": value,
        "changePct": round((factor - 1) * 100, 1) if factor is not None else None,
        "commonProducts": common, "matches": matches,
    }
    result["points"].append({
        "key": first["key"], "label": first["start"][:5], "value": value,
        "commonProducts": common,
        "includedProducts": len(_fresh_produce_price_qty_map(first)),
        "comparisonBaseKey": before["key"], "supplierTransition": True,
        **({"noComparableProducts": True} if value is None else {}),
    })
    result.update(
        current=value, prevChange=round((value / before["value"] - 1) * 100, 1) if value is not None else None,
        periodChange=round(value - 100, 1) if value is not None else None,
        commonProducts=common, previousCommonProducts=before.get("commonProducts"),
    )
    previous, previous_value, previous_common = first, value, common
    for period in aish[1:]:
        factor, common = _weighted_index_change(previous, period)
        value = round(previous_value * factor, 1) if factor is not None and previous_value is not None else None
        result["points"].append({
            "key": period["key"], "label": period["start"][:5], "value": value,
            "commonProducts": common,
            "includedProducts": len(_fresh_produce_price_qty_map(period)),
            **({"noComparableProducts": True} if factor is None else
               {"comparisonBaseKey": previous["key"]}),
        })
        result.update(
            current=value, prevChange=round((value / previous_value - 1) * 100, 1) if value is not None else None,
            periodChange=round(value - 100, 1) if value is not None else None,
            commonProducts=common, previousCommonProducts=previous_common,
        )
        if value is not None:
            previous, previous_value, previous_common = period, value, common
    result["sinceSupplierChange"] = (
        round((result["current"] / before["value"] - 1) * 100, 1)
        if result["current"] is not None else None
    )
    return result


def validate_period(p):
    assert len(p["rowsData"]) == int(p["rows"]), (p["key"], len(p["rowsData"]), p["rows"])
    assert int(p["rows"]) == (
        int(p["above"]) + int(p["below"]) +
        int(p.get("equal", 0)) + int(p["unmatched"])
    ), p["key"]


def slice_period_date(src, *, date_ru, key, label, start, end, price_date):
    rows = [r for r in src.get("rowsData", []) if len(r) >= 10 and r[1] == date_ru]
    assert rows, (key, date_ru, "no rows")
    above = sum(1 for r in rows if r[9] == "ABOVE")
    below = sum(1 for r in rows if r[9] == "BELOW")
    equal = sum(1 for r in rows if r[9] == "EQUAL")
    unmatched = sum(1 for r in rows if r[9] == "UNMATCHED")
    docs = len({r[2] for r in rows if r[2]})
    overpay_raw = 0.0
    for r in rows:
        if r[9] != "ABOVE":
            continue
        try:
            qty = float(r[3])
            price = float(r[5])
            fact = float(r[6])
        except (TypeError, ValueError):
            continue
        overpay_raw += max(0.0, (fact - price) * qty)
    overpay = round(overpay_raw + 1e-12, 2)
    out = {
        "key": key,
        "label": label,
        "supplier": "Парадис Экзотика",
        "start": start,
        "end": end,
        "docs": docs,
        "rows": len(rows),
        "above": above,
        "below": below,
        "equal": equal,
        "unmatched": unmatched,
        "overpay": overpay,
        "priceDocumentDate": price_date,
        "indexGroup": "paradis",
        "rowsData": rows,
    }
    validate_period(out)
    return out


# October periods use confirmed invoice slices only.
# Preserve every closed period and its calculations instead of rebuilding them.
_candidate = load_json(PC / "current.json")
if _candidate["week"]["key"] in {"2026-10-04", "2026-10-08", "2026-10-14", "2026-10-16", "2026-10-19", "2026-10-22", "2026-10-23", "2026-10-27", "2026-10-30", "2026-10-31", "2026-11-05", "2026-11-10", "2026-11-13", "2026-11-14", "2026-11-16", "2026-11-18", "2026-11-19", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-29"}:
    _current = _candidate["week"]
    validate_period(_current)
    _full = load_json(PC / "full.json")
    _previous_key = {
        "2026-10-04": "2026-10-01",
        "2026-10-08": "2026-10-04",
        "2026-10-14": "2026-10-08",
        "2026-10-16": "2026-10-14",
        "2026-10-19": "2026-10-16",
        "2026-10-22": "2026-10-19",
        "2026-10-23": "2026-10-22",
        "2026-10-27": "2026-10-23",
        "2026-10-30": "2026-10-23",
        "2026-10-31": "2026-10-30",
        "2026-11-05": "2026-10-31",
        "2026-11-10": "2026-11-05",
        "2026-11-13": "2026-11-10",
        "2026-11-14": "2026-11-13",
        "2026-11-16": "2026-11-14",
        "2026-11-18": "2026-11-16",
        "2026-11-19": "2026-11-18",
        "2026-11-25": "2026-11-19",
        "2026-11-26": "2026-11-25",
        "2026-11-27": "2026-11-26",
        "2026-11-29": "2026-11-27",
    }[_current["key"]]
    _allowed_current_keys = {_previous_key, _current["key"]}
    if _current["key"] == "2026-10-23":
        _allowed_current_keys.add("2026-10-27")  # rollback of the not-yet-authorized 27.10 price period
    assert _full["currentKey"] in _allowed_current_keys
    _old = []
    for _period in _full["periods"]:
        if _current["key"] == "2026-10-23" and _period["key"] == "2026-10-27":
            continue
        if _period["key"] == _current["key"]:
            continue
        if _period["key"] == "2026-10-01":
            _period = dict(_period)
            _period["label"] = "Прайс 01.10 → 03.10"
            _period["end"] = "03.10.2026"
        if _current["key"] == "2026-10-08" and _period["key"] == "2026-10-04":
            _period = dict(_period)
            _period["label"] = "Прайс 04.10 → 07.10"
            _period["end"] = "07.10.2026"
        if _current["key"] == "2026-10-14" and _period["key"] == "2026-10-08":
            _period = dict(_period)
            _period["label"] = "Прайс 08.10 → 13.10"
            _period["end"] = "13.10.2026"
        if _current["key"] == "2026-10-16" and _period["key"] == "2026-10-14":
            _period = dict(_period)
            _period["label"] = "Прайс 14.10 → 15.10"
            _period["end"] = "15.10.2026"
        if _current["key"] == "2026-10-19" and _period["key"] == "2026-10-16":
            _period = dict(_period)
            _period["label"] = "Прайс 16.10 - 18.10"
            _period["end"] = "18.10.2026"
        if _current["key"] == "2026-10-22" and _period["key"] == "2026-10-19":
            _period = dict(_period)
            if not _period.get("end"):
                _period["label"] = "Прайс 19.10 → 21.10"
            _period["end"] = "21.10.2026"
        if _current["key"] == "2026-10-23" and _period["key"] == "2026-10-22":
            _period = dict(_period)
            _period["label"] = "Прайс 22.10"
            _period["end"] = "22.10.2026"
        if _current["key"] == "2026-10-27" and _period["key"] == "2026-10-23":
            _period = dict(_period)
            _period["label"] = "Прайс 23.10 → 26.10"
            _period["end"] = "26.10.2026"
        if _current["key"] == "2026-10-30" and _period["key"] == "2026-10-23":
            _period = dict(_period)
            _period["label"] = "Прайс 23.10 → 29.10"
            _period["end"] = "29.10.2026"
        if _current["key"] == "2026-10-31" and _period["key"] == "2026-10-30":
            _period = dict(_period)
            _period["label"] = "Прайс 30.10"
            _period["end"] = "30.10.2026"
        if _current["key"] == "2026-11-13" and _period["key"] == "2026-11-10":
            _period = dict(_period)
            _period["label"] = "Прайс 10.11 → 12.11"
            _period["end"] = "12.11.2026"
        if _current["key"] == "2026-11-10" and _period["key"] == "2026-11-05":
            _period = dict(_period)
            _period["label"] = "Прайс 05.11 → 09.11"
            _period["end"] = "09.11.2026"
        if _current["key"] == "2026-11-05" and _period["key"] == "2026-10-31":
            _period = dict(_period)
            _period["label"] = "Прайс 31.10 → 04.11"
            _period["end"] = "04.11.2026"
        validate_period(_period)
        _old.append(_period)
    assert any(_p["key"] == _previous_key for _p in _old)
    _full["generatedAt"] = _candidate["generatedAt"]
    _full["currentKey"] = _current["key"]
    _full["periods"] = [_current] + _old
    _combined_index = build_combined_price_index(_full["periods"])
    _full["indexGroups"]["paradis"] = _combined_index
    _full["indexGroups"]["interfood"] = _combined_index
    if _current["key"] == "2026-11-18":
        # New supplier, new base. Never chain price movements to Paradis.
        _aish_included = len(_fresh_produce_price_qty_map(_current))
        _full["indexGroups"]["aish_garden"] = {
            "supplier": "Айш Гарден",
            "scope": "fresh_produce",
            "scopeLabel": "Фрукты / овощи / салаты",
            "baseKey": "2026-11-18",
            "baseLabel": "18.11",
            "points": [{"key": "2026-11-18", "label": "18.11",
                        "value": 100.0, "includedProducts": _aish_included}],
            "current": 100.0,
            "prevChange": None,
            "periodChange": 0.0,
            "commonProducts": None,
            "previousCommonProducts": None,
        }
    elif _current["key"] == "2026-11-19":
        # Start from 18 Nov supplier-specific base without altering closed
        # 18 Nov or the historic Paradis/Interfood price index.
        aish_index = _full["indexGroups"]["aish_garden"]
        assert aish_index["baseKey"] == "2026-11-18"
        assert aish_index["points"][0]["key"] == "2026-11-18"
        assert all(point["key"] in {"2026-11-18", "2026-11-19"} for point in aish_index["points"])
        # Reconstruct from the verified baseline, even on a repeat build.
        aish_index["points"] = [aish_index["points"][0]]
        prev_aish = next(p for p in _old if p["key"] == "2026-11-18")
        factor, common = _weighted_index_change(prev_aish, _current)
        prior_val = aish_index["points"][-1]["value"]
        value = round(prior_val * factor, 1) if factor is not None else None
        aish_index["points"].append({
            "key": "2026-11-19",
            "label": "19.11",
            "value": value,
            "commonProducts": common,
            "includedProducts": len(_fresh_produce_price_qty_map(_current)),
            **({"noComparableProducts": True} if factor is None else {}),
        })
        aish_index["previousCommonProducts"] = None
        aish_index["commonProducts"] = common
        aish_index["current"] = value
        aish_index["prevChange"] = round((factor - 1) * 100, 1) if factor is not None else None
        aish_index["periodChange"] = round(value - 100, 1) if value is not None else None
        _full["indexGroups"]["aish_garden"] = aish_index
    elif _current["key"] in {"2026-11-25", "2026-11-26", "2026-11-27", "2026-11-29"}:
        # Aish only: retain the closed 18 and 19 November points verbatim.
        # 19 November has no comparable prices; continue from the last
        # numeric baseline, as the combined produce index already does.
        aish_index = _full["indexGroups"]["aish_garden"]
        assert aish_index["baseKey"] == "2026-11-18"
        closed = [p for p in aish_index["points"] if p["key"] != _current["key"]]
        assert [p["key"] for p in closed] == sorted(p["key"] for p in _old if p.get("indexGroup") == "aish_garden" and p["key"] < _current["key"])
        baseline = next(p for p in reversed(closed) if p["value"] is not None)
        prev_aish = next(p for p in _old if p["key"] == baseline["key"])
        factor, common = _weighted_index_change(prev_aish, _current)
        value = round(baseline["value"] * factor, 1) if factor is not None else None
        aish_index["points"] = closed + [{
            "key": _current["key"],
            "label": _current["start"][:5],
            "value": value,
            "commonProducts": common,
            "includedProducts": len(_fresh_produce_price_qty_map(_current)),
            **({"noComparableProducts": True} if factor is None else {"comparisonBaseKey": baseline["key"]}),
        }]
        aish_index["previousCommonProducts"] = baseline.get("commonProducts")
        aish_index["commonProducts"] = common
        aish_index["current"] = value
        aish_index["prevChange"] = round((factor - 1) * 100, 1) if factor is not None else None
        aish_index["periodChange"] = round(value - 100, 1) if value is not None else None
        _full["indexGroups"]["aish_garden"] = aish_index
    _full["indexGroups"]["unified_produce"] = build_unified_produce_index(_full["periods"], _combined_index)
    (PC / "full.json").write_text(json.dumps(_full, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("FULL_DATA_OK", json.dumps({"currentKey": _current["key"], "rows": _current["rows"], "overpay": _current["overpay"], "preservedPeriods": len(_old)}, ensure_ascii=False))
    raise SystemExit(0)


p2606 = load_gzip_b64([
    PARTS / "hist_2606_0207.v2.b64.00",
    PARTS / "hist_2606_0207.v2.b64.01",
    PARTS / "hist_2606_0207.v2.b64.02",
    PARTS / "hist_2606_0207.v2.b64.03",
])
p2407 = load_gzip_b64([PARTS / "hist_2407_2907.json.gz.b64"])
p3007 = load_gzip_b64([PARTS / "hist_3007_0508.json.gz.b64"])
interfood = load_json(HISTORY / "interfood_20260520.json")
current_payload = load_json(PC / "current.json")
current = current_payload["week"]

p2606 = normalize_hist(
    p2606, key="2026-06-26", label="Прайс 26.06 → 02.07",
    start="26.06.2026", end="02.07.2026", price_date="25.06.2026",
)
p2407 = normalize_hist(
    p2407, key="2026-07-24", label="Прайс 24.07 → 29.07",
    start="24.07.2026", end="29.07.2026", price_date="22.07.2026",
)
p3007 = normalize_hist(
    p3007, key="2026-07-30", label="Прайс 30.07 → 05.08",
    start="30.07.2026", end="05.08.2026", price_date="30.07.2026",
)

expected = {
    "2026-06-26": (13, 216, 149, 38, 0, 29, 8531.74),
    "2026-07-24": (7, 199, 161, 31, 0, 7, 17953.72),
    "2026-07-30": (7, 189, 172, 11, 0, 6, 12514.78),
    "2026-05-20": (13, 305, 20, 0, 269, 16, 1676.33),
}

assert current["key"] in {"2026-08-26", "2026-09-03", "2026-09-11", "2026-09-12", "2026-09-15", "2026-09-16", "2026-09-18", "2026-09-25", "2026-10-01"}, current["key"]
validate_period(current)

full_path = PC / "full.json"
previous_full = load_json(full_path) if full_path.exists() else {"periods": []}
previous_periods = {p.get("key"): p for p in previous_full.get("periods", [])}
p2608 = previous_periods.get("2026-08-26")
p0903 = previous_periods.get("2026-09-03")
p0911 = previous_periods.get("2026-09-11")
p0912 = previous_periods.get("2026-09-12")
p0915 = previous_periods.get("2026-09-15")
p0916 = previous_periods.get("2026-09-16")
p0918 = previous_periods.get("2026-09-18")
p0925 = previous_periods.get("2026-09-25")

if current["key"] == "2026-08-26":
    periods = [current, p3007, p2407, p2606, interfood]
elif current["key"] == "2026-09-03":
    assert p2608 is not None, "Previous 2026-08-26 period is missing from full.json"
    validate_period(p2608)
    periods = [current, p2608, p3007, p2407, p2606, interfood]
elif current["key"] == "2026-09-11":
    assert p2608 is not None, "Previous 2026-08-26 period is missing from full.json"
    assert p0903 is not None, "Previous 2026-09-03 period is missing from full.json"
    validate_period(p2608)
    validate_period(p0903)
    p0903 = dict(p0903)
    p0903["label"] = "Прайс 03.09 → 10.09"
    p0903["start"] = "03.09.2026"
    p0903["end"] = "10.09.2026"
    p0903["priceDocumentDate"] = "02.09.2026"
    periods = [current, p0903, p2608, p3007, p2407, p2606, interfood]
elif current["key"] == "2026-09-12":
    assert p2608 is not None, "Previous 2026-08-26 period is missing from full.json"
    assert p0903 is not None, "Previous 2026-09-03 period is missing from full.json"
    assert p0911 is not None, "Previous 2026-09-11 period is missing from full.json"
    validate_period(p2608)
    validate_period(p0903)
    validate_period(p0911)
    p0903 = dict(p0903)
    p0903["label"] = "Прайс 03.09 → 10.09"
    p0903["start"] = "03.09.2026"
    p0903["end"] = "10.09.2026"
    p0903["priceDocumentDate"] = "02.09.2026"
    p0911 = slice_period_date(
        p0911,
        date_ru="11.09.2026",
        key="2026-09-11",
        label="Прайс 11.09",
        start="11.09.2026",
        end="11.09.2026",
        price_date="10.09.2026",
    )
    periods = [current, p0911, p0903, p2608, p3007, p2407, p2606, interfood]
elif current["key"] == "2026-09-15":
    assert p2608 is not None, "Previous 2026-08-26 period is missing from full.json"
    assert p0903 is not None, "Previous 2026-09-03 period is missing from full.json"
    assert p0911 is not None, "Previous 2026-09-11 period is missing from full.json"
    assert p0912 is not None, "Previous 2026-09-12 period is missing from full.json"
    validate_period(p2608)
    validate_period(p0903)
    validate_period(p0911)
    validate_period(p0912)
    p0903 = dict(p0903)
    p0903["label"] = "Прайс 03.09 → 10.09"
    p0903["start"] = "03.09.2026"
    p0903["end"] = "10.09.2026"
    p0903["priceDocumentDate"] = "02.09.2026"
    p0911 = slice_period_date(
        p0911,
        date_ru="11.09.2026",
        key="2026-09-11",
        label="Прайс 11.09",
        start="11.09.2026",
        end="11.09.2026",
        price_date="10.09.2026",
    )
    p0912 = slice_period_date(
        p0912,
        date_ru="12.09.2026",
        key="2026-09-12",
        label="Прайс 12.09 → 14.09",
        start="12.09.2026",
        end="14.09.2026",
        price_date="11.09.2026",
    )
    periods = [current, p0912, p0911, p0903, p2608, p3007, p2407, p2606, interfood]
elif current["key"] == "2026-10-01":
    assert p2608 is not None, "Previous 2026-08-26 period is missing from full.json"
    assert p0903 is not None, "Previous 2026-09-03 period is missing from full.json"
    assert p0911 is not None, "Previous 2026-09-11 period is missing from full.json"
    assert p0912 is not None, "Previous 2026-09-12 period is missing from full.json"
    assert p0915 is not None, "Previous 2026-09-15 period is missing from full.json"
    assert p0916 is not None, "Previous 2026-09-16 period is missing from full.json"
    assert p0918 is not None, "Previous 2026-09-18 period is missing from full.json"
    assert p0925 is not None, "Previous 2026-09-25 period is missing from full.json"
    validate_period(p2608)
    validate_period(p0903)
    validate_period(p0911)
    validate_period(p0912)
    validate_period(p0915)
    validate_period(p0916)
    validate_period(p0918)
    validate_period(p0925)
    p0903 = dict(p0903)
    p0903["label"] = "Прайс 03.09 → 10.09"
    p0903["start"] = "03.09.2026"
    p0903["end"] = "10.09.2026"
    p0903["priceDocumentDate"] = "02.09.2026"
    p0911 = slice_period_date(
        p0911,
        date_ru="11.09.2026",
        key="2026-09-11",
        label="Прайс 11.09",
        start="11.09.2026",
        end="11.09.2026",
        price_date="10.09.2026",
    )
    p0912 = slice_period_date(
        p0912,
        date_ru="12.09.2026",
        key="2026-09-12",
        label="Прайс 12.09 → 14.09",
        start="12.09.2026",
        end="14.09.2026",
        price_date="11.09.2026",
    )
    p0915 = slice_period_date(
        p0915,
        date_ru="15.09.2026",
        key="2026-09-15",
        label="Прайс 15.09",
        start="15.09.2026",
        end="15.09.2026",
        price_date="14.09.2026",
    )
    p0916 = dict(p0916)
    p0916["label"] = "Прайс 16.09 → 17.09"
    p0916["start"] = "16.09.2026"
    p0916["end"] = "17.09.2026"
    p0916["priceDocumentDate"] = "16.09.2026"
    p0918 = dict(p0918)
    p0918["label"] = "Прайс 18.09 → 24.09"
    p0918["start"] = "18.09.2026"
    p0918["end"] = "24.09.2026"
    p0918["priceDocumentDate"] = "17.09.2026"
    p0925 = dict(p0925)
    p0925["label"] = "Прайс 25.09 → 30.09"
    p0925["start"] = "25.09.2026"
    p0925["end"] = "30.09.2026"
    p0925["priceDocumentDate"] = "24.09.2026"
    periods = [current, p0925, p0918, p0916, p0915, p0912, p0911, p0903, p2608, p3007, p2407, p2606, interfood]

elif current["key"] == "2026-09-25":
    assert p2608 is not None, "Previous 2026-08-26 period is missing from full.json"
    assert p0903 is not None, "Previous 2026-09-03 period is missing from full.json"
    assert p0911 is not None, "Previous 2026-09-11 period is missing from full.json"
    assert p0912 is not None, "Previous 2026-09-12 period is missing from full.json"
    assert p0915 is not None, "Previous 2026-09-15 period is missing from full.json"
    assert p0916 is not None, "Previous 2026-09-16 period is missing from full.json"
    assert p0918 is not None, "Previous 2026-09-18 period is missing from full.json"
    validate_period(p2608)
    validate_period(p0903)
    validate_period(p0911)
    validate_period(p0912)
    validate_period(p0915)
    validate_period(p0916)
    validate_period(p0918)
    p0903 = dict(p0903)
    p0903["label"] = "Прайс 03.09 → 10.09"
    p0903["start"] = "03.09.2026"
    p0903["end"] = "10.09.2026"
    p0903["priceDocumentDate"] = "02.09.2026"
    p0911 = slice_period_date(
        p0911,
        date_ru="11.09.2026",
        key="2026-09-11",
        label="Прайс 11.09",
        start="11.09.2026",
        end="11.09.2026",
        price_date="10.09.2026",
    )
    p0912 = slice_period_date(
        p0912,
        date_ru="12.09.2026",
        key="2026-09-12",
        label="Прайс 12.09 → 14.09",
        start="12.09.2026",
        end="14.09.2026",
        price_date="11.09.2026",
    )
    p0915 = slice_period_date(
        p0915,
        date_ru="15.09.2026",
        key="2026-09-15",
        label="Прайс 15.09",
        start="15.09.2026",
        end="15.09.2026",
        price_date="14.09.2026",
    )
    p0916 = dict(p0916)
    p0916["label"] = "Прайс 16.09 → 17.09"
    p0916["start"] = "16.09.2026"
    p0916["end"] = "17.09.2026"
    p0916["priceDocumentDate"] = "16.09.2026"
    p0918 = dict(p0918)
    p0918["label"] = "Прайс 18.09 → 24.09"
    p0918["start"] = "18.09.2026"
    p0918["end"] = "24.09.2026"
    p0918["priceDocumentDate"] = "17.09.2026"
    periods = [current, p0918, p0916, p0915, p0912, p0911, p0903, p2608, p3007, p2407, p2606, interfood]

elif current["key"] == "2026-09-18":
    assert p2608 is not None, "Previous 2026-08-26 period is missing from full.json"
    assert p0903 is not None, "Previous 2026-09-03 period is missing from full.json"
    assert p0911 is not None, "Previous 2026-09-11 period is missing from full.json"
    assert p0912 is not None, "Previous 2026-09-12 period is missing from full.json"
    assert p0915 is not None, "Previous 2026-09-15 period is missing from full.json"
    assert p0916 is not None, "Previous 2026-09-16 period is missing from full.json"
    validate_period(p2608)
    validate_period(p0903)
    validate_period(p0911)
    validate_period(p0912)
    validate_period(p0915)
    validate_period(p0916)
    p0903 = dict(p0903)
    p0903["label"] = "Прайс 03.09 → 10.09"
    p0903["start"] = "03.09.2026"
    p0903["end"] = "10.09.2026"
    p0903["priceDocumentDate"] = "02.09.2026"
    p0911 = slice_period_date(
        p0911,
        date_ru="11.09.2026",
        key="2026-09-11",
        label="Прайс 11.09",
        start="11.09.2026",
        end="11.09.2026",
        price_date="10.09.2026",
    )
    p0912 = slice_period_date(
        p0912,
        date_ru="12.09.2026",
        key="2026-09-12",
        label="Прайс 12.09 → 14.09",
        start="12.09.2026",
        end="14.09.2026",
        price_date="11.09.2026",
    )
    p0915 = slice_period_date(
        p0915,
        date_ru="15.09.2026",
        key="2026-09-15",
        label="Прайс 15.09",
        start="15.09.2026",
        end="15.09.2026",
        price_date="14.09.2026",
    )
    p0916 = dict(p0916)
    p0916["label"] = "Прайс 16.09 → 17.09"
    p0916["start"] = "16.09.2026"
    p0916["end"] = "17.09.2026"
    p0916["priceDocumentDate"] = "16.09.2026"
    periods = [current, p0916, p0915, p0912, p0911, p0903, p2608, p3007, p2407, p2606, interfood]

else:
    assert p2608 is not None, "Previous 2026-08-26 period is missing from full.json"
    assert p0903 is not None, "Previous 2026-09-03 period is missing from full.json"
    assert p0911 is not None, "Previous 2026-09-11 period is missing from full.json"
    assert p0912 is not None, "Previous 2026-09-12 period is missing from full.json"
    assert p0915 is not None, "Previous 2026-09-15 period is missing from full.json"
    validate_period(p2608)
    validate_period(p0903)
    validate_period(p0911)
    validate_period(p0912)
    validate_period(p0915)
    p0903 = dict(p0903)
    p0903["label"] = "Прайс 03.09 → 10.09"
    p0903["start"] = "03.09.2026"
    p0903["end"] = "10.09.2026"
    p0903["priceDocumentDate"] = "02.09.2026"
    p0911 = slice_period_date(
        p0911,
        date_ru="11.09.2026",
        key="2026-09-11",
        label="Прайс 11.09",
        start="11.09.2026",
        end="11.09.2026",
        price_date="10.09.2026",
    )
    p0912 = slice_period_date(
        p0912,
        date_ru="12.09.2026",
        key="2026-09-12",
        label="Прайс 12.09 → 14.09",
        start="12.09.2026",
        end="14.09.2026",
        price_date="11.09.2026",
    )
    p0915 = slice_period_date(
        p0915,
        date_ru="15.09.2026",
        key="2026-09-15",
        label="Прайс 15.09",
        start="15.09.2026",
        end="15.09.2026",
        price_date="14.09.2026",
    )
    periods = [current, p0915, p0912, p0911, p0903, p2608, p3007, p2407, p2606, interfood]

for p in periods:
    if p["key"] in {current["key"], "2026-08-26", "2026-09-03", "2026-09-11", "2026-09-12", "2026-09-15", "2026-09-16", "2026-09-18", "2026-09-25"}:
        validate_period(p)
        continue
    got = (
        int(p["docs"]), int(p["rows"]), int(p["above"]), int(p["below"]),
        int(p.get("equal", 0)), int(p["unmatched"]), round(float(p["overpay"]), 2),
    )
    want = expected[p["key"]]
    assert got == want, (p["key"], got, want)
    validate_period(p)

paradis_index = {
    "supplier": "Парадис Экзотика",
    "baseKey": "2026-06-26",
    "baseLabel": "26.06–02.07",
    "points": [
        {"key": "2026-06-26", "label": "26.06–02.07", "value": 100.0},
        {"key": "2026-07-24", "label": "24.07–29.07", "value": 98.5},
        {"key": "2026-07-30", "label": "30.07–05.08", "value": 101.2},
        {"key": "2026-08-26", "label": "26.08–01.09", "value": 108.9},
    ],
    "current": 108.9,
    "prevChange": 7.6,
    "periodChange": 8.9,
}

last_index = 108.9
prev_period = p2608

if current["key"] == "2026-09-03":
    factor, common_count = _weighted_index_change(p2608, current)
    if factor is None:
        paradis_index["current"] = None
        paradis_index["prevChange"] = None
        paradis_index["periodChange"] = None
    else:
        new_index = round(last_index * factor, 1)
        paradis_index["points"].append({"key": "2026-09-03", "label": "03.09–10.09", "value": new_index})
        paradis_index["current"] = new_index
        paradis_index["prevChange"] = round((new_index / last_index - 1.0) * 100.0, 1)
        paradis_index["periodChange"] = round(new_index - 100.0, 1)
        paradis_index["commonProducts"] = common_count
elif current["key"] == "2026-09-11":
    factor_0903, common_0903 = _weighted_index_change(p2608, p0903)
    if factor_0903 is None:
        paradis_index["current"] = None
        paradis_index["prevChange"] = None
        paradis_index["periodChange"] = None
    else:
        index_0903 = round(last_index * factor_0903, 1)
        paradis_index["points"].append({"key": "2026-09-03", "label": "03.09–10.09", "value": index_0903})
        factor_0911, common_0911 = _weighted_index_change(p0903, current)
        if factor_0911 is None:
            paradis_index["current"] = None
            paradis_index["prevChange"] = None
            paradis_index["periodChange"] = None
            paradis_index["commonProducts"] = 0
        else:
            index_0911 = round(index_0903 * factor_0911, 1)
            paradis_index["points"].append({"key": "2026-09-11", "label": "с 11.09", "value": index_0911})
            paradis_index["current"] = index_0911
            paradis_index["prevChange"] = round((index_0911 / index_0903 - 1.0) * 100.0, 1)
            paradis_index["periodChange"] = round(index_0911 - 100.0, 1)
            paradis_index["commonProducts"] = common_0911
            paradis_index["previousCommonProducts"] = common_0903
elif current["key"] in {"2026-09-12", "2026-09-15", "2026-09-16", "2026-09-18", "2026-09-25", "2026-10-01"}:
    stored_index = previous_full.get("indexGroups", {}).get("paradis")
    if stored_index:
        paradis_index = stored_index

combined_index = build_combined_price_index(periods)

full = {
    "generatedAt": current_payload["generatedAt"],
    "currentKey": current["key"],
    "periods": periods,
    "indexGroups": {
        "paradis": combined_index,
        "interfood": combined_index,
        "unified_produce": build_unified_produce_index(periods, combined_index),
    },
}

HISTORY.mkdir(parents=True, exist_ok=True)
for path, data in [
    (HISTORY / "paradis_20260626.json", p2606),
    (HISTORY / "paradis_20260724.json", p2407),
    (HISTORY / "paradis_20260730.json", p3007),
    (PC / "full.json", full),
]:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

print("FULL_DATA_OK", json.dumps({
    "generatedAt": full["generatedAt"],
    "currentKey": full["currentKey"],
    "periods": [
        {
            "key": p["key"], "docs": p["docs"], "rows": p["rows"],
            "above": p["above"], "below": p["below"],
            "equal": p.get("equal", 0), "unmatched": p["unmatched"],
            "overpay": p["overpay"],
        } for p in periods
    ],
    "paradisIndex": full["indexGroups"]["paradis"],
}, ensure_ascii=False))
