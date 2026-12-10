# Second unseen set, written after all rule fixes; never tuned on
CASES = [
 ("Smells like something is burning near the dashboard", {"FIRE_SMOKE"}),
 ("Pickup cranks but never fires up", {"STARTING_FAILURE"}),
 ("Air is escaping from the front tyre", {"TYRE_DAMAGE"}),
 ("Stopping distance has become very long", {"BRAKE_FAULT"}),
 ("Black oil spots where the truck was parked", {"OIL_LEAK"}),
 ("Coolant reservoir keeps going empty", {"COOLANT_LEAK"}),
 ("Bonnet is releasing steam and gauge is in red", {"ENGINE_OVERHEAT"}),
 ("Headlights are very dim and battery is weak", {"BATTERY_ELECTRICAL"}),
 ("Clutch pedal is slipping on climbs", {"TRANSMISSION"}),
 ("Customer says parcel arrived on time", set()),
]
