#!/usr/bin/env python3
"""Find overhangs the G-code prints in mid-air.

Usage: check-supports.py <model.stl> <sliced.gcode>

Takes every downward-facing face of the STL (flatter than OVERHANG_DEG from horizontal, above the
bed), samples points on it, and checks each against the layers just below it in the G-code. A
point is held when one of these is true:
  - support material is printed under it,
  - the layer below has model material right under it (small edge overhang), or
  - it is a short bridge: material (model or support) on two opposite sides within MAX_BRIDGE_MM.
Anything else prints in mid-air (a cantilever the slicer chose not to support): reported, exit 1.
Why: 2026-12-18 a drill fork's far prong printed in mid-air, because PrusaSlicer's
dont_support_bridges took it for a bridge and left it unsupported (docs/lessons-learned.md).
"""
import math
import re
import struct
import sys
from collections import defaultdict

OVERHANG_DEG = 40     # faces flatter than this from horizontal count (45° chamfers print fine)
CELL = 1.0            # mm, grid for the printed paths
NEAR_MM = 2.0         # material this close under a point holds it
LOOK_DOWN_MM = 1.0    # how far below the face to look for material
MAX_BRIDGE_MM = 25.0  # longest span accepted as a bridge
SAMPLE_MM = 1.5       # sample spacing on overhang faces


def read_stl(path):
    data = open(path, "rb").read()
    tris = []
    if data[:5] == b"solid" and b"facet" in data[:400]:
        verts = [tuple(map(float, m.groups())) for m in
                 re.finditer(rb"vertex\s+(\S+)\s+(\S+)\s+(\S+)", data)]
        tris = [verts[i:i + 3] for i in range(0, len(verts) - 2, 3)]
    else:
        n = struct.unpack_from("<I", data, 80)[0]
        for i in range(n):
            v = struct.unpack_from("<12f", data, 84 + 50 * i)
            tris.append([v[3:6], v[6:9], v[9:12]])
    return tris


