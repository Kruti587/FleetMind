"""Fleet fault knowledge base: our own ontology of components, conditions and actions."""
CITIES = ["Bengaluru", "Chennai", "Hyderabad", "Mumbai", "Pune", "Delhi"]
CITY_ALIASES = {"bangalore": "Bengaluru", "blr": "Bengaluru", "madras": "Chennai", "hyd": "Hyderabad",
                "bombay": "Mumbai", "poona": "Pune", "new delhi": "Delhi", **{c.lower(): c for c in CITIES}}

# Hinglish and shop-floor slang -> English, applied before matching
SLANG = {"gaadi": "vehicle", "gadi": "vehicle", "garam": "hot", "bahut": "very", "nahi": "not", "nahin": "not",
         "band": "stopped", "ho gaya": "happened", "dhuan": "smoke", "tel": "oil", "pani": "water", "awaaz": "noise",
         "chalu": "start", "kharab": "faulty", "temp": "temperature", "batt": "battery", "tyres": "tyre",
         "tire": "tyre", "tires": "tyre", "brk": "brake", "eng": "engine", "veh": "vehicle"}

# Each fault: label, base severity 0-1, regex rules (any match counts)
FAULTS = {
 "ENGINE_OVERHEAT": ("Engine overheating", .70, [
    r"overheat\w*", r"\b(engine|motor|vehicle|bonnet)\b[^.;]{0,40}\b(hot|heat\w*)\b",
    r"\b(engine|motor|coolant) temperature\b[^.;]{0,30}\b(high|rising|exceed\w*|above)",
    r"\btemperature (indicator|gauge|needle|meter)\b[^.;]{0,30}\b(red|high|max\w*|crossed)",
    r"\bcoolant\b[^.;]{0,20}\bboil\w*", r"\bboil\w*\b[^.;]{0,25}\b(radiator|coolant)\b", r"\bradiator\b[^.;]{0,20}\b(steam\w*|boil\w*)"]),
 "COOLANT_LEAK": ("Coolant leakage", .60, [
    r"\b(coolant|radiator)\b[^.;]{0,25}\b(leak\w*|drip\w*|empty|low)", r"\b(leak\w*|drip\w*)\b[^.;]{0,25}\b(coolant|radiator)",
    r"\bgreen (fluid|liquid)\b"]),
 "BATTERY_ELECTRICAL": ("Battery / electrical", .50, [
    r"\bbattery\b[^.;]{0,35}\b(dead|low|weak|drain\w*|below|not charg\w*|faulty|discharg\w*)",
    r"\b(low|weak|dead) battery\b", r"\balternator\b", r"\bvoltage\b[^.;]{0,25}\b(low|drop\w*|below)",
    r"\b(headlight|wiring|fuse)s?\b[^.;]{0,25}\b(not work\w*|blown|burn\w*|faulty|fail\w*)"]),
 "BRAKE_FAULT": ("Brake fault", .95, [
    r"\bbrake\w*\b[^.;]{0,35}\b(fail\w*|not work\w*|soft|spongy|nois\w*|squeal\w*|weak|worn|hard|late|faulty|jam\w*)",
    r"\bbrake\b[^.;]{0,15}\bnot\b[^.;]{0,15}\b(work\w*|lag\w*|hold\w*|respond\w*)",
    r"\b(squeal\w*|grinding)\b[^.;]{0,25}\b(brak\w*|stopping)", r"\bpedal\b[^.;]{0,25}\b(floor|soft|spongy)",
    r"\b(unable|difficult\w*) to stop\b", r"\bwon'?t stop\b[^.;]{0,40}\bbrake"]),
 "TYRE_DAMAGE": ("Tyre damage", .65, [
    r"\b(tyre|wheel)\b[^.;]{0,30}\b(burst|punctur\w*|flat|worn|damage\w*|cut|low pressure|deflat\w*)",
    r"\b(punctur\w*|flat tyre|tyre burst)\b", r"\btyre pressure\b[^.;]{0,20}\b(low|drop\w*)"]),
 "TRANSMISSION": ("Clutch / transmission", .55, [
    r"\b(gear\w*|clutch|transmission)\b[^.;]{0,35}\b(stuck|slip\w*|hard|jam\w*|not (shift\w*|engag\w*|work\w*)|grind\w*|nois\w*|faulty|burn\w*)",
    r"\b(unable|difficult\w*) to (shift|change) gear"]),
 "STARTING_FAILURE": ("Starting failure", .60, [
    r"\b(vehicle|engine|truck|van)\b[^.;]{0,20}\b(not start\w*|won'?t start|does not start|(fails?|refus\w*) to start|not crank\w*)",
    r"\b(not starting|won'?t start|start problem|self not working|vehicle start not)\b"]),
 "OIL_LEAK": ("Oil leak / pressure", .60, [
    r"\boil\b[^.;]{0,25}\b(leak\w*|drip\w*|pressure (low|warning|drop\w*))", r"\b(leak\w*|puddle)\b[^.;]{0,20}\boil\b",
    r"\blow oil pressure\b"]),
 "STEERING_SUSPENSION": ("Steering / suspension", .75, [
    r"\b(steering|suspension|shock absorber|axle)\b[^.;]{0,35}\b(hard|heavy|vibrat\w*|nois\w*|loose|broken|pull\w*|faulty|leak\w*)",
    r"\bvehicle pulls? to (one side|the (left|right))"]),
 "COLD_CHAIN": ("Cargo cold-chain breach", .90, [
    r"\b(reefer|refrigerat\w*|cold ?box|cargo|container|pharma\w*|vaccine\w*|chiller)\b[^.;]{0,45}\b(temperature|warm\w*|hot|not cool\w*|fail\w*|excursion)",
    r"\b(temperature)\b[^.;]{0,30}\b(reefer|cargo|container|cold ?box|pharma\w*|vaccine\w*)"]),
 "ACCIDENT": ("Collision / accident", .95, [r"\b(accident|collision|collided|crash\w*|rear[- ]?ended|overturn\w*|hit (a|the|another))\b"]),
 "FIRE_SMOKE": ("Fire / smoke", 1.0, [r"\b(fire|flames?|smoke|burning smell)\b"]),
}
ACTIONS = r"\b(replaced|repaired|fixed|rectified|topped up|changed|serviced|resolved|recharged)\b"
IMPACT = {"DELIVERY_DELAY": r"\b(deliver\w*|shipment|consignment|order)\b[^.;]{0,40}\b(delay\w*|late|missed|not (arriv\w*|received))",
          "BREAKDOWN": r"\b(break ?down|broke down|stranded|stopped suddenly|towed|towing)\b"}
