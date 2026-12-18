import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store';
import { createSkyLightingState, evaluateSkyState } from '../utils/skyLighting';

/**
 * SkyDome — Single-Draw-Call Atmospheric Sky with Visible Sun, Moon & Dawn/Dusk Glow
 *
 * Performance (Track A):
 *   - 1 draw call, ~512 tris, 0 textures, 0 dynamic branches, 0 per-frame allocations.
 *   - EXGL / Android Adreno safe GLSL (pure dot products & smoothstep).
 *   - Synced to LightingSystem via shared `evaluateSkyState()`.
 */

const _skyState = createSkyLightingState();

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uHorizonColor;
  uniform vec3 uMidSkyColor;
  uniform vec3 uZenithColor;
  uniform vec3 uSunGlowColor;
  uniform vec3 uSunDiscColor;
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform float uGlowStrength;
  uniform float uSunVisibility;
  uniform float uNightFactor;

  varying vec3 vWorldDir;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float ny = clamp(dir.y, 0.0, 1.0);

    // 3-stop smooth atmospheric vertical gradient
    float tLow = smoothstep(0.0, 0.28, ny);
    float tHigh = smoothstep(0.24, 0.92, ny);
    vec3 col = mix(uHorizonColor, uMidSkyColor, tLow);
    col = mix(col, uZenithColor, tHigh);

    // Directional Mie-style dawn/dusk horizon glow around the sun azimuth
    float sunDot = max(dot(dir, uSunDir), 0.0);
    float horizonBand = exp(-ny * 5.2);
    float azimGlow = pow(sunDot, 3.0) * horizonBand * uGlowStrength;
    col += uSunGlowColor * azimGlow * 0.85;

    // Visible glowing Sun disc + warm atmospheric corona
    float sunCorona = pow(sunDot, 28.0) * 0.55 * uSunVisibility;
    float sunDisc = smoothstep(0.9982, 0.9993, sunDot) * uSunVisibility;
    col += uSunGlowColor * sunCorona;
    col = mix(col, uSunDiscColor, sunDisc);

    // Soft silver Moon disc + subtle high-altitude stars at night
    float moonDot = max(dot(dir, uMoonDir), 0.0);
    float moonHalo = pow(moonDot, 42.0) * 0.28 * uNightFactor;
    float moonDisc = smoothstep(0.9989, 0.9995, moonDot) * uNightFactor;
    col += vec3(0.75, 0.86, 1.0) * (moonHalo + moonDisc * 0.95);

    vec3 starCell = floor(dir * 160.0);
    float starRnd = hash31(starCell);
    float starMask = step(0.9965, starRnd) * smoothstep(0.12, 0.45, ny) * uNightFactor;
    col += vec3(0.88, 0.93, 1.0) * starMask * 0.85;

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function SkyDome() {
  const meshRef = useRef<THREE.Mesh>(null);
  const mountedRef = useRef(true);

  const { geometry, material } = useMemo(() => {
    const geo = new THREE.SphereGeometry(240, 24, 16);
    const mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      fog: false,
      depthTest: true,
      depthWrite: false,
      uniforms: {
        uHorizonColor: { value: new THREE.Color('#cfe4f2') },
        uMidSkyColor: { value: new THREE.Color('#7db6e0') },
        uZenithColor: { value: new THREE.Color('#2f6db5') },
        uSunGlowColor: { value: new THREE.Color('#ffe8c4') },
        uSunDiscColor: { value: new THREE.Color('#fffbe8') },
        uSunDir: { value: new THREE.Vector3(0.5, 0.7, -0.3).normalize() },
        uMoonDir: { value: new THREE.Vector3(-0.5, 0.6, 0.3).normalize() },
        uGlowStrength: { value: 0.25 },
        uSunVisibility: { value: 1.0 },
        uNightFactor: { value: 0.0 },
      },
    });
    return { geometry: geo, material: mat };
  }, []);

  // StrictMode-safe GPU disposal
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueMicrotask(() => {
        if (!mountedRef.current) {
          geometry.dispose();
          material.dispose();
        }
      });
    };
  }, [geometry, material]);

  useFrame((state) => {
    const mesh = meshRef.current;
    if (!mesh || !state.camera) return;
    mesh.position.copy(state.camera.position);

    const timeOfDay = useGameStore.getState().timeOfDay;
    evaluateSkyState(timeOfDay, _skyState);

    const u = material.uniforms;
    u.uHorizonColor.value.copy(_skyState.horizonColor);
    u.uMidSkyColor.value.copy(_skyState.midSkyColor);
    u.uZenithColor.value.copy(_skyState.zenithColor);
    u.uSunGlowColor.value.copy(_skyState.sunGlowColor);
    u.uSunDiscColor.value.copy(_skyState.sunDiscColor);
    u.uSunDir.value.copy(_skyState.sunDir);
    u.uMoonDir.value.copy(_skyState.moonDir);
    u.uGlowStrength.value = _skyState.glowStrength;
    u.uSunVisibility.value = _skyState.sunVisibility;
    u.uNightFactor.value = _skyState.nightFactor;
  });

  return (
    <mesh
      ref={meshRef}
      geometry={geometry}
      material={material}
      frustumCulled={false}
      renderOrder={1}
    />
  );
}
