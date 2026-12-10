"""Text understanding: normalise -> split clauses -> detect faults and their status -> extract -> score."""
import re, difflib
from .ontology import *

VOCAB = ["engine","motor","vehicle","temperature","overheating","overheat","coolant","radiator","battery","voltage","brake",
 "leakage","leaking","puncture","clutch","transmission","steering","suspension","accident","delivery","delayed","starting",
 "alternator","refrigeration","container","replaced","repaired","indicator","suddenly","breakdown"]
SAFE_WORDS = {"break","breaks","broke","braked","starts","started","delay","leaked","motors","water","hearing","eating"}
NEG_BEFORE = re.compile(r"\b(no|not any|without|never|denies|ruled out|no sign of|no evidence of)\b(?:\s+\w+){0,3}\s*$")
NEG_AFTER = re.compile(r"^\W*(?:\w+\W+){0,3}?(not (found|observed|detected|present)|is normal|are normal|absent|nahi hai)\b")
HEDGE = re.compile(r"\b(may|might|maybe|possibly|suspect\w*|check if|whether|seems|not sure|doubt)\b|\?")
MANUAL_CUE = re.compile(r"^\s*(procedure|steps|how to|guideline|instruction|manual)\b")

def redact(t):
    """Mask phone numbers and e-mail addresses before storage."""
    t = re.sub(r"[\w.+-]+@[\w-]+\.\w+", "[email]", t)
    return re.sub(r"(?<![\w-])(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?![\w-])", "[phone]", t)

ROUTINE = re.compile(r"\b(completed successfully|arrived on time|all checks normal|reported for duty|washed and parked|fuel filled|documents submitted|invoice copy|route changed)\b")

def normalise(text):
    t = text.lower().replace("’", "'")
    changes = []
    t = re.sub(r"(.)\1{3,}", r"\1\1", t)                       # sooooo -> soo
    for k, v in SLANG.items():
        t, n = re.subn(rf"\b{k}\b", v, t)
        if n: changes.append(f"{k} → {v}")
    def fix(m):
        w = m.group(0)
        if len(w) < 5 or w in VOCAB or w in SAFE_WORDS: return w
        hit = difflib.get_close_matches(w, VOCAB, 1, .82)
        if hit and not w.startswith(hit[0]) and hit[0][0] == w[0]:
            changes.append(f"{w} → {hit[0]}"); return hit[0]
        return w
    return re.sub(r"[a-z]+", fix, t), changes

def clauses(t):
    return [c.strip() for c in re.split(r"(?<!\d)[.](?!\d)|[;!\n]|\bbut\b|\bhowever\b|\balthough\b|,\s*(?=(?:no|not)\b)|(?<=\?)", t) if c and c.strip()]

def detect(norm):
    found = {}
    rank = {"active": 4, "suspected": 3, "resolved": 2, "reference": 1, "negated": 0}
    for c in clauses(norm):
        cargo = any(re.search(p, c) for p in FAULTS["COLD_CHAIN"][2])
        for code, (_, _, rules) in FAULTS.items():
            if code == "ENGINE_OVERHEAT" and cargo and not re.search(r"\b(engine|motor|coolant|radiator)\b", c):
                continue                                        # ambiguity: 'temperature' refers to cargo
            for p in rules:
                m = re.search(p, c)
                if not m: continue
                if NEG_BEFORE.search(c[:m.start()]) or NEG_AFTER.search(c[m.end():]) or re.search(r"\bnot (over)?heat", m.group(0)):
                    st = "negated"
                elif MANUAL_CUE.search(c): st = "reference"
                elif re.search(ACTIONS, c) and not re.search(r"\b(not|still|again)\b", c): st = "resolved"
                elif HEDGE.search(c): st = "suspected"
                else: st = "active"
                old = found.get(code)
                if not old or rank[st] > rank[old["status"]]:
                    found[code] = {"code": code, "label": FAULTS[code][0], "status": st, "evidence": m.group(0), "source": "rule", "confidence": .95 if st != "suspected" else .6}
                break
        # maintenance actions that name a part imply the fault was handled
        if re.search(ACTIONS, c):
            for part, code in (("radiator","COOLANT_LEAK"),("battery","BATTERY_ELECTRICAL"),("brake","BRAKE_FAULT"),("tyre","TYRE_DAMAGE"),("clutch","TRANSMISSION")):
                if part in c and code not in found:
                    found[code] = {"code": code, "label": FAULTS[code][0], "status": "resolved", "evidence": c[:60], "source": "action", "confidence": .8}
    return list(found.values())

