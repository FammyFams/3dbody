import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { GizmoHelper, GizmoViewport, OrbitControls, useProgress } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { assetUrl } from '@/lib/paths';
import './Viewport.css';

export type ViewportTheme = 'light' | 'dark';

export interface ViewportProps {
  theme: ViewportTheme;
  resetSignal: number;
  isMobile: boolean;
}

interface ScenePalette {
  background: string;
  sky: string;
  ground: string;
  gridMajor: string;
  gridMinor: string;
  gizmoLabel: string;
}

const SCENE_PALETTES: Record<ViewportTheme, ScenePalette> = {
  light: {
    background: '#ebeff3',
    sky: '#ffffff',
    ground: '#cdd6df',
    gridMajor: '#aebbc8',
    gridMinor: '#d3dce4',
    gizmoLabel: '#ffffff',
  },
  dark: {
    background: '#121820',
    sky: '#dce5f0',
    ground: '#1d2733',
    gridMajor: '#384a5e',
    gridMinor: '#212c38',
    gizmoLabel: '#ffffff',
  },
};

const DEFAULT_CAMERA_POSITION: [number, number, number] = [0, 1.35, 3.2];

function detectWebGLSupport(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  try {
    const hasCtor =
      typeof window.WebGL2RenderingContext !== 'undefined' ||
      typeof window.WebGLRenderingContext !== 'undefined';
    if (!hasCtor) {
      return false;
    }
    const probeCanvas = document.createElement('canvas');
    const context =
      probeCanvas.getContext('webgl2') ??
      probeCanvas.getContext('webgl') ??
      probeCanvas.getContext('experimental-webgl');
    if (!context) {
      return false;
    }
    if ('getExtension' in context && typeof context.getExtension === 'function') {
      const loseExt = context.getExtension('WEBGL_lose_context') as {
        loseContext?: () => void;
      } | null;
      loseExt?.loseContext?.();
    }
    return true;
  } catch {
    return false;
  }
}

interface StudioSceneProps {
  palette: ScenePalette;
  resetSignal: number;
  isMobile: boolean;
  prefersReducedMotion: boolean;
}

function StudioScene({
  palette,
  resetSignal,
  isMobile,
  prefersReducedMotion,
}: StudioSceneProps) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { camera, invalidate } = useThree();

  useEffect(() => {
    invalidate();
  }, [palette, isMobile, invalidate]);

  useEffect(() => {
    if (resetSignal === 0) return;
    camera.position.set(...DEFAULT_CAMERA_POSITION);
    camera.lookAt(0, 0, 0);
    if (controlsRef.current) {
      controlsRef.current.target.set(0, 0, 0);
      controlsRef.current.update();
    }
    invalidate();
  }, [resetSignal, camera, invalidate]);

  const gizmoMargin: [number, number] = isMobile ? [56, 112] : [64, 64];

  return (
    <>
      <color attach="background" args={[palette.background]} />
      <hemisphereLight args={[palette.sky, palette.ground, 0.9]} />
      <directionalLight position={[4, 6, 5]} intensity={1.05} />
      <directionalLight position={[-4, 3, -4]} intensity={0.4} />
      <gridHelper args={[6, 12, palette.gridMajor, palette.gridMinor]} position={[0, 0, 0]} />
      <OrbitControls
        ref={controlsRef}
        makeDefault
        enableDamping={!prefersReducedMotion}
        dampingFactor={0.08}
        enablePan
        minDistance={0.6}
        maxDistance={12}
      />
      <GizmoHelper alignment="bottom-right" margin={gizmoMargin}>
        <GizmoViewport
          axisColors={['#c42b2b', '#3d7d52', '#2b5fa8']}
          labelColor={palette.gizmoLabel}
        />
      </GizmoHelper>
    </>
  );
}

