jest.mock('@react-native-async-storage/async-storage', () => ({
  setItem: jest.fn(),
  getItem: jest.fn(),
  removeItem: jest.fn(),
}));

import { WildlifeEngine, WildlifeWorldQuery, WildlifeEntity } from './wildlifeEngine';
import { POND_HYDROLOGY, getSpeciesCap } from './wildlifeConfig';
import { FloraItem } from './floraCache';
import { soundEngine } from './SoundEngine';
import { createBenchmarkResult } from '../benchmarks/benchmarkReporter';

function makeCalmPondWorld(lilies: FloraItem[], waterSpeed = 0.25, waterDepth = 1.8): WildlifeWorldQuery {
  const speedSq = waterSpeed * waterSpeed;
  return {
    getTerrainHeight: (_x: number, z: number) => -z * 0.1,
    getRiverCenter: (_z: number) => 0,
    getRiverWidth: () => 8,
    getWaterDepth: () => waterDepth,
    getSurfaceHeight: (_x: number, z: number) => -z * 0.1 + waterDepth,
    getWaterSpeedSq: () => speedSq,
    getAllFloraChunks: () => (lilies.length > 0 ? [lilies] : []),
  };
}

function assertAllFinite(entities: WildlifeEntity[]) {
  for (const e of entities) {
    if (!e.active) continue;
    expect(Number.isFinite(e.x)).toBe(true);
    expect(Number.isFinite(e.y)).toBe(true);
    expect(Number.isFinite(e.z)).toBe(true);
    expect(Number.isFinite(e.vx)).toBe(true);
    expect(Number.isFinite(e.vy)).toBe(true);
    expect(Number.isFinite(e.vz)).toBe(true);
    expect(Number.isFinite(e.yaw)).toBe(true);
    expect(Number.isFinite(e.pitch)).toBe(true);
    expect(Number.isFinite(e.roll)).toBe(true);
  }
}

