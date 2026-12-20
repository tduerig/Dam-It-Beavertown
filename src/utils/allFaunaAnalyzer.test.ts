jest.mock('@react-native-async-storage/async-storage', () => ({
  setItem: jest.fn(),
  getItem: jest.fn(),
  removeItem: jest.fn(),
}));

import * as fs from 'fs';
import * as path from 'path';
import { WaterEngine } from './WaterEngine';
import { WildlifeEngine, WildlifeWorldQuery, WildlifeEntity } from './wildlifeEngine';
import { getRiverCenter, getRiverWidth, getTerrainHeight, clearGeneratedTerrain } from './terrain';
import { applyTerrainMod, deserializeOffsets } from './terrainOffsets';
import { floraCache, FloraItem } from './floraCache';

type SpeciesKey =
  | 'bear' | 'orca' | 'fish' | 'frog' | 'turtle' | 'otter'
  | 'gull' | 'seal' | 'goat' | 'dipper' | 'salmon' | 'heron'
  | 'duck' | 'eagle' | 'woodpecker' | 'insect';

const POOL_MAP: Array<[SpeciesKey, (e: WildlifeEngine) => WildlifeEntity[]]> = [
  ['bear', e => e.bears],
  ['orca', e => e.orcas],
  ['fish', e => e.fish],
  ['frog', e => e.frogs],
  ['turtle', e => e.turtles],
  ['otter', e => e.otters],
  ['gull', e => e.gulls],
  ['seal', e => e.seals],
  ['goat', e => e.goats],
  ['dipper', e => e.dippers],
  ['salmon', e => e.salmon],
  ['heron', e => e.herons],
  ['duck', e => e.ducks],
  ['eagle', e => e.eagles],
  ['woodpecker', e => e.woodpeckers],
  ['insect', e => e.insects],
];

const WATER_BOUND = new Set<SpeciesKey>(['fish', 'salmon', 'orca']);

interface SpeciesStats {
  active: number;
  meanSpeed: number;
  spreadX: number;
  spreadZ: number;
  pctPingPong: number;
  pctDry: number;
  pctStuck: number;
  states: Record<string, number>;
  woodpeckerTrunkDistAvg?: number;
  woodpeckerYawErrMax?: number;
  flags: string[];
}

