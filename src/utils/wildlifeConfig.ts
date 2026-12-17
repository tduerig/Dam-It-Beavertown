import type { QualityLevel } from './qualityTier';

/**
 * Wildlife Biome & Species Configuration
 *
 * Structured as modular biome/species descriptors so future 3D Biome Packs
 * can swap or extend palettes, elevation bands, and caps without touching
 * simulation logic.
 *
 * Visual palettes for pond life (fish, frog, turtle) are cross-pollinated from
 * LifeSim (`tduerig/lifesim`) species DNA:
 *   - fish:   Shoaling Minnow (`minnow` — silvery-cyan-teal)
 *   - frog:   Labyrinthodont / Cobalt Dart Frog (`amphibian` / `poison_dart_frog`)
 *   - turtle: Giant Sea Turtle & Desert Tortoise (`sea_turtle` / `desert_tortoise`)
 */

export type WildlifeSpeciesId = 'bear' | 'orca' | 'fish' | 'frog' | 'turtle' | 'otter' | 'gull' | 'seal';

export interface SpeciesPalette {
  primary: string;
  secondary: string;
  accent: string;
  eye: string;
}

export interface ElevationBand {
  minZ: number;
  maxZ: number;
  minTerrainY?: number;
  maxTerrainY?: number;
}

export interface SpeciesBiomeConfig {
  id: WildlifeSpeciesId;
  label: string;
  zone: 'mountain_top' | 'valley_pond' | 'river_channel' | 'deep_estuary';
  elevationBand: ElevationBand;
  baseSpeed: number;
  radius: number;
  palette: SpeciesPalette;
  /** Maximum live count per simulation quality tier */
  caps: Record<QualityLevel, number>;
}

/** Absolute pool ceiling (matches 'high' tier) for zero-allocation pre-allocation */
export const WILDLIFE_POOL_CAPS: Record<WildlifeSpeciesId, number> = {
  bear: 5,
  orca: 4,
  fish: 48,
  frog: 20,
  turtle: 10,
  otter: 8,
  gull: 10,
  seal: 7,
};

/** Fish life-stage hydrodynamic & nursery parameters (0=fry, 1=juvenile, 2=adult) */
export const FISH_STAGES = {
  maxSwimSpeed: [1.05, 1.75, 2.35] as const,
  scale: [0.55, 0.85, 1.15] as const,
  fryToJuvAge: 14,   // seconds of calm-water maturation
  juvToAdultAge: 32, // seconds of calm-water maturation
} as const;

/** Hydrology thresholds matching src/utils/ecology.ts */
export const POND_HYDROLOGY = {
  calmSpeedMax: 1.5,
  calmDepthMin: 0.5,
  fishMinDepth: 0.35,
  otterMinDepth: 0.25,
  estuaryMinZ: 140,
  estuaryWaterDepth: 4.5,
  mountainMaxZ: -70,
  mountainRidgeAbsX: 56,
  mountainRidgeMinY: 10,
} as const;

