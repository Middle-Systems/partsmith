import { useEffect, useLayoutEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { Bed } from '../shared/api.ts';
import { decodeToolpath, type Toolpath } from '../shared/gcode.ts';
import { Fit, Stage, ZUp } from './scene.tsx';

// Feature colours close to PrusaSlicer's preview, so the picture matches what users know.
const FEATURE_COLORS: Record<string, string> = {
  'External perimeter': '#ff7d38',
  Perimeter: '#ffe64d',
  'Overhang perimeter': '#3b5bff',
  'Internal infill': '#b03029',
  'Solid infill': '#d732d7',
  'Top solid infill': '#ff1a1a',
  'Bridge infill': '#4d80ba',
  'Gap fill': '#ffffff',
  'Skirt/Brim': '#00876e',
  Skirt: '#00876e',
  'Support material': '#00ff00',
  'Support material interface': '#008000',
  Ironing: '#ff8c69',
  'Wipe tower': '#b3e3ab',
};
const colorOf = (type: string) => FEATURE_COLORS[type] ?? '#9aa0a8';
const SUPPORT = /support/i;

/** follow: the printer's progress through this file (0..1) — shows the layer being printed. */
export function GcodeView({ url, bed, fitKey, follow }: { url: string; bed: Bed; fitKey: string; follow?: number }) {
  const [tp, setTp] = useState<Toolpath>();
  const [error, setError] = useState<string>();
  const [layer, setLayerState] = useState(0);
  const [following, setFollowing] = useState(true);
  const setLayer: typeof setLayerState = (v) => {
    setFollowing(false); // the user took over
    setLayerState(v);
  };
  const [hidden, setHidden] = useState<Set<number>>(new Set());

  useEffect(() => {
    let cancelled = false;
    setError(undefined);
    fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status} loading toolpath`))))
      .then((buf) => {
        if (cancelled) return;
        const next = decodeToolpath(buf);
        setTp(next);
        setLayerState((l) => (l === 0 || l >= next.layers.length ? next.layers.length - 1 : l));
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [url]);

  // Geometry: shared positions/colours; the index lists the segments of visible feature types,
  // and layerEnds[i] is where layer i ends in the index — so a layer range is one drawRange.
  const scene = useMemo(() => {
    if (!tp) return undefined;
    const positions = new THREE.BufferAttribute(tp.positions, 3);
    const colors = new Float32Array(tp.typeIds.length * 6);
    const palette = tp.types.map((t) => new THREE.Color(colorOf(t)));
    tp.typeIds.forEach((id, i) => {
      const c = palette[id];
      colors.set([c.r, c.g, c.b, c.r, c.g, c.b], i * 6);
    });
    const colorAttr = new THREE.BufferAttribute(colors, 3);
    const indices = new Uint32Array(tp.typeIds.length * 2);
    let n = 0;
    const layerEnds = tp.layers.map((l) => {
      for (let s = l.start; s < l.end; s++) {
        if (hidden.has(tp.typeIds[s])) continue;
        indices[n++] = s * 2;
        indices[n++] = s * 2 + 1;
      }
      return n;
    });
    const index = new THREE.BufferAttribute(indices.subarray(0, n), 1);
    const make = () => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', positions);
      g.setAttribute('color', colorAttr);
      g.setIndex(index);
      return g;
    };
    const box = new THREE.Box3(new THREE.Vector3(...tp.min), new THREE.Vector3(...tp.max));
    box.translate(new THREE.Vector3(-bed.x / 2, -bed.y / 2, 0));
    return { below: make(), current: make(), layerEnds, box };
  }, [tp, hidden, bed.x, bed.y]);

  useEffect(() => () => {
    scene?.below.dispose();
    scene?.current.dispose();
  }, [scene]);

  const max = (tp?.layers.length ?? 1) - 1;
  // Follow the print: the layer whose first extrusion the printer's file position has passed.
  useEffect(() => {
    if (!tp || follow === undefined || !following || tp.layers.length === 0) return;
    const pos = follow * tp.length;
    let i = 0;
    while (i < tp.layers.length - 1 && tp.layers[i + 1].offset <= pos) i++;
    setLayerState(i);
  }, [tp, follow, following]);

  const onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') setLayer((l) => Math.min(max, l + step));
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') setLayer((l) => Math.max(0, l - step));
    else if (e.key === 'Home') setLayer(0);
    else if (e.key === 'End') setLayer(max);
    else return;
    e.preventDefault();
  };

  const totals = tp ? tp.extruded.reduce((a, b) => a + b, 0) : 0;
  const current = tp?.layers[layer];
  const supportInLayer =
    tp && current ? countTypes(tp, current.start, current.end, (t) => SUPPORT.test(tp.types[t])) : 0;

  return (
    <div className="model-view gcode-view" tabIndex={0} onKeyDown={onKey}>
      <Stage bed={bed}>
        {scene && (
          <ZUp offset={[-bed.x / 2, -bed.y / 2, 0]}>
            <lineSegments geometry={scene.below}>
              <lineBasicMaterial vertexColors color="#9a9a9a" />
            </lineSegments>
            <lineSegments geometry={scene.current}>
              <lineBasicMaterial vertexColors />
            </lineSegments>
            <LayerRange scene={scene} layer={layer} />
          </ZUp>
        )}
        <Fit box={scene?.box} fitKey={fitKey} />
      </Stage>

      {tp && tp.layers.length > 0 && (
        <div className="layer-slider">
          <span>{tp.layers.length}</span>
          <input
            type="range"
            min={0}
            max={max}
            value={layer}
            onChange={(e) => setLayer(Number(e.target.value))}
            aria-label="Layer"
          />
          <span>1</span>
        </div>
      )}

      <div className="overlay">
        {current && (
          <span>
            Layer {layer + 1} / {tp!.layers.length} · Z {current.z.toFixed(2)} mm
            {supportInLayer > 0 && <em className="support-note"> · supports on this layer</em>}
          </span>
        )}
        {tp && tp.layers.length === 0 && <span>No extrusion found in this G-code</span>}
        {!tp && !error && <span>Loading toolpath…</span>}
        {error && <span className="error">{error}</span>}
        <span className="hint">↑/↓ layer · Shift ×10 · Home/End</span>
        {follow !== undefined && !following && (
          <button className="follow" onClick={() => setFollowing(true)}>
            Follow the print
          </button>
        )}
      </div>

      {tp && (
        <ul className="legend">
          {tp.types.map((t, id) =>
            tp.extruded[id] > 0 ? (
              <li key={t}>
                <label>
                  <input
                    type="checkbox"
                    checked={!hidden.has(id)}
                    onChange={() =>
                      setHidden((h) => {
                        const next = new Set(h);
                        if (!next.delete(id)) next.add(id);
                        return next;
                      })
                    }
                  />
                  <i style={{ background: colorOf(t) }} />
                  {t}
                  <small>{Math.round((tp.extruded[id] / totals) * 100)}%</small>
                </label>
              </li>
            ) : null,
          )}
        </ul>
      )}
    </div>
  );
}

type Layered = { below: THREE.BufferGeometry; current: THREE.BufferGeometry; layerEnds: number[] };
/** Shows layers below `layer` grey and `layer` itself in colour. The canvas renders on demand
 * and draw ranges aren't props, so this asks for the redraw itself. */
function LayerRange({ scene, layer }: { scene: Layered; layer: number }) {
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const start = layer > 0 ? scene.layerEnds[layer - 1] : 0;
    scene.below.setDrawRange(0, start);
    scene.current.setDrawRange(start, scene.layerEnds[layer] - start);
    invalidate();
  }, [scene, layer, invalidate]);
  return null;
}

function countTypes(tp: Toolpath, start: number, end: number, match: (typeId: number) => boolean): number {
  let n = 0;
  for (let s = start; s < end; s++) if (match(tp.typeIds[s])) n++;
  return n;
}
