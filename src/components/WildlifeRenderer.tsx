import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store';
import { CHUNK_SIZE } from '../utils/terrain';
import { waterEngine } from '../utils/WaterEngine';
import { getSimConfig, getGraphicsConfig, getRenderConfig, createMaterial, updateCachedConfigs } from '../utils/qualityTier';
import { wildlifeEngine, WildlifeEntity } from '../utils/wildlifeEngine';
import { SPECIES_CONFIGS, WILDLIFE_POOL_CAPS, WildlifeSpeciesId } from '../utils/wildlifeConfig';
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
const _up = new THREE.Vector3(0, 1, 0);
const _normal = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();

const MAX_SPLASH_RINGS = 24;

interface SplashRing {
  active: boolean;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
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
    // Blunt, rounded killer-whale melon & snout (truncated cylinder + soft chin underside, no pointy cone!)
    { geo: new THREE.CylinderGeometry(0.54, 0.78, 1.2, 6), color: pal.primary, pos: [0, 0.1, 2.58], rot: [Math.PI / 2, 0, 0], scale: [1.0, 1.0, 0.86] },
    { geo: new THREE.BoxGeometry(0.92, 0.68, 0.52), color: pal.primary, pos: [0, 0.06, 3.16] },
    { geo: new THREE.BoxGeometry(0.84, 0.24, 1.08), color: pal.secondary, pos: [0, -0.34, 2.48] },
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
    // Sleek swept-back low-poly dorsal fin (6 tris, replaces chunky white box)
    { geo: new THREE.ConeGeometry(0.11, 0.24, 3), color: pal.accent, pos: [0, 0.21, -0.02], rot: [-0.55, 0, 0], scale: [0.22, 1.0, 1.1] },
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

function buildGullGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.gull.palette;
  return mergeColoredParts([
    // Sleek white gull body (+Z forward)
    { geo: new THREE.OctahedronGeometry(0.26, 0), color: pal.primary, scale: [0.65, 0.55, 1.9] },
    // Swept slate-gray left & right wings
    { geo: new THREE.BoxGeometry(1.15, 0.06, 0.32), color: pal.secondary, pos: [-0.62, 0.06, 0.02], rot: [0, 0.22, 0.14] },
    { geo: new THREE.BoxGeometry(1.15, 0.06, 0.32), color: pal.secondary, pos: [0.62, 0.06, 0.02], rot: [0, -0.22, -0.14] },
    // Tail fan
    { geo: new THREE.BoxGeometry(0.32, 0.05, 0.26), color: pal.primary, pos: [0, 0.02, -0.52] },
    // Golden beak
    { geo: new THREE.ConeGeometry(0.06, 0.24, 3), color: pal.accent, pos: [0, 0.0, 0.58], rot: [Math.PI / 2, 0, 0] },
  ]);
}

function buildSealGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.seal.palette;
  return mergeColoredParts([
    // Plump speckled harbor seal torso
    { geo: new THREE.OctahedronGeometry(0.46, 0), color: pal.primary, pos: [0, 0.28, 0], scale: [0.9, 0.72, 1.95] },
    // Pale mottled belly
    { geo: new THREE.BoxGeometry(0.55, 0.18, 1.05), color: pal.secondary, pos: [0, 0.14, 0.05] },
    // Rounded seal head & snout
    { geo: new THREE.BoxGeometry(0.38, 0.32, 0.42), color: pal.primary, pos: [0, 0.44, 0.85] },
    { geo: new THREE.BoxGeometry(0.22, 0.16, 0.18), color: pal.accent, pos: [0, 0.38, 1.1] },
    // Side flippers
    { geo: new THREE.BoxGeometry(0.45, 0.08, 0.26), color: pal.accent, pos: [-0.48, 0.12, 0.22], rot: [0, -0.4, -0.18] },
    { geo: new THREE.BoxGeometry(0.45, 0.08, 0.26), color: pal.accent, pos: [0.48, 0.12, 0.22], rot: [0, 0.4, 0.18] },
    // Rear tail flippers
    { geo: new THREE.BoxGeometry(0.46, 0.08, 0.34), color: pal.accent, pos: [0, 0.16, -0.98] },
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
  mesh.visible = visible > 0;
  prevCounts[key] = visible;
  if (visible > 0) {
    mesh.instanceMatrix.needsUpdate = true;
  }
}

function buildGoatGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.goat.palette;
  return mergeColoredParts([
    { geo: new THREE.BoxGeometry(0.58, 0.56, 1.05), color: pal.primary, pos: [0, 0.72, 0] },
    { geo: new THREE.BoxGeometry(0.36, 0.36, 0.44), color: pal.secondary, pos: [0, 1.06, 0.62] },
    // Curved dark horns
    { geo: new THREE.ConeGeometry(0.06, 0.36, 4), color: pal.accent, pos: [-0.12, 1.34, 0.56], rot: [-0.45, 0, -0.15] },
    { geo: new THREE.ConeGeometry(0.06, 0.36, 4), color: pal.accent, pos: [0.12, 1.34, 0.56], rot: [-0.45, 0, 0.15] },
    // 4 nimble legs
    { geo: new THREE.BoxGeometry(0.14, 0.54, 0.14), color: pal.accent, pos: [-0.2, 0.27, 0.36] },
    { geo: new THREE.BoxGeometry(0.14, 0.54, 0.14), color: pal.accent, pos: [0.2, 0.27, 0.36] },
    { geo: new THREE.BoxGeometry(0.14, 0.54, 0.14), color: pal.accent, pos: [-0.2, 0.27, -0.36] },
    { geo: new THREE.BoxGeometry(0.14, 0.54, 0.14), color: pal.accent, pos: [0.2, 0.27, -0.36] },
  ]);
}

function buildDipperGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.dipper.palette;
  return mergeColoredParts([
    { geo: new THREE.DodecahedronGeometry(0.18, 0), color: pal.primary, pos: [0, 0.18, 0], scale: [0.85, 0.85, 1.3] },
    { geo: new THREE.BoxGeometry(0.14, 0.1, 0.16), color: pal.secondary, pos: [0, 0.14, 0.12] },
    { geo: new THREE.ConeGeometry(0.04, 0.14, 4), color: pal.accent, pos: [0, 0.2, 0.28], rot: [Math.PI / 2, 0, 0] },
    { geo: new THREE.BoxGeometry(0.1, 0.05, 0.16), color: pal.accent, pos: [0, 0.24, -0.22], rot: [0.45, 0, 0] },
  ]);
}

function buildSalmonGeometry(): THREE.BufferGeometry {
  // Authentic spawning sockeye/coho Pacific salmon: tapered fusiform body,
  // smooth silver-cream ventral flank, olive-teal head w/ kype jaw, eyes, dorsal/pectoral/adipose fins & forked caudal tail.
  const bodyColor = '#cf4d3f';   // warm spawning vermilion-coral
  const bellyColor = '#e6ddd0';  // soft silver-cream underside
  const headColor = '#285249';   // deep olive-teal head/back
  const finColor = '#9b3e33';    // dusty rose-crimson fins
  const eyeColor = '#0f172a';
  return mergeColoredParts([
    // Main fusiform torso (tapered cylinder-like low-poly profile, no overhanging seam)
    { geo: new THREE.CylinderGeometry(0.16, 0.14, 0.62, 6), color: bodyColor, pos: [0, 0.01, -0.02], rot: [Math.PI / 2, 0, 0], scale: [0.68, 1.0, 1.32] },
    // Rear peduncle taper into tail
    { geo: new THREE.CylinderGeometry(0.06, 0.14, 0.34, 6), color: bodyColor, pos: [0, 0.0, -0.48], rot: [Math.PI / 2, 0, 0], scale: [0.58, 1.0, 1.08] },
    // Smooth integrated ventral belly keel (no blocky brick corners)
    { geo: new THREE.CylinderGeometry(0.11, 0.09, 0.56, 5), color: bellyColor, pos: [0, -0.09, -0.02], rot: [Math.PI / 2, 0, 0], scale: [0.68, 1.0, 0.82] },
    // Olive-teal dorsal ridge
    { geo: new THREE.CylinderGeometry(0.10, 0.09, 0.56, 5), color: headColor, pos: [0, 0.12, 0.02], rot: [Math.PI / 2, 0, 0], scale: [0.62, 1.0, 0.72] },
    // Flush rounded olive-teal head & slight hooked kype snout
    { geo: new THREE.CylinderGeometry(0.11, 0.16, 0.30, 6), color: headColor, pos: [0, 0.01, 0.42], rot: [Math.PI / 2, 0, 0], scale: [0.68, 1.0, 1.18] },
    { geo: new THREE.BoxGeometry(0.09, 0.06, 0.12), color: headColor, pos: [0, -0.03, 0.58], rot: [0.35, 0, 0] },
    // Recessed dark bead eyes with subtle pale rim
    { geo: new THREE.BoxGeometry(0.03, 0.055, 0.055), color: '#f1f5f9', pos: [-0.088, 0.05, 0.44] },
    { geo: new THREE.BoxGeometry(0.03, 0.055, 0.055), color: '#f1f5f9', pos: [0.088, 0.05, 0.44] },
    { geo: new THREE.BoxGeometry(0.035, 0.032, 0.032), color: eyeColor, pos: [-0.096, 0.05, 0.446] },
    { geo: new THREE.BoxGeometry(0.035, 0.032, 0.032), color: eyeColor, pos: [0.096, 0.05, 0.446] },
    // Swept dorsal fin + tiny adipose fin
    { geo: new THREE.ConeGeometry(0.11, 0.24, 3), color: finColor, pos: [0, 0.23, 0.02], rot: [-0.55, 0, 0], scale: [0.22, 1.0, 1.15] },
    { geo: new THREE.ConeGeometry(0.045, 0.09, 3), color: headColor, pos: [0, 0.14, -0.34], rot: [-0.6, 0, 0], scale: [0.25, 1.0, 0.9] },
    // Angled pectoral fins (left & right)
    { geo: new THREE.BoxGeometry(0.18, 0.022, 0.09), color: finColor, pos: [-0.14, -0.08, 0.18], rot: [0.15, 0.48, -0.35] },
    { geo: new THREE.BoxGeometry(0.18, 0.022, 0.09), color: finColor, pos: [0.14, -0.08, 0.18], rot: [0.15, -0.48, 0.35] },
    // Forked caudal tail (upper & lower swept lobes)
    { geo: new THREE.BoxGeometry(0.032, 0.19, 0.24), color: headColor, pos: [0, 0.09, -0.73], rot: [0.42, 0, 0] },
    { geo: new THREE.BoxGeometry(0.032, 0.19, 0.24), color: headColor, pos: [0, -0.09, -0.73], rot: [-0.42, 0, 0] },
  ]);
}

function buildHeronGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.heron.palette;
  return mergeColoredParts([
    // Tall stilt legs
    { geo: new THREE.CylinderGeometry(0.035, 0.03, 0.95, 5), color: pal.accent, pos: [-0.12, 0.48, 0] },
    { geo: new THREE.CylinderGeometry(0.035, 0.03, 0.95, 5), color: pal.accent, pos: [0.12, 0.48, 0] },
    // Slate-blue body
    { geo: new THREE.BoxGeometry(0.42, 0.38, 0.86), color: pal.primary, pos: [0, 1.08, -0.04], rot: [-0.15, 0, 0] },
    // S-curved white neck & crown
    { geo: new THREE.CylinderGeometry(0.08, 0.11, 0.68, 5), color: pal.secondary, pos: [0, 1.48, 0.32], rot: [0.22, 0, 0] },
    { geo: new THREE.BoxGeometry(0.18, 0.16, 0.24), color: pal.secondary, pos: [0, 1.82, 0.44] },
    // Long golden dagger bill
    { geo: new THREE.ConeGeometry(0.05, 0.44, 4), color: pal.accent, pos: [0, 1.8, 0.74], rot: [Math.PI / 2, 0, 0] },
  ]);
}

function buildDuckGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.duck.palette;
  return mergeColoredParts([
    { geo: new THREE.BoxGeometry(0.38, 0.28, 0.64), color: pal.primary, pos: [0, 0.16, 0] },
    // Emerald head
    { geo: new THREE.BoxGeometry(0.22, 0.22, 0.24), color: pal.secondary, pos: [0, 0.36, 0.28] },
    // Golden bill
    { geo: new THREE.BoxGeometry(0.12, 0.07, 0.18), color: pal.accent, pos: [0, 0.32, 0.46] },
    // Tail tuft
    { geo: new THREE.ConeGeometry(0.12, 0.22, 4), color: pal.primary, pos: [0, 0.24, -0.38], rot: [-0.6, 0, 0] },
  ]);
}

function buildEagleGeometry(): THREE.BufferGeometry {
  const pal = SPECIES_CONFIGS.eagle.palette;
  return mergeColoredParts([
    // Chocolate-brown body
    { geo: new THREE.BoxGeometry(0.5, 0.42, 1.35), color: pal.primary, pos: [0, 0, 0] },
    // Iconic snowy white head & tail fan
    { geo: new THREE.BoxGeometry(0.36, 0.34, 0.42), color: pal.secondary, pos: [0, 0.08, 0.82] },
    { geo: new THREE.BoxGeometry(0.56, 0.08, 0.48), color: pal.secondary, pos: [0, 0.02, -0.88] },
    // Hooked golden beak
    { geo: new THREE.ConeGeometry(0.09, 0.24, 4), color: pal.accent, pos: [0, 0.04, 1.12], rot: [Math.PI / 2 + 0.25, 0, 0] },
    // Broad soaring wingspan
    { geo: new THREE.BoxGeometry(3.4, 0.1, 0.72), color: pal.primary, pos: [0, 0.08, 0.06] },
  ]);
}

function buildWoodpeckerGeometry(): THREE.BufferGeometry {
  // Pileated-inspired woodpecker: rich slate-charcoal cling torso, warm ivory neck/cheek stripes,
  // sculpted swept-back crimson crest, sharp dark chisel beak, bead eyes, folded barred wings,
  // stiff wedged prop tail & perched feet.
  const bodyDark = '#242c38';    // rich slate-charcoal (catches light)
  const wingLight = '#e6e2d8';   // warm ivory shoulder/cheek accent
  const crestRed = '#c92a2a';    // sculpted warm crimson
  const beakDark = '#3f4754';
  const footColor = '#333b48';
  return mergeColoredParts([
    // Tapered upright-clinging torso (tilted ~28°)
    { geo: new THREE.CylinderGeometry(0.095, 0.125, 0.32, 6), color: bodyDark, pos: [0, 0.05, -0.02], rot: [0.42, 0, 0], scale: [0.95, 1.0, 0.9] },
    // Warm ivory breast & throat patch
    { geo: new THREE.CylinderGeometry(0.068, 0.088, 0.22, 5), color: wingLight, pos: [0, 0.06, 0.055], rot: [0.42, 0, 0], scale: [0.85, 1.0, 0.62] },
    // Distinct smaller rounded head
    { geo: new THREE.DodecahedronGeometry(0.095, 0), color: bodyDark, pos: [0, 0.26, 0.06], scale: [0.92, 0.88, 1.08] },
    // Crisp warm ivory cheek stripes (left & right, NOT a wrap-around visor)
    { geo: new THREE.BoxGeometry(0.026, 0.042, 0.14), color: wingLight, pos: [-0.082, 0.245, 0.075], rot: [-0.15, 0.08, 0] },
    { geo: new THREE.BoxGeometry(0.026, 0.042, 0.14), color: wingLight, pos: [0.082, 0.245, 0.075], rot: [-0.15, -0.08, 0] },
    // Small dark bead eyes
    { geo: new THREE.BoxGeometry(0.022, 0.026, 0.026), color: '#090d16', pos: [-0.084, 0.275, 0.11] },
    { geo: new THREE.BoxGeometry(0.022, 0.026, 0.026), color: '#090d16', pos: [0.084, 0.275, 0.11] },
    // Sculpted swept-back crimson crest (2 stepped low facets trailing backward)
    { geo: new THREE.BoxGeometry(0.062, 0.055, 0.14), color: crestRed, pos: [0, 0.34, 0.03], rot: [-0.28, 0, 0] },
    { geo: new THREE.ConeGeometry(0.042, 0.14, 4), color: crestRed, pos: [0, 0.355, -0.05], rot: [-1.18, 0, 0], scale: [0.72, 1.0, 0.85] },
    // Sharp dark chisel beak centered cleanly on face
    { geo: new THREE.ConeGeometry(0.028, 0.18, 4), color: beakDark, pos: [0, 0.252, 0.21], rot: [Math.PI / 2, 0, 0] },
    // Folded dark wings with crisp ivory shoulder bars
    { geo: new THREE.BoxGeometry(0.048, 0.26, 0.13), color: bodyDark, pos: [-0.115, 0.07, -0.05], rot: [0.46, -0.1, 0.14] },
    { geo: new THREE.BoxGeometry(0.048, 0.26, 0.13), color: bodyDark, pos: [0.115, 0.07, -0.05], rot: [0.46, 0.1, -0.14] },
    { geo: new THREE.BoxGeometry(0.054, 0.075, 0.10), color: wingLight, pos: [-0.118, 0.12, -0.015], rot: [0.46, -0.1, 0.14] },
    { geo: new THREE.BoxGeometry(0.054, 0.075, 0.10), color: wingLight, pos: [0.118, 0.12, -0.015], rot: [0.46, 0.1, -0.14] },
    // Stiff wedged prop tail angled down behind torso
    { geo: new THREE.ConeGeometry(0.068, 0.24, 4), color: bodyDark, pos: [0, -0.15, -0.15], rot: [-2.68, 0, 0], scale: [1.05, 1.0, 0.34] },
    // Perched feet tucked under torso
    { geo: new THREE.BoxGeometry(0.032, 0.05, 0.075), color: footColor, pos: [-0.055, -0.11, 0.035] },
    { geo: new THREE.BoxGeometry(0.032, 0.05, 0.075), color: footColor, pos: [0.055, -0.11, 0.035] },
  ]);
}

