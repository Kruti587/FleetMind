# FleetMind: Fleet Intelligence System for TransLogix

## Run locally (Python 3.10+)
    pip install -r requirements.txt
    python app.py                      # open http://127.0.0.1:8000
API keys are printed on first start and saved in `.keys`. The **admin** key can add, upload and label; the **viewer** key can only read and analyse. No third-party API key is needed.

## Deploy
    docker build -t fleetmind .
    docker run -p 8000:8000 -v fleetdata:/data -e FLEET_DEMO=1 fleetmind
Set `FLEET_ADMIN_KEY` and `FLEET_VIEWER_KEY` (16+ characters, different) as secrets on your host. Without them, read the generated keys with `docker exec <container> cat /data/.keys`.
Serve over HTTPS, mount `/data` on persistent disk, and set `FLEET_DEMO=0` (with a new database) for real data.

## Test
    python -m pytest -q
    python evaluate.py          # first unseen set (rules were later fixed against it)
    python evaluate.py fresh    # second unseen set, never tuned on

## Our ideas
1. **Fault epidemiology:** a Poisson outbreak test per city and fault, Bonferroni corrected.
2. **NLP X-ray:** every decision shown step by step with its maths.
3. **Abstain, then learn:** unrecognised text goes to a supervisor; the label retrains the model.
4. **Repairs ranked by evidence:** Wilson lower bound of "no repeat in 14 days".
5. **Duplicate collapse, vehicle risk score, Hinglish input, meaning galaxy, voice input.**

## Pipeline
redact PII -> normalise slang and typos -> split clauses -> rules + logistic regression -> negation / resolved / suspected status ->
entity extraction -> noisy-OR severity -> BM25 + latent-semantic + concept search (rank fusion) -> analytics and grounded Q&A.

## Edge cases handled
Negation, repaired faults, "may be" statements, Hinglish ("brake nahi lag raha" is a fault), cargo vs engine temperature, lunch "break" vs brake,
multiple faults, typos, empty/oversized/non-text input, script injection, bad CSV, bad dates, future dates, missing or wrong keys, rate limits, empty database.

## Measured accuracy (small hand-written sets)
| Set | Precision | Recall | F1 |
|---|---|---|---|
| First unseen set, first run | 1.00 | 0.75 | 0.86 |
| Same set after fixes | 1.00 | 1.00 | 1.00 |
| Second unseen set | 1.00 | 0.33 | 0.50 |

Quote **F1 0.50** for new wording. It rarely raised a false alarm on these sets but misses unfamiliar phrasing.

## Honest limitations
- Demo records are **synthetic**; the Chennai outbreak is planted. TransLogix data is not public.
- Real public data: `python import_nhtsa.py ford transit 2020`, then upload the CSV. This importer has not been run against the live service. It is US data, so cities show as Unknown.
- "Every edge case" cannot be guaranteed. Hindi in Devanagari is not understood.
- Manual procedures are samples, not OEM instructions.
- One process with SQLite. The search index rebuilds after each write; for sustained high volume move to PostgreSQL, a vector index and a job queue.
- Docker and gunicorn have not been run in the build environment.

## 3-minute demo
1. Command: radar flags Chennai. 2. X-ray: click the Hinglish example. 3. Galaxy: type "motor is getting heated", press Enter.
4. Ask: "How to fix coolant leak?" then "Who won the cricket match?" (it refuses). 5. Review: label a record.

## Likely judge questions
- **Why not only an LLM?** Cost, privacy, offline use and traceable decisions.
- **Why rules and ML together?** Rules are precise and explainable; the model suggests and a human confirms.
- **How do different sentences match?** They map to one fault concept, and search also compares latent meaning.
- **Next step?** Label real records, then fine-tune a transformer and compare on the same unseen set.
