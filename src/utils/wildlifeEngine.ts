import { getTerrainHeight, getRiverCenter, getRiverWidth } from './terrain';
import { waterEngine } from './WaterEngine';
import { floraCache, FloraItem } from './floraCache';
import { woodEngine } from './woodEngine';
import { QualityLevel } from './qualityTier';
import {
  WILDLIFE_POOL_CAPS,
  POND_HYDROLOGY,
  FISH_STAGES,
  SPECIES_CONFIGS,
  getSpeciesCap,
} from './wildlifeConfig';

/**
 * Decoupled Wildlife Simulation Engine (Pure-TS, Zero React/Zustand dependencies)
 *
 * Manages 6 ecosystem species across the valley's full elevation gradient:
 *   1. Bears  — Mountain Top / Headwaters (`z <= -70` & upper banks/riffles)
 *   2. Orcas  — River Bottom / Deep Estuary (`z >= 140`, live water height)
 *   3. Fish   — Impounded ponds & river pools (schooling + otter prey)
 *   4. Frogs  — Lilypad sitters & arc-leapers in calm dammed water
 *   5. Turtles— Leisurely paddlers & bank baskers in calm lilypad ponds
 *   6. Otters — Social river-channel frolickers, fish hunters & playful river-hoppers
 *
 * Performance Guardrails:
 *   - All entity slots pre-allocated at construction (zero per-tick allocations).
 *   - Fixed-TPS `dt` clamped to `<= 0.05`.
 *   - Strict quality-tier entity caps.
 *   - Flat lilypad coordinate cache refreshed on interval (zero `.filter()` in hot loop).
 */

export type BearState = 'forage' | 'fish_riffle' | 'patrol';
export type OrcaState = 'cruise' | 'breach';
export type FishState = 'school' | 'dart' | 'flee' | 'jump' | 'stranded';
export type FrogState = 'rest' | 'croak' | 'leap';
export type TurtleState = 'paddle' | 'bask';
export type OtterState = 'frolic' | 'hunt' | 'eat' | 'hop' | 'slide';
export type GullState = 'glide' | 'swoop';
export type SealState = 'bask' | 'swim';
export type GoatState = 'graze' | 'hop_ledge';
export type DipperState = 'bob' | 'dive';
export type SalmonState = 'migrate' | 'leap' | 'blocked';
export type HeronState = 'wade' | 'stalk' | 'strike';
export type DuckState = 'glide' | 'dabble' | 'scatter';
export type EagleState = 'soar' | 'stoop';
export type WoodpeckerState = 'drum' | 'flit';
export type InsectState = 'dragonfly' | 'firefly';

export interface WildlifeEntity {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  roll: number;
  phase: number;
  scale: number;
  state: string;
  stateTimer: number;
  homeX: number;
  homeZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  targetIdx: number;
  groupId: number;
  cooldown: number;
  /** For arc leaps / hops */
  arcStartX: number;
  arcStartY: number;
  arcStartZ: number;
  arcProgress: number;
  arcDuration: number;
  arcHeight: number;
  /** Hydrodynamic food-web scalars (zero-GC pre-allocated) */
  energy: number;
  age: number;
  /** 0 = fry / pup / duckling / dragonfly, 1 = juvenile / firefly, 2 = adult */
  stage: number;
  /** Steering commitment & stranding timers (zero-GC pre-allocated) */
  turnBias: number;
  turnCommitTimer: number;
  strandedTimer: number;
  lowSpeedTimer: number;
}

export interface WildlifeTelemetry {
  fish: number;
  fishFry: number;
  fishAdult: number;
  frog: number;
  turtle: number;
  otter: number;
  bear: number;
  orca: number;
  gull: number;
  seal: number;
  goat: number;
  dipper: number;
  salmon: number;
  heron: number;
  duck: number;
  eagle: number;
  woodpecker: number;
  insect: number;
  fishEaten: number;
  frogsEaten: number;
  otterHops: number;
  otterSlides: number;
  fishSpawned: number;
  fishWashedOut: number;
  salmonDamLeaps: number;
  salmonBlocked: number;
  bearSalmonCaught: number;
  heronStrikes: number;
  eagleStoops: number;
  frogInsectSnaps: number;
  avgOtterEnergy: number;
  wetlandMaturity: number;
  waterClarity: number;
}

export interface WildlifeEvent {
  type: 'otter_hop' | 'orca_breach' | 'frog_leap' | 'salmon_leap' | 'eagle_stoop' | 'splash';
  x: number;
  y: number;
  z: number;
  intensity: number;
}

export interface WildlifeWorldQuery {
  getTerrainHeight: (x: number, z: number) => number;
  getRiverCenter: (z: number) => number;
  getRiverWidth: () => number;
  getWaterDepth: (x: number, z: number) => number;
  getSurfaceHeight: (x: number, z: number) => number;
  getWaterSpeedSq: (x: number, z: number) => number;
  getFlowVelocity?: (x: number, z: number) => { x: number; z: number };
  getAllFloraChunks: () => FloraItem[][];
}

const _flowFallback = { x: 0, z: 0 };

const DEFAULT_WORLD_QUERY: WildlifeWorldQuery = {
  getTerrainHeight,
  getRiverCenter,
  getRiverWidth,
  getWaterDepth: (x, z) => waterEngine.getWaterDepth(x, z),
  getSurfaceHeight: (x, z) => waterEngine.getSurfaceHeight(x, z),
  getWaterSpeedSq: (x, z) => {
    const v = waterEngine.getVelocity(x, z);
    return v.x * v.x + v.z * v.z;
  },
  getFlowVelocity: (x, z) => waterEngine.getVelocity(x, z),
  getAllFloraChunks: () => floraCache.getAllChunks(),
};

function createEmptyEntity(): WildlifeEntity {
  return {
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    phase: 0,
    scale: 1,
    state: 'idle',
    stateTimer: 0,
    homeX: 0,
    homeZ: 0,
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    targetIdx: -1,
    groupId: 0,
    cooldown: 0,
    arcStartX: 0,
    arcStartY: 0,
    arcStartZ: 0,
    arcProgress: 0,
    arcDuration: 0.6,
    arcHeight: 1.0,
    energy: 0.65,
    age: 0,
    stage: 2,
    turnBias: 0,
    turnCommitTimer: 0,
    strandedTimer: 0,
    lowSpeedTimer: 0,
  };
}

/** Deterministic fast pseudo-random generator (Mulberry32-style LCG) to avoid GC and enable reproducible tests */
function createRng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerpAngle(current: number, target: number, t: number): number {
  let diff = target - current;
  while (diff < -Math.PI) diff += Math.PI * 2;
  while (diff > Math.PI) diff -= Math.PI * 2;
  return current + diff * clamp(t, 0, 1);
}

function stepAngleCapped(current: number, target: number, maxDelta: number): number {
  let diff = target - current;
  while (diff < -Math.PI) diff += Math.PI * 2;
  while (diff > Math.PI) diff -= Math.PI * 2;
  return current + clamp(diff, -maxDelta, maxDelta);
}

function sanitizeEntity(e: WildlifeEntity) {
  if (!Number.isFinite(e.x)) e.x = e.homeX || 0;
  if (!Number.isFinite(e.y)) e.y = 0;
  if (!Number.isFinite(e.z)) e.z = e.homeZ || 0;
  if (!Number.isFinite(e.vx)) e.vx = 0;
  if (!Number.isFinite(e.vy)) e.vy = 0;
  if (!Number.isFinite(e.vz)) e.vz = 0;
  if (!Number.isFinite(e.yaw)) e.yaw = 0;
  if (!Number.isFinite(e.pitch)) e.pitch = 0;
  if (!Number.isFinite(e.roll)) e.roll = 0;
}

const MAX_CACHED_LILIES = 512;
const MAX_CACHED_CATTAILS = 256;
const MAX_CACHED_TREES = 256;
const MAX_EVENTS = 32;
const GRAVITY = 18.0;
const FAR_ZONE_SLEEP_DIST_SQ = 120 * 120; // 14,400 m²
const FISH_PROBE_X = [1.2, -1.2, 0, 0, 0.85, -0.85, 0.85, -0.85];
const FISH_PROBE_Z = [0, 0, 1.2, -1.2, 0.85, 0.85, -0.85, -0.85];

export class WildlifeEngine {
  readonly bears: WildlifeEntity[];
  readonly orcas: WildlifeEntity[];
  readonly fish: WildlifeEntity[];
  readonly frogs: WildlifeEntity[];
  readonly turtles: WildlifeEntity[];
  readonly otters: WildlifeEntity[];
  readonly gulls: WildlifeEntity[];
  readonly seals: WildlifeEntity[];
  readonly goats: WildlifeEntity[];
  readonly dippers: WildlifeEntity[];
  readonly salmon: WildlifeEntity[];
  readonly herons: WildlifeEntity[];
  readonly ducks: WildlifeEntity[];
  readonly eagles: WildlifeEntity[];
  readonly woodpeckers: WildlifeEntity[];
  readonly insects: WildlifeEntity[];

  // Flat pre-allocated flora coordinate caches [x0, y0, z0, ...] (zero per-tick allocations)
  private readonly lilyCoords = new Float32Array(MAX_CACHED_LILIES * 3);
  private lilyCount = 0;
  private readonly cattailCoords = new Float32Array(MAX_CACHED_CATTAILS * 3);
  private cattailCount = 0;
  private readonly treeCoords = new Float32Array(MAX_CACHED_TREES * 3);
  private readonly treeScales = new Float32Array(MAX_CACHED_TREES);
  private treeCount = 0;
  private lilyRefreshTimer = 0;

  // Pre-allocated event ring buffer (zero GC per tick)
  private readonly eventBuffer: WildlifeEvent[];
  private readonly eventView: { items: WildlifeEvent[]; count: number };
  private eventCount = 0;

  private rng = createRng(133742);
  private world: WildlifeWorldQuery;
  private initialized = false;
  private simQuality: QualityLevel = 'high';
  private simTime = 0;
  private timeOfDay = 0.25;
  private tickCount = 0;

  // Telemetry & stats (read-only by tests / overlays)
  renderStamp = 0;
  lastTickMs = 0;
  fishEatenCount = 0;
  frogsEatenCount = 0;
  fishJumpCount = 0;
  fishSpawnedCount = 0;
  fishWashedOutCount = 0;
  otterHopCount = 0;
  otterSlidesCount = 0;
  orcaBreachCount = 0;
  frogLeapCount = 0;
  salmonDamLeapsCount = 0;
  salmonBlockedCount = 0;
  bearSalmonCaughtCount = 0;
  heronStrikesCount = 0;
  eagleStoopsCount = 0;
  frogInsectSnapsCount = 0;
  private cachedAdultFishCount = 0;
  private cachedActiveFishCount = 0;
  private otterRecolonizeTimer = 0;
  private readonly telemetrySnapshot: WildlifeTelemetry = {
    fish: 0,
    fishFry: 0,
    fishAdult: 0,
    frog: 0,
    turtle: 0,
    otter: 0,
    bear: 0,
    orca: 0,
    gull: 0,
    seal: 0,
    goat: 0,
    dipper: 0,
    salmon: 0,
    heron: 0,
    duck: 0,
    eagle: 0,
    woodpecker: 0,
    insect: 0,
    fishEaten: 0,
    frogsEaten: 0,
    otterHops: 0,
    otterSlides: 0,
    fishSpawned: 0,
    fishWashedOut: 0,
    salmonDamLeaps: 0,
    salmonBlocked: 0,
    bearSalmonCaught: 0,
    heronStrikes: 0,
    eagleStoops: 0,
    frogInsectSnaps: 0,
    avgOtterEnergy: 0,
    wetlandMaturity: 0,
    waterClarity: 0,
  };

  constructor(worldQuery: WildlifeWorldQuery = DEFAULT_WORLD_QUERY) {
    this.world = worldQuery;
    this.bears = Array.from({ length: WILDLIFE_POOL_CAPS.bear }, createEmptyEntity);
    this.orcas = Array.from({ length: WILDLIFE_POOL_CAPS.orca }, createEmptyEntity);
    this.fish = Array.from({ length: WILDLIFE_POOL_CAPS.fish }, createEmptyEntity);
    this.frogs = Array.from({ length: WILDLIFE_POOL_CAPS.frog }, createEmptyEntity);
    this.turtles = Array.from({ length: WILDLIFE_POOL_CAPS.turtle }, createEmptyEntity);
    this.otters = Array.from({ length: WILDLIFE_POOL_CAPS.otter }, createEmptyEntity);
    this.gulls = Array.from({ length: WILDLIFE_POOL_CAPS.gull }, createEmptyEntity);
    this.seals = Array.from({ length: WILDLIFE_POOL_CAPS.seal }, createEmptyEntity);
    this.goats = Array.from({ length: WILDLIFE_POOL_CAPS.goat }, createEmptyEntity);
    this.dippers = Array.from({ length: WILDLIFE_POOL_CAPS.dipper }, createEmptyEntity);
    this.salmon = Array.from({ length: WILDLIFE_POOL_CAPS.salmon }, createEmptyEntity);
    this.herons = Array.from({ length: WILDLIFE_POOL_CAPS.heron }, createEmptyEntity);
    this.ducks = Array.from({ length: WILDLIFE_POOL_CAPS.duck }, createEmptyEntity);
    this.eagles = Array.from({ length: WILDLIFE_POOL_CAPS.eagle }, createEmptyEntity);
    this.woodpeckers = Array.from({ length: WILDLIFE_POOL_CAPS.woodpecker }, createEmptyEntity);
    this.insects = Array.from({ length: WILDLIFE_POOL_CAPS.insect }, createEmptyEntity);
    this.eventBuffer = Array.from({ length: MAX_EVENTS }, () => ({
      type: 'splash',
      x: 0,
      y: 0,
      z: 0,
      intensity: 0,
    }));
    this.eventView = { items: this.eventBuffer, count: 0 };
  }

  setWorldQuery(query: WildlifeWorldQuery) {
    this.world = query;
  }

  setSimQuality(quality: QualityLevel) {
    this.simQuality = quality;
  }

  setTimeOfDay(tod: number) {
    this.timeOfDay = Number.isFinite(tod) ? ((tod % 1) + 1) % 1 : 0.25;
  }

  isDuskOrNight(): boolean {
    return this.timeOfDay >= 0.72 || this.timeOfDay < 0.04;
  }

  reset(seed = 133742) {
    this.rng = createRng(seed);
    this.initialized = false;
    this.simTime = 0;
    this.tickCount = 0;
    this.lilyCount = 0;
    this.cattailCount = 0;
    this.treeCount = 0;
    this.lilyRefreshTimer = 0;
    this.eventCount = 0;
    this.fishEatenCount = 0;
    this.frogsEatenCount = 0;
    this.fishJumpCount = 0;
    this.fishSpawnedCount = 0;
    this.fishWashedOutCount = 0;
    this.otterHopCount = 0;
    this.otterSlidesCount = 0;
    this.orcaBreachCount = 0;
    this.frogLeapCount = 0;
    this.salmonDamLeapsCount = 0;
    this.salmonBlockedCount = 0;
    this.bearSalmonCaughtCount = 0;
    this.heronStrikesCount = 0;
    this.eagleStoopsCount = 0;
    this.frogInsectSnapsCount = 0;
    this.cachedAdultFishCount = 0;
    this.cachedActiveFishCount = 0;
    this.otterRecolonizeTimer = 0;
    const pools = [
      this.bears,
      this.orcas,
      this.fish,
      this.frogs,
      this.turtles,
      this.otters,
      this.gulls,
      this.seals,
      this.goats,
      this.dippers,
      this.salmon,
      this.herons,
      this.ducks,
      this.eagles,
      this.woodpeckers,
      this.insects,
    ];
    for (let p = 0; p < pools.length; p++) {
      const arr = pools[p];
      for (let i = 0; i < arr.length; i++) {
        arr[i].active = false;
      }
    }
    this.renderStamp++;
  }

  /** Reusable zero-allocation telemetry snapshot for HUDs & /npc-sim. */
  getTelemetry(): WildlifeTelemetry {
    let fish = 0, fishFry = 0, fishAdult = 0;
    for (let i = 0; i < this.fish.length; i++) {
      const f = this.fish[i];
      if (!f.active) continue;
      fish++;
      if (f.stage === 0) fishFry++;
      else if (f.stage >= 2) fishAdult++;
    }
    let frog = 0;
    for (let i = 0; i < this.frogs.length; i++) if (this.frogs[i].active) frog++;
    let turtle = 0;
    for (let i = 0; i < this.turtles.length; i++) if (this.turtles[i].active) turtle++;
    let otter = 0, otterEnergySum = 0;
    for (let i = 0; i < this.otters.length; i++) {
      const o = this.otters[i];
      if (!o.active) continue;
      otter++;
      otterEnergySum += o.energy;
    }
    let bear = 0;
    for (let i = 0; i < this.bears.length; i++) if (this.bears[i].active) bear++;
    let orca = 0;
    for (let i = 0; i < this.orcas.length; i++) if (this.orcas[i].active) orca++;
    let gull = 0;
    for (let i = 0; i < this.gulls.length; i++) if (this.gulls[i].active) gull++;
    let seal = 0;
    for (let i = 0; i < this.seals.length; i++) if (this.seals[i].active) seal++;
    let goat = 0;
    for (let i = 0; i < this.goats.length; i++) if (this.goats[i].active) goat++;
    let dipper = 0;
    for (let i = 0; i < this.dippers.length; i++) if (this.dippers[i].active) dipper++;
    let salmon = 0, salmonBlocked = 0;
    for (let i = 0; i < this.salmon.length; i++) {
      const s = this.salmon[i];
      if (!s.active) continue;
      salmon++;
      if (s.state === 'blocked') salmonBlocked++;
    }
    let heron = 0;
    for (let i = 0; i < this.herons.length; i++) if (this.herons[i].active) heron++;
    let duck = 0;
    for (let i = 0; i < this.ducks.length; i++) if (this.ducks[i].active) duck++;
    let eagle = 0;
    for (let i = 0; i < this.eagles.length; i++) if (this.eagles[i].active) eagle++;
    let woodpecker = 0;
    for (let i = 0; i < this.woodpeckers.length; i++) if (this.woodpeckers[i].active) woodpecker++;
    let insect = 0;
    for (let i = 0; i < this.insects.length; i++) if (this.insects[i].active) insect++;

    const avgOtterEnergy = otter > 0 ? Math.round((otterEnergySum / otter) * 100) / 100 : 0;
    const rawMaturity =
      fishAdult * 1.2 +
      fishFry * 0.8 +
      frog * 1.6 +
      turtle * 2.4 +
      duck * 1.4 +
      heron * 2.8 +
      otter * 3.2 * Math.max(0.25, avgOtterEnergy);
    const wetlandMaturity = Math.round(clamp(rawMaturity, 0, 100));
    // Benthic mussel/crayfish filtration proxy: rises with calm wetland maturity & aquatic vegetation
    const waterClarity = Math.round(
      clamp(35 + wetlandMaturity * 0.45 + Math.min(20, (this.lilyCount + this.cattailCount) * 0.6), 0, 100)
    );

    const snap = this.telemetrySnapshot;
    snap.fish = fish;
    snap.fishFry = fishFry;
    snap.fishAdult = fishAdult;
    snap.frog = frog;
    snap.turtle = turtle;
    snap.otter = otter;
    snap.bear = bear;
    snap.orca = orca;
    snap.gull = gull;
    snap.seal = seal;
    snap.goat = goat;
    snap.dipper = dipper;
    snap.salmon = salmon;
    snap.heron = heron;
    snap.duck = duck;
    snap.eagle = eagle;
    snap.woodpecker = woodpecker;
    snap.insect = insect;
    snap.fishEaten = this.fishEatenCount;
    snap.frogsEaten = this.frogsEatenCount;
    snap.otterHops = this.otterHopCount;
    snap.otterSlides = this.otterSlidesCount;
    snap.fishSpawned = this.fishSpawnedCount;
    snap.fishWashedOut = this.fishWashedOutCount;
    snap.salmonDamLeaps = this.salmonDamLeapsCount;
    snap.salmonBlocked = salmonBlocked;
    snap.bearSalmonCaught = this.bearSalmonCaughtCount;
    snap.heronStrikes = this.heronStrikesCount;
    snap.eagleStoops = this.eagleStoopsCount;
    snap.frogInsectSnaps = this.frogInsectSnapsCount;
    snap.avgOtterEnergy = avgOtterEnergy;
    snap.wetlandMaturity = wetlandMaturity;
    snap.waterClarity = waterClarity;
    return snap;
  }

