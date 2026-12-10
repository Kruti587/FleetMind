from fleet.engine import Engine
from fleet import nlp
import sys, importlib
CASES = importlib.import_module("tests." + (sys.argv[1] if len(sys.argv) > 1 else "heldout")).CASES
e = Engine(demo=False); tp = fp = fn = exact = 0
for text, gold in CASES:
    a = nlp.analyse(text, e.model); pred = {f["code"] for f in a["faults"] if f["status"] in ("active", "suspected")}
    tp += len(pred & gold); fp += len(pred - gold); fn += len(gold - pred); exact += pred == gold
    if pred != gold: print("MISS:", text, "| expected", gold or "-", "| got", pred or "-")
p, r = tp / max(tp + fp, 1), tp / max(tp + fn, 1)
print(f"exact {exact}/{len(CASES)}  precision {p:.2f}  recall {r:.2f}  F1 {2*p*r/max(p+r,1e-9):.2f}")
