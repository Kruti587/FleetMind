"""SYNTHETIC demo data (TransLogix data is not public). Includes one planted outbreak so detection can be shown."""
import random
from .ontology import CITIES

PHRASES = {
 "ENGINE_OVERHEAT": ["Engine temperature is very high", "Motor is getting heated", "Vehicle is overheating", "Temperature indicator has crossed the red mark", "Coolant is boiling", "Engine becomes hot after travelling 50 km", "Engine temperature exceeds threshold", "gaadi bahut garam ho rahi hai"],
 "COOLANT_LEAK": ["Coolant leakage observed", "Radiator is leaking near the lower hose", "Coolant dripping under the vehicle", "Radiator coolant level is low"],
 "BATTERY_ELECTRICAL": ["Battery voltage is below normal", "Battery drains overnight", "Weak battery during morning shift", "Alternator warning lamp is on"],
 "BRAKE_FAULT": ["Brake pedal feels spongy", "Brakes are squealing loudly", "brake nahi lag raha", "Brake response is weak on slopes"],
 "TYRE_DAMAGE": ["Rear tyre punctured on highway", "Front tyre is worn badly", "Tyre pressure low warning", "Tyre burst near toll plaza"],
 "TRANSMISSION": ["Clutch is slipping under load", "Gear stuck in second", "Unable to change gear smoothly"],
 "STARTING_FAILURE": ["Vehicle not starting in the morning", "Engine does not start after halt", "gaadi chalu nahi, start problem"],
 "OIL_LEAK": ["Engine oil leakage found under sump", "Low oil pressure warning", "Oil dripping near filter"],
 "STEERING_SUSPENSION": ["Steering feels very heavy", "Suspension noise on rough road", "Vehicle pulls to the left"],
 "COLD_CHAIN": ["Reefer temperature rising with pharma load", "Refrigeration unit not cooling the vaccine cargo", "Container temperature excursion on pharma shipment"],
 "ACCIDENT": ["Minor collision at signal", "Vehicle rear-ended by a car"],
 "FIRE_SMOKE": ["Smoke coming from the bonnet", "Burning smell in cabin"],
}
REPAIRS = {"COOLANT_LEAK": [("Radiator hose replaced", .9), ("Coolant topped up", .4)], "ENGINE_OVERHEAT": [("Thermostat replaced", .85), ("Radiator fan repaired", .7)],
 "BATTERY_ELECTRICAL": [("Battery replaced", .92), ("Battery recharged", .45)], "BRAKE_FAULT": [("Brake pads replaced", .88), ("Brake fluid topped up", .5)],
 "TYRE_DAMAGE": [("Tyre replaced", .95), ("Tyre puncture repaired", .7)], "TRANSMISSION": [("Clutch plate replaced", .9)]}
NOISE = ["Driver reported for duty on time", "Vehicle washed and parked at depot", "Fuel filled at station", "Delivery completed successfully", "Documents submitted at office", "Customer asked for invoice copy", "Route changed due to rain", "All checks normal"]
PREFIX = ["", "", "", "Sir, ", "Driver says ", "Observed: ", "Since morning "]

def make(now, n=2400, seed=42):
    rng = random.Random(seed); rows = []
    reg = {"Bengaluru": "KA", "Chennai": "TN", "Hyderabad": "TS", "Mumbai": "MH", "Pune": "MH", "Delhi": "DL"}
    def add(city, text, age, source, vid):
        rows.append({"text": f"{text} on TLX-{vid:05d} in {city}.", "ts": now - age * 86400, "source": source})
    codes = list(PHRASES)
    weights = [10, 7, 9, 5, 10, 5, 6, 5, 4, 2, 2, 1]
    for _ in range(n):
        ci = rng.randrange(6); city = CITIES[ci]; vid = ci * 1600 + rng.randrange(1, 260); age = rng.uniform(0, 90)
        if rng.random() < .18: add(city, rng.choice(NOISE), age, "driver", vid); continue
        c = rng.choices(codes, weights)[0]
        add(city, rng.choice(PREFIX) + rng.choice(PHRASES[c]), age, rng.choice(["driver","driver","technician","alert","customer"]), vid)
        if c in REPAIRS and rng.random() < .4 and age > 1:
            act, ok = rng.choice(REPAIRS[c]); fixed = age - rng.uniform(.2, .9)
            add(city, act, fixed, "maintenance", vid)
            if rng.random() > ok and fixed > 4: add(city, rng.choice(PHRASES[c]) + " again", fixed - rng.uniform(1, 3.5), "driver", vid)
    for _ in range(38):                                        # planted outbreak: Chennai coolant leaks
        add("Chennai", rng.choice(PHRASES["COOLANT_LEAK"]), rng.uniform(0, 6.5), "technician", 1600 + rng.randrange(1, 260))
    return rows

def training():
    X = [p for v in PHRASES.values() for p in v] + NOISE
    y = [c for c, v in PHRASES.items() for p in v] + ["NONE"] * len(NOISE)
    return [x.lower() for x in X], y
