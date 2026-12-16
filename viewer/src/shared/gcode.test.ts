import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { decodeToolpath, encodeToolpath, parseToolpath } from './gcode.ts';

test('relative E with PrusaSlicer markers; travels and retractions dropped', () => {
  const tp = parseToolpath(`
;TYPE:Custom
G90
M83
G1 X1 Y1 E2 ; purge before the first layer marker
;LAYER_CHANGE
;Z:0.2
G1 Z0.2 F9000
G1 E-1 F1800        ; retract
G1 X10 Y10 F9000    ; travel
G1 E1               ; unretract
;TYPE:External perimeter
G1 X20 Y10 E0.5
G1 X20 Y20 E0.5
;LAYER_CHANGE
;Z:0.4
G1 Z0.4
;TYPE:Solid infill
G1 X10 Y20 E0.5
`);
  assert.deepEqual(tp.types, ['Unknown', 'Custom', 'External perimeter', 'Solid infill']);
  assert.equal(tp.typeIds.length, 4);
  assert.deepEqual(tp.layers.map(({ z, start, end }) => ({ z, start, end })), [
    { z: 0.2, start: 0, end: 3 }, // the purge joins the first layer
    { z: 0.4, start: 3, end: 4 },
  ]);
  assert.deepEqual([...tp.positions.slice(6, 12)].map((v) => Math.round(v * 100) / 100), [10, 10, 0.2, 20, 10, 0.2]);
  assert.deepEqual(tp.extruded, [0, 2, 1, 0.5]);
  assert.deepEqual(tp.min, [0, 0, 0]);
  assert.deepEqual(tp.max, [20, 20, 0.4]);
});

test('absolute E, G92 resets, relative XYZ, and layers from Z without markers', () => {
  const tp = parseToolpath(`
M82
G92 E0
G1 X0 Y0 Z0.3
G1 X5 E1
G1 X5 Y5 E1        ; no extrusion (E unchanged)
G92 E0
G1 Z0.6
G1 X0 E0.5
G91
G1 Y-2 E1          ; still absolute E
G1 Z1              ; z-hop up …
G90
G1 Z0.6            ; … and back: not a new layer
G1 X3 E1.2
`);
  assert.equal(tp.typeIds.length, 4);
  assert.deepEqual(tp.layers.map((l) => [l.z, l.start, l.end]), [[0.3, 0, 1], [0.6, 1, 4]]);
  assert.deepEqual([...tp.positions.slice(12, 18)].map((v) => Math.round(v * 10) / 10), [0, 5, 0.6, 0, 3, 0.6]);
  assert.deepEqual(tp.extruded.map((v) => Math.round(v * 10) / 10), [2.2]);
});

test('layer offsets map the printer\'s file position to a layer', () => {
  const text = 'M83\n;LAYER_CHANGE\n;Z:0.2\nG1 X1 Y1 Z0.2\nG1 X5 E1\n;LAYER_CHANGE\n;Z:0.4\nG1 Z0.4\nG1 X1 E1\n';
  const tp = parseToolpath(text);
  assert.equal(tp.length, text.length);
  assert.equal(text.slice(tp.layers[0].offset).split('\n')[0], 'G1 X5 E1');
  assert.equal(text.slice(tp.layers[1].offset).split('\n')[0], 'G1 X1 E1');
});

test('wire format round trip', () => {
  const tp = parseToolpath('M83\n;TYPE:Perimeter\nG1 X1 Y2 Z0.2\nG1 X3 E1\nG1 Y4 E1\n');
  const back = decodeToolpath(encodeToolpath(tp).slice().buffer);
  assert.deepEqual(back.types, tp.types);
  assert.deepEqual(back.layers, tp.layers);
  assert.deepEqual([...back.positions], [...tp.positions]);
  assert.deepEqual([...back.typeIds], [...tp.typeIds]);
});

const sliced = new URL('../../../calibration/tolerance-test/out/tolerance-test.gcode', import.meta.url);
test('real PrusaSlicer output', { skip: !existsSync(sliced) && 'tolerance-test not sliced' }, () => {
  const text = readFileSync(sliced, 'utf8');
  const tp = parseToolpath(text);
  assert.equal(tp.layers.length, text.match(/^;LAYER_CHANGE$/gm)!.length);
  assert.equal(tp.layers[0].z, 0.2);
  // Extruded filament matches the slicer's own total (it excludes nothing we keep).
  const total = tp.extruded.reduce((a, b) => a + b, 0);
  const reported = Number(/^; filament used \[mm\] = ([\d.]+)/m.exec(text)![1]);
  assert.ok(Math.abs(total - reported) / reported < 0.01, `${total} vs ${reported}`);
  // Everything lies on a 235 x 235 bed.
  assert.ok(tp.min[0] >= 0 && tp.min[1] >= 0 && tp.max[0] <= 235 && tp.max[1] <= 235);
});