function buildInsectGeometry(): THREE.BufferGeometry {
  // Pacific Northwest Dragonfly: distinct faceted head w/ large amber-dark eyes,
  // rounded teal-emerald thorax, slim banded tapered abdomen, 4 swept teardrop wings
  // attached cleanly at thorax sides in a shallow V dihedral (zero body clipping), & tucked legs.
  const thoraxCol = '#0f766e';   // deep iridescent teal
  const abdomenCol = '#14b8a6';  // bright emerald-cyan abdomen
  const bandCol = '#0d4f4a';     // dark segment bands
  const headCol = '#134e4a';
  const eyeCol = '#f59e0b';      // jewel amber compound eyes
  const wingCol = '#bae6fd';     // airy ice-blue gossamer wings
  return mergeColoredParts([
    // Head + prominent compound eyes
    { geo: new THREE.DodecahedronGeometry(0.042, 0), color: headCol, pos: [0, 0.02, 0.145] },
    { geo: new THREE.DodecahedronGeometry(0.025, 0), color: eyeCol, pos: [-0.034, 0.028, 0.16] },
    { geo: new THREE.DodecahedronGeometry(0.025, 0), color: eyeCol, pos: [0.034, 0.028, 0.16] },
    // Rounded sculpted thorax
    { geo: new THREE.DodecahedronGeometry(0.058, 0), color: thoraxCol, pos: [0, 0.025, 0.06], scale: [0.88, 0.92, 1.25] },
    // Slender segmented tapered abdomen (3 segments + dark bands)
    { geo: new THREE.CylinderGeometry(0.024, 0.028, 0.11, 5), color: abdomenCol, pos: [0, 0.018, -0.05], rot: [Math.PI / 2, 0, 0] },
    { geo: new THREE.CylinderGeometry(0.022, 0.024, 0.10, 5), color: bandCol, pos: [0, 0.012, -0.14], rot: [Math.PI / 2 + 0.04, 0, 0] },
    { geo: new THREE.CylinderGeometry(0.014, 0.021, 0.11, 5), color: abdomenCol, pos: [0, 0.005, -0.235], rot: [Math.PI / 2 + 0.07, 0, 0] },
    // Forewings (wider, swept slightly forward, attached cleanly at thorax sides)
    { geo: new THREE.BoxGeometry(0.24, 0.01, 0.056), color: wingCol, pos: [-0.155, 0.062, 0.085], rot: [0.06, -0.14, 0.22] },
    { geo: new THREE.BoxGeometry(0.24, 0.01, 0.056), color: wingCol, pos: [0.155, 0.062, 0.085], rot: [0.06, 0.14, -0.22] },
    // Hindwings (slightly shorter, swept gently back, shallow dihedral)
    { geo: new THREE.BoxGeometry(0.21, 0.01, 0.048), color: '#e0f2fe', pos: [-0.14, 0.048, 0.02], rot: [-0.04, 0.2, 0.12] },
    { geo: new THREE.BoxGeometry(0.21, 0.01, 0.048), color: '#e0f2fe', pos: [0.14, 0.048, 0.02], rot: [-0.04, -0.2, -0.12] },
    // Tucked delicate legs under thorax
    { geo: new THREE.BoxGeometry(0.012, 0.048, 0.012), color: bandCol, pos: [-0.032, -0.028, 0.085], rot: [0.45, 0, 0.25] },
    { geo: new THREE.BoxGeometry(0.012, 0.048, 0.012), color: bandCol, pos: [0.032, -0.028, 0.085], rot: [0.45, 0, -0.25] },
    { geo: new THREE.BoxGeometry(0.012, 0.048, 0.012), color: bandCol, pos: [-0.03, -0.026, 0.035], rot: [0.55, 0, 0.28] },
    { geo: new THREE.BoxGeometry(0.012, 0.048, 0.012), color: bandCol, pos: [0.03, -0.026, 0.035], rot: [0.55, 0, -0.28] },
  ]);
}

