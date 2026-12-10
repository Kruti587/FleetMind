"""Download REAL public vehicle complaints from the US NHTSA API into a CSV you can upload.
Needs internet.  Usage: python import_nhtsa.py ford transit 2020"""
import csv, sys, datetime as dt, requests

def convert(results):
    rows = []
    for r in results:
        text = " ".join(str(r.get("summary") or "").split())[:2000]
        if not text: continue
        try: date = dt.datetime.strptime(r.get("dateComplaintFiled", ""), "%m/%d/%Y").date().isoformat()
        except ValueError: date = ""
        rows.append({"text": text, "date": date, "source": "nhtsa"})
    return rows

if __name__ == "__main__":
    if len(sys.argv) != 4: sys.exit(__doc__)
    r = requests.get("https://api.nhtsa.gov/complaints/complaintsByVehicle", params=dict(zip(("make", "model", "modelYear"), sys.argv[1:])), timeout=30)
    r.raise_for_status()
    rows = convert(r.json().get("results", []))
    with open("nhtsa_complaints.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, ["text", "date", "source"]); w.writeheader(); w.writerows(rows)
    print(f"Saved {len(rows)} complaints to nhtsa_complaints.csv")
