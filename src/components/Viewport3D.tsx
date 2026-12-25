import {
  type ComponentRef,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import {
  ContactShadows,
  Environment,
  GizmoHelper,
  GizmoViewport,
  Grid,
  Html,
  Lightformer,
  OrbitControls,
} from '@react-three/drei';
import * as THREE from 'three';
import { AlertTriangle, Layers, MousePointerClick, Scissors } from 'lucide-react';
import {
  DEFAULT_BATCH_PLATE,
  type BatchPlateConfig,
  type ClickerBuildResult,
  type ColorLayerSpec,
  type KeyringConfig,
  type Mesh3DConfig,
  type MeshTransformSummary,
  type SwitchTolerances,
  type ViewportViewMode,
} from '../types/clicker';
import { computeBatchPlateLayout } from '../cad/batchPlate';
import { buildMeshOrientationMatrix } from '../generators/meshFit';
import {
  HIDDEN_BASE_FLOOR_MM,
  computeCrownKeyringTransform,
  computeSideKeyringPose,
  getBaseHeightMm,
  getHiddenBaseHeightMm,
  getHiddenPocketDepthMm,
} from '../cad/mxLayout';
import { MX_HOUSING_TOP_MM, MX_STEM_PROTRUSION_MM, MX_TRAVEL_MM } from '../cad/mxSwitch';
import { SwitchPreview3D, type SwitchPreviewHandle } from './SwitchPreview3D';
import { SliderField } from './ui/SliderField';

export interface MeshLivePreviewState {
  active: boolean;
  sourceGeometry: THREE.BufferGeometry;
  config: Mesh3DConfig;
  summary: MeshTransformSummary;
}

export interface KeyringLivePreviewState {
  active: boolean;
  keyring: KeyringConfig;
}

export interface Viewport3DProps {
  buildResult: ClickerBuildResult | null;
  tolerances: SwitchTolerances;
  viewMode: ViewportViewMode;
  onViewModeChange: (mode: ViewportViewMode) => void;
  isBuilding?: boolean;
  buildingLabel?: string;
  baseColorHex?: string;
  batchConfig?: BatchPlateConfig;
  meshLivePreview?: MeshLivePreviewState | null;
  keyringLivePreview?: KeyringLivePreviewState | null;
  /** @deprecated Top toolbar is rendered by App; retained for backwards compatibility. */
  hideTopToolbar?: boolean;
  soundEnabled?: boolean;
  onSoundEnabledChange?: (enabled: boolean) => void;
  resetCameraSignal?: number;
  leftOpen?: boolean;
  rightOpen?: boolean;
}

interface DimensionsMm {
  x: number;
  y: number;
  z: number;
}

interface BatchHudSummary {
  totalWidthMm: number;
  totalDepthMm: number;
  fitsBed: boolean;
  warningText: string | null;
}

const DEFAULT_CAMERA_POS = new THREE.Vector3(58, 48, 58);
const DEFAULT_TARGET_POS = new THREE.Vector3(0, 10, 0);
const DEFAULT_CAMERA_OFFSET = DEFAULT_CAMERA_POS.clone().sub(DEFAULT_TARGET_POS);
const PLATE_TARGET_POS = new THREE.Vector3(0, 5, 0);
const PLATE_CAMERA_POS = new THREE.Vector3(0, 92, 112);
const PLATE_CAMERA_OFFSET = PLATE_CAMERA_POS.clone().sub(PLATE_TARGET_POS);

/** Assigns a stable monotonic ID to each BufferGeometry without leaking memory. */
const geometryIdMap = new WeakMap<THREE.BufferGeometry, number>();
let nextGeometryId = 1;
function getGeometryId(geometry: THREE.BufferGeometry | null | undefined): number {
  if (!geometry) return 0;
  let id = geometryIdMap.get(geometry);
  if (id === undefined) {
    id = nextGeometryId++;
    geometryIdMap.set(geometry, id);
  }
  return id;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable || Boolean(target.closest('[contenteditable="true"]'));
}

/**
 * Default view, smoothly framed for tall/wide assemblies, exploded vertical separation,
 * and portrait mobile viewports (`aspect < 1`) so the clicker never clips off-screen.
 */
function frameAssembly(
  heightMm: number,
  spanMm: number,
  aspect = 1.6,
  explodedExtraMm = 0,
): { goalPos: THREE.Vector3; goalTarget: THREE.Vector3 } {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const portraitScale = safeAspect < 1 ? Math.max(1, 1.05 / Math.max(safeAspect, 0.42)) : 1;
  const effectiveHeightMm = heightMm + Math.max(0, explodedExtraMm);

  const heightZoom = (0.95 * effectiveHeightMm + 0.42 * spanMm) / 45;
  const widthZoom = (spanMm / (safeAspect < 1 ? 40 : 48)) * portraitScale;
  const explodedMinZoom = explodedExtraMm > 0 ? 1 + explodedExtraMm / 56 : 1;

  const zoom = THREE.MathUtils.clamp(
    Math.max(1, heightZoom, widthZoom, explodedMinZoom, portraitScale),
    1,
    3.8,
  );

  const goalTarget = DEFAULT_TARGET_POS.clone();
  goalTarget.y += Math.max(0, (effectiveHeightMm - 26) * 0.46);
  if (explodedExtraMm > 0) {
    goalTarget.y = Math.max(goalTarget.y, effectiveHeightMm * 0.44);
  }

  const goalPos = DEFAULT_CAMERA_OFFSET.clone().multiplyScalar(zoom).add(goalTarget);
  return { goalPos, goalTarget };
}

function framePlate(
  plateSpanMm: number,
  aspect = 1.6,
): { goalPos: THREE.Vector3; goalTarget: THREE.Vector3 } {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const portraitScale = safeAspect < 1 ? Math.max(1, 1.05 / Math.max(safeAspect, 0.42)) : 1;
  const zoom = THREE.MathUtils.clamp(Math.max(1, plateSpanMm / 76) * portraitScale, 1, 4.6);
  const goalTarget = PLATE_TARGET_POS.clone();
  const goalPos = PLATE_CAMERA_OFFSET.clone().multiplyScalar(zoom).add(goalTarget);
  return { goalPos, goalTarget };
}

/**
 * 100% local procedural studio IBL environment (no external HDRI URLs).
 * Memoized with zero changing props so the 6-face cubemap bakes once on mount.
 */
const StudioEnvironment = memo(function StudioEnvironment() {
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    invalidate();
  }, [invalidate]);

  return (
    <Environment resolution={256} frames={1}>
      {/* Overhead softbox key panel */}
      <Lightformer
        form="rect"
        intensity={2.1}
        color="#fffaf5"
        position={[0, 12, 4]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[18, 12, 1]}
      />
      {/* Warm studio side fill */}
      <Lightformer
        form="rect"
        intensity={1.3}
        color="#ffe4cc"
        position={[14, 5, 8]}
        scale={[10, 8, 1]}
        target={[0, 0, 0]}
      />
      {/* Cool rim strip for crisp silhouette separation */}
      <Lightformer
        form="rect"
        intensity={1.55}
        color="#cfe2ff"
        position={[-14, 6, -10]}
        scale={[14, 5, 1]}
        target={[0, 0, 0]}
      />
      {/* Subtle low fill ring to lift underside contrast on dark PLA */}
      <Lightformer
        form="ring"
        intensity={0.5}
        color="#e4e4e7"
        position={[0, -8, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[16, 16, 1]}
      />
    </Environment>
  );
});

/**
 * Demand-friendly contact shadows: re-bakes a single frame whenever `bakeKey`
 * changes without remounting WebGLRenderTargets, and invalidates immediately.
 */
const StudioContactShadows = memo(function StudioContactShadows({
  bakeKey,
}: {
  bakeKey: string;
}) {
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    invalidate();
    const rafId = window.requestAnimationFrame(() => invalidate());
    return () => window.cancelAnimationFrame(rafId);
  }, [bakeKey, invalidate]);

  return (
    <ContactShadows
      position={[0, 0.01, 0]}
      opacity={0.48}
      scale={120}
      blur={2.1}
      far={45}
      resolution={256}
      frames={1}
      color="#000000"
    />
  );
});

