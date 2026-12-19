# Beavers Dam It! — Official Watershed Bestiary & Field Manual

> **Auto-generated from live 3D models & simulation configs** (17 species, Peak → Sea).  
> Source of truth: [`src/utils/bestiaryCatalog.ts`](../src/utils/bestiaryCatalog.ts), [`src/utils/wildlifeConfig.ts`](../src/utils/wildlifeConfig.ts), and [`src/components/WildlifeRenderer.tsx`](../src/components/WildlifeRenderer.tsx).

---

## Quick Index (Peak to Sea)

- **Keystone Engineer:** [🦫 North American Beaver (Player)](#beaver)
- **Alpine Headwaters:** [🐻 Alpine Grizzly Bear](#bear) · [🐐 Alpine Mountain Goat](#goat) · [🐦 American Dipper](#dipper)
- **River Channel & Spillway:** [🐟 Migrating Pacific Salmon](#salmon) · [🦦 Playful River Otter](#otter) · [🦅 Bald Eagle](#eagle)
- **Wetland Nursery & Canopy:** [🐠 Shoaling Minnow](#fish) · [🐸 Lilypad Frog](#frog) · [🐢 Pond Slider Turtle](#turtle) · [🦩 Great Blue Heron](#heron) · [🦆 Mallard Duck Family](#duck) · [🪶 Snag Woodpecker](#woodpecker) · [✨ Pond Dragonflies & Fireflies](#insect)
- **Ocean Estuary:** [🕊️ Coastal Gull & Pelican](#gull) · [🦭 Estuary Harbor Seal](#seal) · [🐋 Estuary Orca](#orca)

---

## Keystone Engineer

<a id="beaver"></a>
### 🦫 North American Beaver (Player)
*Castor canadensis* — **Playable Ecosystem Engineer**

![North American Beaver (Player) — Isolated 3D Studio Portrait](./bestiary/beaver.png)

The master hydraulic engineer of Beavertown. Fells timber, hauls driftwood, packs river mud, and sculpts terraced spillways that transform fast snowmelt into thriving, crystal-clear wetlands.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Entire watershed — mountain riffles to valley floodplains (`z ∈ [-210, 285]`) |
| **Trophic Tier** | Keystone Herbivore |
| **Diet** | Tree bark, willow twigs, aquatic roots |
| **Predators** | None (river sovereign) |
| **Base Speed / Radius** | `6.5 m/s` · `1.1 m` |
| **Pool Caps (Low / Med / High)** | `1 / 1 / 1` |
| **Color Palette** | primary: `#8B4513` · secondary: `#A0522D` · accent: `#2F4F4F` · eye: `#111827` |

**Observed Behaviors & State Machine:**
- **Fell & Haul:** Gnaws standing trunks into harvestable sticks and draggable logs, or salvages floating driftwood.
- **Dam & Mud Pack:** Places structural logs/blocks and seals leaks with mud to raise upstream water depth and slow flow below 1.5 m/s.
- **River Hop:** Performs buoyant arcing water-hops with a crisp organic splash-burble to vault dams and rapids.
- **Lodge & Auto-Pilot:** Optional BeaverBrain AI helper can autonomously forage sticks and reinforce nearby dams.

> **Beaver Dam Impact:** Every engineering choice ripples peak-to-sea: calm impoundments grow lilies, cattails, and nursery fry, while notched spillways keep the Pacific salmon run open.

---

## Alpine Headwaters

<a id="bear"></a>
### 🐻 Alpine Grizzly Bear
*Ursus arctos horribilis* — **Apex Headwater Omnivore**

![Alpine Grizzly Bear — Isolated 3D Studio Portrait](./bestiary/bear.png)

Heavy-shouldered alpine giants that patrol the upper watershed bookend. They lumber along snowy riverbanks and wade into shallow riffles to intercept upstream salmon.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Snow-dusted headwater banks & steep alpine riffles (z = -210 to -75) (`z ∈ [-210, -75]`, `y ≥ 4m`) |
| **Trophic Tier** | Apex Predator |
| **Diet** | Migrating Pacific salmon, mountain berries, bank forage |
| **Predators** | None |
| **Base Speed / Radius** | `3.4 m/s` · `1.6 m` |
| **Pool Caps (Low / Med / High)** | `2 / 4 / 5` |
| **Color Palette** | primary: `#5C3A21` · secondary: `#8B6240` · accent: `#2B1B10` · eye: `#111827` |

**Observed Behaviors & State Machine:**
- **Patrol & Forage:** Roves high-elevation headwater banks (y >= 4m) foraging between rocky riffles.
- **Riffle Fishing:** Detects migrating Pacific salmon reaching the headwaters (z <= -80) and lunges to scoop them.
- **Rest:** Pauses periodically on elevated snowbanks to scan the upper river channel.

> **Beaver Dam Impact:** When your dams include notched spillways, salmon successfully climb to the headwaters and feed the alpine grizzly population (`bearSalmonCaught`). Solid walls cut off their salmon supply.

---

<a id="goat"></a>
### 🐐 Alpine Mountain Goat
*Oreamnos americanus* — **High-Ridge Grazer**

![Alpine Mountain Goat — Isolated 3D Studio Portrait](./bestiary/goat.png)

Sure-footed shaggy white climbers with curved charcoal horns that bound effortlessly along the steepest alpine cliff ledges framing the upper valley.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Steep Humboldt mountain ridges (|x| >= 56, y >= 9m, z = -215 to -60) (`z ∈ [-215, -60]`, `y ≥ 9m`) |
| **Trophic Tier** | Primary Consumer |
| **Diet** | Alpine lichen, ridge mosses, tundra sedges |
| **Predators** | None (protected by sheer cliffs) |
| **Base Speed / Radius** | `3.2 m/s` · `0.95 m` |
| **Pool Caps (Low / Med / High)** | `2 / 4 / 5` |
| **Color Palette** | primary: `#F8FAFC` · secondary: `#E2E8F0` · accent: `#1E293B` · eye: `#0F172A` |

**Observed Behaviors & State Machine:**
- **Ridge Traverse:** Follows high-elevation rock ledges strictly above y >= 9m along both valley rims.
- **Cliff Hop:** Performs crisp vertical bounding arcs over uneven rocky outcrops.
- **Graze:** Stops on sunlit cliff overlooks to nibble alpine flora.

> **Beaver Dam Impact:** Acts as the high-altitude barometer of the alpine zone, framing the watershed backdrop above the snowmelt headwaters.

---

<a id="dipper"></a>
### 🐦 American Dipper
*Cinclus mexicanus* — **Whitewater Aquatic Songbird**

![American Dipper — Isolated 3D Studio Portrait](./bestiary/dipper.png)

North America’s only truly aquatic songbird. Plump slate-gray stream specialists that bob rhythmically on wet boulders before diving headfirst into icy mountain rapids.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Fast-flowing alpine whitewater & boulder-strewn cascades (z = -195 to -68) (`z ∈ [-195, -68]`) |
| **Trophic Tier** | Secondary Consumer |
| **Diet** | Aquatic insect larvae, stoneflies, riffle invertebrates |
| **Predators** | Bald eagles (rarely) |
| **Base Speed / Radius** | `4.8 m/s` · `0.3 m` |
| **Pool Caps (Low / Med / High)** | `2 / 3 / 4` |
| **Color Palette** | primary: `#475569` · secondary: `#94A3B8` · accent: `#1E293B` · eye: `#F8FAFC` |

**Observed Behaviors & State Machine:**
- **Bank Bob:** Perches on snowy streamside stones performing signature rapid knee-bobs.
- **Riffle Dive:** Plunges directly into rushing mountain whitewater to hunt benthic larvae.
- **Stream Skim:** Flies low and fast just centimeters above the tumbling headwater surface.

> **Beaver Dam Impact:** Thrives in the oxygenated, un-impounded upper mountain cascades above your uppermost beaver ponds.

---

## River Channel & Spillway

<a id="salmon"></a>
### 🐟 Migrating Pacific Salmon
*Oncorhynchus kisutch* — **Anadromous Migratory Keystone**

![Migrating Pacific Salmon — Isolated 3D Studio Portrait](./bestiary/salmon.png)

Crimson-flanked spawning runners that power upstream against the current from ocean to snowmelt, carrying marine nutrients to the very top of the mountain.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Full river corridor from ocean estuary (z = 165) to alpine headwaters (z = -135) (`z ∈ [-135, 165]`) |
| **Trophic Tier** | Mid-Trophic Nutrient Carrier |
| **Diet** | Marine krill (estuary), freshwater invertebrates |
| **Predators** | Estuary orcas, harbor seals, bald eagles, alpine grizzly bears |
| **Base Speed / Radius** | `4.4 m/s` · `0.52 m` |
| **Pool Caps (Low / Med / High)** | `6 / 12 / 18` |
| **Color Palette** | primary: `#F43F5E` · secondary: `#CBD5E1` · accent: `#166534` · eye: `#0F172A` |

**Observed Behaviors & State Machine:**
- **Upstream Run:** Swims persistently toward -Z against live waterEngine velocity vectors.
- **Spillway Dam Leap:** Probes dam crests for wet overflow notches and launches dramatic parabolic leaps up and over.
- **Holding Pool:** If blocked by a solid dry wall, circles in a shimmering holding pool below the dam (triggering a BNN Salmon Traffic Jam alert).

> **Beaver Dam Impact:** Directly tests your engineering finesse: terraced dams with wet spillway notches log exhilarating `salmonDamLeaps`, while wall-to-wall blockades trap migrants downstream.

---

<a id="otter"></a>
### 🦦 Playful River Otter
*Lontra canadensis* — **Social Apex River Predator**

![Playful River Otter — Isolated 3D Studio Portrait](./bestiary/otter.png)

Sleek, social river acrobats that travel in energetic pods — chasing each other in figure-eight loops, hunting schooling fish, sliding down muddy banks, and performing joyous river hops.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Flowing river channels, beaver pond margins & slick mud banks (z = -68 to 132) (`z ∈ [-68, 132]`) |
| **Trophic Tier** | Tertiary Consumer |
| **Diet** | Shoaling minnows, pond frogs |
| **Predators** | None |
| **Base Speed / Radius** | `5.4 m/s` · `0.75 m` |
| **Pool Caps (Low / Med / High)** | `3 / 5 / 8` |
| **Color Palette** | primary: `#6B4423` · secondary: `#DEC29B` · accent: `#3B2314` · eye: `#111827` |

**Observed Behaviors & State Machine:**
- **Frolic & Chase:** Swims playful sinuous curves with podmates along flowing channels and pond edges.
- **Fish & Frog Hunt:** Pursues live minnows and frogs to replenish energy (+0.42 fish / +0.26 frog satiety).
- **River Hop:** Launches buoyant pitch-up water-hops with splash wake rings and soft organic water-break audio.
- **Mud-Bank Belly Slide:** Slides playfully down wet mud banks back into the channel with wet-depth safety guards.

> **Beaver Dam Impact:** Healthy beaver ponds stock abundant minnows and frogs, sustaining high otter pod energy, frequent river hops, and mud-bank slides.

---

<a id="eagle"></a>
### 🦅 Bald Eagle
*Haliaeetus leucocephalus* — **Aerial Apex Raptor**

![Bald Eagle — Isolated 3D Studio Portrait](./bestiary/eagle.png)

Iconic chocolate-brown and white-headed raptors that ride warm valley thermals high above the river before folding into steep surface stoops over open pools.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Valley thermals & river corridor airspace (+21m altitude, z = -95 to 145) (`z ∈ [-95, 145]`) |
| **Trophic Tier** | Apex Predator |
| **Diet** | Surface adult minnows, migrating salmon |
| **Predators** | None |
| **Base Speed / Radius** | `10.5 m/s` · `1.4 m` |
| **Pool Caps (Low / Med / High)** | `1 / 2 / 3` |
| **Color Palette** | primary: `#3B2314` · secondary: `#F8FAFC` · accent: `#F59E0B` · eye: `#FDE047` |

**Observed Behaviors & State Machine:**
- **Thermal Soar:** Circles smoothly on high-altitude valley thermals scanning the river below.
- **Surface Stoop:** Locks onto surface adult fish in clear pools and dives down to snatch prey (`eagleStoops`).
- **Climb Out:** Beats back to cruising altitude after each strike attempt.

> **Beaver Dam Impact:** Clear, sunlit beaver impoundments concentrate adult minnows near the surface, giving eagles prime aerial hunting grounds (and great Bird-Cam ride-along views!).

---

## Wetland Nursery & Canopy

<a id="fish"></a>
### 🐠 Shoaling Minnow
*Richardsonius balteatus* — **Hydrodynamic Nursery Prey Base**

![Shoaling Minnow — Isolated 3D Studio Portrait](./bestiary/fish.png)

Silvery-cyan shoaling fish (cross-pollinated from LifeSim DNA) with three distinct life stages — Fry, Juvenile, and Adult — that require calm beaver pools to mature without washing downstream.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Impounded calm ponds & deeper river pools (depth >= 0.35m, z = -75 to 145) (`z ∈ [-75, 145]`) |
| **Trophic Tier** | Primary / Secondary Consumer |
| **Diet** | Algae, aquatic plankton, pond insects |
| **Predators** | River otters, great blue herons, bald eagles |
| **Base Speed / Radius** | `3.8 m/s` · `0.35 m` |
| **Pool Caps (Low / Med / High)** | `18 / 32 / 48` |
| **Color Palette** | primary: `#38BDF8` · secondary: `#E0F2FE` · accent: `#2DD4BF` · eye: `#0F172A` |

**Observed Behaviors & State Machine:**
- **Life-Stage Growth:** Spawns as tiny Fry (0.55× scale, max 1.05 m/s) in calm lily ponds, maturing into Juveniles (14s) and Adults (32s).
- **Boids Shoaling:** Schools cohesively in deep pools while steering clear of shallow dry banks.
- **Basin-Escape Flop:** If stranded in a draining pocket, flops dynamically back toward deeper water.
- **Storm Washout Risk:** In un-dammed torrents (> 1.5 m/s), vulnerable fry are swept downstream unless sheltered by beaver ponds.

> **Beaver Dam Impact:** The foundation of the entire wetland food web: beaver impoundments act as a hydraulic nursery shield preventing storm washout and fueling otters, herons, and eagles.

---

<a id="frog"></a>
### 🐸 Lilypad Frog
*Rana aurora* — **Amphibian Insectivore**

![Lilypad Frog — Isolated 3D Studio Portrait](./bestiary/frog.png)

Vibrant emerald-green pond frogs with golden eyes (cross-pollinated from LifeSim amphibian DNA) that perch atop floating lilypads and erupt into springy parabolic leaps across calm water.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Still lilypad-covered ponds (speed < 1.5 m/s, depth >= 0.5m, z = -75 to 140) (`z ∈ [-75, 140]`) |
| **Trophic Tier** | Secondary Consumer |
| **Diet** | Pond dragonflies, fireflies, marsh insects |
| **Predators** | Great blue herons, river otters |
| **Base Speed / Radius** | `4.5 m/s` · `0.32 m` |
| **Pool Caps (Low / Med / High)** | `8 / 14 / 20` |
| **Color Palette** | primary: `#22C55E` · secondary: `#34D399` · accent: `#115E59` · eye: `#FDE047` |

**Observed Behaviors & State Machine:**
- **Lilypad Perch & Bob:** Rests on floating lilypads, subtly bobbing and croaking over tranquil impounded pools.
- **Insect Snap:** Snaps passing daytime dragonflies and dusk fireflies right out of the air (`frogInsectSnaps`).
- **Arc Leap:** Launches crisp parabolic pad-to-pad leaps when disturbed by the beaver or nearby predators.

> **Beaver Dam Impact:** Frogs only flourish where beaver dams slow water below 1.5 m/s long enough for lilypad colonies to bloom.

---

<a id="turtle"></a>
### 🐢 Pond Slider Turtle
*Trachemys scripta* — **Calm-Water Grazer & Basker**

![Pond Slider Turtle — Isolated 3D Studio Portrait](./bestiary/turtle.png)

Unflappable emerald-and-amber shelled pond sliders (cross-pollinated from LifeSim turtle DNA) that paddle leisurely across mirror-still beaver reservoirs and bask along warm shorelines.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Still lilypad coves & sunlit calm banks (speed < 1.5 m/s, z = -75 to 140) (`z ∈ [-75, 140]`) |
| **Trophic Tier** | Omnivore |
| **Diet** | Aquatic vegetation, lilypad stems, small pond invertebrates |
| **Predators** | None (protected by armored carapace) |
| **Base Speed / Radius** | `1.4 m/s` · `0.65 m` |
| **Pool Caps (Low / Med / High)** | `4 / 7 / 10` |
| **Color Palette** | primary: `#0F766E` · secondary: `#D97706` · accent: `#2DD4BF` · eye: `#FDE68A` |

**Observed Behaviors & State Machine:**
- **Leisurely Cruise:** Glides smoothly through calm lilypad pools with 3.4m pairwise separation and 4.5m target de-confliction (zero conga-lining).
- **Bank Basking:** Rests along sunlit calm banks and submerged logs between swims.

> **Beaver Dam Impact:** Expands directly with impounded calm-water surface area, serving as a visual badge of a mature, tranquil beaver wetland.

---

<a id="heron"></a>
### 🦩 Great Blue Heron
*Ardea herodias* — **Shallow-Marsh Ambush Predator**

![Great Blue Heron — Isolated 3D Studio Portrait](./bestiary/heron.png)

Tall slate-blue waders with golden dagger bills that stalk silently through beaver-created cattail shallows, freezing statue-still before unleashing lightning strikes.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Shallow cattail marsh fringes (0.02 < depth < 0.90m, z = -65 to 130) (`z ∈ [-65, 130]`) |
| **Trophic Tier** | Tertiary Consumer |
| **Diet** | Lilypad frogs, shoaling minnow fry |
| **Predators** | None |
| **Base Speed / Radius** | `1.6 m/s` · `0.85 m` |
| **Pool Caps (Low / Med / High)** | `2 / 3 / 4` |
| **Color Palette** | primary: `#64748B` · secondary: `#E2E8F0` · accent: `#F59E0B` · eye: `#FDE047` |

**Observed Behaviors & State Machine:**
- **Marsh Stalk:** Steps slowly through flooded cattail fringes scouting shallow water.
- **Statue Freeze:** Holds dead-still over target prey to disguise its silhouette.
- **Dagger Strike:** Lunges neck-forward to snatch nearby frogs or fish fry (`heronStrikes`).

> **Beaver Dam Impact:** Beaver backwaters flood shallow banks to 0.02–0.90m depth, sprouting cattail beds that directly recruit Great Blue Herons.

---

<a id="duck"></a>
### 🦆 Mallard Duck Family
*Anas platyrhynchos* — **Social Dabbling Waterfowl**

![Mallard Duck Family — Isolated 3D Studio Portrait](./bestiary/duck.png)

Emerald-headed mother mallards leading tight V-formations of golden ducklings across calm beaver ponds, tipping tails-up to dabble and scattering playfully when the beaver swims near.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Calm lilypad coves & sheltered impoundments (z = -65 to 130) (`z ∈ [-65, 130]`) |
| **Trophic Tier** | Primary Consumer |
| **Diet** | Pondweeds, submerged seeds, surface insects |
| **Predators** | None |
| **Base Speed / Radius** | `2.2 m/s` · `0.48 m` |
| **Pool Caps (Low / Med / High)** | `4 / 7 / 10` |
| **Color Palette** | primary: `#78350F` · secondary: `#15803D` · accent: `#FACC15` · eye: `#0F172A` |

**Observed Behaviors & State Machine:**
- **V-Formation Swim:** Ducklings smoothly trail their mother in cohesive V-wakes across still coves.
- **Tail-Up Dabble:** Pitches forward with tails tipped skyward to graze submerged wetland plants.
- **Scatter:** Parts swiftly when the player beaver or splashing otters pass close by.

> **Beaver Dam Impact:** Calm beaver reservoirs transform turbulent river stretches into safe brood-rearing nurseries for mallard families.

---

<a id="woodpecker"></a>
### 🪶 Snag Woodpecker
*Dryocopus pileatus* — **Dead-Snag Canopy Specialist**

![Snag Woodpecker — Isolated 3D Studio Portrait](./bestiary/woodpecker.png)

Crisp black-and-white woodland drummers crowned with a scarlet crest that colonize trees flooded by rising beaver ponds, carving cavities that shelter forest wildlife.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Flooded standing snags & forest-edge trunks (z = -80 to 110) (`z ∈ [-80, 110]`) |
| **Trophic Tier** | Secondary Consumer |
| **Diet** | Bark beetles, wood-boring grubs in flooded snags |
| **Predators** | None |
| **Base Speed / Radius** | `6 m/s` · `0.34 m` |
| **Pool Caps (Low / Med / High)** | `2 / 3 / 4` |
| **Color Palette** | primary: `#1E293B` · secondary: `#F8FAFC` · accent: `#DC2626` · eye: `#0F172A` |

**Observed Behaviors & State Machine:**
- **Trunk Drum:** Clings vertically to tree trunks and drums rhythmically in rapid bursts.
- **Snag Flit:** Undulates between neighboring valley trees and flooded standing snags.

> **Beaver Dam Impact:** When your beaver pond floods riverside timber and dissolves their leaves into bare standing snags, woodpeckers thrive in the newly created deadwood habitat.

---

<a id="insect"></a>
### ✨ Pond Dragonflies & Fireflies
*Anisoptera / Lampyridae* — **Pollinator & Bioluminescent Wetland Indicator**

![Pond Dragonflies & Fireflies — Isolated 3D Studio Portrait](./bestiary/insect.png)

Iridescent cyan dragonflies darting above sunlit lilypads by day that transition seamlessly into pulsing golden fireflies illuminating mature beaver wetlands at dusk and night.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Mature lilypad & cattail wetlands (z = -70 to 135) (`z ∈ [-70, 135]`) |
| **Trophic Tier** | Primary Consumer / Prey Base |
| **Diet** | Mosquito larvae, nectar, wetland micro-prey |
| **Predators** | Lilypad frogs |
| **Base Speed / Radius** | `3.4 m/s` · `0.16 m` |
| **Pool Caps (Low / Med / High)** | `12 / 22 / 32` |
| **Color Palette** | primary: `#38BDF8` · secondary: `#FDE047` · accent: `#A3E635` · eye: `#FFFFFF` |

**Observed Behaviors & State Machine:**
- **Daytime Dragonfly Skim:** Zips in sharp hovering bursts over sunny lilypad ponds — prime prey for frog snaps.
- **Dusk/Night Firefly Glow:** Material shifts to warm bioluminescent gold at dusk/night, drifting softly over mature wetlands.

> **Beaver Dam Impact:** Dense lily/cattail mats raise benthic `waterClarity` and turn your twilight beaver ponds into glowing firefly sanctuaries.

---

## Ocean Estuary

<a id="gull"></a>
### 🕊️ Coastal Gull & Pelican
*Larus occidentalis* — **Estuary Scavenger & Plunge-Diver**

![Coastal Gull & Pelican — Isolated 3D Studio Portrait](./bestiary/gull.png)

Crisp white and slate-winged seabirds wheeling endlessly over the river mouth, banking around sea stacks and riding ocean breezes above the channel buoy.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Open estuary skies, sea stacks & coastal spits (z = 120 to 270) (`z ∈ [120, 270]`) |
| **Trophic Tier** | Secondary / Tertiary Consumer |
| **Diet** | Estuary baitfish, coastal shellfish, surface scraps |
| **Predators** | None |
| **Base Speed / Radius** | `8.5 m/s` · `0.9 m` |
| **Pool Caps (Low / Med / High)** | `4 / 7 / 10` |
| **Color Palette** | primary: `#F8FAFC` · secondary: `#64748B` · accent: `#F59E0B` · eye: `#0F172A` |

**Observed Behaviors & State Machine:**
- **Coastal Wheel:** Glides in wide banking arcs over the brackish river mouth and sandy spits.
- **Fish Swoop:** Dives smoothly toward shimmering estuary fish before climbing back into the sea breeze.

> **Beaver Dam Impact:** Healthy upstream filtration keeps estuary waters clear and fish-rich where fresh snowmelt meets the sea.

---

<a id="seal"></a>
### 🦭 Estuary Harbor Seal
*Phoca vitulina* — **Coastal Marine Predator**

![Estuary Harbor Seal — Isolated 3D Studio Portrait](./bestiary/seal.png)

Speckled slate-gray harbor seals that alternate between lounging lazily on sunlit coastal sandbars and slipping gracefully into the deep blue river mouth.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Sandy estuary spits & deep coastal channels (z = 132 to 245) (`z ∈ [132, 245]`) |
| **Trophic Tier** | Tertiary Consumer |
| **Diet** | Estuary fish, migrating salmon |
| **Predators** | Estuary orcas |
| **Base Speed / Radius** | `3.6 m/s` · `1 m` |
| **Pool Caps (Low / Med / High)** | `3 / 5 / 7` |
| **Color Palette** | primary: `#64748B` · secondary: `#CBD5E1` · accent: `#334155` · eye: `#0F172A` |

**Observed Behaviors & State Machine:**
- **Sandbar Haul-Out:** Rests in small social groups along coastal spits and rocky outcrops.
- **Estuary Swim:** Porpoises smoothly through the deep brackish mouth hunting schooling fish.

> **Beaver Dam Impact:** Anchors the transitional coastal food web downstream of your valley wetlands.

---

<a id="orca"></a>
### 🐋 Estuary Orca
*Orcinus orca* — **Apex Marine Bookend**

![Estuary Orca — Isolated 3D Studio Portrait](./bestiary/orca.png)

Towering jet-black and snow-white apex whales cruising the deepest estuary basin at the bottom of the watershed — the dramatic oceanic bookend to the alpine grizzly bears.

| Attribute | Value |
| :--- | :--- |
| **Habitat & Range** | Deepest downstream ocean basin & channel mouth (z = 145 to 285) (`z ∈ [145, 285]`) |
| **Trophic Tier** | Apex Marine Predator |
| **Diet** | Pacific salmon, coastal fish, marine prey |
| **Predators** | None |
| **Base Speed / Radius** | `6.2 m/s` · `3.4 m` |
| **Pool Caps (Low / Med / High)** | `2 / 3 / 4` |
| **Color Palette** | primary: `#0F172A` · secondary: `#F8FAFC` · accent: `#94A3B8` · eye: `#020617` |

**Observed Behaviors & State Machine:**
- **Deep Basin Cruise:** Patrols the wide estuary mouth with tall dorsal fins slicing the live water surface.
- **Surface Breach:** Surges upward out of the deep estuary in powerful arcing breaches with splash wakes.

> **Beaver Dam Impact:** Completes the Peak-to-Sea watershed story: from grizzly bears in the snowmelt peaks to breaching orcas where your river reaches the ocean.

---

## Extending the Bestiary (Adding Future Fauna)

This manual and its isolated 3D portraits are **100% data-driven** and compile-time enforced so future species never fall out of sync:

1. **Add Species Config:** Add the new ID to `WildlifeSpeciesId` and `SPECIES_CONFIGS` in [`src/utils/wildlifeConfig.ts`](../src/utils/wildlifeConfig.ts) (plus simulation behavior in [`src/utils/wildlifeEngine.ts`](../src/utils/wildlifeEngine.ts)).
2. **Register 3D Model:** Add its merged low-poly builder to `WILDLIFE_GEOMETRY_BUILDERS` in [`src/components/WildlifeRenderer.tsx`](../src/components/WildlifeRenderer.tsx) (facing canonical `+Z` forward — TypeScript enforces exhaustiveness).
3. **Add Field Guide Entry:** Add its naturalist notes, `behaviors[]`, and `beaverImpact` to `BESTIARY_ENTRIES` in [`src/utils/bestiaryCatalog.ts`](../src/utils/bestiaryCatalog.ts) (TypeScript + `bestiaryCatalog.test.ts` enforce completeness; camera framing auto-fits from the model's `Box3`!).
4. **Regenerate Manual & Portraits:** Run:
   ```bash
   npm run bestiary:generate
   ```
   This rebuilds the web studio bundle, captures isolated 3D portraits for every registered species into `docs/bestiary/`, and regenerates `docs/BESTIARY_MANUAL.md` automatically.