  /** Zero-GC flow velocity lookup with downstream +Z fallback for mock worlds. */
  private getFlow(x: number, z: number): { x: number; z: number } {
    if (this.world.getFlowVelocity) {
      return this.world.getFlowVelocity(x, z);
    }
    const sq = this.world.getWaterSpeedSq(x, z);
    _flowFallback.x = 0;
    _flowFallback.z = sq > 0 ? Math.sqrt(sq) : 0;
    return _flowFallback;
  }

  /** Drain events emitted since last drain (zero allocation, caller iterates [0..count-1]). */
  getEvents(): { items: WildlifeEvent[]; count: number } {
    this.eventView.count = this.eventCount;
    return this.eventView;
  }

  clearEvents() {
    this.eventCount = 0;
  }

  private pushEvent(type: WildlifeEvent['type'], x: number, y: number, z: number, intensity: number) {
    if (this.eventCount >= MAX_EVENTS) return;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    const ev = this.eventBuffer[this.eventCount++];
    ev.type = type;
    ev.x = x;
    ev.y = y;
    ev.z = z;
    ev.intensity = intensity;
  }

  /** Public helper so external systems (e.g. Osprey swoop skim) can emit a live splash ring. */
  public emitSplash(x: number, z: number, intensity = 0.85) {
    this.emitWaterSplash('splash', x, z, intensity, 0.05, true);
  }

  /**
   * Emit a water-surface splash event strictly at live water height.
   * Suppresses splashes on dry ground or below `minDepth`.
   */
  private emitWaterSplash(
    type: WildlifeEvent['type'],
    x: number,
    z: number,
    intensity: number,
    minDepth = 0.05,
    allowEstuaryFallback = false
  ) {
    const depth = this.world.getWaterDepth(x, z);
    const waterY = this.getLiveWaterHeight(x, z);
    if (depth < minDepth) {
      if (!allowEstuaryFallback) return;
      const terrainY = this.world.getTerrainHeight(x, z);
      if (z < POND_HYDROLOGY.estuaryMinZ || terrainY >= -15 || terrainY >= waterY - 0.5) return;
    }
    this.pushEvent(type, x, waterY, z, intensity);
  }

  /** Estimate water surface height with live waterEngine + graceful fallback outside active grid. */
  getLiveWaterHeight(x: number, z: number): number {
    const liveH = this.world.getSurfaceHeight(x, z);
    if (liveH > -50) return liveH;

    // Fallback when entity is outside the active waterEngine window around the player
    const riverX = this.world.getRiverCenter(z);
    const rw = this.world.getRiverWidth();
    if (z >= POND_HYDROLOGY.estuaryMinZ) {
      // Deep estuary basin water surface: matches WaterEngine SEA_LEVEL (-15) seamlessly
      const SEA_LEVEL = -15;
      const centerBed = this.world.getTerrainHeight(riverX, z);
      return centerBed < SEA_LEVEL ? SEA_LEVEL : centerBed + POND_HYDROLOGY.estuaryWaterDepth;
    }
    const bankH = this.world.getTerrainHeight(riverX + rw, z);
    return bankH - 0.35;
  }

