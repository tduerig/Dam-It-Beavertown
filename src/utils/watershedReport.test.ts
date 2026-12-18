jest.mock('@react-native-async-storage/async-storage', () => ({
  setItem: jest.fn(),
  getItem: jest.fn(),
  removeItem: jest.fn(),
}));

import { buildWatershedReport, WatershedReportInput } from './watershedReport';

function makeBaseInput(): WatershedReportInput {
  return {
    stats: {
      mudDug: 40,
      mudPatted: 35,
      treesDowned: 12,
      sticksPlaced: 14,
      massiveTreesFelled: 3,
      maxWaterCoverage: 45,
      snacksEaten: 6,
    },
    waterCoverage: 42,
    peakWaterCoverage: 48,
    dayCount: 4,
    flora: { lilies: 22, cattails: 16, trees: 140 },
    wildlife: {
      fish: 44,
      fishFry: 16,
      fishAdult: 20,
      frog: 18,
      turtle: 9,
      otter: 7,
      bear: 5,
      orca: 4,
      gull: 10,
      seal: 7,
      goat: 4,
      dipper: 3,
      salmon: 12,
      heron: 3,
      duck: 6,
      eagle: 2,
      woodpecker: 3,
      insect: 18,
      fishEaten: 28,
      frogsEaten: 1,
      otterHops: 42,
      otterSlides: 5,
      fishSpawned: 36,
      fishWashedOut: 0,
      salmonDamLeaps: 6,
      salmonBlocked: 0,
      bearSalmonCaught: 2,
      heronStrikes: 4,
      eagleStoops: 2,
      frogInsectSnaps: 9,
      avgOtterEnergy: 0.82,
      wetlandMaturity: 92,
      waterClarity: 88,
    },
  };
}

describe('buildWatershedReport — BNN Procedural Broadcast Engine', () => {
  it('awards S+ Keystone Watershed Architect for a thriving, zero-washout beaver wetland', () => {
    const report = buildWatershedReport(makeBaseInput());

    expect(report.grade).toBe('S+');
    expect(report.title).toBe('KEYSTONE WATERSHED ARCHITECT');
    expect(report.isOverDammed).toBe(false);
    expect(report.totalDurationSec).toBe(22);
    expect(report.segments).toHaveLength(4);
    expect(report.segments.map(s => s.id)).toEqual(['alpine', 'spillway', 'nursery', 'estuary']);
    expect(report.tickerItems.length).toBeGreaterThanOrEqual(6);
    expect(report.summaryCards).toHaveLength(6);
    expect(report.breakingHeadline).toContain('SALMON HIGHWAY OPEN');
    expect(report.behaviorFindings.length).toBeGreaterThanOrEqual(4);
  });

  it('triggers OVER-DAMMING ALERT (grade C) when heavy building chokes downstream water & ponds', () => {
    const input = makeBaseInput();
    input.stats.mudPatted = 80;
    input.stats.treesDowned = 15;
    input.waterCoverage = 6;
    input.peakWaterCoverage = 42;
    input.wildlife.frog = 0;
    input.wildlife.turtle = 0;
    input.wildlife.fish = 5;
    input.wildlife.wetlandMaturity = 14;

    const report = buildWatershedReport(input);

    expect(report.isOverDammed).toBe(true);
    expect(report.grade).toBe('C');
    expect(report.title).toBe('OVER-DAMMING ALERT');
    expect(report.breakingHeadline).toContain('DROUGHT WARNING');
    expect(report.segments[1].headline).toContain('SPILLWAY BLOCKED');
  });

  it('produces Apprentice Builder (grade C) with valid flyover geometry on a fresh start', () => {
    const fresh: WatershedReportInput = {
      stats: {
        mudDug: 0,
        mudPatted: 0,
        treesDowned: 0,
        sticksPlaced: 0,
        massiveTreesFelled: 0,
        maxWaterCoverage: 10,
        snacksEaten: 0,
      },
      waterCoverage: 10,
      peakWaterCoverage: 10,
      dayCount: 1,
      flora: { lilies: 2, cattails: 3, trees: 80 },
      wildlife: {
        fish: 8,
        fishFry: 2,
        fishAdult: 4,
        frog: 1,
        turtle: 0,
        otter: 2,
        bear: 5,
        orca: 4,
        gull: 10,
        seal: 7,
        goat: 2,
        dipper: 1,
        salmon: 4,
        heron: 0,
        duck: 2,
        eagle: 1,
        woodpecker: 1,
        insect: 6,
        fishEaten: 0,
        frogsEaten: 0,
        otterHops: 1,
        otterSlides: 0,
        fishSpawned: 0,
        fishWashedOut: 3,
        salmonDamLeaps: 0,
        salmonBlocked: 0,
        bearSalmonCaught: 0,
        heronStrikes: 0,
        eagleStoops: 0,
        frogInsectSnaps: 0,
        avgOtterEnergy: 0.65,
        wetlandMaturity: 18,
        waterClarity: 55,
      },
    };

    const report = buildWatershedReport(fresh);

    expect(report.isOverDammed).toBe(false);
    expect(report.grade).toBe('C');
    expect(report.title).toBe('APPRENTICE BUILDER');
    for (const seg of report.segments) {
      expect(Number.isFinite(seg.focusPos[0])).toBe(true);
      expect(Number.isFinite(seg.focusPos[1])).toBe(true);
      expect(Number.isFinite(seg.focusPos[2])).toBe(true);
      expect(seg.endSec).toBeGreaterThan(seg.startSec);
    }
  });
});
