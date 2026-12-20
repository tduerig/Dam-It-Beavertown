import { SPECIES_CONFIGS, SpeciesPalette, WildlifeSpeciesId } from './wildlifeConfig';

/**
 * Bestiary Field Manual Catalog — Single Source of Truth
 *
 * Keyed exhaustively by `BestiarySpeciesId` (`'beaver' | WildlifeSpeciesId`).
 * When adding a new species to `WildlifeSpeciesId` in `src/utils/wildlifeConfig.ts`:
 *   1. Register its geometry builder in `WILDLIFE_GEOMETRY_BUILDERS` (`src/components/WildlifeRenderer.tsx`).
 *   2. Add its field guide entry to `BESTIARY_ENTRIES` below (TypeScript enforces completeness!).
 *   3. Run `npm run bestiary:generate` to capture its isolated 3D studio portrait and rebuild `docs/BESTIARY_MANUAL.md`.
 */

export type BestiarySpeciesId = 'beaver' | WildlifeSpeciesId;

export type BestiaryBiomeGroup =
  | 'Keystone Engineer'
  | 'Alpine Headwaters'
  | 'River Channel & Spillway'
  | 'Wetland Nursery & Canopy'
  | 'Ocean Estuary';

export interface BehaviorStateDoc {
  state: string;
  description: string;
}

export interface StudioFramingConfig {
  /** Horizontal orbit angle in degrees (0 = dead-front +Z, 38 = classic 3/4 hero view) */
  azimuthDeg?: number;
  /** Vertical camera pitch angle in degrees above horizon */
  elevationDeg?: number;
  /** Framing multiplier (>1 zooms out slightly, <1 fills frame tighter) */
  zoom?: number;
  /** Vertical hover clearance above the studio plinth (for birds, fish, insects) */
  hoverHeight?: number;
  /** Optional body pitch tilt in degrees (e.g. slight swimming/soaring angle) */
  pitchDeg?: number;
  /** Studio backdrop top/bottom hex colors (defaults to biome group theme) */
  backdropTop?: string;
  backdropBottom?: string;
  /** Optional subtle emissive boost (e.g. glowing pond fireflies) */
  emissiveIntensity?: number;
}

export interface BestiaryEntry {
  id: BestiarySpeciesId;
  order: number;
  name: string;
  scientificName: string;
  emoji: string;
  biomeGroup: BestiaryBiomeGroup;
  role: string;
  trophicTier: string;
  diet: string;
  predators: string;
  habitatSummary: string;
  summary: string;
  behaviors: BehaviorStateDoc[];
  beaverImpact: string;
  studio?: StudioFramingConfig;
}

export interface ResolvedBestiaryEntry extends BestiaryEntry {
  zone: string;
  elevationBand: { minZ: number; maxZ: number; minTerrainY?: number };
  baseSpeed: number;
  radius: number;
  palette: SpeciesPalette;
  caps: { low: number; medium: number; high: number };
  studioResolved: Required<StudioFramingConfig>;
}

const BIOME_BACKDROPS: Record<BestiaryBiomeGroup, { top: string; bottom: string }> = {
  'Keystone Engineer': { top: '#2b1e16', bottom: '#543b28' },
  'Alpine Headwaters': { top: '#1e293b', bottom: '#475569' },
  'River Channel & Spillway': { top: '#122c38', bottom: '#235367' },
  'Wetland Nursery & Canopy': { top: '#132a23', bottom: '#224c3e' },
  'Ocean Estuary': { top: '#0f1d33', bottom: '#1e3a5f' },
};

