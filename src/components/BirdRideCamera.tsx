import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store';
import { BirdGuideEngine, BirdPOI, BirdWorldQuery } from '../utils/birdGuideEngine';
import { getRiverCenter, getTerrainHeight } from '../utils/terrain';
import { waterEngine } from '../utils/WaterEngine';
import { wildlifeEngine } from '../utils/wildlifeEngine';
import { floraCache } from '../utils/floraCache';
import { createMaterial } from '../utils/qualityTier';

/**
 * BirdRideCamera — Live 3D Pacific Northwest River Osprey & Ride-Along Camera Rig
 *
 * Track-A Safe & Zero-GC:
 *   - ~60-triangle low-poly Osprey with 2 hinged wing groups (flaps on climbs/accel,
 *     locks into serene banked glide when cruising/orbiting).
 *   - All materials routed through createMaterial() (Lambert on Low/Med).
 *   - Steps BirdGuideEngine every frame with live world POIs (beaver, dam, pond,
 *     otter, bear, estuary) and updates camera.position/lookAt with zero allocations.
 *   - Throttles store telemetry updates to ~4 Hz to avoid React re-render churn.
 */

const _birdWorldQuery: BirdWorldQuery = {
  getTerrainHeight,
  getWaterSurfaceHeight: (x: number, z: number) => waterEngine.getSurfaceHeight(x, z),
  getRiverCenter,
};

function surfaceY(x: number, z: number): number {
  const tY = getTerrainHeight(x, z);
  const wY = waterEngine.getSurfaceHeight(x, z);
  return wY > -45 ? Math.max(tY, wY) : tY;
}

function buildLivePOIs(): BirdPOI[] {
  const state = useGameStore.getState();
  const [bx, by, bz] = state.playerPosition;
  const pois: BirdPOI[] = [
    {
      id: 'beaver',
      category: 'beaver',
      label: 'Your Beaver',
      x: bx,
      y: Math.max(by, surfaceY(bx, bz)),
      z: bz,
      orbitRadius: 14,
      orbitDuration: 11.5,
    },
  ];

  // Dam POI: centroid of placed sticks/mud if any exist, else prime dam site near z = 16
  const blocks = state.placedBlocks;
  if (blocks.length > 0) {
    let sx = 0;
    let sz = 0;
    const count = Math.min(blocks.length, 32);
    for (let i = 0; i < count; i++) {
      sx += blocks[i].position[0];
      sz += blocks[i].position[2];
    }
    const dx = sx / count;
    const dz = sz / count;
    pois.push({
      id: 'dam',
      category: 'dam',
      label: 'Beaver Dam',
      x: dx,
      y: surfaceY(dx, dz),
      z: dz,
      orbitRadius: 15,
      orbitDuration: 11.5,
    });
  } else {
    const dz = 16;
    const dx = getRiverCenter(dz);
    pois.push({
      id: 'dam',
      category: 'dam',
      label: 'River Bend',
      x: dx,
      y: surfaceY(dx, dz),
      z: dz,
      orbitRadius: 15,
      orbitDuration: 11.0,
    });
  }

  // Lilypad Pond POI: first active lily in floraCache, else calm bend upstream
  let pondX = getRiverCenter(4);
  let pondZ = 4;
  const chunks = floraCache.getAllChunks();
  for (let c = 0; c < chunks.length; c++) {
    const items = chunks[c];
    for (let i = 0; i < items.length; i++) {
      if (items[i].type === 'lily') {
        pondX = items[i].position[0];
        pondZ = items[i].position[2];
        c = chunks.length;
        break;
      }
    }
  }
  pois.push({
    id: 'pond',
    category: 'pond',
    label: 'Lilypad Pond',
    x: pondX,
    y: surfaceY(pondX, pondZ),
    z: pondZ,
    orbitRadius: 15,
    orbitDuration: 11.5,
  });

  // Otter Cove POI
  const liveOtter = wildlifeEngine.otters.find(e => e.active);
  const otterZ = liveOtter ? liveOtter.z : 34;
  const otterX = liveOtter ? liveOtter.x : getRiverCenter(otterZ);
  pois.push({
    id: 'otter',
    category: 'otter',
    label: 'Otter Cove',
    x: otterX,
    y: surfaceY(otterX, otterZ),
    z: otterZ,
    orbitRadius: 15.5,
    orbitDuration: 11.5,
  });

  // Alpine Grizzly POI
  const liveBear = wildlifeEngine.bears.find(e => e.active);
  const bearZ = liveBear ? Math.max(-75, Math.min(-24, liveBear.z)) : -38;
  const bearX = liveBear ? liveBear.x : getRiverCenter(bearZ) - 9;
  pois.push({
    id: 'bear',
    category: 'bear',
    label: 'Alpine Grizzly Ridge',
    x: bearX,
    y: surfaceY(bearX, bearZ),
    z: bearZ,
    orbitRadius: 16.5,
    orbitDuration: 12.0,
  });

  // Coastal Estuary POI
  const liveOrca = wildlifeEngine.orcas.find(e => e.active);
  const estZ = liveOrca ? Math.min(185, Math.max(95, liveOrca.z)) : 115;
  const estX = liveOrca ? liveOrca.x : getRiverCenter(estZ);
  pois.push({
    id: 'estuary',
    category: 'estuary',
    label: 'Coastal Estuary',
    x: estX,
    y: surfaceY(estX, estZ),
    z: estZ,
    orbitRadius: 18,
    orbitDuration: 12.0,
  });

  return pois;
}

