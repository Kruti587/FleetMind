# Written before the first evaluation run; (text, expected live fault codes)
CASES = [
 ("The motor is running extremely hot on the ghat section", {"ENGINE_OVERHEAT"}),
 ("Needle of temp meter gone to max", {"ENGINE_OVERHEAT"}),
 ("Water boiling out of radiator", {"ENGINE_OVERHEAT"}),
 ("Found puddle of green liquid below the truck", {"COOLANT_LEAK"}),
 ("Self start is dead, battery fully discharged", {"BATTERY_ELECTRICAL"}),
 ("Truck wont stop properly when I press brake", {"BRAKE_FAULT"}),
 ("Left rear wheel has gone flat", {"TYRE_DAMAGE"}),
 ("Gears are grinding every time", {"TRANSMISSION"}),
 ("Van refuses to start", {"STARTING_FAILURE"}),
 ("Vaccine box getting warm, chiller stopped", {"COLD_CHAIN"}),
 ("No overheating observed, coolant level fine", set()),
 ("Driver took a lunch break near Pune", set()),
 ("Radiator replaced yesterday", set()),
 ("Steering wheel shaking and pulling", {"STEERING_SUSPENSION"}),
 ("Flames seen near the exhaust", {"FIRE_SMOKE"}),
]