export const BESTIARY_ENTRIES: Record<BestiarySpeciesId, BestiaryEntry> = {
  beaver: {
    id: 'beaver',
    order: 0,
    name: 'North American Beaver (Player)',
    scientificName: 'Castor canadensis',
    emoji: '🦫',
    biomeGroup: 'Keystone Engineer',
    role: 'Playable Ecosystem Engineer',
    trophicTier: 'Keystone Herbivore',
    diet: 'Tree bark, willow twigs, aquatic roots',
    predators: 'None (river sovereign)',
    habitatSummary: 'Entire watershed — mountain riffles to valley floodplains',
    summary:
      'The master hydraulic engineer of Beavertown. Fells timber, hauls driftwood, packs river mud, and sculpts terraced spillways that transform fast snowmelt into thriving, crystal-clear wetlands.',
    behaviors: [
      { state: 'Fell & Haul', description: 'Gnaws standing trunks into harvestable sticks and draggable logs, or salvages floating driftwood.' },
      { state: 'Dam & Mud Pack', description: 'Places structural logs/blocks and seals leaks with mud to raise upstream water depth and slow flow below 1.5 m/s.' },
      { state: 'River Hop', description: 'Performs buoyant arcing water-hops with a crisp organic splash-burble to vault dams and rapids.' },
      { state: 'Lodge & Auto-Pilot', description: 'Optional BeaverBrain AI helper can autonomously forage sticks and reinforce nearby dams.' },
    ],
    beaverImpact:
      'Every engineering choice ripples peak-to-sea: calm impoundments grow lilies, cattails, and nursery fry, while notched spillways keep the Pacific salmon run open.',
    studio: { azimuthDeg: 36, elevationDeg: 18, zoom: 1.18 },
  },

  // ─── ALPINE HEADWATERS ─────────────────────────────────────────────────────
  bear: {
    id: 'bear',
    order: 1,
    name: 'Alpine Grizzly Bear',
    scientificName: 'Ursus arctos horribilis',
    emoji: '🐻',
    biomeGroup: 'Alpine Headwaters',
    role: 'Apex Headwater Omnivore',
    trophicTier: 'Apex Predator',
    diet: 'Migrating Pacific salmon, mountain berries, bank forage',
    predators: 'None',
    habitatSummary: 'Snow-dusted headwater banks & steep alpine riffles (z = -210 to -75)',
    summary:
      'Heavy-shouldered alpine giants that patrol the upper watershed bookend. They lumber along snowy riverbanks and wade into shallow riffles to intercept upstream salmon.',
    behaviors: [
      { state: 'Patrol & Forage', description: 'Roves high-elevation headwater banks (y >= 4m) foraging between rocky riffles.' },
      { state: 'Riffle Fishing', description: 'Detects migrating Pacific salmon reaching the headwaters (z <= -80) and lunges to scoop them.' },
      { state: 'Rest', description: 'Pauses periodically on elevated snowbanks to scan the upper river channel.' },
    ],
    beaverImpact:
      'When your dams include notched spillways, salmon successfully climb to the headwaters and feed the alpine grizzly population (`bearSalmonCaught`). Solid walls cut off their salmon supply.',
    studio: { azimuthDeg: 38, elevationDeg: 16, zoom: 1.16 },
  },

  goat: {
    id: 'goat',
    order: 2,
    name: 'Alpine Mountain Goat',
    scientificName: 'Oreamnos americanus',
    emoji: '🐐',
    biomeGroup: 'Alpine Headwaters',
    role: 'High-Ridge Grazer',
    trophicTier: 'Primary Consumer',
    diet: 'Alpine lichen, ridge mosses, tundra sedges',
    predators: 'None (protected by sheer cliffs)',
    habitatSummary: 'Steep Humboldt mountain ridges (|x| >= 56, y >= 9m, z = -215 to -60)',
    summary:
      'Sure-footed shaggy white climbers with curved charcoal horns that bound effortlessly along the steepest alpine cliff ledges framing the upper valley.',
    behaviors: [
      { state: 'Ridge Traverse', description: 'Follows high-elevation rock ledges strictly above y >= 9m along both valley rims.' },
      { state: 'Cliff Hop', description: 'Performs crisp vertical bounding arcs over uneven rocky outcrops.' },
      { state: 'Graze', description: 'Stops on sunlit cliff overlooks to nibble alpine flora.' },
    ],
    beaverImpact:
      'Acts as the high-altitude barometer of the alpine zone, framing the watershed backdrop above the snowmelt headwaters.',
    studio: { azimuthDeg: 40, elevationDeg: 16, zoom: 1.15 },
  },

  dipper: {
    id: 'dipper',
    order: 3,
    name: 'American Dipper',
    scientificName: 'Cinclus mexicanus',
    emoji: '🐦',
    biomeGroup: 'Alpine Headwaters',
    role: 'Whitewater Aquatic Songbird',
    trophicTier: 'Secondary Consumer',
    diet: 'Aquatic insect larvae, stoneflies, riffle invertebrates',
    predators: 'Bald eagles (rarely)',
    habitatSummary: 'Fast-flowing alpine whitewater & boulder-strewn cascades (z = -195 to -68)',
    summary:
      'North America’s only truly aquatic songbird. Plump slate-gray stream specialists that bob rhythmically on wet boulders before diving headfirst into icy mountain rapids.',
    behaviors: [
      { state: 'Bank Bob', description: 'Perches on snowy streamside stones performing signature rapid knee-bobs.' },
      { state: 'Riffle Dive', description: 'Plunges directly into rushing mountain whitewater to hunt benthic larvae.' },
      { state: 'Stream Skim', description: 'Flies low and fast just centimeters above the tumbling headwater surface.' },
    ],
    beaverImpact:
      'Thrives in the oxygenated, un-impounded upper mountain cascades above your uppermost beaver ponds.',
    studio: { azimuthDeg: 35, elevationDeg: 18, zoom: 1.12 },
  },

  // ─── RIVER CHANNEL & SPILLWAY ──────────────────────────────────────────────
  salmon: {
    id: 'salmon',
    order: 4,
    name: 'Migrating Pacific Salmon',
    scientificName: 'Oncorhynchus kisutch',
    emoji: '🐟',
    biomeGroup: 'River Channel & Spillway',
    role: 'Anadromous Migratory Keystone',
    trophicTier: 'Mid-Trophic Nutrient Carrier',
    diet: 'Marine krill (estuary), freshwater invertebrates',
    predators: 'Estuary orcas, harbor seals, bald eagles, alpine grizzly bears',
    habitatSummary: 'Full river corridor from ocean estuary (z = 165) to alpine headwaters (z = -135)',
    summary:
      'Crimson-flanked spawning runners that power upstream against the current from ocean to snowmelt, carrying marine nutrients to the very top of the mountain.',
    behaviors: [
      { state: 'Upstream Run', description: 'Swims persistently toward -Z against live waterEngine velocity vectors.' },
      { state: 'Spillway Dam Leap', description: 'Probes dam crests for wet overflow notches and launches dramatic parabolic leaps up and over.' },
      { state: 'Holding Pool', description: 'If blocked by a solid dry wall, circles in a shimmering holding pool below the dam (triggering a BNN Salmon Traffic Jam alert).' },
    ],
    beaverImpact:
      'Directly tests your engineering finesse: terraced dams with wet spillway notches log exhilarating `salmonDamLeaps`, while wall-to-wall blockades trap migrants downstream.',
    studio: { azimuthDeg: 52, elevationDeg: 14, zoom: 1.12, hoverHeight: 0.22, pitchDeg: -6 },
  },

  otter: {
    id: 'otter',
    order: 5,
    name: 'Playful River Otter',
    scientificName: 'Lontra canadensis',
    emoji: '🦦',
    biomeGroup: 'River Channel & Spillway',
    role: 'Social Apex River Predator',
    trophicTier: 'Tertiary Consumer',
    diet: 'Shoaling minnows, pond frogs',
    predators: 'None',
    habitatSummary: 'Flowing river channels, beaver pond margins & slick mud banks (z = -68 to 132)',
    summary:
      'Sleek, social river acrobats that travel in energetic pods — chasing each other in figure-eight loops, hunting schooling fish, sliding down muddy banks, and performing joyous river hops.',
    behaviors: [
      { state: 'Frolic & Chase', description: 'Swims playful sinuous curves with podmates along flowing channels and pond edges.' },
      { state: 'Fish & Frog Hunt', description: 'Pursues live minnows and frogs to replenish energy (+0.42 fish / +0.26 frog satiety).' },
      { state: 'River Hop', description: 'Launches buoyant pitch-up water-hops with splash wake rings and soft organic water-break audio.' },
      { state: 'Mud-Bank Belly Slide', description: 'Slides playfully down wet mud banks back into the channel with wet-depth safety guards.' },
    ],
    beaverImpact:
      'Healthy beaver ponds stock abundant minnows and frogs, sustaining high otter pod energy, frequent river hops, and mud-bank slides.',
    studio: { azimuthDeg: 38, elevationDeg: 16, zoom: 1.15 },
  },

  eagle: {
    id: 'eagle',
    order: 6,
    name: 'Bald Eagle',
    scientificName: 'Haliaeetus leucocephalus',
    emoji: '🦅',
    biomeGroup: 'River Channel & Spillway',
    role: 'Aerial Apex Raptor',
    trophicTier: 'Apex Predator',
    diet: 'Surface adult minnows, migrating salmon',
    predators: 'None',
    habitatSummary: 'Valley thermals & river corridor airspace (+21m altitude, z = -95 to 145)',
    summary:
      'Iconic chocolate-brown and white-headed raptors that ride warm valley thermals high above the river before folding into steep surface stoops over open pools.',
    behaviors: [
      { state: 'Thermal Soar', description: 'Circles smoothly on high-altitude valley thermals scanning the river below.' },
      { state: 'Surface Stoop', description: 'Locks onto surface adult fish in clear pools and dives down to snatch prey (`eagleStoops`).' },
      { state: 'Climb Out', description: 'Beats back to cruising altitude after each strike attempt.' },
    ],
    beaverImpact:
      'Clear, sunlit beaver impoundments concentrate adult minnows near the surface, giving eagles prime aerial hunting grounds (and great Bird-Cam ride-along views!).',
    studio: { azimuthDeg: 36, elevationDeg: 22, zoom: 1.18, hoverHeight: 0.45, pitchDeg: 8 },
  },

  // ─── WETLAND NURSERY & CANOPY ──────────────────────────────────────────────
  fish: {
    id: 'fish',
    order: 7,
    name: 'Shoaling Minnow',
    scientificName: 'Richardsonius balteatus',
    emoji: '🐠',
    biomeGroup: 'Wetland Nursery & Canopy',
    role: 'Hydrodynamic Nursery Prey Base',
    trophicTier: 'Primary / Secondary Consumer',
    diet: 'Algae, aquatic plankton, pond insects',
    predators: 'River otters, great blue herons, bald eagles',
    habitatSummary: 'Impounded calm ponds & deeper river pools (depth >= 0.35m, z = -75 to 145)',
    summary:
      'Silvery-cyan shoaling fish (cross-pollinated from LifeSim DNA) with three distinct life stages — Fry, Juvenile, and Adult — that require calm beaver pools to mature without washing downstream.',
    behaviors: [
      { state: 'Life-Stage Growth', description: 'Spawns as tiny Fry (0.55× scale, max 1.05 m/s) in calm lily ponds, maturing into Juveniles (14s) and Adults (32s).' },
      { state: 'Boids Shoaling', description: 'Schools cohesively in deep pools while steering clear of shallow dry banks.' },
      { state: 'Basin-Escape Flop', description: 'If stranded in a draining pocket, flops dynamically back toward deeper water.' },
      { state: 'Storm Washout Risk', description: 'In un-dammed torrents (> 1.5 m/s), vulnerable fry are swept downstream unless sheltered by beaver ponds.' },
    ],
    beaverImpact:
      'The foundation of the entire wetland food web: beaver impoundments act as a hydraulic nursery shield preventing storm washout and fueling otters, herons, and eagles.',
    studio: { azimuthDeg: 50, elevationDeg: 14, zoom: 1.1, hoverHeight: 0.18 },
  },

  frog: {
    id: 'frog',
    order: 8,
    name: 'Lilypad Frog',
    scientificName: 'Rana aurora',
    emoji: '🐸',
    biomeGroup: 'Wetland Nursery & Canopy',
    role: 'Amphibian Insectivore',
    trophicTier: 'Secondary Consumer',
    diet: 'Pond dragonflies, fireflies, marsh insects',
    predators: 'Great blue herons, river otters',
    habitatSummary: 'Still lilypad-covered ponds (speed < 1.5 m/s, depth >= 0.5m, z = -75 to 140)',
    summary:
      'Vibrant emerald-green pond frogs with golden eyes (cross-pollinated from LifeSim amphibian DNA) that perch atop floating lilypads and erupt into springy parabolic leaps across calm water.',
    behaviors: [
      { state: 'Lilypad Perch & Bob', description: 'Rests on floating lilypads, subtly bobbing and croaking over tranquil impounded pools.' },
      { state: 'Insect Snap', description: 'Snaps passing daytime dragonflies and dusk fireflies right out of the air (`frogInsectSnaps`).' },
      { state: 'Arc Leap', description: 'Launches crisp parabolic pad-to-pad leaps when disturbed by the beaver or nearby predators.' },
    ],
    beaverImpact:
      'Frogs only flourish where beaver dams slow water below 1.5 m/s long enough for lilypad colonies to bloom.',
    studio: { azimuthDeg: 38, elevationDeg: 20, zoom: 1.12 },
  },

  turtle: {
    id: 'turtle',
    order: 9,
    name: 'Pond Slider Turtle',
    scientificName: 'Trachemys scripta',
    emoji: '🐢',
    biomeGroup: 'Wetland Nursery & Canopy',
    role: 'Calm-Water Grazer & Basker',
    trophicTier: 'Omnivore',
    diet: 'Aquatic vegetation, lilypad stems, small pond invertebrates',
    predators: 'None (protected by armored carapace)',
    habitatSummary: 'Still lilypad coves & sunlit calm banks (speed < 1.5 m/s, z = -75 to 140)',
    summary:
      'Unflappable emerald-and-amber shelled pond sliders (cross-pollinated from LifeSim turtle DNA) that paddle leisurely across mirror-still beaver reservoirs and bask along warm shorelines.',
    behaviors: [
      { state: 'Leisurely Cruise', description: 'Glides smoothly through calm lilypad pools with 3.4m pairwise separation and 4.5m target de-confliction (zero conga-lining).' },
      { state: 'Bank Basking', description: 'Rests along sunlit calm banks and submerged logs between swims.' },
    ],
    beaverImpact:
      'Expands directly with impounded calm-water surface area, serving as a visual badge of a mature, tranquil beaver wetland.',
    studio: { azimuthDeg: 38, elevationDeg: 22, zoom: 1.14 },
  },

  heron: {
    id: 'heron',
    order: 10,
    name: 'Great Blue Heron',
    scientificName: 'Ardea herodias',
    emoji: '🦩',
    biomeGroup: 'Wetland Nursery & Canopy',
    role: 'Shallow-Marsh Ambush Predator',
    trophicTier: 'Tertiary Consumer',
    diet: 'Lilypad frogs, shoaling minnow fry',
    predators: 'None',
    habitatSummary: 'Shallow cattail marsh fringes (0.02 < depth < 0.90m, z = -65 to 130)',
    summary:
      'Tall slate-blue waders with golden dagger bills that stalk silently through beaver-created cattail shallows, freezing statue-still before unleashing lightning strikes.',
    behaviors: [
      { state: 'Marsh Stalk', description: 'Steps slowly through flooded cattail fringes scouting shallow water.' },
      { state: 'Statue Freeze', description: 'Holds dead-still over target prey to disguise its silhouette.' },
      { state: 'Dagger Strike', description: 'Lunges neck-forward to snatch nearby frogs or fish fry (`heronStrikes`).' },
    ],
    beaverImpact:
      'Beaver backwaters flood shallow banks to 0.02–0.90m depth, sprouting cattail beds that directly recruit Great Blue Herons.',
    studio: { azimuthDeg: 36, elevationDeg: 14, zoom: 1.16 },
  },

  duck: {
    id: 'duck',
    order: 11,
    name: 'Mallard Duck Family',
    scientificName: 'Anas platyrhynchos',
    emoji: '🦆',
    biomeGroup: 'Wetland Nursery & Canopy',
    role: 'Social Dabbling Waterfowl',
    trophicTier: 'Primary Consumer',
    diet: 'Pondweeds, submerged seeds, surface insects',
    predators: 'None',
    habitatSummary: 'Calm lilypad coves & sheltered impoundments (z = -65 to 130)',
    summary:
      'Emerald-headed mother mallards leading tight V-formations of golden ducklings across calm beaver ponds, tipping tails-up to dabble and scattering playfully when the beaver swims near.',
    behaviors: [
      { state: 'V-Formation Swim', description: 'Ducklings smoothly trail their mother in cohesive V-wakes across still coves.' },
      { state: 'Tail-Up Dabble', description: 'Pitches forward with tails tipped skyward to graze submerged wetland plants.' },
      { state: 'Scatter', description: 'Parts swiftly when the player beaver or splashing otters pass close by.' },
    ],
    beaverImpact:
      'Calm beaver reservoirs transform turbulent river stretches into safe brood-rearing nurseries for mallard families.',
    studio: { azimuthDeg: 38, elevationDeg: 18, zoom: 1.14 },
  },

  woodpecker: {
    id: 'woodpecker',
    order: 12,
    name: 'Snag Woodpecker',
    scientificName: 'Dryocopus pileatus',
    emoji: '🪶',
    biomeGroup: 'Wetland Nursery & Canopy',
    role: 'Dead-Snag Canopy Specialist',
    trophicTier: 'Secondary Consumer',
    diet: 'Bark beetles, wood-boring grubs in flooded snags',
    predators: 'None',
    habitatSummary: 'Flooded standing snags & forest-edge trunks (z = -80 to 110)',
    summary:
      'Crisp black-and-white woodland drummers crowned with a scarlet crest that colonize trees flooded by rising beaver ponds, carving cavities that shelter forest wildlife.',
    behaviors: [
      { state: 'Trunk Drum', description: 'Clings vertically to tree trunks and drums rhythmically in rapid bursts.' },
      { state: 'Snag Flit', description: 'Undulates between neighboring valley trees and flooded standing snags.' },
    ],
    beaverImpact:
      'When your beaver pond floods riverside timber and dissolves their leaves into bare standing snags, woodpeckers thrive in the newly created deadwood habitat.',
    studio: { azimuthDeg: 38, elevationDeg: 16, zoom: 1.12 },
  },

  insect: {
    id: 'insect',
    order: 13,
    name: 'Pond Dragonflies & Fireflies',
    scientificName: 'Anisoptera / Lampyridae',
    emoji: '✨',
    biomeGroup: 'Wetland Nursery & Canopy',
    role: 'Pollinator & Bioluminescent Wetland Indicator',
    trophicTier: 'Primary Consumer / Prey Base',
    diet: 'Mosquito larvae, nectar, wetland micro-prey',
    predators: 'Lilypad frogs',
    habitatSummary: 'Mature lilypad & cattail wetlands (z = -70 to 135)',
    summary:
      'Iridescent cyan dragonflies darting above sunlit lilypads by day that transition seamlessly into pulsing golden fireflies illuminating mature beaver wetlands at dusk and night.',
    behaviors: [
      { state: 'Daytime Dragonfly Skim', description: 'Zips in sharp hovering bursts over sunny lilypad ponds — prime prey for frog snaps.' },
      { state: 'Dusk/Night Firefly Glow', description: 'Material shifts to warm bioluminescent gold at dusk/night, drifting softly over mature wetlands.' },
    ],
    beaverImpact:
      'Dense lily/cattail mats raise benthic `waterClarity` and turn your twilight beaver ponds into glowing firefly sanctuaries.',
    studio: { azimuthDeg: 42, elevationDeg: 26, zoom: 1.15, hoverHeight: 0.16, emissiveIntensity: 0.45 },
  },

  // ─── OCEAN ESTUARY ─────────────────────────────────────────────────────────
  gull: {
    id: 'gull',
    order: 14,
    name: 'Coastal Gull & Pelican',
    scientificName: 'Larus occidentalis',
    emoji: '🕊️',
    biomeGroup: 'Ocean Estuary',
    role: 'Estuary Scavenger & Plunge-Diver',
    trophicTier: 'Secondary / Tertiary Consumer',
    diet: 'Estuary baitfish, coastal shellfish, surface scraps',
    predators: 'None',
    habitatSummary: 'Open estuary skies, sea stacks & coastal spits (z = 120 to 270)',
    summary:
      'Crisp white and slate-winged seabirds wheeling endlessly over the river mouth, banking around sea stacks and riding ocean breezes above the channel buoy.',
    behaviors: [
      { state: 'Coastal Wheel', description: 'Glides in wide banking arcs over the brackish river mouth and sandy spits.' },
      { state: 'Fish Swoop', description: 'Dives smoothly toward shimmering estuary fish before climbing back into the sea breeze.' },
    ],
    beaverImpact:
      'Healthy upstream filtration keeps estuary waters clear and fish-rich where fresh snowmelt meets the sea.',
    studio: { azimuthDeg: 38, elevationDeg: 22, zoom: 1.18, hoverHeight: 0.35, pitchDeg: 6 },
  },

  seal: {
    id: 'seal',
    order: 15,
    name: 'Estuary Harbor Seal',
    scientificName: 'Phoca vitulina',
    emoji: '🦭',
    biomeGroup: 'Ocean Estuary',
    role: 'Coastal Marine Predator',
    trophicTier: 'Tertiary Consumer',
    diet: 'Estuary fish, migrating salmon',
    predators: 'Estuary orcas',
    habitatSummary: 'Sandy estuary spits & deep coastal channels (z = 132 to 245)',
    summary:
      'Speckled slate-gray harbor seals that alternate between lounging lazily on sunlit coastal sandbars and slipping gracefully into the deep blue river mouth.',
    behaviors: [
      { state: 'Sandbar Haul-Out', description: 'Rests in small social groups along coastal spits and rocky outcrops.' },
      { state: 'Estuary Swim', description: 'Porpoises smoothly through the deep brackish mouth hunting schooling fish.' },
    ],
    beaverImpact:
      'Anchors the transitional coastal food web downstream of your valley wetlands.',
    studio: { azimuthDeg: 38, elevationDeg: 18, zoom: 1.15 },
  },

  orca: {
    id: 'orca',
    order: 16,
    name: 'Estuary Orca',
    scientificName: 'Orcinus orca',
    emoji: '🐋',
    biomeGroup: 'Ocean Estuary',
    role: 'Apex Marine Bookend',
    trophicTier: 'Apex Marine Predator',
    diet: 'Pacific salmon, coastal fish, marine prey',
    predators: 'None',
    habitatSummary: 'Deepest downstream ocean basin & channel mouth (z = 145 to 285)',
    summary:
      'Towering jet-black and snow-white apex whales cruising the deepest estuary basin at the bottom of the watershed — the dramatic oceanic bookend to the alpine grizzly bears.',
    behaviors: [
      { state: 'Deep Basin Cruise', description: 'Patrols the wide estuary mouth with tall dorsal fins slicing the live water surface.' },
      { state: 'Surface Breach', description: 'Surges upward out of the deep estuary in powerful arcing breaches with splash wakes.' },
    ],
    beaverImpact:
      'Completes the Peak-to-Sea watershed story: from grizzly bears in the snowmelt peaks to breaching orcas where your river reaches the ocean.',
    studio: { azimuthDeg: 45, elevationDeg: 16, zoom: 1.18, hoverHeight: 0.35, pitchDeg: -5 },
  },
};

