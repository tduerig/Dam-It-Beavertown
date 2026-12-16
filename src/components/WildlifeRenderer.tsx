import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store';
import { CHUNK_SIZE } from '../utils/terrain';
import { getSimConfig, getRenderConfig, createMaterial } from '../utils/qualityTier';
import { wildlifeEngine, WildlifeEntity } from '../utils/wildlifeEngine';
import { SPECIES_CONFIGS, WILDLIFE_POOL_CAPS } from '../utils/wildlifeConfig';
import { soundEngine } from '../utils/SoundEngine';
import { reportWildlifeTickCost } from './PerfOverlay';

/**
 * WildlifeRenderer — Pooled InstancedMesh 3D Wildlife & Splash Wakes
 *
 * Performance Architecture (Track A):
 *   - 1 vertex-colored merged low-poly BufferGeometry per species (6 draw calls total)
 *     + 1 pooled InstancedMesh for splash wake rings = 7 draw calls total.
 *   - Decoupled fixed-TPS simulation via setInterval(1000 / physicsTPS) with isUpdating guard.
 *   - Manual THREE.Frustum.intersectsSphere() + distance culling (AP-7).
 *   - Zero per-frame heap allocations (all scratch math hoisted to module scope — AP-1).
 *   - Dirty-flagged instanceMatrix.needsUpdate (AP-3).
 *   - All materials routed through createMaterial() (Lambert on Low/Medium).
 */

// ─── Module-Scope Scratch Objects (Zero Per-Frame GC — AP-1) ─────────────────
const _dummy = new THREE.Object3D();
const _frustum = new THREE.Frustum();
const _projScreenMatrix = new THREE.Matrix4();
const _sphere = new THREE.Sphere(new THREE.Vector3(), 2.0);
const _hiddenMatrix = new THREE.Matrix4().makeTranslation(0, -1000, 0).scale(new THREE.Vector3(0, 0, 0));

const MAX_SPLASH_RINGS = 24;

interface SplashRing {
  active: boolean;
  x: number;
  y: number;
  z: number;
  age: number;
  maxAge: number;
  maxRadius: number;
}

// ─── Low-Poly Vertex-Colored Geometry Builder (Runs ONCE in useMemo) ─────────
interface ColoredPart {
  geo: THREE.BufferGeometry;
  color: string;
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
}

function mergeColoredParts(parts: ColoredPart[]): THREE.BufferGeometry {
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

    const posAttr = g.attributes.position;
    const count = posAttr.count;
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
    const posArr = g.attributes.position.array as Float32Array;
    const normArr = g.attributes.normal.array as Float32Array;
    const colArr = g.attributes.color.array as Float32Array;
    positions.set(posArr, offset * 3);
    normals.set(normArr, offset * 3);
    colors.set(colArr, offset * 3);
    offset += g.attributes.position.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 5000);
  return merged;
}

function buildBearGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.bear.palette;
  return mergeColoredParts([
    // Stout torso (+Z is forward)
    { geo: new THREE.BoxGeometry(1.15, 0.95, 1.85), color: pal.primary, pos: [0, 0.95, 0] },
    // Shoulder hump
    { geo: new THREE.BoxGeometry(1.0, 0.35, 0.75), color: pal.primary, pos: [0, 1.48, 0.35] },
    // Head
    { geo: new THREE.BoxGeometry(0.76, 0.68, 0.76), color: pal.primary, pos: [0, 1.18, 1.12] },
    // Lighter muzzle snout
    { geo: new THREE.BoxGeometry(0.42, 0.32, 0.42), color: pal.secondary, pos: [0, 1.04, 1.58] },
    // Dark nose
    { geo: new THREE.BoxGeometry(0.18, 0.14, 0.12), color: pal.accent, pos: [0, 1.1, 1.8] },
    // Ears
    { geo: new THREE.BoxGeometry(0.2, 0.2, 0.14), color: pal.primary, pos: [-0.28, 1.56, 1.02] },
    { geo: new THREE.BoxGeometry(0.2, 0.2, 0.14), color: pal.primary, pos: [0.28, 1.56, 1.02] },
    // 4 sturdy legs
    { geo: new THREE.BoxGeometry(0.34, 0.65, 0.36), color: pal.accent, pos: [-0.38, 0.32, 0.58] },
    { geo: new THREE.BoxGeometry(0.34, 0.65, 0.36), color: pal.accent, pos: [0.38, 0.32, 0.58] },
    { geo: new THREE.BoxGeometry(0.36, 0.65, 0.38), color: pal.accent, pos: [-0.38, 0.32, -0.58] },
    { geo: new THREE.BoxGeometry(0.36, 0.65, 0.38), color: pal.accent, pos: [0.38, 0.32, -0.58] },
    // Stubby tail
    { geo: new THREE.BoxGeometry(0.24, 0.22, 0.24), color: pal.secondary, pos: [0, 1.0, -0.98] },
  ]);
}

function buildOrcaGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.orca.palette;
  return mergeColoredParts([
    // Sleek black torso
    { geo: new THREE.BoxGeometry(1.5, 1.25, 4.4), color: pal.primary, pos: [0, 0.1, 0] },
    // Rounded tapered snout
    { geo: new THREE.ConeGeometry(0.85, 1.7, 6), color: pal.primary, pos: [0, 0.02, 2.9], rot: [Math.PI / 2, 0, 0] },
    // White ventral belly
    { geo: new THREE.BoxGeometry(1.22, 0.42, 3.6), color: pal.secondary, pos: [0, -0.42, 0.2] },
    // Crisp white eye patches (signature orca markings)
    { geo: new THREE.BoxGeometry(0.14, 0.26, 0.72), color: pal.secondary, pos: [-0.74, 0.22, 1.45] },
    { geo: new THREE.BoxGeometry(0.14, 0.26, 0.72), color: pal.secondary, pos: [0.74, 0.22, 1.45] },
    // Pale gray saddle patch behind dorsal
    { geo: new THREE.BoxGeometry(1.36, 0.2, 0.85), color: pal.accent, pos: [0, 0.68, -0.45] },
    // Tall iconic dorsal fin
    { geo: new THREE.ConeGeometry(0.35, 1.85, 4), color: pal.primary, pos: [0, 1.45, 0.15], rot: [-0.22, 0, 0], scale: [0.45, 1, 1.3] },
    // Pectoral flippers
    { geo: new THREE.BoxGeometry(1.25, 0.14, 0.72), color: pal.primary, pos: [-1.1, -0.25, 0.65], rot: [0, -0.35, -0.22] },
    { geo: new THREE.BoxGeometry(1.25, 0.14, 0.72), color: pal.primary, pos: [1.1, -0.25, 0.65], rot: [0, 0.35, 0.22] },
    // Tail peduncle + horizontal fluke
    { geo: new THREE.ConeGeometry(0.55, 2.0, 6), color: pal.primary, pos: [0, 0.0, -3.0], rot: [-Math.PI / 2, 0, 0] },
    { geo: new THREE.BoxGeometry(2.35, 0.14, 0.8), color: pal.primary, pos: [0, 0.02, -3.95] },
  ]);
}

function buildFishGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.fish.palette;
  return mergeColoredParts([
    // LifeSim minnow streamlined silver-cyan body
    { geo: new THREE.OctahedronGeometry(0.28, 0), color: pal.primary, scale: [0.55, 0.78, 1.95] },
    // Pale silver dorsal highlight
    { geo: new THREE.BoxGeometry(0.12, 0.14, 0.42), color: pal.secondary, pos: [0, 0.12, 0.1] },
    // Teal forked tail fin
    { geo: new THREE.ConeGeometry(0.22, 0.35, 3), color: pal.accent, pos: [0, 0, -0.58], rot: [Math.PI / 2, 0, 0], scale: [0.35, 1.0, 1.0] },
  ]);
}

function buildFrogGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.frog.palette;
  return mergeColoredParts([
    // Plump emerald crouched torso
    { geo: new THREE.DodecahedronGeometry(0.24, 0), color: pal.primary, pos: [0, 0.16, 0], scale: [1.05, 0.75, 1.2] },
    // Mint throat
    { geo: new THREE.BoxGeometry(0.24, 0.12, 0.22), color: pal.secondary, pos: [0, 0.1, 0.18] },
    // Raised golden-amber eyes
    { geo: new THREE.BoxGeometry(0.1, 0.1, 0.1), color: pal.eye, pos: [-0.11, 0.31, 0.14] },
    { geo: new THREE.BoxGeometry(0.1, 0.1, 0.1), color: pal.eye, pos: [0.11, 0.31, 0.14] },
    // Splayed leaping hind legs
    { geo: new THREE.BoxGeometry(0.14, 0.1, 0.28), color: pal.accent, pos: [-0.22, 0.08, -0.14], rot: [0, 0.45, 0] },
    { geo: new THREE.BoxGeometry(0.14, 0.1, 0.28), color: pal.accent, pos: [0.22, 0.08, -0.14], rot: [0, -0.45, 0] },
    // Forelegs
    { geo: new THREE.BoxGeometry(0.08, 0.14, 0.1), color: pal.accent, pos: [-0.16, 0.07, 0.18] },
    { geo: new THREE.BoxGeometry(0.08, 0.14, 0.1), color: pal.accent, pos: [0.16, 0.07, 0.18] },
  ]);
}

function buildTurtleGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.turtle.palette;
  return mergeColoredParts([
    // Hexagonal domed emerald carapace (LifeSim sea_turtle + desert_tortoise DNA)
    { geo: new THREE.CylinderGeometry(0.34, 0.54, 0.28, 6), color: pal.primary, pos: [0, 0.2, 0], scale: [0.95, 1.0, 1.2] },
    // Warm amber scute rim
    { geo: new THREE.CylinderGeometry(0.56, 0.56, 0.08, 6), color: pal.secondary, pos: [0, 0.08, 0], scale: [0.95, 1.0, 1.2] },
    // Head & neck extending forward
    { geo: new THREE.BoxGeometry(0.22, 0.18, 0.34), color: pal.accent, pos: [0, 0.15, 0.72] },
    // Sweeping fore-flippers
    { geo: new THREE.BoxGeometry(0.46, 0.08, 0.22), color: pal.accent, pos: [-0.58, 0.08, 0.26], rot: [0, -0.35, 0] },
    { geo: new THREE.BoxGeometry(0.46, 0.08, 0.22), color: pal.accent, pos: [0.58, 0.08, 0.26], rot: [0, 0.35, 0] },
    // Rear rudder flippers
    { geo: new THREE.BoxGeometry(0.32, 0.07, 0.18), color: pal.primary, pos: [-0.4, 0.06, -0.48], rot: [0, 0.4, 0] },
    { geo: new THREE.BoxGeometry(0.32, 0.07, 0.18), color: pal.primary, pos: [0.4, 0.06, -0.48], rot: [0, -0.4, 0] },
  ]);
}

function buildOtterGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.otter.palette;
  return mergeColoredParts([
    // Sleek elongated chestnut river body
    { geo: new THREE.BoxGeometry(0.52, 0.44, 1.28), color: pal.primary, pos: [0, 0.24, 0] },
    // Warm cream chest & throat
    { geo: new THREE.BoxGeometry(0.42, 0.26, 0.62), color: pal.secondary, pos: [0, 0.15, 0.42] },
    // Rounded otter head
    { geo: new THREE.BoxGeometry(0.44, 0.36, 0.44), color: pal.primary, pos: [0, 0.36, 0.78] },
    // Cream whisker muzzle + dark nose
    { geo: new THREE.BoxGeometry(0.28, 0.16, 0.18), color: pal.secondary, pos: [0, 0.3, 1.02] },
    { geo: new THREE.BoxGeometry(0.1, 0.08, 0.08), color: pal.accent, pos: [0, 0.35, 1.12] },
    // Small rounded ears
    { geo: new THREE.BoxGeometry(0.1, 0.1, 0.08), color: pal.accent, pos: [-0.18, 0.55, 0.72] },
    { geo: new THREE.BoxGeometry(0.1, 0.1, 0.08), color: pal.accent, pos: [0.18, 0.55, 0.72] },
    // Long tapered rudder tail
    { geo: new THREE.ConeGeometry(0.18, 1.05, 5), color: pal.accent, pos: [0, 0.2, -1.08], rot: [-Math.PI / 2, 0, 0] },
    // 4 webbed paws
    { geo: new THREE.BoxGeometry(0.16, 0.18, 0.2), color: pal.accent, pos: [-0.24, 0.08, 0.38] },
    { geo: new THREE.BoxGeometry(0.16, 0.18, 0.2), color: pal.accent, pos: [0.24, 0.08, 0.38] },
    { geo: new THREE.BoxGeometry(0.16, 0.18, 0.22), color: pal.accent, pos: [-0.24, 0.08, -0.38] },
    { geo: new THREE.BoxGeometry(0.16, 0.18, 0.22), color: pal.accent, pos: [0.24, 0.08, -0.38] },
  ]);
}

function updateSpeciesInstances(
  mesh: THREE.InstancedMesh | null,
  entities: WildlifeEntity[],
  radius: number,
  playerX: number,
  playerZ: number,
  viewDistSq: number,
  prevCounts: { [k: string]: number },
  key: string
) {
  if (!mesh) return;
  let visible = 0;

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e.active) continue;

    // Distance cull first (cheapest)
    const dx = e.x - playerX;
    const dz = e.z - playerZ;
    if (dx * dx + dz * dz > viewDistSq) continue;

    // Manual Frustum Culling (AP-7)
    _sphere.center.set(e.x, e.y + radius * 0.5, e.z);
    _sphere.radius = radius * 2.2;
    if (!_frustum.intersectsSphere(_sphere)) continue;

    _dummy.position.set(e.x, e.y, e.z);
    _dummy.rotation.set(e.pitch, e.yaw, e.roll, 'YXZ');
    _dummy.scale.setScalar(e.scale);
    _dummy.updateMatrix();
    mesh.setMatrixAt(visible, _dummy.matrix);
    visible++;
  }

  // Dirty-flag GPU upload (AP-3): skip upload when both previous & current visible counts are 0
  if (visible === 0 && prevCounts[key] === 0) return;

  mesh.count = visible;
  prevCounts[key] = visible;
  mesh.instanceMatrix.needsUpdate = true;
}

