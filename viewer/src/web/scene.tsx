// Pieces shared by the model and toolpath views: one bed, one lighting setup, one camera fit.
import { useEffect, useState, type ReactNode } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { Grid, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Bed } from '../shared/api.ts';

// OpenSCAD and G-code are Z-up; three.js is Y-up. Content goes inside <ZUp>, a group rotated
// -90° about X, so (x, y, z) shows as three (x, z, -y): the bed is three's XZ plane and the
// part's front (-y) faces the default camera. The bed is centred on the origin.
const Z_UP: [number, number, number] = [-Math.PI / 2, 0, 0];

export function ZUp({ children, offset }: { children: ReactNode; offset?: [number, number, number] }) {
  return (
    <group rotation={Z_UP}>
      <group position={offset}>{children}</group>
    </group>
  );
}

export function Stage({ bed, children }: { bed: Bed; children: ReactNode }) {
  return (
    // Render on demand: a static scene costs nothing, and software-rendered WebGL (the agent's
    // browser) stays responsive. Controls and prop changes invalidate; manual moves must too.
    <Canvas frameloop="demand" camera={{ fov: 35, near: 1, far: 5000, position: [150, 150, 250] }}>
      <color attach="background" args={['#1c1814']} />
      <hemisphereLight args={['#fff6ec', '#3a2f26', 1.3]} />
      <directionalLight position={[200, 400, 300]} intensity={1.6} />
      <directionalLight position={[-300, 100, -200]} intensity={0.5} />
      <Grid
        args={[bed.x, bed.y]}
        cellSize={10}
        sectionSize={50}
        cellColor="#3a3129"
        sectionColor="#5e4f41"
        cellThickness={0.6}
        sectionThickness={1}
        position={[0, -0.01, 0]}
      />
      {children}
      <OrbitControls makeDefault enableDamping />
    </Canvas>
  );
}

/**
 * Frame a box (Z-up coordinates, bed centred on the origin) once per fitKey — not on every
 * update, so re-renders and layer changes don't move the camera.
 */
export function Fit({ box, fitKey }: { box?: THREE.Box3; fitKey: string }) {
  const { camera, controls, invalidate } = useThree();
  const [fitted, setFitted] = useState<string>();
  useEffect(() => {
    if (!box || box.isEmpty() || fitted === fitKey || !controls) return;
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    const target = new THREE.Vector3(c.x, c.z, -c.y); // to three's Y-up
    const d = Math.max(size.x, size.y, size.z) * 1.6 + 40;
    camera.position.set(target.x + d * 0.55, target.y + d * 0.6, target.z + d * 0.9);
    const orbit = controls as unknown as OrbitControlsImpl;
    orbit.target.copy(target);
    orbit.update();
    invalidate();
    setFitted(fitKey);
  }, [box, fitKey, fitted, camera, controls, invalidate]);
  return null;
}

export const fmt = (n: number) => (Math.round(n * 10) / 10).toString();
