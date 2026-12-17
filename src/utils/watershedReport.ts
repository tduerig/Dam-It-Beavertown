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

export interface BehaviorFinding {
  zone: string;
  species: string;
  behavior: string;
  beaverImpact: string;
  accent: string;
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
  behaviorFindings: BehaviorFinding[];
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

  // Safe defaults for new telemetry fields so legacy test fixtures remain compatible
  const goat = wildlife.goat ?? 0;
  const dipper = wildlife.dipper ?? 0;
  const salmon = wildlife.salmon ?? 0;
  const heron = wildlife.heron ?? 0;
  const duck = wildlife.duck ?? 0;
  const eagle = wildlife.eagle ?? 0;
  const woodpecker = wildlife.woodpecker ?? 0;
  const insect = wildlife.insect ?? 0;
  const salmonDamLeaps = wildlife.salmonDamLeaps ?? 0;
  const salmonBlocked = wildlife.salmonBlocked ?? 0;
  const bearSalmonCaught = wildlife.bearSalmonCaught ?? 0;
  const heronStrikes = wildlife.heronStrikes ?? 0;
  const eagleStoops = wildlife.eagleStoops ?? 0;
  const frogInsectSnaps = wildlife.frogInsectSnaps ?? 0;
  const otterSlides = wildlife.otterSlides ?? 0;
  const waterClarity = wildlife.waterClarity ?? Math.round(clamp(40 + wildlife.wetlandMaturity * 0.5, 0, 100));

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
    wildlife.fish * 0.4 + wildlife.fishSpawned * 0.3 + salmonDamLeaps * 0.8 - wildlife.fishWashedOut * 0.25 - salmonBlocked * 0.4,
    0,
    20
  );
  const pondLifeScore = clamp(
    wildlife.frog * 0.55 + wildlife.turtle * 1.0 + duck * 0.55 + heron * 1.1 + flora.lilies * 0.22 + flora.cattails * 0.15,
    0,
    20
  );
  const predatorScore = clamp(
    wildlife.otter * 1.1 + wildlife.avgOtterEnergy * 7 + wildlife.wetlandMaturity * 0.08 + eagle * 0.8,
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

  // Dynamic breaking headline reacting to live ecological & behavioral outcomes
  let breakingHeadline: string;
  if (isOverDammed) {
    breakingHeadline = `DROUGHT WARNING: UPSTREAM DAM WALL CHOKED LOWER VALLEY TO ${waterCoverage}% WATER`;
  } else if (salmonBlocked >= 4 && salmonDamLeaps === 0) {
    breakingHeadline = `SALMON TRAFFIC JAM: ${salmonBlocked} MIGRANTS POOLING BELOW SOLID DAM — ADD A SPILLWAY NOTCH!`;
  } else if (salmonDamLeaps >= 3) {
    breakingHeadline = `SALMON HIGHWAY OPEN: ${salmonDamLeaps} DAM LEAPS RECORDED AS ${plural(wildlife.bear, 'ALPINE BEAR')} FEAST UPSTREAM`;
  } else if (wildlife.fishWashedOut === 0 && wildlife.fish >= 20 && wildlife.turtle >= 4) {
    breakingHeadline = `ZERO FISH WASHOUT RECORDED AS ${plural(wildlife.turtle, 'TURTLE')}, ${plural(duck, 'DUCK')} & ${plural(wildlife.otter, 'OTTER')} THRIVE`;
  } else if (wildlife.otter >= 5 && wildlife.avgOtterEnergy >= 0.65) {
    breakingHeadline = `OTTER BOOM: ${plural(wildlife.otter, 'WELL-FED OTTER', 'WELL-FED OTTERS')} LOG ${wildlife.otterHops} HOPS & ${otterSlides} MUD SLIDES`;
  } else if (stats.treesDowned >= 8 || stats.mudPatted >= 25) {
    breakingHeadline = `BEAVER ENGINEERING TRANSFORMS VALLEY WITH ${plural(stats.treesDowned, 'TREE')} FELLED & ${peakWaterCoverage}% PEAK WATER`;
  } else {
    breakingHeadline = `LIVE WATERSHED SURVEY: ${wildlife.fish + salmon} FISH/SALMON, ${plural(wildlife.frog, 'FROG')} & ${plural(wildlife.bear, 'ALPINE BEAR')} TRACKED`;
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
      headline: bearSalmonCaught > 0
        ? `GRIZZLY FEAST: ${bearSalmonCaught} MIGRATING SALMON CAUGHT AT HEADWATER RIFFLES`
        : `${plural(wildlife.bear, 'BEAR')}, ${plural(goat, 'MOUNTAIN GOAT')} & ${plural(dipper, 'DIPPER')} ON THE PEAKS`,
      correspondentLine: `Live above the alpine headwaters on Day ${dayCount}: ${pluralLower(wildlife.bear, 'grizzly bear')} work the riffles (${bearSalmonCaught} salmon caught) while ${pluralLower(goat, 'mountain goat')} traverse the ridges and ${pluralLower(dipper, 'dipper')} dive into whitewater.`,
      metricLabel: 'ALPINE WILDLIFE',
      metricValue: `${wildlife.bear} 🐻  ${goat} 🐐  ${dipper} 🐦`,
      accentColor: '#f59e0b',
    },
    {
      id: 'spillway',
      shortLabel: '2. SPILLWAY',
      chopperTag: 'CHOPPER 1 • BEAVER SPILLWAY',
      biomeBadge: 'BEAVER DAM & SALMON HIGHWAY',
      startSec: 5.5,
      endSec: 11.5,
      focusPos: [damX, damY + 1.5, damZ],
      cameraOffset: [15, 11, 18],
      orbitRadius: 20,
      headline: isOverDammed
        ? 'SPILLWAY BLOCKED — DOWNSTREAM FLOW CRITICALLY LOW'
        : salmonDamLeaps > 0
          ? `${salmonDamLeaps} SALMON LEAP OVER BEAVER SPILLWAY TOWARD HEADWATERS`
          : wildlife.fishWashedOut === 0
            ? 'CALM IMPOUNDMENT SHIELDS SCHOOLING FISH FROM WASHOUT'
            : `SPILLWAY HOLDING ${waterCoverage}% VALLEY WATER COVERAGE`,
      correspondentLine: isOverDammed
        ? `Heavy fortification (${stats.mudPatted} mud, ${stats.treesDowned} trees) sealed the channel tight — leaving a spillway notch will restore downstream ponds and salmon passage.`
        : `${stats.treesDowned} trees felled & ${stats.mudPatted} mud packed! ${salmon} migrating salmon logged ${salmonDamLeaps} dam leaps (${salmonBlocked} waiting in holding pools), while ${wildlife.fishWashedOut} minnows washed out.`,
      metricLabel: 'SALMON PASSAGE',
      metricValue: salmonDamLeaps > 0 ? `${salmonDamLeaps} LEAPS` : (salmonBlocked > 0 ? `${salmonBlocked} POOLED` : '0 WASHED OUT'),
      accentColor: isOverDammed ? '#ef4444' : '#10b981',
    },
    {
      id: 'nursery',
      shortLabel: '3. NURSERY',
      chopperTag: 'CHOPPER 1 • LILYPAD & CATTAIL WETLAND',
      biomeBadge: 'WETLAND NURSERY & OTTER COVE',
      startSec: 11.5,
      endSec: 17.0,
      focusPos: [pondX, pondY + 1.2, pondZ],
      cameraOffset: [-14, 9, 16],
      orbitRadius: 18,
      headline: `${plural(heron, 'HERON')}, ${plural(duck, 'DUCK')}, ${plural(wildlife.frog, 'FROG')} & ${plural(wildlife.otter, 'OTTER')} THRIVE`,
      correspondentLine: `Over ${pluralLower(flora.lilies, 'lilypad')} & ${pluralLower(flora.cattails, 'cattail')}: ${pluralLower(heron, 'blue heron')} logged ${heronStrikes} marsh strikes, ${pluralLower(duck, 'mallard')} dabble beside ${wildlife.turtle} turtles, ${eagle} bald eagles circle above (${eagleStoops} stoops), and ${insect} dragonflies/fireflies dance over ${waterClarity}%-clear water.`,
      metricLabel: 'CLARITY / MATURITY',
      metricValue: `${waterClarity}% / ${wildlife.wetlandMaturity}`,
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
      correspondentLine: `From mountain snowmelt to the sea: ${pluralLower(wildlife.orca, 'orca')} cruise past the channel buoy while ${pluralLower(wildlife.seal, 'harbor seal')} haul out on coastal spits and ${pluralLower(wildlife.gull, 'coastal gull')} wheel overhead.`,
      metricLabel: 'COASTAL WILDLIFE',
      metricValue: `${wildlife.orca} 🐋  ${wildlife.seal} 🦭  ${wildlife.gull} 🕊️`,
      accentColor: '#a78bfa',
    },
  ];

  // Deep Animal Behavior & Keystone Beaver Impact Analysis
  const behaviorFindings: BehaviorFinding[] = [
    {
      zone: 'SPILLWAY & SALMON HIGHWAY',
      species: `${salmon} Salmon • ${wildlife.fish} Minnows`,
      behavior:
        salmonDamLeaps > 0
          ? `${salmonDamLeaps} upstream dam leaps cleared the spillway; ${wildlife.fishWashedOut} minnows washed out.`
          : salmonBlocked > 0
            ? `${salmonBlocked} salmon circling in holding pools below a solid wall — notch a spillway to let them leap upstream.`
            : `${wildlife.fish} minnows holding station (${wildlife.fishFry} fry / ${wildlife.fishAdult} adults, ${wildlife.fishSpawned} spawned) with ${wildlife.fishWashedOut} washouts.`,
      beaverImpact:
        isOverDammed
          ? 'Over-fortified wall restricts downstream flow; open a 2–3m spillway notch.'
          : 'Impounded beaver pools act as a hydraulic sponge — preventing storm washout while terraced spillways keep migration open.',
      accent: isOverDammed ? '#ef4444' : '#34d399',
    },
    {
      zone: 'LILYPAD & CATTAIL WETLAND',
      species: `${wildlife.frog} Frogs • ${wildlife.turtle} Turtles • ${heron} Herons • ${duck} Ducks`,
      behavior:
        `Herons logged ${heronStrikes} shallow-marsh strikes; frogs snapped ${frogInsectSnaps} dragonflies; ${duck} mallards & ducklings dabble in calm coves; ${insect} pond insects glow at dusk.`,
      beaverImpact:
        `Slowing flow below 1.5 m/s grew ${flora.lilies} lilies & ${flora.cattails} cattails, raising benthic water clarity to ${waterClarity}% and anchoring a multi-tier wetland food web.`,
      accent: '#38bdf8',
    },
    {
      zone: 'RIVER CHANNEL & CANOPY',
      species: `${wildlife.otter} Otters • ${eagle} Eagles • ${woodpecker} Woodpeckers`,
      behavior:
        `Otter pod at ${otterSatPct}% satiety (${wildlife.fishEaten} fish, ${wildlife.frogsEaten} frogs eaten, ${wildlife.otterHops} river hops, ${otterSlides} mud slides); eagles executed ${eagleStoops} surface stoops.`,
      beaverImpact:
        'Calmer, deeper beaver reaches boost prey density for otters and eagles while flooded bank trees create drumming snags for woodpeckers.',
      accent: '#fbbf24',
    },
    {
      zone: 'ALPINE PEAK TO OCEAN SEA',
      species: `${wildlife.bear} Bears • ${goat} Goats • ${dipper} Dippers • ${wildlife.orca} Orcas • ${wildlife.seal} Seals`,
      behavior:
        `Alpine bears caught ${bearSalmonCaught} upstream salmon at headwater riffles; ${goat} goats patrol ridges; ${wildlife.orca} orcas & ${wildlife.seal} seals patrol the estuary mouth.`,
      beaverImpact:
        'Steady beaver-buffered baseflow links the entire watershed — exporting nutrients to the estuary while keeping the upstream corridor open for bears.',
      accent: '#a78bfa',
    },
  ];

  const tickerItems = [
    `BREAKING • ${breakingHeadline}`,
    `WATERSHED GRADE: ${grade} (${title}) • SCORE ${score}/100 • WATER CLARITY ${waterClarity}%`,
    `HYDROLOGY • CURRENT WATER ${waterCoverage}% (PEAK ${peakWaterCoverage}%) • DAY ${dayCount}`,
    `SALMON RUN • ${salmon} MIGRANTS • ${salmonDamLeaps} SPILLWAY LEAPS • ${salmonBlocked} POOLED • ${bearSalmonCaught} BEAR CATCHES`,
    `FISH NURSERY • ${wildlife.fish} LIVE (${wildlife.fishFry} FRY / ${wildlife.fishAdult} ADULTS) • ${wildlife.fishSpawned} SPAWNED • ${wildlife.fishWashedOut} WASHED OUT`,
    `WETLAND LIFE • ${heron} HERONS (${heronStrikes} STRIKES) • ${duck} DUCKS • ${wildlife.frog} FROGS (${frogInsectSnaps} SNAPS) • ${wildlife.turtle} TURTLES • ${insect} DRAGONFLIES/FIREFLIES`,
    `OTTER & RAPTOR WATCH • ${wildlife.otter} OTTERS (${otterSatPct}% SATIETY, ${wildlife.otterHops} HOPS, ${otterSlides} MUD SLIDES) • ${eagle} EAGLES (${eagleStoops} STOOPS) • ${woodpecker} WOODPECKERS`,
    `ALPINE TO OCEAN • ${wildlife.bear} BEARS • ${goat} GOATS • ${dipper} DIPPERS • ${wildlife.orca} ORCAS • ${wildlife.seal} SEALS • ${wildlife.gull} GULLS`,
  ];

  const summaryCards = [
    {
      label: 'Water & Clarity',
      value: `${waterCoverage}%`,
      subtext: `Clarity ${waterClarity}% • Peak ${peakWaterCoverage}%`,
      accent: '#38bdf8',
    },
    {
      label: 'Salmon & Nursery',
      value: `${wildlife.fish + salmon}`,
      subtext: `${salmonDamLeaps} leaps • ${wildlife.fishFry} fry • ${wildlife.fishWashedOut} swept`,
      accent: '#22d3ee',
    },
    {
      label: 'Wetland Web',
      value: `${heron}H ${duck}D`,
      subtext: `${wildlife.frog} frogs • ${wildlife.turtle} turtles • ${insect} bugs`,
      accent: '#4ade80',
    },
    {
      label: 'Otter Pack',
      value: `${wildlife.otter} (${otterSatPct}%)`,
      subtext: `${wildlife.fishEaten} fish • ${wildlife.otterHops} hops • ${otterSlides} slides`,
      accent: '#fbbf24',
    },
    {
      label: 'Sky & Canopy',
      value: `${eagle} 🦅 ${woodpecker} 🐦`,
      subtext: `${eagleStoops} stoops • ${heronStrikes} heron strikes`,
      accent: '#f97316',
    },
    {
      label: 'Peak to Sea',
      value: `${wildlife.bear}🐻 ${goat}🐐 ${wildlife.orca}🐋 ${wildlife.seal}🦭`,
      subtext: `${bearSalmonCaught} bear catches • Maturity ${wildlife.wetlandMaturity}/100`,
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
    behaviorFindings,
  };
}
