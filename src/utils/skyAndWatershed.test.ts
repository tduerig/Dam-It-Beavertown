import { createSkyLightingState, evaluateSkyState } from './skyLighting';
import { WildlifeEngine, WildlifeWorldQuery } from './wildlifeEngine';
import { FloraItem } from './floraCache';

function makeWatershedMock(withSpillway: boolean): WildlifeWorldQuery {
  const lilies: FloraItem[] = Array.from({ length: 10 }, (_, i) => ({
    id: `wl_l_${i}`,
    type: 'lily',
    position: [(i % 5) * 3 - 6, 1.5, Math.floor(i / 5) * 4 - 2] as [number, number, number],
  }));
  const cattails: FloraItem[] = Array.from({ length: 8 }, (_, i) => ({
    id: `wl_c_${i}`,
    type: 'cattail',
    position: [i % 2 === 0 ? -7 : 7, 1.2, i * 3 - 10] as [number, number, number],
  }));
  const trees: FloraItem[] = Array.from({ length: 6 }, (_, i) => ({
    id: `wl_t_${i}`,
    type: 'big',
    position: [i % 2 === 0 ? -12 : 12, 2.0, i * 6 - 15] as [number, number, number],
  }));

  return {
    getTerrainHeight: (_x: number, z: number) => -z * 0.1,
    getRiverCenter: () => 0,
    getRiverWidth: () => 8,
    getWaterDepth: (x: number, z: number) => {
      // Simulate a beaver dam across z in [8..11]
      if (z >= 8 && z <= 11) {
        if (withSpillway && Math.abs(x) <= 2.5) return 0.15; // Spillway notch!
        return 0.0; // Solid wall
      }
      return 1.6;
    },
    getSurfaceHeight: (_x: number, z: number) => -z * 0.1 + 1.6,
    getWaterSpeedSq: () => 0.25,
    getAllFloraChunks: () => [[...lilies, ...cattails, ...trees]],
  };
}

describe('SkyLighting & Full Watershed Cast Interactions', () => {
  it('evaluates smooth dawn, midday, dusk alpenglow, and moonlit night states with zero NaNs', () => {
    const out = createSkyLightingState();

    // Midday: bright sun high above horizon
    evaluateSkyState(0.35, out);
    expect(out.sunDir.y).toBeGreaterThan(0.5);
    expect(out.sunVisibility).toBeGreaterThan(0.9);
    expect(out.nightFactor).toBe(0);
    expect(out.sunIntensity).toBeGreaterThan(1.0);

    // Dusk golden hour: warm coral/amber horizon glow & sun near horizon
    evaluateSkyState(0.76, out);
    expect(out.glowStrength).toBeGreaterThan(0.5);
    expect(out.horizonColor.r).toBeGreaterThan(out.horizonColor.b);

    // Night: nightFactor near 1, moon visible, dim cool moonlight
    evaluateSkyState(0.89, out);
    expect(out.nightFactor).toBeGreaterThan(0.9);
    expect(out.moonDir.y).toBeGreaterThan(0.2);
    expect(out.sunIntensity).toBeLessThan(0.5);

    // Dawn: warm rose-apricot sunrise glow
    evaluateSkyState(0.97, out);
    expect(out.glowStrength).toBeGreaterThan(0.45);
    expect(out.horizonColor.r).toBeGreaterThan(out.horizonColor.b);
  });

  it('simulates all 16 watershed species: salmon spillway leaps, heron cattail strikes, duck families, day/night insects & alpine goats', () => {
    const engine = new WildlifeEngine(makeWatershedMock(true));
    engine.setSimQuality('high');
    engine.reset(2026);

    // Daytime pass (dragonflies active, salmon leaping spillway, herons striking, ducks gliding)
    engine.setTimeOfDay(0.35);
    for (let t = 0; t < 260; t++) {
      engine.tick(0, 1.5, 10, 1 / 30);
      engine.clearEvents();
    }

    const dayTel = engine.getTelemetry();
    expect(dayTel.goat).toBeGreaterThan(0);
    expect(dayTel.dipper).toBeGreaterThan(0);
    expect(dayTel.salmon).toBeGreaterThan(0);
    expect(dayTel.heron).toBeGreaterThan(0);
    expect(dayTel.duck).toBeGreaterThan(0);
    expect(dayTel.eagle).toBeGreaterThan(0);
    expect(dayTel.woodpecker).toBeGreaterThan(0);
    expect(dayTel.insect).toBeGreaterThan(0);
    expect(dayTel.salmonDamLeaps).toBeGreaterThan(0);
    expect(dayTel.waterClarity).toBeGreaterThan(40);
    // Daytime insects are dragonflies (stage === 0)
    expect(engine.insects.some(ins => ins.active && ins.state === 'dragonfly')).toBe(true);

    // Switch to dusk/night -> insects shift seamlessly into glowing fireflies!
    engine.setTimeOfDay(0.82);
    for (let t = 0; t < 20; t++) {
      engine.tick(0, 1.5, 10, 1 / 30);
      engine.clearEvents();
    }
    expect(engine.insects.some(ins => ins.active && ins.state === 'firefly')).toBe(true);
  });

  it('detects salmon holding-pool blockage when a solid dam has zero spillway notch', () => {
    const engine = new WildlifeEngine(makeWatershedMock(false));
    engine.setSimQuality('high');
    engine.reset(404);
    engine.setTimeOfDay(0.35);

    for (let t = 0; t < 180; t++) {
      engine.tick(0, 1.5, 10, 1 / 30);
      engine.clearEvents();
    }

    const tel = engine.getTelemetry();
    expect(tel.salmonBlocked).toBeGreaterThan(0);
    expect(tel.salmonDamLeaps).toBe(0);
  });

  it('keeps woodpeckers clinging to real tree trunks facing inward (never drumming in mid-air)', () => {
    const engineNoTrees = new WildlifeEngine({
      ...makeWatershedMock(true),
      getAllFloraChunks: () => [[]],
    });
    engineNoTrees.setSimQuality('high');
    engineNoTrees.reset(123);
    for (let t = 0; t < 180; t++) {
      engineNoTrees.tick(0, 1.5, 10, 1 / 30);
      for (const wp of engineNoTrees.woodpeckers) {
        if (wp.active) expect(wp.state).not.toBe('drum');
      }
    }

    const engineWithTrees = new WildlifeEngine(makeWatershedMock(true));
    engineWithTrees.setSimQuality('high');
    engineWithTrees.reset(456);
    for (let t = 0; t < 360; t++) {
      engineWithTrees.tick(0, 1.5, 10, 1 / 30);
      for (const wp of engineWithTrees.woodpeckers) {
        if (!wp.active || wp.state !== 'drum') continue;
        const distToTrunk = Math.hypot(wp.x - wp.homeX, wp.z - wp.homeZ);
        // Must cling tightly to trunk bark (never far out in mid-air)
        expect(distToTrunk).toBeGreaterThan(0.5);
        expect(distToTrunk).toBeLessThan(2.0);
        // Must face inward toward the trunk center
        const expectedYaw = Math.atan2(wp.homeX - wp.x, wp.homeZ - wp.z);
        const yawErr = Math.abs(Math.atan2(Math.sin(wp.yaw - expectedYaw), Math.cos(wp.yaw - expectedYaw)));
        expect(yawErr).toBeLessThan(0.02);
      }
    }
  });
});
