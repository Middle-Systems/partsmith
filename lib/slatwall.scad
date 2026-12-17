// Slatwall hook: a tongue from the back of a mount into the slatwall slot, then a lip rising
// behind the panel. Profile verified with a test coupon on the reference workshop's slatwall;
// slot sizes vary by brand, so print a short coupon (slatwall_hook(20)) before a full part.
//
// Coordinates: x = 0 is the mount's back face, -x points into the wall; y = 0 is the top of the
// tongue ("neck top"), +y up; the hook is extruded along z for `width`.
// Print the mount so this profile lies in the bed plane: layers then run along the hook.
//
// Put the hook at the very top of the mount: nothing may rise above the neck top (y = 0) at the
// wall. The hook goes in by tilting the part (bottom out, lip up behind the slat, then swing the
// bottom in), so any plate or body above the neck swings into the slat above and blocks it.
include <common.scad>

SLAT_T      = 4.4;   // tongue / lip thickness
SLAT_REACH  = 11.4;  // back face → wall side of the lip
SLAT_RISE   = 10;    // lip height above the tongue
SLAT_LIP_D  = 7;     // back face → front of the lip (slot depth the tongue spans)
SLAT_R      = 4.0;   // big round on the bottom wall-side corner (lead-in into the slot)
SLAT_RT     = 1.0;   // rounds on the top of the lip
SLAT_EMBED  = 0.5;   // tongue overlap into the mount body

// 2D profile in (d, h): d = distance toward the wall, h = height above the neck top.
module slatwall_profile() {
    // corners to round: [d, h, radius, sign_d, sign_h] (signs point out of the material)
    corners = [[SLAT_REACH, -SLAT_T, SLAT_R, 1, -1],
               [SLAT_REACH, SLAT_RISE, SLAT_RT, 1, 1],
               [SLAT_LIP_D, SLAT_RISE, SLAT_RT, -1, 1]];
    difference() {
        union() {
            translate([-SLAT_EMBED, -SLAT_T]) square([SLAT_REACH + SLAT_EMBED, SLAT_T]);
            translate([SLAT_LIP_D, -SLAT_T]) square([SLAT_REACH - SLAT_LIP_D, SLAT_T + SLAT_RISE]);
        }
        for (c = corners) {
            r = c[2];
            ctr = [c[0] - c[3] * r, c[1] - c[4] * r];
            difference() {
                translate([min(ctr[0], c[0] + c[3]), min(ctr[1], c[1] + c[4])])
                    square([abs(c[0] + c[3] - ctr[0]), abs(c[1] + c[4] - ctr[1])]);
                translate(ctr) circle(r, $fn = 96);
            }
        }
    }
}

// Hook extruded along z, attached to a back face at x = 0 (wall toward -x).
module slatwall_hook(width) {
    linear_extrude(width) mirror([1, 0]) slatwall_profile();
}
