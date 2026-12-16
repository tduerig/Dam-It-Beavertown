import { Canvas } from '@react-three/fiber';
import { Environment } from '@react-three/drei';
import { World } from './World';
import { Beaver } from './Beaver';
import { Dam } from './Dam';
import { Interaction } from './Interaction';
import { WaterRenderer } from './WaterRenderer';
import { RainRenderer } from './RainRenderer';
import { FloatingLogs } from './FloatingLogs';
import { Suspense, useEffect } from 'react';
import { Platform } from 'react-native';
import { useGameStore } from '../store';
import { LightingSystem } from './LightingSystem';
import { BeaverBrain } from './BeaverBrain';
import { PerfProbe, PerfOverlayUI } from './PerfOverlay';
import { getGraphicsConfig, QualityLevel, updateCachedConfigs } from '../utils/qualityTier';
import { getRiverCenter, getTerrainHeight } from '../utils/terrain';
import { StartScreenScene } from './StartScreenScene';

export function Game() {
  const showStats = useGameStore(state => state.settings.showStatsOverlay);
  const gameState = useGameStore(state => state.gameState);
  const gfx = getGraphicsConfig();

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.location?.search) return;
    const params = new URLSearchParams(window.location.search);
    const store = useGameStore.getState();

    const q = params.get('quality') as QualityLevel | null;
    if (q === 'low' || q === 'medium' || q === 'high') {
      const nextQuality = { simulation: q, graphics: q, rendering: q };
      updateCachedConfigs(nextQuality);
      useGameStore.setState(s => ({
        settings: { ...s.settings, quality: nextQuality },
      }));
    }

    if (params.get('perf') === '1') {
      useGameStore.setState(s => ({
        settings: { ...s.settings, showStatsOverlay: true },
      }));
    }

    const zone = params.get('zone');
    if (zone) {
      let targetZ = 0;
      let xOffset = 0;
      if (zone === 'mountain') {
        targetZ = -118;
        xOffset = 10;
      } else if (zone === 'pond') {
        targetZ = 0;
        xOffset = 0;
      } else if (zone === 'otter') {
        targetZ = 20;
        xOffset = 0;
      } else if (zone === 'estuary') {
        targetZ = 195;
        xOffset = 0;
      }
      const rx = getRiverCenter(targetZ) + xOffset;
      const ty = getTerrainHeight(rx, targetZ);
      store.playerPosition[0] = rx;
      store.playerPosition[1] = zone === 'estuary' ? ty + 5.0 : ty + 1.5;
      store.playerPosition[2] = targetZ;
    }

    if (params.get('autostart') === '1' && store.gameState === 'start_menu') {
      useGameStore.setState({ gameState: 'playing' });
    }
  }, []);

  return (
    <>
      <Canvas shadows={gfx.shadowsEnabled} camera={{ position: [0, 10, 20], fov: 60 }} gl={{ antialias: gfx.antiAlias, preserveDrawingBuffer: Platform.OS === 'web' }}>
        {showStats && <PerfProbe />}
        <fog attach="fog" args={['#87a96b', gfx.fogNear, gfx.fogFar]} />
        <Suspense fallback={null}>
          {gameState === 'start_menu' ? (
            <StartScreenScene />
          ) : (
            <>
              {gfx.useEnvironmentMap ? (
                <Environment preset="forest" background />
              ) : (
                <color attach="background" args={['#87a96b']} />
              )}
              
              <LightingSystem />

              <World />
              <WaterRenderer />
              <RainRenderer />
              <Dam />
              <FloatingLogs />
              <Beaver />
              <BeaverBrain />
              <Interaction />
            </>
          )}
        </Suspense>
      </Canvas>
      {showStats && <PerfOverlayUI />}
    </>
  );
}
