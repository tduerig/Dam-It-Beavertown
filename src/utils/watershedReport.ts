import type { WildlifeTelemetry } from './wildlifeEngine';
import { getRiverCenter, getTerrainHeight } from './terrain';

export type WatershedGrade = 'S+' | 'S' | 'A' | 'B' | 'C';

export interface WatershedReportInput {
  stats: {
    mudDug: number;
    mudPatted: number;
    treesDowned: number;
    sticksPlaced: number;
    massiveTreesFelled: number;
    maxWaterCoverage: number;
    snacksEaten: number;
  };
  waterCoverage: number;
  peakWaterCoverage: number;
  dayCount: number;
  flora: {
    lilies: number;
    cattails: number;
    trees: number;
  };
  wildlife: WildlifeTelemetry;
  damZ?: number;
  damX?: number;
  pondZ?: number;
}

export interface FlyoverSegment {
  id: 'alpine' | 'spillway' | 'nursery' | 'estuary';
  shortLabel: string;
  chopperTag: string;
  biomeBadge: string;
  startSec: number;
  endSec: number;
  focusPos: [number, number, number];
  cameraOffset: [number, number, number];
  orbitRadius: number;
  headline: string;
  correspondentLine: string;
  metricLabel: string;
  metricValue: string;
  accentColor: string;
}

