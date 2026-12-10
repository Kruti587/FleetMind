"""FleetMind server. Run: python app.py   Production: gunicorn -w 1 --threads 8 'app:create_app()'"""
import csv, hmac, io, os, secrets, time, datetime as dt
from collections import Counter, defaultdict, deque
from functools import wraps
from flask import Flask, request, jsonify, send_from_directory, g
from fleet.engine import Engine
from fleet import nlp, qa, analytics as an
from fleet.ontology import FAULTS, CITIES

def load_keys(path=None):
    path = path or os.environ.get("FLEET_KEYS_FILE", ".keys")
    keys = {r: os.environ.get(f"FLEET_{r.upper()}_KEY", "") for r in ("admin", "viewer")}
    if not all(keys.values()):
        saved = {}
        if os.path.exists(path): saved = dict(l.strip().split("=", 1) for l in open(path) if "=" in l)
        for r in keys: keys[r] = keys[r] or saved.get(r) or f"fm_{r}_{secrets.token_urlsafe(18)}"
        with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
            f.write("".join(f"{r}={k}\n" for r, k in keys.items()))
    if any(len(k) < 16 for k in keys.values()) or keys["admin"] == keys["viewer"]:
        raise SystemExit("API keys must be different and at least 16 characters long")
    return keys

class Bad(Exception): pass