function runScenario(withBeaver: boolean) {
  clearGeneratedTerrain();
  deserializeOffsets({});
  floraCache.clear();

  const centerZ = 10;
  const centerX = getRiverCenter(centerZ);

  if (withBeaver) {
    // Realistic cross-channel beaver dam at z = 16 with a 2.5m spillway notch
    const damZ = 16;
    const damRx = getRiverCenter(damZ);
    const rw = getRiverWidth();
    const spillwayX = damRx + 2.5;
    for (let x = damRx - rw - 4; x <= damRx + rw + 4; x += 1.0) {
      if (Math.abs(x - spillwayX) < 1.25) continue;
      applyTerrainMod(x, damZ, 2.8, 1.8);
      applyTerrainMod(x, damZ + 1, 2.2, 1.5);
    }
  }

  const water = new WaterEngine();
  const warmup = withBeaver ? 240 : 120;
  for (let i = 0; i < warmup; i++) {
    water.update(centerX, centerZ, [], [], 1 / 30, 0);
  }

  // Seed realistic flora: trees along both banks (both small & big), lilies, cattails
  const items: FloraItem[] = [];
  for (let z = -60; z <= 95; z += 14) {
    const rx = getRiverCenter(z);
    const rw = getRiverWidth();
    for (const side of [-1, 1]) {
      const tx = rx + side * (rw + 5.5);
      const isBig = Math.abs(z) % 28 === 0;
      items.push({
        id: `tree_${z}_${side}`,
        type: isBig ? 'big' : 'small',
        position: [tx, getTerrainHeight(tx, z), z],
      });
    }
  }
  let lilyCount = 0;
  let cattailCount = 0;
  const maxLilies = withBeaver ? 26 : 10;
  const maxCattails = withBeaver ? 18 : 6;
  for (let z = -25; z <= 45; z += 3.5) {
    const rx = getRiverCenter(z);
    for (let dx = -12; dx <= 12; dx += 3.0) {
      const lx = rx + dx;
      const d = water.getWaterDepth(lx, z);
      const v = water.getVelocity(lx, z);
      const spdSq = v.x * v.x + v.z * v.z;
      if (d >= 0.45 && spdSq < 2.1 && lilyCount < maxLilies) {
        items.push({ id: `lily_${lilyCount++}`, type: 'lily', position: [lx, water.getSurfaceHeight(lx, z), z] });
      } else if (d >= 0.05 && d < 0.4 && cattailCount < maxCattails) {
        items.push({ id: `cat_${cattailCount++}`, type: 'cattail', position: [lx, getTerrainHeight(lx, z), z] });
      }
    }
  }
  floraCache.set('0,0', items);

  const world: WildlifeWorldQuery = {
    getTerrainHeight: (x, z) => getTerrainHeight(x, z),
    getWaterDepth: (x, z) => water.getWaterDepth(x, z),
    getSurfaceHeight: (x, z) => water.getSurfaceHeight(x, z),
    getWaterSpeedSq: (x, z) => {
      const v = water.getVelocity(x, z);
      return v.x * v.x + v.z * v.z;
    },
    getFlowVelocity: (x, z) => water.getVelocity(x, z),
    getRiverCenter: (z) => getRiverCenter(z),
    getRiverWidth: () => getRiverWidth(),
    getAllFloraChunks: () => [items],
  };

  const engine = new WildlifeEngine(world);
  engine.setSimQuality('high');
  engine.setTimeOfDay(0.35);
  engine.reset(2026);

  // Sample positions over 45s (1350 ticks at 30 Hz, sampled every 5 ticks = 270 samples/entity)
  const totalTicks = 1350;
  const sampleEvery = 5;
  const dt = 1 / 30;
  const sampleDt = dt * sampleEvery;

  const prevPos = new Map<string, { x: number; y: number; z: number; dx: number; dz: number }>();
  const accum: Record<SpeciesKey, {
    samples: number;
    speedSum: number;
    speedCount: number;
    minX: number; maxX: number;
    minZ: number; maxZ: number;
    pingPong: number;
    turnChecks: number;
    dry: number;
    stuck: number;
    states: Record<string, number>;
    wpDistSum: number;
    wpDistCount: number;
    wpYawErrMax: number;
  }> = {} as any;

  for (const [key] of POOL_MAP) {
    accum[key] = {
      samples: 0, speedSum: 0, speedCount: 0,
      minX: Infinity, maxX: -Infinity,
      minZ: Infinity, maxZ: -Infinity,
      pingPong: 0, turnChecks: 0, dry: 0, stuck: 0,
      states: {},
      wpDistSum: 0, wpDistCount: 0, wpYawErrMax: 0,
    };
  }

  for (let t = 0; t < totalTicks; t++) {
    // Keep water alive & gently sweep player focus so alpine-to-estuary pools stay awake
    if (t % 30 === 0) water.update(centerX, centerZ, [], [], 1 / 30, 0);
    const focusZ = t < 900 ? centerZ : (t < 1150 ? -45 : 75);
    const focusX = getRiverCenter(focusZ);
    engine.tick(focusX, getTerrainHeight(focusX, focusZ), focusZ, dt);
    engine.clearEvents();

    if (t % sampleEvery !== 0) continue;

    for (const [key, getter] of POOL_MAP) {
      const pool = getter(engine);
      const a = accum[key];
      for (let i = 0; i < pool.length; i++) {
        const e = pool[i];
        if (!e.active) continue;
        a.samples++;
        a.states[e.state] = (a.states[e.state] || 0) + 1;
        if (e.x < a.minX) a.minX = e.x;
        if (e.x > a.maxX) a.maxX = e.x;
        if (e.z < a.minZ) a.minZ = e.z;
        if (e.z > a.maxZ) a.maxZ = e.z;

        const d = water.getWaterDepth(e.x, e.z);
        if (WATER_BOUND.has(key) && e.state !== 'leap' && e.state !== 'breach' && e.state !== 'stranded' && d < 0.05) {
          a.dry++;
        }

        if (key === 'woodpecker' && e.state === 'drum') {
          const dist = Math.hypot(e.x - e.homeX, e.z - e.homeZ);
          a.wpDistSum += dist;
          a.wpDistCount++;
          const expectedYaw = Math.atan2(e.homeX - e.x, e.homeZ - e.z);
          const yawErr = Math.abs(Math.atan2(Math.sin(e.yaw - expectedYaw), Math.cos(e.yaw - expectedYaw)));
          if (yawErr > a.wpYawErrMax) a.wpYawErrMax = yawErr;
        }

        const id = `${key}_${i}`;
        const prev = prevPos.get(id);
        if (prev) {
          const dx = e.x - prev.x;
          const dz = e.z - prev.z;
          const dist = Math.hypot(dx, dz);
          const spd = dist / sampleDt;
          a.speedSum += spd;
          a.speedCount++;
          if (spd < 0.05 && e.state !== 'drum' && e.state !== 'bask' && e.state !== 'rest' && e.state !== 'perch' && e.state !== 'stalk' && e.state !== 'graze' && e.state !== 'wait') {
            a.stuck++;
          }
          const prevDist = Math.hypot(prev.dx, prev.dz);
          if (dist > 0.03 && prevDist > 0.03) {
            const dot = (dx * prev.dx + dz * prev.dz) / (dist * prevDist);
            a.turnChecks++;
            if (dot < -0.7) a.pingPong++;
          }
          prevPos.set(id, { x: e.x, y: e.y, z: e.z, dx, dz });
        } else {
          prevPos.set(id, { x: e.x, y: e.y, z: e.z, dx: 0, dz: 0 });
        }
      }
    }
  }

  const tel = engine.getTelemetry();
  const species: Record<SpeciesKey, SpeciesStats> = {} as any;
  for (const [key, getter] of POOL_MAP) {
    const a = accum[key];
    const active = getter(engine).filter(e => e.active).length;
    const meanSpeed = a.speedCount > 0 ? +(a.speedSum / a.speedCount).toFixed(2) : 0;
    const pctPingPong = a.turnChecks > 0 ? +((a.pingPong / a.turnChecks) * 100).toFixed(1) : 0;
    const pctDry = a.samples > 0 ? +((a.dry / a.samples) * 100).toFixed(1) : 0;
    const pctStuck = a.speedCount > 0 ? +((a.stuck / a.speedCount) * 100).toFixed(1) : 0;
    const flags: string[] = [];
    if (pctPingPong > 8) flags.push(`ping-pong ${pctPingPong}%`);
    if (WATER_BOUND.has(key) && pctDry > 5) flags.push(`dry ${pctDry}%`);
    if (pctStuck > 35 && key !== 'woodpecker' && key !== 'heron' && key !== 'turtle' && key !== 'frog') flags.push(`stuck ${pctStuck}%`);
    if (key === 'woodpecker' && a.wpYawErrMax > 0.05) flags.push(`wp-yaw ${a.wpYawErrMax.toFixed(2)}`);

    species[key] = {
      active,
      meanSpeed,
      spreadX: Number.isFinite(a.minX) ? +(a.maxX - a.minX).toFixed(1) : 0,
      spreadZ: Number.isFinite(a.minZ) ? +(a.maxZ - a.minZ).toFixed(1) : 0,
      pctPingPong,
      pctDry,
      pctStuck,
      states: a.states,
      ...(key === 'woodpecker' && a.wpDistCount > 0
        ? {
            woodpeckerTrunkDistAvg: +(a.wpDistSum / a.wpDistCount).toFixed(2),
            woodpeckerYawErrMax: +a.wpYawErrMax.toFixed(3),
          }
        : {}),
      flags,
    };
  }

  // Average pond depth upstream of dam (z = 0..14)
  let depthSum = 0;
  let depthN = 0;
  for (let z = 0; z <= 14; z += 2) {
    const rx = getRiverCenter(z);
    for (let dx = -6; dx <= 6; dx += 2) {
      depthSum += water.getWaterDepth(rx + dx, z);
      depthN++;
    }
  }
  const avgUpstreamDepth = +(depthSum / Math.max(1, depthN)).toFixed(2);

  return { withBeaver, avgUpstreamDepth, lilyCount, cattailCount, telemetry: tel, species };
}

describe('All-16-Species Fauna Trajectory Analyzer (With vs Without Beaver)', () => {
  it('runs both scenarios and outputs comparative metrics JSON', () => {
    const withoutBeaver = runScenario(false);
    const withBeaver = runScenario(true);
    const outPath = path.resolve(__dirname, '../../simtests/all_fauna_comparison.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify({ withoutBeaver, withBeaver }, null, 2));
    console.log('[ALL_FAUNA_COMPARISON]', JSON.stringify({
      noBeaver: { depth: withoutBeaver.avgUpstreamDepth, tel: withoutBeaver.telemetry },
      withBeaver: { depth: withBeaver.avgUpstreamDepth, tel: withBeaver.telemetry },
    }));
    expect(Object.keys(withBeaver.species).length).toBe(16);
    expect(withBeaver.lilyCount).toBeGreaterThan(withoutBeaver.lilyCount);
    expect(withBeaver.telemetry.waterClarity).toBeGreaterThanOrEqual(withoutBeaver.telemetry.waterClarity);
  });
});
