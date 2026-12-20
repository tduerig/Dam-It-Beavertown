import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import {
  buildBeaverGeometry,
  WILDLIFE_GEOMETRY_BUILDERS,
} from '../src/components/WildlifeRenderer';
import {
  BestiarySpeciesId,
  getBestiaryCatalog,
  ResolvedBestiaryEntry,
} from '../src/utils/bestiaryCatalog';

/**
 * /bestiary-studio — Isolated 3D Wildlife Studio & Field Manual Portrait Renderer
 *
 * Uses the exact live geometry builders from `WildlifeRenderer.tsx` (zero duplication)
 * and computes exact bounding-box framing automatically so any future species added to
 * `WildlifeSpeciesId` + `bestiaryCatalog.ts` renders cleanly on the first try.
 *
 * URL params:
 *   ?species=<id>  Select initial species (default: beaver)
 *   ?clean=1       Hide UI chrome for pure isolated studio portrait capture
 */

declare global {
  interface Window {
    __BESTIARY_CATALOG__?: ResolvedBestiaryEntry[];
    __BESTIARY_READY__?: string | null;
    __SELECT_SPECIES__?: (id: string) => void;
  }
}

function buildGeometryForSpecies(id: BestiarySpeciesId): THREE.BufferGeometry {
  if (id === 'beaver') return buildBeaverGeometry();
  return WILDLIFE_GEOMETRY_BUILDERS[id]();
}

interface StudioStageProps {
  entry: ResolvedBestiaryEntry;
  cleanMode: boolean;
  onRendered: (id: string) => void;
}

