import { Canvas } from '@react-three/fiber';
import { Environment } from '@react-three/drei';
import { World } from './World';
import { Beaver } from './Beaver';
import { Dam } from './Dam';
import { Interaction } from './Interaction';
import { WaterRenderer } from './WaterRenderer';
import { RainRenderer } from './RainRenderer';
import { FloatingLogs } from './FloatingLogs';
import React, { Component, Suspense, useCallback, useEffect, useState } from 'react';
import { Platform, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useGameStore } from '../store';
import { LightingSystem } from './LightingSystem';
import { BeaverBrain } from './BeaverBrain';
import { PerfProbe, PerfOverlayUI } from './PerfOverlay';
import { GFX_CONFIGS, getGraphicsConfig, QualityLevel, updateCachedConfigs } from '../utils/qualityTier';
import { getRiverCenter, getTerrainHeight } from '../utils/terrain';
import { StartScreenScene } from './StartScreenScene';
import { SkyDome } from './SkyDome';

interface WebGLErrorBoundaryProps {
  onRetry: () => void;
  children: React.ReactNode;
}
interface WebGLErrorBoundaryState {
  errorMessage: string | null;
}

class WebGLErrorBoundary extends Component<WebGLErrorBoundaryProps, WebGLErrorBoundaryState> {
  state: WebGLErrorBoundaryState = { errorMessage: null };

  static getDerivedStateFromError(error: Error): WebGLErrorBoundaryState {
    return { errorMessage: error?.message || 'Error creating WebGL context.' };
  }

  componentDidCatch(_error: Error) {
    // Handled gracefully by fallback UI instead of full-screen Expo RedBox
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <View style={webglStyles.fallbackRoot}>
          <View style={webglStyles.banner}>
            <Text style={webglStyles.title}>WebGL 3D Context Unavailable</Text>
            <Text style={webglStyles.body}>
              If Chrome shows &quot;Finish update&quot;, relaunch Chrome or close extra 3D tabs, then retry below.
            </Text>
            <Text style={webglStyles.detail}>{this.state.errorMessage}</Text>
            <TouchableOpacity
              style={webglStyles.btn}
              onPress={() => {
                this.setState({ errorMessage: null });
                this.props.onRetry();
              }}
            >
              <Text style={webglStyles.btnText}>Retry 3D View</Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    }
    return this.props.children;
  }
}

