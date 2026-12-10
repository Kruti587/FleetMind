"""Grounded question answering: every number comes from stored records, and it says when it cannot answer."""
import re
from collections import Counter
from . import nlp, analytics as an
from .ontology import FAULTS, MANUAL

TOPIC = {"ENGINE_OVERHEAT": r"overheat|engine heat|heating", "COOLANT_LEAK": r"coolant|radiator", "BATTERY_ELECTRICAL": r"batter|electric|voltage",
 "BRAKE_FAULT": r"brake", "TYRE_DAMAGE": r"tyre|tire|punctur", "TRANSMISSION": r"clutch|gear|transmission", "STARTING_FAILURE": r"start",
 "OIL_LEAK": r"\boil\b", "STEERING_SUSPENSION": r"steering|suspension", "COLD_CHAIN": r"cold|reefer|pharma|cargo temp",
 "ACCIDENT": r"accident|collision|crash", "FIRE_SMOKE": r"fire|smoke"}

def answer(q, engine):
    n, _ = nlp.normalise(q)
    ent = nlp.extract(q); city = ent.get("city", [None])[0]; veh = ent.get("vehicle_id", [None])[0]
    codes = [c for c, p in TOPIC.items() if re.search(p, n)]
    if "overheat" in n: codes = [c for c in codes if c != "STARTING_FAILURE"]
    m = re.search(r"(?:last|past)\s+(\d+)\s*(day|week|month)", n)
    days = int(m[1]) * {"day": 1, "week": 7, "month": 30}[m[2]] if m else 7 if re.search(r"this week|last week", n) else 1 if "today" in n else 30 if "month" in n else None
    recs, now = engine.records, engine.now()
    sel = [r for r in recs if (not city or r["city"] == city) and (not veh or r["vehicle"] == veh)
           and (days is None or now - r["ts"] <= days * 86400) and (not codes or set(codes) & set(an.live(r)))]
    scope = ", ".join(filter(None, [" / ".join(FAULTS[c][0] for c in codes), city, veh, f"last {days} days" if days else "all time"]))
    def out(text, cite=(), kind="answer"): return {"answer": text, "scope": scope, "kind": kind, "citations": list(cite)[:6]}
    newest = lambda rs: sorted(rs, key=lambda r: -r["ts"])
    if re.search(r"how (to|do|should)|procedure|steps|fix|inspect", n) and codes:
        c = codes[0]; adv = an.repair_advice(recs, c, now)
        t = f"Sample procedure for {FAULTS[c][0]}:\n" + "\n".join(f"{i+1}. {s}" for i, s in enumerate(MANUAL[c]))
        if adv: t += f"\n\nBest past repair: {adv[0]['action']} ({adv[0]['success']}/{adv[0]['total']} had no repeat in 14 days)."
        return out(t)
    if re.search(r"outbreak|spike|unusual|anomal|surge", n):
        o = [x for x in an.outbreaks(recs, now) if (not city or x["city"] == city)]
        return out("\n".join(f"{x['city']}: {x['label']} — {x['observed']} reports against {x['expected']} expected ({x['ratio']}×)." for x in o) or "No statistically unusual spike in the last 7 days.")
    if re.search(r"which (city|cities)|top city|most .*city|city .*most", n):
        c = Counter(r["city"] for r in sel if an.live(r))
        return out("\n".join(f"{k}: {v} reports" for k, v in c.most_common()) or "No matching fault reports.", newest(sel))
    if re.search(r"(most|top|common).*(fault|problem|issue)|(fault|problem|issue).*(most|common)", n):
        c = Counter(x for r in sel for x in an.live(r))
        return out("\n".join(f"{FAULTS[k][0]}: {v}" for k, v in c.most_common(5)) or "No matching fault reports.", newest(sel))
    if re.search(r"risk|attention|priority|urgent|worst", n):
        v = [x for x in an.vehicle_risk(recs, now, top=500) if not city or x["city"] == city][:5]
        return out("\n".join(f"{x['vehicle']} ({x['city']}): risk {x['risk']:.0%} — {', '.join(x['open'])}" for x in v) or "No open risks found.")
    if veh:
        if not sel: return out(f"No records found for {veh} in this scope.", kind="empty")
        return out(f"{veh} has {len(sel)} record(s) in this scope. Latest: “{newest(sel)[0]['text']}”", newest(sel))
    if re.search(r"how many|count|number of", n) and (codes or city or re.search(r"report|record|complaint|fault", n)):
        s = sel if codes else [r for r in sel if an.live(r)]
        return out(f"{len(s)} fault report(s), covering {len({r['vehicle'] for r in s if r['vehicle']})} vehicle(s).", newest(s))
    if codes or re.search(r"similar|show|find|list", n):
        hits = engine.index.search(n, codes, 6, lambda d: not city or d["city"] == city)
        if hits: return out(f"Closest {len(hits)} historical records are listed below.", hits)
    return out("I can't answer that from the fleet records. Try: “How many brake faults in Pune in the last 30 days?”, “Any outbreaks?”, "
               "“Which vehicles need attention in Chennai?” or “How to fix coolant leak?”", kind="refused")