function StudioStage({ entry, cleanMode, onRendered }: StudioStageProps) {
  const { camera } = useThree();
  const groupRef = useRef<THREE.Group>(null);
  const renderedIdRef = useRef<string | null>(null);
  const frameCountRef = useRef(0);

  // Build live species geometry and normalize it onto the studio plinth
  const { geometry, radius, plinthRadius, centerOffset } = useMemo(() => {
    const raw = buildGeometryForSpecies(entry.id);
    raw.computeBoundingBox();
    const box = raw.boundingBox ?? new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);

    // Center X/Z at origin and rest box.min.y cleanly at y = 0 + hoverHeight
    const hover = entry.studioResolved.hoverHeight;
    const offset = new THREE.Vector3(-center.x, -box.min.y + hover, -center.z);
    raw.translate(offset.x, offset.y, offset.z);
    raw.computeBoundingBox();
    raw.computeBoundingSphere();

    const sphereRadius = Math.max(0.28, raw.boundingSphere?.radius ?? 1.0);
    const maxHoriz = Math.max(size.x, size.z);
    const pRadius = Math.max(sphereRadius * 0.92, maxHoriz * 0.65, 0.45);
    const visualCenterY = (size.y * 0.5) + hover;

    return {
      geometry: raw,
      radius: sphereRadius,
      plinthRadius: pRadius,
      centerOffset: new THREE.Vector3(0, visualCenterY, 0),
    };
  }, [entry.id, entry.studioResolved.hoverHeight]);

  useEffect(() => {
    renderedIdRef.current = null;
    frameCountRef.current = 0;
    if (typeof window !== 'undefined') {
      window.__BESTIARY_READY__ = null;
    }
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  // Auto-frame perspective camera to fit bounding sphere cleanly at the 3/4 hero angle
  useEffect(() => {
    const persp = camera as THREE.PerspectiveCamera;
    const fovRad = THREE.MathUtils.degToRad(persp.fov || 36);
    const aspect = persp.aspect || (4 / 3);
    const halfMinFov = Math.atan(Math.tan(fovRad * 0.5) * Math.min(1, aspect));
    const baseDist = (radius / Math.sin(halfMinFov)) * entry.studioResolved.zoom;

    const az = THREE.MathUtils.degToRad(entry.studioResolved.azimuthDeg);
    const el = THREE.MathUtils.degToRad(entry.studioResolved.elevationDeg);

    const cx = Math.sin(az) * Math.cos(el) * baseDist;
    const cy = centerOffset.y + Math.sin(el) * baseDist;
    const cz = Math.cos(az) * Math.cos(el) * baseDist;

    persp.position.set(cx, cy, cz);
    persp.near = Math.max(0.02, baseDist * 0.05);
    persp.far = Math.max(50, baseDist * 10);
    persp.lookAt(0, centerOffset.y * 0.94, 0);
    persp.updateProjectionMatrix();
  }, [camera, entry, radius, centerOffset]);

  useFrame((_, delta) => {
    if (!cleanMode && groupRef.current) {
      groupRef.current.rotation.y += Math.min(delta, 0.05) * 0.45;
    } else if (groupRef.current) {
      groupRef.current.rotation.y = 0;
    }

    frameCountRef.current += 1;
    if (frameCountRef.current >= 3 && renderedIdRef.current !== entry.id) {
      renderedIdRef.current = entry.id;
      onRendered(entry.id);
    }
  });

  const pitchRad = THREE.MathUtils.degToRad(entry.studioResolved.pitchDeg);
  const emissiveBoost = entry.studioResolved.emissiveIntensity;

  return (
    <>
      {/* Studio 3-point lighting */}
      <hemisphereLight args={['#f8fafc', '#334155', 0.95]} />
      <directionalLight
        position={[radius * 3.2, radius * 4.5, radius * 3.0]}
        intensity={1.55}
        color="#fff8ee"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-near={0.1}
        shadow-camera-far={radius * 18}
        shadow-camera-left={-radius * 2.5}
        shadow-camera-right={radius * 2.5}
        shadow-camera-top={radius * 2.5}
        shadow-camera-bottom={-radius * 2.5}
        shadow-bias={-0.0005}
      />
      <directionalLight
        position={[-radius * 3.5, radius * 2.2, -radius * 2.8]}
        intensity={0.75}
        color="#bae6fd"
      />
      <directionalLight
        position={[0, -radius * 1.5, radius * 2.5]}
        intensity={0.25}
        color="#fde68a"
      />

      {/* Creature + Studio Turntable Plinth */}
      <group ref={groupRef}>
        <mesh
          geometry={geometry}
          castShadow
          receiveShadow
          rotation={[pitchRad, 0, 0]}
        >
          <meshStandardMaterial
            vertexColors
            roughness={0.62}
            metalness={0.06}
            emissive={emissiveBoost > 0 ? '#fde047' : '#000000'}
            emissiveIntensity={emissiveBoost}
          />
        </mesh>

        {/* Sleek circular studio plinth */}
        <mesh position={[0, -radius * 0.09, 0]} receiveShadow>
          <cylinderGeometry args={[plinthRadius, plinthRadius * 1.08, radius * 0.18, 48]} />
          <meshStandardMaterial color="#1e293b" roughness={0.78} metalness={0.12} />
        </mesh>
        {/* Subtle rim ring on plinth */}
        <mesh position={[0, -0.002, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[plinthRadius * 0.93, plinthRadius * 0.99, 48]} />
          <meshBasicMaterial color={entry.palette.accent} transparent opacity={0.45} />
        </mesh>
      </group>
    </>
  );
}

export default function BestiaryStudioPage() {
  const catalog = useMemo(() => getBestiaryCatalog(), []);

  // SSR-safe initial state (matches static pre-render HTML, avoiding React #418 hydration mismatch)
  const [selectedId, setSelectedId] = useState<BestiarySpeciesId>('beaver');
  const [cleanMode, setCleanMode] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const req = params.get('species');
    const valid = catalog.find((c) => c.id === req)?.id;
    if (valid && valid !== 'beaver') {
      setSelectedId(valid);
    }
    if (params.get('clean') === '1') {
      setCleanMode(true);
    }
  }, [catalog]);

  const activeEntry = useMemo(
    () => catalog.find((c) => c.id === selectedId) ?? catalog[0],
    [catalog, selectedId]
  );

  // Expose catalog & instant species switcher for zero-reload Playwright manual generation
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.__BESTIARY_CATALOG__ = catalog;
    window.__SELECT_SPECIES__ = (id: string) => {
      const match = catalog.find((c) => c.id === id);
      if (match) {
        setSelectedId((prev) => {
          if (prev === match.id) {
            return prev;
          }
          window.__BESTIARY_READY__ = null;
          return match.id;
        });
      }
    };
  }, [catalog]);

  const handleRendered = (id: string) => {
    if (typeof window !== 'undefined') {
      window.__BESTIARY_READY__ = id;
    }
  };

  // Optional zero-dep auto-capture hook: ?clean=1&capture=salmon,woodpecker,insect&port=9997
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location?.search) return;
    const params = new URLSearchParams(window.location.search);
    const captureList = params.get('capture');
    if (!captureList) return;
    const port = params.get('port') || '9997';
    const ids = captureList.split(',').map((s) => s.trim()).filter(Boolean);
    if (!ids.length) return;

    let cancelled = false;
    (async () => {
      for (const id of ids) {
        if (cancelled) break;
        const entry = catalog.find((c) => c.id === id);
        if (!entry) continue;
        window.__BESTIARY_READY__ = null;
        setSelectedId(entry.id);
        for (let i = 0; i < 80; i++) {
          if (cancelled) return;
          if (window.__BESTIARY_READY__ === entry.id) break;
          await new Promise((r) => setTimeout(r, 80));
        }
        await new Promise((r) => setTimeout(r, 120));
        const glCanvas = document.querySelector('canvas');
        if (!glCanvas) continue;
        const out = document.createElement('canvas');
        out.width = 720;
        out.height = 540;
        const ctx = out.getContext('2d');
        if (!ctx) continue;
        const grad = ctx.createRadialGradient(360, 227, 20, 360, 227, 460);
        grad.addColorStop(0, entry.studioResolved.backdropBottom);
        grad.addColorStop(0.78, entry.studioResolved.backdropTop);
        grad.addColorStop(1, entry.studioResolved.backdropTop);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 720, 540);
        ctx.drawImage(glCanvas, 0, 0, 720, 540);
        const blob: Blob | null = await new Promise((res) => out.toBlob(res, 'image/png'));
        if (blob) {
          await fetch(`http://127.0.0.1:${port}/upload/${entry.id}`, {
            method: 'POST',
            body: blob,
          }).catch(() => {});
        }
      }
      if (!cancelled) {
        document.title = 'BESTIARY_CAPTURE_DONE_' + ids.length;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [catalog]);

  const bgGradient = `radial-gradient(circle at 50% 42%, ${activeEntry.studioResolved.backdropBottom} 0%, ${activeEntry.studioResolved.backdropTop} 78%)`;

  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        background: bgGradient,
        position: 'relative',
        overflow: 'hidden',
        fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
        color: '#f8fafc',
      }}
    >
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ fov: 36, position: [3, 2, 4] }}
        gl={{
          antialias: false,
          alpha: true,
          preserveDrawingBuffer: true,
          powerPreference: 'high-performance',
        }}
        style={{ width: '100%', height: '100%' }}
      >
        <StudioStage entry={activeEntry} cleanMode={cleanMode} onRendered={handleRendered} />
      </Canvas>

      {/* Subtle corner badge in clean mode for museum plate identification, or omit for raw portrait */}
      {!cleanMode && (
        <>
          <div
            style={{
              position: 'absolute',
              top: 16,
              left: 16,
              right: 16,
              display: 'flex',
              flexWrap: 'wrap',
              gap: 6,
              zIndex: 10,
            }}
          >
            {catalog.map((item) => {
              const active = item.id === activeEntry.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setSelectedId(item.id)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: 999,
                    border: active ? '1px solid #f59e0b' : '1px solid rgba(255,255,255,0.16)',
                    background: active ? 'rgba(245,158,11,0.22)' : 'rgba(15,23,42,0.72)',
                    color: '#f8fafc',
                    fontSize: 12,
                    fontWeight: active ? 700 : 500,
                    cursor: 'pointer',
                  }}
                >
                  {item.emoji} {item.name}
                </button>
              );
            })}
          </div>

          <div
            style={{
              position: 'absolute',
              bottom: 16,
              left: 16,
              maxWidth: 480,
              background: 'rgba(15,23,42,0.84)',
              border: '1px solid rgba(255,255,255,0.14)',
              borderRadius: 12,
              padding: 16,
              zIndex: 10,
            }}
          >
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1.2, color: '#fbbf24' }}>
              {activeEntry.biomeGroup} · {activeEntry.role}
            </div>
            <div style={{ fontSize: 22, fontWeight: 800, marginTop: 2 }}>
              {activeEntry.emoji} {activeEntry.name}
            </div>
            <div style={{ fontSize: 12, fontStyle: 'italic', color: '#94a3b8', marginBottom: 8 }}>
              {activeEntry.scientificName}
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.45, color: '#e2e8f0' }}>{activeEntry.summary}</div>
          </div>
        </>
      )}
    </div>
  );
}
