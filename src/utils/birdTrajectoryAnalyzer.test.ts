jest.mock('@react-native-async-storage/async-storage', () => ({
  setItem: jest.fn(),
  getItem: jest.fn(),
  removeItem: jest.fn(),
}));

import * as fs from 'fs';
import { BirdGuideEngine, BirdPOI, BirdPOICategory, BirdWorldQuery, BirdFlightState } from './birdGuideEngine';
import { WaterEngine } from './WaterEngine';
import { WildlifeEngine, WildlifeWorldQuery } from './wildlifeEngine';
import { getRiverCenter, getRiverWidth, getTerrainHeight, clearGeneratedTerrain } from './terrain';
import { applyTerrainMod, deserializeOffsets } from './terrainOffsets';
import { floraCache, FloraItem } from './floraCache';

interface BirdSample {
  t: number;
  state: BirdFlightState;
  poiId: string;
  poiCategory: string;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
  terrainY: number;
  waterY: number;
  birdClearance: number;
  camClearance: number;
  camYawRate: number;
  camPitchRate: number;
  birdRoll: number;
  birdSpeed: number;
  isGliding: boolean;
  poiAngleDeg: number;
  framingPOI: boolean;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

describe('AI Bird Trajectory & Camera Rig Comfort Analyzer (180s @ 30 Hz)', () => {
  test('meets all comfort, clearance, framing, POI coverage, and performance gates', () => {
    clearGeneratedTerrain();
    deserializeOffsets({});
    floraCache.clear();

    // 1. Build a realistic beaver dam at z = 16 with a 2.5m spillway notch
    const damZ = 16;
    const damRiverX = getRiverCenter(damZ);
    const rw = getRiverWidth();
    const spillwayX = damRiverX + 2.5;
    const damCells: Array<[number, number]> = [];
    for (let x = damRiverX - rw - 4; x <= damRiverX + rw + 4; x += 1.0) {
      if (Math.abs(x - spillwayX) < 1.25) continue;
      applyTerrainMod(x, damZ, 2.8, 1.8);
      applyTerrainMod(x, damZ + 1, 2.2, 1.5);
      damCells.push([+x.toFixed(1), damZ]);
    }

    // 2. Warm up WaterEngine around dam / pond corridor
    const water = new WaterEngine();
    const centerRiverX = getRiverCenter(10);
    for (let i = 0; i < 120; i++) {
      water.update(centerRiverX, 10, [], [], 1 / 30, 0);
    }

    // Seed lilypads in calm pond upstream of dam
    const floraItems: FloraItem[] = [];
    for (let z = -6; z <= 14; z += 3.5) {
      const rx = getRiverCenter(z);
      for (let dx = -10; dx <= 10; dx += 3.5) {
        const lx = rx + dx;
        const d = water.getWaterDepth(lx, z);
        if (d >= 0.35 && floraItems.length < 18) {
          floraItems.push({
            id: `bird_lily_${floraItems.length}`,
            type: 'lily',
            position: [lx, water.getSurfaceHeight(lx, z), z],
          });
        }
      }
    }
    floraCache.set('0,0', floraItems);

    // 3. Spin up WildlifeEngine to get live otter/bear/coastal positions
    const wildlifeQuery: WildlifeWorldQuery = {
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
    const wildlife = new WildlifeEngine(wildlifeQuery);
    wildlife.setSimQuality('high');
    wildlife.reset(4242);
    for (let i = 0; i < 30; i++) {
      wildlife.tick(damRiverX + 6, 4, 15, 1 / 15);
      wildlife.clearEvents();
    }

    // Find live wildlife anchors (with deterministic fallback along valley)
    const liveOtter = wildlife.otters.find(e => e.active);
    const liveBear = wildlife.bears.find(e => e.active);

    const beaverX = damRiverX + 6.5;
    const beaverZ = 15.0;
    const pondZ = 6.0;
    const pondX = getRiverCenter(pondZ);
    const otterZ = liveOtter ? liveOtter.z : 34.0;
    const otterX = liveOtter ? liveOtter.x : getRiverCenter(otterZ);
    const bearZ = liveBear ? Math.max(-55, Math.min(-25, liveBear.z)) : -34.0;
    const bearX = liveBear ? liveBear.x : getRiverCenter(bearZ) - 9.0;
    const estuaryZ = 95.0;
    const estuaryX = getRiverCenter(estuaryZ);

    const worldQuery: BirdWorldQuery = {
      getTerrainHeight,
      getWaterSurfaceHeight: (x, z) => water.getSurfaceHeight(x, z),
      getRiverCenter,
    };

    const makePOI = (
      id: string,
      category: BirdPOICategory,
      label: string,
      x: number,
      z: number,
      orbitRadius: number,
      orbitDuration: number,
    ): BirdPOI => {
      const tY = getTerrainHeight(x, z);
      const wY = water.getSurfaceHeight(x, z);
      const y = wY > -45 ? Math.max(tY, wY) : tY;
      return { id, category, label, x, y, z, orbitRadius, orbitDuration };
    };

    const pois: BirdPOI[] = [
      makePOI('poi_beaver', 'beaver', 'Player Beaver', beaverX, beaverZ, 14.0, 11.0),
      makePOI('poi_dam', 'dam', 'Main Beaver Dam', damRiverX, damZ, 15.0, 11.5),
      makePOI('poi_pond', 'pond', 'Lilypad Pond', pondX, pondZ, 15.0, 11.5),
      makePOI('poi_otter', 'otter', 'River Otters', otterX, otterZ, 15.5, 11.5),
      makePOI('poi_bear', 'bear', 'Alpine Grizzly', bearX, bearZ, 16.5, 12.0),
      makePOI('poi_estuary', 'estuary', 'Coastal Estuary', estuaryX, estuaryZ, 18.0, 12.0),
    ];

    // 4. Initialize BirdGuideEngine near the player's beaver/dam
    const engine = new BirdGuideEngine();
    engine.setPOIs(pois);
    engine.reset(beaverX - 10, beaverZ - 14, worldQuery, Math.atan2(10, 14));

    const TOTAL_SECONDS = 180;
    const HZ = 30;
    const DT = 1 / HZ;
    const TOTAL_TICKS = TOTAL_SECONDS * HZ; // 5,400 ticks
    const SAMPLE_EVERY_TICKS = 7; // ~0.233s -> ~771 samples (approx 0.25s cadence)

    const samples: BirdSample[] = [];
    const camYawRates: number[] = [];
    const camPitchRates: number[] = [];
    let minBirdClearance = Infinity;
    let minSwoopBirdClearance = Infinity;
    let minCamClearance = Infinity;
    let maxBirdRoll = 0;
    let nanCount = 0;
    let orbitOrApproachTicks = 0;
    let framingTicks = 0;
    const stateTicks: Record<BirdFlightState, number> = { cruise: 0, orbit: 0, thermal: 0, swoop: 0 };

    let prevCamYaw = engine.camYaw;
    let prevCamPitch = engine.camPitch;

    const tStart = performance.now();
    for (let tick = 1; tick <= TOTAL_TICKS; tick++) {
      engine.update(DT, worldQuery);

      // Finite / NaN audit
      if (
        !Number.isFinite(engine.birdX) || !Number.isFinite(engine.birdY) || !Number.isFinite(engine.birdZ) ||
        !Number.isFinite(engine.camX) || !Number.isFinite(engine.camY) || !Number.isFinite(engine.camZ) ||
        !Number.isFinite(engine.lookAtX) || !Number.isFinite(engine.lookAtY) || !Number.isFinite(engine.lookAtZ)
      ) {
        nanCount++;
      }

      stateTicks[engine.state]++;

      // Measure actual finite-difference camera angular rates
      let dYaw = engine.camYaw - prevCamYaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const yawRate = Math.abs(dYaw) / DT;
      const pitchRate = Math.abs(engine.camPitch - prevCamPitch) / DT;
      camYawRates.push(yawRate);
      camPitchRates.push(pitchRate);
      prevCamYaw = engine.camYaw;
      prevCamPitch = engine.camPitch;

      // Clearances
      const btY = getTerrainHeight(engine.birdX, engine.birdZ);
      const bwY = water.getSurfaceHeight(engine.birdX, engine.birdZ);
      const bSurface = bwY > -45 ? Math.max(btY, bwY) : btY;
      const bClear = engine.birdY - bSurface;
      if (engine.state === 'swoop') {
        if (bClear < minSwoopBirdClearance) minSwoopBirdClearance = bClear;
      } else {
        if (bClear < minBirdClearance) minBirdClearance = bClear;
      }

      const ctY = getTerrainHeight(engine.camX, engine.camZ);
      const cwY = water.getSurfaceHeight(engine.camX, engine.camZ);
      const cSurface = cwY > -45 ? Math.max(ctY, cwY) : ctY;
      const cClear = engine.camY - cSurface;
      if (cClear < minCamClearance) minCamClearance = cClear;

      if (Math.abs(engine.birdRoll) > maxBirdRoll) maxBirdRoll = Math.abs(engine.birdRoll);

      // POI framing check (angle between camera forward vector and camera->POI vector)
      const activePOI = engine.getActivePOI()!;
      const fx = engine.lookAtX - engine.camX;
      const fy = engine.lookAtY - engine.camY;
      const fz = engine.lookAtZ - engine.camZ;
      const fLen = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1;

      const px = activePOI.x - engine.camX;
      const py = activePOI.y - engine.camY;
      const pz = activePOI.z - engine.camZ;
      const pLen = Math.sqrt(px * px + py * py + pz * pz) || 1;

      const dot = Math.max(-1, Math.min(1, (fx * px + fy * py + fz * pz) / (fLen * pLen)));
      const angleDeg = (Math.acos(dot) * 180) / Math.PI;
      const horizDistToPOI = Math.hypot(activePOI.x - engine.birdX, activePOI.z - engine.birdZ);
      const isOrbitOrApproach = engine.state === 'orbit' || horizDistToPOI <= 45;
      const isFraming = angleDeg <= 50.0;
      if (isOrbitOrApproach) {
        orbitOrApproachTicks++;
        if (isFraming) framingTicks++;
      }

      if (tick % SAMPLE_EVERY_TICKS === 0 || tick === TOTAL_TICKS) {
        samples.push({
          t: +(tick * DT).toFixed(2),
          state: engine.state,
          poiId: activePOI.id,
          poiCategory: activePOI.category,
          bx: +engine.birdX.toFixed(2),
          by: +engine.birdY.toFixed(2),
          bz: +engine.birdZ.toFixed(2),
          cx: +engine.camX.toFixed(2),
          cy: +engine.camY.toFixed(2),
          cz: +engine.camZ.toFixed(2),
          terrainY: +btY.toFixed(2),
          waterY: +(bwY > -45 ? bwY : btY - 2).toFixed(2),
          birdClearance: +bClear.toFixed(2),
          camClearance: +cClear.toFixed(2),
          camYawRate: +yawRate.toFixed(3),
          camPitchRate: +pitchRate.toFixed(3),
          birdRoll: +engine.birdRoll.toFixed(3),
          birdSpeed: +engine.birdSpeed.toFixed(2),
          isGliding: engine.isGliding,
          poiAngleDeg: +angleDeg.toFixed(1),
          framingPOI: isFraming,
        });
      }
    }
    const elapsedMs = performance.now() - tStart;
    const msPerTick = elapsedMs / TOTAL_TICKS;

    camYawRates.sort((a, b) => a - b);
    camPitchRates.sort((a, b) => a - b);
    const p99CamYawRate = percentile(camYawRates, 99);
    const p99CamPitchRate = percentile(camPitchRates, 99);
    const maxCamYawRate = camYawRates[camYawRates.length - 1] ?? 0;
    const maxCamPitchRate = camPitchRates[camPitchRates.length - 1] ?? 0;
    const pctTimeFramingPOI = orbitOrApproachTicks > 0 ? (framingTicks / orbitOrApproachTicks) * 100 : 0;
    const visitedCategories = engine.getVisitedCategoryCount();

    // Build river centerline for overhead map
    const riverCenterline: Array<[number, number]> = [];
    for (let z = -65; z <= 125; z += 4) {
      riverCenterline.push([+getRiverCenter(z).toFixed(2), z]);
    }

    const reportPayload = {
      generatedAt: new Date().toISOString(),
      durationSec: TOTAL_SECONDS,
      tickHz: HZ,
      totalTicks: TOTAL_TICKS,
      sampleCount: samples.length,
      metrics: {
        minBirdClearance: +minBirdClearance.toFixed(2),
        minSwoopBirdClearance: Number.isFinite(minSwoopBirdClearance) ? +minSwoopBirdClearance.toFixed(2) : null,
        minCamClearance: +minCamClearance.toFixed(2),
        swoopCount: engine.swoopCount,
        p99CamYawRate: +p99CamYawRate.toFixed(3),
        maxCamYawRate: +maxCamYawRate.toFixed(3),
        p99CamPitchRate: +p99CamPitchRate.toFixed(3),
        maxCamPitchRate: +maxCamPitchRate.toFixed(3),
        maxBirdRoll: +maxBirdRoll.toFixed(3),
        visitedCategories,
        pctTimeFramingPOI: +pctTimeFramingPOI.toFixed(1),
        nanCount,
        msPerTick: +msPerTick.toFixed(5),
        statePct: {
          cruise: +((stateTicks.cruise / TOTAL_TICKS) * 100).toFixed(1),
          orbit: +((stateTicks.orbit / TOTAL_TICKS) * 100).toFixed(1),
          thermal: +((stateTicks.thermal / TOTAL_TICKS) * 100).toFixed(1),
          swoop: +((stateTicks.swoop / TOTAL_TICKS) * 100).toFixed(1),
        },
      },
      pois: pois.map(p => ({
        id: p.id,
        category: p.category,
        label: p.label,
        x: +p.x.toFixed(2),
        y: +p.y.toFixed(2),
        z: +p.z.toFixed(2),
        orbitRadius: p.orbitRadius ?? 15,
      })),
      damCells,
      riverCenterline,
      samples,
    };

    fs.writeFileSync('/tmp/bird_trajectories.json', JSON.stringify(reportPayload));

    console.log('[BIRD_TRAJECTORY_METRICS]', JSON.stringify(reportPayload.metrics));

    // Strict comfort & safety gates
    expect(nanCount).toBe(0);
    expect(minBirdClearance).toBeGreaterThanOrEqual(5.0);
    expect(minCamClearance).toBeGreaterThanOrEqual(4.5);
    expect(p99CamYawRate).toBeLessThanOrEqual(0.55);
    expect(p99CamPitchRate).toBeLessThanOrEqual(0.35);
    expect(maxBirdRoll).toBeLessThanOrEqual(0.31);
    expect(visitedCategories).toBeGreaterThanOrEqual(4);
    expect(pctTimeFramingPOI).toBeGreaterThanOrEqual(50.0);
    expect(engine.swoopCount).toBeGreaterThanOrEqual(1);
    expect(msPerTick).toBeLessThan(0.05);
  });

  test('nextPOI() smoothly switches target without NaNs or camera whip', () => {
    clearGeneratedTerrain();
    deserializeOffsets({});
    const worldQuery: BirdWorldQuery = {
      getTerrainHeight,
      getWaterSurfaceHeight: () => -100,
      getRiverCenter,
    };
    const engine = new BirdGuideEngine();
    engine.setPOIs([
      { id: 'a', category: 'beaver', label: 'Beaver', x: 0, y: 0, z: 15 },
      { id: 'b', category: 'bear', label: 'Bear', x: 10, y: 6, z: -40 },
    ]);
    engine.reset(0, 0, worldQuery, 0);
    for (let i = 0; i < 60; i++) engine.update(1 / 30, worldQuery);

    const prevYaw = engine.camYaw;
    const prevPitch = engine.camPitch;
    const next = engine.nextPOI(worldQuery);
    expect(next?.id).toBe('b');

    // Immediately after skip, single-step camera rate must stay strictly bounded
    engine.update(1 / 30, worldQuery);
    let dYaw = engine.camYaw - prevYaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    expect(Math.abs(dYaw) * 30).toBeLessThanOrEqual(0.55);
    expect(Math.abs(engine.camPitch - prevPitch) * 30).toBeLessThanOrEqual(0.35);
    expect(Number.isFinite(engine.camX)).toBe(true);
  });
});