export function WildlifeRenderer() {
  const bearRef = useRef<THREE.InstancedMesh>(null);
  const orcaRef = useRef<THREE.InstancedMesh>(null);
  const fishRef = useRef<THREE.InstancedMesh>(null);
  const frogRef = useRef<THREE.InstancedMesh>(null);
  const turtleRef = useRef<THREE.InstancedMesh>(null);
  const otterRef = useRef<THREE.InstancedMesh>(null);
  const splashRef = useRef<THREE.InstancedMesh>(null);

  const lastStampRef = useRef(-1);
  const prevCountsRef = useRef<Record<string, number>>({
    bear: -1,
    orca: -1,
    fish: -1,
    frog: -1,
    turtle: -1,
    otter: -1,
    splash: -1,
  });

  // Pre-allocated splash ring pool (zero GC)
  const splashPoolRef = useRef<SplashRing[]>(
    Array.from({ length: MAX_SPLASH_RINGS }, () => ({
      active: false,
      x: 0,
      y: 0,
      z: 0,
      age: 0,
      maxAge: 0.65,
      maxRadius: 1.5,
    }))
  );

  // Build shared vertex-colored low-poly geometries & material ONCE
  const {
    bearGeo,
    orcaGeo,
    fishGeo,
    frogGeo,
    turtleGeo,
    otterGeo,
    splashGeo,
    wildlifeMat,
    splashMat,
  } = useMemo(() => {
    const sGeo = new THREE.RingGeometry(0.42, 0.62, 12);
    sGeo.rotateX(-Math.PI / 2);
    sGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 5000);

    return {
      bearGeo: buildBearGeometry(),
      orcaGeo: buildOrcaGeometry(),
      fishGeo: buildFishGeometry(),
      frogGeo: buildFrogGeometry(),
      turtleGeo: buildTurtleGeometry(),
      otterGeo: buildOtterGeometry(),
      splashGeo: sGeo,
      wildlifeMat: createMaterial({ vertexColors: true, roughness: 0.75 }),
      splashMat: createMaterial({
        color: '#E0F2FE',
        transparent: true,
        opacity: 0.68,
        side: THREE.DoubleSide,
      }),
    };
  }, []);

  // Dispose geometries & materials cleanly on unmount
  useEffect(() => {
    return () => {
      bearGeo.dispose();
      orcaGeo.dispose();
      fishGeo.dispose();
      frogGeo.dispose();
      turtleGeo.dispose();
      otterGeo.dispose();
      splashGeo.dispose();
      wildlifeMat.dispose();
      splashMat.dispose();
    };
  }, [bearGeo, orcaGeo, fishGeo, frogGeo, turtleGeo, otterGeo, splashGeo, wildlifeMat, splashMat]);

  // Decoupled Fixed-TPS Wildlife Simulation Loop (with AP-6 isUpdating re-entrancy guard)
  useEffect(() => {
    const simConfig = getSimConfig();
    const tickMs = 1000 / simConfig.physicsTPS;
    let isUpdating = false;

    const interval = setInterval(() => {
      const state = useGameStore.getState();
      if (state.gameState !== 'playing') return;
      if (isUpdating) return;
      isUpdating = true;

      try {
        wildlifeEngine.setSimQuality(state.settings.quality.simulation);
        const dt = Math.min(1.0 / simConfig.physicsTPS, 0.05);
        wildlifeEngine.tick(
          state.playerPosition[0],
          state.playerPosition[1],
          state.playerPosition[2],
          dt
        );
        reportWildlifeTickCost(wildlifeEngine.lastTickMs);
      } finally {
        isUpdating = false;
      }
    }, tickMs);

    return () => clearInterval(interval);
  }, []);

  useFrame((state, delta) => {
    const gState = useGameStore.getState();
    if (gState.gameState !== 'playing') return;

    const dt = Math.min(delta, 0.05);
    const playerPos = gState.playerPosition;
    const playerX = playerPos[0];
    const playerZ = playerPos[2];

    // Drain wildlife events into pooled splash rings & distance-attenuated otter hop audio
    const { items: events, count: eventCount } = wildlifeEngine.getEvents();
    const splashPool = splashPoolRef.current;
    for (let i = 0; i < eventCount; i++) {
      const ev = events[i];
      // Spawn pooled splash wake ring
      for (let s = 0; s < MAX_SPLASH_RINGS; s++) {
        const ring = splashPool[s];
        if (!ring.active) {
          ring.active = true;
          ring.x = ev.x;
          ring.y = ev.y + 0.06;
          ring.z = ev.z;
          ring.age = 0;
          ring.maxAge = ev.type === 'orca_breach' ? 1.1 : 0.65;
          ring.maxRadius = ev.type === 'orca_breach' ? 4.2 : (ev.type === 'otter_hop' ? 1.9 : 1.1);
          break;
        }
      }
      // Play softened distance-attenuated river-hop audio for nearby otter hops
      if (ev.type === 'otter_hop') {
        const dx = ev.x - playerX;
        const dz = ev.z - playerZ;
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist < 35) {
          soundEngine.playOtterHop(dist);
        }
      }
    }
    if (eventCount > 0) {
      wildlifeEngine.clearEvents();
    }

    // Extract camera frustum once per frame (AP-7)
    _projScreenMatrix.multiplyMatrices(
      state.camera.projectionMatrix,
      state.camera.matrixWorldInverse
    );
    _frustum.setFromProjectionMatrix(_projScreenMatrix);

    const viewDist = (getRenderConfig().chunkViewDistance + 1.5) * CHUNK_SIZE;
    const viewDistSq = viewDist * viewDist;
    const prevCounts = prevCountsRef.current;

    // Update species matrices when sim stamp changed or camera moved
    const stampChanged = lastStampRef.current !== wildlifeEngine.renderStamp;
    if (stampChanged) {
      lastStampRef.current = wildlifeEngine.renderStamp;
    }

    updateSpeciesInstances(bearRef.current, wildlifeEngine.bears, SPECIES_CONFIGS.bear.radius, playerX, playerZ, viewDistSq, prevCounts, 'bear');
    updateSpeciesInstances(orcaRef.current, wildlifeEngine.orcas, SPECIES_CONFIGS.orca.radius, playerX, playerZ, viewDistSq, prevCounts, 'orca');
    updateSpeciesInstances(fishRef.current, wildlifeEngine.fish, SPECIES_CONFIGS.fish.radius, playerX, playerZ, viewDistSq, prevCounts, 'fish');
    updateSpeciesInstances(frogRef.current, wildlifeEngine.frogs, SPECIES_CONFIGS.frog.radius, playerX, playerZ, viewDistSq, prevCounts, 'frog');
    updateSpeciesInstances(turtleRef.current, wildlifeEngine.turtles, SPECIES_CONFIGS.turtle.radius, playerX, playerZ, viewDistSq, prevCounts, 'turtle');
    updateSpeciesInstances(otterRef.current, wildlifeEngine.otters, SPECIES_CONFIGS.otter.radius, playerX, playerZ, viewDistSq, prevCounts, 'otter');

    // Update splash wake rings
    if (splashRef.current) {
      let visSplash = 0;
      for (let i = 0; i < MAX_SPLASH_RINGS; i++) {
        const ring = splashPool[i];
        if (!ring.active) continue;
        ring.age += dt;
        if (ring.age >= ring.maxAge) {
          ring.active = false;
          continue;
        }
        const t = ring.age / ring.maxAge;
        const scale = 0.3 + t * ring.maxRadius;
        _dummy.position.set(ring.x, ring.y, ring.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(scale, 1, scale);
        _dummy.updateMatrix();
        splashRef.current.setMatrixAt(visSplash, _dummy.matrix);
        visSplash++;
      }

      if (visSplash > 0 || prevCounts.splash !== 0) {
        if (visSplash === 0) {
          splashRef.current.setMatrixAt(0, _hiddenMatrix);
        }
        splashRef.current.count = visSplash;
        prevCounts.splash = visSplash;
        splashRef.current.instanceMatrix.needsUpdate = true;
      }
    }
  });

  return (
    <group>
      <instancedMesh ref={bearRef} args={[bearGeo, wildlifeMat, WILDLIFE_POOL_CAPS.bear]} frustumCulled={false} />
      <instancedMesh ref={orcaRef} args={[orcaGeo, wildlifeMat, WILDLIFE_POOL_CAPS.orca]} frustumCulled={false} />
      <instancedMesh ref={fishRef} args={[fishGeo, wildlifeMat, WILDLIFE_POOL_CAPS.fish]} frustumCulled={false} />
      <instancedMesh ref={frogRef} args={[frogGeo, wildlifeMat, WILDLIFE_POOL_CAPS.frog]} frustumCulled={false} />
      <instancedMesh ref={turtleRef} args={[turtleGeo, wildlifeMat, WILDLIFE_POOL_CAPS.turtle]} frustumCulled={false} />
      <instancedMesh ref={otterRef} args={[otterGeo, wildlifeMat, WILDLIFE_POOL_CAPS.otter]} frustumCulled={false} />
      <instancedMesh ref={splashRef} args={[splashGeo, splashMat, MAX_SPLASH_RINGS]} frustumCulled={false} />
    </group>
  );
}
