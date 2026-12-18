import * as THREE from 'three';

/**
 * Shared Solar Ephemeris & Atmospheric Dawn/Dusk Palette (Zero-Allocation)
 *
 * Keeps SkyDome (visible sun/moon disc, horizon alpenglow, stars) and
 * LightingSystem (directional sun/moon, hemisphere fill, fog) 100% synchronized.
 *
 * Time-of-day mapping (0..1):
 *   0.00 - 0.08 : Golden Dawn -> Morning
 *   0.08 - 0.67 : Crisp Pacific Northwest Day
 *   0.67 - 0.85 : Golden Hour -> Coral/Magenta Dusk
 *   0.85 - 0.93 : Starlit Moonlit Night
 *   0.93 - 1.00 : Pre-Dawn Alpenglow -> Sunrise
 */

export interface SkyLightingState {
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  horizonColor: THREE.Color;
  midSkyColor: THREE.Color;
  zenithColor: THREE.Color;
  sunGlowColor: THREE.Color;
  sunDiscColor: THREE.Color;
  lightColor: THREE.Color;
  hemiSkyColor: THREE.Color;
  hemiGroundColor: THREE.Color;
  fogColor: THREE.Color;
  sunIntensity: number;
  ambientIntensity: number;
  hemiIntensity: number;
  glowStrength: number;
  nightFactor: number;
  sunVisibility: number;
}

export function createSkyLightingState(): SkyLightingState {
  return {
    sunDir: new THREE.Vector3(0.5, 0.7, 0.3).normalize(),
    moonDir: new THREE.Vector3(-0.5, 0.6, -0.3).normalize(),
    horizonColor: new THREE.Color('#cfe4f2'),
    midSkyColor: new THREE.Color('#7db6e0'),
    zenithColor: new THREE.Color('#316db5'),
    sunGlowColor: new THREE.Color('#ffd4a3'),
    sunDiscColor: new THREE.Color('#fff9e6'),
    lightColor: new THREE.Color('#fff8eb'),
    hemiSkyColor: new THREE.Color('#9ec9ee'),
    hemiGroundColor: new THREE.Color('#4a5d3a'),
    fogColor: new THREE.Color('#cfe4f2'),
    sunIntensity: 1.5,
    ambientIntensity: 0.35,
    hemiIntensity: 0.45,
    glowStrength: 0.2,
    nightFactor: 0,
    sunVisibility: 1,
  };
}

// Module-scope keyframe palette colors (zero per-frame GC)
const C_DAY_HORIZON = new THREE.Color('#cfe4f2');
const C_DAY_MID = new THREE.Color('#7db6e0');
const C_DAY_ZENITH = new THREE.Color('#2f6db5');
const C_DAY_LIGHT = new THREE.Color('#fff7e8');
const C_DAY_GLOW = new THREE.Color('#ffe8c4');
const C_DAY_HEMI_SKY = new THREE.Color('#9ac9f0');
const C_DAY_HEMI_GND = new THREE.Color('#4a5f38');

const C_DAWN_HORIZON = new THREE.Color('#f7ad7c');
const C_DAWN_MID = new THREE.Color('#d98ca3');
const C_DAWN_ZENITH = new THREE.Color('#3b568e');
const C_DAWN_LIGHT = new THREE.Color('#ffb27a');
const C_DAWN_GLOW = new THREE.Color('#ff8c52');
const C_DAWN_HEMI_SKY = new THREE.Color('#f2a999');
const C_DAWN_HEMI_GND = new THREE.Color('#4a3c35');

const C_DUSK_HORIZON = new THREE.Color('#f47c4e');
const C_DUSK_MID = new THREE.Color('#9c4c78');
const C_DUSK_ZENITH = new THREE.Color('#212954');
const C_DUSK_LIGHT = new THREE.Color('#ff874d');
const C_DUSK_GLOW = new THREE.Color('#ff5e3a');
const C_DUSK_HEMI_SKY = new THREE.Color('#d9787a');
const C_DUSK_HEMI_GND = new THREE.Color('#3c2d30');

const C_NIGHT_HORIZON = new THREE.Color('#132138');
const C_NIGHT_MID = new THREE.Color('#0c172b');
const C_NIGHT_ZENITH = new THREE.Color('#050b18');
const C_NIGHT_LIGHT = new THREE.Color('#8bb4e8');
const C_NIGHT_GLOW = new THREE.Color('#284673');
const C_NIGHT_HEMI_SKY = new THREE.Color('#263f66');
const C_NIGHT_HEMI_GND = new THREE.Color('#131b24');

const C_SUN_DAY = new THREE.Color('#fffbe8');
const C_SUN_GOLDEN = new THREE.Color('#ff9d47');

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates full sky & lighting state in-place into `out` with zero allocations.
 */