describe('WildlifeEngine — Elevation Zones, Pond Hydrology & Otter Predation', () => {
  it('keeps Bears strictly in top-of-mountain / headwaters zone and Orcas in deep bottom estuary', () => {
    const engine = new WildlifeEngine(makeCalmPondWorld([]));
    engine.setSimQuality('high');
    engine.reset(42);

    for (let t = 0; t < 240; t++) {
      engine.tick(0, 0, 0, 1 / 30);
    }

    const activeBears = engine.bears.filter(b => b.active);
    const activeOrcas = engine.orcas.filter(o => o.active);

    expect(activeBears.length).toBe(getSpeciesCap('bear', 'high'));
    expect(activeOrcas.length).toBe(getSpeciesCap('orca', 'high'));

    for (const b of activeBears) {
      expect(b.z).toBeLessThanOrEqual(POND_HYDROLOGY.mountainMaxZ);
    }
    for (const o of activeOrcas) {
      expect(o.z).toBeGreaterThanOrEqual(POND_HYDROLOGY.estuaryMinZ);
    }

    assertAllFinite(engine.bears);
    assertAllFinite(engine.orcas);
  });

  it('spawns frogs and turtles in calm lilypad-covered dammed ponds and blocks spawning in fast water', () => {
    const lilies: FloraItem[] = Array.from({ length: 12 }, (_, i) => ({
      id: `lily_${i}`,
      type: 'lily',
      position: [(i % 4) * 3 - 4, 1.5, Math.floor(i / 4) * 3 - 4] as [number, number, number],
    }));

    // 1. Fast turbulent river (speed = 2.4 >= 1.5) -> no frogs/turtles spawn
    const fastEngine = new WildlifeEngine(makeCalmPondWorld(lilies, 2.4, 1.5));
    fastEngine.setSimQuality('high');
    fastEngine.reset(101);
    for (let t = 0; t < 100; t++) fastEngine.tick(0, 0, 0, 1 / 30);
    expect(fastEngine.frogs.filter(f => f.active).length).toBe(0);
    expect(fastEngine.turtles.filter(t => t.active).length).toBe(0);

    // 2. Calm dammed lilypad pond (speed = 0.2 < 1.5, depth = 1.8 >= 0.5) -> frogs & turtles thrive
    const calmEngine = new WildlifeEngine(makeCalmPondWorld(lilies, 0.2, 1.8));
    calmEngine.setSimQuality('high');
    calmEngine.reset(101);
    for (let t = 0; t < 180; t++) {
      // Move player near lilies to disturb frogs into arc-leaping
      calmEngine.tick(0, 1.5, 0, 1 / 30);
    }

    const activeFrogs = calmEngine.frogs.filter(f => f.active);
    const activeTurtles = calmEngine.turtles.filter(t => t.active);
    const activeFish = calmEngine.fish.filter(f => f.active);

    expect(activeFrogs.length).toBeGreaterThan(0);
    expect(activeFrogs.length).toBeLessThanOrEqual(getSpeciesCap('frog', 'high'));
    expect(activeTurtles.length).toBeGreaterThan(0);
    expect(activeTurtles.length).toBeLessThanOrEqual(getSpeciesCap('turtle', 'high'));
    expect(activeFish.length).toBeGreaterThan(0);
    expect(activeFish.length).toBeLessThanOrEqual(getSpeciesCap('fish', 'high'));
    expect(calmEngine.frogLeapCount).toBeGreaterThan(0);

    // 3. Quality tier downscale strictly enforces lower caps
    calmEngine.setSimQuality('low');
    calmEngine.tick(0, 1.5, 0, 1 / 30);
    expect(calmEngine.frogs.filter(f => f.active).length).toBeLessThanOrEqual(getSpeciesCap('frog', 'low'));
    expect(calmEngine.turtles.filter(t => t.active).length).toBeLessThanOrEqual(getSpeciesCap('turtle', 'low'));
    expect(calmEngine.fish.filter(f => f.active).length).toBeLessThanOrEqual(getSpeciesCap('fish', 'low'));
    expect(calmEngine.otters.filter(o => o.active).length).toBeLessThanOrEqual(getSpeciesCap('otter', 'low'));
  });

  it('simulates playful river otters hunting/eating fish and performing bounded river hops with zero NaNs', () => {
    const lilies: FloraItem[] = Array.from({ length: 8 }, (_, i) => ({
      id: `lily_o_${i}`,
      type: 'lily',
      position: [i * 2 - 6, 1.2, i * 2 - 6] as [number, number, number],
    }));

    const engine = new WildlifeEngine(makeCalmPondWorld(lilies, 0.5, 1.6));
    engine.setSimQuality('high');
    engine.reset(777);

    // Run 600 ticks (~20s virtual time at 30 TPS)
    for (let t = 0; t < 600; t++) {
      engine.tick(0, 1.2, 10, 1 / 30);
      engine.clearEvents();
    }

    expect(engine.otterHopCount).toBeGreaterThan(0);
    expect(engine.fishEatenCount).toBeGreaterThan(0);
    // Bounded respawning keeps fish alive and within cap
    const liveFish = engine.fish.filter(f => f.active).length;
    expect(liveFish).toBeGreaterThan(0);
    expect(liveFish).toBeLessThanOrEqual(getSpeciesCap('fish', 'high'));

    assertAllFinite(engine.bears);
    assertAllFinite(engine.orcas);
    assertAllFinite(engine.fish);
    assertAllFinite(engine.frogs);
    assertAllFinite(engine.turtles);
    assertAllFinite(engine.otters);
  });

  it('guards SoundEngine river-hop & otter-hop audio safely in non-browser environments', () => {
    expect(() => soundEngine.playRiverHop()).not.toThrow();
    expect(() => soundEngine.playOtterHop(12)).not.toThrow();
    expect(() => soundEngine.playWee()).not.toThrow();
  });

  it('V8 Benchmark: WildlifeEngine 300-tick high-tier sim stays well under 2ms/tick budget', () => {
    const lilies: FloraItem[] = Array.from({ length: 24 }, (_, i) => ({
      id: `bench_lily_${i}`,
      type: 'lily',
      position: [(i % 6) * 4 - 10, 1.5, Math.floor(i / 6) * 5 - 10] as [number, number, number],
    }));
    const engine = new WildlifeEngine(makeCalmPondWorld(lilies, 0.4, 1.8));
    engine.setSimQuality('high');
    engine.reset(999);
    // Warm up JIT & initial spawn
    for (let i = 0; i < 10; i++) {
      engine.tick(0, 1.5, 0, 1 / 30);
      engine.clearEvents();
    }

    const TICKS = 300;
    const start = performance.now();
    for (let i = 0; i < TICKS; i++) {
      engine.tick(0, 1.5, 0, 1 / 30);
      engine.clearEvents();
    }
    const totalMs = performance.now() - start;
    const perTickMs = totalMs / TICKS;

    const result = createBenchmarkResult('wildlife_sim_300ticks_high', TICKS, totalMs, TICKS * 2.0);
    console.log(`[BENCHMARK] ${JSON.stringify(result)}`);

    // Hard regression gate: wildlife sim tick must be strictly < 2.0ms/tick
    expect(perTickMs).toBeLessThan(2.0);
  });
});
