jest.mock('@react-native-async-storage/async-storage', () => ({
  setItem: jest.fn(),
  getItem: jest.fn(),
  removeItem: jest.fn(),
}));

import { WaterEngine, SEA_LEVEL } from './WaterEngine';
import { getRiverCenter } from './terrain';

describe('WaterEngine — Continuous Downstream Swim to Ocean', () => {
  it('maintains continuous swimmable water depth along the river centerline from z=0 to z=160 (ocean)', () => {
    const engine = new WaterEngine();

    // Simulate a beaver swimming downstream (+Z) at 1m per step from z=0 to z=165
    let minCenterDepth = Infinity;
    for (let z = 0; z <= 165; z += 1) {
      const rx = getRiverCenter(z);
      engine.update(rx, z, [], [], 1 / 30, 0);

      const depthAtPlayer = engine.getWaterDepth(rx, z);
      minCenterDepth = Math.min(minCenterDepth, depthAtPlayer);
      expect(depthAtPlayer).toBeGreaterThanOrEqual(0.4);
    }

    // Verify estuary/ocean transition (z >= 150) is deep and at SEA_LEVEL
    const oceanZ = 165;
    const oceanX = getRiverCenter(oceanZ);
    const oceanDepth = engine.getWaterDepth(oceanX, oceanZ);
    const oceanSurf = engine.getSurfaceHeight(oceanX, oceanZ);
    expect(oceanDepth).toBeGreaterThan(2.0);
    expect(oceanSurf).toBeGreaterThanOrEqual(SEA_LEVEL - 0.5);
  });

  it('preserves interior impounded water untouched during sliding-grid shift', () => {
    const engine = new WaterEngine();
    const rx = getRiverCenter(0);
    engine.update(rx, 0, [], [], 1 / 30, 0);

    // Artificially impound extra water at the center cell (interior of grid)
    const centerIdx = Math.floor(engine.size / 2) + Math.floor(engine.size / 2) * engine.size;
    engine.W[centerIdx] = 5.5;

    // Shift downstream by 2m
    engine.shift(engine.originX, engine.originZ + 2);

    // The old center cell is now at z = size/2 - 2 (still interior, must be preserved!)
    const shiftedIdx = Math.floor(engine.size / 2) + (Math.floor(engine.size / 2) - 2) * engine.size;
    expect(engine.W[shiftedIdx]).toBeCloseTo(5.5, 4);
  });
});
