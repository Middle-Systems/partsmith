import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseParams, toDefines } from './customizer.ts';

const design = (name: string) =>
  readFileSync(new URL(`../../../calibration/${name}/model.scad`, import.meta.url), 'utf8');

test('workshop style: sections, trailing descriptions, hidden and derived values', () => {
  const params = parseParams(design('tolerance-test'));
  assert.deepEqual(params.map((p) => p.name), ['peg_d', 'steps', 'start', 'step_size', 'plate_h', 'peg_h']);
  const peg = params[0];
  assert.equal(peg.value, 10);
  assert.equal(peg.section, 'Test');
  assert.equal(peg.description, 'nominal diameter of pegs and holes');
  assert.deepEqual(peg.widget, { kind: 'number' });
  assert.equal(params[2].value, -0.03);
  // pitch = peg_d + 6 is an expression; label_depth is in [Hidden]
  assert.ok(!params.some((p) => p.name === 'pitch' || p.name === 'label_depth'));
});

test('the header comment does not become a description', () => {
  const [size, sizeZ] = parseParams(design('first-layer-test'));
  assert.equal(size.description, undefined);
  assert.equal(sizeZ.description, 'must equal first_layer_height in the slicer profile');
});

test('OpenSCAD style: description above, widget specs', () => {
  const params = parseParams(`
/* [Shape] */
// Overall width
width = 40; // [10:5:100]
height = 10; // [50]
depth = 3; // [1:20]
// Pick one
style = "round"; // [round, square, "hex"]
holes = 2; // [0:None, 2:Two, 4:Four]
chamfer = true;
size = [10, 20.5, 3];
label = "a \\"b\\"";

module part() {}
after = 1;
`);
  const by = Object.fromEntries(params.map((p) => [p.name, p]));
  assert.equal(by.width.description, 'Overall width');
  assert.deepEqual(by.width.widget, { kind: 'number', min: 10, step: 5, max: 100 });
  assert.deepEqual(by.height.widget, { kind: 'number', min: 0, max: 50 });
  assert.deepEqual(by.depth.widget, { kind: 'number', min: 1, max: 20 });
  assert.equal(by.depth.description, undefined);
  assert.equal(by.style.description, 'Pick one');
  assert.deepEqual(by.style.widget, {
    kind: 'dropdown',
    options: [
      { value: 'round', label: 'round' },
      { value: 'square', label: 'square' },
      { value: 'hex', label: 'hex' },
    ],
  });
  assert.deepEqual(by.holes.widget, {
    kind: 'dropdown',
    options: [
      { value: 0, label: 'None' },
      { value: 2, label: 'Two' },
      { value: 4, label: 'Four' },
    ],
  });
  assert.deepEqual(by.chamfer.widget, { kind: 'checkbox' });
  assert.deepEqual(by.size.value, [10, 20.5, 3]);
  assert.equal(by.label.value, 'a "b"');
  assert.equal(by.after, undefined, 'parameters stop at the first module');
});

test('block comments are skipped and CRLF is accepted', () => {
  const params = parseParams('/* header\n x = 1;\n*/\r\n/* [A] */\r\ny = 2; // why\r\n');
  assert.deepEqual(params.map((p) => [p.name, p.value, p.section, p.description]), [['y', 2, 'A', 'why']]);
});

test('toDefines quotes strings and rejects injection', () => {
  assert.deepEqual(toDefines({ a: 1.5, b: true, c: 'x"y', d: [1, 2] }), [
    '-D', 'a=1.5', '-D', 'b=true', '-D', 'c="x\\"y"', '-D', 'd=[1, 2]',
  ]);
  assert.throws(() => toDefines({ 'a=1; b': 2 }));
  assert.throws(() => toDefines({ a: Number.NaN }));
  assert.throws(() => toDefines({ a: { b: 1 } as never }));
  assert.throws(() => toDefines({ a: [[1], 2] as never }));
  assert.throws(() => toDefines({ a: null as never }));
});
