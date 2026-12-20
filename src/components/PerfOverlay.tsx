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
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        (window as any).__BEAVER_PERF__ = {
          fps: _fps,
          fpsP50: _fpsP50,
          fpsP5: _fpsP5,
          frameTimeMs: +_frameTimeMs.toFixed(2),
          drawCalls: _drawCalls,
          triangles: _triangles,
          waterTickMs: +_waterTickMs.toFixed(2),
          wildlifeTickMs: +_wildlifeTickMs.toFixed(2),
        };
      }

      if (Platform.OS === 'web' && typeof performance !== 'undefined' && (performance as any).memory) {
        setHeap(Math.round((performance as any).memory.usedJSHeapSize / 1048576));
      }
    }, 200); // 5Hz update to avoid overhead

    return () => clearInterval(interval);
  }, []);

  // Optional zero-dep headless recording hook: ?record=<name>&port=9998
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const recName = params.get('record');
    if (!recName) return;
    const port = params.get('port') || '9998';
    const durMs = Math.min(15000, Math.max(3000, (Number(params.get('dur')) || 8) * 1000));
    let cancelled = false;

    const timer = setTimeout(() => {
      if (cancelled) return;
      const canvas = document.querySelector('canvas') as HTMLCanvasElement | null;
      if (!canvas || typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
        document.title = 'RECORD_ERROR:no_canvas_or_mediarecorder';
        return;
      }
      const samples: Array<Record<string, number>> = [];
      const sampleInterval = setInterval(() => {
        const p = (window as any).__BEAVER_PERF__;
        if (p) samples.push({ t: Date.now(), ...p });
      }, 500);

      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
        ? 'video/webm;codecs=vp8'
        : 'video/webm';
      const stream = canvas.captureStream(30);
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_000_000 });
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = async () => {
        clearInterval(sampleInterval);
        try {
          const blob = new Blob(chunks, { type: mimeType });
          await fetch(`http://127.0.0.1:${port}/save/${recName}.webm`, { method: 'POST', body: blob });
          await fetch(`http://127.0.0.1:${port}/save/${recName}.json`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: recName, canvasW: canvas.width, canvasH: canvas.height, samples }),
          });
          document.title = `RECORD_DONE:${recName}`;
        } catch (err) {
          document.title = `RECORD_ERROR:${String(err)}`;
        }
      };
      document.title = `RECORDING:${recName}`;
      recorder.start(250);
      setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop();
      }, durMs);
    }, 3000);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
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