ESCALATORS = {"smoke": .25, "fire": .35, "highway": .15, "suddenly": .10, "injur\\w*": .35, "loaded": .05,
              "pharma\\w*|vaccine\\w*": .20, "fail\\w*": .10, "again|repeat\\w*": .08}

# Sample inspection procedures (illustrative; replace with the OEM manuals)
MANUAL = {
 "ENGINE_OVERHEAT": ["Stop safely and let the engine cool; do not open a hot radiator cap", "Check coolant level and visible leaks", "Test radiator fan, belt and thermostat", "Pressure-test the cooling system"],
 "COOLANT_LEAK": ["Inspect hoses, clamps and radiator core", "Pressure-test the system", "Replace the leaking part and refill coolant", "Re-check level after a road test"],
 "BATTERY_ELECTRICAL": ["Measure resting voltage", "Check terminals for corrosion", "Load-test the battery", "Test alternator charging output"],
 "BRAKE_FAULT": ["Ground the vehicle: do not dispatch", "Check brake fluid / air pressure", "Inspect pads, drums and lines", "Road-test only after pressure holds"],
 "TYRE_DAMAGE": ["Fit the spare or call roadside assistance", "Inspect tread, sidewall and rim", "Set pressure to the specification", "Check wheel alignment"],
 "TRANSMISSION": ["Check clutch free play", "Check transmission oil", "Inspect linkage", "Scan for fault codes"],
 "STARTING_FAILURE": ["Check battery voltage", "Inspect starter motor and relay", "Check fuel supply", "Scan for fault codes"],
 "OIL_LEAK": ["Check oil level before running", "Trace the leak at sump, seals and filter", "Replace gasket or seal", "Verify oil pressure"],
 "STEERING_SUSPENSION": ["Do not dispatch if steering is loose", "Inspect linkages, joints and springs", "Check power steering fluid", "Align wheels"],
 "COLD_CHAIN": ["Alert the quality team at once", "Record cargo temperature and duration", "Move cargo to a backup reefer", "Inspect the refrigeration unit"],
 "ACCIDENT": ["Confirm driver safety and call emergency services", "Secure vehicle and cargo", "File the incident report", "Full structural inspection"],
 "FIRE_SMOKE": ["Switch off, evacuate and call fire services", "Do not restart", "Disconnect power only if safe", "Full inspection before return"],
}
