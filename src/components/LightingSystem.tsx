import React, { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store';
import { getGraphicsConfig } from '../utils/qualityTier';
import { createSkyLightingState, evaluateSkyState } from '../utils/skyLighting';

const _skyState = createSkyLightingState();

export function LightingSystem() {
  const lightRef = useRef<THREE.DirectionalLight>(null);
  const ambientRef = useRef<THREE.AmbientLight>(null);
  const hemiRef = useRef<THREE.HemisphereLight>(null);
  const { gl } = useThree();
  const lastHourRef = useRef(-1);

  useFrame((state, delta) => {
    const gState = useGameStore.getState();
    if (gState.gameState === 'playing') {
      const dayLength = gState.dayLength || 300;
      gState.timeOfDay = (gState.timeOfDay + Math.min(delta, 0.05) / dayLength) % 1;
    }

    const timeOfDay = gState.timeOfDay;
    const currentHour = Math.floor(timeOfDay * 24);

    // Explicit static shadowing control: bake shadows once per discrete game hour
    if (gl.shadowMap) {
      gl.shadowMap.autoUpdate = false;
      if (currentHour !== lastHourRef.current) {
        lastHourRef.current = currentHour;
        gl.shadowMap.needsUpdate = true;
      }
    }

    evaluateSkyState(timeOfDay, _skyState);

    // Track visible Sun by day/dawn/dusk, and Moon at night
    const activeDir = _skyState.nightFactor > 0.65 ? _skyState.moonDir : _skyState.sunDir;
    const radius = 75;
    if (lightRef.current) {
      lightRef.current.position.set(
        activeDir.x * radius,
        Math.max(8, activeDir.y * radius),
        activeDir.z * radius + 15
      );
      lightRef.current.color.copy(_skyState.lightColor);
      lightRef.current.intensity = _skyState.sunIntensity;
    }

    if (ambientRef.current) {
      const gfx = getGraphicsConfig();
      ambientRef.current.intensity = gfx.shadowsEnabled
        ? _skyState.ambientIntensity
        : _skyState.ambientIntensity + 0.22;
    }

    if (hemiRef.current) {
      hemiRef.current.color.copy(_skyState.hemiSkyColor);
      hemiRef.current.groundColor.copy(_skyState.hemiGroundColor);
      hemiRef.current.intensity = _skyState.hemiIntensity;
    }

    // Harmonize scene background & fog with SkyDome horizon across dawn, day, dusk & night
    const bg = state.scene.background;
    if (bg instanceof THREE.Color) {
      bg.copy(_skyState.fogColor);
    }
    if (state.scene.fog) {
      state.scene.fog.color.copy(_skyState.fogColor);
    }
  });

  const gfxConfig = getGraphicsConfig();

  return (
    <>
      <ambientLight ref={ambientRef} intensity={gfxConfig.shadowsEnabled ? 0.26 : 0.48} />
      <hemisphereLight
        ref={hemiRef}
        args={['#9ac9f0', '#4a5f38', 0.55]}
      />
      <directionalLight
        ref={lightRef}
        castShadow={gfxConfig.shadowsEnabled}
        position={[50, 50, 50]}
        intensity={1.5}
        shadow-mapSize-width={gfxConfig.shadowMapSize}
        shadow-mapSize-height={gfxConfig.shadowMapSize}
        shadow-camera-far={120}
        shadow-camera-left={-60}
        shadow-camera-right={60}
        shadow-camera-top={60}
        shadow-camera-bottom={-60}
      />
    </>
  );
}
