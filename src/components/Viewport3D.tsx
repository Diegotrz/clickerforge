import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Grid, Html, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import {
  Box,
  Layers,
  LayoutGrid,
  Loader2,
  MousePointerClick,
  RotateCcw,
  Scissors,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  ClickerBuildResult,
  ColorLayerSpec,
  KeyringConfig,
  Mesh3DConfig,
  MeshSwitchStyle,
  MeshTransformSummary,
  SwitchTolerances,
  ViewportViewMode,
} from '../types/clicker';
import { buildMeshOrientationMatrix } from '../generators/meshConverter';
import {
  HIDDEN_BASE_FLOOR_MM,
  HIDDEN_SWITCH_POCKET_DEPTH_MM,
  computeCrownKeyringTransform,
  getBaseHeightMm,
  getHiddenBaseHeightMm,
} from '../cad/mxGeometry';
import {
  SWITCH_HOUSING_TOP_OFFSET_MM,
  SWITCH_MAX_TRAVEL_MM,
  SWITCH_STEM_TOP_OFFSET_MM,
  SwitchPreview3D,
} from './SwitchPreview3D';

export interface MeshLivePreviewState {
  active: boolean;
  sourceGeometry: THREE.BufferGeometry;
  config: Mesh3DConfig;
  summary: MeshTransformSummary;
}

export interface ViewportAssemblyConfig {
  switchStyle: MeshSwitchStyle;
  clickGapMm: number;
}

export interface KeyringLivePreviewState {
  active: boolean;
  keyring: KeyringConfig;
  committedKeyring: KeyringConfig;
}

export interface Viewport3DProps {
  buildResult: ClickerBuildResult | null;
  tolerances: SwitchTolerances;
  viewMode: ViewportViewMode;
  onViewModeChange: (mode: ViewportViewMode) => void;
  isBuilding?: boolean;
  buildingLabel?: string;
  baseColorHex?: string;
  meshLivePreview?: MeshLivePreviewState | null;
  assemblyConfig?: ViewportAssemblyConfig | null;
  keyringLivePreview?: KeyringLivePreviewState | null;
  hideTopToolbar?: boolean;
  soundEnabled?: boolean;
  onSoundEnabledChange?: (enabled: boolean) => void;
  resetCameraSignal?: number;
}

interface DimensionsMm {
  x: number;
  y: number;
  z: number;
}

const DEFAULT_CAMERA_POS = new THREE.Vector3(58, 48, 58);
const DEFAULT_TARGET_POS = new THREE.Vector3(0, 10, 0);
const PLATE_TARGET_POS = new THREE.Vector3(0, 5, 0);
const PLATE_CAMERA_POS = new THREE.Vector3(0, 92, 112);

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
 * Clones cap geometry as non-indexed and paints flat filament-change vertex colors
 * matching buildResult.colorLayers by each triangle's Z centroid.
 */
function buildColoredCapGeometry(
  source: THREE.BufferGeometry,
  colorLayers: ColorLayerSpec[],
): THREE.BufferGeometry {
  const cloned = source.index ? source.toNonIndexed() : source.clone();
  const pos = cloned.getAttribute('position');
  const count = pos ? pos.count : 0;

  if (count === 0) {
    return cloned;
  }

  const sortedLayers = [...colorLayers].sort((a, b) => a.zStartMm - b.zStartMm);
  const layerColors = sortedLayers.map((layer) => new THREE.Color(layer.colorHex || '#38bdf8'));
  const fallbackColor = layerColors[0] ?? new THREE.Color('#38bdf8');
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i += 3) {
    if (i + 2 >= count) break;
    const zCentroid = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;

    let chosen = fallbackColor;
    if (sortedLayers.length > 0) {
      let matched = false;
      for (let l = 0; l < sortedLayers.length; l++) {
        const layer = sortedLayers[l];
        const isLast = l === sortedLayers.length - 1;
        if (
          zCentroid >= layer.zStartMm - 0.02 &&
          (zCentroid < layer.zEndMm + 0.001 || (isLast && zCentroid >= layer.zStartMm - 0.02))
        ) {
          chosen = layerColors[l];
          matched = true;
          break;
        }
      }
      if (!matched) {
        if (zCentroid < sortedLayers[0].zStartMm) {
          chosen = layerColors[0];
        } else {
          chosen = layerColors[layerColors.length - 1];
        }
      }
    }

    for (let v = 0; v < 3; v++) {
      const idx = (i + v) * 3;
      colors[idx] = chosen.r;
      colors[idx + 1] = chosen.g;
      colors[idx + 2] = chosen.b;
    }
  }

  cloned.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (!cloned.getAttribute('normal')) {
    cloned.computeVertexNormals();
  }
  cloned.computeBoundingBox();
  return cloned;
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
  meshLivePreview?: MeshLivePreviewState | null;
  assemblyConfig?: ViewportAssemblyConfig | null;
  keyringLivePreview?: KeyringLivePreviewState | null;
  explodedRatio: number;
  sectionOffsetMm: number;
  pressTriggerCount: number;
  soundEnabled: boolean;
  resetCameraSignal: number;
  onCapClick: () => void;
  playDownstroke: (enabled: boolean) => void;
  playUpstroke: (enabled: boolean) => void;
}