def create_app(engine=None, keys=None, rate=240):
    app = Flask(__name__, static_folder=None)
    app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024
    keys = keys or load_keys()
    engine = engine or Engine(os.environ.get("FLEET_DB", "fleet.db"), os.environ.get("FLEET_DEMO", "1") == "1")
    hits = defaultdict(deque)

    def auth(admin=False):
        def wrap(fn):
            @wraps(fn)
            def inner(*a, **k):
                given = request.headers.get("X-API-Key", "").encode()
                role = next((r for r, key in keys.items() if hmac.compare_digest(given, key.encode())), None)
                bucket = role or "anon:" + (request.remote_addr or "?")
                q = hits[bucket]; t = time.time()
                while q and t - q[0] > 60: q.popleft()
                if len(q) >= (rate if role else 30): return jsonify(error="Too many requests. Wait a minute."), 429
                q.append(t)
                if not role: return jsonify(error="Missing or invalid API key"), 401
                g.role = role
                if admin and role != "admin": return jsonify(error="This action needs the admin key"), 403
                return fn(*a, **k)
            return inner
        return wrap

    def body(field, limit=2000):
        j = request.get_json(silent=True)
        v = j.get(field) if isinstance(j, dict) else None
        if not isinstance(v, str) or not v.strip(): raise Bad(f"'{field}' must be non-empty text")
        if len(v) > limit: raise Bad(f"'{field}' is longer than {limit} characters")
        return v.strip()

    @app.errorhandler(Bad)
    def bad(e): return jsonify(error=str(e)), 400
    @app.errorhandler(404)
    def nf(e): return jsonify(error="Not found"), 404
    @app.errorhandler(413)
    def big(e): return jsonify(error="File is larger than 2 MB"), 413

    @app.after_request
    def secure(r):
        r.headers.update({"X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
                          "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'"})
        return r

    @app.get("/")
    def home(): return send_from_directory("static", "index.html")
    @app.get("/static/<path:p>")
    def static_files(p): return send_from_directory("static", p)
    @app.get("/health")
    def health(): return jsonify(ok=True)

    @app.get("/api/meta")
    @auth()
    def meta(): return jsonify(role=g.role, faults={k: v[0] for k, v in FAULTS.items()}, cities=CITIES)

    @app.get("/api/overview")
    @auth()
    def overview():
        recs, now = list(engine.records), engine.now()
        week = [r for r in recs if now - r["ts"] <= 7 * 86400]
        inc = an.incidents(recs)
        reports = sum(len(g["ids"]) for g in inc)
        daily = Counter(int((now - r["ts"]) // 86400) for r in recs if an.live(r))
        return jsonify(total=len(recs), week=len(week), p1=sum(r["priority"] == "P1" for r in week), review=sum(r["needs_review"] for r in recs),
            incidents=len(inc), duplicates=reports - len(inc), synthetic=sum(r["synthetic"] for r in recs),
            cities={c: sum(r["city"] == c and bool(an.live(r)) for r in week) for c in CITIES},
            faults=Counter(FAULTS[c][0] for r in week for c in an.live(r)).most_common(8),
            trend=[daily.get(d, 0) for d in range(29, -1, -1)], outbreaks=an.outbreaks(recs, now), risk=an.vehicle_risk(recs, now))

    @app.post("/api/analyse")
    @auth()
    def analyse():
        text = body("text")
        a = nlp.analyse(text, engine.model)
        codes = [f["code"] for f in a["faults"] if f["status"] in ("active", "suspected")]
        a["similar"] = engine.index.search(a["normalised"], codes, 5)
        a["advice"] = {c: an.repair_advice(engine.records, c, engine.now()) for c in codes}
        a["position"] = engine.index.position(a["normalised"])
        return jsonify(a)

    @app.post("/api/records")
    @auth(admin=True)
    def add():
        text = body("text"); engine.add_many([{"text": text, "source": "manual"}])
        return jsonify(saved=engine.records[-1]), 201

    @app.post("/api/upload")
    @auth(admin=True)
    def upload():
        f = request.files.get("file")
        if not f: raise Bad("Attach a CSV file in the 'file' field")
        try: rd = csv.DictReader(io.StringIO(f.read().decode("utf-8-sig"))); rows = list(rd)
        except (UnicodeDecodeError, csv.Error): raise Bad("The file must be a valid UTF-8 CSV")
        if "text" not in (rd.fieldnames or []): raise Bad("CSV needs a 'text' column (optional: date, source, city)")
        if len(rows) > 5000: raise Bad("Upload at most 5000 rows at a time")
        good, skipped = [], 0
        for r in rows:
            t = (r.get("text") or "").strip()
            try: ts = dt.datetime.fromisoformat(r["date"].strip()).timestamp() if (r.get("date") or "").strip() else None
            except ValueError: skipped += 1; continue
            if not t or len(t) > 2000 or (ts and ts > engine.now() + 86400): skipped += 1; continue
            good.append({"text": t, "ts": ts, "source": r.get("source"), "city": r.get("city") if r.get("city") in CITIES else None})
        if good: engine.add_many(good)
        return jsonify(added=len(good), skipped=skipped)

    @app.post("/api/search")
    @auth()
    def search():
        q = body("query", 500); a = nlp.analyse(q)
        city = (a["entities"].get("city") or [None])[0]
        codes = [f["code"] for f in a["faults"] if f["status"] != "negated"]
        return jsonify(results=engine.index.search(a["normalised"], codes, 15, lambda d: not city or d["city"] == city), codes=codes, city=city)

    @app.post("/api/ask")
    @auth()
    def ask(): return jsonify(qa.answer(body("question", 500), engine))

    @app.get("/api/galaxy")
    @auth()
    def galaxy():
        ix = engine.index; step = max(len(ix.docs) // 900, 1)
        return jsonify(points=[{"x": float(ix.xy[i, 0] / ix.scale), "y": float(ix.xy[i, 1] / ix.scale), "code": (d["codes"] or ["NONE"])[0], "text": d["text"]}
                               for i, d in list(enumerate(ix.docs))[::step]])

    @app.get("/api/review")
    @auth()
    def review():
        q = [r for r in engine.records if r["needs_review"] and not r["synthetic"]] or [r for r in engine.records if r["needs_review"]]
        return jsonify(items=sorted(q, key=lambda r: -r["ts"])[:20])

    @app.post("/api/review/<int:rid>")
    @auth(admin=True)
    def label(rid):
        code = body("label", 40)
        if code != "NONE" and code not in FAULTS: raise Bad("Unknown fault label")
        if not engine.label(rid, code): return jsonify(error="Record not found"), 404
        return jsonify(ok=True)

    return app

if __name__ == "__main__":
    keys = load_keys()
    print("\nAPI keys (also saved in .keys):\n  admin : %s\n  viewer: %s\n" % (keys["admin"], keys["viewer"]))
    create_app(keys=keys).run(host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 8000)), threaded=True)
