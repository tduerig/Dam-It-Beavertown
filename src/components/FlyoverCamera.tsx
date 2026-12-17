import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store';
import { getRiverCenter, getTerrainHeight } from '../utils/terrain';
import { waterEngine } from '../utils/WaterEngine';

/**
 * FlyoverCamera — Zero-GC 3D Automated Watershed Flyover Camera
 *
 * Smoothly pilots the Three.js camera across all 4 watershed biomes:
 *   0. Alpine Headwaters (0–5.5s, z=-112)
 *   1. Beaver Dam & Spillway (5.5–11.5s, z=damZ)
 *   2. Lilypad Nursery & Otter Cove (11.5–17s, z=12)
 *   3. Ocean Estuary (17–22s, z=168)
 *
 * Updates store.playerPosition when entering each biome stop so TerrainLOD,
 * WaterRenderer, and WildlifeRenderer stream live terrain/water/creatures!
 */

const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _curLook = new THREE.Vector3();

interface CameraStop {
  startSec: number;
  endSec: number;
  focusZ: number;
  heightOffset: number;
  radius: number;
  camHeight: number;
  sweepStart: number;
  sweepArc: number;
}

const TOTAL_DURATION = 22.0;

function smoothstep(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

export function FlyoverCamera() {
  const { camera } = useThree();
  const gameState = useGameStore((s) => s.gameState);

  const elapsedRef = useRef(0);
  const lastSeekTokenRef = useRef(-1);
  const lastReportedSegRef = useRef(-1);
  const lastProgressPushRef = useRef(0);
  const initializedLookRef = useRef(false);

  const stops = useMemo<CameraStop[]>(() => {
    const state = useGameStore.getState();
    // Anchor segment 1 to player's built blocks/logs if present, else z=5
    let damZ = 5;
    if (state.placedBlocks.length > 0) {
      damZ = state.placedBlocks[state.placedBlocks.length - 1].position[2];
    } else if (state.draggableLogs.length > 0) {
      damZ = state.draggableLogs[state.draggableLogs.length - 1].position[2];
    }
    return [
      { startSec: 0, endSec: 5.5, focusZ: -112, heightOffset: 2.5, radius: 24, camHeight: 15, sweepStart: -0.65, sweepArc: 1.15 },
      { startSec: 5.5, endSec: 11.5, focusZ: damZ, heightOffset: 1.5, radius: 19, camHeight: 11, sweepStart: 0.45, sweepArc: 1.25 },
      { startSec: 11.5, endSec: 17.0, focusZ: 12, heightOffset: 1.2, radius: 17, camHeight: 9, sweepStart: -0.9, sweepArc: 1.2 },
      { startSec: 17.0, endSec: 22.0, focusZ: 162, heightOffset: 2.2, radius: 26, camHeight: 13, sweepStart: -0.55, sweepArc: 1.45 },
    ];
  }, [gameState]);

  // Reset seek token tracking whenever entering/leaving report mode
  useEffect(() => {
    if (gameState !== 'report') {
      lastSeekTokenRef.current = -1;
      lastReportedSegRef.current = -1;
      initializedLookRef.current = false;
    }
  }, [gameState]);

  useFrame((_, delta) => {
    const store = useGameStore.getState();
    if (store.gameState !== 'report' || !camera) return;

    // Handle Replay / segment pill seeks synchronously BEFORE advancing elapsedRef (zero 1-frame race!)
    if (store.flyoverSeekToken !== lastSeekTokenRef.current) {
      lastSeekTokenRef.current = store.flyoverSeekToken;
      const targetSeg = Math.max(0, Math.min(stops.length - 1, store.flyoverSegment));
      elapsedRef.current = stops[targetSeg].startSec;
      lastReportedSegRef.current = -1;
      lastProgressPushRef.current = 0;
      initializedLookRef.current = false;
    }

    const dt = Math.min(delta, 0.05);
    elapsedRef.current += dt;
    const t = elapsedRef.current;

    const isComplete = t >= TOTAL_DURATION;
    let segIdx = stops.length - 1;
    if (!isComplete) {
      for (let i = 0; i < stops.length; i++) {
        if (t >= stops[i].startSec && t < stops[i].endSec) {
          segIdx = i;
          break;
        }
      }
    }

    const stop = stops[segIdx];
    const rx = getRiverCenter(stop.focusZ);
    const baseTerrainY = getTerrainHeight(rx, stop.focusZ);
    const focusY = stop.focusZ >= 140 ? Math.max(-15, baseTerrainY) + stop.heightOffset : baseTerrainY + stop.heightOffset;

    // Stream live terrain, water, and wildlife around the active broadcast segment
    const segmentSwitched = lastReportedSegRef.current !== segIdx;
    if (segmentSwitched) {
      lastReportedSegRef.current = segIdx;
      initializedLookRef.current = false; // crisp broadcast cut between distant biomes (no underground lerp!)
      store.setPlayerPosition([rx, focusY, stop.focusZ]);
      store.setFlyoverState(segIdx, Math.min(1, t / TOTAL_DURATION), isComplete);
    }

    const segDuration = Math.max(0.1, stop.endSec - stop.startSec);
    const segProgress = isComplete ? 1 : (t - stop.startSec) / segDuration;

    // Gentle continuous orbit after 22s completion, smoothstep sweep during active broadcast
    const angle = isComplete
      ? stop.sweepStart + stop.sweepArc + (t - TOTAL_DURATION) * 0.16
      : stop.sweepStart + smoothstep(segProgress) * stop.sweepArc;

    const camX = rx + Math.sin(angle) * stop.radius;
    const camZ = stop.focusZ + Math.cos(angle) * stop.radius;
    const camTerrainY = getTerrainHeight(camX, camZ);
    const camWaterSurf = waterEngine.getSurfaceHeight(camX, camZ);
    const camWaterY = camWaterSurf > -50 ? camWaterSurf : (camZ >= 140 ? -15 : camTerrainY);
    const safeMinY = Math.max(camTerrainY, camWaterY, focusY) + 9.0;
    const camY = Math.max(safeMinY, focusY + stop.camHeight + Math.sin(angle * 1.5) * 1.2);

    _targetLook.set(rx, focusY, stop.focusZ);
    _targetPos.set(camX, camY, camZ);

    if (!initializedLookRef.current) {
      initializedLookRef.current = true;
      camera.position.copy(_targetPos);
      _curLook.copy(_targetLook);
    } else {
      const lerpAlpha = Math.min(1, dt * 2.8);
      camera.position.lerp(_targetPos, lerpAlpha);
      _curLook.lerp(_targetLook, lerpAlpha);
    }
    camera.lookAt(_curLook);

    // Throttle progress updates to ~10Hz so React overlay stays crisp without 60Hz re-renders
    lastProgressPushRef.current += dt;
    if (lastProgressPushRef.current >= 0.1 || (isComplete && !store.flyoverComplete)) {
      lastProgressPushRef.current = 0;
      store.setFlyoverState(segIdx, Math.min(1, t / TOTAL_DURATION), isComplete);
    }
  });

  return null;
}
