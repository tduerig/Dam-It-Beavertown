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
import { GFX_CONFIGS, getGraphicsConfig, QualityLevel, updateCachedConfigs } from '../utils/qualityTier';
import { getRiverCenter, getTerrainHeight } from '../utils/terrain';
import { StartScreenScene } from './StartScreenScene';

export function Game() {
  const showStats = useGameStore(state => state.settings.showStatsOverlay);
  const gameState = useGameStore(state => state.gameState);
  const quality = useGameStore(state => state.settings.quality);
  const gfx = GFX_CONFIGS[quality?.graphics ?? 'high'] || getGraphicsConfig();

  useEffect(() => {
    if (quality) {
      updateCachedConfigs(quality);
    }
  }, [quality]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.location?.search) return;
    try {
      const params = new URLSearchParams(window.location.search);
      const store = useGameStore.getState();

      let nextSettings = store.settings;
      let settingsChanged = false;
      let nextPlayerPos: [number, number, number] | null = null;
      let nextGameState = store.gameState;

      const q = params.get('quality') as QualityLevel | null;
      if (q === 'low' || q === 'medium' || q === 'high') {
        const nextQuality = { simulation: q, graphics: q, rendering: q };
        updateCachedConfigs(nextQuality);
        nextSettings = { ...nextSettings, quality: nextQuality };
        settingsChanged = true;
      }

      if (params.get('perf') === '1') {
        nextSettings = { ...nextSettings, showStatsOverlay: true };
        settingsChanged = true;
      }

      const zone = params.get('zone');
      if (zone === 'mountain' || zone === 'pond' || zone === 'otter' || zone === 'estuary') {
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
        const py = zone === 'estuary' ? Math.max(-15, ty) + 2.5 : ty + 1.5;
        nextPlayerPos = [rx, py, targetZ];
      }

      if (params.get('autostart') === '1' && store.gameState === 'start_menu') {
        nextGameState = 'playing';
      }

      if (settingsChanged || nextPlayerPos || nextGameState !== store.gameState) {
        useGameStore.setState(s => ({
          ...(settingsChanged ? { settings: { ...s.settings, ...nextSettings } } : {}),
          ...(nextPlayerPos ? { playerPosition: nextPlayerPos } : {}),
          ...(nextGameState !== store.gameState ? { gameState: nextGameState } : {}),
        }));
      }
    } catch {
      // Ignore malformed URL query parameters
    }
  }, []);

  return (
    <>
      <Canvas {...({ pointerEvents: 'none' } as any)} style={{ pointerEvents: 'none' }} shadows={gfx.shadowsEnabled} camera={{ position: [0, 10, 20], fov: 60 }} gl={{ antialias: gfx.antiAlias, preserveDrawingBuffer: Platform.OS === 'web' }}>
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