def extract(raw):
    out = {}
    def grab(k, p, f=lambda m: m.group(0), flags=re.I):
        v = [f(m) for m in re.finditer(p, raw, flags)]
        if v: out[k] = list(dict.fromkeys(v))
    grab("vehicle_id", r"\bTLX[- ]?(\d{4,5})\b", lambda m: f"TLX-{int(m.group(1)):05d}")
    grab("registration", r"\b(KA|TN|TS|MH|DL|AP)[- ]?(\d{1,2})[- ]?([A-Z]{1,3})[- ]?(\d{4})\b", lambda m: "-".join(m.groups()).upper())
    grab("city", r"\b(" + "|".join(sorted(CITY_ALIASES, key=len, reverse=True)) + r")\b", lambda m: CITY_ALIASES[m.group(1).lower()])
    grab("distance_km", r"(\d+(?:\.\d+)?)\s?(?:km|kms|kilomet\w+)\b", lambda m: float(m.group(1)))
    grab("temperature_c", r"(-?\d+(?:\.\d+)?)\s?(?:°\s?c|deg(?:rees)?(?:\s?c)?)\b", lambda m: float(m.group(1)))
    grab("voltage_v", r"(\d+(?:\.\d+)?)\s?(?:v|volts?)\b", lambda m: float(m.group(1)))
    grab("dtc_code", r"\b[PBCU][0-3][0-9A-F]{3}\b", lambda m: m.group(0).upper())
    return out

def severity(norm, faults):
    """Noisy-OR: S = 1 - Π(1 - s_i). Every independent risk factor raises S but never past 1."""
    live = [f for f in faults if f["status"] in ("active", "suspected")]
    if not live: return 0.0, "P4", []
    terms = [(f["label"], FAULTS[f["code"]][1] * (1 if f["status"] == "active" else .5)) for f in live]
    for p, w in ESCALATORS.items():
        m = re.search(rf"\b({p})\b", norm)
        if m and not NEG_BEFORE.search(norm[:m.start()]): terms.append((m.group(0), w))
    q = 1.0
    for _, w in terms: q *= (1 - min(w, .99))
    s = 1 - q
    critical = any(f["code"] in ("BRAKE_FAULT","FIRE_SMOKE","ACCIDENT","COLD_CHAIN") and f["status"] == "active" for f in live)
    pr = "P1" if critical or s >= .9 else "P2" if s >= .7 else "P3" if s >= .4 else "P4"
    return round(s, 3), pr, [{"factor": a, "weight": round(b, 2)} for a, b in terms]

def analyse(text, model=None):
    text = redact(text.strip())
    norm, changes = normalise(text)
    faults = detect(norm)
    ml = model.predict(norm) if model else []
    if not faults and ml and ml[0][1] >= .55 and ml[0][0] != "NONE" and not re.search(r"\b(no|not|without|normal|fine|ok|okay)\b", norm):
        faults = [{"code": ml[0][0], "label": FAULTS[ml[0][0]][0], "status": "suspected", "evidence": "statistical model", "source": "model", "confidence": round(ml[0][1], 2)}]
    impacts = [k for k, p in IMPACT.items() if re.search(p, norm)]
    s, pr, why = severity(norm, faults)
    live = any(f["status"] in ("active","suspected") for f in faults)
    if "BREAKDOWN" in impacts and not live: pr, s = "P2", max(s, .7)
    review = (not faults and not (ROUTINE.search(norm) and not impacts)) or any(f["source"] == "model" or f["status"] == "suspected" for f in faults)
    return {"text": text, "normalised": norm, "corrections": changes, "clauses": clauses(norm), "faults": faults,
            "impacts": impacts, "entities": extract(text), "severity": s, "priority": pr, "severity_terms": why,
            "model_probabilities": [{"code": c, "p": round(p, 3)} for c, p in ml[:4]], "needs_review": review,
            "manual": {f["code"]: MANUAL[f["code"]] for f in faults if f["status"] in ("active","suspected")}}
