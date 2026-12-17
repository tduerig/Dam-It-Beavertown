jest.mock('@react-native-async-storage/async-storage', () => ({
  setItem: jest.fn(),
  getItem: jest.fn(),
  removeItem: jest.fn(),
}));

import * as fs from 'fs';
import * as path from 'path';
import { WaterEngine } from './WaterEngine';
import { WildlifeEngine, WildlifeWorldQuery, WildlifeEntity } from './wildlifeEngine';
import { POND_HYDROLOGY } from './wildlifeConfig';
import { getRiverCenter, getRiverWidth, getTerrainHeight, clearGeneratedTerrain } from './terrain';
import { applyTerrainMod, deserializeOffsets } from './terrainOffsets';
import { floraCache, FloraItem } from './floraCache';

type SpeciesName = 'fish' | 'turtle' | 'frog' | 'otter';

interface TrailSample {
  t: number;
  x: number;
  z: number;
  state: string;
  depth: number;
  flow: number;
  scale: number;
}

interface EntityTrail {
  id: string;
  species: SpeciesName;
  samples: TrailSample[];
}

interface SpeciesDiagnostics {
  entityCount: number;
  sampleCount: number;
  minNearestNeighborDist: number;
  pctCrowded: number;
  collinearityScore: number;
  lateralSpreadStdX: number;
  pctStuckOrPingPong: number;
  pctDryOrShallow: number;
  meanSpeed: number;
  jumpCount: number;
  strandedCount: number;
  hopCount: number;
  fishEaten: number;
  frogsEaten: number;
  flags: string[];
}

interface ScenarioOutput {
  name: string;
  label: string;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; gridSize: number };
  riverCenterline: Array<[number, number]>;
  waterDepthGrid: number[]; // 100x100 flattened row-major (z then x)
  damCells: Array<[number, number]>;
  lilies: Array<[number, number]>;
  trails: EntityTrail[];
  diagnostics: Record<SpeciesName, SpeciesDiagnostics>;
}

const GRID_SIZE = 100;
const MIN_Z = -35;
const MAX_Z = 55; // span 90m
const CENTER_Z = 10;

