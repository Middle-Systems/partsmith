// __NAME__ — see design.md for requirements.
include <../../lib/common.scad>

/* [Dimensions] */
width  = 40;
depth  = 30;
height = 10;
corner_r = 3;

/* [Hidden] */

module part() {
    rounded_box([width, depth, height], r = corner_r);
}

// Modelled in print orientation: the face on z = 0 sits on the bed.
part();