/**
 * Playable Beaver hero geometry (exact proportions from src/components/Beaver.tsx,
 * rotated to canonical +Z forward so all Bestiary Studio models share one heading).
 */
export function buildBeaverGeometry(): THREE.BufferGeometry {
  const geo = mergeColoredParts([
    // Body
    { geo: new THREE.BoxGeometry(1.2, 1.1, 1.6), color: '#8B4513', pos: [0, 0.55, 0] },
    // Head base (offset [0, 0.6, -0.8] relative to body center)
    { geo: new THREE.BoxGeometry(0.9, 0.9, 0.9), color: '#A0522D', pos: [0, 1.15, -0.8] },
    // Ears
    { geo: new THREE.SphereGeometry(0.2, 8, 8), color: '#5C4033', pos: [-0.4, 1.6, -0.8] },
    { geo: new THREE.SphereGeometry(0.2, 8, 8), color: '#5C4033', pos: [0.4, 1.6, -0.8] },
    // Eyes
    { geo: new THREE.SphereGeometry(0.08, 8, 8), color: '#111827', pos: [-0.25, 1.35, -1.25] },
    { geo: new THREE.SphereGeometry(0.08, 8, 8), color: '#111827', pos: [0.25, 1.35, -1.25] },
    // Snout / nose
    { geo: new THREE.BoxGeometry(0.4, 0.3, 0.2), color: '#3E2723', pos: [0, 1.15, -1.3] },
    // Iconic buck teeth
    { geo: new THREE.BoxGeometry(0.12, 0.25, 0.05), color: '#FFFFFF', pos: [-0.08, 0.95, -1.35] },
    { geo: new THREE.BoxGeometry(0.12, 0.25, 0.05), color: '#FFFFFF', pos: [0.08, 0.95, -1.35] },
    // Front paws / arms
    { geo: new THREE.BoxGeometry(0.2, 0.5, 0.2), color: '#5C4033', pos: [-0.65, 0.25, -0.5] },
    { geo: new THREE.BoxGeometry(0.2, 0.5, 0.2), color: '#5C4033', pos: [0.65, 0.25, -0.5] },
    // Flat paddle tail (angled slightly down behind body)
    { geo: new THREE.CylinderGeometry(0.5, 0.5, 1.2, 16), color: '#2F4F4F', pos: [0, 0.22, 1.38], rot: [Math.PI / 2 - 0.2, 0, 0], scale: [1, 1, 0.15] },
  ]);
  geo.rotateY(Math.PI);
  return geo;
}

/**
 * Exhaustive geometry builder registry keyed by WildlifeSpeciesId.
 * Adding a new species to WildlifeSpeciesId automatically requires registering
 * its geometry builder here, keeping both the live game and Bestiary Studio in sync.
 */
export const WILDLIFE_GEOMETRY_BUILDERS: Record<WildlifeSpeciesId, () => THREE.BufferGeometry> = {
  bear: buildBearGeometry,
  orca: buildOrcaGeometry,
  fish: buildFishGeometry,
  frog: buildFrogGeometry,
  turtle: buildTurtleGeometry,
  otter: buildOtterGeometry,
  gull: buildGullGeometry,
  seal: buildSealGeometry,
  goat: buildGoatGeometry,
  dipper: buildDipperGeometry,
  salmon: buildSalmonGeometry,
  heron: buildHeronGeometry,
  duck: buildDuckGeometry,
  eagle: buildEagleGeometry,
  woodpecker: buildWoodpeckerGeometry,
  insect: buildInsectGeometry,
};