export function BirdRideCamera() {
  const gameState = useGameStore(s => s.gameState);
  const { camera } = useThree();

  const birdGroupRef = useRef<THREE.Group>(null);
  const leftWingRef = useRef<THREE.Group>(null);
  const rightWingRef = useRef<THREE.Group>(null);
  const engineRef = useRef<BirdGuideEngine | null>(null);
  const lastNextTokenRef = useRef(0);
  const telemetryAccumRef = useRef(0);
  const lastFocusRef = useRef<[number, number, number]>([0, 0, 0]);

  // Pre-allocated low-poly Osprey materials (routed through createMaterial for Android Lambert)
  const mats = useMemo(() => ({
    slate: createMaterial({ color: '#3b332d', roughness: 0.75 }),
    cream: createMaterial({ color: '#f3efe6', roughness: 0.85 }),
    head: createMaterial({ color: '#f8fafc', roughness: 0.8 }),
    beak: createMaterial({ color: '#eab308', roughness: 0.45 }),
    wingTip: createMaterial({ color: '#1e293b', roughness: 0.7 }),
  }), []);

  useEffect(() => {
    return () => {
      mats.slate.dispose();
      mats.cream.dispose();
      mats.head.dispose();
      mats.beak.dispose();
      mats.wingTip.dispose();
    };
  }, [mats]);

  // Initialize engine cleanly whenever entering 'bird_ride'
  useEffect(() => {
    if (gameState !== 'bird_ride') return;
    if (!engineRef.current) {
      engineRef.current = new BirdGuideEngine();
    }
    const engine = engineRef.current;
    const pois = buildLivePOIs();
    engine.setPOIs(pois);
    const state = useGameStore.getState();
    lastNextTokenRef.current = state.birdNextSightToken;
    telemetryAccumRef.current = 0;

    const [bx, , bz] = state.playerPosition;
    engine.reset(bx - 10, bz - 14, _birdWorldQuery, Math.atan2(10, 14));
    lastFocusRef.current = [engine.birdX, engine.birdY, engine.birdZ];
    const active = engine.getActivePOI();
    state.setBirdRideTelemetry(
      active ? active.label : 'River Valley',
      engine.state,
      [engine.birdX, engine.birdY, engine.birdZ]
    );
  }, [gameState]);

  useFrame((_, rawDelta) => {
    const state = useGameStore.getState();
    if (state.gameState !== 'bird_ride' || !engineRef.current) return;

    const engine = engineRef.current;
    const dt = Math.min(rawDelta, 0.05);

    // Handle user "Next Sight" skip button
    if (state.birdNextSightToken !== lastNextTokenRef.current) {
      lastNextTokenRef.current = state.birdNextSightToken;
      engine.nextPOI(_birdWorldQuery);
    }

    // Live-track beaver & wildlife coordinates in-place (zero allocations)
    const [px, py, pz] = state.playerPosition;
    engine.updatePOIPosition('beaver', px, Math.max(py, surfaceY(px, pz)), pz);

    const otters = wildlifeEngine.otters;
    for (let i = 0; i < otters.length; i++) {
      if (otters[i].active) {
        engine.updatePOIPosition('otter', otters[i].x, otters[i].y, otters[i].z);
        break;
      }
    }
    const bears = wildlifeEngine.bears;
    for (let i = 0; i < bears.length; i++) {
      if (bears[i].active) {
        engine.updatePOIPosition('bear', bears[i].x, bears[i].y, bears[i].z);
        break;
      }
    }

    // Advance bird flight & critically-damped camera rig
    engine.update(dt, _birdWorldQuery);

    // Emit live water splash wake ring when osprey skims the river surface during a fish swoop
    if (engine.swoopSplashPending) {
      engine.swoopSplashPending = false;
      wildlifeEngine.emitSplash(engine.birdX, engine.birdZ, 0.9);
    }

    // Apply camera transform (zero allocations)
    camera.position.set(engine.camX, engine.camY, engine.camZ);
    camera.lookAt(engine.lookAtX, engine.lookAtY, engine.lookAtZ);

    // Update 3D Osprey transform & hinged wings (including sleek swept-back dive tuck)
    if (birdGroupRef.current) {
      birdGroupRef.current.position.set(engine.birdX, engine.birdY, engine.birdZ);
      birdGroupRef.current.rotation.order = 'YXZ';
      birdGroupRef.current.rotation.y = engine.birdYaw;
      birdGroupRef.current.rotation.x = -engine.birdPitch;
      birdGroupRef.current.rotation.z = engine.birdRoll;
    }

    if (leftWingRef.current && rightWingRef.current) {
      const tuck = engine.wingTuck;
      const flapAngle = engine.isGliding
        ? 0.09 - tuck * 0.24 // Dihedral glide or tucked downward dive
        : Math.sin(engine.wingFlapPhase) * 0.45;
      leftWingRef.current.rotation.z = -flapAngle;
      rightWingRef.current.rotation.z = flapAngle;
      leftWingRef.current.rotation.y = -tuck * 0.58;
      rightWingRef.current.rotation.y = tuck * 0.58;
    }

    // Throttled ~4 Hz store telemetry & focus-position update (keeps chunk/water/wildlife streaming without churn)
    telemetryAccumRef.current += dt;
    if (telemetryAccumRef.current >= 0.25) {
      telemetryAccumRef.current = 0;
      const active = engine.getActivePOI();
      const label = active ? active.label : 'River Valley';
      const prev = lastFocusRef.current;
      const movedSq =
        (engine.birdX - prev[0]) * (engine.birdX - prev[0]) +
        (engine.birdZ - prev[2]) * (engine.birdZ - prev[2]);
      if (
        movedSq > 1.0 ||
        state.birdSightLabel !== label ||
        state.birdFlightState !== engine.state
      ) {
        lastFocusRef.current = [engine.birdX, engine.birdY, engine.birdZ];
        state.setBirdRideTelemetry(label, engine.state, [engine.birdX, engine.birdY, engine.birdZ]);
      }
    }
  });

  if (gameState !== 'bird_ride') return null;

  return (
    <group ref={birdGroupRef} name="hero_osprey">
      {/* Sleek brown-slate upper body */}
      <mesh position={[0, 0.04, 0]} scale={[0.38, 0.26, 0.92]} material={mats.slate}>
        <boxGeometry args={[1, 1, 1]} />
      </mesh>
      {/* Cream belly */}
      <mesh position={[0, -0.07, 0.02]} scale={[0.32, 0.14, 0.78]} material={mats.cream}>
        <boxGeometry args={[1, 1, 1]} />
      </mesh>
      {/* White Osprey head & crown */}
      <mesh position={[0, 0.11, 0.52]} scale={[0.25, 0.22, 0.28]} material={mats.head}>
        <boxGeometry args={[1, 1, 1]} />
      </mesh>
      {/* Dark eye stripe */}
      <mesh position={[0, 0.1, 0.53]} scale={[0.27, 0.06, 0.18]} material={mats.wingTip}>
        <boxGeometry args={[1, 1, 1]} />
      </mesh>
      {/* Golden hooked beak */}
      <mesh position={[0, 0.07, 0.71]} rotation={[Math.PI / 2 + 0.18, 0, 0]} material={mats.beak}>
        <coneGeometry args={[0.06, 0.2, 4]} />
      </mesh>
      {/* Fanned tail */}
      <mesh position={[0, 0.02, -0.62]} rotation={[0.08, 0, 0]} scale={[0.42, 0.04, 0.44]} material={mats.slate}>
        <boxGeometry args={[1, 1, 1]} />
      </mesh>

      {/* Left Hinged Wing */}
      <group ref={leftWingRef} position={[-0.18, 0.08, 0.06]}>
        <mesh position={[-0.52, 0, -0.04]} rotation={[0, 0.12, 0]} scale={[1.05, 0.05, 0.36]} material={mats.slate}>
          <boxGeometry args={[1, 1, 1]} />
        </mesh>
        <mesh position={[-1.18, -0.01, -0.14]} rotation={[0, 0.24, -0.05]} scale={[0.52, 0.035, 0.24]} material={mats.wingTip}>
          <boxGeometry args={[1, 1, 1]} />
        </mesh>
      </group>

      {/* Right Hinged Wing */}
      <group ref={rightWingRef} position={[0.18, 0.08, 0.06]}>
        <mesh position={[0.52, 0, -0.04]} rotation={[0, -0.12, 0]} scale={[1.05, 0.05, 0.36]} material={mats.slate}>
          <boxGeometry args={[1, 1, 1]} />
        </mesh>
        <mesh position={[1.18, -0.01, -0.14]} rotation={[0, -0.24, 0.05]} scale={[0.52, 0.035, 0.24]} material={mats.wingTip}>
          <boxGeometry args={[1, 1, 1]} />
        </mesh>
      </group>
    </group>
  );
}