/**
 * WebAudio synthesizer for a crisp tactile Cherry MX Blue "clicky" sound.
 * Generates both downstroke snap + bottom-out thock and softer upstroke clack.
 */
function useMxBlueAudio() {
  const ctxRef = useRef<AudioContext | null>(null);
  const noiseBufferRef = useRef<AudioBuffer | null>(null);

  const ensureContext = useCallback((): AudioContext | null => {
    try {
      if (typeof window === 'undefined') return null;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;

      if (!ctxRef.current) {
        ctxRef.current = new AudioCtx();
      }
      const ctx = ctxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      if (!noiseBufferRef.current) {
        const length = Math.floor(ctx.sampleRate * 0.05);
        const buf = ctx.createBuffer(1, length, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < length; i++) {
          data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.004));
        }
        noiseBufferRef.current = buf;
      }
      return ctx;
    } catch {
      return null;
    }
  }, []);

  const playDownstroke = useCallback(
    (enabled: boolean) => {
      if (!enabled) return;
      const ctx = ensureContext();
      if (!ctx) return;

      try {
        const now = ctx.currentTime;

        // 1. Crisp click-jacket snap (bandpass noise burst)
        if (noiseBufferRef.current) {
          const noise = ctx.createBufferSource();
          noise.buffer = noiseBufferRef.current;
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(3900, now);
          filter.Q.setValueAtTime(2.6, now);
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0.32, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.016);
          noise.connect(filter).connect(gain).connect(ctx.destination);
          noise.start(now);
          noise.stop(now + 0.02);
        }

        // 2. High tactile metallic ping
        const ping = ctx.createOscillator();
        ping.type = 'triangle';
        ping.frequency.setValueAtTime(2550, now);
        ping.frequency.exponentialRampToValueAtTime(820, now + 0.018);
        const pingGain = ctx.createGain();
        pingGain.gain.setValueAtTime(0.14, now);
        pingGain.gain.exponentialRampToValueAtTime(0.001, now + 0.022);
        ping.connect(pingGain).connect(ctx.destination);
        ping.start(now);
        ping.stop(now + 0.024);

        // 3. Bottom-out plastic body "thock" slightly delayed (~18 ms)
        const thock = ctx.createOscillator();
        thock.type = 'sine';
        thock.frequency.setValueAtTime(195, now + 0.016);
        thock.frequency.exponentialRampToValueAtTime(88, now + 0.062);
        const thockGain = ctx.createGain();
        thockGain.gain.setValueAtTime(0.0001, now);
        thockGain.gain.setValueAtTime(0.28, now + 0.016);
        thockGain.gain.exponentialRampToValueAtTime(0.001, now + 0.072);
        thock.connect(thockGain).connect(ctx.destination);
        thock.start(now + 0.015);
        thock.stop(now + 0.075);
      } catch {
        // Silently ignore audio errors
      }
    },
    [ensureContext],
  );

  const playUpstroke = useCallback(
    (enabled: boolean) => {
      if (!enabled) return;
      const ctx = ensureContext();
      if (!ctx) return;

      try {
        const now = ctx.currentTime;

        if (noiseBufferRef.current) {
          const noise = ctx.createBufferSource();
          noise.buffer = noiseBufferRef.current;
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(2200, now);
          filter.Q.setValueAtTime(1.8, now);
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0.14, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
          noise.connect(filter).connect(gain).connect(ctx.destination);
          noise.start(now);
          noise.stop(now + 0.022);
        }

        const clack = ctx.createOscillator();
        clack.type = 'sine';
        clack.frequency.setValueAtTime(275, now);
        clack.frequency.exponentialRampToValueAtTime(125, now + 0.036);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.13, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
        clack.connect(gain).connect(ctx.destination);
        clack.start(now);
        clack.stop(now + 0.044);
      } catch {
        // Silently ignore audio errors
      }
    },
    [ensureContext],
  );

  useEffect(() => {
    return () => {
      if (ctxRef.current) {
        void ctxRef.current.close().catch(() => {});
        ctxRef.current = null;
      }
    };
  }, []);

  return { playDownstroke, playUpstroke };
}

/**
 * Wraps the cap for display: shares its position/normal buffers and only adds a colour attribute,
 * so repainting a filament never copies the mesh.
 */
function createPaintableCapGeometry(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const position = source.getAttribute('position');
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', source.getAttribute('normal'));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(position.count * 3), 3));
  geometry.boundingBox = source.boundingBox;
  geometry.boundingSphere = source.boundingSphere;
  return geometry;
}

/** Paints each triangle with the filament of the layer its centroid falls in. */
function paintCapGeometry(geometry: THREE.BufferGeometry, colorLayers: ColorLayerSpec[]): void {
  const position = geometry.getAttribute('position').array as Float32Array;
  const colorAttr = geometry.getAttribute('color') as THREE.BufferAttribute;
  const colors = colorAttr.array as Float32Array;
  const layers = [...colorLayers].sort((a, b) => a.zStartMm - b.zStartMm);
  const palette = layers.map((layer) => new THREE.Color(layer.colorHex || '#38bdf8'));
  if (palette.length === 0) palette.push(new THREE.Color('#38bdf8'));

  for (let p = 0; p < position.length; p += 9) {
    const z = (position[p + 2] + position[p + 5] + position[p + 8]) / 3;
    let index = 0;
    while (index + 1 < layers.length && z >= layers[index].zEndMm + 0.001) index++;
    const { r, g, b } = palette[index];
    for (let v = p; v < p + 9; v += 3) {
      colors[v] = r;
      colors[v + 1] = g;
      colors[v + 2] = b;
    }
  }
  colorAttr.needsUpdate = true;
}

/**
 * Partitions a non-indexed paintable cap BufferGeometry into N slices by assigning each
 * triangle to its nearest switch X center so individual keys animate independently.
 */
function partitionCapGeometryBySwitchX(
  source: THREE.BufferGeometry,
  switchPositionsX: number[],
): THREE.BufferGeometry[] {
  const count = switchPositionsX.length;
  const posAttr = source.getAttribute('position');
  const normAttr = source.getAttribute('normal');
  const colAttr = source.getAttribute('color');
  const pos = posAttr.array as Float32Array;
  const norm = normAttr.array as Float32Array;
  const col = colAttr ? (colAttr.array as Float32Array) : null;
  const triCount = Math.floor(pos.length / 9);

  const bucketsPos: number[][] = Array.from({ length: count }, () => []);
  const bucketsNorm: number[][] = Array.from({ length: count }, () => []);
  const bucketsCol: number[][] = Array.from({ length: count }, () => []);

  for (let t = 0; t < triCount; t++) {
    const p = t * 9;
    const cx = (pos[p] + pos[p + 3] + pos[p + 6]) / 3;
    let bestIdx = 0;
    let bestDist = Math.abs(cx - switchPositionsX[0]);
    for (let i = 1; i < count; i++) {
      const dist = Math.abs(cx - switchPositionsX[i]);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    const bp = bucketsPos[bestIdx];
    const bn = bucketsNorm[bestIdx];
    const bc = bucketsCol[bestIdx];
    for (let k = 0; k < 9; k++) {
      bp.push(pos[p + k]);
      bn.push(norm[p + k]);
      bc.push(col ? col[p + k] : 1);
    }
  }

  return bucketsPos.map((bp, i) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(bucketsNorm[i], 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(bucketsCol[i], 3));
    if (bp.length > 0) {
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
    }
    return geo;
  });
}

function getGeometryMetrics(geometry: THREE.BufferGeometry | null): {
  dims: DimensionsMm;
  center: THREE.Vector3;
  minZ: number;
  maxZ: number;
} | null {
  if (!geometry) return null;
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count === 0) return null;
  if (!geometry.boundingBox) {
    geometry.computeBoundingBox();
  }
  const box = geometry.boundingBox;
  if (!box) return null;
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  return {
    dims: { x: size.x, y: size.y, z: size.z },
    center,
    minZ: box.min.z,
    maxZ: box.max.z,
  };
}