  /** Refresh cached lilypad, cattail, and tree positions into flat Float32Arrays (zero heap churn). */
  refreshLilyCache() {
    let lCount = 0;
    let cCount = 0;
    let tCount = 0;
    const chunks = this.world.getAllFloraChunks();
    for (let c = 0; c < chunks.length; c++) {
      const items = chunks[c];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type === 'lily' && lCount < MAX_CACHED_LILIES) {
          const base = lCount * 3;
          this.lilyCoords[base] = item.position[0];
          this.lilyCoords[base + 1] = item.position[1];
          this.lilyCoords[base + 2] = item.position[2];
          lCount++;
        } else if (item.type === 'cattail' && cCount < MAX_CACHED_CATTAILS) {
          const base = cCount * 3;
          this.cattailCoords[base] = item.position[0];
          this.cattailCoords[base + 1] = item.position[1];
          this.cattailCoords[base + 2] = item.position[2];
          cCount++;
        } else if ((item.type === 'big' || item.type === 'small') && tCount < MAX_CACHED_TREES) {
          // Exclude felled/stumped trees so woodpeckers never drum on missing trunks
          if (woodEngine.getSticks(item.id, item.type === 'big') <= 0) continue;
          const base = tCount * 3;
          this.treeCoords[base] = item.position[0];
          this.treeCoords[base + 1] = item.position[1];
          this.treeCoords[base + 2] = item.position[2];
          this.treeScales[tCount] = item.type === 'big' ? 2.8 : 1.0;
          tCount++;
        }
      }
    }
    this.lilyCount = lCount;
    this.cattailCount = cCount;
    this.treeCount = tCount;
  }

  getCachedLilyCount(): number {
    return this.lilyCount;
  }

  /** Initial deterministic population across all 4 elevation/hydrology zones. */
  ensureInitialized(playerX: number, playerZ: number) {
    if (this.initialized) return;
    this.initialized = true;
    this.refreshLilyCache();
    this.spawnInitialBears();
    this.spawnInitialGoats();
    this.spawnInitialDippers();
    this.spawnInitialOrcas();
    this.spawnInitialGulls();
    this.spawnInitialSeals();
    this.spawnInitialSalmon();
    this.spawnInitialEagles();
    this.spawnInitialWoodpeckers();
    this.spawnInitialOtters(playerX, playerZ);
    this.spawnInitialFish(playerX, playerZ);
    this.spawnInitialPondLife(playerX, playerZ);
  }

  private spawnBearSlot(i: number) {
    const rw = this.world.getRiverWidth();
    const zAnchors = [-92, -118, -146, -172, -196];
    const e = this.bears[i];
    const z = zAnchors[i % zAnchors.length] + (this.rng() - 0.5) * 14;
    const riverX = this.world.getRiverCenter(z);
    const side = i % 2 === 0 ? 1 : -1;
    const bankOffset = rw + 3.5 + this.rng() * 8;
    const x = riverX + side * bankOffset;
    const y = this.world.getTerrainHeight(x, z);

    e.active = true;
    e.x = x;
    e.y = y;
    e.z = z;
    e.homeX = x;
    e.homeZ = z;
    e.targetX = x;
    e.targetZ = z;
    e.vx = 0;
    e.vy = 0;
    e.vz = 0;
    e.yaw = this.rng() * Math.PI * 2;
    e.pitch = 0;
    e.roll = 0;
    e.phase = this.rng() * Math.PI * 2;
    e.scale = 0.92 + this.rng() * 0.22;
    e.state = i % 2 === 0 ? 'fish_riffle' : 'forage';
    e.stateTimer = 2 + this.rng() * 4;
    e.cooldown = 0;
  }

  private spawnInitialBears() {
    const cap = getSpeciesCap('bear', this.simQuality);
    for (let i = 0; i < cap; i++) {
      this.spawnBearSlot(i);
    }
  }

  /** Clamp an estuary X coordinate toward the deep channel for initial spawn placement. */
  private clampEstuarySafeX(candX: number, z: number, waterY: number): number {
    const riverX = this.world.getRiverCenter(z);
    let x = candX;
    for (let step = 0; step < 5; step++) {
      if (this.world.getTerrainHeight(x, z) <= waterY - 2.6) return x;
      x = riverX + (x - riverX) * 0.5;
    }
    return riverX;
  }

  private spawnOrcaSlot(i: number) {
    const zAnchors = [158, 178, 198, 212];
    const e = this.orcas[i];
    const z = zAnchors[i % zAnchors.length] + (this.rng() - 0.5) * 12;
    const riverX = this.world.getRiverCenter(z);
    const rawX = riverX + (this.rng() - 0.5) * 20;
    const waterY = this.getLiveWaterHeight(riverX, z);
    const x = this.clampEstuarySafeX(rawX, z, waterY);

    e.active = true;
    e.x = x;
    e.y = waterY - 0.2;
    e.z = z;
    e.homeX = riverX;
    e.homeZ = z;
    e.targetX = this.clampEstuarySafeX(x + 12, z + 8, waterY);
    e.targetZ = z + 8;
    e.vx = 0;
    e.vy = 0;
    e.vz = 0;
    e.yaw = this.rng() * Math.PI * 2;
    e.pitch = 0;
    e.roll = 0;
    e.phase = this.rng() * Math.PI * 2;
    e.scale = 0.9 + this.rng() * 0.25;
    e.state = 'cruise';
    e.stateTimer = 4 + this.rng() * 6;
    e.cooldown = 3 + this.rng() * 5;
    e.groupId = i < 2 ? 0 : 1;
  }

  private spawnInitialOrcas() {
    const cap = getSpeciesCap('orca', this.simQuality);
    for (let i = 0; i < cap; i++) {
      this.spawnOrcaSlot(i);
    }
  }

  private spawnGullSlot(i: number) {
    const zAnchors = [132, 150, 168, 186, 204, 222, 240, 145, 175, 212];
    const e = this.gulls[i];
    const z = zAnchors[i % zAnchors.length] + (this.rng() - 0.5) * 16;
    const riverX = this.world.getRiverCenter(z);
    const x = riverX + (this.rng() - 0.5) * 44;
    const baseY = -15 + 9 + (i % 5) * 2.2;

    e.active = true;
    e.x = x;
    e.y = baseY;
    e.z = z;
    e.homeX = riverX + (this.rng() - 0.5) * 16;
    e.homeZ = z;
    e.targetX = x;
    e.targetY = baseY;
    e.targetZ = z;
    e.vx = 0;
    e.vy = 0;
    e.vz = 0;
    e.yaw = this.rng() * Math.PI * 2;
    e.pitch = 0;
    e.roll = 0;
    e.phase = this.rng() * Math.PI * 2;
    e.scale = 0.85 + this.rng() * 0.3;
    e.state = 'glide';
    e.stateTimer = 4 + this.rng() * 6;
    e.cooldown = 5 + this.rng() * 8;
  }

  private spawnInitialGulls() {
    const cap = getSpeciesCap('gull', this.simQuality);
    for (let i = 0; i < cap; i++) {
      this.spawnGullSlot(i);
    }
  }

  private spawnSealSlot(i: number) {
    const zAnchors = [138, 152, 166, 180, 196, 212, 228];
    const e = this.seals[i];
    const z = zAnchors[i % zAnchors.length] + (this.rng() - 0.5) * 10;
    const riverX = this.world.getRiverCenter(z);
    const side = i % 2 === 0 ? 1 : -1;
    // Place on shallow sandy spit / coastal bank near estuary edge
    const x = riverX + side * (11 + this.rng() * 10);
    const waterY = this.getLiveWaterHeight(riverX, z);
    const ty = this.world.getTerrainHeight(x, z);

    e.active = true;
    e.x = x;
    e.y = Math.max(ty + 0.15, waterY - 0.15);
    e.z = z;
    e.homeX = x;
    e.homeZ = z;
    e.targetX = riverX;
    e.targetZ = z + 6;
    e.vx = 0;
    e.vy = 0;
    e.vz = 0;
    e.yaw = this.rng() * Math.PI * 2;
    e.pitch = 0;
    e.roll = 0;
    e.phase = this.rng() * Math.PI * 2;
    e.scale = 0.88 + this.rng() * 0.24;
    e.state = ty >= waterY - 0.4 ? 'bask' : 'swim';
    e.stateTimer = 5 + this.rng() * 7;
    e.cooldown = 2 + this.rng() * 4;
  }

  private spawnInitialSeals() {
    const cap = getSpeciesCap('seal', this.simQuality);
    for (let i = 0; i < cap; i++) {
      this.spawnSealSlot(i);
    }
  }

  private spawnOtterSlot(i: number, playerZ: number) {
    const rw = this.world.getRiverWidth();
    const groupZCenters = [
      clamp(playerZ - 14, -55, 110),
      clamp(playerZ + 22, -45, 118),
      clamp(playerZ + 56, -35, 124),
    ];
    const e = this.otters[i];
    const groupId = i % groupZCenters.length;
    const gz = groupZCenters[groupId];
    const z = clamp(gz + (this.rng() - 0.5) * 10, -64, 128);
    const riverX = this.world.getRiverCenter(z);
    const x = riverX + (this.rng() - 0.5) * (rw * 1.1);
    const waterY = this.getLiveWaterHeight(x, z);
    const terrainY = this.world.getTerrainHeight(x, z);

    e.active = true;
    e.x = x;
    e.y = Math.max(terrainY + 0.25, waterY);
    e.z = z;
    e.homeX = riverX;
    e.homeZ = gz;
    e.targetX = x;
    e.targetZ = z;
    e.vx = 0;
    e.vy = 0;
    e.vz = 0;
    e.yaw = this.rng() * Math.PI * 2;
    e.pitch = 0;
    e.roll = 0;
    e.phase = this.rng() * Math.PI * 2;
    e.scale = 0.9 + this.rng() * 0.18;
    e.state = 'frolic';
    e.stateTimer = 2 + this.rng() * 3;
    e.groupId = groupId;
    e.targetIdx = -1;
    e.cooldown = 1.5 + this.rng() * 3.0;
    e.energy = 0.65;
    e.age = 0;
    e.stage = 2;
  }

  private spawnInitialOtters(_playerX: number, playerZ: number) {
    const cap = getSpeciesCap('otter', this.simQuality);
    // Start with a modest pack (half of tier cap, min 2) so populations dynamically grow or decline with prey
    const initialCount = Math.min(cap, Math.max(2, Math.floor(cap * 0.5)));
    for (let i = 0; i < initialCount; i++) {
      this.spawnOtterSlot(i, playerZ);
    }
  }

  private spawnInitialFish(_playerX: number, playerZ: number) {
    const cap = getSpeciesCap('fish', this.simQuality);
    const rw = this.world.getRiverWidth();
    const initialCount = Math.min(cap, Math.max(10, Math.floor(cap * 0.55)));
    for (let i = 0; i < initialCount; i++) {
      // Balanced starting cohort of fry, juveniles, and adults
      const stage = i % 3 === 0 ? 2 : i % 3 === 1 ? 1 : 0;
      this.spawnOneFish(i, playerZ, rw, stage);
    }
  }

  private spawnOneFish(slot: number, anchorZ: number, rw: number, stage: number = 2, fixedX?: number, fixedZ?: number) {
    const e = this.fish[slot];
    let x = fixedX ?? 0;
    let z = fixedZ ?? 0;

    if (fixedX === undefined || fixedZ === undefined) {
      // Try up to 4 candidate spots to ensure fish spawn in water >= fishMinDepth
      for (let attempt = 0; attempt < 4; attempt++) {
        if (this.lilyCount > 0 && this.rng() < 0.65) {
          const li = Math.floor(this.rng() * this.lilyCount) * 3;
          x = this.lilyCoords[li] + (this.rng() - 0.5) * 4.5;
          z = clamp(this.lilyCoords[li + 2] + (this.rng() - 0.5) * 4.5, -72, 140);
        } else {
          z = clamp(anchorZ + (this.rng() - 0.5) * 70, -70, 130);
          const riverX = this.world.getRiverCenter(z);
          x = riverX + (this.rng() - 0.5) * (rw * 1.1);
        }
        if (this.world.getWaterDepth(x, z) >= POND_HYDROLOGY.fishMinDepth) break;
      }
    }

    const waterY = this.getLiveWaterHeight(x, z);
    const terrainY = this.world.getTerrainHeight(x, z);
    const y = Math.max(terrainY + 0.2, waterY - 0.35);
    const sIdx = stage < 1 ? 0 : stage < 2 ? 1 : 2;

    e.active = true;
    e.x = x;
    e.y = y;
    e.z = z;
    e.homeX = x;
    e.homeZ = z;
    e.vx = (this.rng() - 0.5) * 1.2;
    e.vy = 0;
    e.vz = (this.rng() - 0.5) * 1.2;
    e.yaw = Math.atan2(e.vx, e.vz);
    e.pitch = 0;
    e.roll = 0;
    e.phase = this.rng() * Math.PI * 2;
    e.stage = sIdx;
    e.age = sIdx === 0 ? 0 : sIdx === 1 ? FISH_STAGES.fryToJuvAge : FISH_STAGES.juvToAdultAge;
    e.scale = FISH_STAGES.scale[sIdx] * (0.95 + this.rng() * 0.1);
    e.energy = 0.7;
    e.state = 'school';
    e.stateTimer = 1.5 + this.rng() * 3.0;
    e.groupId = slot % 4;
    e.cooldown = 0;
  }

  private spawnInitialPondLife(_playerX: number, playerZ: number) {
    this.tryPopulatePondSpecies(playerZ, true);
  }

  /**
   * Tie frogs and turtles directly to calm water (`speed < 1.5`, `depth >= 0.5`)
   * and `'lily'` density in `floraCache`, rewarding beaver dam ponds.
   */
  private tryPopulatePondSpecies(playerZ: number, initialBurst: boolean) {
    const frogCap = getSpeciesCap('frog', this.simQuality);
    const turtleCap = getSpeciesCap('turtle', this.simQuality);

    // Target counts scale with lilypad count so dammed ponds visibly flourish
    const targetFrogs = Math.min(frogCap, this.lilyCount > 0 ? Math.max(2, Math.min(frogCap, this.lilyCount)) : 0);
    const targetTurtles = Math.min(turtleCap, this.lilyCount >= 2 ? Math.max(1, Math.min(turtleCap, Math.ceil(this.lilyCount * 0.45))) : 0);

    // Spawn frogs onto calm lilypads
    let activeFrogs = 0;
    for (let i = 0; i < frogCap; i++) if (this.frogs[i].active) activeFrogs++;

    if (activeFrogs < targetFrogs && this.lilyCount > 0) {
      // Gradual recruitment after initial burst so calm ponds grow organically
      const toSpawn = initialBurst ? Math.min(targetFrogs - activeFrogs, Math.max(2, Math.ceil(targetFrogs * 0.4))) : 1;
      let spawned = 0;
      for (let i = 0; i < frogCap && spawned < toSpawn; i++) {
        if (this.frogs[i].active) continue;
        // Try up to 6 lilypads to enforce 1 frog per lilypad (no stacking!)
        let chosenIdx = -1;
        let lx = 0;
        let lz = 0;
        for (let attempt = 0; attempt < 6; attempt++) {
          const candIdx = Math.floor(this.rng() * this.lilyCount);
          const cx = this.lilyCoords[candIdx * 3];
          const cz = this.lilyCoords[candIdx * 3 + 2];
          if (cz < SPECIES_CONFIGS.frog.elevationBand.minZ || cz > SPECIES_CONFIGS.frog.elevationBand.maxZ) continue;
          const depth = this.world.getWaterDepth(cx, cz);
          const speedSq = this.world.getWaterSpeedSq(cx, cz);
          if (depth < POND_HYDROLOGY.calmDepthMin || speedSq >= POND_HYDROLOGY.calmSpeedMax * POND_HYDROLOGY.calmSpeedMax) continue;
          if (this.isLilyOccupied(cx, cz, i)) continue;
          chosenIdx = candIdx;
          lx = cx;
          lz = cz;
          break;
        }
        if (chosenIdx < 0) continue;

        const waterY = this.getLiveWaterHeight(lx, lz);
        const e = this.frogs[i];
        e.active = true;
        e.x = lx;
        e.y = waterY + 0.08;
        e.z = lz;
        e.homeX = lx;
        e.homeZ = lz;
        e.vx = 0;
        e.vy = 0;
        e.vz = 0;
        e.yaw = this.rng() * Math.PI * 2;
        e.pitch = 0;
        e.roll = 0;
        e.phase = this.rng() * Math.PI * 2;
        e.scale = 0.85 + this.rng() * 0.3;
        e.state = 'rest';
        e.stateTimer = 2 + this.rng() * 5;
        e.targetIdx = chosenIdx;
        e.cooldown = 1 + this.rng() * 3;
        spawned++;
      }
    }

    // Spawn turtles in calm lilypad-covered ponds
    let activeTurtles = 0;
    for (let i = 0; i < turtleCap; i++) if (this.turtles[i].active) activeTurtles++;

    if (activeTurtles < targetTurtles && this.lilyCount > 0) {
      const toSpawn = initialBurst ? Math.min(targetTurtles - activeTurtles, Math.max(1, Math.ceil(targetTurtles * 0.4))) : 1;
      let spawned = 0;
      for (let i = 0; i < turtleCap && spawned < toSpawn; i++) {
        if (this.turtles[i].active) continue;
        const lilyIdx = Math.floor(this.rng() * this.lilyCount);
        const lx = this.lilyCoords[lilyIdx * 3] + (this.rng() - 0.5) * 3.5;
        const lz = clamp(
          this.lilyCoords[lilyIdx * 3 + 2] + (this.rng() - 0.5) * 3.5,
          SPECIES_CONFIGS.turtle.elevationBand.minZ,
          SPECIES_CONFIGS.turtle.elevationBand.maxZ
        );

        const depth = this.world.getWaterDepth(lx, lz);
        const speedSq = this.world.getWaterSpeedSq(lx, lz);
        if (depth < POND_HYDROLOGY.calmDepthMin || speedSq >= POND_HYDROLOGY.calmSpeedMax * POND_HYDROLOGY.calmSpeedMax) {
          continue;
        }

        const waterY = this.getLiveWaterHeight(lx, lz);
        const e = this.turtles[i];
        e.active = true;
        e.x = lx;
        e.y = waterY - 0.05;
        e.z = lz;
        e.homeX = lx;
        e.homeZ = lz;
        e.targetX = lx + (this.rng() - 0.5) * 6;
        e.targetZ = lz + (this.rng() - 0.5) * 6;
        e.vx = 0;
        e.vy = 0;
        e.vz = 0;
        e.yaw = this.rng() * Math.PI * 2;
        e.pitch = 0;
        e.roll = 0;
        e.phase = this.rng() * Math.PI * 2;
        e.age = 0;
        e.scale = 0.7 + this.rng() * 0.1; // grows 0.7 -> 1.1 in deep calm ponds
        e.state = 'paddle';
        e.stateTimer = 4 + this.rng() * 5;
        e.cooldown = 0;
        spawned++;
      }
    }

    // Nursery fish spawning: mature adults (stage === 2) in calm sheltered water spawn fry (stage = 0)
    const fishCap = getSpeciesCap('fish', this.simQuality);
    let activeFish = 0;
    let activeFry = 0;
    let oldestAdultIdx = -1;
    let oldestAdultAge = -1;
    for (let i = 0; i < fishCap; i++) {
      const f = this.fish[i];
      if (!f.active) continue;
      activeFish++;
      if (f.stage === 0) activeFry++;
      else if (f.stage >= 2 && f.age > oldestAdultAge) {
        oldestAdultAge = f.age;
        oldestAdultIdx = i;
      }
    }

    // Gentle nursery turnover at cap: keep mixed-age fry visibly present in thriving lilypad ponds
    if (activeFish >= fishCap && activeFry === 0 && this.lilyCount >= 2 && oldestAdultIdx >= 0 && oldestAdultAge > 45) {
      this.fish[oldestAdultIdx].active = false;
      activeFish--;
    }

    if (activeFish < fishCap) {
      const rw = this.world.getRiverWidth();
      // Up to 2 fry spawned per 1.5s cycle from calm-water adults (bonus when lilypads are present)
      let fryBudget = this.lilyCount >= 3 ? 2 : 1;
      for (let a = 0; a < fishCap && fryBudget > 0; a++) {
        const adult = this.fish[a];
        if (!adult.active || adult.stage < 2 || adult.state === 'stranded') continue;
        const aDepth = this.world.getWaterDepth(adult.x, adult.z);
        const aSpeedSq = this.world.getWaterSpeedSq(adult.x, adult.z);
        if (aDepth < 0.4 || aSpeedSq >= 1.44) continue;
        // Higher spawn chance when pond has lilypad shelter
        const spawnProb = this.lilyCount > 0 ? 0.55 : 0.25;
        if (this.rng() > spawnProb) continue;

        for (let s = 0; s < fishCap; s++) {
          if (!this.fish[s].active) {
            let fx = adult.x + (this.rng() - 0.5) * 2.4;
            let fz = clamp(adult.z + (this.rng() - 0.5) * 2.4, -72, 134);
            if (this.world.getWaterDepth(fx, fz) < POND_HYDROLOGY.fishMinDepth) {
              fx = adult.x;
              fz = adult.z;
            }
            this.spawnOneFish(s, playerZ, rw, 0, fx, fz);
            this.fishSpawnedCount++;
            activeFish++;
            fryBudget--;
            break;
          }
        }
      }

      // Tiny watershed immigration floor: if reach is nearly barren (< 4 fish), allow 1-2 adult migrants
      if (activeFish < 4) {
        let migrants = Math.min(2, 4 - activeFish);
        for (let s = 0; s < fishCap && migrants > 0; s++) {
          if (!this.fish[s].active) {
            this.spawnOneFish(s, playerZ, rw, 2);
            activeFish++;
            migrants--;
          }
        }
      }
    }

    // Populate wetland-dependent species (herons on cattails, duck families & insects on calm lily ponds)
    this.tryPopulateWetlandCast(playerZ, initialBurst);
  }

  /**
   * Main fixed-TPS simulation tick.
   * Clamps `dt <= 0.05` and enforces strict per-species caps.
   */
  tick(playerX: number, playerY: number, playerZ: number, rawDt: number) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const px = Number.isFinite(playerX) ? playerX : 0;
    const pz = Number.isFinite(playerZ) ? playerZ : 0;
    const safeRawDt = Number.isFinite(rawDt) ? rawDt : 1 / 30;
    const dt = Math.min(Math.max(safeRawDt, 0.001), 0.05);
    this.simTime += dt;
    this.tickCount++;

    this.ensureInitialized(px, pz);

    // Periodically refresh flora caches & pond population (every 1.5s)
    this.lilyRefreshTimer += dt;
    if (this.lilyRefreshTimer >= 1.5) {
      this.lilyRefreshTimer = 0;
      this.refreshLilyCache();
      this.tryPopulatePondSpecies(pz, false);
    }

    this.tickBears(dt, px, pz);
    this.tickGoats(dt, px, pz);
    this.tickDippers(dt, px, pz);
    this.tickOrcas(dt, px, pz);
    this.tickGulls(dt, px, pz);
    this.tickSeals(dt, px, pz);
    this.tickSalmon(dt, px, pz);
    this.tickFish(dt, px, pz);
    this.tickFrogs(dt, px, pz);
    this.tickTurtles(dt);
    this.tickOtters(dt, px, pz);
    this.tickHerons(dt, px, pz);
    this.tickDucks(dt, px, pz);
    this.tickEagles(dt, px, pz);
    this.tickWoodpeckers(dt, px, pz);
    this.tickInsects(dt, px, pz);
    this.applyFaunaAvoidance(px, pz);

    this.renderStamp++;
    if (typeof performance !== 'undefined') {
      this.lastTickMs = performance.now() - t0;
    }
  }

  // ── 0. Zero-GC Inter-Species Avoidance (surface & land fauna) ────────────
  // Keeps active visible animals from walking/swimming straight through each other
  // or the player beaver. Operates strictly over ~40 pooled ground/water entities (<0.02 ms/tick).
  private readonly _avoidEntities: WildlifeEntity[] = [];
  private readonly _avoidRadii: number[] = [];

  private applyFaunaAvoidance(playerX: number, playerZ: number) {
    const ents = this._avoidEntities;
    const rads = this._avoidRadii;
    let n = 0;

    const pushPool = (pool: WildlifeEntity[], r: number) => {
      for (let i = 0; i < pool.length; i++) {
        const e = pool[i];
        if (!e.active || e.state === 'dive' || e.state === 'hop' || e.state === 'leap' || e.state === 'flight') continue;
        ents[n] = e;
        rads[n] = r;
        n++;
      }
    };

    pushPool(this.otters, 0.72);
    pushPool(this.turtles, 0.62);
    pushPool(this.ducks, 0.52);
    pushPool(this.herons, 0.65);
    pushPool(this.bears, 1.35);
    pushPool(this.seals, 0.85);
    pushPool(this.goats, 0.80);
    pushPool(this.dippers, 0.40);

    // 1. Pairwise solid-body soft separation
    for (let i = 0; i < n; i++) {
      const a = ents[i];
      const ra = rads[i];
      for (let j = i + 1; j < n; j++) {
        const b = ents[j];
        const minDist = (ra + rads[j]) * 1.12;
        const dx = b.x - a.x;
        if (dx > minDist || dx < -minDist) continue;
        const dz = b.z - a.z;
        if (dz > minDist || dz < -minDist) continue;
        const dSq = dx * dx + dz * dz;
        if (dSq >= minDist * minDist) continue;
        const d = Math.sqrt(dSq);
        const nx = d > 0.001 ? dx / d : Math.cos(i * 2.39996);
        const nz = d > 0.001 ? dz / d : Math.sin(i * 2.39996);
        const push = (minDist - d) * 0.22;
        a.x -= nx * push;
        a.z -= nz * push;
        b.x += nx * push;
        b.z += nz * push;
      }

      // 2. Gentle personal-space parting around the player beaver
      const pr = ra + 0.95;
      const pdx = a.x - playerX;
      const pdz = a.z - playerZ;
      if (pdx < pr && pdx > -pr && pdz < pr && pdz > -pr) {
        const pdSq = pdx * pdx + pdz * pdz;
        if (pdSq < pr * pr) {
          const pd = Math.sqrt(pdSq);
          const nx = pd > 0.001 ? pdx / pd : 1;
          const nz = pd > 0.001 ? pdz / pd : 0;
          const push = (pr - pd) * 0.30;
          a.x += nx * push;
          a.z += nz * push;
        }
      }
    }
  }

  // ── 1. Mountain-Top Bears ────────────────────────────────────────────────
  private tickBears(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('bear', this.simQuality);
    const rw = this.world.getRiverWidth();
    const minZ = SPECIES_CONFIGS.bear.elevationBand.minZ;
    const maxZ = POND_HYDROLOGY.mountainMaxZ;

    for (let i = 0; i < this.bears.length; i++) {
      const e = this.bears[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) {
        // Restore bear slot after quality tier upscale (low -> medium -> high)
        this.spawnBearSlot(i);
      }

      // Far-zone sleep (>120m from player): step every 5th tick with scaled dt
      const pdx = e.x - playerX;
      const pdz = e.z - playerZ;
      let stepDt = dt;
      if (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ) {
        if ((this.tickCount + i) % 5 !== 0) continue;
        stepDt = Math.min(dt * 5, 0.25);
      }

      e.phase += stepDt * 4.5;
      e.stateTimer -= stepDt;

      if (e.stateTimer <= 0) {
        const roll = this.rng();
        // Scale bear riffle-fishing frequency with valley adult fish abundance
        const riffleProb = clamp(0.25 + this.cachedAdultFishCount * 0.02, 0.25, 0.70);
        if (roll < riffleProb) {
          // Fish at mountain riffle edge
          e.state = 'fish_riffle';
          e.stateTimer = 3.5 + this.rng() * 4.0;
          const tz = clamp(e.homeZ + (this.rng() - 0.5) * 24, minZ, maxZ);
          const riverX = this.world.getRiverCenter(tz);
          const side = e.x >= riverX ? 1 : -1;
          e.targetX = riverX + side * (rw + 1.2);
          e.targetZ = tz;
        } else {
          // Forage along steep mountain banks & upper ridges
          e.state = 'forage';
          e.stateTimer = 4.0 + this.rng() * 5.0;
          const tz = clamp(e.homeZ + (this.rng() - 0.5) * 32, minZ, maxZ);
          const riverX = this.world.getRiverCenter(tz);
          const side = e.x >= riverX ? 1 : -1;
          e.targetX = riverX + side * (rw + 4.0 + this.rng() * 14.0);
          e.targetZ = tz;
        }
      }

      const dx = e.targetX - e.x;
      const dz = e.targetZ - e.z;
      const distSq = dx * dx + dz * dz;

      if (distSq > 0.8) {
        const dist = Math.sqrt(distSq);
        const speed = SPECIES_CONFIGS.bear.baseSpeed * (e.state === 'fish_riffle' ? 0.8 : 1.0);
        e.vx = (dx / dist) * speed;
        e.vz = (dz / dist) * speed;
        e.x += e.vx * stepDt;
        e.z = clamp(e.z + e.vz * stepDt, minZ, maxZ);
        e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), stepDt * 5.0);
        e.roll = Math.sin(e.phase * 1.4) * 0.08;
        e.pitch = 0.04;
      } else {
        e.vx *= 0.8;
        e.vz *= 0.8;
        // Riffle fishing dip or foraging sniff
        if (e.state === 'fish_riffle') {
          const riverX = this.world.getRiverCenter(e.z);
          e.yaw = lerpAngle(e.yaw, Math.atan2(riverX - e.x, 0), stepDt * 4.0);
          e.pitch = 0.18 + Math.sin(e.phase * 1.8) * 0.14;
        } else {
          e.pitch = 0.12 + Math.sin(e.phase * 1.1) * 0.06;
        }
        e.roll *= 0.85;
      }

      // Ground strictly on mountain terrain
      e.y = this.world.getTerrainHeight(e.x, e.z);
      sanitizeEntity(e);
    }
  }

  // ── 2. Deep-Estuary Orcas ────────────────────────────────────────────────
  private tickOrcas(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('orca', this.simQuality);
    const minZ = POND_HYDROLOGY.estuaryMinZ + 4;
    const maxZ = SPECIES_CONFIGS.orca.elevationBand.maxZ;

    for (let i = 0; i < this.orcas.length; i++) {
      const e = this.orcas[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) {
        // Restore orca slot after quality tier upscale (low -> medium -> high)
        this.spawnOrcaSlot(i);
      }

      // Far-zone sleep (>120m from player): step every 5th tick with scaled dt
      const pdx = e.x - playerX;
      const pdz = e.z - playerZ;
      let stepDt = dt;
      if (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ) {
        if ((this.tickCount + i) % 5 !== 0) continue;
        stepDt = Math.min(dt * 5, 0.25);
      }

      e.phase += stepDt * 3.2;
      e.cooldown -= stepDt;
      e.stateTimer -= stepDt;

      const waterY = this.getLiveWaterHeight(e.x, e.z);
      const smoothYPR = Math.min(1, stepDt * 5.0);

      if (e.state === 'breach') {
        e.arcProgress += stepDt / e.arcDuration;
        if (e.arcProgress >= 1.0) {
          e.state = 'cruise';
          e.stateTimer = 5.0 + this.rng() * 5.0;
          e.cooldown = 6.0 + this.rng() * 6.0;
          this.emitWaterSplash('splash', e.x, e.z, 1.4, 0.05, true);
        } else {
          // Forward glide + smooth parabolic breach arc
          const t = e.arcProgress;
          e.x += e.vx * stepDt;
          e.z = clamp(e.z + e.vz * stepDt, minZ, maxZ);
          const arcOffset = 4.0 * e.arcHeight * t * (1.0 - t);
          const targetY = waterY - 0.4 + arcOffset;
          e.y += (targetY - e.y) * Math.min(1, stepDt * 8.0);
          // Smoothly damped pitch-up on ascent, dive on descent
          const dyNorm = (1.0 - 2.0 * t) * 1.1;
          const targetPitch = clamp(-dyNorm * 0.72, -0.78, 0.78);
          const targetRoll = Math.sin(t * Math.PI) * 0.25;
          e.pitch += (targetPitch - e.pitch) * smoothYPR;
          e.roll += (targetRoll - e.roll) * smoothYPR;
        }
      } else {
        // Cruise in wide pod ellipses through genuinely deep estuary water (zero hard snaps!)
        const angle = this.simTime * 0.22 + i * 1.65;
        const centerZ = clamp(e.homeZ, minZ + 10, Math.min(215, maxZ - 12));
        const riverX = this.world.getRiverCenter(centerZ);
        const rx = 14 + (i % 2) * 6;
        const rz = 14 + (i % 2) * 6;
        const candZ = clamp(centerZ + Math.sin(angle) * rz, minZ, Math.min(220, maxZ));
        const candX = this.clampEstuarySafeX(riverX + Math.cos(angle) * rx, candZ, waterY);
        e.targetX = candX;
        e.targetZ = candZ;

        let steerX = e.targetX - e.x;
        let steerZ = e.targetZ - e.z;
        const dist = Math.sqrt(steerX * steerX + steerZ * steerZ) || 1;
        steerX /= dist;
        steerZ /= dist;

        // Smooth repulsive steering away from shallow sandbars (terrainY > waterY - 2.4)
        const aheadX = e.x + Math.sin(e.yaw) * 5.0;
        const aheadZ = clamp(e.z + Math.cos(e.yaw) * 5.0, minZ, maxZ);
        const aheadTerr = this.world.getTerrainHeight(aheadX, aheadZ);
        if (aheadTerr > waterY - 2.4) {
          const leftYaw = e.yaw + 0.65;
          const rightYaw = e.yaw - 0.65;
          const leftTerr = this.world.getTerrainHeight(e.x + Math.sin(leftYaw) * 5.0, clamp(e.z + Math.cos(leftYaw) * 5.0, minZ, maxZ));
          const rightTerr = this.world.getTerrainHeight(e.x + Math.sin(rightYaw) * 5.0, clamp(e.z + Math.cos(rightYaw) * 5.0, minZ, maxZ));
          if (leftTerr < rightTerr) {
            steerX += Math.sin(leftYaw) * 1.6;
            steerZ += Math.cos(leftYaw) * 1.6;
          } else {
            steerX += Math.sin(rightYaw) * 1.6;
            steerZ += Math.cos(rightYaw) * 1.6;
          }
          // Gentle pull back toward deep river channel center
          const deepCenterX = this.world.getRiverCenter(e.z);
          steerX += Math.sign(deepCenterX - e.x) * 0.8;
        }

        const steerLen = Math.sqrt(steerX * steerX + steerZ * steerZ) || 1;
        const speed = SPECIES_CONFIGS.orca.baseSpeed;
        const targetVx = (steerX / steerLen) * speed;
        const targetVz = (steerZ / steerLen) * speed;
        const velLerp = Math.min(1, stepDt * 3.0);
        e.vx += (targetVx - e.vx) * velLerp;
        e.vz += (targetVz - e.vz) * velLerp;

        e.x += e.vx * stepDt;
        e.z = clamp(e.z + e.vz * stepDt, minZ, maxZ);
        if (e.vx * e.vx + e.vz * e.vz > 0.04) {
          e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), Math.min(1, stepDt * 4.0));
        }

        // Smooth porpoising with soft clearance above seabed (zero frame-to-frame Y/pitch/roll jitter)
        const terrainY = this.world.getTerrainHeight(e.x, e.z);
        const surfaceBob = Math.sin(e.phase * 1.2) * 0.42 - 0.15;
        const desiredY = Math.max(terrainY + 1.1, waterY + surfaceBob);
        e.y += (desiredY - e.y) * smoothYPR;
        const targetPitch = -Math.cos(e.phase * 1.2) * 0.14;
        const targetRoll = Math.sin(e.phase * 0.6) * 0.08;
        e.pitch += (targetPitch - e.pitch) * smoothYPR;
        e.roll += (targetRoll - e.roll) * smoothYPR;

        // Periodic dramatic breach (only in genuinely deep water)
        const breachProb = clamp(0.015 + (this.fishWashedOutCount * 0.001 + this.cachedAdultFishCount * 0.0015), 0.015, 0.06);
        if (e.cooldown <= 0 && terrainY <= waterY - 2.4 && this.rng() < breachProb) {
          e.state = 'breach';
          e.arcProgress = 0;
          e.arcDuration = 1.45 + this.rng() * 0.35;
          e.arcHeight = 3.2 + this.rng() * 1.2;
          this.orcaBreachCount++;
          this.emitWaterSplash('orca_breach', e.x, e.z, 1.2, 0.05, true);
        }
      }

      sanitizeEntity(e);
    }
  }

  // ── 3. Schooling Pond & River Fish (Water Containment, Dam Jump & Downhill Log-Roll) ──
  private tickFish(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('fish', this.simQuality);
    const rw = this.world.getRiverWidth();
    const minZ = SPECIES_CONFIGS.fish.elevationBand.minZ;
    const maxZ = SPECIES_CONFIGS.fish.elevationBand.maxZ;
    const minDepth = POND_HYDROLOGY.fishMinDepth;
    const baseSpeed = SPECIES_CONFIGS.fish.baseSpeed;
    const fishRadius = Math.max(0.16, SPECIES_CONFIGS.fish.radius * 0.55);

    let adultCount = 0;
    let activeCount = 0;

    for (let i = 0; i < this.fish.length; i++) {
      const e = this.fish[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) continue;
      activeCount++;
      if (e.stage >= 2) adultCount++;

      e.phase += dt * 9.0;
      e.stateTimer -= dt;
      e.cooldown -= dt;

      // ── A. Parabolic Spillover / Dam-Lip Jump ────────────────────────────
      if (e.state === 'jump') {
        e.vy -= GRAVITY * dt;
        e.x += e.vx * dt;
        e.z = clamp(e.z + e.vz * dt, minZ, maxZ);
        e.y += e.vy * dt;
        e.pitch = clamp(-e.vy * 0.14, -0.85, 0.85);
        e.roll = Math.sin(e.phase * 1.8) * 0.25;

        const landTerrainY = this.world.getTerrainHeight(e.x, e.z);
        const landDepth = this.world.getWaterDepth(e.x, e.z);
        const inWater = landDepth >= minDepth;
        const landSurfaceY = inWater ? this.getLiveWaterHeight(e.x, e.z) : landTerrainY + 0.14;

        if (e.vy < 0 && e.y <= landSurfaceY) {
          e.vy = 0;
          e.pitch = 0;
          if (inWater) {
            e.state = 'school';
            e.stateTimer = 1.2 + this.rng() * 2.0;
            e.y = Math.max(landTerrainY + 0.18, landSurfaceY - 0.25);
            this.emitWaterSplash('splash', e.x, e.z, 0.35, minDepth);
          } else {
            e.state = 'stranded';
            e.y = landTerrainY + 0.14;
            e.stateTimer = 0.5 + this.rng() * 0.6;
          }
        }
        sanitizeEntity(e);
        continue;
      }

      const currDepth = this.world.getWaterDepth(e.x, e.z);
      const halfWater = waterEngine.size * 0.5 - 2;
      const inLiveWaterGrid =
        this.world !== DEFAULT_WORLD_QUERY ||
        (Math.abs(e.x - waterEngine.originX) < halfWater &&
          Math.abs(e.z - waterEngine.originZ) < halfWater);

      // ── B. Stranded on Dry Ground / Dam Slope -> Downhill Log-Roll & Basin-Escape U-Curl ──
      // Only trigger stranding when INSIDE the live water window; otherwise Osprey Cam
      // sliding the water window away would launch whole schools into the air.
      if (inLiveWaterGrid && currDepth < minDepth) {
        if (e.state !== 'stranded') {
          e.state = 'stranded';
          e.vy = 0;
          e.pitch = 0;
          e.stateTimer = 0.6 + this.rng() * 0.8;
          e.strandedTimer = 0;
          e.lowSpeedTimer = 0;
        }
        e.strandedTimer += dt;

        // Sample terrain gradient (downhill = negative gradient)
        const hxP = this.world.getTerrainHeight(e.x + 0.8, e.z);
        const hxM = this.world.getTerrainHeight(e.x - 0.8, e.z);
        const hzP = this.world.getTerrainHeight(e.x, e.z + 0.8);
        const hzM = this.world.getTerrainHeight(e.x, e.z - 0.8);
        const downX = -(hxP - hxM) / 1.6;
        const downZ = -(hzP - hzM) / 1.6;
        const slopeMag = Math.sqrt(downX * downX + downZ * downZ);

        if (slopeMag > 0.04) {
          // Gravity-driven downhill roll like a log
          const rollAccel = GRAVITY * 0.48;
          const damp = Math.max(0, 1 - 1.6 * dt);
          e.vx = (e.vx + downX * rollAccel * dt) * damp;
          e.vz = (e.vz + downZ * rollAccel * dt) * damp;

          const spdSq = e.vx * e.vx + e.vz * e.vz;
          const maxRollSpd = 6.0;
          if (spdSq > maxRollSpd * maxRollSpd) {
            const inv = maxRollSpd / Math.sqrt(spdSq);
            e.vx *= inv;
            e.vz *= inv;
          }

          const stepX = e.vx * dt;
          const stepZ = e.vz * dt;
          e.x += stepX;
          e.z = clamp(e.z + stepZ, minZ, maxZ);

          // Log-roll orientation: body perpendicular to downhill direction, continuous roll spin
          const rollDist = Math.sqrt(stepX * stepX + stepZ * stepZ);
          e.yaw = lerpAngle(e.yaw, Math.atan2(downX, downZ) + Math.PI * 0.5, dt * 8.0);
          e.roll += rollDist / fishRadius;
          e.pitch = 0;
        } else {
          // Flat dry ground: damp quickly (no sliming)
          const flatDamp = Math.max(0, 1 - 8.0 * dt);
          e.vx *= flatDamp;
          e.vz *= flatDamp;
          const stepX = e.vx * dt;
          const stepZ = e.vz * dt;
          e.x += stepX;
          e.z = clamp(e.z + stepZ, minZ, maxZ);
          e.roll += Math.sqrt(stepX * stepX + stepZ * stepZ) / fishRadius;
          e.pitch = 0;
        }

        // Track low-speed divot trapping
        const curRollSpdSq = e.vx * e.vx + e.vz * e.vz;
        if (curRollSpdSq < 0.30) {
          e.lowSpeedTimer += dt;
        } else {
          e.lowSpeedTimer = 0;
        }

        // Basin-Escape U-Curl Launch when stuck in a divot or stranded >= 1.8s
        if ((e.lowSpeedTimer >= 0.9 || e.strandedTimer >= 1.8) && e.cooldown <= 0) {
          let bestWaterX = this.world.getRiverCenter(e.z);
          let bestWaterZ = e.z;
          let bestDistSq = Infinity;

          // Check river center first
          if (this.world.getWaterDepth(bestWaterX, bestWaterZ) >= minDepth) {
            const rdx = bestWaterX - e.x;
            const rdz = bestWaterZ - e.z;
            bestDistSq = rdx * rdx + rdz * rdz;
          }

          // Radial 8-angle search across 5m, 10m, 16m rings for closest body of water
          const radii = [5.0, 10.0, 16.0];
          for (let ri = 0; ri < radii.length; ri++) {
            const rad = radii[ri];
            if (rad * rad >= bestDistSq) break;
            for (let ai = 0; ai < 8; ai++) {
              const ang = ai * (Math.PI * 0.25);
              const px = e.x + Math.cos(ang) * rad;
              const pz = clamp(e.z + Math.sin(ang) * rad, minZ, maxZ);
              if (this.world.getWaterDepth(px, pz) >= minDepth) {
                const dSq = (px - e.x) * (px - e.x) + (pz - e.z) * (pz - e.z);
                if (dSq < bestDistSq) {
                  bestDistSq = dSq;
                  bestWaterX = px;
                  bestWaterZ = pz;
                }
              }
            }
          }

          const aimX = bestWaterX - e.x;
          const aimZ = bestWaterZ - e.z;
          const aimLen = Math.sqrt(aimX * aimX + aimZ * aimZ);
          const dirX = aimLen > 0.05 ? aimX / aimLen : (this.rng() < 0.5 ? 1 : -1);
          const dirZ = aimLen > 0.05 ? aimZ / aimLen : 0;

          const launchHSpd = 3.2 + this.rng() * 1.1; // 3.2..4.3 m/s
          e.state = 'jump';
          e.vy = 3.2 + this.rng() * 0.8; // Natural flop hop back to water (never flying fish swarms)
          e.vx = dirX * launchHSpd;
          e.vz = dirZ * launchHSpd;
          e.yaw = Math.atan2(e.vx, e.vz);
          e.pitch = -0.55;
          e.roll += 1.0;
          e.strandedTimer = 0;
          e.lowSpeedTimer = 0;
          e.cooldown = 2.4 + this.rng() * 1.0;
          this.fishJumpCount++;
          sanitizeEntity(e);
          continue;
        }

        // Check if rolling returned the fish into water
        const newDepth = this.world.getWaterDepth(e.x, e.z);
        const landY = this.world.getTerrainHeight(e.x, e.z);
        if (newDepth >= minDepth) {
          const waterY = this.getLiveWaterHeight(e.x, e.z);
          e.state = 'school';
          e.y = Math.max(landY + 0.18, waterY - 0.25);
          e.pitch = 0;
          e.strandedTimer = 0;
          e.lowSpeedTimer = 0;
          this.emitWaterSplash('splash', e.x, e.z, 0.3, minDepth);
        } else {
          e.y = landY + 0.14;
        }
        sanitizeEntity(e);
        continue;
      }

      // Transition back to swimming if water returned while stranded
      if (e.state === 'stranded') {
        e.state = 'school';
        e.stateTimer = 1.5;
        e.strandedTimer = 0;
        e.lowSpeedTimer = 0;
      }

      // ── C. In-Water Maturation, Rheotaxis, Eddy-Seeking, Advection & Washout ──
      const flow = this.getFlow(e.x, e.z);
      const fx = flow.x;
      const fz = flow.z;
      const flowSq = fx * fx + fz * fz;
      const flowSpd = Math.sqrt(flowSq);

      // Life-stage maturation (fry -> juvenile -> adult), faster in calm sheltered water
      const calmRate = flowSq < 1.44 ? 1.5 : 0.45;
      e.age += dt * calmRate;
      if (e.stage === 0 && e.age >= FISH_STAGES.fryToJuvAge) {
        e.stage = 1;
      } else if (e.stage === 1 && e.age >= FISH_STAGES.juvToAdultAge) {
        e.stage = 2;
      }
      const stageIdx = e.stage < 1 ? 0 : e.stage < 2 ? 1 : 2;
      const maxSwim = FISH_STAGES.maxSwimSpeed[stageIdx];
      const targetScale = FISH_STAGES.scale[stageIdx];
      e.scale += (targetScale - e.scale) * Math.min(1, dt * 2.0);

      let threatX = 0;
      let threatZ = 0;
      let threatDistSq = 9999;

      const pdx = e.x - playerX;
      const pdz = e.z - playerZ;
      const pDistSq = pdx * pdx + pdz * pdz;
      if (pDistSq < 18) {
        threatDistSq = pDistSq;
        threatX = playerX;
        threatZ = playerZ;
      }

      const otterCap = getSpeciesCap('otter', this.simQuality);
      for (let o = 0; o < otterCap; o++) {
        const ot = this.otters[o];
        if (!ot.active) continue;
        const odx = e.x - ot.x;
        const odz = e.z - ot.z;
        const odSq = odx * odx + odz * odz;
        if (odSq < 25 && odSq < threatDistSq) {
          threatDistSq = odSq;
          threatX = ot.x;
          threatZ = ot.z;
        }
      }

      let desiredVx = e.vx;
      let desiredVz = e.vz;

      // ── Boids Separation (1.45m) + Gentle Cohesion/Alignment (zero-GC) ───
      let sepX = 0;
      let sepZ = 0;
      let alignX = 0;
      let alignZ = 0;
      let cohX = 0;
      let cohZ = 0;
      let flockCount = 0;
      for (let j = 0; j < cap; j++) {
        if (j === i) continue;
        const other = this.fish[j];
        if (!other.active || other.state === 'stranded') continue;
        const dx = e.x - other.x;
        if (dx > 4.25 || dx < -4.25) continue;
        const dz = e.z - other.z;
        if (dz > 4.25 || dz < -4.25) continue;
        const dSq = dx * dx + dz * dz;
        if (dSq < 2.10) {
          // Strong inverse-distance separation prevents 0.00m stacking & conga lines
          const d = Math.sqrt(dSq);
          if (d > 0.001) {
            const push = ((1.45 - d) / (d + 0.08)) * 2.8;
            sepX += (dx / d) * push;
            sepZ += (dz / d) * push;
          } else {
            const jitter = (i * 2.39996) % (Math.PI * 2);
            sepX += Math.cos(jitter) * 2.4;
            sepZ += Math.sin(jitter) * 2.4;
          }
        } else if (dSq < 18.0 && other.groupId === e.groupId) {
          alignX += other.vx;
          alignZ += other.vz;
          if (dSq > 5.0) {
            cohX += other.x - e.x;
            cohZ += other.z - e.z;
          }
          flockCount++;
        }
      }

      if (threatDistSq < 25) {
        // Dart away from predator/beaver
        e.state = 'flee';
        const inv = 1 / (Math.sqrt(threatDistSq) || 0.1);
        desiredVx = (e.x - threatX) * inv * maxSwim * 1.35 + sepX * 0.5;
        desiredVz = (e.z - threatZ) * inv * maxSwim * 1.35 + sepZ * 0.5;
      } else {
        // Gentle schooling & organic lateral wander
        if (e.stateTimer <= 0) {
          e.state = this.rng() < 0.22 ? 'dart' : 'school';
          e.stateTimer = 1.4 + this.rng() * 2.8;
          const angle = this.rng() * Math.PI * 2;
          const spd = e.state === 'dart' ? maxSwim * 0.92 : maxSwim * 0.58;
          desiredVx = Math.cos(angle) * spd;
          desiredVz = Math.sin(angle) * spd;
        }

        if (flockCount > 0) {
          const invF = 1 / flockCount;
          desiredVx += alignX * invF * 0.18 + cohX * invF * 0.07;
          desiredVz += alignZ * invF * 0.18 + cohZ * invF * 0.07;
        }
        desiredVx += sepX;
        desiredVz += sepZ;

        // Per-fish organic lateral wander so schools fan out across the river width
        const wander = Math.sin(this.simTime * 0.75 + e.phase) * 0.55;
        desiredVx += wander;

        // Pull back toward home pond/river channel if drifting too far in calm water
        const hdx = e.homeX - e.x;
        const hdz = e.homeZ - e.z;
        if (hdx * hdx + hdz * hdz > 144 && flowSq < 2.25) {
          desiredVx += hdx * 0.08;
          desiredVz += hdz * 0.08;
        }

        // Positive Rheotaxis + Eddy-Seeking when current > 0.25 m/s (blended gently with separation & wander)
        if (flowSpd > 0.25) {
          const upX = -fx / flowSpd;
          const upZ = -fz / flowSpd;
          const rheoWeight = Math.min(0.82, (flowSpd - 0.25) / 1.2);
          const thrust = Math.min(maxSwim, flowSpd * 1.02);
          desiredVx = desiredVx * (1 - rheoWeight * 0.62) + upX * thrust * rheoWeight + sepX * 0.45;
          desiredVz = desiredVz * (1 - rheoWeight * 0.62) + upZ * thrust * rheoWeight + sepZ * 0.45;

          // Eddy-seeking: probe left & right perpendicular to flow and bias toward calmer water
          const perpX = -upZ;
          const perpZ = upX;
          const leftSpdSq = this.world.getWaterSpeedSq(e.x + perpX * 2.0, e.z + perpZ * 2.0);
          const rightSpdSq = this.world.getWaterSpeedSq(e.x - perpX * 2.0, e.z - perpZ * 2.0);
          if (leftSpdSq + 0.15 < rightSpdSq) {
            desiredVx += perpX * maxSwim * 0.35;
            desiredVz += perpZ * maxSwim * 0.35;
          } else if (rightSpdSq + 0.15 < leftSpdSq) {
            desiredVx -= perpX * maxSwim * 0.35;
            desiredVz -= perpZ * maxSwim * 0.35;
          }
        }
      }

      // Smooth bank-avoidance steering BEFORE hitting shallow banks (staggered every 2nd tick for speed)
      if ((this.tickCount + i) % 2 === 0) {
        const curHeading = e.yaw;
        const lAngle = curHeading + 0.55;
        const rAngle = curHeading - 0.55;
        const dLeft = this.world.getWaterDepth(e.x + Math.sin(lAngle) * 1.8, clamp(e.z + Math.cos(lAngle) * 1.8, minZ, maxZ));
        const dRight = this.world.getWaterDepth(e.x + Math.sin(rAngle) * 1.8, clamp(e.z + Math.cos(rAngle) * 1.8, minZ, maxZ));
        if (dLeft < minDepth * 1.5 && dRight >= minDepth) {
          desiredVx += Math.sin(rAngle) * maxSwim * 0.75;
          desiredVz += Math.cos(rAngle) * maxSwim * 0.75;
        } else if (dRight < minDepth * 1.5 && dLeft >= minDepth) {
          desiredVx += Math.sin(lAngle) * maxSwim * 0.75;
          desiredVz += Math.cos(lAngle) * maxSwim * 0.75;
        }
      }

      // Soft channel preference
      const riverX = this.world.getRiverCenter(e.z);
      const bankOffset = e.x - riverX;
      const maxOffset = rw * 1.35;
      if (Math.abs(bankOffset) > maxOffset) {
        desiredVx -= Math.sign(bankOffset) * 2.0;
      }

      e.vx += (desiredVx - e.vx) * Math.min(1, dt * 5.0);
      e.vz += (desiredVz - e.vz) * Math.min(1, dt * 5.0);

      // Clamp water-relative swim speed to stage capability
      const swimSpdSq = e.vx * e.vx + e.vz * e.vz;
      const maxSpd = e.state === 'flee' ? maxSwim * 1.35 : maxSwim;
      if (swimSpdSq > maxSpd * maxSpd) {
        const inv = maxSpd / Math.sqrt(swimSpdSq);
        e.vx *= inv;
        e.vz *= inv;
      }

      // Real current advection: net ground velocity = water-relative swim + current flow
      const netVx = e.vx + fx * 0.95;
      const netVz = e.vz + fz * 0.95;
      const netSpd = Math.sqrt(netVx * netVx + netVz * netVz);
      const dirX = netSpd > 0.05 ? netVx / netSpd : Math.sin(e.yaw);
      const dirZ = netSpd > 0.05 ? netVz / netSpd : Math.cos(e.yaw);

      // ── D. Strict Water Containment & Dam-Lip / Spillover Jump Check ─────
      const nextX = e.x + netVx * dt;
      const nextZ = clamp(e.z + netVz * dt, minZ, maxZ);
      const probeDist = Math.max(0.85, netSpd * dt * 3.0);
      const probeX = e.x + dirX * probeDist;
      const probeZ = clamp(e.z + dirZ * probeDist, minZ, maxZ);

      const nextDepth = this.world.getWaterDepth(nextX, nextZ);
      const aheadDepth = this.world.getWaterDepth(probeX, probeZ);
      const currWaterY = this.getLiveWaterHeight(e.x, e.z);
      const aheadTerrainY = this.world.getTerrainHeight(probeX, probeZ);
      const hitWallOrDry = nextDepth < minDepth || aheadDepth < minDepth || aheadTerrainY > currWaterY + 0.05;

      let fishMoved = false;
      if (hitWallOrDry) {
        // Check actual spillover / dam crest condition: low probability & long cooldown
        // so fish occasionally do a graceful low hop over crests instead of launching into the sky.
        const isSpilloverCrest = currDepth >= minDepth && flowSq > 0.75;

        if (isSpilloverCrest && e.cooldown <= 0 && (e.state === 'flee' || this.rng() < 0.04)) {
          // Low natural hop over real dam lip / spillover crest
          e.state = 'jump';
          e.vy = 2.6 + this.rng() * 0.8;
          const jumpSpd = Math.max(baseSpeed * 0.9, netSpd * 0.85);
          e.vx = dirX * jumpSpd;
          e.vz = dirZ * jumpSpd;
          e.yaw = Math.atan2(e.vx, e.vz);
          e.cooldown = 8.0 + this.rng() * 4.0;
          this.fishJumpCount++;
          this.emitWaterSplash('splash', e.x, e.z, 0.35, minDepth);
          sanitizeEntity(e);
          continue;
        }

        // Otherwise strictly block fish from leaving water and steer toward deepest neighbor (zero-GC hoisted probes)
        let bestX = -dirX;
        let bestZ = -dirZ;
        let bestDepth = -1;
        for (let s = 0; s < FISH_PROBE_X.length; s++) {
          const sx = e.x + FISH_PROBE_X[s];
          const sz = clamp(e.z + FISH_PROBE_Z[s], minZ, maxZ);
          const d = this.world.getWaterDepth(sx, sz);
          if (d > bestDepth) {
            bestDepth = d;
            bestX = FISH_PROBE_X[s];
            bestZ = FISH_PROBE_Z[s];
          }
        }
        const bLen = Math.sqrt(bestX * bestX + bestZ * bestZ) || 1;
        const turnSpd = Math.max(maxSwim * 0.7, netSpd * 0.65);
        e.vx = (bestX / bLen) * turnSpd;
        e.vz = (bestZ / bLen) * turnSpd;

        // Only step if the reflected step is actually in water
        const safeX = e.x + e.vx * dt;
        const safeZ = clamp(e.z + e.vz * dt, minZ, maxZ);
        if (this.world.getWaterDepth(safeX, safeZ) >= minDepth) {
          e.x = safeX;
          e.z = safeZ;
          fishMoved = true;
        }
      } else {
        e.x = nextX;
        e.z = nextZ;
        fishMoved = true;
      }

      // Washout & downstream biomass export when swept past reach boundary in fast current
      if (flowSq > maxSwim * maxSwim * 0.85 && (e.z > playerZ + 58 || e.z > 135)) {
        e.active = false;
        this.fishWashedOutCount++;
        continue;
      }

      const waterY = fishMoved ? this.getLiveWaterHeight(e.x, e.z) : currWaterY;
      const terrainY = this.world.getTerrainHeight(e.x, e.z);
      const targetY = Math.max(terrainY + 0.18, waterY - 0.32 + Math.sin(e.phase * 0.4) * 0.08);
      e.y += (targetY - e.y) * Math.min(1, dt * 6.0);

      // Positive rheotaxis heading: face swim thrust direction (upstream when fighting rapids!)
      if (e.vx * e.vx + e.vz * e.vz > 0.04) {
        e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), dt * 8.0);
      }
      e.roll = Math.sin(e.phase) * 0.14;
      e.pitch = 0;
      sanitizeEntity(e);
    }

    this.cachedAdultFishCount = adultCount;
    this.cachedActiveFishCount = activeCount;
  }

  /** Enforce 1 frog per lilypad (zero stacking on rest or leap target). */
  private isLilyOccupied(lx: number, lz: number, excludeIdx = -1): boolean {
    const frogCap = getSpeciesCap('frog', this.simQuality);
    for (let j = 0; j < frogCap; j++) {
      if (j === excludeIdx) continue;
      const other = this.frogs[j];
      if (!other.active) continue;
      const dx = other.x - lx;
      const dz = other.z - lz;
      if (dx * dx + dz * dz < 1.56) return true; // within 1.25m
      if (other.state === 'leap') {
        const tdx = other.targetX - lx;
        const tdz = other.targetZ - lz;
        if (tdx * tdx + tdz * tdz < 1.56) return true;
      }
    }
    return false;
  }

  // ── 4. Lilypad Frogs (1-Per-Pad Occupancy & Varied Non-Ping-Pong Hops) ───
  private tickFrogs(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('frog', this.simQuality);
    for (let i = 0; i < this.frogs.length; i++) {
      const e = this.frogs[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) continue;

      e.phase += dt * 4.0;
      e.cooldown -= dt;
      e.stateTimer -= dt;

      if (e.state !== 'leap') {
        // Despawn frog if pond dries up or dam breaches into fast current
        const depth = this.world.getWaterDepth(e.x, e.z);
        const speedSq = this.world.getWaterSpeedSq(e.x, e.z);
        if (depth < POND_HYDROLOGY.calmDepthMin * 0.6 || speedSq >= POND_HYDROLOGY.calmSpeedMax * POND_HYDROLOGY.calmSpeedMax * 1.25) {
          e.active = false;
          continue;
        }
      }

      if (e.state === 'leap') {
        e.arcProgress += dt / e.arcDuration;
        if (e.arcProgress >= 1.0) {
          e.x = e.targetX;
          e.z = e.targetZ;
          e.y = this.getLiveWaterHeight(e.x, e.z) + 0.08;
          e.state = 'rest';
          e.stateTimer = 2.5 + this.rng() * 4.5;
          e.cooldown = 1.8 + this.rng() * 2.5;
          e.pitch = 0;
          this.emitWaterSplash('splash', e.x, e.z, 0.3, 0.05);
        } else {
          const t = e.arcProgress;
          e.x = e.arcStartX + (e.targetX - e.arcStartX) * t;
          e.z = e.arcStartZ + (e.targetZ - e.arcStartZ) * t;
          const baseY = e.arcStartY + (e.targetY - e.arcStartY) * t;
          e.y = baseY + 4.0 * e.arcHeight * t * (1.0 - t);
          e.pitch = clamp(-(1.0 - 2.0 * t) * 0.65, -0.7, 0.7);
        }
      } else {
        // Resting or croaking on lilypad
        const waterY = this.getLiveWaterHeight(e.x, e.z);
        const bob = e.state === 'croak' ? Math.abs(Math.sin(e.phase * 2.4)) * 0.07 : Math.sin(e.phase * 0.7) * 0.025;
        e.y = waterY + 0.08 + bob;
        e.pitch = e.state === 'croak' ? -0.18 : -0.05;

        // Check if disturbed by beaver or otter
        const pdx = e.x - playerX;
        const pdz = e.z - playerZ;
        let disturbed = pdx * pdx + pdz * pdz < 20;

        if (!disturbed) {
          const otterCap = getSpeciesCap('otter', this.simQuality);
          for (let o = 0; o < otterCap; o++) {
            const ot = this.otters[o];
            if (!ot.active) continue;
            const odx = e.x - ot.x;
            const odz = e.z - ot.z;
            if (odx * odx + odz * odz < 16) {
              disturbed = true;
              break;
            }
          }
        }

        if ((disturbed && e.cooldown <= 0) || (e.stateTimer <= 0 && this.rng() < 0.45)) {
          // Pick randomly among nearby UNOCCUPIED lilypads (reservoir sampling, zero-GC, skips last pad)
          let chosenIdx = -1;
          let chosenDistSq = 0;
          let candidates = 0;
          for (let l = 0; l < this.lilyCount; l++) {
            if (l === e.targetIdx) continue;
            const lx = this.lilyCoords[l * 3];
            const lz = this.lilyCoords[l * 3 + 2];
            const ddx = lx - e.x;
            const ddz = lz - e.z;
            const dSq = ddx * ddx + ddz * ddz;
            if (dSq > 1.8 && dSq < 196) {
              if (this.isLilyOccupied(lx, lz, i)) continue;
              candidates++;
              if (this.rng() * candidates < 1.0) {
                chosenIdx = l;
                chosenDistSq = dSq;
              }
            }
          }

          if (chosenIdx >= 0) {
            e.arcStartX = e.x;
            e.arcStartY = e.y;
            e.arcStartZ = e.z;
            e.targetX = this.lilyCoords[chosenIdx * 3];
            e.targetZ = this.lilyCoords[chosenIdx * 3 + 2];
            e.targetY = this.getLiveWaterHeight(e.targetX, e.targetZ) + 0.08;
            e.targetIdx = chosenIdx;
            e.arcProgress = 0;
            e.arcDuration = 0.45 + Math.sqrt(chosenDistSq) * 0.04;
            e.arcHeight = 0.8 + Math.min(1.1, Math.sqrt(chosenDistSq) * 0.14);
            e.yaw = Math.atan2(e.targetX - e.x, e.targetZ - e.z);
            e.state = 'leap';
            this.frogLeapCount++;
            this.emitWaterSplash('frog_leap', e.x, e.z, 0.35, 0.05);
          } else {
            e.state = e.state === 'croak' ? 'rest' : 'croak';
            e.stateTimer = 2.0 + this.rng() * 3.5;
          }
        } else if (e.stateTimer <= 0) {
          e.state = e.state === 'croak' ? 'rest' : 'croak';
          e.stateTimer = 2.0 + this.rng() * 3.5;
        }
      }

      sanitizeEntity(e);
    }
  }

  // ── 5. Calm Lilypad Pond Turtles ─────────────────────────────────────────
  private tickTurtles(dt: number) {
    const cap = getSpeciesCap('turtle', this.simQuality);
    const minZ = SPECIES_CONFIGS.turtle.elevationBand.minZ;
    const maxZ = SPECIES_CONFIGS.turtle.elevationBand.maxZ;

    for (let i = 0; i < this.turtles.length; i++) {
      const e = this.turtles[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) continue;

      // Despawn turtle if pond dries up or dam breaches into fast current
      const tDepth = this.world.getWaterDepth(e.x, e.z);
      const tSpeedSq = this.world.getWaterSpeedSq(e.x, e.z);
      if (tDepth < POND_HYDROLOGY.calmDepthMin * 0.6 || tSpeedSq >= POND_HYDROLOGY.calmSpeedMax * POND_HYDROLOGY.calmSpeedMax * 1.25) {
        e.active = false;
        continue;
      }

      // Grow turtle scale 0.7 -> 1.1 as it ages in deep calm water
      if (tDepth >= 0.6 && tSpeedSq < 1.44) {
        e.age += dt;
        const targetTurtleScale = clamp(0.7 + e.age * 0.004, 0.7, 1.1);
        if (targetTurtleScale > e.scale) {
          e.scale = targetTurtleScale;
        }
      }

      e.phase += dt * 3.0;
      e.stateTimer -= dt;

      const tdx = e.targetX - e.x;
      const tdz = e.targetZ - e.z;
      const targetDistSq = tdx * tdx + tdz * tdz;

      // Pick a fresh pond-wide calm waypoint (5-18m) upon arrival or timeout (brief 2-3s basks only)
      if (e.stateTimer <= 0 || (e.state === 'paddle' && targetDistSq < 1.4)) {
        if (e.state === 'paddle' && tDepth < 1.1 && this.rng() < 0.22) {
          e.state = 'bask';
          e.stateTimer = 2.0 + this.rng() * 1.5;
        } else {
          e.state = 'paddle';
          e.stateTimer = 7.0 + this.rng() * 6.0;
          const rw = this.world.getRiverWidth();
          let found = false;
          for (let attempt = 0; attempt < 8; attempt++) {
            let cx: number;
            let cz: number;
            if (this.lilyCount > 0 && attempt < 3) {
              const li = Math.floor(this.rng() * this.lilyCount) * 3;
              cx = this.lilyCoords[li] + (this.rng() - 0.5) * 10.0;
              cz = clamp(this.lilyCoords[li + 2] + (this.rng() - 0.5) * 10.0, minZ, maxZ);
            } else {
              const ang = this.rng() * Math.PI * 2;
              const rad = 6.0 + this.rng() * 14.0;
              cz = clamp(e.z + Math.cos(ang) * rad, minZ, maxZ);
              const rx = this.world.getRiverCenter(cz);
              cx = clamp(e.x + Math.sin(ang) * rad, rx - rw * 1.8, rx + rw * 1.8);
            }
            const cd = this.world.getWaterDepth(cx, cz);
            const cs = this.world.getWaterSpeedSq(cx, cz);
            const dFromSelfSq = (cx - e.x) * (cx - e.x) + (cz - e.z) * (cz - e.z);
            if (cd < POND_HYDROLOGY.calmDepthMin || cs >= 2.25 || dFromSelfSq < 25) continue;

            // Avoid picking the same waypoint as another turtle (prevents CONGA_LINE trails)
            let overlapsOtherTarget = false;
            for (let j = 0; j < cap; j++) {
              if (j === i || !this.turtles[j].active) continue;
              const otdx = cx - this.turtles[j].targetX;
              const otdz = cz - this.turtles[j].targetZ;
              if (otdx * otdx + otdz * otdz < 20.25) { // 4.5m target clearance
                overlapsOtherTarget = true;
                break;
              }
            }
            if (!overlapsOtherTarget) {
              e.targetX = cx;
              e.targetZ = cz;
              found = true;
              break;
            }
          }
          if (!found) {
            const ang = (i * 1.15) + this.rng() * Math.PI * 2;
            e.targetX = e.x + Math.sin(ang) * 7.5;
            e.targetZ = clamp(e.z + Math.cos(ang) * 7.5, minZ, maxZ);
          }
        }
      }

      const waterY = this.getLiveWaterHeight(e.x, e.z);
      const terrainY = this.world.getTerrainHeight(e.x, e.z);

      if (e.state === 'paddle') {
        // Strong turtle-to-turtle separation (3.4m) + lateral swirl so turtles never conga-line
        let sepX = 0;
        let sepZ = 0;
        for (let j = 0; j < cap; j++) {
          if (j === i) continue;
          const other = this.turtles[j];
          if (!other.active) continue;
          const sx = e.x - other.x;
          const sz = e.z - other.z;
          const sSq = sx * sx + sz * sz;
          if (sSq < 11.56 && sSq > 0.0001) { // 3.4m radius
            const d = Math.sqrt(sSq);
            const push = ((3.4 - d) / d) * 1.8;
            // Add slight tangential offset so head-on/trailing pairs peel apart laterally
            const side = i % 2 === 0 ? 0.35 : -0.35;
            sepX += (sx - sz * side) * push;
            sepZ += (sz + sx * side) * push;
          }
        }

        const dx = (e.targetX - e.x) + sepX * 3.5;
        const dz = (e.targetZ - e.z) + sepZ * 3.5;
        const desiredYaw = Math.atan2(dx, dz);
        // Smooth lazy curving turn rate
        e.yaw = lerpAngle(e.yaw, desiredYaw, dt * 1.8);
        const cruiseSpd = 0.65 + (i % 3) * 0.08;
        const nextX = e.x + Math.sin(e.yaw) * cruiseSpd * dt;
        const nextZ = clamp(e.z + Math.cos(e.yaw) * cruiseSpd * dt, minZ, maxZ);
        const probeX = e.x + Math.sin(e.yaw) * 1.4;
        const probeZ = clamp(e.z + Math.cos(e.yaw) * 1.4, minZ, maxZ);
        if (this.world.getWaterDepth(probeX, probeZ) >= POND_HYDROLOGY.calmDepthMin * 0.7 &&
            this.world.getWaterDepth(nextX, nextZ) >= POND_HYDROLOGY.calmDepthMin * 0.7) {
          e.vx = Math.sin(e.yaw) * cruiseSpd;
          e.vz = Math.cos(e.yaw) * cruiseSpd;
          e.x = nextX;
          e.z = nextZ;
        } else {
          // Turn cleanly away from dry edge and pick a new pond target next tick
          e.yaw += 1.4;
          e.stateTimer = 0;
        }
        e.roll = Math.sin(e.phase * 1.4) * 0.07;
        e.y += (Math.max(terrainY + 0.15, waterY - 0.04) - e.y) * Math.min(1, dt * 5.0);
      } else {
        // Brief basking pause at calm surface
        e.vx *= 0.85;
        e.vz *= 0.85;
        e.y += (Math.max(terrainY + 0.18, waterY + 0.03) - e.y) * Math.min(1, dt * 4.0);
        e.roll *= 0.9;
      }

      e.pitch = 0;
      sanitizeEntity(e);
    }
  }

  // ── 6. Playful River Otters (Energy-Coupled Predation, Pup Recruitment & Emigration) ──
  private tickOtters(dt: number, _playerX: number, playerZ: number) {
    const cap = getSpeciesCap('otter', this.simQuality);
    const fishCap = getSpeciesCap('fish', this.simQuality);
    const frogCap = getSpeciesCap('frog', this.simQuality);
    const rw = this.world.getRiverWidth();
    const minZ = SPECIES_CONFIGS.otter.elevationBand.minZ;
    const maxZ = SPECIES_CONFIGS.otter.elevationBand.maxZ;

    let activeOtters = 0;
    for (let i = 0; i < this.otters.length; i++) {
      const e = this.otters[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) continue;
      activeOtters++;

      e.phase += dt * 7.5;
      e.cooldown -= dt;
      e.stateTimer -= dt;
      e.age += dt;
      // Grow pups smoothly toward adult scale
      if (e.stage < 2 && e.scale < 0.95) {
        e.scale = Math.min(0.95, e.scale + dt * 0.008);
        if (e.scale >= 0.92) e.stage = 2;
      }

      // Balanced energy drain so healthy beaver ponds sustain a thriving pod of 4-7 otters
      e.energy -= dt * (e.state === 'hop' ? 0.012 : 0.0055);
      if (e.energy <= 0.02) {
        e.active = false;
        activeOtters--;
        continue;
      }

      const waterY = this.getLiveWaterHeight(e.x, e.z);
      const terrainY = this.world.getTerrainHeight(e.x, e.z);
      const surfaceY = Math.max(terrainY + 0.28, waterY);

      if (e.state === 'slide') {
        // Playful mud-bank belly slide down wet riverbank into the deeper channel (strictly wet >= 0.22m)
        const slideSpd = SPECIES_CONFIGS.otter.baseSpeed * 1.35;
        const riverX = this.world.getRiverCenter(e.z);
        const dirToRiver = Math.sign(riverX - e.x) || 1;
        e.vx = dirToRiver * slideSpd * 0.85;
        e.vz = slideSpd * 0.45;
        const sx = e.x + e.vx * dt;
        const sz = clamp(e.z + e.vz * dt, minZ, maxZ);
        if (this.world.getWaterDepth(sx, sz) >= 0.22) {
          e.x = sx;
          e.z = sz;
        } else {
          e.stateTimer = 0;
        }
        e.y = Math.max(this.world.getTerrainHeight(e.x, e.z) + 0.16, this.getLiveWaterHeight(e.x, e.z));
        e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), dt * 8.0);
        e.pitch = 0.28; // Nose-down belly slide tilt
        e.roll = Math.sin(e.phase * 1.8) * 0.25;

        if (e.stateTimer <= 0 || this.world.getWaterDepth(e.x, e.z) >= 0.85) {
          e.state = 'frolic';
          e.stateTimer = 2.0 + this.rng() * 2.5;
          e.cooldown = 4.5 + this.rng() * 4.0;
          this.emitWaterSplash('splash', e.x, e.z, 0.85, 0.05);
        }
      } else if (e.state === 'hop') {
        // Parabolic playful river hop (inspired by Beaver.tsx dolphin hop)
        e.vy -= GRAVITY * dt;
        e.x += e.vx * dt;
        e.z = clamp(e.z + e.vz * dt, minZ, maxZ);
        e.y += e.vy * dt;

        // Pitch up on ascent, dive nose-down on re-entry
        e.pitch = clamp(-e.vy * 0.11, -0.78, 0.78);
        e.roll = Math.sin(e.phase * 1.2) * 0.18;

        if (e.y <= surfaceY && e.vy < 0) {
          e.y = surfaceY;
          e.vy = 0;
          e.pitch = 0;
          e.state = 'frolic';
          e.stateTimer = 2.0 + this.rng() * 3.0;
          e.cooldown = 2.5 + this.rng() * 3.5;
          this.emitWaterSplash('splash', e.x, e.z, 0.75, 0.05);
        }
      } else if (e.state === 'eat') {
        // Brief joyful floating munch after catching a fish or frog
        e.vx *= 0.85;
        e.vz *= 0.85;
        e.y += (surfaceY + 0.08 - e.y) * Math.min(1, dt * 6.0);
        e.pitch = -0.15 + Math.sin(e.phase * 2.0) * 0.12;
        e.roll = Math.sin(e.phase * 1.5) * 0.25;
        if (e.stateTimer <= 0) {
          e.state = 'frolic';
          e.stateTimer = 2.5 + this.rng() * 3.0;
        }
      } else if (e.state === 'hunt') {
        // Stalk & catch live fish (targetIdx >= 0) or prey-switched frog (targetIdx <= -2)
        const isFrogTarget = e.targetIdx <= -2;
        const preyIdx = isFrogTarget ? -(e.targetIdx + 2) : e.targetIdx;
        const prey = isFrogTarget
          ? (preyIdx >= 0 && preyIdx < frogCap ? this.frogs[preyIdx] : null)
          : (preyIdx >= 0 && preyIdx < fishCap ? this.fish[preyIdx] : null);

        if (!prey || !prey.active || e.stateTimer <= 0) {
          e.targetIdx = -1;
          e.state = 'frolic';
          e.stateTimer = e.energy < 0.35 ? 0.8 : 2.0 + this.rng() * 2.5;
        } else {
          const dx = prey.x - e.x;
          const dz = prey.z - e.z;
          const distSq = dx * dx + dz * dz;
          const catchDistSq = isFrogTarget ? 2.56 : 1.96;
          if (distSq < catchDistSq) {
            // Caught and ate prey!
            prey.active = false;
            if (isFrogTarget) {
              this.frogsEatenCount++;
              e.energy = Math.min(1.0, e.energy + 0.26);
            } else {
              this.fishEatenCount++;
              e.energy = Math.min(1.0, e.energy + 0.42);
            }
            e.targetIdx = -1;
            e.state = 'eat';
            e.stateTimer = 1.6;
            this.emitWaterSplash('splash', e.x, e.z, 0.55, 0.05);
          } else {
            const dist = Math.sqrt(distSq);
            const huntSpd = SPECIES_CONFIGS.otter.baseSpeed * 1.25;
            const desiredYaw = Math.atan2(dx, dz);
            e.yaw = lerpAngle(e.yaw, desiredYaw, dt * 7.5);
            const nextX = e.x + (dx / dist) * huntSpd * dt;
            const nextZ = clamp(e.z + (dz / dist) * huntSpd * dt, minZ, maxZ);
            // Respect water depth / dry dam crests during chase
            if (this.world.getWaterDepth(nextX, nextZ) >= 0.20) {
              e.vx = (dx / dist) * huntSpd;
              e.vz = (dz / dist) * huntSpd;
              e.x = nextX;
              e.z = nextZ;
            } else {
              // Dam/bank blocks hunt — abort and cruise back into water
              e.targetIdx = -1;
              e.state = 'frolic';
              e.stateTimer = 1.2;
            }
            e.y += (surfaceY - 0.12 - e.y) * Math.min(1, dt * 7.0);
            e.pitch = 0.1;
            e.roll = Math.sin(e.phase * 1.6) * 0.16;
          }
        }
      } else {
        // 'frolic': organic river-corridor & cove waypoint cruising with steering-commitment hysteresis
        e.turnCommitTimer = Math.max(0, e.turnCommitTimer - dt);
        const wdx = e.targetX - e.x;
        const wdz = e.targetZ - e.z;
        const wpDistSq = wdx * wdx + wdz * wdz;
        const needNewWp = wpDistSq < 6.25 || this.world.getWaterDepth(e.targetX, e.targetZ) < 0.25;

        if (needNewWp) {
          // Pick a wet waypoint (depth >= 0.25) 10-25m along the river/pond
          let picked = false;
          for (let attempt = 0; attempt < 8; attempt++) {
            let cz: number;
            if (attempt === 0 && Math.abs(e.z - playerZ) < 40 && this.rng() < 0.2) {
              cz = clamp(playerZ + (this.rng() - 0.5) * 16, minZ, maxZ);
            } else {
              const dir = this.rng() < 0.5 ? 1 : -1;
              cz = clamp(e.z + dir * (10 + this.rng() * 15), minZ, maxZ);
            }
            const rx = this.world.getRiverCenter(cz);
            const cx = rx + (this.rng() - 0.5) * (rw * 1.5);
            if (this.world.getWaterDepth(cx, cz) >= 0.25) {
              e.targetX = cx;
              e.targetZ = cz;
              picked = true;
              break;
            }
          }
          if (!picked) {
            const cz = clamp(e.z + (this.rng() - 0.5) * 18, minZ, maxZ);
            e.targetX = this.world.getRiverCenter(cz);
            e.targetZ = cz;
          }
        }

        // Otter-to-otter separation (1.4m) so packmates never stack or conga-line
        let sepX = 0;
        let sepZ = 0;
        for (let m = 0; m < cap; m++) {
          if (m === i) continue;
          const mate = this.otters[m];
          if (!mate.active) continue;
          const sx = e.x - mate.x;
          const sz = e.z - mate.z;
          const sSq = sx * sx + sz * sz;
          if (sSq < 1.96 && sSq > 0.0001) {
            const d = Math.sqrt(sSq);
            const push = ((1.4 - d) / d) * 2.5;
            sepX += sx * push;
            sepZ += sz * push;
          }
        }

        const maxYawStep = 2.4 * dt; // Capped yaw rate <= 2.4 rad/s eliminates high-frequency twitching
        if (e.turnCommitTimer > 0 && e.turnBias !== 0) {
          // Commit cleanly to chosen turn side while clearing bank/dam
          e.yaw += e.turnBias * Math.min(maxYawStep, 2.0 * dt);
        } else {
          const steerX = (e.targetX - e.x) + sepX * 2.0;
          const steerZ = (e.targetZ - e.z) + sepZ * 2.0;
          const desiredYaw = Math.atan2(steerX, steerZ);
          e.yaw = stepAngleCapped(e.yaw, desiredYaw, maxYawStep);
        }

        const cruiseSpd = SPECIES_CONFIGS.otter.baseSpeed * 0.72;
        const fDirX = Math.sin(e.yaw);
        const fDirZ = Math.cos(e.yaw);

        // Probe ahead 1.8m for dry bank / dam crest
        const probeX = e.x + fDirX * 1.8;
        const probeZ = clamp(e.z + fDirZ * 1.8, minZ, maxZ);
        const nextX = e.x + fDirX * cruiseSpd * dt;
        const nextZ = clamp(e.z + fDirZ * cruiseSpd * dt, minZ, maxZ);

        if (this.world.getWaterDepth(probeX, probeZ) >= 0.22 && this.world.getWaterDepth(nextX, nextZ) >= 0.20) {
          e.vx = fDirX * cruiseSpd;
          e.vz = fDirZ * cruiseSpd;
          e.x = nextX;
          e.z = nextZ;
        } else {
          // Commit to the deeper turn side (or toward river center) for 0.65-0.95s
          // to prevent high-frequency twitching while deflecting cleanly off dry dam walls.
          if (e.turnCommitTimer <= 0 || e.turnBias === 0) {
            const leftYaw = e.yaw + 0.85;
            const rightYaw = e.yaw - 0.85;
            const dLeft = this.world.getWaterDepth(e.x + Math.sin(leftYaw) * 2.2, clamp(e.z + Math.cos(leftYaw) * 2.2, minZ, maxZ));
            const dRight = this.world.getWaterDepth(e.x + Math.sin(rightYaw) * 2.2, clamp(e.z + Math.cos(rightYaw) * 2.2, minZ, maxZ));
            if (Math.abs(dLeft - dRight) > 0.05) {
              e.turnBias = dLeft > dRight ? 1 : -1;
            } else {
              const rx = this.world.getRiverCenter(e.z);
              const cross = fDirZ * (rx - e.x);
              e.turnBias = cross >= 0 ? 1 : -1;
            }
            e.turnCommitTimer = 0.65 + this.rng() * 0.30;
          }

          e.yaw += e.turnBias * maxYawStep;
          const tDirX = Math.sin(e.yaw);
          const tDirZ = Math.cos(e.yaw);
          const safeX = e.x + tDirX * cruiseSpd * 0.65 * dt;
          const safeZ = clamp(e.z + tDirZ * cruiseSpd * 0.65 * dt, minZ, maxZ);
          if (this.world.getWaterDepth(safeX, safeZ) >= 0.16) {
            e.x = safeX;
            e.z = safeZ;
          }
          // Pick an immediate deflected target away from the dam/bank so otter never stalls
          e.targetX = e.x + tDirX * 10.0;
          e.targetZ = clamp(e.z + tDirZ * 10.0, minZ, maxZ);
        }

        e.y += (surfaceY + Math.sin(e.phase) * 0.08 - e.y) * Math.min(1, dt * 7.0);
        e.pitch = Math.sin(e.phase * 0.8) * 0.08;
        e.roll = Math.sin(e.phase * 1.1) * 0.18;

        // Well-fed otters (energy > 0.75) recruit a pup into an inactive slot up to cap
        if (e.energy > 0.75 && e.cooldown <= 0 && activeOtters < cap) {
          for (let p = 0; p < cap; p++) {
            if (!this.otters[p].active) {
              this.spawnOtterSlot(p, e.z);
              const pup = this.otters[p];
              pup.x = e.x + (this.rng() - 0.5) * 2.0;
              pup.z = clamp(e.z + (this.rng() - 0.5) * 2.0, minZ, maxZ);
              pup.homeX = e.homeX;
              pup.homeZ = e.homeZ;
              pup.groupId = e.groupId;
              pup.scale = 0.72;
              pup.stage = 0;
              pup.energy = 0.72;
              e.energy -= 0.18;
              e.cooldown = 12.0;
              activeOtters++;
              break;
            }
          }
        }

        // Hungry (energy < 0.42) prioritizes focused hunting; otherwise mix hunting, belly slides & joyful hops
        const isHungry = e.energy < 0.42;
        if (e.stateTimer <= 0 || isHungry) {
          let nearestFish = -1;
          let nearestFishDistSq = isHungry ? 484 : 324; // 22m when hungry, 18m casual
          for (let f = 0; f < fishCap; f++) {
            const fi = this.fish[f];
            if (!fi.active) continue;
            const fdx = fi.x - e.x;
            const fdz = fi.z - e.z;
            const dSq = fdx * fdx + fdz * fdz;
            if (dSq < nearestFishDistSq) {
              nearestFishDistSq = dSq;
              nearestFish = f;
            }
          }

          if (nearestFish >= 0 && (isHungry || this.rng() < 0.55)) {
            e.state = 'hunt';
            e.targetIdx = nearestFish;
            e.stateTimer = 5.5;
          } else if (isHungry) {
            // Prey-switch to frogs near lilypads when no fish are within hunt range
            let nearestFrog = -1;
            let nearestFrogDistSq = 324; // 18m
            for (let fr = 0; fr < frogCap; fr++) {
              const fg = this.frogs[fr];
              if (!fg.active) continue;
              const fdx = fg.x - e.x;
              const fdz = fg.z - e.z;
              const dSq = fdx * fdx + fdz * fdz;
              if (dSq < nearestFrogDistSq) {
                nearestFrogDistSq = dSq;
                nearestFrog = fr;
              }
            }
            if (nearestFrog >= 0) {
              e.state = 'hunt';
              e.targetIdx = -(nearestFrog + 2);
              e.stateTimer = 4.5;
            } else {
              e.stateTimer = 1.5;
            }
          } else if (
            e.cooldown <= 0 &&
            e.energy > 0.5 &&
            this.world.getWaterDepth(e.x, e.z) <= 0.75 &&
            Math.abs(e.x - this.world.getRiverCenter(e.z)) > rw * 0.55 &&
            this.rng() < 0.35
          ) {
            // Playful mud-bank belly slide into the river!
            e.state = 'slide';
            e.stateTimer = 0.85 + this.rng() * 0.45;
            this.otterSlidesCount++;
          } else if (e.cooldown <= 0 && e.energy > 0.45) {
            // Launch joyful river hop!
            e.state = 'hop';
            e.vy = 5.8 + this.rng() * 1.8;
            const hopDir = e.yaw;
            const hopSpeed = SPECIES_CONFIGS.otter.baseSpeed * 1.15;
            e.vx = Math.sin(hopDir) * hopSpeed;
            e.vz = Math.cos(hopDir) * hopSpeed;
            this.otterHopCount++;
            this.emitWaterSplash('otter_hop', e.x, e.z, 0.8, 0.05);
          } else {
            e.stateTimer = 1.5 + this.rng() * 2.5;
          }
        }
      }

      sanitizeEntity(e);
    }

    // Slow watershed re-colonization if active otters < 2 and fish are abundant (>= 12)
    if (activeOtters < Math.min(2, cap) && this.cachedActiveFishCount >= 12) {
      this.otterRecolonizeTimer += dt;
      if (this.otterRecolonizeTimer >= 8.0) {
        this.otterRecolonizeTimer = 0;
        for (let i = 0; i < cap; i++) {
          if (!this.otters[i].active) {
            this.spawnOtterSlot(i, playerZ);
            break;
          }
        }
      }
    } else {
      this.otterRecolonizeTimer = 0;
    }
  }

  // ── 7. Soaring Coastal Gulls (Thermal Circles & Occasional Swoops) ───────
  private tickGulls(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('gull', this.simQuality);
    const minZ = SPECIES_CONFIGS.gull.elevationBand.minZ;
    const maxZ = SPECIES_CONFIGS.gull.elevationBand.maxZ;

    for (let i = 0; i < this.gulls.length; i++) {
      const e = this.gulls[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) {
        this.spawnGullSlot(i);
      }

      // Far-zone sleep (>120m from player): step every 5th tick
      const pdx = e.x - playerX;
      const pdz = e.z - playerZ;
      let stepDt = dt;
      if (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ) {
        if ((this.tickCount + i) % 5 !== 0) continue;
        stepDt = Math.min(dt * 5, 0.25);
      }

      e.phase += stepDt * 3.8;
      e.cooldown -= stepDt;
      e.stateTimer -= stepDt;

      const orbitDir = i % 2 === 0 ? 1 : -1;
      const radius = 16 + (i % 4) * 6;
      const angSpeed = (0.34 + (i % 3) * 0.06) * orbitDir;
      const angle = this.simTime * angSpeed + i * 1.37;
      const targetX = e.homeX + Math.cos(angle) * radius;
      const targetZ = clamp(e.homeZ + Math.sin(angle) * radius, minZ, maxZ);

      let targetY = -15 + 10 + (i % 5) * 2.0 + Math.sin(e.phase * 0.5) * 1.4;
      if (e.state === 'swoop') {
        targetY = -15 + 2.4;
        if (e.stateTimer <= 0) {
          e.state = 'glide';
          e.stateTimer = 6 + this.rng() * 8;
          e.cooldown = 8 + this.rng() * 10;
        }
      } else if (e.cooldown <= 0 && this.rng() < 0.015) {
        e.state = 'swoop';
        e.stateTimer = 2.4 + this.rng() * 1.4;
      }

      const dx = targetX - e.x;
      const dz = targetZ - e.z;
      const dist = Math.sqrt(dx * dx + dz * dz) || 1;
      const spd = SPECIES_CONFIGS.gull.baseSpeed * (e.state === 'swoop' ? 1.25 : 1.0);
      e.vx += ((dx / dist) * spd - e.vx) * Math.min(1, stepDt * 3.2);
      e.vz += ((dz / dist) * spd - e.vz) * Math.min(1, stepDt * 3.2);
      e.x += e.vx * stepDt;
      e.z = clamp(e.z + e.vz * stepDt, minZ, maxZ);
      const prevY = e.y;
      e.y += (targetY - e.y) * Math.min(1, stepDt * 2.2);

      e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), stepDt * 4.5);
      e.pitch = clamp(-(e.y - prevY) / Math.max(0.01, stepDt) * 0.08, -0.45, 0.45);
      // Realistic banking roll into thermal turns
      e.roll = lerpAngle(e.roll, orbitDir * 0.32 + Math.sin(e.phase * 1.4) * 0.08, stepDt * 3.5);
      sanitizeEntity(e);
    }
  }

  // ── 8. Estuary Harbor Seals (Sandy Spit Basking & Surf Patrol) ───────────
  private tickSeals(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('seal', this.simQuality);
    const minZ = SPECIES_CONFIGS.seal.elevationBand.minZ;
    const maxZ = SPECIES_CONFIGS.seal.elevationBand.maxZ;

    for (let i = 0; i < this.seals.length; i++) {
      const e = this.seals[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) {
        this.spawnSealSlot(i);
      }

      // Far-zone sleep (>120m from player): step every 5th tick
      const pdx = e.x - playerX;
      const pdz = e.z - playerZ;
      const pDistSq = pdx * pdx + pdz * pdz;
      let stepDt = dt;
      if (pDistSq > FAR_ZONE_SLEEP_DIST_SQ) {
        if ((this.tickCount + i) % 5 !== 0) continue;
        stepDt = Math.min(dt * 5, 0.25);
      }

      e.phase += stepDt * 4.2;
      e.stateTimer -= stepDt;
      e.cooldown -= stepDt;

      const waterY = this.getLiveWaterHeight(e.x, e.z);
      const terrainY = this.world.getTerrainHeight(e.x, e.z);

      if (e.state === 'bask') {
        // Basking on sandy coastal spit; slide into surf when beaver approaches (<10m) or timer expires
        e.vx *= 0.85;
        e.vz *= 0.85;
        e.y += (Math.max(terrainY + 0.14, waterY - 0.08) - e.y) * Math.min(1, stepDt * 4.0);
        e.pitch = 0.04 + Math.sin(e.phase * 0.6) * 0.04;
        e.roll = Math.sin(e.phase * 0.4) * 0.06;

        if (pDistSq < 100 || e.stateTimer <= 0) {
          e.state = 'swim';
          e.stateTimer = 8 + this.rng() * 8;
          const riverX = this.world.getRiverCenter(e.z);
          e.targetX = this.clampEstuarySafeX(riverX + (this.rng() - 0.5) * 20, e.z, waterY);
          e.targetZ = clamp(e.z + (this.rng() - 0.5) * 24, minZ, maxZ);
          this.emitWaterSplash('splash', e.x, e.z, 0.6, 0.05, true);
        }
      } else {
        // Swimming smoothly through estuary surf alongside the orcas
        const dx = e.targetX - e.x;
        const dz = e.targetZ - e.z;
        const distSq = dx * dx + dz * dz;
        if (distSq < 9.0) {
          if (e.stateTimer <= 0 && this.rng() < 0.45) {
            // Haul back out toward home sandy spit
            e.targetX = e.homeX;
            e.targetZ = e.homeZ;
            const hdx = e.homeX - e.x;
            const hdz = e.homeZ - e.z;
            if (hdx * hdx + hdz * hdz < 9.0) {
              e.state = 'bask';
              e.stateTimer = 6 + this.rng() * 8;
            }
          } else {
            const nextZ = clamp(e.homeZ + (this.rng() - 0.5) * 28, minZ, maxZ);
            const rx = this.world.getRiverCenter(nextZ);
            e.targetX = this.clampEstuarySafeX(rx + (this.rng() - 0.5) * 22, nextZ, waterY);
            e.targetZ = nextZ;
          }
        } else {
          const dist = Math.sqrt(distSq);
          const spd = SPECIES_CONFIGS.seal.baseSpeed;
          e.vx += ((dx / dist) * spd - e.vx) * Math.min(1, stepDt * 3.5);
          e.vz += ((dz / dist) * spd - e.vz) * Math.min(1, stepDt * 3.5);
          e.x += e.vx * stepDt;
          e.z = clamp(e.z + e.vz * stepDt, minZ, maxZ);
          e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), stepDt * 4.0);
        }

        const surfTargetY = Math.max(terrainY + 0.16, waterY - 0.12 + Math.sin(e.phase * 1.1) * 0.1);
        e.y += (surfTargetY - e.y) * Math.min(1, stepDt * 5.0);
        e.pitch = -Math.cos(e.phase * 1.1) * 0.1;
        e.roll = Math.sin(e.phase * 0.9) * 0.12;
      }

      sanitizeEntity(e);
    }
  }

  // ── 9. Wetland Cast Spawner (Herons on Cattails, Duck Families, Insects) ─
  private tryPopulateWetlandCast(_playerZ: number, initialBurst: boolean) {
    // 1. Great Blue Herons: tie to cattail marsh fringes (or shallow calm lily edges)
    const heronCap = getSpeciesCap('heron', this.simQuality);
    let activeHerons = 0;
    for (let i = 0; i < heronCap; i++) if (this.herons[i].active) activeHerons++;
    const targetHerons = this.cattailCount > 0
      ? Math.min(heronCap, Math.max(1, Math.ceil(this.cattailCount * 0.25)))
      : (this.lilyCount >= 4 ? 1 : 0);

    if (activeHerons < targetHerons) {
      const toSpawn = initialBurst ? targetHerons - activeHerons : 1;
      let spawned = 0;
      for (let i = 0; i < heronCap && spawned < toSpawn; i++) {
        if (this.herons[i].active) continue;
        let hx: number;
        let hz: number;
        if (this.cattailCount > 0) {
          const ci = Math.floor(this.rng() * this.cattailCount) * 3;
          hx = this.cattailCoords[ci] + (this.rng() - 0.5) * 2.5;
          hz = clamp(this.cattailCoords[ci + 2] + (this.rng() - 0.5) * 2.5, -62, 128);
        } else if (this.lilyCount > 0) {
          const li = Math.floor(this.rng() * this.lilyCount) * 3;
          hx = this.lilyCoords[li] + (this.rng() - 0.5) * 3.0;
          hz = clamp(this.lilyCoords[li + 2] + (this.rng() - 0.5) * 3.0, -62, 128);
        } else {
          continue;
        }
        const e = this.herons[i];
        e.active = true;
        e.x = hx;
        e.z = hz;
        e.y = Math.max(this.world.getTerrainHeight(hx, hz), this.getLiveWaterHeight(hx, hz) - 0.35);
        e.homeX = hx;
        e.homeZ = hz;
        e.targetX = hx;
        e.targetZ = hz;
        e.vx = 0;
        e.vy = 0;
        e.vz = 0;
        e.yaw = this.rng() * Math.PI * 2;
        e.pitch = 0;
        e.roll = 0;
        e.phase = this.rng() * Math.PI * 2;
        e.scale = 0.92 + this.rng() * 0.16;
        e.state = 'stalk';
        e.stateTimer = 3 + this.rng() * 4;
        e.cooldown = 1.5;
        spawned++;
      }
    }

    // 2. Mallard Duck Families (mother stage=2 + ducklings stage=0) in calm lily ponds
    const duckCap = getSpeciesCap('duck', this.simQuality);
    let activeDucks = 0;
    for (let i = 0; i < duckCap; i++) if (this.ducks[i].active) activeDucks++;
    const targetDucks = this.lilyCount >= 2
      ? Math.min(duckCap, Math.max(3, Math.min(duckCap, Math.ceil(this.lilyCount * 0.65))))
      : 0;

    if (activeDucks < targetDucks && this.lilyCount > 0) {
      const toSpawn = initialBurst ? Math.min(4, targetDucks - activeDucks) : 1;
      let spawned = 0;
      for (let i = 0; i < duckCap && spawned < toSpawn; i++) {
        if (this.ducks[i].active) continue;
        const li = Math.floor(this.rng() * this.lilyCount) * 3;
        const dx = this.lilyCoords[li] + (this.rng() - 0.5) * 4.0;
        const dz = clamp(this.lilyCoords[li + 2] + (this.rng() - 0.5) * 4.0, -62, 128);
        const depth = this.world.getWaterDepth(dx, dz);
        const speedSq = this.world.getWaterSpeedSq(dx, dz);
        if (depth < POND_HYDROLOGY.calmDepthMin || speedSq >= 2.25) continue;

        const isMother = i % 4 === 0;
        const e = this.ducks[i];
        e.active = true;
        e.x = dx;
        e.z = dz;
        e.y = this.getLiveWaterHeight(dx, dz) + 0.04;
        e.homeX = dx;
        e.homeZ = dz;
        e.targetX = dx + (this.rng() - 0.5) * 6;
        e.targetZ = dz + (this.rng() - 0.5) * 6;
        e.vx = 0;
        e.vy = 0;
        e.vz = 0;
        e.yaw = this.rng() * Math.PI * 2;
        e.pitch = 0;
        e.roll = 0;
        e.phase = this.rng() * Math.PI * 2;
        e.stage = isMother ? 2 : 0;
        e.scale = isMother ? 1.0 : 0.48;
        e.groupId = Math.floor(i / 4);
        e.state = 'glide';
        e.stateTimer = 4 + this.rng() * 5;
        e.cooldown = 0;
        spawned++;
      }
    }

    // 3. Pond Dragonflies (day) & Fireflies (dusk/night) over calm lilypad wetlands
    const insectCap = getSpeciesCap('insect', this.simQuality);
    let activeInsects = 0;
    for (let i = 0; i < insectCap; i++) if (this.insects[i].active) activeInsects++;
    const targetInsects = this.lilyCount > 0
      ? Math.min(insectCap, Math.max(4, Math.min(insectCap, this.lilyCount * 2)))
      : 0;

    if (activeInsects < targetInsects && this.lilyCount > 0) {
      const toSpawn = initialBurst ? Math.min(10, targetInsects - activeInsects) : 2;
      let spawned = 0;
      for (let i = 0; i < insectCap && spawned < toSpawn; i++) {
        if (this.insects[i].active) continue;
        const li = Math.floor(this.rng() * this.lilyCount) * 3;
        const ix = this.lilyCoords[li] + (this.rng() - 0.5) * 5.0;
        const iz = clamp(this.lilyCoords[li + 2] + (this.rng() - 0.5) * 5.0, -68, 134);
        const waterY = this.getLiveWaterHeight(ix, iz);
        const e = this.insects[i];
        e.active = true;
        e.x = ix;
        e.z = iz;
        e.y = waterY + 0.7 + this.rng() * 1.4;
        e.homeX = ix;
        e.homeZ = iz;
        e.targetX = ix;
        e.targetZ = iz;
        e.vx = 0;
        e.vy = 0;
        e.vz = 0;
        e.yaw = this.rng() * Math.PI * 2;
        e.pitch = 0;
        e.roll = 0;
        e.phase = this.rng() * Math.PI * 2;
        e.scale = 0.85 + this.rng() * 0.35;
        e.stage = this.isDuskOrNight() ? 1 : 0;
        e.state = this.isDuskOrNight() ? 'firefly' : 'dragonfly';
        e.stateTimer = 2 + this.rng() * 3;
        spawned++;
      }
    }
  }

  // ── 10. Alpine Mountain Goats (Steep Humboldt Ridges) ────────────────────
  private spawnInitialGoats() {
    const cap = getSpeciesCap('goat', this.simQuality);
    const zAnchors = [-85, -115, -145, -175, -200];
    for (let i = 0; i < cap; i++) {
      const e = this.goats[i];
      const z = zAnchors[i % zAnchors.length] + (this.rng() - 0.5) * 16;
      const side = i % 2 === 0 ? 1 : -1;
      const x = side * (POND_HYDROLOGY.mountainRidgeAbsX + 6 + this.rng() * 18);
      const y = this.world.getTerrainHeight(x, z);
      e.active = true;
      e.x = x;
      e.y = y;
      e.z = z;
      e.homeX = x;
      e.homeZ = z;
      e.targetX = x;
      e.targetZ = z;
      e.yaw = this.rng() * Math.PI * 2;
      e.phase = this.rng() * Math.PI * 2;
      e.scale = 0.9 + this.rng() * 0.2;
      e.state = 'graze';
      e.stateTimer = 3 + this.rng() * 4;
    }
  }

  private tickGoats(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('goat', this.simQuality);
    const minZ = SPECIES_CONFIGS.goat.elevationBand.minZ;
    const maxZ = SPECIES_CONFIGS.goat.elevationBand.maxZ;
    for (let i = 0; i < this.goats.length; i++) {
      const e = this.goats[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) continue;
      const pdx = e.x - playerX;
      const pdz = e.z - playerZ;
      if (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ && (this.tickCount + i) % 8 !== 0) continue;
      const stepDt = (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ) ? Math.min(dt * 8, 0.25) : dt;

      e.phase += stepDt * 4.2;
      e.stateTimer -= stepDt;
      if (e.stateTimer <= 0) {
        const side = e.homeX >= 0 ? 1 : -1;
        if (e.state === 'graze') {
          e.state = 'hop_ledge';
          e.stateTimer = 2.5 + this.rng() * 3.0;
          e.targetX = side * (POND_HYDROLOGY.mountainRidgeAbsX + 5 + this.rng() * 20);
          e.targetZ = clamp(e.homeZ + (this.rng() - 0.5) * 28, minZ, maxZ);
        } else {
          e.state = 'graze';
          e.stateTimer = 3.5 + this.rng() * 4.5;
        }
      }

      if (e.state === 'hop_ledge') {
        const dx = e.targetX - e.x;
        const dz = e.targetZ - e.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > 1.0) {
          const d = Math.sqrt(dSq);
          const spd = SPECIES_CONFIGS.goat.baseSpeed;
          e.x += (dx / d) * spd * stepDt;
          e.z = clamp(e.z + (dz / d) * spd * stepDt, minZ, maxZ);
          e.yaw = lerpAngle(e.yaw, Math.atan2(dx, dz), stepDt * 5.0);
          e.y = this.world.getTerrainHeight(e.x, e.z) + Math.abs(Math.sin(e.phase * 1.8)) * 0.35;
          e.pitch = -0.1;
        } else {
          e.state = 'graze';
          e.stateTimer = 3.5 + this.rng() * 4.0;
        }
      } else {
        e.y = this.world.getTerrainHeight(e.x, e.z);
        e.pitch = 0.22 + Math.sin(e.phase * 1.2) * 0.08;
      }
      e.roll = 0;
      sanitizeEntity(e);
    }
  }

  // ── 11. American Dippers (Headwater Riffle Divers) ───────────────────────
  private spawnInitialDippers() {
    const cap = getSpeciesCap('dipper', this.simQuality);
    const rw = this.world.getRiverWidth();
    for (let i = 0; i < cap; i++) {
      const e = this.dippers[i];
      const z = -82 - i * 26 + (this.rng() - 0.5) * 10;
      const rx = this.world.getRiverCenter(z);
      const side = i % 2 === 0 ? 1 : -1;
      e.active = true;
      e.x = rx + side * (rw * 0.85);
      e.z = z;
      e.y = this.world.getTerrainHeight(e.x, e.z) + 0.15;
      e.homeX = e.x;
      e.homeZ = z;
      e.targetX = e.x;
      e.targetZ = z;
      e.yaw = this.rng() * Math.PI * 2;
      e.phase = this.rng() * Math.PI * 2;
      e.scale = 0.9 + this.rng() * 0.2;
      e.state = 'bob';
      e.stateTimer = 2 + this.rng() * 3;
    }
  }

  private tickDippers(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('dipper', this.simQuality);
    const rw = this.world.getRiverWidth();
    const minZ = SPECIES_CONFIGS.dipper.elevationBand.minZ;
    const maxZ = SPECIES_CONFIGS.dipper.elevationBand.maxZ;
    for (let i = 0; i < this.dippers.length; i++) {
      const e = this.dippers[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) continue;
      const pdx = e.x - playerX;
      const pdz = e.z - playerZ;
      if (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ && (this.tickCount + i) % 8 !== 0) continue;
      const stepDt = (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ) ? Math.min(dt * 8, 0.25) : dt;

      e.phase += stepDt * 9.0;
      e.stateTimer -= stepDt;
      if (e.stateTimer <= 0) {
        if (e.state === 'bob') {
          e.state = 'dive';
          e.stateTimer = 1.6 + this.rng() * 1.4;
          const tz = clamp(e.homeZ + (this.rng() - 0.5) * 14, minZ, maxZ);
          e.targetX = this.world.getRiverCenter(tz) + (this.rng() - 0.5) * rw * 0.8;
          e.targetZ = tz;
        } else {
          e.state = 'bob';
          e.stateTimer = 2.5 + this.rng() * 3.0;
          e.targetX = e.homeX;
          e.targetZ = e.homeZ;
        }
      }

      const dx = e.targetX - e.x;
      const dz = e.targetZ - e.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > 0.25) {
        const d = Math.sqrt(dSq);
        const spd = SPECIES_CONFIGS.dipper.baseSpeed;
        e.x += (dx / d) * spd * stepDt;
        e.z = clamp(e.z + (dz / d) * spd * stepDt, minZ, maxZ);
        e.yaw = lerpAngle(e.yaw, Math.atan2(dx, dz), stepDt * 8.0);
      }
      const surfY = Math.max(this.world.getTerrainHeight(e.x, e.z), this.getLiveWaterHeight(e.x, e.z));
      e.y = e.state === 'dive' ? surfY + 0.08 : surfY + 0.2 + Math.abs(Math.sin(e.phase)) * 0.14;
      e.pitch = e.state === 'dive' ? 0.35 : Math.sin(e.phase) * 0.12;
      sanitizeEntity(e);
    }
  }

  // ── 12. Migrating Pacific Salmon (Estuary -> Spillway Leaps -> Headwaters)
  private spawnInitialSalmon() {
    const cap = getSpeciesCap('salmon', this.simQuality);
    const rw = this.world.getRiverWidth();
    for (let i = 0; i < cap; i++) {
      this.spawnSalmonSlot(i, rw, 155 - (i / Math.max(1, cap)) * 220);
    }
  }

  private spawnSalmonSlot(i: number, rw: number, startZ: number) {
    const e = this.salmon[i];
    const z = clamp(startZ, -125, 160);
    const rx = this.world.getRiverCenter(z);
    const x = rx + (this.rng() - 0.5) * (rw * 0.9);
    const wy = this.getLiveWaterHeight(x, z);
    e.active = true;
    e.x = x;
    e.z = z;
    e.y = wy - 0.25;
    e.homeX = rx;
    e.homeZ = z;
    e.vx = 0;
    e.vy = 0;
    e.vz = -SPECIES_CONFIGS.salmon.baseSpeed;
    e.yaw = Math.PI; // Facing upstream (-Z)
    e.pitch = 0;
    e.roll = 0;
    e.phase = this.rng() * Math.PI * 2;
    e.scale = 0.9 + this.rng() * 0.25;
    e.state = 'migrate';
    e.stateTimer = 4 + this.rng() * 4;
    e.cooldown = 1.0 + this.rng() * 2.0;
  }

  private tickSalmon(dt: number, _playerX: number, _playerZ: number) {
    const cap = getSpeciesCap('salmon', this.simQuality);
    const bearCap = getSpeciesCap('bear', this.simQuality);
    const rw = this.world.getRiverWidth();
    const minZ = SPECIES_CONFIGS.salmon.elevationBand.minZ;
    const maxZ = SPECIES_CONFIGS.salmon.elevationBand.maxZ;

    for (let i = 0; i < this.salmon.length; i++) {
      const e = this.salmon[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) {
        // Continuous seasonal run replenishing from the estuary mouth
        if (this.rng() < dt * 0.35) {
          this.spawnSalmonSlot(i, rw, 148 + this.rng() * 14);
        }
        continue;
      }

      e.phase += dt * 10.5;
      e.cooldown -= dt;
      e.stateTimer -= dt;

      if (e.state === 'leap') {
        // Dramatic upstream parabolic dam/spillway leap!
        e.arcProgress += dt / Math.max(0.25, e.arcDuration);
        if (e.arcProgress >= 1.0) {
          e.x = e.targetX;
          e.z = clamp(e.targetZ, minZ, maxZ);
          e.y = this.getLiveWaterHeight(e.x, e.z) - 0.18;
          e.pitch = 0;
          e.state = 'migrate';
          e.cooldown = 2.5 + this.rng() * 2.0;
          this.emitWaterSplash('splash', e.x, e.z, 0.75, 0.05);
        } else {
          const t = e.arcProgress;
          e.x = e.arcStartX + (e.targetX - e.arcStartX) * t;
          e.z = clamp(e.arcStartZ + (e.targetZ - e.arcStartZ) * t, minZ, maxZ);
          const baseY = e.arcStartY + (e.targetY - e.arcStartY) * t;
          e.y = baseY + 4.0 * e.arcHeight * t * (1.0 - t);
          e.pitch = clamp(-(1.0 - 2.0 * t) * 0.85, -0.85, 0.85);
          e.roll = Math.sin(e.phase * 1.6) * 0.28;
        }
        sanitizeEntity(e);
        continue;
      }

      // Check headwater completion & grizzly bear riffle catch!
      if (e.z <= -80) {
        let caughtByBear = false;
        for (let b = 0; b < bearCap; b++) {
          const bear = this.bears[b];
          if (!bear.active) continue;
          const bdx = bear.x - e.x;
          const bdz = bear.z - e.z;
          if (bdx * bdx + bdz * bdz < 36) {
            // Pull bear toward riffle salmon & occasionally scoop one!
            bear.state = 'fish_riffle';
            bear.targetX = e.x;
            bear.targetZ = e.z;
            if (bdx * bdx + bdz * bdz < 9.0 && this.rng() < dt * 0.9) {
              this.bearSalmonCaughtCount++;
              this.emitWaterSplash('splash', e.x, e.z, 0.95, 0.05);
              this.spawnSalmonSlot(i, rw, 145 + this.rng() * 16);
              caughtByBear = true;
              break;
            }
          }
        }
        if (caughtByBear) continue;
      }

      // Spawned at top headwaters -> recycle fresh migrant at estuary
      if (e.z <= minZ + 8) {
        this.spawnSalmonSlot(i, rw, 148 + this.rng() * 15);
        continue;
      }

      // Upstream migration toward river center (-Z)
      const lookZ = clamp(e.z - 2.4, minZ, maxZ);
      const riverX = this.world.getRiverCenter(lookZ);
      const targetX = riverX + Math.sin(this.simTime * 0.6 + i) * (rw * 0.35);
      const dx = targetX - e.x;
      const dz = -2.4;
      const dLen = Math.sqrt(dx * dx + dz * dz) || 1;
      const spd = SPECIES_CONFIGS.salmon.baseSpeed;
      const nextX = e.x + (dx / dLen) * spd * dt;
      const nextZ = clamp(e.z + (dz / dLen) * spd * dt, minZ, maxZ);

      const inActiveGrid = this.world.getSurfaceHeight(e.x, e.z) > -50;
      const aheadDepth = inActiveGrid ? this.world.getWaterDepth(nextX, nextZ) : 1.2;

      if (!inActiveGrid || aheadDepth >= 0.30) {
        e.state = 'migrate';
        e.x = nextX;
        e.z = nextZ;
        e.vx = (dx / dLen) * spd;
        e.vz = (dz / dLen) * spd;
        e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), dt * 6.0);
        const wy = this.getLiveWaterHeight(e.x, e.z);
        const ty = this.world.getTerrainHeight(e.x, e.z);
        e.y += (Math.max(ty + 0.18, wy - 0.26) - e.y) * Math.min(1, dt * 6.0);
        e.roll = Math.sin(e.phase) * 0.18;
        e.pitch = 0;
      } else {
        // Obstacle / dam wall ahead! Probe laterally for a spillway notch or water step to leap over
        let notchX = NaN;
        const jumpZ = clamp(nextZ - 3.5, minZ, maxZ);
        const midZ = (nextZ + jumpZ) * 0.5;
        for (let off = -6; off <= 6; off += 2) {
          const probeX = riverX + off;
          if (this.world.getWaterDepth(probeX, jumpZ) >= 0.35) {
            // Confirm spillway passage across the dam crest (wet notch at both nextZ and midZ)
            const crestDepth1 = this.world.getWaterDepth(probeX, nextZ);
            const crestDepth2 = this.world.getWaterDepth(probeX, midZ);
            if (crestDepth1 >= 0.08 && crestDepth2 >= 0.08) {
              notchX = probeX;
              break;
            }
          }
        }

        if (Number.isFinite(notchX) && e.cooldown <= 0) {
          // Iconic Pacific salmon up-and-over dam leap!
          e.arcStartX = e.x;
          e.arcStartY = e.y;
          e.arcStartZ = e.z;
          e.targetX = notchX;
          e.targetZ = jumpZ;
          e.targetY = this.getLiveWaterHeight(notchX, jumpZ) - 0.15;
          e.arcProgress = 0;
          e.arcDuration = 0.72;
          e.arcHeight = 2.1 + this.rng() * 0.6;
          e.yaw = Math.atan2(e.targetX - e.x, e.targetZ - e.z);
          e.state = 'leap';
          this.salmonDamLeapsCount++;
          this.emitWaterSplash('salmon_leap', e.x, e.z, 0.85, 0.05);
        } else {
          // Solid wall with no spillway -> circle in a shimmering holding pool below the dam
          e.state = 'blocked';
          const swirlX = riverX + Math.sin(this.simTime * 1.4 + i * 1.3) * (rw * 0.65);
          const poolZ = clamp(e.z + 0.4 * dt, minZ, maxZ);
          if (this.world.getWaterDepth(swirlX, poolZ) >= 0.25) {
            e.x += (swirlX - e.x) * Math.min(1, dt * 2.5);
            e.z = poolZ;
          }
          e.yaw = lerpAngle(e.yaw, Math.PI + Math.cos(this.simTime * 1.4 + i) * 0.6, dt * 4.0);
          const wy = this.getLiveWaterHeight(e.x, e.z);
          e.y += (wy - 0.24 - e.y) * Math.min(1, dt * 6.0);
          e.roll = Math.sin(e.phase) * 0.22;
        }
      }

      sanitizeEntity(e);
    }
  }

  // ── 13. Great Blue Herons (Cattail Marsh Waders & Frog/Fry Strikers) ─────
  private tickHerons(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('heron', this.simQuality);
    const frogCap = getSpeciesCap('frog', this.simQuality);
    const fishCap = getSpeciesCap('fish', this.simQuality);

    for (let i = 0; i < this.herons.length; i++) {
      const e = this.herons[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) continue;

      const pdx = e.x - playerX;
      const pdz = e.z - playerZ;
      if (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ && (this.tickCount + i) % 8 !== 0) continue;
      const stepDt = (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ) ? Math.min(dt * 8, 0.25) : dt;

      e.phase += stepDt * 3.0;
      e.stateTimer -= stepDt;
      e.cooldown -= stepDt;

      if (e.state === 'strike') {
        e.pitch = 0.72; // Sharp forward dagger lunge!
        if (e.stateTimer <= 0) {
          e.state = 'stalk';
          e.stateTimer = 3.5 + this.rng() * 4.0;
          e.cooldown = 4.0 + this.rng() * 4.0;
          e.pitch = 0.08;
        }
      } else if (e.state === 'stalk') {
        // Statue-still wait in shallow cattail reeds
        e.pitch = 0.14;
        if (e.cooldown <= 0) {
          // Look for nearby frog or fish fry within 4.5m strike reach
          let struck = false;
          for (let f = 0; f < frogCap; f++) {
            const fg = this.frogs[f];
            if (!fg.active) continue;
            const dSq = (fg.x - e.x) * (fg.x - e.x) + (fg.z - e.z) * (fg.z - e.z);
            if (dSq < 20.25) {
              e.yaw = Math.atan2(fg.x - e.x, fg.z - e.z);
              e.state = 'strike';
              e.stateTimer = 0.45;
              this.heronStrikesCount++;
              this.emitWaterSplash('splash', fg.x, fg.z, 0.45, 0.05);
              if (this.rng() < 0.35) fg.active = false;
              struck = true;
              break;
            }
          }
          if (!struck) {
            for (let f = 0; f < fishCap; f++) {
              const fi = this.fish[f];
              if (!fi.active || fi.stage > 1) continue;
              const dSq = (fi.x - e.x) * (fi.x - e.x) + (fi.z - e.z) * (fi.z - e.z);
              if (dSq < 16.0) {
                e.yaw = Math.atan2(fi.x - e.x, fi.z - e.z);
                e.state = 'strike';
                e.stateTimer = 0.45;
                this.heronStrikesCount++;
                this.emitWaterSplash('splash', fi.x, fi.z, 0.4, 0.05);
                if (this.rng() < 0.35) fi.active = false;
                struck = true;
                break;
              }
            }
          }
        }
        if (e.stateTimer <= 0 && e.state === 'stalk') {
          e.state = 'wade';
          e.stateTimer = 4.0 + this.rng() * 4.0;
          if (this.cattailCount > 0) {
            const ci = Math.floor(this.rng() * this.cattailCount) * 3;
            e.targetX = this.cattailCoords[ci] + (this.rng() - 0.5) * 2.5;
            e.targetZ = clamp(this.cattailCoords[ci + 2] + (this.rng() - 0.5) * 2.5, -62, 128);
          } else {
            e.targetX = e.homeX + (this.rng() - 0.5) * 6;
            e.targetZ = clamp(e.homeZ + (this.rng() - 0.5) * 6, -62, 128);
          }
        }
      } else {
        // Slow deliberate stilt-wade between cattail clumps
        const dx = e.targetX - e.x;
        const dz = e.targetZ - e.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > 0.6) {
          const d = Math.sqrt(dSq);
          const spd = SPECIES_CONFIGS.heron.baseSpeed;
          e.x += (dx / d) * spd * stepDt;
          e.z = clamp(e.z + (dz / d) * spd * stepDt, -62, 128);
          e.yaw = lerpAngle(e.yaw, Math.atan2(dx, dz), stepDt * 3.5);
          e.roll = Math.sin(e.phase * 1.4) * 0.05;
        } else {
          e.state = 'stalk';
          e.stateTimer = 4.0 + this.rng() * 4.5;
        }
        e.pitch = 0.05;
      }

      const ty = this.world.getTerrainHeight(e.x, e.z);
      const wy = this.getLiveWaterHeight(e.x, e.z);
      e.y = Math.max(ty, wy - 0.35);
      sanitizeEntity(e);
    }
  }

  // ── 14. Mallard Duck Families (Calm Pond V-Formation & Dabbling) ─────────
  private tickDucks(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('duck', this.simQuality);
    for (let i = 0; i < this.ducks.length; i++) {
      const e = this.ducks[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) continue;

      const depth = this.world.getWaterDepth(e.x, e.z);
      if (depth < 0.25) {
        e.active = false;
        continue;
      }

      e.phase += dt * 4.5;
      e.stateTimer -= dt;

      const isMother = e.stage >= 2;
      const motherIdx = e.groupId * 4;
      const mother = motherIdx < cap ? this.ducks[motherIdx] : null;

      // Scatter gently if player beaver approaches closely
      const pdx = e.x - playerX;
      const pdz = e.z - playerZ;
      if (pdx * pdx + pdz * pdz < 16) {
        e.state = 'scatter';
        e.stateTimer = 1.6;
        const inv = 1 / (Math.sqrt(pdx * pdx + pdz * pdz) || 0.1);
        e.targetX = e.x + pdx * inv * 8.0;
        e.targetZ = clamp(e.z + pdz * inv * 8.0, -62, 128);
      }

      if (!isMother && mother && mother.active && e.state !== 'scatter') {
        // Duckling trails behind mother in a cute V-wake!
        const slot = (i % 4) || 1;
        const side = slot % 2 === 0 ? 1 : -1;
        const backDist = 1.15 * Math.ceil(slot * 0.5);
        const sideDist = 0.65 * Math.ceil(slot * 0.5) * side;
        const sinY = Math.sin(mother.yaw);
        const cosY = Math.cos(mother.yaw);
        e.targetX = mother.x - sinY * backDist + cosY * sideDist;
        e.targetZ = mother.z - cosY * backDist - sinY * sideDist;
        e.state = mother.state === 'dabble' ? 'dabble' : 'glide';
      } else if (e.stateTimer <= 0) {
        if (e.state === 'glide' && this.rng() < 0.35) {
          e.state = 'dabble';
          e.stateTimer = 2.0 + this.rng() * 2.0;
        } else {
          e.state = 'glide';
          e.stateTimer = 5.0 + this.rng() * 5.0;
          if (this.lilyCount > 0) {
            const li = Math.floor(this.rng() * this.lilyCount) * 3;
            e.targetX = this.lilyCoords[li] + (this.rng() - 0.5) * 6.0;
            e.targetZ = clamp(this.lilyCoords[li + 2] + (this.rng() - 0.5) * 6.0, -62, 128);
          } else {
            e.targetX = e.homeX + (this.rng() - 0.5) * 10.0;
            e.targetZ = clamp(e.homeZ + (this.rng() - 0.5) * 10.0, -62, 128);
          }
        }
      }

      if (e.state === 'dabble') {
        // Tail-up pond dabble!
        e.pitch = 0.85;
        e.roll = Math.sin(e.phase * 2.0) * 0.12;
      } else {
        const dx = e.targetX - e.x;
        const dz = e.targetZ - e.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > 0.25) {
          const d = Math.sqrt(dSq);
          const spd = SPECIES_CONFIGS.duck.baseSpeed * (e.state === 'scatter' ? 1.5 : 1.0);
          const nx = e.x + (dx / d) * spd * dt;
          const nz = clamp(e.z + (dz / d) * spd * dt, -62, 128);
          if (this.world.getWaterDepth(nx, nz) >= 0.28) {
            e.x = nx;
            e.z = nz;
          }
          e.yaw = lerpAngle(e.yaw, Math.atan2(dx, dz), dt * 4.5);
        }
        e.pitch = Math.sin(e.phase) * 0.06;
        e.roll = Math.sin(e.phase * 1.3) * 0.08;
      }

      e.y = this.getLiveWaterHeight(e.x, e.z) + 0.05;
      sanitizeEntity(e);
    }
  }

  // ── 15. Bald Eagles (High Thermal Soarers & Surface Fish Stoopers) ───────
  private spawnInitialEagles() {
    const cap = getSpeciesCap('eagle', this.simQuality);
    const zAnchors = [-45, 25, 95];
    for (let i = 0; i < cap; i++) {
      const e = this.eagles[i];
      const z = zAnchors[i % zAnchors.length];
      const rx = this.world.getRiverCenter(z);
      e.active = true;
      e.x = rx + (i % 2 === 0 ? 15 : -15);
      e.z = z;
      e.y = this.world.getTerrainHeight(e.x, z) + 22;
      e.homeX = rx;
      e.homeZ = z;
      e.yaw = i * 2.1;
      e.phase = i * 1.4;
      e.scale = 1.0 + this.rng() * 0.2;
      e.state = 'soar';
      e.stateTimer = 8 + this.rng() * 8;
      e.cooldown = 6 + this.rng() * 6;
    }
  }

  private tickEagles(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('eagle', this.simQuality);
    const fishCap = getSpeciesCap('fish', this.simQuality);
    for (let i = 0; i < this.eagles.length; i++) {
      const e = this.eagles[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) continue;

      const pdx = e.x - playerX;
      const pdz = e.z - playerZ;
      if (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ && (this.tickCount + i) % 8 !== 0) continue;
      const stepDt = (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ) ? Math.min(dt * 8, 0.25) : dt;

      e.phase += stepDt * 3.0;
      e.cooldown -= stepDt;

      if (e.state === 'stoop') {
        e.arcProgress += stepDt / Math.max(0.5, e.arcDuration);
        if (e.arcProgress >= 1.0) {
          e.state = 'soar';
          e.cooldown = 12 + this.rng() * 10;
          e.pitch = 0;
        } else {
          const t = e.arcProgress;
          e.x = e.arcStartX + (e.targetX - e.arcStartX) * t;
          e.z = e.arcStartZ + (e.targetZ - e.arcStartZ) * t;
          // U-shaped stoop down to water surface at t=0.5, then climb back up!
          const dip = Math.sin(t * Math.PI);
          e.y = e.arcStartY * (1 - dip) + (e.targetY + 0.6) * dip;
          e.pitch = Math.cos(t * Math.PI) * 0.55;
          e.roll = Math.sin(t * Math.PI * 2) * 0.25;
          if (t >= 0.48 && t <= 0.54 && e.targetIdx >= 0) {
            const prey = e.targetIdx < fishCap ? this.fish[e.targetIdx] : null;
            if (prey && prey.active) {
              prey.active = false;
              this.fishEatenCount++;
            }
            this.emitWaterSplash('eagle_stoop', e.targetX, e.targetZ, 0.9, 0.05);
            e.targetIdx = -1;
          }
        }
      } else {
        // Broad majestic thermal circles above the river valley
        const ang = this.simTime * 0.28 + i * 2.1;
        const radX = 24 + i * 6;
        const radZ = 22 + i * 5;
        const cx = this.world.getRiverCenter(e.homeZ) + Math.cos(ang) * radX;
        const cz = clamp(e.homeZ + Math.sin(ang) * radZ, -90, 140);
        e.vx = (cx - e.x) / Math.max(stepDt, 0.016);
        e.vz = (cz - e.z) / Math.max(stepDt, 0.016);
        e.x = cx;
        e.z = cz;
        const targetY = this.world.getTerrainHeight(cx, cz) + 21 + Math.sin(e.phase * 0.5) * 3.0;
        e.y += (targetY - e.y) * Math.min(1, stepDt * 2.5);
        e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), stepDt * 3.5);
        e.roll = 0.22; // Banked thermal wing tilt
        e.pitch = 0;

        if (e.cooldown <= 0 && this.rng() < 0.04) {
          // Spot an adult fish near the surface to stoop on
          for (let f = 0; f < fishCap; f++) {
            const fi = this.fish[f];
            if (!fi.active || fi.stage < 2) continue;
            const dSq = (fi.x - e.x) * (fi.x - e.x) + (fi.z - e.z) * (fi.z - e.z);
            if (dSq < 900) {
              e.arcStartX = e.x;
              e.arcStartY = e.y;
              e.arcStartZ = e.z;
              e.targetX = fi.x;
              e.targetY = this.getLiveWaterHeight(fi.x, fi.z);
              e.targetZ = fi.z;
              e.targetIdx = f;
              e.arcProgress = 0;
              e.arcDuration = 2.8;
              e.yaw = Math.atan2(fi.x - e.x, fi.z - e.z);
              e.state = 'stoop';
              this.eagleStoopsCount++;
              break;
            }
          }
        }
      }
      sanitizeEntity(e);
    }
  }

  // ── 16. Snag Woodpeckers (Forest Edge & Flooded-Tree Drummers) ───────────
  /**
   * Pick a real cached tree trunk inside the playable watershed and compute an
   * exact surface-clinging perch point facing the trunk center.
   * Stores the trunk center in (homeX, homeZ) so drumming always faces inward.
   */
  private pickWoodpeckerPerch(e: WildlifeEntity): boolean {
    if (this.treeCount <= 0) return false;
    let chosenIdx = -1;
    for (let tries = 0; tries < 12; tries++) {
      const idx = Math.floor(this.rng() * this.treeCount);
      const tz = this.treeCoords[idx * 3 + 2];
      if (tz >= -78 && tz <= 108) {
        chosenIdx = idx;
        break;
      }
    }
    if (chosenIdx < 0) chosenIdx = Math.floor(this.rng() * this.treeCount);

    const base = chosenIdx * 3;
    const tx = this.treeCoords[base];
    const ty = this.treeCoords[base + 1];
    const tz = this.treeCoords[base + 2];
    const scale = this.treeScales[chosenIdx] || 1.0;

    // CylinderGeometry(0.4, 0.6, 4, 8) centered at ty + 2 * scale:
    // radius tapers linearly from 0.6*scale (base) to 0.4*scale (crown).
    const t = 0.36 + this.rng() * 0.28;
    const trunkR = (0.6 - 0.2 * t) * scale;
    const angle = this.rng() * Math.PI * 2;
    const perchOffset = trunkR + 0.24;

    e.homeX = tx;
    e.homeZ = tz;
    e.targetX = tx + Math.cos(angle) * perchOffset;
    e.targetZ = tz + Math.sin(angle) * perchOffset;
    e.targetY = ty + t * 4.0 * scale;
    return true;
  }

  private spawnInitialWoodpeckers() {
    const cap = getSpeciesCap('woodpecker', this.simQuality);
    const rw = this.world.getRiverWidth();
    for (let i = 0; i < cap; i++) {
      const e = this.woodpeckers[i];
      e.active = true;
      e.phase = this.rng() * Math.PI * 2;
      e.scale = 0.95;

      if (this.pickWoodpeckerPerch(e)) {
        e.x = e.targetX;
        e.y = e.targetY;
        e.z = e.targetZ;
        e.yaw = Math.atan2(e.homeX - e.x, e.homeZ - e.z);
        e.pitch = 0.0;
        e.state = 'drum';
        e.stateTimer = 3.5 + this.rng() * 4.5;
      } else {
        // Flora hasn't synced yet: glide near forest edge instead of drumming in mid-air
        const z = -50 + i * 38;
        const rx = this.world.getRiverCenter(z);
        const side = i % 2 === 0 ? 1 : -1;
        const x = rx + side * (rw + 5.0);
        e.x = x;
        e.z = z;
        e.y = this.world.getTerrainHeight(x, z) + 3.6;
        e.homeX = x;
        e.homeZ = z;
        e.targetX = x;
        e.targetY = e.y;
        e.targetZ = z;
        e.yaw = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        e.pitch = 0.05;
        e.state = 'flit';
        e.stateTimer = 0.1;
      }
    }
  }

  private tickWoodpeckers(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('woodpecker', this.simQuality);
    for (let i = 0; i < this.woodpeckers.length; i++) {
      const e = this.woodpeckers[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) continue;
      const pdx = e.x - playerX;
      const pdz = e.z - playerZ;
      if (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ && (this.tickCount + i) % 8 !== 0) continue;
      const stepDt = (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ) ? Math.min(dt * 8, 0.25) : dt;

      e.phase += stepDt * 18.0;
      e.stateTimer -= stepDt;

      // If trees just became available and we have no real trunk target yet, attach immediately
      const unattached = Math.abs(e.homeX - e.targetX) < 1e-4 && Math.abs(e.homeZ - e.targetZ) < 1e-4;
      if (unattached && this.pickWoodpeckerPerch(e)) {
        e.x = e.targetX;
        e.y = e.targetY;
        e.z = e.targetZ;
        e.yaw = Math.atan2(e.homeX - e.x, e.homeZ - e.z);
        e.pitch = 0.0;
        e.state = 'drum';
        e.stateTimer = 3.5 + this.rng() * 4.5;
      }

      if (e.stateTimer <= 0) {
        if (e.state === 'drum' && this.pickWoodpeckerPerch(e)) {
          e.state = 'flit';
          e.stateTimer = 6.0;
        } else if (e.state === 'flit') {
          // Never switch to 'drum' in mid-air if we haven't reached the trunk; re-target instead
          if (this.pickWoodpeckerPerch(e)) {
            e.stateTimer = 6.0;
          } else {
            e.stateTimer = 2.0;
          }
        } else {
          // No trees available: stay gliding gently
          e.state = 'flit';
          e.stateTimer = 2.0;
        }
      }

      if (e.state === 'flit') {
        const dx = e.targetX - e.x;
        const dy = e.targetY - e.y;
        const dz = e.targetZ - e.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > 0.25 || Math.abs(dy) > 0.35) {
          const d = Math.sqrt(dSq);
          const spd = SPECIES_CONFIGS.woodpecker.baseSpeed;
          if (d > 0.05) {
            const step = Math.min(d, spd * stepDt);
            e.x += (dx / d) * step;
            e.z += (dz / d) * step;
            e.yaw = lerpAngle(e.yaw, Math.atan2(dx, dz), stepDt * 7.0);
          }
          e.y += dy * Math.min(1, stepDt * 3.5) + Math.sin(e.phase * 0.5) * 0.04;
          e.pitch = 0.05;
        } else if (this.treeCount > 0 && !unattached) {
          // Arrived at actual trunk: snap cleanly to bark surface facing trunk center
          e.x = e.targetX;
          e.y = e.targetY;
          e.z = e.targetZ;
          e.yaw = Math.atan2(e.homeX - e.x, e.homeZ - e.z);
          e.pitch = 0.0;
          e.state = 'drum';
          e.stateTimer = 4.0 + this.rng() * 4.0;
        }
      } else if (this.treeCount > 0 && !unattached) {
        // Locked on bark surface facing trunk center; rhythmic snag drumming nod
        e.yaw = Math.atan2(e.homeX - e.x, e.homeZ - e.z);
        e.pitch = Math.sin(e.phase) > 0.25 ? 0.32 : -0.06;
      } else {
        e.state = 'flit';
        e.stateTimer = 1.0;
      }
      sanitizeEntity(e);
    }
  }

  // ── 17. Pond Dragonflies (Day) & Fireflies (Dusk/Night) ──────────────────
  private tickInsects(dt: number, playerX: number, playerZ: number) {
    const cap = getSpeciesCap('insect', this.simQuality);
    const frogCap = getSpeciesCap('frog', this.simQuality);
    const dusk = this.isDuskOrNight();

    for (let i = 0; i < this.insects.length; i++) {
      const e = this.insects[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) continue;

      const pdx = e.x - playerX;
      const pdz = e.z - playerZ;
      if (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ && (this.tickCount + i) % 8 !== 0) continue;
      const stepDt = (pdx * pdx + pdz * pdz > FAR_ZONE_SLEEP_DIST_SQ) ? Math.min(dt * 8, 0.25) : dt;

      e.stage = dusk ? 1 : 0;
      e.state = dusk ? 'firefly' : 'dragonfly';
      e.phase += stepDt * (dusk ? 3.5 : 9.5);
      e.stateTimer -= stepDt;

      if (e.stateTimer <= 0) {
        e.stateTimer = dusk ? 2.5 + this.rng() * 3.0 : 1.0 + this.rng() * 1.8;
        if (this.lilyCount > 0 && this.rng() < 0.7) {
          const li = Math.floor(this.rng() * this.lilyCount) * 3;
          e.targetX = this.lilyCoords[li] + (this.rng() - 0.5) * 4.0;
          e.targetZ = clamp(this.lilyCoords[li + 2] + (this.rng() - 0.5) * 4.0, -68, 134);
        } else {
          e.targetX = e.homeX + (this.rng() - 0.5) * 6.0;
          e.targetZ = clamp(e.homeZ + (this.rng() - 0.5) * 6.0, -68, 134);
        }
      }

      const dx = e.targetX - e.x;
      const dz = e.targetZ - e.z;
      const d = Math.sqrt(dx * dx + dz * dz) || 1;
      const spd = dusk ? 1.1 : SPECIES_CONFIGS.insect.baseSpeed;
      e.x += (dx / d) * Math.min(d, spd * stepDt);
      e.z = clamp(e.z + (dz / d) * Math.min(d, spd * stepDt), -68, 134);
      const waterY = this.getLiveWaterHeight(e.x, e.z);
      const hoverH = dusk ? 1.1 + Math.sin(e.phase * 0.7) * 0.65 : 0.55 + Math.sin(e.phase * 0.9) * 0.25;
      e.y += (waterY + hoverH - e.y) * Math.min(1, stepDt * 5.0);
      e.yaw = lerpAngle(e.yaw, Math.atan2(dx, dz), stepDt * 8.0);

      // Daytime dragonfly-frog interaction: resting frog snaps at low-skimming dragonfly!
      if (!dusk && i % 3 === 0) {
        for (let f = 0; f < frogCap; f++) {
          const fg = this.frogs[f];
          if (!fg.active || fg.state === 'leap') continue;
          const fdx = fg.x - e.x;
          const fdz = fg.z - e.z;
          if (fdx * fdx + fdz * fdz < 2.25 && this.rng() < stepDt * 0.8) {
            this.frogInsectSnapsCount++;
            fg.state = 'croak';
            fg.stateTimer = 0.8;
            e.targetX = e.x + (this.rng() - 0.5) * 7.0;
            e.targetZ = clamp(e.z + (this.rng() - 0.5) * 7.0, -68, 134);
            break;
          }
        }
      }

      sanitizeEntity(e);
    }
  }
}

export const wildlifeEngine = new WildlifeEngine();
