// G-code → extrusion toolpath, for the layer preview.
//
// Understands what slicers emit for Marlin/Klipper: G0/G1 (G2/G3 arcs are drawn as chords),
// G90/G91, M82/M83, G92, and PrusaSlicer/SuperSlicer/OrcaSlicer comments: ;LAYER_CHANGE + ;Z:
// for layers and ;TYPE: for features. Without layer markers, a new layer starts when extrusion
// resumes at a higher Z. Only extruding moves are kept; travels and retractions are dropped.

export interface Toolpath {
  types: string[]; // feature names; typeIds index into this
  layers: Layer[];
  positions: Float32Array; // 6 floats (x1 y1 z1 x2 y2 z2) per segment, in G-code coordinates
  typeIds: Uint8Array; // one per segment
  extruded: number[]; // filament length (mm) per type
  min: [number, number, number];
  max: [number, number, number];
  length: number; // characters of G-code (= bytes: G-code is ASCII)
}

export interface Layer {
  z: number;
  start: number; // first segment
  end: number; // one past the last segment
  offset: number; // where the layer's first extrusion is in the file — Moonraker's progress is a file position
}

const MAX_TYPES = 255;

export function parseToolpath(text: string): Toolpath {
  const types: string[] = [];
  const typeIndex = new Map<string, number>();
  const extruded: number[] = [];
  const typeId = (name: string) => {
    let id = typeIndex.get(name);
    if (id === undefined) {
      id = types.length < MAX_TYPES ? types.length : MAX_TYPES - 1;
      if (id === types.length) {
        types.push(name);
        extruded.push(0);
      }
      typeIndex.set(name, id);
    }
    return id;
  };

  let pos = new Float32Array(1 << 16);
  let ids = new Uint8Array(1 << 13);
  let count = 0;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];

  const markers = text.includes(';LAYER_CHANGE');
  const layers: Layer[] = [];
  let layerPending = !markers; // marker mode: a layer opens at ;LAYER_CHANGE
  let markerZ: number | undefined;

  let x = 0, y = 0, z = 0, e = 0;
  let absXYZ = true, absE = true;
  let type = typeId('Unknown');

  let preamble = false; // extrusion before the first layer marker (purge line) joins layer 1
  const openLayer = (atZ: number) => {
    const last = layers[layers.length - 1];
    if (preamble && last) {
      preamble = false;
      last.z = atZ;
      return;
    }
    if (last) last.end = count;
    if (last && last.start === count) layers.pop(); // drop layers with no extrusion
    layers.push({ z: atZ, start: count, end: count, offset: lineAt });
  };

  let lineStart = 0;
  let lineAt = 0; // start of the line being processed
  const n = text.length;
  while (lineStart < n) {
    let lineEnd = text.indexOf('\n', lineStart);
    if (lineEnd === -1) lineEnd = n;
    const line = text.slice(lineStart, lineEnd);
    lineAt = lineStart;
    lineStart = lineEnd + 1;

    if (line.charCodeAt(0) === 59 /* ; */) {
      if (line.startsWith(';TYPE:')) type = typeId(line.slice(6).trim());
      else if (markers && line.startsWith(';LAYER_CHANGE')) {
        layerPending = true;
        markerZ = undefined;
      } else if (markers && line.startsWith(';Z:')) markerZ = Number(line.slice(3));
      continue;
    }

    const semi = line.indexOf(';');
    const code = (semi === -1 ? line : line.slice(0, semi)).trim();
    if (code === '') continue;
    const words = code.split(/\s+/);
    const cmd = words[0].toUpperCase();

    if (cmd === 'G0' || cmd === 'G1' || cmd === 'G2' || cmd === 'G3') {
      let nx = x, ny = y, nz = z, de = 0;
      for (let i = 1; i < words.length; i++) {
        const w = words[i];
        const v = Number(w.slice(1));
        if (Number.isNaN(v)) continue;
        switch (w.charCodeAt(0) | 0x20 /* lower case */) {
          case 120: nx = absXYZ ? v : x + v; break; // x
          case 121: ny = absXYZ ? v : y + v; break; // y
          case 122: nz = absXYZ ? v : z + v; break; // z
          case 101: de = absE ? v - e : v; e = absE ? v : e + v; break; // e
        }
      }
      if (de > 0 && (nx !== x || ny !== y)) {
        if (layerPending || layers.length === 0) {
          if (markers && !layerPending) preamble = true;
          openLayer(markers ? (markerZ ?? nz) : nz);
          layerPending = false;
        } else if (!markers && nz > layers[layers.length - 1].z + 1e-6) {
          openLayer(nz);
        }
        if ((count + 1) * 6 > pos.length) {
          const grown = new Float32Array(pos.length * 2);
          grown.set(pos);
          pos = grown;
        }
        if (count + 1 > ids.length) {
          const grown = new Uint8Array(ids.length * 2);
          grown.set(ids);
          ids = grown;
        }
        const o = count * 6;
        pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
        pos[o + 3] = nx; pos[o + 4] = ny; pos[o + 5] = nz;
        ids[count] = type;
        extruded[type] += de;
        count++;
        for (const [px, py, pz] of [[x, y, z], [nx, ny, nz]]) {
          if (px < min[0]) min[0] = px; if (px > max[0]) max[0] = px;
          if (py < min[1]) min[1] = py; if (py > max[1]) max[1] = py;
          if (pz < min[2]) min[2] = pz; if (pz > max[2]) max[2] = pz;
        }
      }
      x = nx; y = ny; z = nz;
    } else if (cmd === 'G90') absXYZ = true;
    else if (cmd === 'G91') absXYZ = false;
    else if (cmd === 'M82') absE = true;
    else if (cmd === 'M83') absE = false;
    else if (cmd === 'G92') {
      for (let i = 1; i < words.length; i++) {
        const v = Number(words[i].slice(1));
        if (Number.isNaN(v)) continue;
        switch (words[i].charCodeAt(0) | 0x20) {
          case 101: e = v; break;
          case 120: x = v; break;
          case 121: y = v; break;
          case 122: z = v; break;
        }
      }
    }
  }

  const last = layers[layers.length - 1];
  if (last) {
    last.end = count;
    if (last.start === count) layers.pop();
  }
  if (count === 0) {
    min.fill(0);
    max.fill(0);
  }
  return { types, layers, positions: pos.slice(0, count * 6), typeIds: ids.slice(0, count), extruded, min, max, length: n };
}