export function Game() {
  const showStats = useGameStore(state => state.settings.showStatsOverlay);
  const gameState = useGameStore(state => state.gameState);
  const quality = useGameStore(state => state.settings.quality);
  const gfx = GFX_CONFIGS[quality?.graphics ?? 'high'] || getGraphicsConfig();
  const [webglLost, setWebglLost] = useState(false);
  const [canvasKey, setCanvasKey] = useState(0);

  const handleCanvasCreated = useCallback(({ gl }: { gl: any }) => {
    if (Platform.OS !== 'web' || !gl?.domElement) return;
    const dom = gl.domElement as HTMLCanvasElement;
    const onLost = (e: Event) => {
      e.preventDefault();
      setWebglLost(true);
    };
    const onRestored = () => {
      setWebglLost(false);
    };
    dom.addEventListener('webglcontextlost', onLost, false);
    dom.addEventListener('webglcontextrestored', onRestored, false);

    // Optional Web-only 30 FPS live WebGL recorder (?record=<seconds>)
    try {
      if (typeof window !== 'undefined' && window.location?.search && typeof MediaRecorder !== 'undefined') {
        const recParam = new URLSearchParams(window.location.search).get('record');
        const rawSec = recParam ? Number(recParam) : 0;
        if (Number.isFinite(rawSec) && rawSec > 0) {
          const sec = Math.max(2, Math.min(30, rawSec));
          setTimeout(() => {
            try {
              const stream = (dom as any).captureStream?.(30);
              if (!stream) return;
              const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
              const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
              const rec = mimeType
                ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5_000_000 })
                : new MediaRecorder(stream, { videoBitsPerSecond: 5_000_000 });
              const chunks: BlobPart[] = [];
              rec.ondataavailable = (ev: BlobEvent) => {
                if (ev.data && ev.data.size > 0) chunks.push(ev.data);
              };
              rec.onstop = () => {
                try {
                  const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
                  fetch('http://127.0.0.1:9998/upload', { method: 'POST', body: blob })
                    .catch(() => {})
                    .finally(() => {
                      try {
                        document.title = 'RECORDING_DONE_' + blob.size;
                      } catch {}
                    });
                } catch {}
              };
              rec.start(250);
              setTimeout(() => {
                try {
                  if (rec.state !== 'inactive') rec.stop();
                } catch {}
              }, sec * 1000);
            } catch {}
          }, 2000);
        }
      }
    } catch {
      // Ignore recording errors
    }
  }, []);

  useEffect(() => {
    if (quality) {
      updateCachedConfigs(quality);
    }
  }, [quality]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const search = window.location?.search || '';
    if (!search.includes('record=') && typeof document !== 'undefined') {
      document.title = 'Beavers Dam It!';
    }
    if (!search) return;
    try {
      const params = new URLSearchParams(search);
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

      const enableAutopilot = params.get('autopilot') === '1';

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

      let nextFlyoverSeg: number | null = null;
      if (params.get('bird') === '1') {
        nextGameState = 'bird_ride';
      } else if (params.get('report') === '1') {
        nextGameState = 'report';
        const segParam = params.get('segment');
        if (segParam !== null) {
          const parsedSeg = parseInt(segParam, 10);
          if (parsedSeg >= 0 && parsedSeg <= 3) {
            nextFlyoverSeg = parsedSeg;
          }
        }
      } else if (params.get('autostart') === '1' && store.gameState === 'start_menu') {
        nextGameState = 'playing';
      }

      const todParam = params.get('tod');
      let nextTod: number | null = null;
      if (todParam === 'dawn') nextTod = 0.97;
      else if (todParam === 'dusk') nextTod = 0.76;
      else if (todParam === 'night') nextTod = 0.89;
      else if (todParam === 'day') nextTod = 0.35;
      else if (todParam !== null) {
        const parsedTod = Number(todParam);
        if (Number.isFinite(parsedTod)) nextTod = ((parsedTod % 1) + 1) % 1;
      }

      if (settingsChanged || nextPlayerPos || nextGameState !== store.gameState || nextFlyoverSeg !== null || nextTod !== null || enableAutopilot) {
        useGameStore.setState(s => ({
          ...(settingsChanged ? { settings: { ...s.settings, ...nextSettings } } : {}),
          ...(nextPlayerPos ? { playerPosition: nextPlayerPos } : {}),
          ...(nextGameState !== store.gameState ? { gameState: nextGameState } : {}),
          ...(enableAutopilot ? { autopilot: true } : {}),
          ...(nextTod !== null ? { timeOfDay: nextTod } : {}),
          ...(nextFlyoverSeg !== null
            ? {
                flyoverSegment: nextFlyoverSeg,
                flyoverProgress: 0,
                flyoverComplete: false,
                flyoverSeekToken: s.flyoverSeekToken + 1,
              }
            : {}),
        }));
      }
    } catch {
      // Ignore malformed URL query parameters
    }
  }, []);

  return (
    <>
      <WebGLErrorBoundary onRetry={() => setCanvasKey((k) => k + 1)}>
        <Canvas
          key={canvasKey}
          {...({ pointerEvents: 'none' } as any)}
          style={{ pointerEvents: 'none' }}
          dpr={[1, gfx.dprMax]}
          shadows={gfx.shadowsEnabled}
          camera={{ position: [0, 10, 20], fov: 60 }}
          gl={{
            antialias: gfx.antiAlias,
            preserveDrawingBuffer:
              Platform.OS === 'web' &&
              typeof window !== 'undefined' &&
              !!window.location?.search?.includes('capture=1'),
            powerPreference: 'high-performance',
            failIfMajorPerformanceCaveat: false,
          }}
          onCreated={handleCanvasCreated}
        >
        {showStats && <PerfProbe />}
        <fog attach="fog" args={['#cfe4f2', gfx.fogNear, gfx.fogFar]} />
        <color attach="background" args={['#cfe4f2']} />
        <Suspense fallback={null}>
          {gameState === 'start_menu' ? (
            <StartScreenScene />
          ) : (
            <>
              <SkyDome />
              {gfx.useEnvironmentMap && <Environment preset="forest" />}
              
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
      </WebGLErrorBoundary>
      {showStats && <PerfOverlayUI />}
      {webglLost && (
        <View style={webglStyles.banner}>
          <Text style={webglStyles.title}>WebGL Graphics Context Interrupted</Text>
          <Text style={webglStyles.body}>
            Close extra 3D browser tabs or tap below to restore the river view.
          </Text>
          <TouchableOpacity
            style={webglStyles.btn}
            onPress={() => {
              setWebglLost(false);
              setCanvasKey((k) => k + 1);
            }}
          >
            <Text style={webglStyles.btnText}>Reload 3D View</Text>
          </TouchableOpacity>
        </View>
      )}
    </>
  );
}

const webglStyles = StyleSheet.create({
  fallbackRoot: {
    flex: 1,
    backgroundColor: '#0f172a',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  banner: {
    position: 'absolute',
    top: '34%',
    left: 24,
    right: 24,
    backgroundColor: 'rgba(15, 23, 42, 0.94)',
    borderRadius: 14,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#38bdf8',
    zIndex: 999,
  },
  title: { color: '#f8fafc', fontSize: 16, fontWeight: '800', marginBottom: 6 },
  body: { color: '#cbd5e1', fontSize: 13, textAlign: 'center', marginBottom: 8 },
  detail: { color: '#94a3b8', fontSize: 11, textAlign: 'center', marginBottom: 14 },
  btn: { backgroundColor: '#0284c7', paddingHorizontal: 18, paddingVertical: 10, borderRadius: 8 },
  btnText: { color: '#fff', fontSize: 13, fontWeight: '800' },
});