interface SceneContentProps {
  buildResult: ClickerBuildResult | null;
  tolerances: SwitchTolerances;
  viewMode: ViewportViewMode;
  baseColorHex: string;
  batchConfig: BatchPlateConfig;
  meshLivePreview?: MeshLivePreviewState | null;
  keyringLivePreview?: KeyringLivePreviewState | null;
  explodedRatio: number;
  sectionOffsetMm: number;
  pressTriggerCount: number;
  soundEnabled: boolean;
  resetCameraSignal: number;
  leftOpen: boolean;
  rightOpen: boolean;
  onCapClickIncrement: () => void;
  onBatchHudChange: (hud: BatchHudSummary | null) => void;
  playDownstroke: (enabled: boolean) => void;
  playUpstroke: (enabled: boolean) => void;
}

function KeyringGhostOverlay({
  keyring,
  buildResult,
  baseHeightMm,
  basePos,
  capPos,
}: {
  keyring: KeyringConfig;
  buildResult: ClickerBuildResult;
  baseHeightMm: number;
  basePos: [number, number, number];
  capPos: [number, number, number];
}) {
  const { capGeometry, capBodyVertexCount, keyringAnchors } = buildResult;

  // Tapa sin la argolla ya fusionada: el aro fantasma se apoya en la figura, no en el aro anterior
  const capBody = useMemo(() => {
    const position = capGeometry.getAttribute('position').array as Float32Array;
    const body = new THREE.BufferGeometry();
    const count = capBodyVertexCount ?? position.length / 3;
    body.setAttribute('position', new THREE.BufferAttribute(position.subarray(0, count * 3), 3));
    return body;
  }, [capGeometry, capBodyVertexCount]);

  const ring = useMemo(() => {
    if (!keyring.enabled) return null;
    if (keyring.position === 'crown') {
      const pose = computeCrownKeyringTransform(keyring, capBody);
      if (!pose) return null;
      return {
        origin: capPos,
        center: pose.position,
        rotation: [Math.PI / 2, 0, pose.rotateZRad] as [number, number, number],
        torus: [pose.majorRadius, pose.tubeRadius, 16, 32] as [number, number, number, number],
        opacity: 0.78,
      };
    }
    const pose = keyringAnchors && computeSideKeyringPose(keyring, keyringAnchors, baseHeightMm);
    if (!pose) return null;
    const tube = Math.max(0.7, keyring.wallThicknessMm / 2);
    return {
      origin: basePos,
      center: pose.holeCenter,
      rotation: [0, 0, 0] as [number, number, number],
      torus: [pose.innerRadius + tube, tube, 14, 28] as [number, number, number, number],
      opacity: 0.72,
    };
  }, [keyring, capBody, keyringAnchors, baseHeightMm, basePos, capPos]);

  if (!ring) return null;
  return (
    <mesh
      position={[
        ring.origin[0] + ring.center[0],
        ring.origin[1] + ring.center[1],
        ring.origin[2] + ring.center[2],
      ]}
      rotation={ring.rotation}
    >
      <torusGeometry args={ring.torus} />
      <meshStandardMaterial
        color="#fbbf24"
        emissive="#f59e0b"
        emissiveIntensity={0.45}
        transparent
        opacity={ring.opacity}
        depthWrite={false}
      />
    </mesh>
  );
}

function MeshLivePreviewLayer({
  preview,
  tolerances,
  clippingPlanes,
}: {
  preview: MeshLivePreviewState;
  tolerances: SwitchTolerances;
  clippingPlanes: THREE.Plane[];
}) {
  const groupRef = useRef<THREE.Group | null>(null);
  const invalidate = useThree((state) => state.invalidate);
  const { sourceGeometry, config, summary } = preview;

  // World-space floor plane (Z-up root rotated -90° around X => local +Z is world +Y)
  const floorClippingPlane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), []);
  const previewClippingPlanes = useMemo(
    () =>
      config.flatBottomTrimMm > 0
        ? [...clippingPlanes, floorClippingPlane]
        : clippingPlanes,
    [config.flatBottomTrimMm, clippingPlanes, floorClippingPlane],
  );

  useEffect(() => {
    const grp = groupRef.current;
    if (!grp) return;
    const orient = buildMeshOrientationMatrix(config);
    const scaleMat = new THREE.Matrix4().makeScale(
      summary.scaleFactor,
      summary.scaleFactor,
      summary.scaleFactor,
    );
    const transMat = new THREE.Matrix4().makeTranslation(
      summary.offsetMm[0],
      summary.offsetMm[1],
      summary.offsetMm[2],
    );
    grp.matrix.copy(transMat).multiply(scaleMat).multiply(orient);
    grp.matrixAutoUpdate = false;
    grp.matrixWorldNeedsUpdate = true;
    invalidate();
  }, [config, summary, invalidate]);

  const previewMaterial = useMemo(() => {
    return new THREE.MeshStandardMaterial({
      color: config.capColorHex || '#e4e4e7',
      roughness: 0.45,
      metalness: 0.08,
      transparent: true,
      opacity: 0.72,
      clippingPlanes: previewClippingPlanes,
      side: THREE.DoubleSide,
    });
  }, [config.capColorHex, previewClippingPlanes]);

  const isHiddenPreview =
    config.convertMode === 'split' && config.switchStyle === 'hidden';
  const guideHeightMm = isHiddenPreview
    ? getHiddenBaseHeightMm(tolerances, config.clickGapMm) - HIDDEN_BASE_FLOOR_MM
    : getBaseHeightMm(tolerances);

  const wireframeEdgesGeo = useMemo(() => {
    const box = new THREE.BoxGeometry(
      tolerances.socketSizeMm,
      tolerances.socketSizeMm,
      guideHeightMm,
    );
    const edges = new THREE.EdgesGeometry(box);
    box.dispose();
    return edges;
  }, [tolerances.socketSizeMm, guideHeightMm]);

  useEffect(() => {
    return () => {
      previewMaterial.dispose();
    };
  }, [previewMaterial]);

  useEffect(() => {
    return () => {
      wireframeEdgesGeo.dispose();
    };
  }, [wireframeEdgesGeo]);

  const baseHeightMm = getBaseHeightMm(tolerances);
  const planeSpan = Math.max(summary.widthMm, summary.depthMm, 36) + 14;
  const cutPlaneZ = config.convertMode === 'split' ? summary.cutZMm : baseHeightMm;
  const switchZ = isHiddenPreview ? cutPlaneZ - getHiddenPocketDepthMm(config.clickGapMm) : cutPlaneZ;

  return (
    <group name="mesh-live-preview">
      {/* Original uploaded mesh transformed purely on GPU (0 ms) */}
      <group ref={groupRef} matrixAutoUpdate={false}>
        <mesh geometry={sourceGeometry} material={previewMaterial} castShadow receiveShadow />
      </group>

      {/* Glowing translucent horizontal cutting plane in split mode */}
      {config.convertMode === 'split' && (
        <group position={[0, 0, cutPlaneZ]}>
          <mesh>
            <planeGeometry args={[planeSpan, planeSpan]} />
            <meshBasicMaterial
              color="#FF5C28"
              transparent
              opacity={0.14}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
          <mesh>
            <ringGeometry args={[Math.min(planeSpan * 0.48, 42), Math.min(planeSpan * 0.5, 43.2), 48]} />
            <meshBasicMaterial
              color="#FF5C28"
              transparent
              opacity={0.78}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
        </group>
      )}

      {/* Ghost MX switch & socket guide at exact centered (0, 0) section position */}
      <SwitchPreview3D
        tolerances={tolerances}
        positionZ={switchZ}
        opacity={0.72}
        clippingPlanes={clippingPlanes}
      />
      <lineSegments
        geometry={wireframeEdgesGeo}
        position={[0, 0, cutPlaneZ - guideHeightMm / 2]}
      >
        <lineBasicMaterial color="#fbbf24" transparent opacity={0.72} depthTest={false} />
      </lineSegments>
    </group>
  );
}

