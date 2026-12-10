import io, pytest
from app import create_app
from fleet.engine import Engine
from fleet import nlp, analytics as an

KEYS = {"admin": "a" * 24, "viewer": "v" * 24}
@pytest.fixture(scope="module")
def client(): return create_app(Engine(demo=True), KEYS, rate=10000).test_client()
A, V = {"X-API-Key": KEYS["admin"]}, {"X-API-Key": KEYS["viewer"]}
def live(t): return {f["code"] for f in nlp.analyse(t)["faults"] if f["status"] in ("active", "suspected")}

@pytest.mark.parametrize("t", ["Engine temperature is very high.", "Motor is getting heated.", "Vehicle is overheating.",
    "Temperature indicator has crossed the red mark.", "Coolant is boiling.", "Engine becomes hot after travelling 50 km."])
def test_brief_examples(t): assert "ENGINE_OVERHEAT" in live(t)
def test_negation(): assert live("No overheating observed. Coolant leakage found") == {"COOLANT_LEAK"}
def test_hinglish_negation_is_a_fault(): assert "BRAKE_FAULT" in live("brake nahi lag raha")
def test_resolved(): assert live("Radiator replaced") == set()
def test_ambiguity(): assert live("Reefer temperature is high") == {"COLD_CHAIN"}; assert live("Driver took a lunch break") == set()
def test_extract_and_redact():
    a = nlp.analyse("TLX-1620 KA01AB1234 in bangalore hot engine after 50 km call 9876543210")
    assert a["entities"]["vehicle_id"] == ["TLX-01620"] and a["entities"]["city"] == ["Bengaluru"] and "9876543210" not in a["text"]
def test_brake_is_p1(): assert nlp.analyse("brake failure")["priority"] == "P1"
def test_poisson(): assert an.poisson_sf(0, 3) == 1 and abs(an.poisson_sf(1, 1) - .63212) < 1e-4 and 0 < an.poisson_sf(40, 2) < 1e-30
def test_auth(client):
    assert client.get("/api/overview").status_code == 401
    assert client.get("/api/overview", headers={"X-API-Key": "é"}).status_code == 401
    assert client.post("/api/records", json={"text": "x"}, headers=V).status_code == 403
def test_planted_outbreak(client):
    o = client.get("/api/overview", headers=V).get_json()["outbreaks"]
    assert any(x["city"] == "Chennai" and x["code"] == "COOLANT_LEAK" for x in o)
@pytest.mark.parametrize("payload", [{}, {"text": ""}, {"text": "  "}, {"text": 5}, {"text": "x" * 2001}, []])
def test_bad_input(client, payload): assert client.post("/api/analyse", json=payload, headers=V).status_code == 400
@pytest.mark.parametrize("t", ["!!!", "😀", "इंजन गरम", "<script>alert(1)</script>", "'; DROP TABLE records;--", "a" * 2000])
def test_weird_input(client, t): assert client.post("/api/analyse", json={"text": t}, headers=V).status_code == 200
@pytest.mark.parametrize("q", ["Any outbreaks?", "How many brake faults in Pune in the last 30 days?", "Which vehicles need attention in Chennai?",
    "How to fix coolant leak?", "Most common faults this week", "Which city has most tyre problems", "show TLX-01620", "similar engine heating"])
def test_questions(client, q): assert client.post("/api/ask", json={"question": q}, headers=V).get_json()["kind"] == "answer"
def test_refusal(client): assert client.post("/api/ask", json={"question": "Who won the cricket match?"}, headers=V).get_json()["kind"] == "refused"
def test_search_and_galaxy(client):
    assert client.post("/api/search", json={"query": "engine hot in Chennai"}, headers=V).get_json()["results"]
    assert client.get("/api/galaxy", headers=V).get_json()["points"]
def test_upload(client):
    def up(b): return client.post("/api/upload", data={"file": (io.BytesIO(b), "a.csv")}, headers=A)
    assert up(b"text,date\nbrake failed,2026-01-01\n,\nx,bad-date\n").get_json() == {"added": 1, "skipped": 2}
    assert up(b"foo\n1\n").status_code == 400 and up(b"\xff\xfe\x00").status_code == 400
def test_review_loop(client):
    client.post("/api/records", json={"text": "Something odd with the vehicle"}, headers=A)
    r = client.get("/api/review", headers=V).get_json()["items"][0]
    assert client.post(f"/api/review/{r['id']}", json={"label": "TRANSMISSION"}, headers=A).status_code == 200
    assert client.post("/api/review/999999", json={"label": "NONE"}, headers=A).status_code == 404
def test_empty_database():
    c = create_app(Engine(demo=False), KEYS).test_client()
    for u in ("overview", "galaxy", "review"): assert c.get("/api/" + u, headers=V).status_code == 200
    assert c.post("/api/analyse", json={"text": "engine hot"}, headers=V).status_code == 200
def test_rate_limit():
    c = create_app(Engine(demo=False), KEYS, rate=3).test_client()
    assert [c.get("/api/meta", headers=V).status_code for _ in range(4)][-1] == 429
