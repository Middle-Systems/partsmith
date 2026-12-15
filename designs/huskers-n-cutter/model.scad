// huskers-n-cutter — see design.md for requirements.
include <../../lib/common.scad>

/* [Letter] */
letter_h  = 70;   // overall height of the N
letter_w  = 66;   // overall width including serifs
stem_w    = 14;   // vertical stems
diag_w    = 18;   // diagonal, measured horizontally
serif_h   = 9;    // slab serif thickness
serif_out = 6;    // how far serifs stick out past a stem

/* [Cutter] */
height    = 15;   // back plate to cutting edge
wall_base = 1.6;  // wall thickness at the plate
wall_tip  = 0.8;  // wall thickness at the cutting edge
blade_h   = 8;    // height over which the wall tapers to the tip
plate_t   = 2;    // back plate thickness
flange_w  = 3;    // flange beyond the wall

/* [Stamp] */
stamp     = true;
dough_t   = 6;    // rolled dough thickness
stamp_depth = 2;  // how deep the ridge presses into the dough
stamp_inset = 3.5; // ridge distance from the cookie outline
ridge_w   = 1.2;

/* [Hidden] */
taper_steps = 8;
ridge_top = height - (dough_t - stamp_depth);

assert(wall_tip >= MIN_WALL, "cutting edge thinner than 2 x nozzle");
assert(wall_base >= wall_tip);
assert(blade_h <= height - plate_t);
assert(stamp_depth < dough_t, "stamp would cut through the cookie");
assert(ridge_top > plate_t, "stamp ridge must rise above the back plate");
assert(stem_w > 2 * (stamp_inset + ridge_w), "stems too narrow for the stamp ridge");
assert(serif_h > 2 * stamp_inset, "serifs too thin for the stamp ridge");

// The cookie shape: slab-serif N, origin at the bottom-left corner.
module letter_n() {
    l = serif_out;                   // left stem x
    r = letter_w - serif_out - stem_w; // right stem x
    union() {
        translate([l, 0]) square([stem_w, letter_h]);
        translate([r, 0]) square([stem_w, letter_h]);
        // diagonal: top-left to bottom-right
        polygon([[l, letter_h], [l + diag_w, letter_h],
                 [r + stem_w, 0], [r + stem_w - diag_w, 0]]);
        // serifs: bottom-left both ways, top-left outward, top-right both ways
        square([stem_w + 2 * serif_out, serif_h]);
        translate([0, letter_h - serif_h]) square([l + stem_w, serif_h]);
        translate([r - serif_out, letter_h - serif_h]) square([stem_w + 2 * serif_out, serif_h]);
    }
}

// Region between the outline and an outward offset (inside edge stays on the outline).
module ring_out(t) {
    difference() { offset(delta = t) letter_n(); letter_n(); }
}

module stamp_outline() { offset(r = -stamp_inset) letter_n(); }

module cutter() {
    // wall: full thickness up to the blade, then stepped down to the tip
    linear_extrude(height - blade_h + EPS) ring_out(wall_base);
    for (i = [0 : taper_steps - 1]) {
        z = height - blade_h + i * blade_h / taper_steps;
        t = wall_base - (wall_base - wall_tip) * (i + 1) / taper_steps;
        translate([0, 0, z]) linear_extrude(blade_h / taper_steps + (i < taper_steps - 1 ? EPS : 0))
            ring_out(t);
    }
    // flange
    linear_extrude(plate_t) ring_out(wall_base + flange_w);
    if (stamp) {
        // back plate band from the wall to the ridge; the window inside it stays open
        linear_extrude(plate_t) difference() {
            letter_n();
            offset(delta = -ridge_w) stamp_outline();
        }
        linear_extrude(ridge_top) difference() {
            stamp_outline();
            offset(delta = -ridge_w) stamp_outline();
        }
    }
}

// Modelled in print orientation: back plate on the bed, cutting edge up. Mirrored, because the
// cutter is flipped edge-down to use it — seen from the top on the bed it reads backwards.
mirror([1, 0, 0]) translate([-letter_w / 2, -letter_h / 2, 0]) cutter();