// --- Wire format: [u32 header length][header JSON][pad to 4][positions f32][typeIds u8] ------
interface Header extends Omit<Toolpath, 'positions' | 'typeIds'> {
  segments: number;
}

export function encodeToolpath(tp: Toolpath): Uint8Array {
  const header: Header = {
    types: tp.types,
    layers: tp.layers,
    extruded: tp.extruded.map((v) => Math.round(v * 10) / 10),
    min: tp.min,
    max: tp.max,
    length: tp.length,
    segments: tp.typeIds.length,
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const posOffset = align4(4 + json.length);
  const out = new Uint8Array(posOffset + tp.positions.byteLength + tp.typeIds.byteLength);
  new DataView(out.buffer).setUint32(0, json.length, true);
  out.set(json, 4);
  out.set(new Uint8Array(tp.positions.buffer, tp.positions.byteOffset, tp.positions.byteLength), posOffset);
  out.set(tp.typeIds, posOffset + tp.positions.byteLength);
  return out;
}

export function decodeToolpath(buf: ArrayBuffer): Toolpath {
  const view = new DataView(buf);
  const len = view.getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len))) as Header;
  const posOffset = align4(4 + len);
  const positions = new Float32Array(buf, posOffset, header.segments * 6);
  const typeIds = new Uint8Array(buf, posOffset + positions.byteLength, header.segments);
  const { segments: _, ...rest } = header;
  return { ...rest, positions, typeIds };
}

const align4 = (n: number) => (n + 3) & ~3;