export function evaluateSkyState(rawTimeOfDay: number, out: SkyLightingState): SkyLightingState {
  const tod = Number.isFinite(rawTimeOfDay) ? ((rawTimeOfDay % 1) + 1) % 1 : 0.25;

  // Smooth sun elevation arc: rises at tod=0.96, peaks at tod=0.38, sets at tod=0.80
  // Map [0.96..1.0..0.80] (duration 0.84) -> [0..PI], night [0.80..0.96] -> [PI..2*PI]
  const dayStart = 0.96;
  const shifted = (tod - dayStart + 1) % 1; // 0 at sunrise
  let sunAngle: number;
  if (shifted <= 0.84) {
    sunAngle = (shifted / 0.84) * Math.PI;
  } else {
    sunAngle = Math.PI + ((shifted - 0.84) / 0.16) * Math.PI;
  }

  // Place sun in visible sky arc slightly offset along -Z/+Z so it gleams above the valley
  const sx = Math.cos(sunAngle);
  const sy = Math.sin(sunAngle);
  const sz = -0.38 + Math.cos(sunAngle) * 0.22;
  out.sunDir.set(sx, sy, sz).normalize();
  out.moonDir.set(-sx * 0.75, Math.max(0.22, -sy * 0.85 + 0.15), -sz).normalize();

  // Compute phase weights
  const dawnPeak = tod >= 0.92
    ? smoothstep(0.92, 0.985, tod)
    : 1.0 - smoothstep(0.0, 0.10, tod);

  const duskPeak = tod >= 0.65 && tod <= 0.87
    ? (tod < 0.77 ? smoothstep(0.65, 0.77, tod) : 1.0 - smoothstep(0.77, 0.87, tod))
    : 0;

  const nightFactor = tod >= 0.79 && tod <= 0.96
    ? (tod < 0.85 ? smoothstep(0.79, 0.85, tod) : (tod > 0.92 ? 1.0 - smoothstep(0.92, 0.96, tod) : 1.0))
    : 0;

  // Start from crisp day palette, blend dawn -> dusk -> night smoothly
  out.horizonColor.copy(C_DAY_HORIZON);
  out.midSkyColor.copy(C_DAY_MID);
  out.zenithColor.copy(C_DAY_ZENITH);
  out.lightColor.copy(C_DAY_LIGHT);
  out.sunGlowColor.copy(C_DAY_GLOW);
  out.hemiSkyColor.copy(C_DAY_HEMI_SKY);
  out.hemiGroundColor.copy(C_DAY_HEMI_GND);

  if (dawnPeak > 0.001) {
    out.horizonColor.lerp(C_DAWN_HORIZON, dawnPeak * 0.92);
    out.midSkyColor.lerp(C_DAWN_MID, dawnPeak * 0.85);
    out.zenithColor.lerp(C_DAWN_ZENITH, dawnPeak * 0.75);
    out.lightColor.lerp(C_DAWN_LIGHT, dawnPeak * 0.9);
    out.sunGlowColor.lerp(C_DAWN_GLOW, dawnPeak);
    out.hemiSkyColor.lerp(C_DAWN_HEMI_SKY, dawnPeak * 0.85);
    out.hemiGroundColor.lerp(C_DAWN_HEMI_GND, dawnPeak * 0.65);
  }

  if (duskPeak > 0.001) {
    out.horizonColor.lerp(C_DUSK_HORIZON, duskPeak * 0.95);
    out.midSkyColor.lerp(C_DUSK_MID, duskPeak * 0.9);
    out.zenithColor.lerp(C_DUSK_ZENITH, duskPeak * 0.85);
    out.lightColor.lerp(C_DUSK_LIGHT, duskPeak * 0.95);
    out.sunGlowColor.lerp(C_DUSK_GLOW, duskPeak);
    out.hemiSkyColor.lerp(C_DUSK_HEMI_SKY, duskPeak * 0.9);
    out.hemiGroundColor.lerp(C_DUSK_HEMI_GND, duskPeak * 0.7);
  }

  if (nightFactor > 0.001) {
    out.horizonColor.lerp(C_NIGHT_HORIZON, nightFactor);
    out.midSkyColor.lerp(C_NIGHT_MID, nightFactor);
    out.zenithColor.lerp(C_NIGHT_ZENITH, nightFactor);
    out.lightColor.lerp(C_NIGHT_LIGHT, nightFactor);
    out.sunGlowColor.lerp(C_NIGHT_GLOW, nightFactor);
    out.hemiSkyColor.lerp(C_NIGHT_HEMI_SKY, nightFactor);
    out.hemiGroundColor.lerp(C_NIGHT_HEMI_GND, nightFactor);
  }

  const goldenFactor = Math.max(dawnPeak, duskPeak);
  out.sunDiscColor.copy(C_SUN_DAY).lerp(C_SUN_GOLDEN, goldenFactor * 0.85);
  out.fogColor.copy(out.horizonColor);

  out.nightFactor = nightFactor;
  out.sunVisibility = smoothstep(-0.08, 0.08, out.sunDir.y);
  out.glowStrength = 0.22 + goldenFactor * 0.75 * (1 - nightFactor * 0.85);

  // Directional intensity: bright sun by day, warm low sun at golden hour, soft moonlight at night
  const daySun = Math.max(0.25, out.sunVisibility * (1.55 - goldenFactor * 0.3));
  out.sunIntensity = daySun * (1 - nightFactor) + 0.32 * nightFactor;
  out.ambientIntensity = 0.26 * (1 - nightFactor) + 0.14 * nightFactor;
  out.hemiIntensity = 0.55 * (1 - nightFactor) + 0.25 * nightFactor;

  return out;
}
