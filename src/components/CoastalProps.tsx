import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getRiverCenter, getTerrainHeight } from '../utils/terrain';
import { SEA_LEVEL } from '../utils/WaterEngine';
import { createMaterial, getGraphicsConfig } from '../utils/qualityTier';
import { useGameStore } from '../store';

/**
 * CoastalProps — Track-A 60 FPS Static Estuary Environment & Channel Buoy (z = 132..225)
 *
 * Performance Architecture:
 *   - 3 static InstancedMeshes (Basalt Sea Stacks, Sun-Bleached Driftwood, Estuary Kelp Fronds)
 *     built ONCE on mount with tight estuary boundingSphere (z=175, r=90) -> 0 draw calls & 0 CPU upriver!
 *   - 1 low-poly Bobbing Red-and-White Channel Buoy at river mouth (z=158) that only ticks in useFrame
 *     when the player/camera is within 110m (0 per-frame allocations).
 */

const _dummy = new THREE.Object3D();

function makeDeterministicRng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mergeStaticParts(
  parts: Array<{
    geo: THREE.BufferGeometry;
    color: string;
    pos?: [number, number, number];
    rot?: [number, number, number];
    scale?: [number, number, number];
  }>
): THREE.BufferGeometry {
  const nonIndexed: THREE.BufferGeometry[] = [];
  const tempColor = new THREE.Color();
  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  let totalVerts = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    p.set(...(part.pos || [0, 0, 0]));
    e.set(...(part.rot || [0, 0, 0]));
    q.setFromEuler(e);
    s.set(...(part.scale || [1, 1, 1]));
    mat.compose(p, q, s);
    g.applyMatrix4(mat);
    g.computeVertexNormals();

    const count = g.attributes.position.count;
    const colors = new Float32Array(count * 3);
    tempColor.set(part.color);
    for (let v = 0; v < count; v++) {
      colors[v * 3] = tempColor.r;
      colors[v * 3 + 1] = tempColor.g;
      colors[v * 3 + 2] = tempColor.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    nonIndexed.push(g);
    totalVerts += count;
    part.geo.dispose();
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    const g = nonIndexed[i];
    positions.set(g.attributes.position.array as Float32Array, offset * 3);
    normals.set(g.attributes.normal.array as Float32Array, offset * 3);
    colors.set(g.attributes.color.array as Float32Array, offset * 3);
    offset += g.attributes.position.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return merged;
}

const SEA_STACK_COUNT = 16;
const DRIFTWOOD_COUNT = 18;
const KELP_COUNT = 28;

/** Exported shoreline driftwood branch positions so the beaver can gather sticks for dams (KeyE). */
export const coastalDriftwoodPositions: Array<[number, number, number]> = [];

export function CoastalProps() {
  const stackRef = useRef<THREE.InstancedMesh>(null);
  const driftwoodRef = useRef<THREE.InstancedMesh>(null);
  const kelpRef = useRef<THREE.InstancedMesh>(null);
  const buoyRef = useRef<THREE.Group>(null);
  const mountedRef = useRef(true);

  const buoyAnchor = useMemo(() => {
    const bz = 158;
    const bx = getRiverCenter(bz) + 6.5;
    return { x: bx, y: SEA_LEVEL - 0.05, z: bz };
  }, []);

  const { stackGeo, driftwoodGeo, kelpGeo, buoyGeo, propMat } = useMemo(() => {
    const estuarySphere = new THREE.Sphere(new THREE.Vector3(getRiverCenter(175), SEA_LEVEL, 175), 95);

    const sGeo = mergeStaticParts([
      // Dark basalt sea stack spire
      { geo: new THREE.DodecahedronGeometry(1.6, 0), color: '#334155', pos: [0, 1.3, 0], scale: [1.0, 1.45, 0.9] },
      // Pale barnacle / foam base collar
      { geo: new THREE.CylinderGeometry(1.55, 1.85, 0.55, 6), color: '#CBD5E1', pos: [0, 0.15, 0] },
    ]);
    sGeo.boundingSphere = estuarySphere.clone();

    const dGeo = mergeStaticParts([
      // Slightly curved tapered weathered coastal main branch (#9a8770 warm taupe-brown)
      { geo: new THREE.CylinderGeometry(0.15, 0.22, 1.85, 6), color: '#9a8770', pos: [-0.75, 0.14, 0.04], rot: [0.05, 0.1, Math.PI / 2 - 0.04] },
      { geo: new THREE.CylinderGeometry(0.10, 0.15, 1.75, 6), color: '#9a8770', pos: [0.85, 0.16, -0.06], rot: [-0.04, -0.14, Math.PI / 2 + 0.05] },
      // Forked weathered offshoot branches & knots (#7d6b56 darker weathered wood)
      { geo: new THREE.CylinderGeometry(0.05, 0.10, 1.15, 5), color: '#7d6b56', pos: [0.45, 0.26, 0.38], rot: [0.42, 0.58, Math.PI / 2 - 0.28] },
      { geo: new THREE.CylinderGeometry(0.04, 0.085, 0.95, 5), color: '#7d6b56', pos: [-0.52, 0.24, -0.34], rot: [-0.36, -0.64, Math.PI / 2 + 0.24] },
      { geo: new THREE.CylinderGeometry(0.035, 0.065, 0.62, 5), color: '#7d6b56', pos: [1.32, 0.22, 0.22], rot: [0.25, 0.45, Math.PI / 2 - 0.2] },
    ]);
    dGeo.boundingSphere = estuarySphere.clone();

    const kGeo = mergeStaticParts([
      // Tall olive-emerald estuary kelp fronds
      { geo: new THREE.BoxGeometry(0.28, 2.8, 0.06), color: '#15803D', pos: [0, 1.4, 0], rot: [0.12, 0.2, 0.08] },
      { geo: new THREE.BoxGeometry(0.22, 2.2, 0.06), color: '#16A34A', pos: [0.22, 1.1, 0.14], rot: [-0.1, -0.5, -0.14] },
      { geo: new THREE.BoxGeometry(0.2, 1.9, 0.06), color: '#14532D', pos: [-0.18, 0.95, -0.12], rot: [0.08, 0.7, 0.12] },
    ]);
    kGeo.boundingSphere = estuarySphere.clone();

    const bGeo = mergeStaticParts([
      // Red floating hull base
      { geo: new THREE.CylinderGeometry(0.85, 0.65, 0.6, 8), color: '#DC2626', pos: [0, 0.15, 0] },
      // Crisp white stripe collar
      { geo: new THREE.CylinderGeometry(0.72, 0.8, 0.38, 8), color: '#F8FAFC', pos: [0, 0.62, 0] },
      // Red lattice tower cone
      { geo: new THREE.ConeGeometry(0.48, 1.25, 4), color: '#EF4444', pos: [0, 1.4, 0] },
      // Warm amber beacon lantern top
      { geo: new THREE.BoxGeometry(0.28, 0.28, 0.28), color: '#FBBF24', pos: [0, 2.1, 0] },
    ]);

    const mat = createMaterial(
      getGraphicsConfig().usePhysicalWaterMat
        ? { vertexColors: true, roughness: 0.8 }
        : { vertexColors: true }
    );

    return { stackGeo: sGeo, driftwoodGeo: dGeo, kelpGeo: kGeo, buoyGeo: bGeo, propMat: mat };
  }, []);

  // Populate static coastal transforms ONCE on mount (zero per-frame CPU)
  useLayoutEffect(() => {
    const rng = makeDeterministicRng(90210);

    if (stackRef.current) {
      for (let i = 0; i < SEA_STACK_COUNT; i++) {
        const z = 138 + rng() * 84;
        const rx = getRiverCenter(z);
        const side = i % 2 === 0 ? 1 : -1;
        const x = rx + side * (14 + rng() * 24);
        const ty = getTerrainHeight(x, z);
        const baseY = Math.max(ty - 0.5, SEA_LEVEL - 0.35);
        _dummy.position.set(x, baseY, z);
        _dummy.rotation.set((rng() - 0.5) * 0.15, rng() * Math.PI * 2, (rng() - 0.5) * 0.15);
        _dummy.scale.set(0.8 + rng() * 1.1, 0.75 + rng() * 1.4, 0.8 + rng() * 1.1);
        _dummy.updateMatrix();
        stackRef.current.setMatrixAt(i, _dummy.matrix);
      }
      stackRef.current.count = SEA_STACK_COUNT;
      stackRef.current.instanceMatrix.needsUpdate = true;
    }

    if (driftwoodRef.current) {
      coastalDriftwoodPositions.length = 0;
      for (let i = 0; i < DRIFTWOOD_COUNT; i++) {
        const z = 132 + rng() * 82;
        const rx = getRiverCenter(z);
        const side = i % 2 === 0 ? 1 : -1;
        const x = rx + side * (10 + rng() * 18);
        const ty = getTerrainHeight(x, z);
        const y = Math.max(ty + 0.06, SEA_LEVEL + 0.05);
        coastalDriftwoodPositions.push([x, y, z]);
        _dummy.position.set(x, y, z);
        _dummy.rotation.set((rng() - 0.5) * 0.12, rng() * Math.PI * 2, (rng() - 0.5) * 0.1);
        _dummy.scale.setScalar(0.75 + rng() * 0.55);
        _dummy.updateMatrix();
        driftwoodRef.current.setMatrixAt(i, _dummy.matrix);
      }
      driftwoodRef.current.count = DRIFTWOOD_COUNT;
      driftwoodRef.current.instanceMatrix.needsUpdate = true;
    }

    if (kelpRef.current) {
      for (let i = 0; i < KELP_COUNT; i++) {
        const z = 136 + rng() * 84;
        const rx = getRiverCenter(z);
        const x = rx + (rng() - 0.5) * 34;
        const ty = getTerrainHeight(x, z);
        // Anchor kelp fronds in shallow coastal water (SEA_LEVEL - 3.5 .. SEA_LEVEL - 0.5)
        const baseY = Math.min(SEA_LEVEL - 0.5, Math.max(SEA_LEVEL - 3.5, ty));
        _dummy.position.set(x, baseY, z);
        _dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        _dummy.scale.set(0.8 + rng() * 0.6, 0.7 + rng() * 0.8, 0.8 + rng() * 0.6);
        _dummy.updateMatrix();
        kelpRef.current.setMatrixAt(i, _dummy.matrix);
      }
      kelpRef.current.count = KELP_COUNT;
      kelpRef.current.instanceMatrix.needsUpdate = true;
    }
  }, []);

  // StrictMode-safe GPU disposal
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueMicrotask(() => {
        if (!mountedRef.current) {
          stackGeo.dispose();
          driftwoodGeo.dispose();
          kelpGeo.dispose();
          buoyGeo.dispose();
          propMat.dispose();
        }
      });
    };
  }, [stackGeo, driftwoodGeo, kelpGeo, buoyGeo, propMat]);

  // Gentle swell bob on the river-mouth Channel Buoy (skipped completely when player is upriver)
  useFrame((state) => {
    const buoy = buoyRef.current;
    if (!buoy) return;
    const pPos = useGameStore.getState().playerPosition;
    const dz = pPos[2] - buoyAnchor.z;
    if (dz * dz > 110 * 110) {
      if (buoy.visible) buoy.visible = false;
      return;
    }
    if (!buoy.visible) buoy.visible = true;
    const t = state.clock.elapsedTime;
    buoy.position.set(buoyAnchor.x, buoyAnchor.y + Math.sin(t * 1.6) * 0.22, buoyAnchor.z);
    buoy.rotation.set(Math.sin(t * 1.2) * 0.14, t * 0.12, Math.cos(t * 1.4) * 0.16);
  });

  return (
    <group>
      <instancedMesh ref={stackRef} args={[stackGeo, propMat, SEA_STACK_COUNT]} frustumCulled={true} />
      <instancedMesh ref={driftwoodRef} args={[driftwoodGeo, propMat, DRIFTWOOD_COUNT]} frustumCulled={true} />
      <instancedMesh ref={kelpRef} args={[kelpGeo, propMat, KELP_COUNT]} frustumCulled={true} />
      <group ref={buoyRef} position={[buoyAnchor.x, buoyAnchor.y, buoyAnchor.z]}>
        <mesh geometry={buoyGeo} material={propMat} />
      </group>
    </group>
  );
}