function SceneContent({
  buildResult,
  tolerances,
  viewMode,
  baseColorHex,
  batchConfig,
  meshLivePreview,
  keyringLivePreview,
  explodedRatio,
  sectionOffsetMm,
  pressTriggerCount,
  soundEnabled,
  resetCameraSignal,
  leftOpen,
  rightOpen,
  onCapClickIncrement,
  onBatchHudChange,
  playDownstroke,
  playUpstroke,
}: SceneContentProps) {
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const size = useThree((state) => state.size);
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);
  const [capHovered, setCapHovered] = useState(false);
  const capMeshRef = useRef<THREE.Mesh>(null);
  const capSliceRefs = useRef<Array<THREE.Mesh | null>>([]);
  const switchRefs = useRef<Array<SwitchPreviewHandle | null>>([]);
  /** Resting Z of the cap; the click animation moves the meshes directly, without re-rendering. */
  const capRestZRef = useRef(0);
  /** Assembled height and widest footprint (mm), for framing the camera. */
  const assemblySizeRef = useRef<[heightMm: number, spanMm: number]>([28, 34]);
  const plateSpanRef = useRef(78);

  const switchPositionsX = useMemo(
    () => (buildResult?.switchPositionsX?.length ? buildResult.switchPositionsX : [0]),
    [buildResult?.switchPositionsX],
  );
  const isMultiSwitch = switchPositionsX.length > 1;
  const switchCountRef = useRef(switchPositionsX.length);
  switchCountRef.current = switchPositionsX.length;

  const aspect = size.height > 0 ? size.width / size.height : 1.6;
  const orientation: 'portrait' | 'landscape' = aspect < 1 ? 'portrait' : 'landscape';
  const aspectRef = useRef(aspect);
  aspectRef.current = aspect;
  const explodedRatioRef = useRef(explodedRatio);
  explodedRatioRef.current = explodedRatio;
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;

  const computeGoalCamera = useCallback((mode: ViewportViewMode, currentAspect: number) => {
    if (mode === 'plate') {
      return framePlate(plateSpanRef.current, currentAspect);
    }
    const [hMm, sMm] = assemblySizeRef.current;
    const extraMm = mode === 'exploded' ? Math.max(explodedRatioRef.current, 0.75) * 46 : 0;
    return frameAssembly(hMm, sMm, currentAspect, extraMm);
  }, []);

  // Camera smooth transition state
  const camTransitionRef = useRef<{
    active: boolean;
    goalPos: THREE.Vector3;
    goalTarget: THREE.Vector3;
  }>({
    active: false,
    goalPos: DEFAULT_CAMERA_POS.clone(),
    goalTarget: DEFAULT_TARGET_POS.clone(),
  });

  // Initial framing on mount, when first buildResult arrives, or when toggling portrait <-> landscape
  const hasInitialFramedRef = useRef(false);
  const prevOrientationRef = useRef<'portrait' | 'landscape' | null>(null);
  useEffect(() => {
    if (size.width <= 0 || size.height <= 0) return;

    const orientationChanged =
      prevOrientationRef.current !== null && prevOrientationRef.current !== orientation;
    const firstBuildArrived = Boolean(buildResult) && !hasInitialFramedRef.current;

    if (prevOrientationRef.current === null) {
      prevOrientationRef.current = orientation;
      const { goalPos, goalTarget } = computeGoalCamera(viewModeRef.current, aspectRef.current);
      camera.position.copy(goalPos);
      camera.lookAt(goalTarget);
      if (controlsRef.current) {
        controlsRef.current.target.copy(goalTarget);
        controlsRef.current.update();
      }
      if (buildResult) {
        hasInitialFramedRef.current = true;
      }
      invalidate();
      return;
    }

    if (orientationChanged || firstBuildArrived) {
      prevOrientationRef.current = orientation;
      if (buildResult) {
        hasInitialFramedRef.current = true;
      }
      camTransitionRef.current = {
        active: true,
        ...computeGoalCamera(viewModeRef.current, aspectRef.current),
      };
      invalidate();
    }
  }, [buildResult, orientation, size.width, size.height, camera, computeGoalCamera, invalidate]);

  // Reposition ViewCube Gizmo immediately on demand frameloop when docks open/close
  useEffect(() => {
    invalidate();
  }, [leftOpen, rightOpen, invalidate]);

  // Per-key click animation state (crisp press + spring rebound)
  const keyAnimsRef = useRef<
    Array<{ active: boolean; elapsed: number; upstrokePlayed: boolean }>
  >([]);

  const triggerKeyIndices = useCallback(
    (indices: number[]) => {
      for (const idx of indices) {
        keyAnimsRef.current[idx] = {
          active: true,
          elapsed: 0,
          upstrokePlayed: false,
        };
      }
      playDownstroke(soundEnabled);
      invalidate();
    },
    [playDownstroke, soundEnabled, invalidate],
  );

  const lastTriggerRef = useRef(pressTriggerCount);
  useEffect(() => {
    if (pressTriggerCount > lastTriggerRef.current) {
      lastTriggerRef.current = pressTriggerCount;
      const allIndices = Array.from({ length: switchCountRef.current }, (_, i) => i);
      triggerKeyIndices(allIndices);
    }
  }, [pressTriggerCount, triggerKeyIndices]);

  // Reset per-key animation arrays when switch count changes
  useEffect(() => {
    keyAnimsRef.current = keyAnimsRef.current.slice(0, switchPositionsX.length);
    capSliceRefs.current.length = switchPositionsX.length;
    switchRefs.current.length = switchPositionsX.length;
  }, [switchPositionsX.length]);

  useEffect(() => {
    document.body.style.cursor = capHovered ? 'pointer' : '';
    return () => {
      document.body.style.cursor = '';
    };
  }, [capHovered]);

  // Smoothly reframe when switching to/from OrcaSlicer plate or Exploded view
  const prevViewModeRef = useRef<ViewportViewMode>(viewMode);
  useEffect(() => {
    const prev = prevViewModeRef.current;
    if (prev !== viewMode) {
      const involvesPlate = viewMode === 'plate' || prev === 'plate';
      const involvesExploded = viewMode === 'exploded' || prev === 'exploded';
      if (involvesPlate || involvesExploded) {
        camTransitionRef.current = {
          active: true,
          ...computeGoalCamera(viewMode, aspectRef.current),
        };
      }
      prevViewModeRef.current = viewMode;
      invalidate();
    }
  }, [viewMode, computeGoalCamera, invalidate]);

  // Smoothly reframe when batch copy count changes while viewing the K1 Max plate
  const prevBatchCopiesRef = useRef(batchConfig.copies);
  useEffect(() => {
    if (prevBatchCopiesRef.current !== batchConfig.copies) {
      prevBatchCopiesRef.current = batchConfig.copies;
      if (viewModeRef.current === 'plate') {
        camTransitionRef.current = {
          active: true,
          ...computeGoalCamera('plate', aspectRef.current),
        };
        invalidate();
      }
    }
  }, [batchConfig.copies, computeGoalCamera, invalidate]);

  useEffect(() => {
    if (resetCameraSignal === 0) return;
    camTransitionRef.current = {
      active: true,
      ...computeGoalCamera(viewModeRef.current, aspectRef.current),
    };
    invalidate();
    // Only on the signal: changing unrelated state must not undo the user's camera
  }, [resetCameraSignal, computeGoalCamera, invalidate]);

  const applyKeyPress = (index: number, offsetMm: number): void => {
    const pressed = viewMode === 'plate' ? 0 : offsetMm;
    if (isMultiSwitch && viewMode !== 'plate') {
      const sliceMesh = capSliceRefs.current[index];
      if (sliceMesh) sliceMesh.position.z = capRestZRef.current - pressed;
      switchRefs.current[index]?.setPress(pressed);
      return;
    }
    if (capMeshRef.current) capMeshRef.current.position.z = capRestZRef.current - pressed;
    switchRefs.current[0]?.setPress(pressed);
  };

  // The canvas renders on demand: every animated frame asks for the next one
  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);

    // 1. Per-key click travel animation (0 -> 4.0 mm -> elastic rebound -> 0)
    const downDuration = 0.052;
    const holdDuration = 0.04;
    const upDuration = 0.165;
    let anyActive = false;
    let playedUpstrokeThisFrame = false;

    const anims = keyAnimsRef.current;
    for (let i = 0; i < anims.length; i++) {
      const anim = anims[i];
      if (!anim || !anim.active) continue;
      anyActive = true;
      anim.elapsed += dt;
      const t = anim.elapsed;

      let nextOffset = 0;
      if (t < downDuration) {
        // Fast crisp press-down (ease-in-quad to mimic tactile break)
        const p = t / downDuration;
        nextOffset = MX_TRAVEL_MM * (p * p * (1.25 - 0.25 * p));
      } else if (t < downDuration + holdDuration) {
        nextOffset = MX_TRAVEL_MM;
      } else if (t < downDuration + holdDuration + upDuration) {
        if (!anim.upstrokePlayed) {
          anim.upstrokePlayed = true;
          if (!playedUpstrokeThisFrame) {
            playedUpstrokeThisFrame = true;
            playUpstroke(soundEnabled);
          }
        }
        const p = (t - downDuration - holdDuration) / upDuration;
        // Damped spring overshoot return
        const decay = Math.exp(-5.4 * p);
        const wave = Math.cos(p * Math.PI * 1.45);
        nextOffset = Math.max(0, MX_TRAVEL_MM * decay * wave);
      } else {
        anim.active = false;
      }
      applyKeyPress(i, nextOffset);
    }
    if (anyActive) invalidate();

    // 2. Camera reset/mode lerp
    const trans = camTransitionRef.current;
    if (trans.active && controlsRef.current) {
      const alpha = 1 - Math.exp(-dt * 8);
      camera.position.lerp(trans.goalPos, alpha);
      controlsRef.current.target.lerp(trans.goalTarget, alpha);
      controlsRef.current.update();
      if (
        camera.position.distanceTo(trans.goalPos) < 0.25 &&
        controlsRef.current.target.distanceTo(trans.goalTarget) < 0.25
      ) {
        camera.position.copy(trans.goalPos);
        controlsRef.current.target.copy(trans.goalTarget);
        controlsRef.current.update();
        trans.active = false;
      }
      invalidate();
    }
  });

  // Paintable cap view: rebuilt only when the mesh changes, repainted in place on colour changes
  const coloredCapGeometry = useMemo(
    () => (buildResult?.capGeometry ? createPaintableCapGeometry(buildResult.capGeometry) : null),
    [buildResult?.capGeometry],
  );

  // Partition multi-switch cap triangles by nearest switch X center outside plate view
  const capSlices = useMemo(() => {
    if (!coloredCapGeometry || !isMultiSwitch || viewMode === 'plate') return [];
    return partitionCapGeometryBySwitchX(coloredCapGeometry, switchPositionsX);
  }, [coloredCapGeometry, isMultiSwitch, viewMode, switchPositionsX]);

  useLayoutEffect(() => {
    if (!coloredCapGeometry || !buildResult) return;
    paintCapGeometry(coloredCapGeometry, buildResult.colorLayers);
    for (const slice of capSlices) {
      paintCapGeometry(slice, buildResult.colorLayers);
    }
    invalidate();
  }, [coloredCapGeometry, capSlices, buildResult?.colorLayers, invalidate]);

  useEffect(() => {
    return () => {
      coloredCapGeometry?.dispose();
    };
  }, [coloredCapGeometry]);

  useEffect(() => {
    return () => {
      for (const slice of capSlices) {
        slice.dispose();
      }
    };
  }, [capSlices]);

  // Reuse a single clipping plane instance and update its constant smoothly during drag
  const clippingPlane = useMemo(() => new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0), []);
  useEffect(() => {
    clippingPlane.constant = sectionOffsetMm;
    invalidate();
  }, [clippingPlane, sectionOffsetMm, invalidate]);

  const activeClippingPlanes = useMemo(() => {
    return viewMode === 'section' ? [clippingPlane] : [];
  }, [viewMode, clippingPlane]);

  // Materials with DoubleSide in section view so interior wall thickness is solid & readable
  const baseMaterial = useMemo(() => {
    return new THREE.MeshStandardMaterial({
      color: baseColorHex || '#334155',
      roughness: 0.48,
      metalness: 0.04,
      envMapIntensity: 0.85,
      clippingPlanes: activeClippingPlanes,
      clipShadows: true,
      side: viewMode === 'section' ? THREE.DoubleSide : THREE.FrontSide,
    });
  }, [baseColorHex, activeClippingPlanes, viewMode]);

  const capMaterial = useMemo(() => {
    return new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.36,
      metalness: 0.03,
      envMapIntensity: 0.9,
      clippingPlanes: activeClippingPlanes,
      clipShadows: true,
      side: viewMode === 'section' ? THREE.DoubleSide : THREE.FrontSide,
    });
  }, [activeClippingPlanes, viewMode]);

  useEffect(() => {
    return () => {
      baseMaterial.dispose();
      capMaterial.dispose();
    };
  }, [baseMaterial, capMaterial]);

  // Crisp CAD outline frame for X-section clipping plane (avoids muddying dark backdrop)
  const sectionOutlineGeo = useMemo(() => {
    const plane = new THREE.PlaneGeometry(58, 42);
    const edges = new THREE.EdgesGeometry(plane);
    plane.dispose();
    return edges;
  }, []);

  useEffect(() => {
    return () => {
      sectionOutlineGeo.dispose();
    };
  }, [sectionOutlineGeo]);

  // K1 Max bed perimeter outline (visible in plate mode)
  const bedOutlineGeo = useMemo(() => {
    const bed = batchConfig.bedSizeMm || 300;
    const plane = new THREE.PlaneGeometry(bed, bed);
    const edges = new THREE.EdgesGeometry(plane);
    plane.dispose();
    return edges;
  }, [batchConfig.bedSizeMm]);

  useEffect(() => {
    return () => {
      bedOutlineGeo.dispose();
    };
  }, [bedOutlineGeo]);

  // Dashed alignment guide line for exploded view
  const guideLineGeo = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const pts = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 72)];
    geo.setFromPoints(pts);
    return geo;
  }, []);

  const guideLineMat = useMemo(() => {
    return new THREE.LineDashedMaterial({
      color: '#FF5C28',
      dashSize: 1.6,
      gapSize: 1.6,
      transparent: true,
      opacity: 0.48,
    });
  }, []);

  const guideLineObjects = useMemo(() => {
    return switchPositionsX.map(() => {
      const line = new THREE.Line(guideLineGeo, guideLineMat);
      line.computeLineDistances();
      return line;
    });
  }, [guideLineGeo, guideLineMat, switchPositionsX]);

  useEffect(() => {
    return () => {
      guideLineGeo.dispose();
      guideLineMat.dispose();
    };
  }, [guideLineGeo, guideLineMat]);

  // Calculate assembly Z positions (in mm, Z-up)
  const baseMetrics = useMemo(
    () => getGeometryMetrics(buildResult?.baseGeometry ?? null),
    [buildResult?.baseGeometry],
  );
  const capMetrics = useMemo(() => getGeometryMetrics(coloredCapGeometry), [coloredCapGeometry]);

  // Mounting plate: at the base top, or sunk in the pocket when the switch is hidden.
  // The cap rests where the '+' tip meets the slot ceiling and travels 4.0 mm from there.
  const baseHeightMm = baseMetrics?.dims.z ?? getBaseHeightMm(tolerances);
  const switchBaseZ = baseHeightMm - (buildResult?.plateDepthMm ?? 0);
  const capSeatZ =
    switchBaseZ +
    MX_HOUSING_TOP_MM +
    MX_STEM_PROTRUSION_MM -
    Math.min(tolerances.stemDepthMm, MX_STEM_PROTRUSION_MM);

  // Exploded separations
  const switchLiftMm = viewMode === 'exploded' ? explodedRatio * 22 : 0;
  const capLiftMm = viewMode === 'exploded' ? explodedRatio * 46 : 0;

  // K1 Max batch plate layout (pairs mode)
  const batchLayout = useMemo(() => {
    if (viewMode !== 'plate' || !buildResult?.baseGeometry || !coloredCapGeometry) {
      return null;
    }
    return computeBatchPlateLayout(
      buildResult.baseGeometry,
      coloredCapGeometry,
      batchConfig,
      'pairs',
    );
  }, [viewMode, buildResult?.baseGeometry, coloredCapGeometry, batchConfig]);

  useEffect(() => {
    if (!batchLayout) {
      onBatchHudChange(null);
      return;
    }
    onBatchHudChange({
      totalWidthMm: batchLayout.totalWidthMm,
      totalDepthMm: batchLayout.totalDepthMm,
      fitsBed: batchLayout.fitsBed,
      warningText: batchLayout.warnings[0] ?? null,
    });
  }, [batchLayout, onBatchHudChange]);

  const baseWidthX = baseMetrics?.dims.x ?? 32;
  const capWidthX = capMetrics?.dims.x ?? 32;
  const slot0 = batchLayout?.slots[0] ?? null;

  const basePos = useMemo<[number, number, number]>(
    () => (viewMode === 'plate' && slot0?.basePos ? slot0.basePos : [0, 0, 0]),
    [viewMode, slot0?.basePos],
  );
  const capPosZ = viewMode === 'plate' ? 0 : capSeatZ + capLiftMm;
  const capPos = useMemo<[number, number, number]>(
    () => (viewMode === 'plate' && slot0?.capPos ? slot0.capPos : [0, 0, capPosZ]),
    [viewMode, slot0?.capPos, capPosZ],
  );
  capRestZRef.current = capPosZ;
  plateSpanRef.current = batchLayout
    ? Math.max(batchLayout.totalWidthMm, batchLayout.totalDepthMm, 78)
    : baseWidthX + 14 + capWidthX;
  assemblySizeRef.current = [
    capSeatZ + (capMetrics?.dims.z ?? 9),
    Math.max(baseWidthX, capWidthX, baseMetrics?.dims.y ?? 0, capMetrics?.dims.y ?? 0),
  ];

  const switchPosZ = switchBaseZ + switchLiftMm;

  const baseGeoId = getGeometryId(buildResult?.baseGeometry);
  const capGeoId = getGeometryId(buildResult?.capGeometry);
  const explodedBucket = viewMode === 'exploded' ? Math.round(explodedRatio * 5) : 0;
  const contactShadowBakeKey = `${baseGeoId}-${capGeoId}-${viewMode}-${batchConfig.copies}-${explodedBucket}-${meshLivePreview?.active ? 1 : 0}`;

  // Dock-aware ViewCube Gizmo layout (hidden on tiny mobile screens < 640px so Probar Click stays uncluttered)
  const showGizmo = size.width >= 640;
  const gizmoAlignment: 'bottom-right' | 'bottom-left' =
    size.width < 1220 && rightOpen && !leftOpen ? 'bottom-left' : 'bottom-right';
  const gizmoMargin: [number, number] =
    gizmoAlignment === 'bottom-left'
      ? [56, 60]
      : rightOpen
        ? size.width >= 1220
          ? [356, 60]
          : [348, 112]
        : [56, 60];

  const handleCapPointerDown = (e: ThreeEvent<PointerEvent>, index: number) => {
    e.stopPropagation();
    if (viewMode === 'plate') return;
    triggerKeyIndices([index]);
    onCapClickIncrement();
  };

  return (
    <>
      <color attach="background" args={['#0B0C0F']} />
      <fog attach="fog" args={['#0B0C0F', 480, 1100]} />

      {/* 100% Local Procedural Studio IBL Environment (bakes once) */}
      <StudioEnvironment />

      {/* 3-Point Neutral/Warm Studio Lighting (high contrast for light & dark PLA prints) */}
      <hemisphereLight args={['#f4f4f5', '#18181b', 0.42]} />
      <ambientLight intensity={0.14} />

      {/* Warm soft key light with crisp shadows */}
      <directionalLight
        position={[70, 105, 65]}
        intensity={1.45}
        color="#fff7ed"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-near={20}
        shadow-camera-far={280}
        shadow-camera-left={-70}
        shadow-camera-right={70}
        shadow-camera-top={70}
        shadow-camera-bottom={-70}
        shadow-bias={-0.0004}
      />

      {/* Subtle cool neutral rim light (edge separation) */}
      <directionalLight position={[-65, 42, -58]} intensity={0.7} color="#d4d4d8" />

      {/* Balanced neutral fill light */}
      <directionalLight position={[-50, 26, 55]} intensity={0.4} color="#e4e4e7" />

      {/* Creality K1 Max Graphite Build Plate Grid (10 mm minor / 50 mm major) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.04, 0]} receiveShadow>
        <planeGeometry args={[300, 300]} />
        <meshStandardMaterial color="#0E1015" roughness={0.94} metalness={0.04} />
      </mesh>
      <Grid
        position={[0, 0, 0]}
        args={[300, 300]}
        cellSize={10}
        cellThickness={0.55}
        cellColor="#1c1e26"
        sectionSize={50}
        sectionThickness={1.1}
        sectionColor="#292d38"
        fadeDistance={360}
        fadeStrength={1.2}
        infiniteGrid={false}
      />

      {/* Grounded contact ambient occlusion under base/cap (rebakes once on change) */}
      <StudioContactShadows bakeKey={contactShadowBakeKey} />

      {/* Discrete plate scale markers (0, 50mm axes) */}
      <group position={[0, 0.02, 0]}>
        <mesh position={[25, 0, 0]}>
          <boxGeometry args={[50, 0.05, 0.28]} />
          <meshBasicMaterial color="#ef4444" transparent opacity={0.38} />
        </mesh>
        <mesh position={[0, 0, -25]}>
          <boxGeometry args={[0.28, 0.05, 50]} />
          <meshBasicMaterial color="#22c55e" transparent opacity={0.38} />
        </mesh>
      </group>

      {/* Crisp section plane guide outline (visible only in section mode) */}
      {viewMode === 'section' && (
        <group position={[sectionOffsetMm, 18, 0]} rotation={[0, Math.PI / 2, 0]}>
          <lineSegments geometry={sectionOutlineGeo}>
            <lineBasicMaterial color="#FF5C28" transparent opacity={0.55} />
          </lineSegments>
        </group>
      )}

      {/* === Z-UP CAD ASSEMBLY GROUP (+Z becomes world +Y) === */}
      <group rotation={[-Math.PI / 2, 0, 0]} name="clicker-z-up-root">
        {/* K1 Max 300×300 mm bed perimeter outline in plate mode */}
        {viewMode === 'plate' && (
          <lineSegments geometry={bedOutlineGeo} position={[0, 0, 0.05]}>
            <lineBasicMaterial
              color={batchLayout && !batchLayout.fitsBed ? '#fb7185' : '#FF5C28'}
              transparent
              opacity={batchLayout && !batchLayout.fitsBed ? 0.92 : 0.45}
            />
          </lineSegments>
        )}

        {meshLivePreview?.active ? (
          <MeshLivePreviewLayer
            preview={meshLivePreview}
            tolerances={tolerances}
            clippingPlanes={activeClippingPlanes}
          />
        ) : viewMode === 'plate' && batchLayout ? (
          <>
            {batchLayout.slots.map((slot) => (
              <group key={`batch-slot-${slot.index}`}>
                {slot.basePos && buildResult?.baseGeometry && (
                  <mesh
                    geometry={buildResult.baseGeometry}
                    material={baseMaterial}
                    position={slot.basePos}
                    castShadow
                    receiveShadow
                    name={slot.index === 0 ? 'clicker-base' : `clicker-base-${slot.index}`}
                  />
                )}
                {slot.capPos && coloredCapGeometry && (
                  <mesh
                    geometry={coloredCapGeometry}
                    material={capMaterial}
                    position={slot.capPos}
                    castShadow
                    receiveShadow
                    name={slot.index === 0 ? 'clicker-cap' : `clicker-cap-${slot.index}`}
                  />
                )}
              </group>
            ))}

            {/* Live GPU preview ghost ring when dragging keyring sliders */}
            {keyringLivePreview?.active && buildResult && (
              <KeyringGhostOverlay
                keyring={keyringLivePreview.keyring}
                buildResult={buildResult}
                baseHeightMm={baseHeightMm}
                basePos={basePos}
                capPos={capPos}
              />
            )}
          </>
        ) : (
          <>
            {/* Base mesh (always resting at Z = 0) */}
            {buildResult?.baseGeometry && (
              <mesh
                geometry={buildResult.baseGeometry}
                material={baseMaterial}
                position={basePos}
                castShadow
                receiveShadow
                name="clicker-base"
              />
            )}

            {/* Blue MX Switch(es) inside socket(s) */}
            {switchPositionsX.map((sx, idx) => (
              <SwitchPreview3D
                key={`mx-switch-${idx}`}
                ref={(el) => {
                  switchRefs.current[idx] = el;
                }}
                tolerances={tolerances}
                positionX={sx}
                positionZ={switchPosZ}
                clippingPlanes={activeClippingPlanes}
              />
            ))}

            {/* Cap mesh(es): partitioned per switch in Multi-Switch mode for independent click */}
            {isMultiSwitch && capSlices.length === switchPositionsX.length ? (
              capSlices.map((sliceGeo, idx) => (
                <mesh
                  key={`cap-slice-${idx}`}
                  ref={(el) => {
                    capSliceRefs.current[idx] = el;
                  }}
                  geometry={sliceGeo}
                  material={capMaterial}
                  position={capPos}
                  castShadow
                  receiveShadow
                  onPointerDown={(e) => handleCapPointerDown(e, idx)}
                  onPointerOver={(e) => {
                    e.stopPropagation();
                    setCapHovered(true);
                  }}
                  onPointerOut={() => setCapHovered(false)}
                  name={`clicker-cap-${idx}`}
                />
              ))
            ) : coloredCapGeometry ? (
              <mesh
                ref={capMeshRef}
                geometry={coloredCapGeometry}
                material={capMaterial}
                position={capPos}
                castShadow
                receiveShadow
                onPointerDown={(e) => handleCapPointerDown(e, 0)}
                onPointerOver={(e) => {
                  e.stopPropagation();
                  setCapHovered(true);
                }}
                onPointerOut={() => setCapHovered(false)}
                name="clicker-cap"
              />
            ) : null}

            {/* Live GPU preview ghost ring when dragging keyring sliders */}
            {keyringLivePreview?.active && buildResult && (
              <KeyringGhostOverlay
                keyring={keyringLivePreview.keyring}
                buildResult={buildResult}
                baseHeightMm={baseHeightMm}
                basePos={basePos}
                capPos={capPos}
              />
            )}
          </>
        )}

        {/* Exploded view vertical centerline guide(s) */}
        {!meshLivePreview?.active &&
          viewMode === 'exploded' &&
          explodedRatio > 0.05 &&
          switchPositionsX.map((sx, idx) => (
            <primitive
              key={`guide-${idx}`}
              object={guideLineObjects[idx]}
              position={[sx, 0, 0]}
            />
          ))}

        {/* OrcaSlicer print orientation labels (only for single-copy plate to avoid clutter) */}
        {!meshLivePreview?.active &&
          viewMode === 'plate' &&
          batchConfig.copies === 1 &&
          slot0?.basePos &&
          baseMetrics && (
            <Html
              position={[
                slot0.basePos[0] + baseMetrics.center.x,
                slot0.basePos[1] + baseMetrics.center.y - baseMetrics.dims.y / 2 - 5.5,
                1.5,
              ]}
              center
              distanceFactor={95}
            >
              <div className="pointer-events-none select-none whitespace-nowrap rounded-md border border-white/[0.12] bg-surface-solid/95 px-2.5 py-1 font-mono text-[10px] font-medium tracking-wider text-ink shadow-lg">
                BASE · Z=0
              </div>
            </Html>
          )}

        {!meshLivePreview?.active &&
          viewMode === 'plate' &&
          batchConfig.copies === 1 &&
          slot0?.capPos &&
          capMetrics && (
            <Html
              position={[
                slot0.capPos[0] + capMetrics.center.x,
                slot0.capPos[1] + capMetrics.center.y - capMetrics.dims.y / 2 - 5.5,
                1.5,
              ]}
              center
              distanceFactor={95}
            >
              <div className="pointer-events-none select-none whitespace-nowrap rounded-md border border-accent/45 bg-surface-solid/95 px-2.5 py-1 font-mono text-[10px] font-medium tracking-wider text-accent shadow-lg">
                TAPA · BOCA ARRIBA
              </div>
            </Html>
          )}
      </group>

      <OrbitControls
        ref={controlsRef}
        makeDefault
        enableDamping
        dampingFactor={0.08}
        minDistance={18}
        maxDistance={720}
        maxPolarAngle={Math.PI * 0.62}
        onStart={() => {
          camTransitionRef.current.active = false;
        }}
      />

      {/* Interactive CAD ViewCube Gizmo (snaps camera to X/Y/Z axes) */}
      {showGizmo && (
        <GizmoHelper
          alignment={gizmoAlignment}
          margin={gizmoMargin}
          onTarget={() => controlsRef.current?.target ?? DEFAULT_TARGET_POS}
          onUpdate={() => {
            camTransitionRef.current.active = false;
            controlsRef.current?.update();
          }}
        >
          <GizmoViewport
            axisColors={['#ef4444', '#22c55e', '#3b82f6']}
            labelColor="#F4F4F5"
          />
        </GizmoHelper>
      )}
    </>
  );
}

