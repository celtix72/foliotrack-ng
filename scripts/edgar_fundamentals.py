#!/usr/bin/env python3
"""
FolioTrackNG SEC EDGAR XBRL Extractor using edgartools.
Reads official 10-K, 10-Q, 20-F, and 6-K XBRL facts for US equities & SEC ADRs
to extract GAAP OCF, CapEx, FCF, SBC, Diluted Shares YoY, Debt YoY, Interest Expense,
Operating Income, ROIC, and Quarterly GAAP Revenue YoY.
"""

import argparse
import json
import math
import os
import sys
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple


CONCEPT_GROUPS = {
    "revenue": [
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "RevenueFromContractWithCustomerIncludingAssessedTax",
        "Revenues",
        "SalesRevenueNet",
        "SalesRevenueServicesNet",
        "InterestAndDividendIncomeOperating",
    ],
    "operatingIncome": [
        "OperatingIncomeLoss",
        "IncomeLossFromContinuingOperationsBeforeInterestAndTaxes",
    ],
    "pretaxIncome": [
        "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
        "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
    ],
    "taxExpense": [
        "IncomeTaxExpenseBenefit",
    ],
    "interestExpense": [
        "InterestExpenseNonoperating",
        "InterestExpenseDebt",
        "InterestExpense",
        "InterestAndDebtExpense",
    ],
    "netIncome": [
        "NetIncomeLoss",
        "ProfitLoss",
    ],
    "grossProfit": [
        "GrossProfit",
    ],
    "ocf": [
        "NetCashProvidedByUsedInOperatingActivities",
        "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
    ],
    "capex": [
        "PaymentsToAcquirePropertyPlantAndEquipment",
        "PaymentsToAcquireProductiveAssets",
        "PaymentsToAcquireOtherPropertyPlantAndEquipment",
        "PaymentsForCapitalImprovements",
        "PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets",
    ],
    "sbc": [
        "ShareBasedCompensation",
        "AllocatedShareBasedCompensationExpense",
        "AdjustmentsToAdditionalPaidInCapitalSharebasedCompensationRequisiteServicePeriodRecognitionValue",
    ],
    "dilutedShares": [
        "WeightedAverageNumberOfDilutedSharesOutstanding",
        "WeightedAverageNumberOfSharesOutstandingDiluted",
        "WeightedAverageNumberOfShareOutstandingBasicAndDiluted",
    ],
    "debtTotalDirect": [
        "DebtAndCapitalLeaseObligations",
        "LongTermDebtAndCapitalLeaseObligations",
    ],
    "debtLongTermAll": [
        "LongTermDebt",
    ],
    "debtLongTermNoncurrent": [
        "LongTermDebtNoncurrent",
        "LongTermDebtAndCapitalLeaseObligationsNoncurrent",
    ],
    "debtCurrent": [
        "LongTermDebtCurrent",
        "ShortTermBorrowings",
        "DebtCurrent",
        "LongTermDebtAndCapitalLeaseObligationsCurrent",
        "SeniorNotesCurrent",
    ],
    "debtSpecializedNoncurrent": [
        "LongTermLoansFromBank",
        "SeniorLongTermNotes",
        "ConvertibleDebtNoncurrent",
        "ConvertibleNotesPayable",
        "UnsecuredLongTermDebt",
    ],
    "cash": [
        "CashAndCashEquivalentsAtCarryingValue",
        "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
        "Cash",
    ],
    "shortTermInvestments": [
        "ShortTermInvestments",
        "MarketableSecuritiesCurrent",
        "AvailableForSaleSecuritiesDebtSecuritiesCurrent",
    ],
    "equity": [
        "StockholdersEquity",
        "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
    ],
}

ALLOWED_FORMS = {"10-K", "10-K/A", "10-Q", "10-Q/A", "20-F", "20-F/A", "6-K", "6-K/A"}
ANNUAL_FORMS = {"10-K", "10-K/A", "20-F", "20-F/A"}


def _parse_date(val: Any) -> Optional[datetime]:
    if val is None:
        return None
    s = str(val).strip()[:10]
    if not s or s.lower() in ("nat", "none", "nan"):
        return None
    try:
        return datetime.strptime(s, "%Y-%m-%d")
    except Exception:
        return None


