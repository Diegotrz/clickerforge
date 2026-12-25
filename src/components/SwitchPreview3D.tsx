import { type Ref, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { SwitchTolerances } from '../types/clicker';

import {
  MX_BELOW_PLATE_MM,
  MX_BODY_BELOW_PLATE_MM as LOWER_BODY_DEPTH_MM,
  MX_FLANGE_HEIGHT_MM as UPPER_FLANGE_HEIGHT_MM,
  MX_FLANGE_SIZE_MM as UPPER_FLANGE_SIZE_MM,
  MX_HOUSING_SHOULDER_MM,
  MX_HOUSING_TOP_MM,
  MX_HOUSING_TOP_SIZE_MM,
  MX_STEM_PROTRUSION_MM,
  MX_TRAVEL_MM,
} from '../cad/mxSwitch';

/** Lets the click animation move the stem every frame without re-rendering the component. */
export interface SwitchPreviewHandle {
  setPress: (offsetMm: number) => void;
}

export interface SwitchPreview3DProps {
  ref?: Ref<SwitchPreviewHandle>;
  tolerances: SwitchTolerances;
  positionX?: number;
  positionZ?: number;
  clippingPlanes?: THREE.Plane[];
  opacity?: number;
}

const NO_CLIPPING: THREE.Plane[] = [];
const STEM_TIP_MM = MX_HOUSING_TOP_MM + MX_STEM_PROTRUSION_MM;
const SPRING_LENGTH_MM = 4.6;
const LOWER_BODY_SIZE_MM = 13.8;
const PIN_LENGTH_MM = MX_BELOW_PLATE_MM - LOWER_BODY_DEPTH_MM;

export function SwitchPreview3D({
  ref,
  tolerances,
  positionX = 0,
  positionZ = 0,
  clippingPlanes = NO_CLIPPING,
  opacity = 1,
}: SwitchPreview3DProps) {
  const stemRef = useRef<THREE.Group>(null);
  const springRef = useRef<THREE.Mesh>(null);
  useImperativeHandle(ref, () => ({
    setPress(offsetMm) {
      const press = Math.max(0, Math.min(MX_TRAVEL_MM, offsetMm));
      stemRef.current?.position.setZ(-press);
      springRef.current?.scale.setZ(Math.max(0.32, (SPRING_LENGTH_MM - press * 0.65) / SPRING_LENGTH_MM));
    },
  }), []);
  const hasClipping = clippingPlanes.length > 0;
  const side = hasClipping ? THREE.DoubleSide : THREE.FrontSide;
  const isTransparent = opacity < 0.999;

  // Real MX housing: a single pyramid from the flange (14.0 x 13.8) to its top face (11.0 x 10.6)
  const upperHousingGeo = useMemo(() => {
    const height = MX_HOUSING_TOP_MM - UPPER_FLANGE_HEIGHT_MM;
    const geo = new THREE.BoxGeometry(1, 1, height);
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const size = pos.getZ(i) > 0 ? MX_HOUSING_TOP_SIZE_MM : MX_HOUSING_SHOULDER_MM;
      pos.setX(i, pos.getX(i) * size.x);
      pos.setY(i, pos.getY(i) * size.y);
    }
    geo.computeVertexNormals();
    geo.translate(0, 0, UPPER_FLANGE_HEIGHT_MM + height / 2);
    return geo;
  }, []);

  const springGeo = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    const turns = 6;
    const steps = 72;
    const radius = 1.75;
    const height = SPRING_LENGTH_MM;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const angle = t * turns * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius, t * height));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    return new THREE.TubeGeometry(curve, 64, 0.16, 6, false);
  }, []);

  useEffect(() => {
    return () => {
      upperHousingGeo.dispose();
      springGeo.dispose();
    };
  }, [upperHousingGeo, springGeo]);

  // Materials recreated only when clipping/opacity/side change cleanly
  const materials = useMemo(() => {
    const lowerHousing = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.58,
      metalness: 0.12,
      clippingPlanes,
      clipShadows: true,
      side,
      transparent: isTransparent,
      opacity,
    });

    const latchPlastic = new THREE.MeshStandardMaterial({
      color: '#334155',
      roughness: 0.5,
      metalness: 0.15,
      clippingPlanes,
      clipShadows: true,
      side,
      transparent: isTransparent,
      opacity,
    });

    const upperHousing = new THREE.MeshPhysicalMaterial({
      color: '#cbd5e1',
      roughness: 0.24,
      metalness: 0.05,
      transparent: true,
      opacity: Math.min(opacity, hasClipping ? 0.55 : 0.42),
      depthWrite: false,
      clippingPlanes,
      clipShadows: true,
      side: THREE.DoubleSide,
    });

    const upperFlange = new THREE.MeshStandardMaterial({
      color: '#94a3b8',
      roughness: 0.36,
      metalness: 0.12,
      transparent: true,
      opacity: Math.min(opacity, hasClipping ? 0.72 : 0.62),
      clippingPlanes,
      clipShadows: true,
      side: THREE.DoubleSide,
    });

    const stemBlue = new THREE.MeshStandardMaterial({
      color: '#0ea5e9',
      roughness: 0.32,
      metalness: 0.08,
      emissive: '#0284c7',
      emissiveIntensity: 0.18,
      clippingPlanes,
      clipShadows: true,
      side,
      transparent: isTransparent,
      opacity,
    });

    const stemCollar = new THREE.MeshStandardMaterial({
      color: '#0284c7',
      roughness: 0.38,
      metalness: 0.1,
      clippingPlanes,
      clipShadows: true,
      side,
      transparent: isTransparent,
      opacity,
    });

    const goldPin = new THREE.MeshStandardMaterial({
      color: '#eab308',
      roughness: 0.22,
      metalness: 0.92,
      clippingPlanes,
      clipShadows: true,
      side,
      transparent: isTransparent,
      opacity,
    });

    const ledLens = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.15,
      metalness: 0.05,
      transparent: true,
      opacity: Math.min(opacity, 0.7),
      clippingPlanes,
      side: THREE.DoubleSide,
    });

    const springSteel = new THREE.MeshStandardMaterial({
      color: '#94a3b8',
      roughness: 0.28,
      metalness: 0.85,
      clippingPlanes,
      side,
      transparent: isTransparent,
      opacity,
    });

    return {
      lowerHousing,
      latchPlastic,
      upperHousing,
      upperFlange,
      stemBlue,
      stemCollar,
      goldPin,
      ledLens,
      springSteel,
    };
  }, [clippingPlanes, side, isTransparent, opacity, hasClipping]);

  useEffect(() => {
    return () => {
      Object.values(materials).forEach((mat) => mat.dispose());
    };
  }, [materials]);

  // Fit stem cross slightly smaller than socket tolerance for clear visual clearance
  const crossArmLen = Math.max(3.6, Math.min(4.1, tolerances.stemCrossLengthMm - 0.15));
  const crossArmThick = Math.max(1.0, Math.min(1.25, tolerances.stemCrossWidthMm - 0.18));
  const crossHeight = MX_STEM_PROTRUSION_MM;
  const plateLipZ = -tolerances.plateThicknessMm;

  return (
    <group position={[positionX, 0, positionZ]} name="mx-blue-switch">
      {/* === LOWER HOUSING (13.8 x 13.8 mm below mounting plate) === */}
      <mesh
        position={[0, 0, -LOWER_BODY_DEPTH_MM / 2]}
        material={materials.lowerHousing}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[LOWER_BODY_SIZE_MM, LOWER_BODY_SIZE_MM, LOWER_BODY_DEPTH_MM]} />
      </mesh>

      {/* Bottom central PCB guide post */}
      <mesh
        position={[0, 0, -LOWER_BODY_DEPTH_MM - PIN_LENGTH_MM / 2]}
        rotation={[Math.PI / 2, 0, 0]}
        material={materials.lowerHousing}
        castShadow
      >
        <cylinderGeometry args={[1.95, 1.85, PIN_LENGTH_MM, 16]} />
      </mesh>

      {/* Two side snap-in latches that hook underneath the plateThicknessMm lip */}
      {[-1, 1].map((dirY) => (
        <group key={`latch-${dirY}`}>
          {/* Vertical latch arm */}
          <mesh
            position={[0, dirY * (LOWER_BODY_SIZE_MM / 2 + 0.18), plateLipZ - 0.55]}
            material={materials.latchPlastic}
            castShadow
          >
            <boxGeometry args={[3.8, 0.55, 1.4]} />
          </mesh>
          {/* Hook wedge tucked under the mounting lip */}
          <mesh
            position={[0, dirY * (LOWER_BODY_SIZE_MM / 2 + 0.36), plateLipZ - 0.18]}
            material={materials.latchPlastic}
            castShadow
          >
            <boxGeometry args={[3.4, 0.48, 0.48]} />
          </mesh>
        </group>
      ))}

      {/* Standard MX 3-pin metallic gold contact legs */}
      <mesh
        position={[-2.54, 5.08, -LOWER_BODY_DEPTH_MM - PIN_LENGTH_MM / 2]}
        material={materials.goldPin}
        castShadow
      >
        <boxGeometry args={[0.92, 0.38, PIN_LENGTH_MM]} />
      </mesh>
      <mesh
        position={[3.81, 2.54, -LOWER_BODY_DEPTH_MM - PIN_LENGTH_MM / 2]}
        material={materials.goldPin}
        castShadow
      >
        <boxGeometry args={[0.92, 0.38, PIN_LENGTH_MM]} />
      </mesh>

      {/* Small copper/gold leaf contact visible inside bottom housing */}
      <mesh
        position={[2.8, 2.8, -LOWER_BODY_DEPTH_MM / 2 + 1.2]}
        material={materials.goldPin}
      >
        <boxGeometry args={[3.2, 0.4, 3.6]} />
      </mesh>

      {/* Front LED / light-pipe housing slot */}
      <mesh position={[0, -5.6, 0.45]} material={materials.ledLens}>
        <boxGeometry args={[5.4, 2.2, 1.5]} />
      </mesh>

      {/* === INTERNAL SPRING (compresses with click) === */}
      <mesh
        ref={springRef}
        geometry={springGeo}
        material={materials.springSteel}
        position={[0, 0, -2.4]}
      />

      {/* === UPPER HOUSING (smoky translucent + side retention clips) === */}
      {/* Flange resting on Z = 0 (top of base mounting plate) */}
      <mesh
        position={[0, 0, UPPER_FLANGE_HEIGHT_MM / 2]}
        material={materials.upperFlange}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[UPPER_FLANGE_SIZE_MM, UPPER_FLANGE_SIZE_MM, UPPER_FLANGE_HEIGHT_MM]} />
      </mesh>

      {/* Four corner retention clips hooking onto the lower housing */}
      {[-1, 1].map((sideX) =>
        [-1, 1].map((posY) => (
          <mesh
            key={`clip-${sideX}-${posY}`}
            position={[sideX * 7.25, posY * 4.2, -0.55]}
            material={materials.latchPlastic}
          >
            <boxGeometry args={[0.7, 1.8, 2.5]} />
          </mesh>
        )),
      )}

      {/* Tapered translucent upper shell */}
      <mesh geometry={upperHousingGeo} material={materials.upperHousing} receiveShadow />

      {/* Top guide rim */}
      <mesh position={[0, 0, MX_HOUSING_TOP_MM - 0.175]} material={materials.upperFlange}>
        <boxGeometry args={[MX_HOUSING_TOP_SIZE_MM.x, MX_HOUSING_TOP_SIZE_MM.y, 0.35]} />
      </mesh>

      {/* === MOVING MX BLUE CLICKY STEM (+ cross) === */}
      <group ref={stemRef} name="mx-blue-stem">
        {/* Lower internal slider plunger visible through smoky housing */}
        <mesh
          position={[0, 0, 2.9]}
          material={materials.stemCollar}
          castShadow
        >
          <boxGeometry args={[6.9, 5.4, 5.8]} />
        </mesh>

        {/* Blue click-jacket collar, flush with the housing: the cap post rests on it */}
        <mesh
          position={[0, 0, MX_HOUSING_TOP_MM - 0.425]}
          material={materials.stemBlue}
          castShadow
        >
          <boxGeometry args={[5.8, 4.9, 0.85]} />
        </mesh>

        {/* '+' Cross stem horizontal arm (X axis) */}
        <mesh
          position={[0, 0, STEM_TIP_MM - crossHeight / 2]}
          material={materials.stemBlue}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[crossArmLen, crossArmThick, crossHeight]} />
        </mesh>

        {/* '+' Cross stem vertical arm (Y axis) */}
        <mesh
          position={[0, 0, STEM_TIP_MM - crossHeight / 2]}
          material={materials.stemBlue}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[crossArmThick, crossArmLen, crossHeight]} />
        </mesh>

        {/* Subtle bevel cap highlight at top of stem cross */}
        <mesh
          position={[0, 0, STEM_TIP_MM - 0.08]}
          material={materials.stemCollar}
        >
          <boxGeometry args={[crossArmLen * 0.86, crossArmThick * 0.86, 0.16]} />
        </mesh>
        <mesh
          position={[0, 0, STEM_TIP_MM - 0.08]}
          material={materials.stemCollar}
        >
          <boxGeometry args={[crossArmThick * 0.86, crossArmLen * 0.86, 0.16]} />
        </mesh>
      </group>
    </group>
  );
}

export default SwitchPreview3D;
