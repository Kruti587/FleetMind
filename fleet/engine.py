import json, sqlite3, threading, time
from . import nlp, ml, data
from .ontology import FAULTS

class Engine:
    def __init__(self, path=":memory:", demo=True, clock=time.time):
        self.clock = clock; self.lock = threading.RLock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.executescript("""CREATE TABLE IF NOT EXISTS records(id INTEGER PRIMARY KEY, ts REAL, source TEXT, body TEXT);
          CREATE TABLE IF NOT EXISTS labels(id INTEGER PRIMARY KEY, text TEXT, label TEXT);""")
        self.train()
        self.records = [dict(json.loads(b), id=i, ts=t, source=s) for i, t, s, b in self.db.execute("SELECT * FROM records")]
        if demo and not self.records: self.add_many(data.make(self.now()), synthetic=True)
        else: self.reindex()

    def now(self): return self.clock()

    def train(self):
        X, y = data.training()
        for t, l in self.db.execute("SELECT text,label FROM labels"): X += [t] * 3; y += [l] * 3
        self.model = ml.Classifier(X, y)

    def process(self, row, synthetic=False):
        a = nlp.analyse(row["text"], None if synthetic else self.model)
        e = a["entities"]
        return {"text": a["text"], "normalised": a["normalised"], "faults": a["faults"], "severity": a["severity"], "priority": a["priority"],
                "needs_review": a["needs_review"], "vehicle": (e.get("vehicle_id") or e.get("registration") or [""])[0],
                "city": (e.get("city") or [row.get("city") or "Unknown"])[0], "synthetic": synthetic,
                "codes": [f["code"] for f in a["faults"] if f["status"] != "negated"]}, a

    def add_many(self, rows, synthetic=False):
        with self.lock:
            for row in rows:
                body, _ = self.process(row, synthetic)
                ts = float(row.get("ts") or self.now()); src = str(row.get("source") or "driver")[:30]
                cur = self.db.execute("INSERT INTO records(ts,source,body) VALUES(?,?,?)", (ts, src, json.dumps(body)))
                self.records.append(dict(body, id=cur.lastrowid, ts=ts, source=src))
            self.db.commit(); self.reindex()
        return len(rows)

    def reindex(self):
        with self.lock: self.index = ml.Index(list(self.records))

    def label(self, rid, code):
        with self.lock:
            r = next((r for r in self.records if r["id"] == rid), None)
            if not r: return False
            self.db.execute("INSERT INTO labels(text,label) VALUES(?,?)", (r["normalised"], code))
            r["faults"] = [] if code == "NONE" else [{"code": code, "label": FAULTS[code][0], "status": "active", "evidence": "supervisor", "source": "human", "confidence": 1.0}]
            r["codes"] = [] if code == "NONE" else [code]; r["needs_review"] = False
            r["severity"], r["priority"], _ = nlp.severity(r["normalised"], r["faults"])
            body = {k: v for k, v in r.items() if k not in ("id", "ts", "source")}
            self.db.execute("UPDATE records SET body=? WHERE id=?", (json.dumps(body), rid)); self.db.commit()
            self.train(); self.reindex()
        return True