export function WildlifeRenderer() {
  const bearRef = useRef<THREE.InstancedMesh>(null);
  const orcaRef = useRef<THREE.InstancedMesh>(null);
  const fishRef = useRef<THREE.InstancedMesh>(null);
  const frogRef = useRef<THREE.InstancedMesh>(null);
  const turtleRef = useRef<THREE.InstancedMesh>(null);
  const otterRef = useRef<THREE.InstancedMesh>(null);
  const gullRef = useRef<THREE.InstancedMesh>(null);
  const sealRef = useRef<THREE.InstancedMesh>(null);
  const goatRef = useRef<THREE.InstancedMesh>(null);
  const dipperRef = useRef<THREE.InstancedMesh>(null);
  const salmonRef = useRef<THREE.InstancedMesh>(null);
  const heronRef = useRef<THREE.InstancedMesh>(null);
  const duckRef = useRef<THREE.InstancedMesh>(null);
  const eagleRef = useRef<THREE.InstancedMesh>(null);
  const woodpeckerRef = useRef<THREE.InstancedMesh>(null);
  const insectRef = useRef<THREE.InstancedMesh>(null);
  const splashRef = useRef<THREE.InstancedMesh>(null);

  const simQuality = useGameStore(state => state.settings.quality.simulation);
  const lastStampRef = useRef(-1);
  const lastCamPosRef = useRef(new THREE.Vector3(Infinity, Infinity, Infinity));
  const lastCamQuatRef = useRef(new THREE.Quaternion(0, 0, 0, 1));
  const mountedRef = useRef(true);
  const prevCountsRef = useRef<Record<string, number>>({
    bear: -1,
    orca: -1,
    fish: -1,
    frog: -1,
    turtle: -1,
    otter: -1,
    gull: -1,
    seal: -1,
    goat: -1,
    dipper: -1,
    salmon: -1,
    heron: -1,
    duck: -1,
    eagle: -1,
    woodpecker: -1,
    insect: -1,
    splash: -1,
  });

  // Pre-allocated splash ring pool (zero GC)
  const splashPoolRef = useRef<SplashRing[]>(
    Array.from({ length: MAX_SPLASH_RINGS }, () => ({
      active: false,
      x: 0,
      y: 0,
      z: 0,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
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
    gullGeo,
    sealGeo,
    goatGeo,
    dipperGeo,
    salmonGeo,
    heronGeo,
    duckGeo,
    eagleGeo,
    woodpeckerGeo,
    insectGeo,
    splashGeo,
    wildlifeMat,
    insectMat,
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
      gullGeo: buildGullGeometry(),
      sealGeo: buildSealGeometry(),
      goatGeo: buildGoatGeometry(),
      dipperGeo: buildDipperGeometry(),
      salmonGeo: buildSalmonGeometry(),
      heronGeo: buildHeronGeometry(),
      duckGeo: buildDuckGeometry(),
      eagleGeo: buildEagleGeometry(),
      woodpeckerGeo: buildWoodpeckerGeometry(),
      insectGeo: buildInsectGeometry(),
      splashGeo: sGeo,
      wildlifeMat: createMaterial(
        getGraphicsConfig().usePhysicalWaterMat
          ? { vertexColors: true, roughness: 0.75 }
          : { vertexColors: true }
      ),
      // Unlit basic material so dusk/night fireflies glow warmly against dark wetlands!
      insectMat: new THREE.MeshBasicMaterial({
        vertexColors: true,
        color: '#ffffff',
      }),
      splashMat: createMaterial({
        color: '#E0F2FE',
        transparent: true,
        opacity: 0.55,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        side: THREE.FrontSide,
      }),
    };
  }, []);

  // Initialize all InstancedMesh counts to 0 and hidden immediately on mount to prevent origin flash
  useLayoutEffect(() => {
    const meshes = [
      bearRef.current,
      orcaRef.current,
      fishRef.current,
      frogRef.current,
      turtleRef.current,
      otterRef.current,
      gullRef.current,
      sealRef.current,
      goatRef.current,
      dipperRef.current,
      salmonRef.current,
      heronRef.current,
      duckRef.current,
      eagleRef.current,
      woodpeckerRef.current,
      insectRef.current,
      splashRef.current,
    ];
    for (let i = 0; i < meshes.length; i++) {
      if (meshes[i]) {
        meshes[i]!.count = 0;
        meshes[i]!.visible = false;
      }
    }
  }, []);

  // StrictMode-safe disposal: only dispose GPU buffers on true unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueMicrotask(() => {
        if (!mountedRef.current) {
          bearGeo.dispose();
          orcaGeo.dispose();
          fishGeo.dispose();
          frogGeo.dispose();
          turtleGeo.dispose();
          otterGeo.dispose();
          gullGeo.dispose();
          sealGeo.dispose();
          goatGeo.dispose();
          dipperGeo.dispose();
          salmonGeo.dispose();
          heronGeo.dispose();
          duckGeo.dispose();
          eagleGeo.dispose();
          woodpeckerGeo.dispose();
          insectGeo.dispose();
          splashGeo.dispose();
          wildlifeMat.dispose();
          insectMat.dispose();
          splashMat.dispose();
        }
      });
    };
  }, [
    bearGeo,
    orcaGeo,
    fishGeo,
    frogGeo,
    turtleGeo,
    otterGeo,
    gullGeo,
    sealGeo,
    goatGeo,
    dipperGeo,
    salmonGeo,
    heronGeo,
    duckGeo,
    eagleGeo,
    woodpeckerGeo,
    insectGeo,
    splashGeo,
    wildlifeMat,
    insectMat,
    splashMat,
  ]);

  // Decoupled Fixed-TPS Wildlife Simulation Loop (15 TPS on Low/Med to avoid WaterRenderer 30 TPS collisions on Android)
  useEffect(() => {
    updateCachedConfigs(useGameStore.getState().settings.quality);
    const wildlifeTPS = simQuality === 'high' ? 30 : 15;
    const tickMs = 1000 / wildlifeTPS;
    let isUpdating = false;
    wildlifeEngine.setSimQuality(simQuality);

    let interval: ReturnType<typeof setInterval> | null = null;
    // Stagger interval start by 16ms so wildlife ticks don't collide with WaterRenderer's tick frame
    const staggerTimer = setTimeout(() => {
      interval = setInterval(() => {
        const state = useGameStore.getState();
        if (state.gameState !== 'playing' && state.gameState !== 'report' && state.gameState !== 'bird_ride') return;
        if (isUpdating) return;
        isUpdating = true;

        try {
          wildlifeEngine.setSimQuality(state.settings.quality.simulation);
          wildlifeEngine.setTimeOfDay(state.timeOfDay);
          const dt = Math.min(1.0 / wildlifeTPS, 0.05);
          const focusPos = (state.gameState === 'bird_ride' && state.birdFocusPosition)
            ? state.birdFocusPosition
            : state.playerPosition;
          wildlifeEngine.tick(
            focusPos[0],
            focusPos[1],
            focusPos[2],
            dt
          );
          reportWildlifeTickCost(wildlifeEngine.lastTickMs);
        } finally {
          isUpdating = false;
        }
      }, tickMs);
    }, 16);

    return () => {
      clearTimeout(staggerTimer);
      if (interval !== null) clearInterval(interval);
    };
  }, [simQuality]);

  useFrame((state, delta) => {
    const gState = useGameStore.getState();
    if (
      (gState.gameState !== 'playing' && gState.gameState !== 'report' && gState.gameState !== 'bird_ride') ||
      !state.camera ||
      !gState.playerPosition
    ) return;

    const dt = Math.min(delta, 0.05);
    const focusPos = (gState.gameState === 'bird_ride' && gState.birdFocusPosition)
      ? gState.birdFocusPosition
      : gState.playerPosition;
    const playerX = focusPos[0];
    const playerZ = focusPos[2];

    // Shift insect material tint smoothly between daytime cyan dragonflies and dusk/night golden fireflies
    const dusk = gState.timeOfDay >= 0.72 || gState.timeOfDay < 0.04;
    if (dusk) {
      const pulse = 0.8 + Math.sin(state.clock.elapsedTime * 5.0) * 0.2;
      insectMat.color.setRGB(1.0 * pulse, 0.94 * pulse, 0.35 * pulse);
    } else {
      insectMat.color.setRGB(0.75, 0.96, 1.0);
    }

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
          // Sample live water surface & slope normal ONCE on spawn (avoids 5x/ring/frame at 60Hz!)
          const liveSurf = waterEngine.getSurfaceHeight(ev.x, ev.z);
          // Anchor at RenderY + 0.02 (strictly below lilypads at surfaceH so lilypads occlude rings)
          ring.y = (liveSurf > -50 ? liveSurf : ev.y) - 0.08;
          ring.z = ev.z;
          const hL = waterEngine.getSurfaceHeight(ev.x - 1, ev.z);
          const hR = waterEngine.getSurfaceHeight(ev.x + 1, ev.z);
          const hD = waterEngine.getSurfaceHeight(ev.x, ev.z - 1);
          const hU = waterEngine.getSurfaceHeight(ev.x, ev.z + 1);
          if (liveSurf > -50 && hL > -50 && hR > -50 && hD > -50 && hU > -50) {
            const sx = Math.max(-0.5, Math.min(0.5, (hL - hR) * 0.5));
            const sz = Math.max(-0.5, Math.min(0.5, (hD - hU) * 0.5));
            _normal.set(sx, 1, sz).normalize();
            _quat.setFromUnitVectors(_up, _normal);
          } else {
            _quat.identity();
          }
          ring.qx = _quat.x;
          ring.qy = _quat.y;
          ring.qz = _quat.z;
          ring.qw = _quat.w;
          ring.age = 0;
          ring.maxAge = ev.type === 'orca_breach' ? 1.1 : 0.65;
          ring.maxRadius = ev.type === 'orca_breach' ? 4.2 : (ev.type === 'otter_hop' || ev.type === 'salmon_leap' || ev.type === 'eagle_stoop' ? 1.9 : 1.1);
          break;
        }
      }
      // Play softened distance-attenuated river-hop audio for nearby otter hops or salmon dam leaps
      if (ev.type === 'otter_hop' || ev.type === 'salmon_leap') {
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

    // Clamp viewDist to fogFar + 12 so Android default (fogFar=50m) culls at 62m instead of 140m
    const viewDist = Math.min(
      (getRenderConfig().chunkViewDistance + 1.5) * CHUNK_SIZE,
      getGraphicsConfig().fogFar + 12
    );
    const viewDistSq = viewDist * viewDist;
    const prevCounts = prevCountsRef.current;

    // Dirty-flag GPU upload (AP-3): rebuild only when sim ticked or camera moved >= 0.5m / rotated >= 2.5 deg
    const stampChanged = lastStampRef.current !== wildlifeEngine.renderStamp;
    const camPos = state.camera.position;
    const camQuat = state.camera.quaternion;
    const cameraMoved =
      lastCamPosRef.current.distanceToSquared(camPos) > 0.25 ||
      Math.abs(lastCamQuatRef.current.dot(camQuat)) < 0.999;

    if (stampChanged || cameraMoved) {
      lastStampRef.current = wildlifeEngine.renderStamp;
      lastCamPosRef.current.copy(camPos);
      lastCamQuatRef.current.copy(camQuat);

      updateSpeciesInstances(bearRef.current, wildlifeEngine.bears, SPECIES_CONFIGS.bear.radius, playerX, playerZ, viewDistSq, prevCounts, 'bear');
      updateSpeciesInstances(orcaRef.current, wildlifeEngine.orcas, SPECIES_CONFIGS.orca.radius, playerX, playerZ, viewDistSq, prevCounts, 'orca');
      updateSpeciesInstances(fishRef.current, wildlifeEngine.fish, SPECIES_CONFIGS.fish.radius, playerX, playerZ, viewDistSq, prevCounts, 'fish');
      updateSpeciesInstances(frogRef.current, wildlifeEngine.frogs, SPECIES_CONFIGS.frog.radius, playerX, playerZ, viewDistSq, prevCounts, 'frog');
      updateSpeciesInstances(turtleRef.current, wildlifeEngine.turtles, SPECIES_CONFIGS.turtle.radius, playerX, playerZ, viewDistSq, prevCounts, 'turtle');
      updateSpeciesInstances(otterRef.current, wildlifeEngine.otters, SPECIES_CONFIGS.otter.radius, playerX, playerZ, viewDistSq, prevCounts, 'otter');
      updateSpeciesInstances(gullRef.current, wildlifeEngine.gulls, SPECIES_CONFIGS.gull.radius, playerX, playerZ, viewDistSq, prevCounts, 'gull');
      updateSpeciesInstances(sealRef.current, wildlifeEngine.seals, SPECIES_CONFIGS.seal.radius, playerX, playerZ, viewDistSq, prevCounts, 'seal');
      updateSpeciesInstances(goatRef.current, wildlifeEngine.goats, SPECIES_CONFIGS.goat.radius, playerX, playerZ, viewDistSq, prevCounts, 'goat');
      updateSpeciesInstances(dipperRef.current, wildlifeEngine.dippers, SPECIES_CONFIGS.dipper.radius, playerX, playerZ, viewDistSq, prevCounts, 'dipper');
      updateSpeciesInstances(salmonRef.current, wildlifeEngine.salmon, SPECIES_CONFIGS.salmon.radius, playerX, playerZ, viewDistSq, prevCounts, 'salmon');
      updateSpeciesInstances(heronRef.current, wildlifeEngine.herons, SPECIES_CONFIGS.heron.radius, playerX, playerZ, viewDistSq, prevCounts, 'heron');
      updateSpeciesInstances(duckRef.current, wildlifeEngine.ducks, SPECIES_CONFIGS.duck.radius, playerX, playerZ, viewDistSq, prevCounts, 'duck');
      updateSpeciesInstances(eagleRef.current, wildlifeEngine.eagles, SPECIES_CONFIGS.eagle.radius, playerX, playerZ, viewDistSq, prevCounts, 'eagle');
      updateSpeciesInstances(woodpeckerRef.current, wildlifeEngine.woodpeckers, SPECIES_CONFIGS.woodpecker.radius, playerX, playerZ, viewDistSq, prevCounts, 'woodpecker');
      updateSpeciesInstances(insectRef.current, wildlifeEngine.insects, SPECIES_CONFIGS.insect.radius, playerX, playerZ, viewDistSq, prevCounts, 'insect');
    }

    // Update splash wake rings (distance + frustum culled BEFORE matrix work, cached spawn normal)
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
        const dx = ring.x - playerX;
        const dz = ring.z - playerZ;
        if (dx * dx + dz * dz > viewDistSq) continue;

        const t = ring.age / ring.maxAge;
        // Expand rapidly then smoothly taper down in final 25% so rings never pop abruptly
        const fadeTaper = t > 0.75 ? Math.max(0.05, (1.0 - t) * 4.0) : 1.0;
        const scale = (0.3 + t * ring.maxRadius) * fadeTaper;

        _sphere.center.set(ring.x, ring.y, ring.z);
        _sphere.radius = scale * 1.2;
        if (!_frustum.intersectsSphere(_sphere)) continue;

        _dummy.position.set(ring.x, ring.y, ring.z);
        _dummy.quaternion.set(ring.qx, ring.qy, ring.qz, ring.qw);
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
        splashRef.current.visible = visSplash > 0;
        prevCounts.splash = visSplash;
        if (visSplash > 0) {
          splashRef.current.instanceMatrix.needsUpdate = true;
        }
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
      <instancedMesh ref={gullRef} args={[gullGeo, wildlifeMat, WILDLIFE_POOL_CAPS.gull]} frustumCulled={false} />
      <instancedMesh ref={sealRef} args={[sealGeo, wildlifeMat, WILDLIFE_POOL_CAPS.seal]} frustumCulled={false} />
      <instancedMesh ref={goatRef} args={[goatGeo, wildlifeMat, WILDLIFE_POOL_CAPS.goat]} frustumCulled={false} />
      <instancedMesh ref={dipperRef} args={[dipperGeo, wildlifeMat, WILDLIFE_POOL_CAPS.dipper]} frustumCulled={false} />
      <instancedMesh ref={salmonRef} args={[salmonGeo, wildlifeMat, WILDLIFE_POOL_CAPS.salmon]} frustumCulled={false} />
      <instancedMesh ref={heronRef} args={[heronGeo, wildlifeMat, WILDLIFE_POOL_CAPS.heron]} frustumCulled={false} />
      <instancedMesh ref={duckRef} args={[duckGeo, wildlifeMat, WILDLIFE_POOL_CAPS.duck]} frustumCulled={false} />
      <instancedMesh ref={eagleRef} args={[eagleGeo, wildlifeMat, WILDLIFE_POOL_CAPS.eagle]} frustumCulled={false} />
      <instancedMesh ref={woodpeckerRef} args={[woodpeckerGeo, wildlifeMat, WILDLIFE_POOL_CAPS.woodpecker]} frustumCulled={false} />
      <instancedMesh ref={insectRef} args={[insectGeo, insectMat, WILDLIFE_POOL_CAPS.insect]} frustumCulled={false} />
      <instancedMesh ref={splashRef} args={[splashGeo, splashMat, MAX_SPLASH_RINGS]} frustumCulled={false} renderOrder={0} />
    </group>
  );
}