def _short_concept(c: str) -> str:
    s = str(c or "")
    return s.split(":", 1)[1] if ":" in s else s


def _safe_float(v: Any) -> Optional[float]:
    try:
        f = float(v)
        if math.isnan(f) or math.isinf(f):
            return None
        return f
    except Exception:
        return None


def _pick_preferred_unit_records(records: List[Dict[str, Any]], preferred_currency: str = "USD", is_shares: bool = False) -> Tuple[List[Dict[str, Any]], Optional[str]]:
    if not records:
        return [], None
    if is_shares:
        share_recs = [r for r in records if str(r.get("unit") or "").lower() in ("shares", "share")]
        if share_recs:
            return share_recs, "shares"
        return records, records[0].get("unit")

    by_unit: Dict[str, List[Dict[str, Any]]] = {}
    for r in records:
        u = str(r.get("unit") or "").strip().upper()
        if not u or "PER SHARE" in u or u in ("NUMBER", "PURE", "RATIO"):
            continue
        by_unit.setdefault(u, []).append(r)

    if not by_unit:
        return [], None

    pref = preferred_currency.upper()
    if pref in by_unit:
        # Check that preferred currency has recent data (not stale 2016-only)
        pref_max_end = max(r["end_str"] for r in by_unit[pref])
        all_max_end = max(r["end_str"] for recs in by_unit.values() for r in recs)
        if pref_max_end >= all_max_end[:4]:
            return by_unit[pref], pref

    # Otherwise choose the currency with the most recent filing/period end
    best_unit = max(
        by_unit.keys(),
        key=lambda u: (max(r["end_str"] for r in by_unit[u]), len(by_unit[u])),
    )
    return by_unit[best_unit], best_unit