function runScenario(withDam: boolean): ScenarioOutput {
  clearGeneratedTerrain();
  deserializeOffsets({});
  floraCache.clear();

  const centerRiverX = getRiverCenter(CENTER_Z);
  const minX = Math.round(centerRiverX - 40);
  const maxX = Math.round(centerRiverX + 40);

  const damCells: Array<[number, number]> = [];
  if (withDam) {
    // Build a realistic cross-channel beaver dam at z = 16 with a 2.5m spillway notch at riverX + 2.5
    const damZ = 16;
    const damRiverX = getRiverCenter(damZ);
    const rw = getRiverWidth();
    const spillwayX = damRiverX + 2.5;
    for (let x = damRiverX - rw - 4; x <= damRiverX + rw + 4; x += 1.0) {
      if (Math.abs(x - spillwayX) < 1.25) continue; // 2.5m natural spillway notch
      applyTerrainMod(x, damZ, 2.8, 1.8);
      applyTerrainMod(x, damZ + 1, 2.2, 1.5);
      damCells.push([+x.toFixed(1), damZ]);
    }
  }

  const water = new WaterEngine();
  // Warm up water engine centered on (centerRiverX, CENTER_Z)
  const warmupTicks = withDam ? 240 : 120;
  for (let i = 0; i < warmupTicks; i++) {
    water.update(centerRiverX, CENTER_Z, [], [], 1 / 30, 0);
  }

  // Seed lilypads in calm wet spots (naturally richer in dammed pond, sparse in fast pristine river)
  const lilies: Array<[number, number]> = [];
  const floraItems: FloraItem[] = [];
  for (let z = MIN_Z + 10; z <= MAX_Z - 15; z += 3.5) {
    const rx = getRiverCenter(z);
    for (let dx = -12; dx <= 12; dx += 3.0) {
      const lx = rx + dx;
      const d = water.getWaterDepth(lx, z);
      const v = water.getVelocity(lx, z);
      const spdSq = v.x * v.x + v.z * v.z;
      if (d >= 0.45 && spdSq < 2.1 && floraItems.length < (withDam ? 26 : 10)) {
        lilies.push([+lx.toFixed(2), +z.toFixed(2)]);
        floraItems.push({
          id: `trail_lily_${floraItems.length}`,
          type: 'lily',
          position: [lx, water.getSurfaceHeight(lx, z), z],
        });
      }
    }
  }
  floraCache.set('0,0', floraItems);

  const worldQuery: WildlifeWorldQuery = {
    getTerrainHeight,
    getRiverCenter,
    getRiverWidth,
    getWaterDepth: (x, z) => water.getWaterDepth(x, z),
    getSurfaceHeight: (x, z) => water.getSurfaceHeight(x, z),
    getWaterSpeedSq: (x, z) => {
      const v = water.getVelocity(x, z);
      return v.x * v.x + v.z * v.z;
    },
    getFlowVelocity: (x, z) => water.getVelocity(x, z),
    getAllFloraChunks: () => floraCache.getAllChunks(),
  };

  const wildlife = new WildlifeEngine(worldQuery);
  wildlife.setSimQuality('high');
  wildlife.reset(withDam ? 4242 : 4242);

  // Brief 3s wildlife settle before recording
  for (let i = 0; i < 45; i++) {
    wildlife.tick(centerRiverX + 30, 5, CENTER_Z, 1 / 15);
    wildlife.clearEvents();
  }

  // Record 90 simulated seconds at 15 TPS = 1,350 ticks, sampling every 0.5s (~7-8 ticks)
  const TPS = 15;
  const TOTAL_TICKS = 90 * TPS;
  const SAMPLE_EVERY = 8; // ~0.53s

  const trailMap = new Map<string, EntityTrail>();
  const recordPool = (species: SpeciesName, pool: WildlifeEntity[], tSec: number) => {
    for (let i = 0; i < pool.length; i++) {
      const e = pool[i];
      if (!e.active) continue;
      if (e.z < MIN_Z - 5 || e.z > MAX_Z + 5) continue;
      const id = `${species}_${i}`;
      let tr = trailMap.get(id);
      if (!tr) {
        tr = { id, species, samples: [] };
        trailMap.set(id, tr);
      }
      const d = water.getWaterDepth(e.x, e.z);
      const v = water.getVelocity(e.x, e.z);
      const flow = Math.sqrt(v.x * v.x + v.z * v.z);
      tr.samples.push({
        t: +tSec.toFixed(2),
        x: +e.x.toFixed(2),
        z: +e.z.toFixed(2),
        state: e.state,
        depth: +d.toFixed(2),
        flow: +flow.toFixed(2),
        scale: +e.scale.toFixed(2),
      });
    }
  };

  // Per-frame crowding & collinearity accumulators
  const frameStats: Record<
    SpeciesName,
    {
      minNN: number;
      crowdedSamples: number;
      totalPairsChecks: number;
      collinearTriples: number;
      totalTriples: number;
      lateralOffsets: number[];
      drySamples: number;
      totalSamples: number;
      strandedSamples: number;
    }
  > = {
    fish: { minNN: Infinity, crowdedSamples: 0, totalPairsChecks: 0, collinearTriples: 0, totalTriples: 0, lateralOffsets: [], drySamples: 0, totalSamples: 0, strandedSamples: 0 },
    turtle: { minNN: Infinity, crowdedSamples: 0, totalPairsChecks: 0, collinearTriples: 0, totalTriples: 0, lateralOffsets: [], drySamples: 0, totalSamples: 0, strandedSamples: 0 },
    frog: { minNN: Infinity, crowdedSamples: 0, totalPairsChecks: 0, collinearTriples: 0, totalTriples: 0, lateralOffsets: [], drySamples: 0, totalSamples: 0, strandedSamples: 0 },
    otter: { minNN: Infinity, crowdedSamples: 0, totalPairsChecks: 0, collinearTriples: 0, totalTriples: 0, lateralOffsets: [], drySamples: 0, totalSamples: 0, strandedSamples: 0 },
  };

  const analyzeSnapshot = (species: SpeciesName, pool: WildlifeEntity[]) => {
    const active: WildlifeEntity[] = [];
    for (let i = 0; i < pool.length; i++) {
      const e = pool[i];
      if (!e.active || e.z < MIN_Z - 5 || e.z > MAX_Z + 5) continue;
      active.push(e);
    }
    const st = frameStats[species];
    const minDepth = species === 'fish' ? POND_HYDROLOGY.fishMinDepth : species === 'otter' ? 0.2 : 0.3;

    for (let i = 0; i < active.length; i++) {
      const a = active[i];
      st.totalSamples++;
      st.lateralOffsets.push(a.x - getRiverCenter(a.z));
      const d = water.getWaterDepth(a.x, a.z);
      if (d < minDepth && a.state !== 'jump' && a.state !== 'leap' && a.state !== 'hop') {
        st.drySamples++;
      }
      if (a.state === 'stranded') st.strandedSamples++;

      if (active.length > 1) {
        let bestDist = Infinity;
        for (let j = 0; j < active.length; j++) {
          if (i === j) continue;
          const b = active[j];
          const dist = Math.hypot(a.x - b.x, a.z - b.z);
          if (dist < bestDist) bestDist = dist;
        }
        st.totalPairsChecks++;
        if (bestDist < st.minNN) st.minNN = bestDist;
        if (bestDist < 0.9) st.crowdedSamples++;
      }
    }

    // Collinearity check (conga-line detector): triples aligned in tight vertical band |dx| < 0.8m while spread in z
    const n = Math.min(active.length, 24);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (Math.abs(active[i].x - active[j].x) > 0.8) continue;
        const dz12 = Math.abs(active[i].z - active[j].z);
        if (dz12 < 0.5 || dz12 > 18) continue;
        for (let k = j + 1; k < n; k++) {
          st.totalTriples++;
          const dx13 = Math.abs(active[i].x - active[k].x);
          const dx23 = Math.abs(active[j].x - active[k].x);
          const dz13 = Math.abs(active[i].z - active[k].z);
          if (dx13 < 0.8 && dx23 < 0.8 && dz13 > 0.8 && dz13 < 24) {
            st.collinearTriples++;
          }
        }
      }
    }
  };

  for (let tick = 0; tick < TOTAL_TICKS; tick++) {
    // Keep water live every 2nd wildlife tick
    if (tick % 2 === 0) {
      water.update(centerRiverX, CENTER_Z, [], [], 1 / 15, 0);
    }
    // Keep "player" parked on the far bank (+30m) so player flee doesn't distort natural AI trails
    wildlife.tick(centerRiverX + 30, 5, CENTER_Z, 1 / TPS);
    wildlife.clearEvents();

    if (tick % SAMPLE_EVERY === 0) {
      const tSec = tick / TPS;
      recordPool('fish', wildlife.fish, tSec);
      recordPool('turtle', wildlife.turtles, tSec);
      recordPool('frog', wildlife.frogs, tSec);
      recordPool('otter', wildlife.otters, tSec);

      analyzeSnapshot('fish', wildlife.fish);
      analyzeSnapshot('turtle', wildlife.turtles);
      analyzeSnapshot('frog', wildlife.frogs);
      analyzeSnapshot('otter', wildlife.otters);
    }
  }

  const trails = Array.from(trailMap.values());

  // Compute per-species diagnostics
  const speciesList: SpeciesName[] = ['fish', 'turtle', 'frog', 'otter'];
  const diagnostics = {} as Record<SpeciesName, SpeciesDiagnostics>;

  for (const sp of speciesList) {
    const spTrails = trails.filter((t) => t.species === sp);
    const st = frameStats[sp];

    // Speed & ping-pong / stuck detection over 5s windows (~9 samples)
    let speedSum = 0;
    let speedCount = 0;
    let stuckEntities = 0;
    let eligibleStuckEntities = 0;

    for (const tr of spTrails) {
      const s = tr.samples;
      for (let i = 1; i < s.length; i++) {
        const dt = s[i].t - s[i - 1].t;
        const stepDist = Math.hypot(s[i].x - s[i - 1].x, s[i].z - s[i - 1].z);
        // Ignore slot-recycle teleports (>8m in 0.5s) when computing speed
        if (dt > 0 && stepDist <= 8.0) {
          speedSum += stepDist / dt;
          speedCount++;
        }
      }
      if (s.length >= 10) {
        eligibleStuckEntities++;
        let stuckWindows = 0;
        let totalWindows = 0;
        for (let i = 0; i + 9 < s.length; i += 5) {
          totalWindows++;
          const netDisp = Math.hypot(s[i + 9].x - s[i].x, s[i + 9].z - s[i].z);
          let pathLen = 0;
          for (let k = i + 1; k <= i + 9; k++) {
            pathLen += Math.hypot(s[k].x - s[k - 1].x, s[k].z - s[k - 1].z);
          }
          // Stuck or ping-ponging (tiny net displacement while oscillating, or frozen for non-frog)
          if (netDisp < 0.5 && (pathLen > 1.2 || (sp !== 'frog' && pathLen < 0.1))) {
            stuckWindows++;
          }
        }
        if (totalWindows > 0 && stuckWindows / totalWindows >= 0.4) {
          stuckEntities++;
        }
      }
    }

    // Std-dev of lateral spread (x - riverCenter(z))
    let stdX = 0;
    if (st.lateralOffsets.length > 1) {
      const mean = st.lateralOffsets.reduce((a, b) => a + b, 0) / st.lateralOffsets.length;
      const variance = st.lateralOffsets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / st.lateralOffsets.length;
      stdX = Math.sqrt(variance);
    }

    const pctCrowded = st.totalPairsChecks > 0 ? +((st.crowdedSamples / st.totalPairsChecks) * 100).toFixed(1) : 0;
    const collinearityScore = st.totalTriples > 0 ? +((st.collinearTriples / st.totalTriples) * 100).toFixed(1) : 0;
    const pctStuckOrPingPong = eligibleStuckEntities > 0 ? +((stuckEntities / eligibleStuckEntities) * 100).toFixed(1) : 0;
    const pctDryOrShallow = st.totalSamples > 0 ? +((st.drySamples / st.totalSamples) * 100).toFixed(1) : 0;

    const flags: string[] = [];
    if (collinearityScore >= 12) flags.push('CONGA_LINE');
    if (pctCrowded >= 20) flags.push('CROWDED_STACK');
    if (pctStuckOrPingPong >= 25) flags.push('WALL_PINGPONG');
    if (spTrails.length >= 3 && stdX < 1.2) flags.push('CENTERLINE_RAILROAD');
    if (pctDryOrShallow >= 5) flags.push('DRY_GLITCH');

    diagnostics[sp] = {
      entityCount: spTrails.length,
      sampleCount: st.totalSamples,
      minNearestNeighborDist: Number.isFinite(st.minNN) ? +st.minNN.toFixed(2) : -1,
      pctCrowded,
      collinearityScore,
      lateralSpreadStdX: +stdX.toFixed(2),
      pctStuckOrPingPong,
      pctDryOrShallow,
      meanSpeed: speedCount > 0 ? +(speedSum / speedCount).toFixed(2) : 0,
      jumpCount: sp === 'fish' ? wildlife.fishJumpCount : 0,
      strandedCount: st.strandedSamples,
      hopCount: sp === 'otter' ? wildlife.otterHopCount : 0,
      fishEaten: sp === 'otter' ? wildlife.fishEatenCount : 0,
      frogsEaten: sp === 'otter' ? wildlife.frogsEatenCount : 0,
      flags,
    };
  }

  // Export 100x100 overhead water depth grid
  const waterDepthGrid: number[] = new Array(GRID_SIZE * GRID_SIZE);
  for (let gz = 0; gz < GRID_SIZE; gz++) {
    const wz = MIN_Z + (gz / (GRID_SIZE - 1)) * (MAX_Z - MIN_Z);
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const wx = minX + (gx / (GRID_SIZE - 1)) * (maxX - minX);
      waterDepthGrid[gz * GRID_SIZE + gx] = +water.getWaterDepth(wx, wz).toFixed(2);
    }
  }

  const riverCenterline: Array<[number, number]> = [];
  for (let z = MIN_Z; z <= MAX_Z; z += 2) {
    riverCenterline.push([+getRiverCenter(z).toFixed(2), z]);
  }

  return {
    name: withDam ? 'after_dam' : 'before_dam',
    label: withDam ? 'After Dam (z=16 w/ 2.5m Spillway)' : 'Before Dam (Pristine River)',
    bounds: { minX, maxX, minZ: MIN_Z, maxZ: MAX_Z, gridSize: GRID_SIZE },
    riverCenterline,
    waterDepthGrid,
    damCells,
    lilies,
    trails,
    diagnostics,
  };
}

describe('NPC Overhead Trail & Behavior Analyzer', () => {
  it('records 90s Before-Dam vs After-Dam trails and exports diagnostics JSON', () => {
    const before = runScenario(false);
    const after = runScenario(true);

    const outPath = path.resolve(process.cwd(), 'simtests', process.env.TRAIL_OUTPUT || 'npc_trails_baseline.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(
      outPath,
      JSON.stringify({ generatedAt: new Date().toISOString(), before_dam: before, after_dam: after }, null, 2)
    );

    console.log('[TRAIL_DIAGNOSTICS_BEFORE]', JSON.stringify(before.diagnostics));
    console.log('[TRAIL_DIAGNOSTICS_AFTER]', JSON.stringify(after.diagnostics));

    expect(before.trails.length).toBeGreaterThan(0);
    expect(after.trails.length).toBeGreaterThan(0);
    expect(fs.existsSync(outPath)).toBe(true);
  });
});