def read_gcode(path):
    """Per layer z: sets of grid cells with model and with support extrusion; model XY bbox."""
    model, support = defaultdict(set), defaultdict(set)
    bbox = [math.inf, math.inf, -math.inf, -math.inf]
    z, kind, rel_e = 0.0, "", False
    x = y = e = 0.0
    for line in open(path, errors="replace"):
        if line.startswith(";Z:"):
            z = round(float(line[3:]), 3)
        elif line.startswith(";TYPE:"):
            kind = line[6:].strip()
        elif line.startswith("M83"):
            rel_e = True
        elif line.startswith("M82"):
            rel_e = False
        elif line.startswith("G92"):
            m = re.search(r"E(-?[\d.]+)", line)
            if m:
                e = float(m.group(1))
        elif line.startswith(("G1 ", "G0 ")):
            code = line.split(";", 1)[0]
            nx, ny, ne = x, y, None
            for w in code.split()[1:]:
                if w[0] == "X":
                    nx = float(w[1:])
                elif w[0] == "Y":
                    ny = float(w[1:])
                elif w[0] == "E":
                    ne = float(w[1:])
            extruding = ne is not None and (ne > 0 if rel_e else ne > e)
            if ne is not None and not rel_e:
                e = ne
            if extruding and (nx, ny) != (x, y) and kind not in ("Skirt/Brim", "Skirt", "Brim", "Wipe tower"):
                target = support[z] if kind.startswith("Support") else model[z]
                steps = max(1, int(math.hypot(nx - x, ny - y) / (CELL / 2)))
                for i in range(steps + 1):
                    px, py = x + (nx - x) * i / steps, y + (ny - y) * i / steps
                    target.add((int(px // CELL), int(py // CELL)))
                if kind == "External perimeter":
                    bbox = [min(bbox[0], x, nx), min(bbox[1], y, ny), max(bbox[2], x, nx), max(bbox[3], y, ny)]
            x, y = nx, ny
    return model, support, bbox


def samples(tri):
    a, b, c = tri
    n = max(1, int(max(math.dist(a, b), math.dist(b, c), math.dist(c, a)) / SAMPLE_MM))
    for i in range(n + 1):
        for j in range(n + 1 - i):
            u, v = (i + 1 / 3) / (n + 1), (j + 1 / 3) / (n + 1)
            w = 1 - u - v
            yield tuple(a[k] * w + b[k] * u + c[k] * v for k in range(3))


def near(cells, cx, cy, r):
    return any((cx + dx, cy + dy) in cells for dx in range(-r, r + 1) for dy in range(-r, r + 1))


def ray_hit(cells, cx, cy, dx, dy, limit):
    for s in range(1, limit + 1):
        if (cx + dx * s, cy + dy * s) in cells:
            return s
    return None


def main():
    stl, gcode = sys.argv[1], sys.argv[2]
    tris = read_stl(stl)
    model, support, gb = read_gcode(gcode)
    layers = sorted(set(model) | set(support))
    if not layers or gb[0] == math.inf:
        print("check-supports: no extrusion found in the G-code", file=sys.stderr)
        return 1
    xs = [v[0] for t in tris for v in t]
    ys = [v[1] for t in tris for v in t]
    zmin = min(v[2] for t in tris for v in t)
    # The slicer centres the part on the bed: map STL XY onto G-code XY by the footprint.
    ox, oy = (gb[0] + gb[2]) / 2 - (min(xs) + max(xs)) / 2, (gb[1] + gb[3]) / 2 - (min(ys) + max(ys)) / 2
    lim = math.cos(math.radians(OVERHANG_DEG))
    r = int(math.ceil(NEAR_MM / CELL))
    span = int(MAX_BRIDGE_MM / CELL)
    bad = []
    for tri in tris:
        (ax, ay, az), (bx, by, bz), (cx_, cy_, cz) = tri
        ux, uy, uz = bx - ax, by - ay, bz - az
        vx, vy, vz = cx_ - ax, cy_ - ay, cz - az
        nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
        length = math.sqrt(nx * nx + ny * ny + nz * nz)
        if length == 0 or nz / length > -lim:
            continue
        for px, py, pz in samples(tri):
            z = pz - zmin
            if z < 0.5:
                continue  # on the bed
            below = [l for l in layers if z - LOOK_DOWN_MM <= l < z - 0.05]
            if not below:
                below = [max([l for l in layers if l < z], default=layers[0])]
            gx, gy = int((px + ox) // CELL), int((py + oy) // CELL)
            if any(near(support[l], gx, gy, r) or near(model[l], gx, gy, r) for l in below):
                continue
            # A bridge can end on support (e.g. over a hook tongue); support layers sit at other
            # heights than model layers, so take everything printed in the window below.
            solid = set().union(*(model[l] | support[l] for l in below))
            held = False
            for dx, dy in ((1, 0), (0, 1), (1, 1), (1, -1)):
                a = ray_hit(solid, gx, gy, dx, dy, span)
                b = ray_hit(solid, gx, gy, -dx, -dy, span)
                if a and b and (a + b) * math.hypot(dx, dy) * CELL <= MAX_BRIDGE_MM:
                    held = True
                    break
            if not held:
                bad.append((z, px + ox, py + oy))
    if not bad:
        print("check-supports: every overhang is supported, bridged or held by the layer below")
        return 0
    # Group by height for the report.
    groups = defaultdict(list)
    for z, x, y in bad:
        groups[round(z)].append((x, y))
    print("check-supports: UNSUPPORTED overhangs (would print in mid-air):", file=sys.stderr)
    for z in sorted(groups):
        pts = groups[z]
        x0, x1 = min(p[0] for p in pts), max(p[0] for p in pts)
        y0, y1 = min(p[1] for p in pts), max(p[1] for p in pts)
        print(f"  z ≈ {z} mm: {len(pts)} points, bed x {x0:.0f}–{x1:.0f}, y {y0:.0f}–{y1:.0f}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
