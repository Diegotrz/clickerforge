import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { SwitchTolerances } from '../types/clicker';

/** Offset (mm) from the top of the mounting plate to the top of the MX upper housing. */
export const SWITCH_HOUSING_TOP_OFFSET_MM = 6.6;
/** Offset (mm) from the top of the mounting plate to the tip of the MX '+' stem at rest. */
export const SWITCH_STEM_TOP_OFFSET_MM = 10.6;
/** Maximum real travel of a Cherry MX Blue switch (mm). */
export const SWITCH_MAX_TRAVEL_MM = 4.0;

export interface SwitchPreview3DProps {
  tolerances: SwitchTolerances;
  pressOffsetMm?: number;
  positionZ?: number;
  clippingPlanes?: THREE.Plane[];
  opacity?: number;
}

const LOWER_BODY_SIZE_MM = 13.8;
const LOWER_BODY_DEPTH_MM = 5.0;
const UPPER_FLANGE_SIZE_MM = 15.6;
const UPPER_FLANGE_HEIGHT_MM = 1.0;
const PIN_LENGTH_MM = 3.3;

export function SwitchPreview3D({
  tolerances,
  pressOffsetMm = 0,
  positionZ = 0,
  clippingPlanes = [],
  opacity = 1,
}: SwitchPreview3DProps) {
  const clampedPress = Math.max(0, Math.min(SWITCH_MAX_TRAVEL_MM, pressOffsetMm));
  const hasClipping = clippingPlanes.length > 0;
  const side = hasClipping ? THREE.DoubleSide : THREE.FrontSide;
  const isTransparent = opacity < 0.999;

  const upperHousingGeo = useMemo(() => {
    // Narrow rectangular tapered upper housing from Z = 2.6 mm (11.0 x 10.6 mm) to Z = 6.6 mm (9.4 x 7.6 mm)
    // so it travels cleanly inside the 12.6 x 12.6 x 4.6 mm hidden cap pocket without collision.
    const geo = new THREE.CylinderGeometry(1, 1, 4.0, 4, 1);
    geo.rotateY(Math.PI / 4);
    geo.rotateX(Math.PI / 2);
    const pos = geo.getAttribute('position');
    const sqrt2 = Math.SQRT2;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      const isTop = z > 0;
      const halfW = (isTop ? 9.4 : 11.0) / 2;
      const halfD = (isTop ? 7.6 : 10.6) / 2;
      pos.setX(i, pos.getX(i) * halfW * sqrt2);
      pos.setY(i, pos.getY(i) * halfD * sqrt2);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    // Shift so tapered upper section spans Z = 2.6 mm to Z = 6.6 mm
    geo.translate(0, 0, 2.6 + 2.0);
    return geo;
  }, []);

  const upperShoulderGeo = useMemo(() => {
    // Wider lower skirt between the flange (Z = 1.0) and Z = 2.6 (stays inside the base pocket)
    const geo = new THREE.CylinderGeometry(1, 1, 1.6, 4, 1);
    geo.rotateY(Math.PI / 4);
    geo.rotateX(Math.PI / 2);
    const pos = geo.getAttribute('position');
    const sqrt2 = Math.SQRT2;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      const isTop = z > 0;
      const halfW = (isTop ? 11.2 : 14.0) / 2;
      const halfD = (isTop ? 10.8 : 13.8) / 2;
      pos.setX(i, pos.getX(i) * halfW * sqrt2);
      pos.setY(i, pos.getY(i) * halfD * sqrt2);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.translate(0, 0, UPPER_FLANGE_HEIGHT_MM + 0.8);
    return geo;
  }, []);

  const springGeo = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    const turns = 6;
    const steps = 72;
    const radius = 1.75;
    const height = 4.6;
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
      upperShoulderGeo.dispose();
      springGeo.dispose();
    };
  }, [upperHousingGeo, upperShoulderGeo, springGeo]);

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
  const crossHeight = 4.0;
  const plateLipZ = -tolerances.plateThicknessMm;
  const springScaleZ = Math.max(0.32, (4.6 - clampedPress * 0.65) / 4.6);

  return (
    <group position={[0, 0, positionZ]} name="mx-blue-switch">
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
        geometry={springGeo}
        material={materials.springSteel}
        position={[0, 0, -2.4]}
        scale={[1, 1, springScaleZ]}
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

      {/* Tapered translucent upper shell (skirt in base pocket + narrow upper pyramid) */}
      <mesh geometry={upperShoulderGeo} material={materials.upperHousing} receiveShadow />
      <mesh geometry={upperHousingGeo} material={materials.upperHousing} receiveShadow />

      {/* Top guide rim */}
      <mesh position={[0, 0, SWITCH_HOUSING_TOP_OFFSET_MM - 0.15]} material={materials.upperFlange}>
        <boxGeometry args={[9.4, 7.6, 0.35]} />
      </mesh>

      {/* === MOVING MX BLUE CLICKY STEM (+ cross) === */}
      <group position={[0, 0, -clampedPress]} name="mx-blue-stem">
        {/* Lower internal slider plunger visible through smoky housing */}
        <mesh
          position={[0, 0, 2.9]}
          material={materials.stemCollar}
          castShadow
        >
          <boxGeometry args={[6.9, 5.4, 5.8]} />
        </mesh>

        {/* Blue click-jacket collar visible just above the housing */}
        <mesh
          position={[0, 0, SWITCH_HOUSING_TOP_OFFSET_MM - 0.1]}
          material={materials.stemBlue}
          castShadow
        >
          <boxGeometry args={[5.8, 4.9, 0.85]} />
        </mesh>

        {/* '+' Cross stem horizontal arm (X axis) */}
        <mesh
          position={[0, 0, SWITCH_STEM_TOP_OFFSET_MM - crossHeight / 2]}
          material={materials.stemBlue}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[crossArmLen, crossArmThick, crossHeight]} />
        </mesh>

        {/* '+' Cross stem vertical arm (Y axis) */}
        <mesh
          position={[0, 0, SWITCH_STEM_TOP_OFFSET_MM - crossHeight / 2]}
          material={materials.stemBlue}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[crossArmThick, crossArmLen, crossHeight]} />
        </mesh>

        {/* Subtle bevel cap highlight at top of stem cross */}
        <mesh
          position={[0, 0, SWITCH_STEM_TOP_OFFSET_MM - 0.08]}
          material={materials.stemCollar}
        >
          <boxGeometry args={[crossArmLen * 0.86, crossArmThick * 0.86, 0.16]} />
        </mesh>
        <mesh
          position={[0, 0, SWITCH_STEM_TOP_OFFSET_MM - 0.08]}
          material={materials.stemCollar}
        >
          <boxGeometry args={[crossArmThick * 0.86, crossArmLen * 0.86, 0.16]} />
        </mesh>
      </group>
    </group>
  );
}

export default SwitchPreview3D;