function KeyringGhostOverlay({
  keyringPreview,
  capGeometry,
  baseMetrics,
  basePos,
  capPos,
}: {
  keyringPreview: KeyringLivePreviewState;
  capGeometry: THREE.BufferGeometry | null;
  baseMetrics: { dims: DimensionsMm; center: THREE.Vector3; minZ: number; maxZ: number } | null;
  basePos: [number, number, number];
  capPos: [number, number, number];
}) {
  const { keyring, committedKeyring } = keyringPreview;
  if (!keyring.enabled) return null;

  const tubeRadius = Math.max(0.7, keyring.wallThicknessMm / 2);
  const innerRadius = Math.max(1.0, keyring.innerDiameterMm / 2);
  const majorRadius = innerRadius + tubeRadius;
  const outerRadius = majorRadius + tubeRadius;

  if (keyring.position === 'crown' && capGeometry) {
    const pose = computeCrownKeyringTransform(keyring, capGeometry);
    if (!pose) return null;

    // Si la geometría actual ya tiene un aro crown fusionado, restamos la altura de ese aro previo
    // para mantener la vista previa anclada a la superficie real de la cabeza al arrastrar Z.
    let adjustZ = 0;
    if (committedKeyring.enabled && committedKeyring.position === 'crown') {
      const oldTube = Math.max(0.7, committedKeyring.wallThicknessMm / 2);
      const oldInner = Math.max(1.0, committedKeyring.innerDiameterMm / 2);
      const oldOuter = oldInner + oldTube * 2;
      const oldCenterToTop = oldOuter * 1.62 + (committedKeyring.offsetZMm || 0);
      if (Math.hypot(keyring.offsetXMm - committedKeyring.offsetXMm, keyring.offsetYMm - committedKeyring.offsetYMm) < oldOuter) {
        adjustZ = -Math.max(0, oldCenterToTop);
      }
    }

    return (
      <mesh
        position={[
          capPos[0] + pose.position[0],
          capPos[1] + pose.position[1],
          capPos[2] + pose.position[2] + adjustZ,
        ]}
        rotation={[Math.PI / 2, 0, pose.rotateZRad]}
      >
        <torusGeometry args={[pose.majorRadius, pose.tubeRadius, 16, 32]} />
        <meshStandardMaterial
          color="#fbbf24"
          emissive="#f59e0b"
          emissiveIntensity={0.45}
          transparent
          opacity={0.78}
          depthWrite={false}
        />
      </mesh>
    );
  }

  // Vista previa fantasma lateral (top / left / right / corner)
  const hx = (baseMetrics?.dims.x ?? 24) / 2;
  const hy = (baseMetrics?.dims.y ?? 24) / 2;
  const height = Math.min(Math.max(2.0, baseMetrics?.dims.z ?? 12.6), 6.4);
  let lx = 0;
  let ly = 0;
  if (keyring.position === 'top') {
    ly = hy + innerRadius + 0.5;
  } else if (keyring.position === 'left') {
    lx = -hx - innerRadius - 0.5;
  } else if (keyring.position === 'right') {
    lx = hx + innerRadius + 0.5;
  } else {
    lx = hx * 0.88 + (innerRadius + 0.5) * 0.707;
    ly = hy * 0.88 + (innerRadius + 0.5) * 0.707;
  }

  return (
    <mesh
      position={[
        basePos[0] + lx + (keyring.offsetXMm || 0),
        basePos[1] + ly + (keyring.offsetYMm || 0),
        basePos[2] + height / 2 + Math.max(0, keyring.offsetZMm || 0),
      ]}
      rotation={[0, 0, THREE.MathUtils.degToRad(keyring.rotateZDeg || 0)]}
    >
      <torusGeometry args={[majorRadius, tubeRadius, 14, 28]} />
      <meshStandardMaterial
        color="#fbbf24"
        emissive="#f59e0b"
        emissiveIntensity={0.45}
        transparent
        opacity={0.72}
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
  const { sourceGeometry, config, summary } = preview;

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
  }, [config, summary]);

  const previewMaterial = useMemo(() => {
    return new THREE.MeshStandardMaterial({
      color: config.capColorHex || '#e4e4e7',
      roughness: 0.45,
      metalness: 0.08,
      transparent: true,
      opacity: 0.72,
      clippingPlanes,
      side: THREE.DoubleSide,
    });
  }, [config.capColorHex, clippingPlanes]);

  const isHiddenPreview =
    config.convertMode === 'split' && config.switchStyle === 'hidden';
  const guideHeightMm = isHiddenPreview
    ? getHiddenBaseHeightMm(tolerances) - HIDDEN_BASE_FLOOR_MM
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
  const switchZ = isHiddenPreview ? cutPlaneZ - HIDDEN_SWITCH_POCKET_DEPTH_MM : cutPlaneZ;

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
  meshLivePreview,
  assemblyConfig,
  keyringLivePreview,
  explodedRatio,
  sectionOffsetMm,
  pressTriggerCount,
  soundEnabled,
  resetCameraSignal,
  onCapClick,
  playDownstroke,
  playUpstroke,
}: SceneContentProps) {
  const { camera } = useThree();
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);
  const [capHovered, setCapHovered] = useState(false);
  const [pressOffsetMm, setPressOffsetMm] = useState(0);

  // Set initial OrbitControls target once so re-renders never override user camera panning
  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.target.copy(DEFAULT_TARGET_POS);
      controlsRef.current.update();
    }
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

  // Click animation timeline state (crisp press + spring rebound)
  const clickAnimRef = useRef<{
    active: boolean;
    elapsed: number;
    upstrokePlayed: boolean;
  }>({
    active: false,
    elapsed: 0,
    upstrokePlayed: false,
  });

  const lastTriggerRef = useRef(pressTriggerCount);
  useEffect(() => {
    if (pressTriggerCount > lastTriggerRef.current) {
      lastTriggerRef.current = pressTriggerCount;
      clickAnimRef.current = {
        active: true,
        elapsed: 0,
        upstrokePlayed: false,
      };
      playDownstroke(soundEnabled);
    }
  }, [pressTriggerCount, playDownstroke, soundEnabled]);

  useEffect(() => {
    document.body.style.cursor = capHovered ? 'pointer' : '';
    return () => {
      document.body.style.cursor = '';
    };
  }, [capHovered]);

  // Smoothly reframe on explicit camera reset or when switching to/from OrcaSlicer plate
  const prevViewModeRef = useRef<ViewportViewMode>(viewMode);
  useEffect(() => {
    if (viewMode === 'plate' && prevViewModeRef.current !== 'plate') {
      camTransitionRef.current = {
        active: true,
        goalPos: PLATE_CAMERA_POS.clone(),
        goalTarget: PLATE_TARGET_POS.clone(),
      };
    } else if (viewMode !== 'plate' && prevViewModeRef.current === 'plate') {
      camTransitionRef.current = {
        active: true,
        goalPos: DEFAULT_CAMERA_POS.clone(),
        goalTarget: DEFAULT_TARGET_POS.clone(),
      };
    }
    prevViewModeRef.current = viewMode;
  }, [viewMode]);

  useEffect(() => {
    if (resetCameraSignal === 0) return;
    const isPlate = viewMode === 'plate';
    camTransitionRef.current = {
      active: true,
      goalPos: (isPlate ? PLATE_CAMERA_POS : DEFAULT_CAMERA_POS).clone(),
      goalTarget: (isPlate ? PLATE_TARGET_POS : DEFAULT_TARGET_POS).clone(),
    };
  }, [resetCameraSignal, viewMode]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);

    // 1. Click travel animation (0 -> 4.0 mm -> elastic rebound -> 0)
    const anim = clickAnimRef.current;
    if (anim.active) {
      anim.elapsed += dt;
      const t = anim.elapsed;
      const downDuration = 0.052;
      const holdDuration = 0.04;
      const upDuration = 0.165;

      let nextOffset = 0;
      if (t < downDuration) {
        // Fast crisp press-down (ease-in-quad to mimic tactile break)
        const p = t / downDuration;
        nextOffset = SWITCH_MAX_TRAVEL_MM * (p * p * (1.25 - 0.25 * p));
      } else if (t < downDuration + holdDuration) {
        nextOffset = SWITCH_MAX_TRAVEL_MM;
      } else if (t < downDuration + holdDuration + upDuration) {
        if (!anim.upstrokePlayed) {
          anim.upstrokePlayed = true;
          playUpstroke(soundEnabled);
        }
        const p = (t - downDuration - holdDuration) / upDuration;
        // Damped spring overshoot return
        const decay = Math.exp(-5.4 * p);
        const wave = Math.cos(p * Math.PI * 1.45);
        nextOffset = Math.max(0, SWITCH_MAX_TRAVEL_MM * decay * wave);
      } else {
        anim.active = false;
        nextOffset = 0;
        setPressOffsetMm(0);
        return;
      }

      setPressOffsetMm((prev) => (Math.abs(prev - nextOffset) > 0.004 ? nextOffset : prev));
    }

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
    }
  });

  // Build vertex-colored cap geometry copy and dispose cleanly on change/unmount
  const coloredCapGeometry = useMemo(() => {
    if (!buildResult?.capGeometry) return null;
    return buildColoredCapGeometry(buildResult.capGeometry, buildResult.colorLayers);
  }, [buildResult?.capGeometry, buildResult?.colorLayers]);

  useEffect(() => {
    return () => {
      coloredCapGeometry?.dispose();
    };
  }, [coloredCapGeometry]);

  // Reuse a single clipping plane instance and update its constant smoothly during drag
  const clippingPlane = useMemo(() => new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0), []);
  useEffect(() => {
    clippingPlane.constant = sectionOffsetMm;
  }, [clippingPlane, sectionOffsetMm]);

  const activeClippingPlanes = useMemo(() => {
    return viewMode === 'section' ? [clippingPlane] : [];
  }, [viewMode, clippingPlane]);

  // Materials with DoubleSide in section view so interior wall thickness is solid & readable
  const baseMaterial = useMemo(() => {
    return new THREE.MeshStandardMaterial({
      color: baseColorHex || '#334155',
      roughness: 0.62,
      metalness: 0.08,
      clippingPlanes: activeClippingPlanes,
      clipShadows: true,
      side: viewMode === 'section' ? THREE.DoubleSide : THREE.FrontSide,
    });
  }, [baseColorHex, activeClippingPlanes, viewMode]);

  const capMaterial = useMemo(() => {
    return new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.44,
      metalness: 0.04,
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

  const guideLineObject = useMemo(() => {
    const line = new THREE.Line(guideLineGeo, guideLineMat);
    line.computeLineDistances();
    return line;
  }, [guideLineGeo, guideLineMat]);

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

  const isHiddenAssembly = assemblyConfig?.switchStyle === 'hidden';
  const isCompactSplitAssembly = assemblyConfig?.switchStyle === 'compact';

  const baseHeightMm =
    baseMetrics?.dims.z ??
    (isHiddenAssembly
      ? getHiddenBaseHeightMm(tolerances)
      : 1.6 + tolerances.innerCavityDepthMm + tolerances.plateThicknessMm);

  // Switch mounting height & cap resting height:
  // - hidden: switch plate sits 2.6 mm below cutZ (housing top = cutZ + 4.0, '+' stem tip = cutZ + 8.0).
  //           Cap rests at cutZ + clickGapMm (default 4.2 mm) so the '+' stem engages 4.0 mm inside the
  //           cap cross socket, and pressing 4.0 mm closes flush to cutZ + 0.2 mm without collision.
  // - compact: switch rests on top of base; solid cap sits cleanly above switch housing.
  // - default (templates/2.5D/cap-only): skirt sits around stem tip.
  const switchBaseZ = isHiddenAssembly
    ? baseHeightMm - HIDDEN_SWITCH_POCKET_DEPTH_MM
    : baseHeightMm;

  const capSeatZ = isHiddenAssembly
    ? baseHeightMm + (assemblyConfig?.clickGapMm ?? 4.2)
    : isCompactSplitAssembly
    ? baseHeightMm + SWITCH_HOUSING_TOP_OFFSET_MM + Math.max(0.2, (assemblyConfig?.clickGapMm ?? 4.2) - 2.5)
    : baseHeightMm + (SWITCH_STEM_TOP_OFFSET_MM - Math.min(tolerances.stemDepthMm, 4.0));

  // Exploded separations
  const switchLiftMm = viewMode === 'exploded' ? explodedRatio * 22 : 0;
  const capLiftMm = viewMode === 'exploded' ? explodedRatio * 46 : 0;

  // Side-by-side layout for OrcaSlicer plate mode
  const plateGapMm = 14;
  const baseWidthX = baseMetrics?.dims.x ?? 32;
  const capWidthX = capMetrics?.dims.x ?? 32;
  const totalPlateSpan = baseWidthX + plateGapMm + capWidthX;

  const basePos: [number, number, number] =
    viewMode === 'plate'
      ? [-totalPlateSpan / 2 + baseWidthX / 2 - (baseMetrics?.center.x ?? 0), -(baseMetrics?.center.y ?? 0), 0]
      : [0, 0, 0];

  const capPos: [number, number, number] =
    viewMode === 'plate'
      ? [
          totalPlateSpan / 2 - capWidthX / 2 - (capMetrics?.center.x ?? 0),
          -(capMetrics?.center.y ?? 0),
          0,
        ]
      : [0, 0, capSeatZ + capLiftMm - pressOffsetMm];

  const switchPosZ = switchBaseZ + switchLiftMm;
  const effectivePressMm = viewMode === 'plate' ? 0 : pressOffsetMm;

  const handleCapPointerDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (viewMode === 'plate') return;
    onCapClick();
  };

  return (
    <>
      <color attach="background" args={['#0C0D10']} />
      <fog attach="fog" args={['#0C0D10', 180, 420]} />

      {/* 3-Point Neutral/Warm Studio Lighting (high contrast for light & dark prints) */}
      <hemisphereLight args={['#f4f4f5', '#18181b', 0.62]} />
      <ambientLight intensity={0.28} />

      {/* Warm soft key light with crisp shadows */}
      <directionalLight
        position={[70, 105, 65]}
        intensity={1.65}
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
      <directionalLight position={[-65, 42, -58]} intensity={0.85} color="#d4d4d8" />

      {/* Balanced neutral fill light */}
      <directionalLight position={[-50, 26, 55]} intensity={0.55} color="#e4e4e7" />

      {/* Creality K1 Max Graphite Build Plate Grid (10 mm minor / 50 mm major) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.04, 0]} receiveShadow>
        <planeGeometry args={[300, 300]} />
        <meshStandardMaterial color="#101116" roughness={0.94} metalness={0.04} />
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
        fadeDistance={240}
        fadeStrength={1.25}
        infiniteGrid={false}
      />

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

      {/* Section plane guide outline (visible only in section mode) */}
      {viewMode === 'section' && (
        <mesh position={[sectionOffsetMm, 18, 0]} rotation={[0, Math.PI / 2, 0]}>
          <planeGeometry args={[58, 42]} />
          <meshBasicMaterial
            color="#FF5C28"
            transparent
            opacity={0.07}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* === Z-UP CAD ASSEMBLY GROUP (+Z becomes world +Y) === */}
      <group rotation={[-Math.PI / 2, 0, 0]} name="clicker-z-up-root">
        {meshLivePreview?.active ? (
          <MeshLivePreviewLayer
            preview={meshLivePreview}
            tolerances={tolerances}
            clippingPlanes={activeClippingPlanes}
          />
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

            {/* Blue MX Switch inside socket (hidden in OrcaSlicer plate mode) */}
            {viewMode !== 'plate' && (
              <SwitchPreview3D
                tolerances={tolerances}
                pressOffsetMm={effectivePressMm}
                positionZ={switchPosZ}
                clippingPlanes={activeClippingPlanes}
              />
            )}

            {/* Cap mesh (vertex-colored filament layers, clickable to test click!) */}
            {coloredCapGeometry && (
              <mesh
                geometry={coloredCapGeometry}
                material={capMaterial}
                position={capPos}
                castShadow
                receiveShadow
                onPointerDown={handleCapPointerDown}
                onPointerOver={(e) => {
                  if (viewMode === 'plate') return;
                  e.stopPropagation();
                  setCapHovered(true);
                }}
                onPointerOut={() => setCapHovered(false)}
                name="clicker-cap"
              />
            )}

            {/* Live GPU preview ghost ring when dragging keyring sliders */}
            {keyringLivePreview?.active && (
              <KeyringGhostOverlay
                keyringPreview={keyringLivePreview}
                capGeometry={buildResult?.capGeometry ?? null}
                baseMetrics={baseMetrics}
                basePos={basePos}
                capPos={capPos}
              />
            )}
          </>
        )}

        {/* Exploded view vertical centerline guide */}
        {!meshLivePreview?.active && viewMode === 'exploded' && explodedRatio > 0.05 && (
          <primitive object={guideLineObject} />
        )}

        {/* OrcaSlicer print orientation labels */}
        {!meshLivePreview?.active && viewMode === 'plate' && baseMetrics && (
          <Html
            position={[
              basePos[0] + baseMetrics.center.x,
              -baseMetrics.dims.y / 2 - 5.5,
              1.5,
            ]}
            center
            distanceFactor={95}
          >
            <div className="pointer-events-none select-none whitespace-nowrap rounded-md border border-white/[0.12] bg-[#141519]/90 px-2.5 py-1 font-mono text-[10px] font-medium tracking-wider text-zinc-200 shadow-lg backdrop-blur">
              BASE · Z=0
            </div>
          </Html>
        )}

        {!meshLivePreview?.active && viewMode === 'plate' && capMetrics && (
          <Html
            position={[
              capPos[0] + capMetrics.center.x,
              -capMetrics.dims.y / 2 - 5.5,
              1.5,
            ]}
            center
            distanceFactor={95}
          >
            <div className="pointer-events-none select-none whitespace-nowrap rounded-md border border-[#FF5C28]/45 bg-[#141519]/90 px-2.5 py-1 font-mono text-[10px] font-medium tracking-wider text-[#FF5C28] shadow-lg backdrop-blur">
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
        maxDistance={260}
        maxPolarAngle={Math.PI * 0.62}
        onStart={() => {
          camTransitionRef.current.active = false;
        }}
      />
    </>
  );
}

const VIEW_MODES: Array<{
  id: ViewportViewMode;
  label: string;
  icon: typeof Box;
}> = [
  { id: 'assembled', label: 'Ensamblado', icon: Box },
  { id: 'exploded', label: 'Explotada', icon: Layers },
  { id: 'section', label: 'Corte', icon: Scissors },
  { id: 'plate', label: 'Placa K1 Max', icon: LayoutGrid },
];

export function Viewport3D({
  buildResult,
  tolerances,
  viewMode,
  onViewModeChange,
  isBuilding = false,
  buildingLabel,
  baseColorHex = '#334155',
  meshLivePreview = null,
  assemblyConfig = null,
  keyringLivePreview = null,
  hideTopToolbar = false,
  soundEnabled: soundEnabledProp,
  onSoundEnabledChange,
  resetCameraSignal: resetCameraSignalProp,
}: Viewport3DProps) {
  const [explodedPercent, setExplodedPercent] = useState(65);
  const [sectionOffsetMm, setSectionOffsetMm] = useState(0);
  const [internalSoundEnabled, setInternalSoundEnabled] = useState(true);
  const [clickCount, setClickCount] = useState(0);
  const [pressTriggerCount, setPressTriggerCount] = useState(0);
  const [internalResetCameraSignal, setInternalResetCameraSignal] = useState(0);

  const soundEnabled = soundEnabledProp ?? internalSoundEnabled;
  const resetCameraSignal = resetCameraSignalProp ?? internalResetCameraSignal;

  const toggleSound = useCallback(() => {
    const next = !soundEnabled;
    if (onSoundEnabledChange) {
      onSoundEnabledChange(next);
    } else {
      setInternalSoundEnabled(next);
    }
  }, [soundEnabled, onSoundEnabledChange]);

  const { playDownstroke, playUpstroke } = useMxBlueAudio();

  const triggerClick = useCallback(() => {
    setClickCount((prev) => prev + 1);
    setPressTriggerCount((prev) => prev + 1);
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
    <div className="relative h-full w-full overflow-hidden bg-[#0C0D10] select-none">
      {/* Subtle warm/neutral studio vignette */}
      <div
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background:
            'radial-gradient(ellipse at 50% 42%, rgba(255, 244, 232, 0.055) 0%, rgba(12, 13, 16, 0) 68%)',
        }}
      />

      {/* 3D Canvas */}
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{
          position: [DEFAULT_CAMERA_POS.x, DEFAULT_CAMERA_POS.y, DEFAULT_CAMERA_POS.z],
          fov: 35,
          near: 0.5,
          far: 1200,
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
          meshLivePreview={meshLivePreview}
          assemblyConfig={assemblyConfig}
          keyringLivePreview={keyringLivePreview}
          explodedRatio={explodedPercent / 100}
          sectionOffsetMm={sectionOffsetMm}
          pressTriggerCount={pressTriggerCount}
          soundEnabled={soundEnabled}
          resetCameraSignal={resetCameraSignal}
          onCapClick={triggerClick}
          playDownstroke={playDownstroke}
          playUpstroke={playUpstroke}
        />
      </Canvas>

      {/* Top Floating View Mode Toolbar (optional; hidden when App renders unified 48px bar) */}
      {!hideTopToolbar && (
        <div className="pointer-events-none absolute top-3 right-3 left-3 z-20 flex flex-wrap items-center justify-between gap-2">
          <div className="pointer-events-auto flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#141519]/88 p-1 shadow-xl backdrop-blur-xl">
            {VIEW_MODES.map(({ id, label, icon: Icon }) => {
              const active = viewMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onViewModeChange(id)}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all ${
                    active
                      ? 'bg-[#FF5C28]/18 text-[#FF5C28] ring-1 ring-[#FF5C28]/45 shadow-sm'
                      : 'text-zinc-300 hover:bg-white/[0.06] hover:text-zinc-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* Right Quick Controls */}
          <div className="pointer-events-auto flex items-center gap-1.5">
            {isBuilding && (
              <div className="flex items-center gap-1.5 rounded-lg border border-[#FF5C28]/35 bg-[#141519]/88 px-2.5 py-1.5 text-xs font-medium text-[#FF5C28] shadow-lg backdrop-blur-xl">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{buildingLabel ?? 'Construyendo...'}</span>
              </div>
            )}

            <button
              type="button"
              onClick={toggleSound}
              title={soundEnabled ? 'Silenciar click MX Azul' : 'Activar audio MX Azul'}
              className={`flex h-8 w-8 items-center justify-center rounded-lg border backdrop-blur-xl transition-colors ${
                soundEnabled
                  ? 'border-white/[0.08] bg-[#141519]/88 text-zinc-100 hover:bg-white/[0.08]'
                  : 'border-white/[0.06] bg-[#141519]/75 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-300'
              }`}
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => setInternalResetCameraSignal((n) => n + 1)}
              title="Resetear cámara"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#141519]/88 text-zinc-300 backdrop-blur-xl transition-colors hover:bg-white/[0.08] hover:text-zinc-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Empty state overlay */}
      {!buildResult && !isBuilding && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
          <div className="rounded-xl border border-white/[0.08] bg-[#141519]/88 px-5 py-3 text-sm text-zinc-300 shadow-xl backdrop-blur-xl">
            Selecciona una plantilla o carga un archivo para generar tu clicker MX.
          </div>
        </div>
      )}

      {/* Mode-specific Contextual Sliders (Exploded / Section) */}
      {viewMode === 'exploded' && (
        <div className="absolute bottom-16 left-1/2 z-20 flex w-72 max-w-[90%] -translate-x-1/2 items-center gap-3 rounded-full border border-white/[0.08] bg-[#141519]/88 px-4 py-2 shadow-xl backdrop-blur-xl">
          <Layers className="h-3.5 w-3.5 shrink-0 text-[#FF5C28]" />
          <div className="flex flex-1 flex-col gap-1">
            <div className="flex justify-between text-[11px] text-zinc-300">
              <span>Separación</span>
              <span className="font-mono tabular-nums text-[#FF5C28]">{explodedPercent}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={explodedPercent}
              onChange={(e) => setExplodedPercent(Number(e.target.value))}
              className="cf-slider h-[3px] w-full cursor-pointer appearance-none rounded-full bg-[#262830] accent-[#FF5C28]"
            />
          </div>
        </div>
      )}

      {viewMode === 'section' && (
        <div className="absolute bottom-16 left-1/2 z-20 flex w-80 max-w-[92%] -translate-x-1/2 items-center gap-3 rounded-full border border-white/[0.08] bg-[#141519]/88 px-4 py-2 shadow-xl backdrop-blur-xl">
          <Scissors className="h-3.5 w-3.5 shrink-0 text-[#FF5C28]" />
          <div className="flex flex-1 flex-col gap-1">
            <div className="flex justify-between text-[11px] text-zinc-300">
              <span>Plano de corte X</span>
              <span className="font-mono tabular-nums text-[#FF5C28]">
                {sectionOffsetMm >= 0 ? `+${sectionOffsetMm.toFixed(1)}` : sectionOffsetMm.toFixed(1)}{' '}
                mm
              </span>
            </div>
            <input
              type="range"
              min={-20}
              max={20}
              step={0.5}
              value={sectionOffsetMm}
              onChange={(e) => setSectionOffsetMm(Number(e.target.value))}
              className="cf-slider h-[3px] w-full cursor-pointer appearance-none rounded-full bg-[#262830] accent-[#FF5C28]"
            />
          </div>
          <button
            type="button"
            onClick={() => setSectionOffsetMm(0)}
            className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-zinc-300 transition-colors hover:bg-white/[0.1] hover:text-white"
          >
            0
          </button>
        </div>
      )}

      {/* Centered Bottom Precision Capsule: Dimensions HUD + "Probar Click" */}
      <div className="pointer-events-auto absolute bottom-3 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-full border border-white/[0.08] bg-[#141519]/88 py-1.5 pr-1.5 pl-4 text-[11px] text-zinc-300 shadow-2xl backdrop-blur-xl">
        <div className="hidden items-center gap-1.5 whitespace-nowrap sm:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
          <span className="text-zinc-500">Base</span>
          <span className="font-mono tabular-nums text-zinc-100">
            {baseMetrics
              ? `${baseMetrics.dims.x.toFixed(1)}×${baseMetrics.dims.y.toFixed(1)}×${baseMetrics.dims.z.toFixed(1)}`
              : '—'}
          </span>
        </div>
        <span className="hidden h-3 w-px bg-white/[0.08] sm:inline-block" />
        <div className="hidden items-center gap-1.5 whitespace-nowrap md:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-[#FF5C28]" />
          <span className="text-zinc-500">Tapa</span>
          <span className="font-mono tabular-nums text-zinc-100">
            {capMetrics
              ? `${capMetrics.dims.x.toFixed(1)}×${capMetrics.dims.y.toFixed(1)}×${capMetrics.dims.z.toFixed(1)}`
              : '—'}
          </span>
        </div>
        <span className="hidden h-3 w-px bg-white/[0.08] md:inline-block" />
        <div className="flex items-center gap-1 whitespace-nowrap">
          <span className="text-zinc-500">Clicks</span>
          <span className="font-mono font-semibold tabular-nums text-zinc-100">{clickCount}</span>
        </div>

        <button
          type="button"
          onClick={triggerClick}
          disabled={!buildResult || viewMode === 'plate'}
          aria-label="Probar Click"
          className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#FF5C28] px-3.5 py-1.5 text-xs font-semibold text-zinc-950 shadow-[0_2px_10px_rgba(255,92,40,0.3)] transition-all hover:bg-[#ff6f42] active:translate-y-0.5 active:shadow-none disabled:cursor-not-allowed disabled:bg-white/[0.06] disabled:text-zinc-500 disabled:shadow-none"
        >
          <MousePointerClick className="h-3.5 w-3.5" />
          <span>Probar Click</span>
        </button>
      </div>
    </div>
  );
}

export default Viewport3D;