const BEAVER_SYNTHETIC_STATS = {
  zone: 'watershed_all',
  elevationBand: { minZ: -210, maxZ: 285 },
  baseSpeed: 6.5,
  radius: 1.1,
  palette: {
    primary: '#8B4513',
    secondary: '#A0522D',
    accent: '#2F4F4F',
    eye: '#111827',
  },
  caps: { low: 1, medium: 1, high: 1 },
};

/**
 * Returns the complete, sorted Peak-to-Sea Bestiary Catalog with live stats
 * merged directly from `SPECIES_CONFIGS` so the field manual never drifts.
 */
export function getBestiaryCatalog(): ResolvedBestiaryEntry[] {
  const entries = Object.values(BESTIARY_ENTRIES).sort((a, b) => a.order - b.order);
  return entries.map((entry) => {
    const theme = BIOME_BACKDROPS[entry.biomeGroup];
    const studioResolved: Required<StudioFramingConfig> = {
      azimuthDeg: entry.studio?.azimuthDeg ?? 38,
      elevationDeg: entry.studio?.elevationDeg ?? 18,
      zoom: entry.studio?.zoom ?? 1.16,
      hoverHeight: entry.studio?.hoverHeight ?? 0,
      pitchDeg: entry.studio?.pitchDeg ?? 0,
      backdropTop: entry.studio?.backdropTop ?? theme.top,
      backdropBottom: entry.studio?.backdropBottom ?? theme.bottom,
      emissiveIntensity: entry.studio?.emissiveIntensity ?? 0,
    };

    if (entry.id === 'beaver') {
      return {
        ...entry,
        ...BEAVER_SYNTHETIC_STATS,
        studioResolved,
      };
    }

    const cfg = SPECIES_CONFIGS[entry.id];
    return {
      ...entry,
      zone: cfg.zone,
      elevationBand: cfg.elevationBand,
      baseSpeed: cfg.baseSpeed,
      radius: cfg.radius,
      palette: cfg.palette,
      caps: cfg.caps,
      studioResolved,
    };
  });
}

export function getBestiaryEntry(id: string): ResolvedBestiaryEntry {
  const catalog = getBestiaryCatalog();
  return catalog.find((e) => e.id === id) ?? catalog[0];
}
