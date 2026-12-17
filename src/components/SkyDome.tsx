import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store';

/**
 * SkyDome — Zero-Texture, Zero-Shader Atmospheric Pacific Northwest Sky Gradient
 *
 * Performance (Track A):
 *   - 1 draw call, ~288 tris, 0 textures, 0 custom shaders, 0 per-frame allocations.
 *   - Strictly faster than an HDRI cubemap background on Web & Android expo-gl.
 *   - Horizon band (#cfe4f2) matches <fog> seamlessly; follows camera.position for infinite horizon.
 */

const _horizonColor = new THREE.Color('#cfe4f2');
const _midSkyColor = new THREE.Color('#7db6e0');
const _zenithColor = new THREE.Color('#3a78b8');
const _tmpColor = new THREE.Color();
const _dayTint = new THREE.Color('#ffffff');
const _nightTint = new THREE.Color('#1a2b42');

export function SkyDome() {
  const meshRef = useRef<THREE.Mesh>(null);
  const mountedRef = useRef(true);

  const { geometry, material } = useMemo(() => {
    const geo = new THREE.SphereGeometry(240, 16, 10);
    const posAttr = geo.attributes.position;
    const count = posAttr.count;
    const colors = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      const y = posAttr.getY(i);
      const ny = y / 240; // -1 (nadir) .. +1 (zenith)

      if (ny <= 0.04) {
        _tmpColor.copy(_horizonColor);
      } else if (ny <= 0.28) {
        const t = (ny - 0.04) / 0.24;
        _tmpColor.copy(_horizonColor).lerp(_midSkyColor, t);
      } else {
        const t = Math.min(1, (ny - 0.28) / 0.72);
        _tmpColor.copy(_midSkyColor).lerp(_zenithColor, t);
      }

      colors[i * 3] = _tmpColor.r;
      colors[i * 3 + 1] = _tmpColor.g;
      colors[i * 3 + 2] = _tmpColor.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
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
    // Keep dome centered on viewer for an infinite, distortion-free horizon
    mesh.position.copy(state.camera.position);

    // Harmonize sky dome brightness with LightingSystem day/night cycle
    const timeOfDay = useGameStore.getState().timeOfDay;
    const discreteTime = Math.floor(timeOfDay * 24) / 24;
    let dayFactor = 1.0;
    if (discreteTime >= 0.75 && discreteTime < 0.85) {
      dayFactor = Math.max(0.08, 1 - (discreteTime - 0.75) / 0.1);
    } else if (discreteTime >= 0.85 && discreteTime < 0.95) {
      dayFactor = 0.08;
    } else if (discreteTime >= 0.95) {
      dayFactor = 0.08 + 0.92 * ((discreteTime - 0.95) / 0.05);
    }
    material.color.lerpColors(_nightTint, _dayTint, dayFactor);
  });

  return (
    <mesh
      ref={meshRef}
      geometry={geometry}
      material={material}
      frustumCulled={false}
      renderOrder={-10}
    />
  );
}
