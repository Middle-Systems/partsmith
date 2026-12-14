// first-layer-test — single-layer square for checking Z offset and first-layer squish.
// Slice with layer height = size_z so it prints as exactly one layer.

/* [Test] */
size   = 50;
size_z = 0.2;   // must equal first_layer_height in the slicer profile

cube([size, size, size_z], center = false);