export interface WatershedReport {
  grade: WatershedGrade;
  score: number;
  title: string;
  breakingHeadline: string;
  isOverDammed: boolean;
  totalDurationSec: number;
  segments: FlyoverSegment[];
  tickerItems: string[];
  summaryCards: Array<{
    label: string;
    value: string;
    subtext: string;
    accent: string;
  }>;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function plural(n: number, singular: string, pluralForm?: string): string {
  return `${n} ${n === 1 ? singular : (pluralForm ?? singular + 'S')}`;
}

function pluralLower(n: number, singular: string, pluralForm?: string): string {
  return `${n} ${n === 1 ? singular : (pluralForm ?? singular + 's')}`;
}

export function buildWatershedReport(input: WatershedReportInput): WatershedReport {
  const { stats, waterCoverage, peakWaterCoverage, dayCount, flora, wildlife } = input;
  const damZ = input.damZ ?? 5;
  const damX = input.damX ?? getRiverCenter(damZ);
  const pondZ = input.pondZ ?? 12;
  const pondX = getRiverCenter(pondZ);

  const alpineZ = -112;
  const alpineX = getRiverCenter(alpineZ);
  const alpineY = getTerrainHeight(alpineX, alpineZ);

  const damY = getTerrainHeight(damX, damZ);
  const pondY = getTerrainHeight(pondX, pondZ);

  const estuaryZ = 168;
  const estuaryX = getRiverCenter(estuaryZ);
  const estuaryY = Math.max(-15, getTerrainHeight(estuaryX, estuaryZ));

  // Detect over-damming collapse: heavy building choked downstream flow
  const heavyBuilding = stats.mudPatted >= 30 || stats.treesDowned >= 6;
  const isOverDammed =
    heavyBuilding &&
    waterCoverage < 12 &&
    peakWaterCoverage >= 20 &&
    wildlife.frog === 0 &&
    wildlife.turtle === 0;

  // Composite ecological score (0..100)
  const waterScore = clamp(waterCoverage * 0.45 + peakWaterCoverage * 0.25, 0, 25);
  const buildScore = clamp(stats.treesDowned * 1.4 + stats.mudPatted * 0.35 + stats.sticksPlaced * 0.8, 0, 20);
  const nurseryScore = clamp(
    wildlife.fish * 0.45 + wildlife.fishSpawned * 0.35 - wildlife.fishWashedOut * 0.25,
    0,
    20
  );
  const pondLifeScore = clamp(wildlife.frog * 0.65 + wildlife.turtle * 1.1 + flora.lilies * 0.25, 0, 20);
  const predatorScore = clamp(
    wildlife.otter * 1.2 + wildlife.avgOtterEnergy * 8 + wildlife.wetlandMaturity * 0.08,
    0,
    15
  );

  const rawScore = Math.round(clamp(waterScore + buildScore + nurseryScore + pondLifeScore + predatorScore, 0, 100));
  const score = isOverDammed ? Math.min(rawScore, 34) : rawScore;

  let grade: WatershedGrade;
  let title: string;
  if (isOverDammed) {
    grade = 'C';
    title = 'OVER-DAMMING ALERT';
  } else if (score >= 86) {
    grade = 'S+';
    title = 'KEYSTONE WATERSHED ARCHITECT';
  } else if (score >= 72) {
    grade = 'S';
    title = 'SPILLWAY MASTER';
  } else if (score >= 55) {
    grade = 'A';
    title = 'RIVER STEWARD';
  } else if (score >= 36) {
    grade = 'B';
    title = 'VALLEY ENGINEER';
  } else {
    grade = 'C';
    title = 'APPRENTICE BUILDER';
  }

  // Dynamic breaking headline reacting to live ecological outcomes
  let breakingHeadline: string;
  if (isOverDammed) {
    breakingHeadline = `DROUGHT WARNING: UPSTREAM DAM WALL CHOKED LOWER VALLEY TO ${waterCoverage}% WATER`;
  } else if (wildlife.fishWashedOut === 0 && wildlife.fish >= 20 && wildlife.turtle >= 4) {
    breakingHeadline = `ZERO FISH WASHOUT RECORDED AS ${plural(wildlife.turtle, 'TURTLE')} & ${plural(wildlife.otter, 'OTTER')} THRIVE IN BEAVER WETLANDS`;
  } else if (wildlife.otter >= 6 && wildlife.avgOtterEnergy >= 0.65) {
    breakingHeadline = `OTTER BOOM: ${plural(wildlife.otter, 'WELL-FED OTTER', 'WELL-FED OTTERS')} FROLIC ACROSS IMPOUNDED VALLEY PONDS`;
  } else if (stats.treesDowned >= 8 || stats.mudPatted >= 25) {
    breakingHeadline = `BEAVER ENGINEERING TRANSFORMS VALLEY WITH ${plural(stats.treesDowned, 'TREE')} FELLED & ${peakWaterCoverage}% PEAK WATER`;
  } else {
    breakingHeadline = `LIVE WATERSHED SURVEY: ${wildlife.fish} FISH, ${plural(wildlife.frog, 'FROG')} & ${plural(wildlife.bear, 'ALPINE BEAR')} TRACKED`;
  }

  const otterSatPct = Math.round(wildlife.avgOtterEnergy * 100);

  const segments: FlyoverSegment[] = [
    {
      id: 'alpine',
      shortLabel: '1. ALPINE',
      chopperTag: 'CHOPPER 1 • ALPINE HEADWATERS',
      biomeBadge: 'ALPINE HEADWATERS',
      startSec: 0,
      endSec: 5.5,
      focusPos: [alpineX, alpineY + 2.5, alpineZ],
      cameraOffset: [16, 15, 22],
      orbitRadius: 24,
      headline: `${plural(wildlife.bear, 'GRIZZLY BEAR')} PATROL SNOWMELT RIFFLES`,
      correspondentLine: `We're live above the upper headwaters on Day ${dayCount}: ${pluralLower(wildlife.bear, 'alpine bear')} patrolling the banks as cold snowmelt feeds the valley below.`,
      metricLabel: 'ALPINE BEARS',
      metricValue: `${wildlife.bear} ACTIVE`,
      accentColor: '#f59e0b',
    },
    {
      id: 'spillway',
      shortLabel: '2. SPILLWAY',
      chopperTag: 'CHOPPER 1 • BEAVER SPILLWAY',
      biomeBadge: 'BEAVER DAM & SPILLWAY',
      startSec: 5.5,
      endSec: 11.5,
      focusPos: [damX, damY + 1.5, damZ],
      cameraOffset: [15, 11, 18],
      orbitRadius: 20,
      headline: isOverDammed
        ? 'SPILLWAY BLOCKED — DOWNSTREAM FLOW CRITICALLY LOW'
        : wildlife.fishWashedOut === 0
          ? 'CALM IMPOUNDMENT SHIELDS SCHOOLING FISH FROM WASHOUT'
          : `SPILLWAY HOLDING ${waterCoverage}% VALLEY WATER COVERAGE`,
      correspondentLine: isOverDammed
        ? `Heavy fortification (${stats.mudPatted} mud, ${stats.treesDowned} trees) sealed the channel tight — leaving a spillway notch will restore downstream ponds.`
        : `${stats.treesDowned} trees felled and ${stats.mudPatted} mud tracks packed! ${wildlife.fish} fish are holding station against the current with ${wildlife.fishWashedOut} washed out.`,
      metricLabel: 'WASHOUT SHIELD',
      metricValue: wildlife.fishWashedOut === 0 ? '0 WASHED OUT' : `${wildlife.fishWashedOut} SWEPT`,
      accentColor: isOverDammed ? '#ef4444' : '#10b981',
    },
    {
      id: 'nursery',
      shortLabel: '3. NURSERY',
      chopperTag: 'CHOPPER 1 • LILYPAD NURSERY',
      biomeBadge: 'LILYPAD NURSERY & OTTER COVE',
      startSec: 11.5,
      endSec: 17.0,
      focusPos: [pondX, pondY + 1.2, pondZ],
      cameraOffset: [-14, 9, 16],
      orbitRadius: 18,
      headline: `${wildlife.fishFry} FRY, ${plural(wildlife.frog, 'FROG')} & ${plural(wildlife.turtle, 'TURTLE')} IN CALM WATERS`,
      correspondentLine: `Skimming over ${pluralLower(flora.lilies, 'lilypad')}: ${pluralLower(wildlife.fishAdult, 'adult fish', 'adult fish')} spawned ${wildlife.fishSpawned} fry, while ${pluralLower(wildlife.otter, 'river otter')} (${otterSatPct}% satiety) logged ${pluralLower(wildlife.otterHops, 'playful hop')}.`,
      metricLabel: 'WETLAND MATURITY',
      metricValue: `${wildlife.wetlandMaturity} / 100`,
      accentColor: '#38bdf8',
    },
    {
      id: 'estuary',
      shortLabel: '4. ESTUARY',
      chopperTag: 'CHOPPER 1 • DEEP ESTUARY',
      biomeBadge: 'OCEAN ESTUARY',
      startSec: 17.0,
      endSec: 22.0,
      focusPos: [estuaryX, estuaryY + 2.0, estuaryZ],
      cameraOffset: [22, 16, 26],
      orbitRadius: 30,
      headline: `${plural(wildlife.orca, 'ORCA')}, ${plural(wildlife.seal, 'SEAL')} & ${plural(wildlife.gull, 'GULL')} AT THE COAST`,
      correspondentLine: `From mountain snowmelt to the sea: ${pluralLower(wildlife.orca, 'orca')} cruise past the channel buoy while ${pluralLower(wildlife.seal, 'harbor seal')} bask on coastal spits and ${pluralLower(wildlife.gull, 'gull')} wheel overhead.`,
      metricLabel: 'COASTAL WILDLIFE',
      metricValue: `${wildlife.orca} 🐋  ${wildlife.seal} 🦭  ${wildlife.gull} 🕊️`,
      accentColor: '#a78bfa',
    },
  ];

  const tickerItems = [
    `BREAKING • ${breakingHeadline}`,
    `WATERSHED GRADE: ${grade} (${title}) • SCORE ${score}/100`,
    `HYDROLOGY • CURRENT WATER ${waterCoverage}% (PEAK ${peakWaterCoverage}%) • DAY ${dayCount}`,
    `BEAVER WORKS • ${stats.treesDowned} TREES FELLED • ${stats.mudPatted} MUD PACKED • ${stats.sticksPlaced} STICKS WOVEN`,
    `FISH NURSERY • ${wildlife.fish} LIVE (${wildlife.fishFry} FRY / ${wildlife.fishAdult} ADULTS) • ${wildlife.fishSpawned} SPAWNED • ${wildlife.fishWashedOut} WASHED OUT`,
    `POND LIFE • ${flora.lilies} LILYPADS • ${wildlife.frog} FROGS • ${wildlife.turtle} TURTLES • ${flora.cattails} CATTAILS`,
    `OTTER WATCH • ${wildlife.otter} OTTERS • ${otterSatPct}% SATIETY • ${wildlife.fishEaten} FISH EATEN • ${wildlife.otterHops} RIVER HOPS`,
    `ALPINE TO OCEAN • ${wildlife.bear} MOUNTAIN BEARS • ${wildlife.orca} ORCAS • ${wildlife.seal} HARBOR SEALS • ${wildlife.gull} COASTAL GULLS`,
  ];

  const summaryCards = [
    {
      label: 'Water Retention',
      value: `${waterCoverage}%`,
      subtext: `Peak ${peakWaterCoverage}% • ${stats.mudPatted} mud`,
      accent: '#38bdf8',
    },
    {
      label: 'Fish Nursery',
      value: `${wildlife.fish}`,
      subtext: `${wildlife.fishFry} fry • ${wildlife.fishAdult} adults • ${wildlife.fishSpawned} spawned`,
      accent: '#22d3ee',
    },
    {
      label: 'Washout Shield',
      value: `${wildlife.fishWashedOut}`,
      subtext: wildlife.fishWashedOut === 0 ? 'Perfect calm impoundment' : 'Fish swept downstream',
      accent: wildlife.fishWashedOut === 0 ? '#34d399' : '#f97316',
    },
    {
      label: 'Frogs & Turtles',
      value: `${wildlife.frog} / ${wildlife.turtle}`,
      subtext: `${flora.lilies} lilypads • ${flora.cattails} cattails`,
      accent: '#4ade80',
    },
    {
      label: 'Otter Pack',
      value: `${wildlife.otter} (${otterSatPct}%)`,
      subtext: `${wildlife.fishEaten} fish eaten • ${wildlife.otterHops} hops`,
      accent: '#fbbf24',
    },
    {
      label: 'Alpine–Ocean',
      value: `${wildlife.bear} 🐻  ${wildlife.orca} 🐋  ${wildlife.seal} 🦭  ${wildlife.gull} 🕊️`,
      subtext: `Maturity ${wildlife.wetlandMaturity}/100 • Day ${dayCount}`,
      accent: '#a78bfa',
    },
  ];

  return {
    grade,
    score,
    title,
    breakingHeadline,
    isOverDammed,
    totalDurationSec: 22.0,
    segments,
    tickerItems,
    summaryCards,
  };
}
