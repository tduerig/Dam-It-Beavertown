/**
 * GlobalTrees — Phase 2 GPU optimization.
 *
 * Consolidates ALL tree rendering into 4 global InstancedMeshes
 * (trunks, leaves, branches, stumps) instead of 4 per chunk (= ~100 draw calls).
 *
 * Uses the same dirty-flagging pattern as MergedTerrain: iterate over
 * active chunks, check woodEngine.isChunkFloraDirty and floraCache, and
 * only upload instance matrices when something actually changed.
 */
import { useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { CHUNK_SIZE, generateTreesForChunk } from '../utils/terrain';
import { useGameStore } from '../store';
import { waterEngine } from '../utils/WaterEngine';
import { BRANCH_CONFIGS } from './DraggableLogs';
import { woodEngine } from '../utils/woodEngine';
import { getRenderConfig, getGraphicsConfig, createMaterial } from '../utils/qualityTier';

// Types that render as 3D tree geometry (same filter as old Chunk.tsx)
const TREE_TYPES = new Set(['big', 'small', 'sapling']);

// Maximum trees across all visible chunks.
// viewDistance=2 → 25 chunks × ~32 trees/chunk = ~800 max, but many are
// filtered out by biome/river, so 500 is a safe upper bound with headroom.
const MAX_TREES = 650;
const NUM_BRANCHES = BRANCH_CONFIGS.length; // 8

// Reusable Object3D pool
const _dummy = new THREE.Object3D();
const _treePoolObj = new THREE.Object3D();
const _branchPoolObjs = Array.from({ length: 8 }, () => new THREE.Object3D());

// Frustum culling – replaces the per-chunk frustumCulled={true} that the old
// Chunk InstancedMeshes got for free from Three.js.
const _frustum = new THREE.Frustum();
const _projScreenMatrix = new THREE.Matrix4();
const _chunkSphere = new THREE.Sphere(new THREE.Vector3(), CHUNK_SIZE * 0.75); // generous radius

export function GlobalTrees() {
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const leavesRef = useRef<THREE.InstancedMesh>(null);
  const dissolvingLeavesRef = useRef<THREE.InstancedMesh>(null);
  const branchRef = useRef<THREE.InstancedMesh>(null);
  const stumpRef = useRef<THREE.InstancedMesh>(null);

  // Dirty-tracking state
  const lastChunkCoordsRef = useRef('');
  const floraStampsRef = useRef(new Map<string, number>());
  const leavesScalesRef = useRef(new Map<string, number>());
  const waterCheckCounter = useRef(0);

  // Build shared geometry + materials exactly matching the old Chunk.tsx
  const { trunkGeo, leavesGeo, dissolvingLeavesGeo, trunkMat, intactLeavesMat, dissolvingLeavesMat, branchGeo, stumpGeo, stumpMat } = useMemo(() => {
    // ── Trunk (5-sided low-poly cylinder: -37% tris vs 8-sided) ──
    const tGeo = new THREE.CylinderGeometry(0.4, 0.6, 4, 5);
    tGeo.setAttribute('aWhittle', new THREE.InstancedBufferAttribute(new Float32Array(MAX_TREES), 1));
    const tMat = createMaterial({ color: '#5C4033' });
    tMat.onBeforeCompile = (shader) => {
      shader.vertexShader = `
        attribute float aWhittle;
        varying float vWhittle;
        varying float vY;
        ${shader.vertexShader}
      `.replace(
        `#include <begin_vertex>`,
        `
        #include <begin_vertex>
        vWhittle = aWhittle;
        vY = position.y;
        if (position.y < -1.0) {
          float d = clamp(abs(position.y + 1.5) / 0.5, 0.0, 1.0);
          float taperAmount = mix(mix(0.05, 1.0, d), 1.0, aWhittle);
          transformed.x *= taperAmount;
          transformed.z *= taperAmount;
        }
        `
      );
      shader.fragmentShader = `
        varying float vWhittle;
        varying float vY;
        ${shader.fragmentShader}
      `.replace(
        `vec4 diffuseColor = vec4( diffuse, opacity );`,
        `
        vec3 finalColor = diffuse;
        if (vY < -1.0 && vWhittle < 0.99) {
          float d = clamp(abs(vY + 1.5) / 0.5, 0.0, 1.0);
          float taperAmount = mix(mix(0.05, 1.0, d), 1.0, vWhittle);
          finalColor = mix(vec3(0.9, 0.75, 0.5), diffuse, taperAmount);
        }
        vec4 diffuseColor = vec4( finalColor, opacity );
        `
      );
    };

    // ── Precompute Noise Texture ──
    // Replaces the 70-FLOP procedural noise shader on mobile for massive fill-rate savings
    const texSize = 64;
    const texData = new Uint8Array(texSize * texSize * 4);
    for (let i = 0; i < texSize * texSize * 4; i += 4) {
      const v = Math.random() * 255;
      texData[i] = v; texData[i + 1] = v; texData[i + 2] = v; texData[i + 3] = 255;
    }
    const noiseTex = new THREE.DataTexture(texData, texSize, texSize, THREE.RGBAFormat);
    noiseTex.wrapS = THREE.RepeatWrapping;
    noiseTex.wrapT = THREE.RepeatWrapping;
    noiseTex.magFilter = THREE.LinearFilter;
    noiseTex.minFilter = THREE.LinearFilter;
    noiseTex.needsUpdate = true;

    // ── Intact Leaves (fast FrontSide Early-Z, zero discard, 6-sided cone: -25% tris) ──
    const lGeo = new THREE.ConeGeometry(2.5, 5, 6);
    const intactMat = createMaterial({ color: '#228B22' });

    // ── Dissolving Leaves (DoubleSide + noise discard, ONLY rendered for flooded/dissolving canopies) ──
    const dlGeo = new THREE.ConeGeometry(2.5, 5, 6);
    dlGeo.setAttribute('aDissolve', new THREE.InstancedBufferAttribute(new Float32Array(MAX_TREES), 1));
    const dlMat = createMaterial({ color: '#228B22', side: THREE.DoubleSide });
    dlMat.onBeforeCompile = (shader) => {
      shader.uniforms.tNoise = { value: noiseTex };
      shader.vertexShader = `
        attribute float aDissolve;
        varying float vDissolve;
        varying vec3 vPos;
        ${shader.vertexShader}
      `.replace(
        `#include <begin_vertex>`,
        `
        #include <begin_vertex>
        vDissolve = aDissolve;
        vPos = position;
        `
      );
      shader.fragmentShader = `
        uniform sampler2D tNoise;
        varying float vDissolve;
        varying vec3 vPos;
        ${shader.fragmentShader}
      `.replace(
        `vec4 diffuseColor = vec4( diffuse, opacity );`,
        `
        vec4 diffuseColor = vec4( diffuse, opacity );
        
        // Hoisted OUTSIDE dynamic flow control to prevent Adreno driver corruption;
        // cylindrical mapping eliminates flat XY vertical streaking on +/-X faces.
        float rawNoise = texture2D(tNoise, vec2(atan(vPos.z, vPos.x + 1e-5) * 1.4, vPos.y * 0.25)).r;
        
        if (vDissolve < 0.99) {
          float threshold = vDissolve * 1.2 - 0.1;
          if (rawNoise > threshold) {
            discard;
          }
          if (rawNoise > threshold - 0.15) {
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.4, 0.2, 0.0), 0.8);
          }
        }
        `
      );
    };

    // ── Branches (4-segment cylinder = 50% fewer tris; emitted only for flooded/bare big snags) ──
    const bGeo = new THREE.CylinderGeometry(0.1, 0.2, 1.5, 4);
    // CRITICAL: MUST provide aWhittle attribute because it shares trunkMat. Missing this causes global WebGL corruption on Android!
    bGeo.setAttribute('aWhittle', new THREE.InstancedBufferAttribute(new Float32Array(MAX_TREES * NUM_BRANCHES), 1));

    // ── Stumps (5-sided cone: -37% tris) ──
    const sGeo = new THREE.ConeGeometry(0.6, 0.5, 5);
    const sMat = createMaterial({ color: '#E6C280' });

    // Large bounding sphere so frustum culling doesn't hide distant instances
    const cullingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 500);
    tGeo.boundingSphere = cullingSphere;
    lGeo.boundingSphere = cullingSphere;
    dlGeo.boundingSphere = cullingSphere;
    bGeo.boundingSphere = cullingSphere;
    sGeo.boundingSphere = cullingSphere;

    return {
      trunkGeo: tGeo, trunkMat: tMat,
      leavesGeo: lGeo, intactLeavesMat: intactMat,
      dissolvingLeavesGeo: dlGeo, dissolvingLeavesMat: dlMat,
      branchGeo: bGeo,
      stumpGeo: sGeo, stumpMat: sMat,
    };
  }, []);

  const lastFrustumMaskLoRef = useRef(-1);
  const lastFrustumMaskHiRef = useRef(-1);

  useFrame((state, delta) => {
    const gs = useGameStore.getState();
    if (gs.gameState !== 'playing' && gs.gameState !== 'paused') return;
    if (!trunkRef.current || !leavesRef.current) return;

    const dt = Math.min(delta, 0.1);
    const viewDistance = getRenderConfig().chunkViewDistance;
    const cx = Math.floor((gs.playerPosition[0] + CHUNK_SIZE / 2) / CHUNK_SIZE);
    const cz = Math.floor((gs.playerPosition[2] + CHUNK_SIZE / 2) / CHUNK_SIZE);
    const coordsKey = `${cx},${cz}`;

    // ── Build camera frustum for per-chunk culling ──
    _projScreenMatrix.multiplyMatrices(
      state.camera.projectionMatrix,
      state.camera.matrixWorldInverse
    );
    _frustum.setFromProjectionMatrix(_projScreenMatrix);

    // Compute 64-bit frustum visibility mask across the (2*viewDistance+1)^2 chunks
    let maskLo = 0;
    let maskHi = 0;
    let bitIdx = 0;
    for (let dx = -viewDistance; dx <= viewDistance; dx++) {
      for (let dz = -viewDistance; dz <= viewDistance; dz++) {
        _chunkSphere.center.set((cx + dx) * CHUNK_SIZE, 5, (cz + dz) * CHUNK_SIZE);
        if (_frustum.intersectsSphere(_chunkSphere)) {
          if (bitIdx < 31) maskLo |= (1 << bitIdx);
          else maskHi |= (1 << (bitIdx - 31));
        }
        bitIdx++;
      }
    }

    // ── Detect chunk boundary crossing or frustum visibility change → rebuild ──
    let needsFullRebuild = false;
    if (coordsKey !== lastChunkCoordsRef.current) {
      lastChunkCoordsRef.current = coordsKey;
      needsFullRebuild = true;
      floraStampsRef.current.clear();
    }
    if (maskLo !== lastFrustumMaskLoRef.current || maskHi !== lastFrustumMaskHiRef.current) {
      lastFrustumMaskLoRef.current = maskLo;
      lastFrustumMaskHiRef.current = maskHi;
      needsFullRebuild = true;
    }

    // ── Detect per-chunk dirtiness ──
    let anyDirty = needsFullRebuild;
    if (!anyDirty) {
      for (let dx = -viewDistance; dx <= viewDistance; dx++) {
        for (let dz = -viewDistance; dz <= viewDistance; dz++) {
          const key = `${cx + dx},${cz + dz}`;
          const lastStamp = floraStampsRef.current.get(key) || 0;
          if (woodEngine.isChunkFloraDirty(key, lastStamp)) {
            anyDirty = true;
            break;
          }
        }
        if (anyDirty) break;
      }
    }

    // Check if any leaves are mid-animation
    let keepAnimating = false;
    if (!anyDirty) {
      for (const [, scale] of leavesScalesRef.current) {
        if (scale > 0 && scale < 1) { anyDirty = true; keepAnimating = true; break; }
      }
    }

    // ── Periodic water-level flooding check (every 24 frames to cut CPU polling) ──
    waterCheckCounter.current++;
    const doWaterCheck = waterCheckCounter.current >= 24;
    if (doWaterCheck) waterCheckCounter.current = 0;

    if (!anyDirty && doWaterCheck) {
      // Lightweight check: did any visible tree's target flood state change?
      let checkBit = 0;
      for (let dx = -viewDistance; dx <= viewDistance && !anyDirty; dx++) {
        for (let dz = -viewDistance; dz <= viewDistance; dz++) {
          const isVis = checkBit < 31 ? (maskLo & (1 << checkBit)) !== 0 : (maskHi & (1 << (checkBit - 31))) !== 0;
          checkBit++;
          if (!isVis) continue;
          const trees = generateTreesForChunk(cx + dx, cz + dz);
          for (let ti = 0; ti < trees.length; ti++) {
            const tree = trees[ti];
            if (!TREE_TYPES.has(tree.type)) continue;
            const isBig = tree.type === 'big';
            if (woodEngine.getSticks(tree.id, isBig) <= 0) continue;
            const scale = isBig ? 2.8 : (tree.type === 'sapling' ? 0.4 : 1);
            const waterHeight = waterEngine.getSurfaceHeight(tree.position[0], tree.position[2]);
            const targetScale = waterHeight > tree.position[1] + scale ? 0 : 1;
            const curScale = leavesScalesRef.current.get(tree.id) ?? 1;
            if (curScale !== targetScale) {
              anyDirty = true;
              break;
            }
          }
        }
      }
    }

    if (!anyDirty) return;

    // ── Gather all trees across VISIBLE chunks (compacted per mesh — zero hidden GPU instances) ──
    let trunkSlot = 0;
    let intactLeafSlot = 0;
    let dissolveLeafSlot = 0;
    let branchSlot = 0;
    let stumpSlot = 0;
    let totalVisited = 0;
    let chunkBit = 0;
    for (let dx = -viewDistance; dx <= viewDistance; dx++) {
      for (let dz = -viewDistance; dz <= viewDistance; dz++) {
        const kcx = cx + dx;
        const kcz = cz + dz;
        const key = `${kcx},${kcz}`;
        const trees = generateTreesForChunk(kcx, kcz);

        const isVis = chunkBit < 31 ? (maskLo & (1 << chunkBit)) !== 0 : (maskHi & (1 << (chunkBit - 31))) !== 0;
        chunkBit++;
        if (!isVis) {
          floraStampsRef.current.set(key, woodEngine.getChunkStamp(key));
          continue;
        }

        // Update flora stamp for this chunk
        floraStampsRef.current.set(key, woodEngine.getChunkStamp(key));

        for (let ti = 0; ti < trees.length; ti++) {
          const tree = trees[ti];
          if (!TREE_TYPES.has(tree.type)) continue;
          if (totalVisited >= MAX_TREES) break;
          totalVisited++;

          const isBig = tree.type === 'big';
          const isSapling = tree.type === 'sapling';
          const scale = isBig ? 2.8 : (isSapling ? 0.4 : 1);
          const maxSticks = isBig ? 12 : 3;
          const currentSticks = woodEngine.getSticks(tree.id, isBig);
          const isFelled = currentSticks <= 0;
          const whittleScale = currentSticks / maxSticks;

          if (isFelled) {
            // Show stump (world-space position) only for felled trees, seated slightly into slope
            if (stumpRef.current && stumpSlot < MAX_TREES) {
              _dummy.position.set(tree.position[0], tree.position[1] + (0.25 * scale) - (0.12 * scale), tree.position[2]);
              _dummy.scale.set(scale, scale, scale);
              _dummy.rotation.set(0, 0, 0);
              _dummy.updateMatrix();
              stumpRef.current.setMatrixAt(stumpSlot, _dummy.matrix);
              stumpSlot++;
            }
            continue;
          }

          // ── Trunk (world-space position, seated slightly into terrain to eliminate distant LOD float) ──
          if (trunkSlot < MAX_TREES) {
            trunkGeo.attributes.aWhittle.setX(trunkSlot, whittleScale);
            _dummy.position.set(tree.position[0], tree.position[1] + (2 * scale) - (0.25 * scale), tree.position[2]);
            _dummy.scale.set(scale, scale, scale);
            _dummy.rotation.set(0, 0, 0);
            _dummy.updateMatrix();
            trunkRef.current!.setMatrixAt(trunkSlot, _dummy.matrix);
            trunkSlot++;
          }

          // ── Flooding check ──
          const waterHeight = waterEngine.getSurfaceHeight(tree.position[0], tree.position[2]);
          const isFlooded = waterHeight > tree.position[1] + (1 * scale);

          // ── Leaves ──
          _dummy.position.y += (3.75 * scale);
          const targetLeavesScale = isFlooded ? 0 : 1;
          let currentLeavesScale = leavesScalesRef.current.get(tree.id) ?? targetLeavesScale;
          if (currentLeavesScale < targetLeavesScale) {
            currentLeavesScale = Math.min(targetLeavesScale, currentLeavesScale + dt * 0.5);
          } else if (currentLeavesScale > targetLeavesScale) {
            currentLeavesScale = Math.max(targetLeavesScale, currentLeavesScale - dt * 0.5);
          }
          leavesScalesRef.current.set(tree.id, currentLeavesScale);
          if (currentLeavesScale > 0 && currentLeavesScale < 1) keepAnimating = true;

          if (currentLeavesScale >= 0.99) {
            // Intact healthy canopy → fast FrontSide Early-Z mesh (no discard, no noise texture)
            if (intactLeafSlot < MAX_TREES) {
              _dummy.scale.set(scale, scale, scale);
              _dummy.updateMatrix();
              leavesRef.current!.setMatrixAt(intactLeafSlot, _dummy.matrix);
              intactLeafSlot++;
            }
          } else if (currentLeavesScale > 0.001) {
            // Actively dissolving flooded canopy → DoubleSide + discard noise mesh
            if (dissolvingLeavesRef.current && dissolveLeafSlot < MAX_TREES) {
              dissolvingLeavesGeo.attributes.aDissolve.setX(dissolveLeafSlot, currentLeavesScale);
              _dummy.scale.set(scale, scale, scale);
              _dummy.updateMatrix();
              dissolvingLeavesRef.current.setMatrixAt(dissolveLeafSlot, _dummy.matrix);
              dissolveLeafSlot++;
            }
          }

          // ── Branches (only for big trees whose canopy is dissolving or bare snags) ──
          if (branchRef.current && isBig && currentLeavesScale < 0.99 && branchSlot + NUM_BRANCHES <= MAX_TREES * NUM_BRANCHES) {
            _treePoolObj.position.set(tree.position[0], tree.position[1] + (2 * scale), tree.position[2]);
            _treePoolObj.scale.set(scale, scale, scale);
            _treePoolObj.rotation.set(0, 0, 0);
            _treePoolObj.updateMatrix();
            _treePoolObj.updateMatrixWorld(true);

            for (let bIdx = 0; bIdx < NUM_BRANCHES; bIdx++) {
              const config = BRANCH_CONFIGS[bIdx];
              const b = _branchPoolObjs[bIdx];
              b.position.set(config.pos[0] / 2.8, config.pos[1] / 2.8, config.pos[2] / 2.8);
              b.quaternion.set(config.quat[0], config.quat[1], config.quat[2], config.quat[3]);
              const branchScale = config.scale[0] * (0.1 + 0.9 * (1 - currentLeavesScale));
              b.scale.set(branchScale, branchScale, branchScale);
              b.updateMatrix();
              b.matrixWorld.multiplyMatrices(_treePoolObj.matrixWorld, b.matrix);
              branchRef.current.setMatrixAt(branchSlot++, b.matrixWorld);
            }
          }
        }
        if (totalVisited >= MAX_TREES) break;
      }
      if (totalVisited >= MAX_TREES) break;
    }

    // Set counts and visibility to exact active instances — zero hidden dummy geometry or 0-count binds
    trunkRef.current.count = trunkSlot;
    trunkRef.current.visible = trunkSlot > 0;
    leavesRef.current.count = intactLeafSlot;
    leavesRef.current.visible = intactLeafSlot > 0;
    if (dissolvingLeavesRef.current) {
      dissolvingLeavesRef.current.count = dissolveLeafSlot;
      dissolvingLeavesRef.current.visible = dissolveLeafSlot > 0;
    }
    if (stumpRef.current) {
      stumpRef.current.count = stumpSlot;
      stumpRef.current.visible = stumpSlot > 0;
    }
    if (branchRef.current) {
      branchRef.current.count = branchSlot;
      branchRef.current.visible = branchSlot > 0;
    }

    // Flag GPU uploads only when instances exist
    if (trunkSlot > 0) {
      trunkRef.current.instanceMatrix.needsUpdate = true;
      trunkGeo.attributes.aWhittle.needsUpdate = true;
    }
    if (intactLeafSlot > 0) {
      leavesRef.current.instanceMatrix.needsUpdate = true;
    }
    if (dissolveLeafSlot > 0 && dissolvingLeavesRef.current) {
      dissolvingLeavesRef.current.instanceMatrix.needsUpdate = true;
      dissolvingLeavesGeo.attributes.aDissolve.needsUpdate = true;
    }
    if (branchSlot > 0 && branchRef.current) {
      branchRef.current.instanceMatrix.needsUpdate = true;
    }
    if (stumpSlot > 0 && stumpRef.current) {
      stumpRef.current.instanceMatrix.needsUpdate = true;
    }

    // If dissolving in progress, force re-render next frame
    if (keepAnimating) {
      floraStampsRef.current.clear(); // force dirty
    }
  });

  const shadowsOn = getGraphicsConfig().shadowsEnabled;
  return (
    <group>
      <instancedMesh ref={trunkRef} args={[trunkGeo, trunkMat, MAX_TREES]} castShadow={shadowsOn} receiveShadow={shadowsOn} frustumCulled={false} />
      <instancedMesh ref={leavesRef} args={[leavesGeo, intactLeavesMat, MAX_TREES]} castShadow={shadowsOn} receiveShadow={shadowsOn} frustumCulled={false} />
      <instancedMesh ref={dissolvingLeavesRef} args={[dissolvingLeavesGeo, dissolvingLeavesMat, MAX_TREES]} castShadow={shadowsOn} receiveShadow={shadowsOn} frustumCulled={false} />
      <instancedMesh ref={branchRef} args={[branchGeo, trunkMat, MAX_TREES * NUM_BRANCHES]} castShadow={shadowsOn} receiveShadow={shadowsOn} frustumCulled={false} />
      <instancedMesh ref={stumpRef} args={[stumpGeo, stumpMat, MAX_TREES]} castShadow={shadowsOn} receiveShadow={shadowsOn} frustumCulled={false} />
    </group>
  );
}
