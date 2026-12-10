"""Fleet epidemiology: treat faults like disease outbreaks."""
import math
from collections import Counter, defaultdict
from .ontology import FAULTS, CITIES, MANUAL

DAY = 86400

def live(r): return [f["code"] for f in r["faults"] if f["status"] in ("active", "suspected")]

def poisson_sf(k, lam):
    """P(X >= k) for X ~ Poisson(lam)."""
    if k <= 0: return 1.0
    term = math.exp(-lam); cdf = term
    for i in range(1, k): term *= lam / i; cdf += term
    if cdf < .999999: return max(1 - cdf, 0.0)
    term *= lam / k; tail = 0.0; i = k
    while term > tail * 1e-15 and i < k + 200: tail += term; i += 1; term *= lam / i
    return tail

def outbreaks(recs, now, window=7, history=56):
    cur, past = Counter(), Counter()
    first = min((r["ts"] for r in recs), default=now)
    span = max(min(history, (now - first) / DAY - window), 0)
    if span < 14: return []                                    # not enough history to define 'normal'
    for r in recs:
        age = (now - r["ts"]) / DAY
        for c in set(live(r)):
            if 0 <= age < window: cur[(r["city"], c)] += 1
            elif window <= age < window + span: past[(r["city"], c)] += 1
    tests = len(CITIES) * len(FAULTS); out = []
    for key, k in cur.items():
        lam = (past[key] + .5) * window / span                 # +0.5 smoothing
        p = poisson_sf(k, lam)
        if k >= 5 and p < .01 / tests:                         # Bonferroni correction
            out.append({"city": key[0], "code": key[1], "label": FAULTS[key[1]][0], "observed": k, "expected": round(lam, 1),
                        "ratio": round(k / lam, 1), "p_value": p, "surprise": round(-math.log10(max(p, 1e-300)), 1)})
    return sorted(out, key=lambda x: x["p_value"])

def incidents(recs, gap=2 * DAY):
    """Collapse repeat reports of the same vehicle + fault within `gap` into one incident."""
    last, groups = {}, []
    for r in sorted(recs, key=lambda r: r["ts"]):
        if not r["vehicle"]: continue
        for c in live(r):
            k = (r["vehicle"], c); g = last.get(k)
            if g and r["ts"] - g["end"] <= gap: g["end"] = r["ts"]; g["ids"].append(r["id"])
            else:
                g = {"vehicle": r["vehicle"], "code": c, "start": r["ts"], "end": r["ts"], "ids": [r["id"]]}
                last[k] = g; groups.append(g)
    return groups

def vehicle_risk(recs, now, tau=14.0, top=15):
    """R = 1 - Π(1 - 0.6·s_i·e^(-age_i/τ)) over incidents not followed by a repair."""
    repaired = {}
    for r in recs:
        for f in r["faults"]:
            if f["status"] == "resolved" and r["vehicle"]:
                k = (r["vehicle"], f["code"]); repaired[k] = max(repaired.get(k, 0), r["ts"])
    byid = {r["id"]: r for r in recs}; acc = defaultdict(lambda: [1.0, [], ""])
    for g in incidents(recs):
        if repaired.get((g["vehicle"], g["code"]), -1) >= g["end"]: continue
        sev = max(byid[i]["severity"] for i in g["ids"]); age = max(now - g["end"], 0) / DAY
        a = acc[g["vehicle"]]; a[0] *= 1 - .6 * sev * math.exp(-age / tau)
        a[1].append(FAULTS[g["code"]][0]); a[2] = byid[g["ids"][-1]]["city"]
    rows = [{"vehicle": v, "risk": round(1 - q, 3), "open": sorted(set(f)), "incidents": len(f), "city": c} for v, (q, f, c) in acc.items()]
    return sorted(rows, key=lambda x: -x["risk"])[:top]

def wilson(s, n, z=1.96):
    if n == 0: return 0.0
    p = s / n
    return (p + z*z/(2*n) - z * math.sqrt(p*(1-p)/n + z*z/(4*n*n))) / (1 + z*z/n)

def repair_advice(recs, code, now, follow=14 * DAY):
    """Rank past repair actions by the Wilson lower bound of 'no repeat within 14 days'."""
    faults_by = defaultdict(list)
    for r in recs:
        if code in live(r) and r["vehicle"]: faults_by[r["vehicle"]].append(r["ts"])
    stat = defaultdict(lambda: [0, 0])
    for r in recs:
        if r["vehicle"] and r["ts"] <= now - follow and any(f["code"] == code and f["status"] == "resolved" for f in r["faults"]):
            a = r["text"].split(".")[0].split(" on TLX")[0].strip()
            stat[a][1] += 1
            stat[a][0] += not any(r["ts"] < t <= r["ts"] + follow for t in faults_by[r["vehicle"]])
    rows = [{"action": a, "success": s, "total": n, "confidence": round(wilson(s, n), 3)} for a, (s, n) in stat.items() if n >= 3]
    return sorted(rows, key=lambda x: -x["confidence"])[:4]
