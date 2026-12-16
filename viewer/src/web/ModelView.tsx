import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import type { Bed } from '../shared/api.ts';
import { Fit, Stage, ZUp, fmt } from './scene.tsx';

interface Loaded {
  url: string;
  geometry: THREE.BufferGeometry;
  size: THREE.Vector3;
  box: THREE.Box3;
}

export function ModelView({ url, bed, fitKey, color }: { url?: string; bed: Bed; fitKey: string; color: string }) {
  const [model, setModel] = useState<Loaded>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status} loading STL`))))
      .then((buf) => {
        if (cancelled) return;
        const geometry = new STLLoader().parse(buf);
        // Centre on the bed in x/y and drop onto it, like the slicer's --ensure-on-bed.
        geometry.computeBoundingBox();
        const box = geometry.boundingBox!;
        const center = box.getCenter(new THREE.Vector3());
        geometry.translate(-center.x, -center.y, -box.min.z);
        geometry.computeVertexNormals();
        geometry.computeBoundingBox();
        const placed = geometry.boundingBox!.clone();
        setModel((old) => {
          old?.geometry.dispose();
          return { url, geometry, size: placed.getSize(new THREE.Vector3()), box: placed };
        });
        setError(undefined);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [url]);

  const fits = model && model.size.x <= bed.x && model.size.y <= bed.y && (!bed.maxZ || model.size.z <= bed.maxZ);
  return (
    <div className="model-view">
      <Stage bed={bed}>
        {model && (
          <ZUp>
            <mesh geometry={model.geometry}>
              <meshStandardMaterial color={color} roughness={0.55} metalness={0.05} />
            </mesh>
          </ZUp>
        )}
        <Fit box={model?.box} fitKey={fitKey} />
      </Stage>
      <div className="overlay">
        {model && (
          <span className={fits ? undefined : 'error'}>
            {fmt(model.size.x)} × {fmt(model.size.y)} × {fmt(model.size.z)} mm
            {!fits && ` — larger than the bed (${bed.x} × ${bed.y}${bed.maxZ ? ` × ${bed.maxZ}` : ''})`}
          </span>
        )}
        {!url && !model && <span>No STL yet</span>}
        {error && <span className="error">{error}</span>}
      </div>
    </div>
  );
}