export function Viewport3D({
  buildResult,
  tolerances,
  viewMode,
  onViewModeChange,
  isBuilding = false,
  baseColorHex = '#334155',
  batchConfig = DEFAULT_BATCH_PLATE,
  meshLivePreview = null,
  keyringLivePreview = null,
  soundEnabled = true,
  resetCameraSignal: resetCameraSignalProp,
  leftOpen = false,
  rightOpen = false,
}: Viewport3DProps) {
  const [explodedPercent, setExplodedPercent] = useState(65);
  const [sectionOffsetMm, setSectionOffsetMm] = useState(0);
  const [clickCount, setClickCount] = useState(0);
  const [pressTriggerCount, setPressTriggerCount] = useState(0);
  const [internalResetCount, setInternalResetCount] = useState(0);
  const [batchHud, setBatchHud] = useState<BatchHudSummary | null>(null);

  const resetCameraSignal = (resetCameraSignalProp ?? 0) + internalResetCount;

  const { playDownstroke, playUpstroke } = useMxBlueAudio();

  const incrementClickCount = useCallback(() => {
    setClickCount((prev) => prev + 1);
  }, []);

  const triggerClick = useCallback(() => {
    setClickCount((prev) => prev + 1);
    setPressTriggerCount((prev) => prev + 1);
  }, []);

  // Stable ref for global CAD keyboard shortcuts (single listener for component lifetime)
  const shortcutStateRef = useRef({
    canClick: Boolean(buildResult) && viewMode !== 'plate',
    onViewModeChange,
    triggerClick,
  });
  shortcutStateRef.current = {
    canClick: Boolean(buildResult) && viewMode !== 'plate',
    onViewModeChange,
    triggerClick,
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (isEditableElement(e.target) || isEditableElement(document.activeElement)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;

      if (e.code === 'Space') {
        if (!shortcutStateRef.current.canClick) return;
        e.preventDefault();
        shortcutStateRef.current.triggerClick();
        return;
      }

      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        setInternalResetCount((n) => n + 1);
        return;
      }

      if (e.shiftKey) return;
      if (e.key === '1') {
        shortcutStateRef.current.onViewModeChange('assembled');
      } else if (e.key === '2') {
        shortcutStateRef.current.onViewModeChange('exploded');
      } else if (e.key === '3') {
        shortcutStateRef.current.onViewModeChange('section');
      } else if (e.key === '4') {
        shortcutStateRef.current.onViewModeChange('plate');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const baseMetrics = useMemo(
    () => getGeometryMetrics(buildResult?.baseGeometry ?? null),
    [buildResult?.baseGeometry],
  );
  const capMetrics = useMemo(
    () => getGeometryMetrics(buildResult?.capGeometry ?? null),
    [buildResult?.capGeometry],
  );

  return (
    <div className="relative h-full w-full overflow-hidden bg-canvas select-none">
      {/* Subtle warm/neutral studio vignette */}
      <div
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background:
            'radial-gradient(ellipse at 50% 42%, rgba(255, 244, 232, 0.05) 0%, rgba(11, 12, 15, 0) 68%)',
        }}
      />

      {/* 3D Canvas */}
      <Canvas
        shadows="percentage"
        frameloop="demand"
        dpr={[1, 2]}
        camera={{
          position: [DEFAULT_CAMERA_POS.x, DEFAULT_CAMERA_POS.y, DEFAULT_CAMERA_POS.z],
          fov: 35,
          near: 0.5,
          far: 1600,
        }}
        gl={{
          localClippingEnabled: true,
          antialias: true,
          preserveDrawingBuffer: false,
        }}
        className="relative z-10 h-full w-full"
      >
        <SceneContent
          buildResult={buildResult}
          tolerances={tolerances}
          viewMode={viewMode}
          baseColorHex={baseColorHex}
          batchConfig={batchConfig}
          meshLivePreview={meshLivePreview}
          keyringLivePreview={keyringLivePreview}
          explodedRatio={explodedPercent / 100}
          sectionOffsetMm={sectionOffsetMm}
          pressTriggerCount={pressTriggerCount}
          soundEnabled={soundEnabled}
          resetCameraSignal={resetCameraSignal}
          leftOpen={leftOpen}
          rightOpen={rightOpen}
          onCapClickIncrement={incrementClickCount}
          onBatchHudChange={setBatchHud}
          playDownstroke={playDownstroke}
          playUpstroke={playUpstroke}
        />
      </Canvas>

      {/* Empty state overlay */}
      {!buildResult && !isBuilding && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center px-4">
          <div className="cf-glass-shell rounded-2xl px-5 py-3 text-sm text-ink-secondary">
            Selecciona una plantilla o carga un archivo para generar tu clicker MX.
          </div>
        </div>
      )}

      {/* Mode-specific Contextual Sliders / Batch HUD (Exploded / Section / Plate) */}
      {viewMode === 'plate' && batchHud && (
        <div
          data-testid="plate-batch-hud"
          className="cf-glass-shell cf-pill-in pointer-events-none absolute bottom-16 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-full px-3.5 py-1.5 text-[11px] text-ink"
        >
          <span className="whitespace-nowrap font-mono tabular-nums">
            Placa K1 Max · ×{batchConfig.copies} · {Math.round(batchHud.totalWidthMm)}×
            {Math.round(batchHud.totalDepthMm)} mm
          </span>
          {!batchHud.fitsBed && (
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-500/20 px-2 py-0.5 text-[11px] font-medium text-rose-300 ring-1 ring-rose-500/40"
              title={batchHud.warningText ?? undefined}
            >
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              Excede cama
            </span>
          )}
        </div>
      )}

      {viewMode === 'exploded' && (
        <div className="cf-glass-shell cf-pill-in absolute bottom-16 left-1/2 z-20 flex w-72 max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-full px-4 py-2">
          <Layers className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
          <SliderField
            compact
            className="flex-1"
            label="Separación"
            ariaLabel="Separación de vista explotada"
            valueDisplay={<span className="text-accent">{explodedPercent}%</span>}
            value={explodedPercent}
            min={0}
            max={100}
            step={1}
            onChange={setExplodedPercent}
            testId="exploded-slider"
          />
        </div>
      )}

      {viewMode === 'section' && (
        <div className="cf-glass-shell cf-pill-in absolute bottom-16 left-1/2 z-20 flex w-80 max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-full px-4 py-2">
          <Scissors className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
          <SliderField
            compact
            className="flex-1"
            label="Plano de corte X"
            ariaLabel="Posición del plano de corte en eje X"
            valueDisplay={
              <span className="text-accent">
                {sectionOffsetMm >= 0
                  ? `+${sectionOffsetMm.toFixed(1)}`
                  : sectionOffsetMm.toFixed(1)}{' '}
                mm
              </span>
            }
            value={sectionOffsetMm}
            min={-20}
            max={20}
            step={0.5}
            onChange={setSectionOffsetMm}
            testId="section-slider"
          />
          <button
            type="button"
            onClick={() => setSectionOffsetMm(0)}
            aria-label="Centrar plano de corte en 0 mm"
            title="Centrar plano de corte en 0 mm"
            className="cursor-pointer rounded-full border border-white/[0.1] bg-white/[0.05] px-2.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-ink transition-colors hover:bg-white/[0.12]"
          >
            0
          </button>
        </div>
      )}

      {/* Centered Bottom Precision Capsule: Dimensions HUD + "Probar Click" */}
      <div className="cf-glass-shell pointer-events-auto absolute bottom-3 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-full py-1.5 pr-1.5 pl-4 text-[11px] text-ink">
        <div className="hidden items-center gap-1.5 whitespace-nowrap sm:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" aria-hidden="true" />
          <span className="text-ink-secondary">Base</span>
          <span className="font-mono tabular-nums text-ink">
            {baseMetrics
              ? `${baseMetrics.dims.x.toFixed(1)}×${baseMetrics.dims.y.toFixed(1)}×${baseMetrics.dims.z.toFixed(1)}`
              : '—'}
          </span>
        </div>
        <span className="hidden h-3 w-px bg-white/[0.08] sm:inline-block" aria-hidden="true" />
        <div className="hidden items-center gap-1.5 whitespace-nowrap md:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
          <span className="text-ink-secondary">Tapa</span>
          <span className="font-mono tabular-nums text-ink">
            {capMetrics
              ? `${capMetrics.dims.x.toFixed(1)}×${capMetrics.dims.y.toFixed(1)}×${capMetrics.dims.z.toFixed(1)}`
              : '—'}
          </span>
        </div>
        <span className="hidden h-3 w-px bg-white/[0.08] md:inline-block" aria-hidden="true" />
        <div className="flex items-center gap-1 whitespace-nowrap">
          <span className="text-ink-secondary">Clicks</span>
          <span className="font-mono font-semibold tabular-nums text-ink">{clickCount}</span>
        </div>

        <button
          type="button"
          onClick={triggerClick}
          disabled={!buildResult || viewMode === 'plate'}
          aria-label="Probar Click"
          title={
            viewMode === 'plate'
              ? 'Disponible en vista Ensamblado, Explotada o Corte'
              : 'Probar recorrido de 4 mm del switch MX (Espacio)'
          }
          className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink shadow-[0_2px_10px_rgba(255,92,40,0.3)] transition-all hover:bg-accent-hover active:translate-y-0.5 active:shadow-none disabled:cursor-not-allowed disabled:bg-white/[0.06] disabled:text-ink-secondary disabled:shadow-none"
        >
          <MousePointerClick className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Probar Click</span>
        </button>
      </div>
    </div>
  );
}

export default Viewport3D;
