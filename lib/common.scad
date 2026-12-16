// Shared helpers for FDM parts. Include with:  include <../../lib/common.scad>
// All units in mm.

// ---- Printer / process constants -------------------------------------------
// Calibrate CLEARANCE_* with calibration/tolerance-test on the actual printer.
NOZZLE          = 0.4;
LAYER           = 0.2;
MIN_WALL        = 2 * NOZZLE;
// EXAMPLE values from the reference printer (Ender 3 Pro, PETG, tolerance-test v2):
// -0.03 = hard to pull apart, 0 = best hand fit, 0.03 = spins freely. Recalibrate for yours.
CLEARANCE_PRESS = -0.03; // press / interference fit (per side)
CLEARANCE_SNUG  = 0;     // snug, assembles by hand
CLEARANCE_LOOSE = 0.03;  // free-sliding / rotating
SCREW_CLEARANCE = 0.2;   // screw through-holes, per side over nominal (ISO medium: M3 3.4, M4 4.4)
HOLE_COMP       = 0;     // extra radius for vertical holes (reference printer: 0; 0.15 was loose)

$fa = 2;
$fs = 0.3;

EPS = 0.01;  // overlap to avoid coplanar faces in differences

// ---- Shapes ----------------------------------------------------------------

// Cube with rounded vertical edges. center applies to X/Y only; Z starts at 0.
module rounded_box(size, r = 2, center = true) {
    r = min(r, size[0] / 2, size[1] / 2);
    translate(center ? [0, 0, 0] : [size[0] / 2, size[1] / 2, 0])
        linear_extrude(size[2])
            offset(r) square([size[0] - 2 * r, size[1] - 2 * r], center = true);
}

// Vertical through-hole of nominal diameter d, compensated for FDM shrinkage.
// Subtract from a part; extends EPS beyond both faces.
module hole(d, h, clearance = 0) {
    translate([0, 0, -EPS])
        cylinder(d = d + 2 * (HOLE_COMP + clearance), h = h + 2 * EPS);
}

// Teardrop hole along X for horizontal holes — prints without support.
module teardrop_hole(d, l) {
    r = d / 2 + HOLE_COMP;
    rotate([0, 90, 0]) rotate([0, 0, 90])
        linear_extrude(l + 2 * EPS, center = true)
            hull() {
                circle(r);
                translate([r * sqrt(2), 0]) circle(EPS);
            }
}

// Countersunk metric screw hole (ISO 10642 style head), head at z = h.
module countersunk_hole(m = 3, h = 10) {
    head_d = 2 * m;
    hole(m, h, SCREW_CLEARANCE);
    translate([0, 0, h - head_d / 2 + EPS])
        cylinder(d1 = 0, d2 = head_d + 2 * EPS + 2 * SCREW_CLEARANCE, h = head_d / 2 + EPS);
}

// Pocket for a brass heat-set insert, opening at z = h.
// Common sizes: M3 -> d 4.0, len 5.7 ; M4 -> d 5.6, len 8.1 (check your inserts).
module heatset_pocket(d = 4.0, len = 5.7, h = 10) {
    translate([0, 0, h - len]) cylinder(d = d, h = len + EPS);
}

// Hex nut trap (across-flats af, e.g. M3 = 5.5), opening at z = h.
module nut_trap(af = 5.5, depth = 2.5, h = 10) {
    translate([0, 0, h - depth])
        cylinder(d = (af + 2 * CLEARANCE_SNUG) / cos(30), h = depth + EPS, $fn = 6);
}

// Keyhole for hanging a wall-mounted plate on a screw left proud of the wall.
// Plate lies on z = 0 (wall face) to z = t, +y is up on the wall. Enter at the big hole,
// slide the plate down so the shank locks at the top of the slot; the head sits in a recess.
// Defaults: #8 / 4 mm screw in a drywall anchor, head left ~3 mm proud.
module keyhole(t, screw_d = 4.6, head_d = 9, head_h = 3.5, slide = 10) {
    translate([0, -slide / 2, -EPS]) cylinder(d = head_d + 1, h = t + 2 * EPS);
    hull() for (y = [-1, 1]) translate([0, y * slide / 2, -EPS])
        cylinder(d = screw_d, h = t + 2 * EPS);
    hull() for (y = [-1, 1]) translate([0, y * slide / 2, -EPS])
        cylinder(d = head_d, h = head_h + EPS);
}

// 45° chamfer ring to subtract from the bottom edge of a hole (elephant-foot relief).
module bottom_chamfer(d, c = 0.4) {
    translate([0, 0, -EPS]) cylinder(d1 = d + 2 * c, d2 = d, h = c + EPS);
}