def _dedup_duration_facts(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    by_span: Dict[Tuple[str, str], Dict[str, Any]] = {}
    for r in records:
        if not r.get("start_dt") or not r.get("end_dt"):
            continue
        dur = (r["end_dt"] - r["start_dt"]).days
        if dur <= 0:
            continue
        r["dur"] = dur
        key = (r["start_str"], r["end_str"])
        prev = by_span.get(key)
        # Prefer latest filing_date, and annual form over interim for exact same span
        rank = (
            1 if r["form"] in ANNUAL_FORMS else 0,
            r["filed_str"],
        )
        if prev is None or rank >= (1 if prev["form"] in ANNUAL_FORMS else 0, prev["filed_str"]):
            by_span[key] = r
    return sorted(by_span.values(), key=lambda x: (x["end_str"], x["start_str"], x["filed_str"]))


def _dedup_instant_facts(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    by_end: Dict[str, Dict[str, Any]] = {}
    for r in records:
        if not r.get("end_dt"):
            continue
        key = r["end_str"]
        prev = by_end.get(key)
        rank = (1 if r["form"] in ANNUAL_FORMS else 0, r["filed_str"])
        if prev is None or rank >= (1 if prev["form"] in ANNUAL_FORMS else 0, prev["filed_str"]):
            by_end[key] = r
    return sorted(by_end.values(), key=lambda x: (x["end_str"], x["filed_str"]))


def _compute_ttm_from_records(records: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    facts = _dedup_duration_facts(records)
    if not facts:
        return None

    annuals = [r for r in facts if 330 <= r["dur"] <= 390]
    latest_fy = annuals[-1] if annuals else None
    ytds = [r for r in facts if 140 <= r["dur"] <= 300]
    quarters = [r for r in facts if 70 <= r["dur"] <= 115]

    # 1. Preferred: Latest FY + Latest YTD after FY - Prior-Year matching YTD
    if latest_fy:
        later_ytds = [
            r for r in ytds
            if r["end_dt"] > latest_fy["end_dt"]
            and r["start_dt"] >= latest_fy["end_dt"]
        ]
        # Note: Q1 standalone also works if no YTD tags exist after FY
        later_q1s = [
            r for r in quarters
            if r["end_dt"] > latest_fy["end_dt"]
            and abs((r["start_dt"] - latest_fy["end_dt"]).days) <= 7
        ]
        ytd_candidates = sorted(later_ytds + later_q1s, key=lambda x: (x["end_str"], x["dur"]))
        if ytd_candidates:
            cur_ytd = ytd_candidates[-1]
            # Find matching prior-year YTD (~365d earlier with matching duration)
            prior_matches = [
                r for r in (ytds + quarters)
                if 340 <= (cur_ytd["end_dt"] - r["end_dt"]).days <= 390
                and abs(cur_ytd["dur"] - r["dur"]) <= 15
            ]
            if prior_matches:
                prev_ytd = prior_matches[-1]
                ttm_val = latest_fy["val"] + cur_ytd["val"] - prev_ytd["val"]
                return {
                    "value": ttm_val,
                    "method": "FY+YTD-PriorYTD",
                    "periodEnd": cur_ytd["end_str"],
                    "form": cur_ytd["form"],
                    "filingDate": cur_ytd["filed_str"],
                }

    # 2. Fallback: Sum 4 most recent non-overlapping consecutive standalone quarters
    if len(quarters) >= 4:
        # Take newest distinct end_str quarters backwards
        seq: List[Dict[str, Any]] = []
        for r in reversed(quarters):
            if not seq:
                seq.append(r)
            else:
                gap = (seq[-1]["start_dt"] - r["end_dt"]).days
                if -5 <= gap <= 7:
                    seq.append(r)
                    if len(seq) == 4:
                        break
        if len(seq) == 4:
            total_span = (seq[0]["end_dt"] - seq[-1]["start_dt"]).days
            if 340 <= total_span <= 390:
                return {
                    "value": sum(q["val"] for q in seq),
                    "method": "Sum4Q",
                    "periodEnd": seq[0]["end_str"],
                    "form": seq[0]["form"],
                    "filingDate": seq[0]["filed_str"],
                }

    # 3. Fallback: Latest Annual FY (common for 20-F foreign private issuers)
    if latest_fy:
        return {
            "value": latest_fy["val"],
            "method": "LatestFY",
            "periodEnd": latest_fy["end_str"],
            "form": latest_fy["form"],
            "filingDate": latest_fy["filed_str"],
        }

    return None


def _derive_standalone_quarters(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    facts = _dedup_duration_facts(records)
    quarters = [dict(r, derived=False) for r in facts if 70 <= r["dur"] <= 115]
    by_end = {q["end_str"]: q for q in quarters}

    # Also derive missing standalone quarters via YTD_current - YTD_previous or FY - 9M
    longer = [r for r in facts if 140 <= r["dur"] <= 390]
    by_start: Dict[str, List[Dict[str, Any]]] = {}
    for r in facts:
        by_start.setdefault(r["start_str"], []).append(r)

    for r in longer:
        same_start = sorted(by_start.get(r["start_str"], []), key=lambda x: x["end_str"])
        # Look for an immediately preceding cumulative period (~75-105d shorter) sharing period_start
        candidates = [
            p for p in same_start
            if p["end_dt"] < r["end_dt"] and 70 <= (r["end_dt"] - p["end_dt"]).days <= 115
        ]
        if candidates:
            prev_cum = candidates[-1]
            q_end = r["end_str"]
            if q_end not in by_end:
                by_end[q_end] = {
                    "val": r["val"] - prev_cum["val"],
                    "start_dt": prev_cum["end_dt"],
                    "start_str": prev_cum["end_str"],
                    "end_dt": r["end_dt"],
                    "end_str": q_end,
                    "dur": (r["end_dt"] - prev_cum["end_dt"]).days,
                    "form": r["form"],
                    "filed_str": r["filed_str"],
                    "derived": True,
                }
    return sorted(by_end.values(), key=lambda x: (x["end_str"], x["filed_str"]))


def _compute_quarterly_yoy(records: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    quarters = _derive_standalone_quarters(records)
    if not quarters:
        # Non-quarterly (e.g. semi-annual 6M or annual FY from 20-F): tag isQuarterly = False explicitly
        facts = _dedup_duration_facts(records)
        if not facts:
            return None
        latest = facts[-1]
        prior = [
            r for r in facts[:-1]
            if 335 <= (latest["end_dt"] - r["end_dt"]).days <= 395
            and abs(latest["dur"] - r["dur"]) <= 15
        ]
        yoy = ((latest["val"] - prior[-1]["val"]) / abs(prior[-1]["val"])) * 100.0 if prior and prior[-1]["val"] != 0 else None
        p_kind = "FY" if latest["dur"] >= 330 else ("6M" if 165 <= latest["dur"] <= 205 else "OTHER")
        return {
            "latestValue": latest["val"],
            "priorValue": prior[-1]["val"] if prior else None,
            "yoyPct": round(yoy, 2) if yoy is not None else None,
            "periodStart": latest["start_str"],
            "periodEnd": latest["end_str"],
            "durationDays": latest["dur"],
            "isQuarterly": False,
            "periodKind": p_kind,
            "form": latest["form"],
            "filingDate": latest["filed_str"],
            "derived": False,
        }

    latest_q = quarters[-1]
    prior_matches = [
        q for q in quarters[:-1]
        if 335 <= (latest_q["end_dt"] - q["end_dt"]).days <= 395
    ]
    prior_q = prior_matches[-1] if prior_matches else None
    yoy = None
    if prior_q and prior_q["val"] != 0:
        yoy = ((latest_q["val"] - prior_q["val"]) / abs(prior_q["val"])) * 100.0

    return {
        "latestValue": latest_q["val"],
        "priorValue": prior_q["val"] if prior_q else None,
        "yoyPct": round(yoy, 2) if yoy is not None else None,
        "periodStart": latest_q["start_str"],
        "periodEnd": latest_q["end_str"],
        "durationDays": latest_q["dur"],
        "isQuarterly": True,
        "periodKind": "Q",
        "form": latest_q["form"],
        "filingDate": latest_q["filed_str"],
        "derived": bool(latest_q.get("derived")),
    }


def _compute_share_dilution_yoy(df_rows: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    # Compare matching concepts independently first so concept shifts never distort YoY
    for concept in CONCEPT_GROUPS["dilutedShares"]:
        recs = [r for r in df_rows if r["concept"] == concept]
        recs, unit = _pick_preferred_unit_records(recs, is_shares=True)
        facts = _dedup_duration_facts(recs)
        if not facts:
            continue
        # Prefer latest standalone quarter (~90d), else latest YTD/FY
        quarters = [r for r in facts if 70 <= r["dur"] <= 115]
        ordered_candidates = sorted(facts, key=lambda x: (x["end_str"], -abs(x["dur"] - 90)), reverse=True)
        if quarters:
            latest_q = quarters[-1]
            prior_q = [r for r in quarters if 335 <= (latest_q["end_dt"] - r["end_dt"]).days <= 395]
            if prior_q and prior_q[-1]["val"] > 0:
                yoy = ((latest_q["val"] - prior_q[-1]["val"]) / prior_q[-1]["val"]) * 100.0
                return {
                    "yoyPct": round(yoy, 2),
                    "latestShares": latest_q["val"],
                    "priorShares": prior_q[-1]["val"],
                    "periodEnd": latest_q["end_str"],
                    "priorPeriodEnd": prior_q[-1]["end_str"],
                    "concept": concept,
                    "form": latest_q["form"],
                }
        for cur in ordered_candidates[:4]:
            prior = [
                r for r in facts
                if 335 <= (cur["end_dt"] - r["end_dt"]).days <= 395
                and abs(cur["dur"] - r["dur"]) <= 15
                and r["val"] > 0
            ]
            if prior:
                p = prior[-1]
                yoy = ((cur["val"] - p["val"]) / p["val"]) * 100.0
                return {
                    "yoyPct": round(yoy, 2),
                    "latestShares": cur["val"],
                    "priorShares": p["val"],
                    "periodEnd": cur["end_str"],
                    "priorPeriodEnd": p["end_str"],
                    "concept": concept,
                    "form": cur["form"],
                }
    return None


def _extract_group_records(
    df_rows: List[Dict[str, Any]],
    group_name: str,
    preferred_currency: str = "USD",
    company_max_dt: Optional[datetime] = None,
    max_stale_days: int = 540,
) -> Tuple[List[Dict[str, Any]], Optional[str], Optional[str]]:
    concepts = CONCEPT_GROUPS.get(group_name, [])
    candidates: List[Tuple[int, str, List[Dict[str, Any]], Optional[str], str]] = []
    for idx, concept in enumerate(concepts):
        subset = [r for r in df_rows if r["concept"] == concept]
        if not subset:
            continue
        picked, unit = _pick_preferred_unit_records(subset, preferred_currency=preferred_currency)
        if not picked:
            continue
        latest_dt = max(r["end_dt"] for r in picked)
        if company_max_dt and (company_max_dt - latest_dt).days > max_stale_days:
            continue
        latest_str = latest_dt.strftime("%Y-%m-%d")
        candidates.append((idx, latest_str, picked, unit, concept))

    if not candidates:
        return [], None, None

    # Pick the concept with the newest period_end (prefer USD + earlier concept priority on ties)
    candidates.sort(key=lambda item: (item[1], 1 if item[3] == preferred_currency else 0, -item[0]), reverse=True)
    _, _, best_recs, best_unit, best_concept = candidates[0]
    return best_recs, best_unit, best_concept


def _compute_debt_series(
    df_rows: List[Dict[str, Any]],
    preferred_currency: str = "USD",
    company_max_dt: Optional[datetime] = None,
    max_stale_days: int = 540,
) -> Optional[Dict[str, Any]]:
    # Pick best non-overlapping debt snapshot strategy at each instant end_date
    def get_map(group_name: str) -> Tuple[Dict[str, Dict[str, Any]], Optional[str]]:
        all_recs = []
        for concept in CONCEPT_GROUPS[group_name]:
            c_recs = [r for r in df_rows if r["concept"] == concept]
            if not c_recs:
                continue
            picked_c, _ = _pick_preferred_unit_records(c_recs, preferred_currency=preferred_currency)
            if not picked_c:
                continue
            c_max = max(r["end_dt"] for r in picked_c)
            if company_max_dt and (company_max_dt - c_max).days > max_stale_days:
                continue
            all_recs.extend(picked_c)
        if not all_recs:
            return {}, None
        picked, unit = _pick_preferred_unit_records(all_recs, preferred_currency=preferred_currency)
        dedup = _dedup_instant_facts(picked)
        return {r["end_str"]: r for r in dedup}, unit

    direct_map, direct_unit = get_map("debtTotalDirect")
    lt_all_map, lt_all_unit = get_map("debtLongTermAll")
    lt_nc_map, lt_nc_unit = get_map("debtLongTermNoncurrent")
    curr_map, curr_unit = get_map("debtCurrent")

    # Component-level debt map for filers like FPI 20-F (e.g. BABA: SeniorLongTermNotes + LongTermLoansFromBank + ConvertibleDebtNoncurrent)
    spec_nc_by_concept: Dict[str, Tuple[Dict[str, Dict[str, Any]], Optional[str]]] = {}
    for concept in CONCEPT_GROUPS["debtSpecializedNoncurrent"]:
        c_recs = [r for r in df_rows if r["concept"] == concept]
        if not c_recs:
            continue
        picked_c, unit_c = _pick_preferred_unit_records(c_recs, preferred_currency=preferred_currency)
        if not picked_c:
            continue
        c_max = max(r["end_dt"] for r in picked_c)
        if company_max_dt and (company_max_dt - c_max).days > max_stale_days:
            continue
        dedup_c = _dedup_instant_facts(picked_c)
        spec_nc_by_concept[concept] = ({r["end_str"]: r for r in dedup_c}, unit_c)

    spec_dates: set = set()
    for cmap, _ in spec_nc_by_concept.values():
        spec_dates.update(cmap.keys())

    # Gather all candidate balance sheet dates across debt maps
    all_dates = sorted(set(direct_map) | set(lt_all_map) | set(lt_nc_map) | set(curr_map) | spec_dates)
    if not all_dates:
        return None

    totals_by_date: Dict[str, Tuple[float, str, str, str]] = {}
    for d in all_dates:
        if d in direct_map:
            r = direct_map[d]
            totals_by_date[d] = (r["val"], direct_unit or "USD", r["form"], r["filed_str"])
        elif d in lt_nc_map and (lt_nc_unit == curr_unit or d not in curr_map):
            r_nc = lt_nc_map[d]
            r_c = curr_map.get(d)
            totals_by_date[d] = (
                r_nc["val"] + (r_c["val"] if r_c else 0.0),
                lt_nc_unit or "USD",
                r_nc["form"],
                r_nc["filed_str"],
            )
        elif d in lt_all_map and (lt_all_unit == preferred_currency or d not in spec_dates):
            r_lt = lt_all_map[d]
            r_c = curr_map.get(d) if (curr_unit == lt_all_unit) else None
            # Add short-term/current borrowings only when not already identical and unit matches
            extra = (r_c["val"] if (r_c and r_c["concept"] in ("ShortTermBorrowings", "DebtCurrent", "SeniorNotesCurrent")) else 0.0)
            totals_by_date[d] = (r_lt["val"] + extra, lt_all_unit or "USD", r_lt["form"], r_lt["filed_str"])
        elif d in spec_dates:
            comp_vals = []
            comp_unit = None
            comp_form = "20-F"
            comp_filed = "1900-01-01"
            for cmap, cu in spec_nc_by_concept.values():
                if d in cmap and (comp_unit is None or cu == comp_unit):
                    comp_unit = cu
                    r = cmap[d]
                    comp_vals.append(r["val"])
                    comp_form = r["form"]
                    if r["filed_str"] > comp_filed:
                        comp_filed = r["filed_str"]
            if comp_vals and comp_unit:
                r_c = curr_map.get(d) if (curr_unit == comp_unit) else None
                totals_by_date[d] = (
                    sum(comp_vals) + (r_c["val"] if r_c else 0.0),
                    comp_unit,
                    comp_form,
                    comp_filed,
                )
        elif d in lt_all_map:
            r_lt = lt_all_map[d]
            r_c = curr_map.get(d) if (curr_unit == lt_all_unit) else None
            extra = (r_c["val"] if (r_c and r_c["concept"] in ("ShortTermBorrowings", "DebtCurrent", "SeniorNotesCurrent")) else 0.0)
            totals_by_date[d] = (r_lt["val"] + extra, lt_all_unit or "USD", r_lt["form"], r_lt["filed_str"])
        elif d in curr_map:
            r_c = curr_map[d]
            totals_by_date[d] = (r_c["val"], curr_unit or "USD", r_c["form"], r_c["filed_str"])

    if not totals_by_date:
        return None

    ordered = sorted(totals_by_date.keys())
    latest_d = ordered[-1]
    latest_val, latest_unit, latest_form, latest_filed = totals_by_date[latest_d]
    latest_dt = _parse_date(latest_d)

    prior_d = None
    for d in reversed(ordered[:-1]):
        dt = _parse_date(d)
        if dt and latest_dt and 330 <= (latest_dt - dt).days <= 400 and totals_by_date[d][1] == latest_unit:
            prior_d = d
            break

    prior_val = totals_by_date[prior_d][0] if prior_d else None
    yoy = None
    if prior_val is not None and prior_val > 0:
        yoy = ((latest_val - prior_val) / prior_val) * 100.0

    return {
        "totalDebt": latest_val,
        "priorTotalDebt": prior_val,
        "debtGrowthYoY": round(yoy, 2) if yoy is not None else None,
        "unit": latest_unit,
        "periodEnd": latest_d,
        "priorPeriodEnd": prior_d,
        "form": latest_form,
        "filingDate": latest_filed,
    }


def extract_with_edgartools(ticker: str, identity: str) -> Dict[str, Any]:
    from edgar import Company, set_identity

    set_identity(identity)
    clean_ticker = ticker.strip().upper()
    company = Company(clean_ticker)
    facts = company.get_facts()
    if facts is None:
        return {"success": False, "ticker": clean_ticker, "error": "No SEC facts returned"}

    df = facts.query().to_dataframe()
    if df is None or df.empty:
        return {"success": False, "ticker": clean_ticker, "error": "Empty XBRL fact table"}

    df = df[df["form_type"].astype(str).str.upper().isin(ALLOWED_FORMS)].copy()
    rows: List[Dict[str, Any]] = []
    for rec in df.to_dict("records"):
        val = _safe_float(rec.get("numeric_value"))
        if val is None:
            continue
        end_dt = _parse_date(rec.get("period_end"))
        if not end_dt:
            continue
        start_dt = _parse_date(rec.get("period_start"))
        filed_dt = _parse_date(rec.get("filing_date"))
        rows.append({
            "concept": _short_concept(rec.get("concept")),
            "val": val,
            "unit": str(rec.get("unit") or "").strip(),
            "start_dt": start_dt,
            "start_str": start_dt.strftime("%Y-%m-%d") if start_dt else None,
            "end_dt": end_dt,
            "end_str": end_dt.strftime("%Y-%m-%d"),
            "filed_str": filed_dt.strftime("%Y-%m-%d") if filed_dt else "1900-01-01",
            "form": str(rec.get("form_type") or "").upper(),
            "fiscal_year": rec.get("fiscal_year"),
            "fiscal_period": rec.get("fiscal_period"),
        })

    if not rows:
        return {"success": False, "ticker": clean_ticker, "error": "No valid dated XBRL facts"}

    company_max_dt = max(r["end_dt"] for r in rows)

    def get_ttm(group_name: str, abs_positive: bool = False) -> Optional[Dict[str, Any]]:
        concepts = CONCEPT_GROUPS.get(group_name, [])
        candidates: List[Tuple[int, str, Optional[str], str, List[Dict[str, Any]]]] = []
        for idx, concept in enumerate(concepts):
            subset = [r for r in rows if r["concept"] == concept]
            if not subset:
                continue
            picked, unit = _pick_preferred_unit_records(subset, preferred_currency="USD")
            if not picked:
                continue
            latest_dt = max(r["end_dt"] for r in picked)
            if company_max_dt and (company_max_dt - latest_dt).days > 540:
                continue
            candidates.append((idx, latest_dt.strftime("%Y-%m-%d"), unit, concept, picked))
        candidates.sort(key=lambda item: (item[1], 1 if item[2] == "USD" else 0, -item[0]), reverse=True)
        for _, _, unit, concept, recs in candidates:
            res = _compute_ttm_from_records(recs)
            if res:
                v = abs(res["value"]) if abs_positive else res["value"]
                return {**res, "value": v, "unit": unit, "concept": concept}
        return None

    ocf = get_ttm("ocf")
    capex = get_ttm("capex", abs_positive=True)
    sbc = get_ttm("sbc", abs_positive=True)
    interest_exp = get_ttm("interestExpense", abs_positive=True)
    op_income = get_ttm("operatingIncome")
    pretax = get_ttm("pretaxIncome")
    tax_exp = get_ttm("taxExpense")
    revenue_ttm = get_ttm("revenue")
    gross_profit = get_ttm("grossProfit")
    net_income = get_ttm("netIncome")

    rev_recs, rev_unit, rev_concept = _extract_group_records(rows, "revenue", preferred_currency="USD", company_max_dt=company_max_dt)
    quarterly_rev = _compute_quarterly_yoy(rev_recs) if rev_recs else None
    if quarterly_rev:
        quarterly_rev["unit"] = rev_unit
        quarterly_rev["concept"] = rev_concept

    dilution = _compute_share_dilution_yoy(rows)
    debt = _compute_debt_series(rows, preferred_currency="USD", company_max_dt=company_max_dt)

    # Latest cash + short-term investments + equity instants for ROIC (net of cash & ST marketable securities)
    cash_recs, cash_unit, cash_concept = _extract_group_records(rows, "cash", preferred_currency="USD", company_max_dt=company_max_dt)
    cash_latest = _dedup_instant_facts(cash_recs)[-1] if cash_recs else None
    sti_recs, sti_unit, _ = _extract_group_records(rows, "shortTermInvestments", preferred_currency="USD", company_max_dt=company_max_dt)
    sti_latest = _dedup_instant_facts(sti_recs)[-1] if sti_recs else None
    eq_recs, eq_unit, _ = _extract_group_records(rows, "equity", preferred_currency="USD", company_max_dt=company_max_dt)
    eq_latest = _dedup_instant_facts(eq_recs)[-1] if eq_recs else None

    # Compute FCF = OCF - CapEx only when both share currency and CapEx > 0
    fcf_data = None
    if ocf and capex and ocf.get("unit") == capex.get("unit"):
        fcf_data = {
            "value": ocf["value"] - capex["value"],
            "unit": ocf["unit"],
            "method": f"OCF({ocf['method']})-CapEx({capex['method']})",
        }

    # Compute ROIC = NOPAT / Invested Capital excluding excess Cash & ST Investments
    roic_val = None
    roic_components = None
    if op_income and eq_latest and cash_latest:
        u = op_income.get("unit")
        if u and u == eq_latest.get("unit") == cash_latest.get("unit"):
            eff_tax = 0.21
            if pretax and tax_exp and pretax.get("unit") == u and tax_exp.get("unit") == u and pretax["value"] > 0:
                eff_tax = max(0.0, min(0.45, tax_exp["value"] / pretax["value"]))
            nopat = op_income["value"] * (1.0 - eff_tax)
            debt_for_ic = debt["totalDebt"] if (debt and debt.get("unit") == u) else 0.0

            sti_for_ic = 0.0
            if sti_latest and cash_concept != "ShortTermInvestments":
                if sti_unit == u:
                    sti_for_ic = sti_latest["val"]
                elif sti_unit and cash_concept:
                    # Convert local-unit ShortTermInvestments (e.g. BABA CNY) via implied filing FX rate from same-concept Cash
                    same_end_local = [
                        r for r in rows
                        if r["concept"] == cash_concept and r["unit"] == sti_unit and r["end_str"] == cash_latest["end_str"] and r["val"] > 0
                    ]
                    if same_end_local:
                        fx_implied = cash_latest["val"] / same_end_local[-1]["val"]
                        sti_for_ic = sti_latest["val"] * fx_implied

            total_cash_deducted = cash_latest["val"] + sti_for_ic
            invested_cap = eq_latest["val"] + debt_for_ic - total_cash_deducted
            if invested_cap > 0:
                roic_val = round(nopat / invested_cap, 4)
                roic_components = {
                    "nopat": round(nopat),
                    "operatingIncome": round(op_income["value"]),
                    "effectiveTaxRate": round(eff_tax, 4),
                    "investedCapital": round(invested_cap),
                    "equity": round(eq_latest["val"]),
                    "totalDebt": round(debt_for_ic),
                    "cashAndStInvestments": round(total_cash_deducted),
                    "includesShortTermInvestments": sti_for_ic > 0,
                    "unit": u,
                    "periodEnd": op_income.get("periodEnd"),
                    "form": op_income.get("form"),
                }

    # Identify newest filing info across extracted facts
    latest_filing = max(
        [
            {"form": x["form"], "filingDate": x["filingDate"], "periodEndDate": x["periodEnd"]}
            for x in [ocf, capex, revenue_ttm, quarterly_rev, debt]
            if x and x.get("filingDate")
        ],
        key=lambda f: (f["filingDate"], f["periodEndDate"]),
        default=None,
    )

    return {
        "success": True,
        "engine": "edgartools",
        "ticker": clean_ticker,
        "cik": str(company.cik).zfill(10),
        "companyName": getattr(company, "name", None) or clean_ticker,
        "latestFiling": latest_filing,
        "metrics": {
            "operatingCashflow": ocf,
            "capitalExpenditures": capex,
            "freeCashflow": fcf_data,
            "stockBasedCompensation": sbc,
            "shareDilutionYoY": dilution,
            "debt": debt,
            "interestExpense": interest_exp,
            "operatingIncome": op_income,
            "revenueTTM": revenue_ttm,
            "grossProfit": gross_profit,
            "netIncome": net_income,
            "quarterlyRevenue": quarterly_rev,
            "cashAndEquivalents": {
                "value": cash_latest["val"],
                "unit": cash_unit,
                "periodEnd": cash_latest["end_str"],
            } if cash_latest else None,
            "stockholdersEquity": {
                "value": eq_latest["val"],
                "unit": eq_unit,
                "periodEnd": eq_latest["end_str"],
            } if eq_latest else None,
            "returnOnInvestedCapital": roic_val,
            "roicComponents": roic_components,
        },
    }


def main():
    parser = argparse.ArgumentParser(description="Extract GAAP/IFRS SEC XBRL metrics via edgartools")
    parser.add_argument("--ticker", required=True, help="US equity or SEC ADR ticker")
    parser.add_argument(
        "--identity",
        default=os.environ.get("EDGAR_IDENTITY", "FolioTrackNG admin@foliotrack.local"),
        help="SEC EDGAR User-Agent identity (e.g. 'Name email@domain.com')",
    )
    args = parser.parse_args()
    try:
        payload = extract_with_edgartools(args.ticker, args.identity)
        sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    except Exception as exc:
        sys.stdout.write(json.dumps({
            "success": False,
            "engine": "edgartools",
            "ticker": str(args.ticker).strip().upper(),
            "error": str(exc),
        }, ensure_ascii=False))
        sys.exit(1)


if __name__ == "__main__":
    main()
