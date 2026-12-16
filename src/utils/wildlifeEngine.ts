import { getTerrainHeight, getRiverCenter, getRiverWidth } from './terrain';
import { waterEngine } from './WaterEngine';
import { floraCache, FloraItem } from './floraCache';
import { QualityLevel } from './qualityTier';
import {
  WILDLIFE_POOL_CAPS,
  POND_HYDROLOGY,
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
export type OtterState = 'frolic' | 'hunt' | 'eat' | 'hop';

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
}

export interface WildlifeEvent {
  type: 'otter_hop' | 'orca_breach' | 'frog_leap' | 'splash';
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
  getAllFloraChunks: () => FloraItem[][];
}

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

  // Flat pre-allocated lilypad coordinate cache [x0, y0, z0, x1, y1, z1, ...]
  private readonly lilyCoords = new Float32Array(MAX_CACHED_LILIES * 3);
  private lilyCount = 0;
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
  private tickCount = 0;

  // Telemetry & stats (read-only by tests / overlays)
  renderStamp = 0;
  lastTickMs = 0;
  fishEatenCount = 0;
  fishJumpCount = 0;
  otterHopCount = 0;
  orcaBreachCount = 0;
  frogLeapCount = 0;

  constructor(worldQuery: WildlifeWorldQuery = DEFAULT_WORLD_QUERY) {
    this.world = worldQuery;
    this.bears = Array.from({ length: WILDLIFE_POOL_CAPS.bear }, createEmptyEntity);
    this.orcas = Array.from({ length: WILDLIFE_POOL_CAPS.orca }, createEmptyEntity);
    this.fish = Array.from({ length: WILDLIFE_POOL_CAPS.fish }, createEmptyEntity);
    this.frogs = Array.from({ length: WILDLIFE_POOL_CAPS.frog }, createEmptyEntity);
    this.turtles = Array.from({ length: WILDLIFE_POOL_CAPS.turtle }, createEmptyEntity);
    this.otters = Array.from({ length: WILDLIFE_POOL_CAPS.otter }, createEmptyEntity);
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

  reset(seed = 133742) {
    this.rng = createRng(seed);
    this.initialized = false;
    this.simTime = 0;
    this.tickCount = 0;
    this.lilyCount = 0;
    this.lilyRefreshTimer = 0;
    this.eventCount = 0;
    this.fishEatenCount = 0;
    this.fishJumpCount = 0;
    this.otterHopCount = 0;
    this.orcaBreachCount = 0;
    this.frogLeapCount = 0;
    const pools = [this.bears, this.orcas, this.fish, this.frogs, this.turtles, this.otters];
    for (let p = 0; p < pools.length; p++) {
      const arr = pools[p];
      for (let i = 0; i < arr.length; i++) {
        arr[i].active = false;
      }
    }
    this.renderStamp++;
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

  /** Refresh cached lilypad positions into flat Float32Array (zero heap churn). */
  refreshLilyCache() {
    let count = 0;
    const chunks = this.world.getAllFloraChunks();
    for (let c = 0; c < chunks.length && count < MAX_CACHED_LILIES; c++) {
      const items = chunks[c];
      for (let i = 0; i < items.length && count < MAX_CACHED_LILIES; i++) {
        const item = items[i];
        if (item.type === 'lily') {
          const base = count * 3;
          this.lilyCoords[base] = item.position[0];
          this.lilyCoords[base + 1] = item.position[1];
          this.lilyCoords[base + 2] = item.position[2];
          count++;
        }
      }
    }
    this.lilyCount = count;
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
    this.spawnInitialOrcas();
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

  /** Clamp an estuary X coordinate toward the deep channel so orcas never clip hills/terrain. */
  private clampEstuarySafeX(candX: number, z: number, waterY: number): number {
    const riverX = this.world.getRiverCenter(z);
    let x = candX;
    for (let step = 0; step < 4; step++) {
      if (this.world.getTerrainHeight(x, z) <= waterY - 1.5) return x;
      x = riverX + (x - riverX) * 0.5;
    }
    return riverX;
  }

  private spawnOrcaSlot(i: number) {
    const zAnchors = [165, 195, 228, 260];
    const e = this.orcas[i];
    const z = zAnchors[i % zAnchors.length] + (this.rng() - 0.5) * 16;
    const riverX = this.world.getRiverCenter(z);
    const rawX = riverX + (this.rng() - 0.5) * 28;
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
  }

  private spawnInitialOtters(_playerX: number, playerZ: number) {
    const cap = getSpeciesCap('otter', this.simQuality);
    for (let i = 0; i < cap; i++) {
      this.spawnOtterSlot(i, playerZ);
    }
  }

  private spawnInitialFish(_playerX: number, playerZ: number) {
    const cap = getSpeciesCap('fish', this.simQuality);
    const rw = this.world.getRiverWidth();
    const initialCount = Math.min(cap, Math.max(12, Math.floor(cap * 0.75)));
    for (let i = 0; i < initialCount; i++) {
      this.spawnOneFish(i, playerZ, rw);
    }
  }

  private spawnOneFish(slot: number, anchorZ: number, rw: number) {
    const e = this.fish[slot];
    let x = 0;
    let z = 0;

    // Try up to 4 candidate spots to ensure fish spawn in water >= fishMinDepth
    for (let attempt = 0; attempt < 4; attempt++) {
      if (this.lilyCount > 0 && this.rng() < 0.65) {
        const li = Math.floor(this.rng() * this.lilyCount) * 3;
        x = this.lilyCoords[li] + (this.rng() - 0.5) * 4.5;
        z = clamp(this.lilyCoords[li + 2] + (this.rng() - 0.5) * 4.5, -72, 140);
      } else {
        z = clamp(anchorZ + (this.rng() - 0.5) * 90, -70, 138);
        const riverX = this.world.getRiverCenter(z);
        x = riverX + (this.rng() - 0.5) * (rw * 1.1);
      }
      if (this.world.getWaterDepth(x, z) >= POND_HYDROLOGY.fishMinDepth) break;
    }

    const waterY = this.getLiveWaterHeight(x, z);
    const terrainY = this.world.getTerrainHeight(x, z);
    const y = Math.max(terrainY + 0.2, waterY - 0.35);

    e.active = true;
    e.x = x;
    e.y = y;
    e.z = z;
    e.homeX = x;
    e.homeZ = z;
    e.vx = (this.rng() - 0.5) * 2;
    e.vy = 0;
    e.vz = (this.rng() - 0.5) * 2;
    e.yaw = Math.atan2(e.vx, e.vz);
    e.pitch = 0;
    e.roll = 0;
    e.phase = this.rng() * Math.PI * 2;
    e.scale = 0.8 + this.rng() * 0.4;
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
      const toSpawn = initialBurst ? targetFrogs - activeFrogs : 1;
      let spawned = 0;
      for (let i = 0; i < frogCap && spawned < toSpawn; i++) {
        if (this.frogs[i].active) continue;
        const lilyIdx = Math.floor(this.rng() * this.lilyCount);
        const lx = this.lilyCoords[lilyIdx * 3];
        const lz = this.lilyCoords[lilyIdx * 3 + 2];
        if (lz < SPECIES_CONFIGS.frog.elevationBand.minZ || lz > SPECIES_CONFIGS.frog.elevationBand.maxZ) continue;

        const depth = this.world.getWaterDepth(lx, lz);
        const speedSq = this.world.getWaterSpeedSq(lx, lz);
        if (depth < POND_HYDROLOGY.calmDepthMin || speedSq >= POND_HYDROLOGY.calmSpeedMax * POND_HYDROLOGY.calmSpeedMax) {
          continue;
        }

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
        e.targetIdx = lilyIdx;
        e.cooldown = 1 + this.rng() * 3;
        spawned++;
      }
    }

    // Spawn turtles in calm lilypad-covered ponds
    let activeTurtles = 0;
    for (let i = 0; i < turtleCap; i++) if (this.turtles[i].active) activeTurtles++;

    if (activeTurtles < targetTurtles && this.lilyCount > 0) {
      const toSpawn = initialBurst ? targetTurtles - activeTurtles : 1;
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
        e.scale = 0.85 + this.rng() * 0.35;
        e.state = 'paddle';
        e.stateTimer = 4 + this.rng() * 5;
        e.cooldown = 0;
        spawned++;
      }
    }

    // Bounded fish respawning (keeps predator-prey link alive without runaway growth)
    const fishCap = getSpeciesCap('fish', this.simQuality);
    let activeFish = 0;
    for (let i = 0; i < fishCap; i++) if (this.fish[i].active) activeFish++;
    const desiredFish = Math.min(fishCap, Math.max(10, Math.floor(fishCap * 0.6) + Math.min(16, this.lilyCount)));
    if (activeFish < desiredFish) {
      const rw = this.world.getRiverWidth();
      for (let i = 0; i < fishCap; i++) {
        if (!this.fish[i].active) {
          this.spawnOneFish(i, playerZ, rw);
          break;
        }
      }
    }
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

    // Periodically refresh lilypad cache & pond population (every 1.5s)
    this.lilyRefreshTimer += dt;
    if (this.lilyRefreshTimer >= 1.5) {
      this.lilyRefreshTimer = 0;
      this.refreshLilyCache();
      this.tryPopulatePondSpecies(pz, false);
    }

    this.tickBears(dt, px, pz);
    this.tickOrcas(dt, px, pz);
    this.tickFish(dt, px, pz);
    this.tickFrogs(dt, px, pz);
    this.tickTurtles(dt);
    this.tickOtters(dt, px, pz);

    this.renderStamp++;
    if (typeof performance !== 'undefined') {
      this.lastTickMs = performance.now() - t0;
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
        if (roll < 0.45) {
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

      if (e.state === 'breach') {
        e.arcProgress += stepDt / e.arcDuration;
        if (e.arcProgress >= 1.0) {
          e.state = 'cruise';
          e.stateTimer = 5.0 + this.rng() * 5.0;
          e.cooldown = 6.0 + this.rng() * 6.0;
          e.pitch = 0;
          e.y = waterY - 0.35;
          this.emitWaterSplash('splash', e.x, e.z, 1.4, 0.05, true);
        } else {
          // Forward glide + dramatic parabolic breach arc
          const t = e.arcProgress;
          e.x += e.vx * stepDt;
          e.z = clamp(e.z + e.vz * stepDt, minZ, maxZ);
          const arcOffset = 4.0 * e.arcHeight * t * (1.0 - t);
          e.y = waterY - 0.4 + arcOffset;
          // Derivative of 4*h*t*(1-t) gives pitch-up on ascent, dive on descent
          const dyNorm = (1.0 - 2.0 * t) * 1.1;
          e.pitch = clamp(-dyNorm * 0.72, -0.78, 0.78);
          e.roll = Math.sin(t * Math.PI) * 0.25;
        }
      } else {
        // Cruise in wide pod ellipses through the deep estuary basin (clamped clear of terrain hills)
        const angle = this.simTime * 0.22 + i * 1.65;
        const centerZ = clamp(e.homeZ, minZ + 12, maxZ - 12);
        const riverX = this.world.getRiverCenter(centerZ);
        const rx = 18 + (i % 2) * 8;
        const rz = 16 + (i % 2) * 8;
        const candZ = clamp(centerZ + Math.sin(angle) * rz, minZ, maxZ);
        const candX = this.clampEstuarySafeX(riverX + Math.cos(angle) * rx, candZ, waterY);
        e.targetX = candX;
        e.targetZ = candZ;

        const dx = e.targetX - e.x;
        const dz = e.targetZ - e.z;
        const dist = Math.sqrt(dx * dx + dz * dz) || 1;
        const speed = SPECIES_CONFIGS.orca.baseSpeed;
        e.vx = (dx / dist) * speed;
        e.vz = (dz / dist) * speed;
        const nextZ = clamp(e.z + e.vz * stepDt, minZ, maxZ);
        e.x = this.clampEstuarySafeX(e.x + e.vx * stepDt, nextZ, waterY);
        e.z = nextZ;
        e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), stepDt * 2.8);

        // Smooth porpoising against live water height (never submerging into terrain bed)
        const terrainY = this.world.getTerrainHeight(e.x, e.z);
        const surfaceBob = Math.sin(e.phase * 1.2) * 0.45 - 0.15;
        const desiredY = Math.max(terrainY + 1.2, waterY + surfaceBob);
        e.y += (desiredY - e.y) * Math.min(1, stepDt * 6.0);
        e.pitch = -Math.cos(e.phase * 1.2) * 0.14;
        e.roll = Math.sin(e.phase * 0.6) * 0.08;

        // Periodic dramatic breach
        if (e.cooldown <= 0 && this.rng() < 0.035) {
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

    for (let i = 0; i < this.fish.length; i++) {
      const e = this.fish[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) continue;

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

      // ── B. Stranded on Dry Ground / Dam Slope -> Downhill Log-Roll ───────
      if (currDepth < minDepth) {
        if (e.state !== 'stranded') {
          e.state = 'stranded';
          e.vy = 0;
          e.pitch = 0;
          e.stateTimer = 0.6 + this.rng() * 0.8;
        }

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
          // Flat dry ground: damp quickly (no sliming), occasional small flop toward water
          const flatDamp = Math.max(0, 1 - 8.0 * dt);
          e.vx *= flatDamp;
          e.vz *= flatDamp;
          const stepX = e.vx * dt;
          const stepZ = e.vz * dt;
          e.x += stepX;
          e.z = clamp(e.z + stepZ, minZ, maxZ);
          e.roll += Math.sqrt(stepX * stepX + stepZ * stepZ) / fishRadius;
          e.pitch = 0;

          if (e.stateTimer <= 0 && e.cooldown <= 0) {
            const riverX = this.world.getRiverCenter(e.z);
            const toRiverX = riverX - e.x;
            const toDirX = Math.abs(toRiverX) > 0.1 ? Math.sign(toRiverX) : (this.rng() < 0.5 ? 1 : -1);
            e.state = 'jump';
            e.vy = 2.6 + this.rng() * 0.8;
            e.vx = toDirX * 2.2;
            e.vz = (this.rng() - 0.5) * 1.2;
            e.yaw = Math.atan2(e.vx, e.vz);
            e.cooldown = 1.4 + this.rng() * 1.0;
            this.fishJumpCount++;
          }
        }

        // Check if rolling returned the fish into water
        const newDepth = this.world.getWaterDepth(e.x, e.z);
        const landY = this.world.getTerrainHeight(e.x, e.z);
        if (newDepth >= minDepth) {
          const waterY = this.getLiveWaterHeight(e.x, e.z);
          e.state = 'school';
          e.y = Math.max(landY + 0.18, waterY - 0.25);
          e.pitch = 0;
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
      }

      // ── C. Normal In-Water Schooling / Darting / Fleeing ─────────────────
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

      if (threatDistSq < 25) {
        // Dart away from predator/beaver
        e.state = 'flee';
        const inv = 1 / (Math.sqrt(threatDistSq) || 0.1);
        desiredVx = (e.x - threatX) * inv * baseSpeed * 1.45;
        desiredVz = (e.z - threatZ) * inv * baseSpeed * 1.45;
      } else {
        // Gentle schooling & home-pond cohesion
        if (e.stateTimer <= 0) {
          e.state = this.rng() < 0.25 ? 'dart' : 'school';
          e.stateTimer = 1.2 + this.rng() * 2.5;
          const angle = this.rng() * Math.PI * 2;
          const spd = e.state === 'dart' ? baseSpeed * 1.2 : baseSpeed * 0.65;
          desiredVx = Math.cos(angle) * spd;
          desiredVz = Math.sin(angle) * spd;
        }

        // Pull back toward home pond/river channel if drifting too far
        const hdx = e.homeX - e.x;
        const hdz = e.homeZ - e.z;
        if (hdx * hdx + hdz * hdz > 120) {
          desiredVx += hdx * 0.12;
          desiredVz += hdz * 0.12;
        }
      }

      // Soft channel preference
      const riverX = this.world.getRiverCenter(e.z);
      const bankOffset = e.x - riverX;
      const maxOffset = rw * 1.35;
      if (Math.abs(bankOffset) > maxOffset) {
        desiredVx -= Math.sign(bankOffset) * 2.5;
      }

      e.vx += (desiredVx - e.vx) * Math.min(1, dt * 4.5);
      e.vz += (desiredVz - e.vz) * Math.min(1, dt * 4.5);

      const speedSq = e.vx * e.vx + e.vz * e.vz;
      const maxSpd = baseSpeed * 1.5;
      if (speedSq > maxSpd * maxSpd) {
        const inv = maxSpd / Math.sqrt(speedSq);
        e.vx *= inv;
        e.vz *= inv;
      }

      // ── D. Strict Water Containment & Dam-Lip / Spillover Jump Check ─────
      const spd = Math.sqrt(e.vx * e.vx + e.vz * e.vz);
      const dirX = spd > 0.05 ? e.vx / spd : Math.sin(e.yaw);
      const dirZ = spd > 0.05 ? e.vz / spd : Math.cos(e.yaw);

      const nextX = e.x + e.vx * dt;
      const nextZ = clamp(e.z + e.vz * dt, minZ, maxZ);
      const probeDist = Math.max(0.85, spd * dt * 3.0);
      const probeX = e.x + dirX * probeDist;
      const probeZ = clamp(e.z + dirZ * probeDist, minZ, maxZ);

      const nextDepth = this.world.getWaterDepth(nextX, nextZ);
      const aheadDepth = this.world.getWaterDepth(probeX, probeZ);
      const currWaterY = this.getLiveWaterHeight(e.x, e.z);
      const aheadTerrainY = this.world.getTerrainHeight(probeX, probeZ);
      const hitWallOrDry = nextDepth < minDepth || aheadDepth < minDepth || aheadTerrainY > currWaterY + 0.05;

      let fishMoved = false;
      if (hitWallOrDry) {
        // Check spillover / dam crest condition: flow behind fish or downhill drop past lip
        const lipX = e.x + dirX * 2.2;
        const lipZ = clamp(e.z + dirZ * 2.2, minZ, maxZ);
        const currTerrainY = this.world.getTerrainHeight(e.x, e.z);
        const lipTerrainY = this.world.getTerrainHeight(lipX, lipZ);
        const flowSq = this.world.getWaterSpeedSq(e.x, e.z);
        const isSpilloverCrest = flowSq > 0.35 || lipTerrainY < currTerrainY - 0.35;

        if (isSpilloverCrest && e.cooldown <= 0 && (e.state === 'flee' || this.rng() < 0.35)) {
          // Launch parabolic jump over dam lip / spillover crest!
          e.state = 'jump';
          e.vy = 4.2 + this.rng() * 1.4;
          const jumpSpd = Math.max(baseSpeed * 1.05, spd);
          e.vx = dirX * jumpSpd;
          e.vz = dirZ * jumpSpd;
          e.yaw = Math.atan2(e.vx, e.vz);
          e.cooldown = 2.0 + this.rng() * 2.0;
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
        const turnSpd = Math.max(baseSpeed * 0.7, spd * 0.85);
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

      const waterY = fishMoved ? this.getLiveWaterHeight(e.x, e.z) : currWaterY;
      const terrainY = this.world.getTerrainHeight(e.x, e.z);
      const targetY = Math.max(terrainY + 0.18, waterY - 0.32 + Math.sin(e.phase * 0.4) * 0.08);
      e.y += (targetY - e.y) * Math.min(1, dt * 6.0);

      if (e.vx * e.vx + e.vz * e.vz > 0.04) {
        e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), dt * 8.0);
      }
      e.roll = Math.sin(e.phase) * 0.14;
      e.pitch = 0;
      sanitizeEntity(e);
    }
  }

  // ── 4. Lilypad Frogs (Sit, Bob/Croak, Arc-Leap) ──────────────────────────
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
          // Pick another nearby lilypad to arc-leap to
          let bestIdx = -1;
          let bestDistSq = 180; // within ~13.4m
          for (let l = 0; l < this.lilyCount; l++) {
            const lx = this.lilyCoords[l * 3];
            const lz = this.lilyCoords[l * 3 + 2];
            const ddx = lx - e.x;
            const ddz = lz - e.z;
            const dSq = ddx * ddx + ddz * ddz;
            if (dSq > 1.5 && dSq < bestDistSq) {
              bestDistSq = dSq;
              bestIdx = l;
            }
          }

          if (bestIdx >= 0) {
            e.arcStartX = e.x;
            e.arcStartY = e.y;
            e.arcStartZ = e.z;
            e.targetX = this.lilyCoords[bestIdx * 3];
            e.targetZ = this.lilyCoords[bestIdx * 3 + 2];
            e.targetY = this.getLiveWaterHeight(e.targetX, e.targetZ) + 0.08;
            e.targetIdx = bestIdx;
            e.arcProgress = 0;
            e.arcDuration = 0.45 + Math.sqrt(bestDistSq) * 0.04;
            e.arcHeight = 0.8 + Math.min(1.1, Math.sqrt(bestDistSq) * 0.14);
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

      e.phase += dt * 3.0;
      e.stateTimer -= dt;

      if (e.stateTimer <= 0) {
        if (this.rng() < 0.35) {
          e.state = 'bask';
          e.stateTimer = 4.0 + this.rng() * 5.0;
        } else {
          e.state = 'paddle';
          e.stateTimer = 5.0 + this.rng() * 6.0;
          // Drift toward a nearby lilypad or calm pond spot
          if (this.lilyCount > 0) {
            const li = Math.floor(this.rng() * this.lilyCount) * 3;
            e.targetX = this.lilyCoords[li] + (this.rng() - 0.5) * 4.0;
            e.targetZ = clamp(this.lilyCoords[li + 2] + (this.rng() - 0.5) * 4.0, minZ, maxZ);
          } else {
            e.targetX = e.homeX + (this.rng() - 0.5) * 8.0;
            e.targetZ = clamp(e.homeZ + (this.rng() - 0.5) * 8.0, minZ, maxZ);
          }
        }
      }

      const waterY = this.getLiveWaterHeight(e.x, e.z);
      const terrainY = this.world.getTerrainHeight(e.x, e.z);

      if (e.state === 'paddle') {
        const dx = e.targetX - e.x;
        const dz = e.targetZ - e.z;
        const distSq = dx * dx + dz * dz;
        if (distSq > 0.5) {
          const dist = Math.sqrt(distSq);
          const spd = SPECIES_CONFIGS.turtle.baseSpeed;
          e.vx = (dx / dist) * spd;
          e.vz = (dz / dist) * spd;
          e.x += e.vx * dt;
          e.z = clamp(e.z + e.vz * dt, minZ, maxZ);
          e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), dt * 2.5);
          e.roll = Math.sin(e.phase * 1.6) * 0.08;
        }
        e.y += (Math.max(terrainY + 0.15, waterY - 0.04) - e.y) * Math.min(1, dt * 5.0);
      } else {
        // Basking calmly at surface / shallow bank
        e.vx *= 0.85;
        e.vz *= 0.85;
        e.y += (Math.max(terrainY + 0.18, waterY + 0.03) - e.y) * Math.min(1, dt * 4.0);
        e.roll *= 0.9;
      }

      e.pitch = 0;
      sanitizeEntity(e);
    }
  }

  // ── 6. Playful River Otters (Frolic, Hunt/Eat Fish, River Hop) ───────────
  private tickOtters(dt: number, _playerX: number, playerZ: number) {
    const cap = getSpeciesCap('otter', this.simQuality);
    const fishCap = getSpeciesCap('fish', this.simQuality);
    const rw = this.world.getRiverWidth();
    const minZ = SPECIES_CONFIGS.otter.elevationBand.minZ;
    const maxZ = SPECIES_CONFIGS.otter.elevationBand.maxZ;

    for (let i = 0; i < this.otters.length; i++) {
      const e = this.otters[i];
      if (i >= cap) {
        e.active = false;
        continue;
      }
      if (!e.active) {
        // Restore otter slot after quality tier upscale (low -> medium -> high)
        this.spawnOtterSlot(i, playerZ);
      }

      e.phase += dt * 7.5;
      e.cooldown -= dt;
      e.stateTimer -= dt;

      const waterY = this.getLiveWaterHeight(e.x, e.z);
      const terrainY = this.world.getTerrainHeight(e.x, e.z);
      const surfaceY = Math.max(terrainY + 0.28, waterY);

      if (e.state === 'hop') {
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
        // Brief joyful floating munch after catching a fish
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
        // Stalk & catch live fish
        const fishIdx = e.targetIdx;
        const targetFish = fishIdx >= 0 && fishIdx < fishCap ? this.fish[fishIdx] : null;
        if (!targetFish || !targetFish.active || e.stateTimer <= 0) {
          e.targetIdx = -1;
          e.state = 'frolic';
          e.stateTimer = 2.0 + this.rng() * 2.5;
        } else {
          const dx = targetFish.x - e.x;
          const dz = targetFish.z - e.z;
          const distSq = dx * dx + dz * dz;
          if (distSq < 1.96) {
            // Caught and ate the fish!
            targetFish.active = false;
            this.fishEatenCount++;
            e.targetIdx = -1;
            e.state = 'eat';
            e.stateTimer = 1.6;
            this.emitWaterSplash('splash', e.x, e.z, 0.55, 0.05);
          } else {
            const dist = Math.sqrt(distSq);
            const huntSpd = SPECIES_CONFIGS.otter.baseSpeed * 1.25;
            e.vx = (dx / dist) * huntSpd;
            e.vz = (dz / dist) * huntSpd;
            e.x += e.vx * dt;
            e.z = clamp(e.z + e.vz * dt, minZ, maxZ);
            e.y += (surfaceY - 0.12 - e.y) * Math.min(1, dt * 7.0);
            e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), dt * 8.0);
            e.pitch = 0.1;
            e.roll = Math.sin(e.phase * 1.6) * 0.16;
          }
        }
      } else {
        // 'frolic': playful social chasing loops along the river channel & pond margins
        let mateX = e.homeX;
        let mateZ = e.homeZ;
        // Find a groupmate to frolic around
        for (let m = 0; m < cap; m++) {
          if (m === i) continue;
          const mate = this.otters[m];
          if (mate.active && mate.groupId === e.groupId) {
            mateX = mate.x;
            mateZ = mate.z;
            break;
          }
        }

        const swirlAngle = this.simTime * 0.95 + i * 2.1;
        const targetZ = clamp(mateZ + Math.sin(swirlAngle) * 7.5, minZ, maxZ);
        const riverX = this.world.getRiverCenter(targetZ);
        const targetX = clamp(
          (mateX + riverX) * 0.5 + Math.cos(swirlAngle) * Math.min(rw * 0.85, 6.5),
          riverX - rw * 1.1,
          riverX + rw * 1.1
        );

        const dx = targetX - e.x;
        const dz = targetZ - e.z;
        const dist = Math.sqrt(dx * dx + dz * dz) || 1;
        const spd = SPECIES_CONFIGS.otter.baseSpeed * 0.85;
        e.vx += ((dx / dist) * spd - e.vx) * Math.min(1, dt * 4.5);
        e.vz += ((dz / dist) * spd - e.vz) * Math.min(1, dt * 4.5);
        e.x += e.vx * dt;
        e.z = clamp(e.z + e.vz * dt, minZ, maxZ);
        e.y += (surfaceY + Math.sin(e.phase) * 0.08 - e.y) * Math.min(1, dt * 7.0);
        e.yaw = lerpAngle(e.yaw, Math.atan2(e.vx, e.vz), dt * 6.5);
        e.pitch = Math.sin(e.phase * 0.8) * 0.08;
        e.roll = Math.sin(e.phase * 1.1) * 0.2;

        // Transition to either hunt a nearby live fish OR perform a playful river hop!
        if (e.stateTimer <= 0) {
          let nearestFish = -1;
          let nearestFishDistSq = 324; // 18m hunting radius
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

          if (nearestFish >= 0 && this.rng() < 0.5) {
            e.state = 'hunt';
            e.targetIdx = nearestFish;
            e.stateTimer = 5.5;
          } else if (e.cooldown <= 0) {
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
  }
}

export const wildlifeEngine = new WildlifeEngine();