export const SPECIES_CONFIGS: Record<WildlifeSpeciesId, SpeciesBiomeConfig> = {
  bear: {
    id: 'bear',
    label: 'Alpine Grizzly Bear',
    zone: 'mountain_top',
    elevationBand: {
      minZ: -210,
      maxZ: -75,
      minTerrainY: 4,
    },
    baseSpeed: 3.4,
    radius: 1.6,
    palette: {
      primary: '#5C3A21',   // Warm grizzly umber
      secondary: '#8B6240', // Lighter muzzle & shoulder frost
      accent: '#2B1B10',    // Dark paws & nose
      eye: '#111827',
    },
    caps: { low: 2, medium: 4, high: 5 },
  },
  orca: {
    id: 'orca',
    label: 'Estuary Orca',
    zone: 'deep_estuary',
    elevationBand: {
      minZ: 145,
      maxZ: 285,
    },
    baseSpeed: 6.2,
    radius: 3.4,
    palette: {
      primary: '#0F172A',   // Jet-black marine back & dorsal fin
      secondary: '#F8FAFC', // Crisp white eye patch & ventral belly
      accent: '#94A3B8',    // Pale gray saddle patch
      eye: '#020617',
    },
    caps: { low: 2, medium: 3, high: 4 },
  },
  fish: {
    id: 'fish',
    label: 'Shoaling Minnow',
    zone: 'valley_pond',
    elevationBand: {
      minZ: -75,
      maxZ: 145,
    },
    baseSpeed: 3.8,
    radius: 0.35,
    palette: {
      // Cross-pollinated from LifeSim `minnow`
      primary: '#38BDF8',   // Silvery-sky body
      secondary: '#E0F2FE', // Pale silver sheen
      accent: '#2DD4BF',    // Teal forked tail & dorsal
      eye: '#0F172A',
    },
    caps: { low: 18, medium: 32, high: 48 },
  },
  frog: {
    id: 'frog',
    label: 'Lilypad Frog',
    zone: 'valley_pond',
    elevationBand: {
      minZ: -75,
      maxZ: 140,
    },
    baseSpeed: 4.5,
    radius: 0.32,
    palette: {
      // Cross-pollinated from LifeSim `amphibian` + `poison_dart_frog`
      primary: '#22C55E',   // Vibrant emerald-pond green
      secondary: '#34D399', // Mint-teal throat & underside
      accent: '#115E59',    // Deep swamp stripe & webbed toes
      eye: '#FDE047',       // Golden-amber eyes
    },
    caps: { low: 8, medium: 14, high: 20 },
  },
  turtle: {
    id: 'turtle',
    label: 'Pond Slider Turtle',
    zone: 'valley_pond',
    elevationBand: {
      minZ: -75,
      maxZ: 140,
    },
    baseSpeed: 1.4,
    radius: 0.65,
    palette: {
      // Cross-pollinated from LifeSim `sea_turtle` + `desert_tortoise`
      primary: '#0F766E',   // Hexagonal emerald-teal carapace
      secondary: '#D97706', // Warm tortoise amber scute rim
      accent: '#2DD4BF',    // Sweeping teal flippers & head
      eye: '#FDE68A',
    },
    caps: { low: 4, medium: 7, high: 10 },
  },
  otter: {
    id: 'otter',
    label: 'Playful River Otter',
    zone: 'river_channel',
    elevationBand: {
      minZ: -68,
      maxZ: 132,
    },
    baseSpeed: 5.4,
    radius: 0.75,
    palette: {
      primary: '#6B4423',   // Sleek chestnut river fur
      secondary: '#DEC29B', // Warm cream chest & whiskers
      accent: '#3B2314',    // Dark rudder tail & paws
      eye: '#111827',
    },
    caps: { low: 3, medium: 5, high: 8 },
  },
  gull: {
    id: 'gull',
    label: 'Coastal Gull',
    zone: 'deep_estuary',
    elevationBand: {
      minZ: 120,
      maxZ: 270,
    },
    baseSpeed: 8.5,
    radius: 0.9,
    palette: {
      primary: '#F8FAFC',   // Crisp white seabird body
      secondary: '#64748B', // Slate-gray swept wings
      accent: '#F59E0B',    // Golden beak & feet
      eye: '#0F172A',
    },
    caps: { low: 4, medium: 7, high: 10 },
  },
  seal: {
    id: 'seal',
    label: 'Estuary Harbor Seal',
    zone: 'deep_estuary',
    elevationBand: {
      minZ: 132,
      maxZ: 245,
    },
    baseSpeed: 3.6,
    radius: 1.0,
    palette: {
      primary: '#64748B',   // Speckled slate-brown harbor seal coat
      secondary: '#CBD5E1', // Pale mottled belly
      accent: '#334155',    // Dark flippers & snout
      eye: '#0F172A',
    },
    caps: { low: 3, medium: 5, high: 7 },
  },
};

export function getSpeciesCap(species: WildlifeSpeciesId, simQuality: QualityLevel): number {
  return SPECIES_CONFIGS[species].caps[simQuality];
}
