import { useRef, useEffect, useState } from 'react';
import { View, Text, StyleSheet, Platform, useWindowDimensions } from 'react-native';
import { useFrame, useThree } from '@react-three/fiber';
import { useGameStore } from '../store';

/**
 * PerfOverlay — Live performance HUD
 * 
 * Replaces drei <Stats> with a purpose-built overlay showing:
 * - Frame time (ms) with color coding
 * - FPS (rolling 60-frame average)
 * - Draw calls
 * - Active entities
 * - JS heap (web only)
 * - Current quality tier display
 * 
 * Toggled via settings.showStatsOverlay
 */

// Module-scope perf counters shared between the 3D hook and the 2D overlay
let _frameTimeMs = 0;
let _fps = 60;
let _fpsP50 = 60;
let _fpsP5 = 60;
let _drawCalls = 0;
let _triangles = 0;
let _waterTickMs = 0;
let _wildlifeTickMs = 0;

// FPS rolling buffer (zero-allocation scratch buffer for percentile sort)
const FPS_BUFFER_SIZE = 120;
const _frameTimes: Float32Array = new Float32Array(FPS_BUFFER_SIZE).fill(16.6);
const _sortedFps: Float32Array = new Float32Array(FPS_BUFFER_SIZE).fill(60);
let _frameIdx = 0;
let _sampleCount = 0;

// Export for WaterRenderer to stamp its tick cost
export function reportWaterTickCost(ms: number) {
  _waterTickMs = ms;
}

// Export for WildlifeRenderer to stamp its tick cost
export function reportWildlifeTickCost(ms: number) {
  _wildlifeTickMs = ms;
}

/**
 * 3D component that runs inside the Canvas to read gl.info each frame.
 * Must be a child of <Canvas>.
 */
export function PerfProbe() {
  const { gl } = useThree();
  const lastTime = useRef(typeof performance !== 'undefined' ? performance.now() : Date.now());

  useFrame(() => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dt = now - lastTime.current;
    lastTime.current = now;

    if (dt > 0 && dt < 2000) {
      _frameTimeMs = dt;
      _frameTimes[_frameIdx % FPS_BUFFER_SIZE] = dt;
      _frameIdx++;
      if (_sampleCount < FPS_BUFFER_SIZE) _sampleCount++;
    }

    // Rolling average FPS (guard division by zero)
    let sum = 0;
    const n = _sampleCount || 1;
    for (let i = 0; i < n; i++) sum += _frameTimes[i];
    const avgMs = sum / n;
    _fps = avgMs > 0 ? Math.round(1000 / avgMs) : 60;

    _drawCalls = gl?.info?.render?.calls ?? 0;
    _triangles = gl?.info?.render?.triangles ?? 0;
  });

  return null;
}

/**
 * 2D overlay component placed outside the Canvas.
 * Polls the module-scope counters on a timer.
 */
export function PerfOverlayUI() {
  const { height: winHeight } = useWindowDimensions();
  const isCompactHeight = winHeight < 500;
  const [frameTime, setFrameTime] = useState(0);
  const [fps, setFps] = useState(60);
  const [fpsP50, setFpsP50] = useState(60);
  const [fpsP5, setFpsP5] = useState(60);
  const [draws, setDraws] = useState(0);
  const [tris, setTris] = useState(0);
  const [waterTick, setWaterTick] = useState(0);
  const [wildlifeTick, setWildlifeTick] = useState(0);
  const [heap, setHeap] = useState(0);

  const quality = useGameStore(state => state.settings.quality);
  const logs = useGameStore(state => state.draggableLogs.length);
  const blocks = useGameStore(state => state.placedBlocks.length);

  useEffect(() => {
    const interval = setInterval(() => {
      const n = _sampleCount;
      if (n > 0) {
        for (let i = 0; i < n; i++) {
          _sortedFps[i] = _frameTimes[i] > 0 ? 1000 / _frameTimes[i] : 60;
        }
        // Sort only the active slice in-place
        const view = _sortedFps.subarray(0, n);
        view.sort();
        _fpsP5 = Math.round(view[Math.floor(n * 0.05)]);
        _fpsP50 = Math.round(view[Math.floor(n * 0.50)]);
      }

      setFrameTime(+_frameTimeMs.toFixed(1));
      setFps(_fps);
      setFpsP50(_fpsP50);
      setFpsP5(_fpsP5);
      setDraws(_drawCalls);
      setTris(_triangles);
      setWaterTick(+_waterTickMs.toFixed(1));
      setWildlifeTick(+_wildlifeTickMs.toFixed(2));

      if (Platform.OS === 'web' && typeof performance !== 'undefined' && (performance as any).memory) {
        setHeap(Math.round((performance as any).memory.usedJSHeapSize / 1048576));
      }
    }, 200); // 5Hz update to avoid overhead

    return () => clearInterval(interval);
  }, []);

  const ftColor = frameTime <= 10 ? '#4ade80' : frameTime <= 16.6 ? '#facc15' : '#ef4444';

  return (
    <View
      pointerEvents="none"
      style={[
        styles.container,
        isCompactHeight && { top: 48, right: 8, paddingVertical: 4, paddingHorizontal: 7 },
      ]}
    >
      <Text style={[styles.metric, { color: ftColor }]}>
        {frameTime}ms
      </Text>
      <Text style={styles.metric}>{fps} FPS (P50:{fpsP50} P5:{fpsP5})</Text>
      <Text style={styles.metric}>DC: {draws}</Text>
      <Text style={styles.metric}>△: {(tris / 1000).toFixed(0)}k</Text>
      <Text style={styles.metric}>💧: {waterTick}ms</Text>
      <Text style={styles.metric}>🐾: {wildlifeTick}ms</Text>
      {heap > 0 && <Text style={styles.metric}>Heap: {heap}MB</Text>}
      <Text style={styles.dim}>Logs:{logs} Blk:{blocks}</Text>
      <Text style={styles.dim}>
        S:{(quality?.simulation?.[0] ?? 'h').toUpperCase()} G:{(quality?.graphics?.[0] ?? 'h').toUpperCase()} R:{(quality?.rendering?.[0] ?? 'h').toUpperCase()}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 60,
    right: 16,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    zIndex: 999,
    gap: 1,
  },
  metric: {
    color: '#e2e8f0',
    fontSize: 11,
    fontWeight: '700',
    fontFamily: Platform.OS === 'web' ? 'monospace' : undefined,
  },
  dim: {
    color: '#94a3b8',
    fontSize: 10,
    fontFamily: Platform.OS === 'web' ? 'monospace' : undefined,
  },
});