function LoadingOverlay() {
  const { active, progress, item } = useProgress();
  const rounded = Math.round(progress);

  return (
    <div
      className={active ? 'viewport-overlay viewport-overlay--loading' : 'sr-only'}
      role="status"
      aria-live="polite"
    >
      {active ? (
        <div className="viewport-message">
          <h2>Loading 3D assets</h2>
          <p>{item ? `Loading ${item} (${rounded}%)` : `Preparing viewport (${rounded}%)`}</p>
          <div className="viewport-progress-track" aria-hidden="true">
            <div className="viewport-progress-fill" style={{ width: `${rounded}%` }} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function Viewport({ theme, resetSignal, isMobile }: ViewportProps) {
  const [webglSupported] = useState<boolean>(() => detectWebGLSupport());
  const [contextLost, setContextLost] = useState(false);
  const [canvasKey, setCanvasKey] = useState(0);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const cleanupContextListenersRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches);
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => {
      mediaQuery.removeEventListener('change', handleChange);
    };
  }, []);

  useEffect(() => {
    return () => {
      cleanupContextListenersRef.current?.();
      cleanupContextListenersRef.current = null;
    };
  }, []);

  const palette = useMemo(() => SCENE_PALETTES[theme], [theme]);

  const handleManualRestore = useCallback(() => {
    cleanupContextListenersRef.current?.();
    cleanupContextListenersRef.current = null;
    setContextLost(false);
    setCanvasKey((current) => current + 1);
  }, []);

  if (!webglSupported) {
    return (
      <div className="viewport-root" role="region" aria-label="3D anatomy viewport unavailable">
        <div className="viewport-overlay">
          <div className="viewport-message" role="status">
            <h2>WebGL is unavailable</h2>
            <p>
              This browser or device does not currently expose a WebGL rendering context for the 3D
              atlas viewport.
            </p>
            <p>
              Use the text browser in the Systems and Regions panel once anatomy datasets are
              loaded, or check browser hardware acceleration settings.
            </p>
            <div className="viewport-message-actions">
              <a href={assetUrl('about')}>About 3D Body</a>
              <a href={assetUrl('credits')}>Credits &amp; Licenses</a>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="viewport-root" role="region" aria-label="Interactive 3D anatomy viewport">
      <div className="viewport-canvas-wrap">
        <Canvas
          key={canvasKey}
          frameloop="demand"
          dpr={[1, 2]}
          camera={{ position: DEFAULT_CAMERA_POSITION, fov: 40, near: 0.05, far: 100 }}
          gl={{ antialias: true, powerPreference: 'high-performance' }}
          onCreated={({ gl, invalidate }) => {
            cleanupContextListenersRef.current?.();
            const domElement = gl.domElement;

            const handleContextLost = (event: Event) => {
              event.preventDefault();
              setContextLost(true);
            };

            const handleContextRestored = () => {
              setContextLost(false);
              invalidate();
            };

            domElement.addEventListener('webglcontextlost', handleContextLost, false);
            domElement.addEventListener('webglcontextrestored', handleContextRestored, false);

            cleanupContextListenersRef.current = () => {
              domElement.removeEventListener('webglcontextlost', handleContextLost, false);
              domElement.removeEventListener('webglcontextrestored', handleContextRestored, false);
            };
          }}
        >
          <Suspense fallback={null}>
            <StudioScene
              palette={palette}
              resetSignal={resetSignal}
              isMobile={isMobile}
              prefersReducedMotion={prefersReducedMotion}
            />
          </Suspense>
        </Canvas>
      </div>

      <LoadingOverlay />

      {contextLost ? (
        <div className="viewport-overlay" role="alert">
          <div className="viewport-message">
            <h2>3D viewport context lost</h2>
            <p>
              The browser paused or reset the WebGL context. Automatic restoration has been
              requested.
            </p>
            <div className="viewport-message-actions">
              <button
                type="button"
                className="viewport-action-btn"
                onClick={handleManualRestore}
              >
                Restore viewport
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="viewport-hint" aria-hidden="true">
        {isMobile
          ? 'Drag to orbit · Pinch to zoom'
          : 'Drag to orbit · Scroll to zoom · Right-drag to pan'}
      </div>
    </div>
  );
}
