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

  it('keeps fish strictly in water and blocks them from swimming onto dry banks or dams', () => {
    // Narrow 6m-wide wet channel (|x| <= 3) bounded by dry banks/dams (depth = 0)
    const channelWorld: WildlifeWorldQuery = {
      getTerrainHeight: (x: number, _z: number) => (Math.abs(x) <= 3 ? 0 : 2.0),
      getRiverCenter: () => 0,
      getRiverWidth: () => 3,
      getWaterDepth: (x: number, _z: number) => (Math.abs(x) <= 3 ? 1.5 : 0),
      getSurfaceHeight: (x: number, _z: number) => (Math.abs(x) <= 3 ? 1.5 : -100),
      getWaterSpeedSq: () => 0.05, // calm water -> blocked, no spillover jump
      getAllFloraChunks: () => [],
    };
    const engine = new WildlifeEngine(channelWorld);
    engine.setSimQuality('medium');
    engine.reset(2025);

    // Force all active fish inside the channel and run 240 ticks
    engine.tick(0, 0, 50, 1 / 30);
    for (const f of engine.fish) {
      if (!f.active) continue;
      f.x = 0;
      f.z = 0;
      f.vx = 4.0; // drive straight into the right dry bank/dam
      f.vz = 0;
      f.state = 'school';
    }

    for (let t = 0; t < 240; t++) {
      engine.tick(0, 0, 80, 1 / 30);
      engine.clearEvents();
      for (const f of engine.fish) {
        if (!f.active) continue;
        // Must never swim onto dry bank (|x| <= 3.05 tolerance)
        expect(Math.abs(f.x)).toBeLessThanOrEqual(3.05);
      }
    }
    assertAllFinite(engine.fish);
  });

  it('launches fish into a parabolic jump arc at a spillover / dam-lip crest with flow', () => {
    // Wet pond for z <= 5, dam lip at 5 < z < 7 (dry), deep tailwater for z >= 7
    const damSpillWorld: WildlifeWorldQuery = {
      getTerrainHeight: (_x: number, z: number) => (z < 5 ? 2.0 : z < 7 ? 2.6 : 0.0),
      getRiverCenter: () => 0,
      getRiverWidth: () => 8,
      getWaterDepth: (_x: number, z: number) => (z <= 5 ? 1.2 : z >= 7 ? 1.8 : 0),
      getSurfaceHeight: (_x: number, z: number) => (z <= 5 ? 3.2 : z >= 7 ? 1.8 : -100),
      getWaterSpeedSq: () => 1.5, // brisk spillover flow behind the crest
      getAllFloraChunks: () => [],
    };
    const engine = new WildlifeEngine(damSpillWorld);
    engine.setSimQuality('low');
    engine.reset(303);
    engine.tick(0, 0, -50, 1 / 30);

    // Aim active fish directly at the spillover crest
    for (const f of engine.fish) {
      if (!f.active) continue;
      f.x = 0;
      f.z = 4.4;
      f.vx = 0;
      f.vz = 3.5;
      f.cooldown = 0;
      f.state = 'flee';
    }

    let sawJumpState = false;
    for (let t = 0; t < 60; t++) {
      engine.tick(0, 0, -50, 1 / 30);
      if (engine.fish.some(f => f.active && f.state === 'jump')) {
        sawJumpState = true;
      }
      engine.clearEvents();
    }

    expect(sawJumpState).toBe(true);
    expect(engine.fishJumpCount).toBeGreaterThan(0);
    assertAllFinite(engine.fish);
  });

  it('rolls stranded fish downhill like logs with changing roll angle into water', () => {
    // Dry hill sloping downward toward x = 0 (terrainY = |x| * 0.6), wet river at |x| <= 2
    const hillWorld: WildlifeWorldQuery = {
      getTerrainHeight: (x: number, _z: number) => Math.abs(x) * 0.6,
      getRiverCenter: () => 0,
      getRiverWidth: () => 2,
      getWaterDepth: (x: number, _z: number) => (Math.abs(x) <= 2 ? 1.5 : 0),
      getSurfaceHeight: (x: number, _z: number) => (Math.abs(x) <= 2 ? 2.0 : -100),
      getWaterSpeedSq: () => 0.1,
      getAllFloraChunks: () => [],
    };
    const engine = new WildlifeEngine(hillWorld);
    engine.setSimQuality('low');
    engine.reset(404);
    engine.tick(0, 0, 80, 1 / 30);

    // Place fish #0 stranded high on the dry right hill slope (x = 8)
    const fish = engine.fish[0];
    fish.active = true;
    fish.x = 8.0;
    fish.z = 0.0;
    fish.y = hillWorld.getTerrainHeight(8.0, 0.0) + 0.14;
    fish.vx = 0;
    fish.vz = 0;
    fish.roll = 0;
    fish.state = 'school';

    const initialX = fish.x;
    let sawStranded = false;
    let maxRollDelta = 0;
    let reachedWater = false;

    for (let t = 0; t < 180; t++) {
      engine.tick(0, 0, 80, 1 / 30);
      engine.clearEvents();
      if (fish.state === 'stranded') {
        sawStranded = true;
        maxRollDelta = Math.max(maxRollDelta, Math.abs(fish.roll));
        // Must roll downhill (decreasing x), never swim uphill
        expect(fish.x).toBeLessThanOrEqual(initialX + 0.01);
      }
      if (Math.abs(fish.x) <= 2.0 && fish.state === 'school') {
        reachedWater = true;
        break;
      }
    }

    expect(sawStranded).toBe(true);
    expect(maxRollDelta).toBeGreaterThan(2.0); // visibly spun like a rolling log
    expect(reachedWater).toBe(true);
    assertAllFinite(engine.fish);
  });

  it('emits splash events strictly at live waterY and never on dry land', () => {
    // Wet river at |x| <= 4 (waterY = 1.5), dry banks for |x| > 4 (depth = 0)
    const mixedWorld: WildlifeWorldQuery = {
      getTerrainHeight: (x: number, _z: number) => (Math.abs(x) <= 4 ? 0.0 : 3.0),
      getRiverCenter: () => 0,
      getRiverWidth: () => 4,
      getWaterDepth: (x: number, _z: number) => (Math.abs(x) <= 4 ? 1.5 : 0.0),
      getSurfaceHeight: (x: number, _z: number) => (Math.abs(x) <= 4 ? 1.5 : -100),
      getWaterSpeedSq: () => 0.2,
      getAllFloraChunks: () => [[
        { id: 'l1', type: 'lily', position: [0, 1.5, 0] as [number, number, number] },
        { id: 'l2', type: 'lily', position: [2, 1.5, 3] as [number, number, number] },
      ]],
    };
    const engine = new WildlifeEngine(mixedWorld);
    engine.setSimQuality('high');
    engine.reset(505);

    // 1. Verify active river/pond splashes never exceed waterY + 0.05 and always occur in water
    let splashChecked = 0;
    for (let t = 0; t < 300; t++) {
      engine.tick(0, 1.5, 0, 1 / 30);
      const { items, count } = engine.getEvents();
      for (let i = 0; i < count; i++) {
        const ev = items[i];
        if (ev.type === 'orca_breach') continue;
        const depth = mixedWorld.getWaterDepth(ev.x, ev.z);
        const waterY = engine.getLiveWaterHeight(ev.x, ev.z);
        expect(depth).toBeGreaterThanOrEqual(0.05);
        expect(ev.y).toBeLessThanOrEqual(waterY + 0.05);
        splashChecked++;
      }
      engine.clearEvents();
    }
    expect(splashChecked).toBeGreaterThan(0);

    // 2. Verify completely dry world (above sea level) emits ZERO splashes of any kind
    const dryWorld: WildlifeWorldQuery = {
      getTerrainHeight: () => 2.0,
      getRiverCenter: () => 0,
      getRiverWidth: () => 4,
      getWaterDepth: () => 0,
      getSurfaceHeight: () => -100,
      getWaterSpeedSq: () => 0,
      getAllFloraChunks: () => [],
    };
    const dryEngine = new WildlifeEngine(dryWorld);
    dryEngine.setSimQuality('low');
    dryEngine.reset(606);
    for (let t = 0; t < 120; t++) {
      dryEngine.tick(0, 2.0, 0, 1 / 30);
      const { count } = dryEngine.getEvents();
      expect(count).toBe(0);
      dryEngine.clearEvents();
    }
  });

  it('exhibits positive rheotaxis (facing upstream) and downstream washout when flow exceeds maxSwimSpeed', () => {
    // Fast downstream rapid (+Z flow = 4.2 m/s, exceeding adult maxSwimSpeed 2.35 m/s)
    const rapidWorld: WildlifeWorldQuery = {
      getTerrainHeight: (_x, z) => -z * 0.1,
      getRiverCenter: () => 0,
      getRiverWidth: () => 10,
      getWaterDepth: () => 1.8,
      getSurfaceHeight: (_x, z) => -z * 0.1 + 1.8,
      getWaterSpeedSq: () => 4.2 * 4.2,
      getFlowVelocity: () => ({ x: 0, z: 4.2 }),
      getAllFloraChunks: () => [],
    };
    const engine = new WildlifeEngine(rapidWorld);
    engine.setSimQuality('low');
    engine.reset(707);
    engine.tick(0, 0, 0, 1 / 30);

    // Place fish #0 (fry, maxSwim 1.05) at z = 40; it must orient upstream (vz < 0, cos(yaw) < 0)
    // while being swept downstream (+Z) and eventually washed out past z > 58
    const f = engine.fish[0];
    f.active = true;
    f.x = 0;
    f.z = 40;
    f.stage = 0;
    f.vx = 0;
    f.vz = 0;
    f.state = 'school';

    let sawUpstreamOrientation = false;
    for (let t = 0; t < 360; t++) {
      engine.tick(0, 0, 0, 1 / 30);
      engine.clearEvents();
      if (f.active && f.vz < -0.2 && Math.cos(f.yaw) < -0.3) {
        sawUpstreamOrientation = true;
      }
      if (!f.active) break;
    }

    expect(sawUpstreamOrientation).toBe(true);
    expect(engine.fishWashedOutCount).toBeGreaterThan(0);
    assertAllFinite(engine.fish);
  });

  it('matures fry to adults in calm ponds and spawns new fry from calm-water adults', () => {
    const lilies: FloraItem[] = Array.from({ length: 8 }, (_, i) => ({
      id: `nursery_lily_${i}`,
      type: 'lily',
      position: [(i % 4) * 3 - 4, 1.5, Math.floor(i / 4) * 3 - 4] as [number, number, number],
    }));
    const calmWorld = makeCalmPondWorld(lilies, 0.15, 1.8);
    const engine = new WildlifeEngine(calmWorld);
    engine.setSimQuality('high');
    engine.reset(808);
    engine.tick(0, 1.5, 0, 1 / 30);

    // Track fry #2 (stage = 0) maturing to juvenile/adult while adults spawn new fry
    const fry = engine.fish.find(fi => fi.active && fi.stage === 0)!;
    expect(fry).toBeDefined();
    const initialScale = fry.scale;

    // 750 ticks @ 1/30s = 25s virtual time (* 1.5 calm rate = 37.5s maturation -> reaches stage 2 adult!)
    for (let t = 0; t < 750; t++) {
      engine.tick(0, 1.5, -60, 1 / 30);
      engine.clearEvents();
    }

    expect(fry.stage).toBeGreaterThanOrEqual(1);
    expect(fry.scale).toBeGreaterThan(initialScale);
    expect(engine.fishSpawnedCount).toBeGreaterThan(0);

    const tel = engine.getTelemetry();
    expect(tel.fish).toBeGreaterThan(0);
    expect(tel.wetlandMaturity).toBeGreaterThan(0);
  });

  it('couples otter energy to fish/frog feeding, pup recruitment when well-fed, and starvation emigration', () => {
    const lilies: FloraItem[] = Array.from({ length: 6 }, (_, i) => ({
      id: `otter_lily_${i}`,
      type: 'lily',
      position: [i * 2 - 4, 1.5, 0] as [number, number, number],
    }));
    const world = makeCalmPondWorld(lilies, 0.2, 1.8);
    const engine = new WildlifeEngine(world);
    engine.setSimQuality('high');
    engine.reset(909);
    engine.tick(0, 1.5, 0, 1 / 30);

    // 1. Well-fed otter (energy > 0.78, cooldown <= 0) recruits a pup into an inactive slot
    const initialOtters = engine.otters.filter(o => o.active).length;
    const parent = engine.otters[0];
    parent.energy = 0.92;
    parent.cooldown = 0;
    parent.state = 'frolic';
    engine.tick(0, 1.5, 0, 1 / 30);
    engine.clearEvents();
    expect(engine.otters.filter(o => o.active).length).toBeGreaterThan(initialOtters);

    // 2. Hungry otter with no fish prey-switches to a nearby frog and gains energy
    for (const f of engine.fish) f.active = false;
    const frog = engine.frogs.find(fg => fg.active)!;
    expect(frog).toBeDefined();
    parent.x = frog.x + 0.5;
    parent.z = frog.z;
    parent.energy = 0.25;
    parent.state = 'frolic';
    parent.stateTimer = 0;
    for (let t = 0; t < 40; t++) {
      engine.tick(0, 1.5, -60, 1 / 30);
      engine.clearEvents();
      if (engine.frogsEatenCount > 0) break;
    }
    expect(engine.frogsEatenCount).toBeGreaterThan(0);

    // 3. Starving otter (energy <= 0.02) emigrates (deactivates)
    const starving = engine.otters[1];
    starving.active = true;
    starving.energy = 0.015;
    engine.tick(0, 1.5, -60, 1 / 30);
    expect(starving.active).toBe(false);
  });

  it('launches stranded fish out of a closed terrain divot toward closest water via U-curl arc', () => {
    // Realistic closed terrain divot (~0.55m rim) centered at (8, 0) with deep river water at x <= 4
    const divotWorld: WildlifeWorldQuery = {
      getTerrainHeight: (x: number, z: number) => {
        if (x <= 4) return 0;
        const dx = x - 8;
        const dz = z;
        return 1.5 + Math.min(0.55, (dx * dx + dz * dz) * 0.08);
      },
      getRiverCenter: () => 0,
      getRiverWidth: () => 4,
      getWaterDepth: (x: number) => (x <= 4 ? 1.8 : 0),
      getSurfaceHeight: (x: number) => (x <= 4 ? 1.8 : -100),
      getWaterSpeedSq: () => 0.1,
      getAllFloraChunks: () => [],
    };
    const engine = new WildlifeEngine(divotWorld);
    engine.setSimQuality('low');
    engine.reset(707);
    engine.tick(0, 0, 0, 1 / 30);

    const fish = engine.fish[0];
    fish.active = true;
    fish.x = 8.0;
    fish.z = 0.0;
    fish.y = divotWorld.getTerrainHeight(8.0, 0.0) + 0.14;
    fish.vx = 0;
    fish.vz = 0;
    fish.cooldown = 0;
    fish.state = 'school';

    let launched = false;
    let escapedToWater = false;
    for (let t = 0; t < 240; t++) {
      engine.tick(0, 0, 80, 1 / 30);
      engine.clearEvents();
      if (fish.state === 'jump' && fish.vy > 3.5 && fish.vx < -2.0) {
        launched = true;
      }
      if (fish.x <= 4.0 && fish.state === 'school') {
        escapedToWater = true;
        break;
      }
    }

    expect(launched).toBe(true);
    expect(escapedToWater).toBe(true);
    assertAllFinite(engine.fish);
  });

  it('prevents otter high-frequency yaw oscillation near a curved bank/dam via steering commitment', () => {
    // Narrow curved channel with a dry dam wall at z >= 12
    const curvedDamWorld: WildlifeWorldQuery = {
      getTerrainHeight: (x: number, z: number) => (z >= 12 || Math.abs(x - Math.sin(z * 0.15) * 3) > 4.5 ? 2.5 : 0),
      getRiverCenter: (z: number) => Math.sin(z * 0.15) * 3,
      getRiverWidth: () => 4.5,
      getWaterDepth: (x: number, z: number) => (z >= 12 || Math.abs(x - Math.sin(z * 0.15) * 3) > 4.5 ? 0 : 1.4),
      getSurfaceHeight: (x: number, z: number) => (z >= 12 || Math.abs(x - Math.sin(z * 0.15) * 3) > 4.5 ? -100 : 1.4),
      getWaterSpeedSq: () => 0.15,
      getAllFloraChunks: () => [],
    };
    const engine = new WildlifeEngine(curvedDamWorld);
    engine.setSimQuality('low');
    engine.reset(808);
    engine.tick(0, 0, 0, 1 / 30);

    const otter = engine.otters[0];
    otter.active = true;
    otter.x = curvedDamWorld.getRiverCenter(10.5);
    otter.z = 10.5;
    otter.y = 1.4;
    otter.yaw = 0; // heading straight into dam at z = 12
    otter.state = 'frolic';
    otter.energy = 0.8;
    otter.cooldown = 10; // no hop during test

    let prevYaw = otter.yaw;
    let prevSign = 0;
    let signFlips = 0;
    for (let t = 0; t < 120; t++) {
      engine.tick(0, 0, -40, 1 / 30);
      engine.clearEvents();
      let dYaw = otter.yaw - prevYaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      if (Math.abs(dYaw) > 0.005) {
        const sign = Math.sign(dYaw);
        if (prevSign !== 0 && sign !== prevSign) {
          signFlips++;
        }
        prevSign = sign;
      }
      prevYaw = otter.yaw;
    }

    // Over 4 seconds (120 ticks) near a curved bank + dam, committed steering should flip direction <= 6 times
    expect(signFlips).toBeLessThanOrEqual(6);
    assertAllFinite(engine.otters);
  });
});
