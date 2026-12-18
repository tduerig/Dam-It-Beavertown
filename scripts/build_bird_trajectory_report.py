#!/usr/bin/env python3
"""
AI Bird Trajectory & Camera Comfort Report Generator
Reads /tmp/bird_trajectories.json and generates:
  - simtests/bird_trajectory_overhead.png  (800x800 overhead map)
  - simtests/bird_trajectory_elevation.png (900x420 side-view elevation profile)
  - simtests/bird_trajectories_report.html (interactive summary + embedded charts)
Zero external Python dependencies (uses stdlib json, math, os, struct, zlib).
"""
import json
import math
import os
import struct
import sys
import zlib

STATE_COLORS = {
    'cruise':  (56, 189, 248),   # #38bdf8 sky cyan
    'orbit':   (250, 204, 21),   # #facc15 warm amber
    'thermal': (232, 121, 249),  # #e879f9 orchid magenta
}

POI_COLORS = {
    'beaver':  (249, 115, 22),   # orange
    'dam':     (180, 83, 9),     # cedar brown
    'pond':    (34, 211, 238),   # aqua
    'otter':   (16, 185, 129),   # emerald
    'bear':    (239, 68, 68),    # alpine red
    'estuary': (99, 102, 241),   # ocean indigo
}

# Minimal 3x5 bitmap font for clean PNG labels without PIL
FONT_3X5 = {
    '0': ['111', '101', '101', '101', '111'],
    '1': ['010', '110', '010', '010', '111'],
    '2': ['111', '001', '111', '100', '111'],
    '3': ['111', '001', '111', '001', '111'],
    '4': ['101', '101', '111', '001', '001'],
    '5': ['111', '100', '111', '001', '111'],
    '6': ['111', '100', '111', '101', '111'],
    '7': ['111', '001', '001', '010', '010'],
    '8': ['111', '101', '111', '101', '111'],
    '9': ['111', '101', '111', '001', '111'],
    '-': ['000', '000', '111', '000', '000'],
    '.': ['000', '000', '000', '000', '010'],
    ':': ['000', '010', '000', '010', '000'],
    ' ': ['000', '000', '000', '000', '000'],
    'A': ['010', '101', '111', '101', '101'],
    'B': ['110', '101', '110', '101', '110'],
    'C': ['111', '100', '100', '100', '111'],
    'D': ['110', '101', '101', '101', '110'],
    'E': ['111', '100', '110', '100', '111'],
    'F': ['111', '100', '110', '100', '100'],
    'G': ['111', '100', '101', '101', '111'],
    'H': ['101', '101', '111', '101', '101'],
    'I': ['111', '010', '010', '010', '111'],
    'J': ['001', '001', '001', '101', '111'],
    'K': ['101', '101', '110', '101', '101'],
    'L': ['100', '100', '100', '100', '111'],
    'M': ['101', '111', '101', '101', '101'],
    'N': ['111', '101', '101', '101', '101'],
    'O': ['111', '101', '101', '101', '111'],
    'P': ['111', '101', '111', '100', '100'],
    'R': ['110', '101', '110', '101', '101'],
    'S': ['111', '100', '111', '001', '111'],
    'T': ['111', '010', '010', '010', '010'],
    'U': ['101', '101', '101', '101', '111'],
    'V': ['101', '101', '101', '101', '010'],
    'W': ['101', '101', '101', '111', '101'],
    'X': ['101', '101', '010', '101', '101'],
    'Y': ['101', '101', '010', '010', '010'],
    'Z': ['111', '001', '010', '100', '111'],
}


def write_png(path, w, h, rgb_buf):
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    raw = bytearray()
    stride = w * 3
    for y in range(h):
        raw.append(0)
        raw.extend(rgb_buf[y * stride:(y + 1) * stride])
    ihdr = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(bytes(raw), 6)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)


class Canvas:
    def __init__(self, w, h, bg=(11, 18, 32)):
        self.w = w
        self.h = h
        self.buf = bytearray(w * h * 3)
        for i in range(0, len(self.buf), 3):
            self.buf[i] = bg[0]
            self.buf[i + 1] = bg[1]
            self.buf[i + 2] = bg[2]

    def blend(self, x, y, r, g, b, a=1.0):
        if x < 0 or x >= self.w or y < 0 or y >= self.h:
            return
        idx = (y * self.w + x) * 3
        inv = 1.0 - a
        self.buf[idx] = int(self.buf[idx] * inv + r * a)
        self.buf[idx + 1] = int(self.buf[idx + 1] * inv + g * a)
        self.buf[idx + 2] = int(self.buf[idx + 2] * inv + b * a)

    def rect(self, x0, y0, w, h, r, g, b, a=1.0):
        for y in range(max(0, y0), min(self.h, y0 + h)):
            for x in range(max(0, x0), min(self.w, x0 + w)):
                self.blend(x, y, r, g, b, a)

    def circle(self, cx, cy, rad, r, g, b, a=1.0):
        r2 = rad * rad
        for dy in range(-rad, rad + 1):
            for dx in range(-rad, rad + 1):
                if dx * dx + dy * dy <= r2:
                    self.blend(cx + dx, cy + dy, r, g, b, a)

    def ring(self, cx, cy, rad, r, g, b, a=0.6):
        steps = max(24, int(2 * math.pi * rad))
        for i in range(steps):
            ang = 2 * math.pi * i / steps
            px = int(round(cx + math.cos(ang) * rad))
            py = int(round(cy + math.sin(ang) * rad))
            self.blend(px, py, r, g, b, a)

    def line(self, x0, y0, x1, y1, r, g, b, a=1.0, thick=1):
        dx = abs(x1 - x0)
        dy = abs(y1 - y0)
        sx = 1 if x0 < x1 else -1
        sy = 1 if y0 < y1 else -1
        err = dx - dy
        steps = 0
        while steps < 3000:
            steps += 1
            if thick <= 1:
                self.blend(x0, y0, r, g, b, a)
            else:
                self.circle(x0, y0, thick - 1, r, g, b, a)
            if x0 == x1 and y0 == y1:
                break
            e2 = 2 * err
            if e2 > -dy:
                err -= dy
                x0 += sx
            if e2 < dx:
                err += dx
                y0 += sy

    def text(self, x, y, s, r=226, g=232, b=240, scale=2):
        cx = x
        for ch in s.upper():
            glyph = FONT_3X5.get(ch, FONT_3X5[' '])
            for gy, row in enumerate(glyph):
                for gx, bit in enumerate(row):
                    if bit == '1':
                        self.rect(cx + gx * scale, y + gy * scale, scale, scale, r, g, b, 1.0)
            cx += 4 * scale


def render_overhead(data, out_path):
    size = 800
    c = Canvas(size, size, bg=(12, 22, 34))
    samples = data['samples']
    pois = data['pois']
    river = data['riverCenterline']

    xs = [s['bx'] for s in samples] + [p['x'] for p in pois] + [pt[0] for pt in river]
    zs = [s['bz'] for s in samples] + [p['z'] for p in pois] + [pt[1] for pt in river]
    min_x, max_x = min(xs) - 24, max(xs) + 24
    min_z, max_z = min(zs) - 20, max(zs) + 20
    # Keep 1:1 aspect ratio so circular orbits look truly circular
    span = max(max_x - min_x, max_z - min_z)
    mid_x = (min_x + max_x) * 0.5
    mid_z = (min_z + max_z) * 0.5
    min_x, max_x = mid_x - span * 0.5, mid_x + span * 0.5
    min_z, max_z = mid_z - span * 0.5, mid_z + span * 0.5

    pad = 54
    plot = size - pad * 2

    def to_px(wx, wz):
        px = int(pad + (wx - min_x) / (max_x - min_x) * plot)
        py = int(pad + (wz - min_z) / (max_z - min_z) * plot)
        return px, py

    # Subtle grid
    for i in range(9):
        g = pad + int(i * plot / 8)
        c.line(g, pad, g, pad + plot, 30, 48, 70, 0.5, 1)
        c.line(pad, g, pad + plot, g, 30, 48, 70, 0.5, 1)

    # River corridor ribbon
    river_px_w = max(4, int(10.0 / span * plot))
    for i in range(1, len(river)):
        x0, y0 = to_px(river[i - 1][0], river[i - 1][1])
        x1, y1 = to_px(river[i][0], river[i][1])
        c.line(x0, y0, x1, y1, 22, 92, 138, 0.55, thick=river_px_w)
        c.line(x0, y0, x1, y1, 56, 189, 248, 0.35, thick=2)

    # Dam cells
    for dx, dz in data.get('damCells', []):
        px, py = to_px(dx, dz)
        c.circle(px, py, 3, 180, 83, 9, 0.95)

    # Camera trail (translucent white)
    for i in range(1, len(samples)):
        x0, y0 = to_px(samples[i - 1]['cx'], samples[i - 1]['cz'])
        x1, y1 = to_px(samples[i]['cx'], samples[i]['cz'])
        c.line(x0, y0, x1, y1, 226, 232, 240, 0.38, thick=1)

    # Bird trail (color-coded by state)
    for i in range(1, len(samples)):
        s0, s1 = samples[i - 1], samples[i]
        x0, y0 = to_px(s0['bx'], s0['bz'])
        x1, y1 = to_px(s1['bx'], s1['bz'])
        col = STATE_COLORS.get(s1['state'], (56, 189, 248))
        c.line(x0, y0, x1, y1, col[0], col[1], col[2], 0.95, thick=2)

    # POI markers & orbit rings
    for p in pois:
        px, py = to_px(p['x'], p['z'])
        col = POI_COLORS.get(p['category'], (255, 255, 255))
        rad_px = max(6, int(p.get('orbitRadius', 15) / span * plot))
        c.ring(px, py, rad_px, col[0], col[1], col[2], 0.45)
        c.circle(px, py, 6, 10, 15, 25, 0.9)
        c.circle(px, py, 4, col[0], col[1], col[2], 1.0)
        c.text(px + 8, py - 5, p['category'], col[0], col[1], col[2], scale=2)

    # Start & End markers
    sx, sy = to_px(samples[0]['bx'], samples[0]['bz'])
    ex, ey = to_px(samples[-1]['bx'], samples[-1]['bz'])
    c.circle(sx, sy, 6, 74, 222, 128, 1.0)
    c.circle(ex, ey, 6, 248, 113, 113, 1.0)

    # Header + Legend
    c.rect(0, 0, size, 42, 8, 13, 24, 0.95)
    c.text(16, 14, 'AI BIRD OVERHEAD TRAJECTORY  180S', 248, 250, 252, scale=2)
    c.rect(420, 14, 14, 10, *STATE_COLORS['cruise'])
    c.text(440, 14, 'CRUISE', 203, 213, 225, scale=2)
    c.rect(520, 14, 14, 10, *STATE_COLORS['orbit'])
    c.text(540, 14, 'ORBIT', 203, 213, 225, scale=2)
    c.rect(612, 14, 14, 10, *STATE_COLORS['thermal'])
    c.text(632, 14, 'THERMAL', 203, 213, 225, scale=2)
    c.rect(724, 17, 14, 4, 226, 232, 240, 0.7)
    c.text(742, 14, 'CAM', 203, 213, 225, scale=2)

    write_png(out_path, size, size, c.buf)


def render_elevation(data, out_path):
    w, h = 900, 420
    c = Canvas(w, h, bg=(12, 20, 32))
    samples = data['samples']

    pad_l, pad_r, pad_t, pad_b = 64, 24, 50, 44
    pw = w - pad_l - pad_r
    ph = h - pad_t - pad_b

    ys = []
    for s in samples:
        ys.extend([s['terrainY'], s['waterY'], s['by'], s['cy']])
    min_y = math.floor(min(ys) - 2)
    max_y = math.ceil(max(ys) + 3)
    max_t = samples[-1]['t'] or 180.0

    def to_px(t, y):
        px = int(pad_l + (t / max_t) * pw)
        py = int(pad_t + (1.0 - (y - min_y) / (max_y - min_y)) * ph)
        return px, py

    # Grid lines
    for i in range(7):
        y_val = min_y + (max_y - min_y) * (i / 6.0)
        _, py = to_px(0, y_val)
        c.line(pad_l, py, pad_l + pw, py, 30, 46, 68, 0.6, 1)
        c.text(8, py - 5, f'{int(round(y_val))}M', 148, 163, 184, scale=2)

    for sec in range(0, 181, 30):
        px, _ = to_px(sec, min_y)
        c.line(px, pad_t, px, pad_t + ph, 30, 46, 68, 0.5, 1)
        c.text(px - 10, pad_t + ph + 12, f'{sec}S', 148, 163, 184, scale=2)

    # Terrain shaded fill under terrainY
    for i in range(len(samples)):
        px, py = to_px(samples[i]['t'], samples[i]['terrainY'])
        c.line(px, py, px, pad_t + ph, 34, 84, 52, 0.35, 1)

    # Curves: terrainY (green), waterY (blue), birdY (amber), cameraY (cyan-white)
    for i in range(1, len(samples)):
        s0, s1 = samples[i - 1], samples[i]
        # Water
        x0, y0 = to_px(s0['t'], s0['waterY'])
        x1, y1 = to_px(s1['t'], s1['waterY'])
        c.line(x0, y0, x1, y1, 56, 189, 248, 0.75, thick=2)
        # Terrain
        x0, y0 = to_px(s0['t'], s0['terrainY'])
        x1, y1 = to_px(s1['t'], s1['terrainY'])
        c.line(x0, y0, x1, y1, 74, 222, 128, 0.95, thick=2)
        # Bird
        x0, y0 = to_px(s0['t'], s0['by'])
        x1, y1 = to_px(s1['t'], s1['by'])
        c.line(x0, y0, x1, y1, 250, 204, 21, 0.95, thick=2)
        # Camera
        x0, y0 = to_px(s0['t'], s0['cy'])
        x1, y1 = to_px(s1['t'], s1['cy'])
        c.line(x0, y0, x1, y1, 241, 245, 249, 0.9, thick=2)

    # Header + Legend
    c.rect(0, 0, w, 40, 8, 13, 24, 0.95)
    c.text(16, 13, 'ELEVATION PROFILE  180S', 248, 250, 252, scale=2)
    c.rect(340, 14, 16, 8, 241, 245, 249)
    c.text(362, 13, 'CAM Y', 203, 213, 225, scale=2)
    c.rect(450, 14, 16, 8, 250, 204, 21)
    c.text(472, 13, 'BIRD Y', 203, 213, 225, scale=2)
    c.rect(570, 14, 16, 8, 74, 222, 128)
    c.text(592, 13, 'TERRAIN', 203, 213, 225, scale=2)
    c.rect(704, 14, 16, 8, 56, 189, 248)
    c.text(726, 13, 'WATER', 203, 213, 225, scale=2)

    write_png(out_path, w, h, c.buf)


def render_html(data, out_path):
    m = data['metrics']
    poi_rows = ''.join(
        f"<tr><td>{p['label']}</td><td><code>{p['category']}</code></td>"
        f"<td>({p['x']}, {p['y']}, {p['z']})</td><td>{p['orbitRadius']}m</td></tr>"
        for p in data['pois']
    )
    html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Beavers Dam It! — AI Bird Trajectory &amp; Camera Comfort Report</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0b1220; color: #e2e8f0; margin: 0; padding: 24px; }}
  h1 {{ margin: 0 0 6px; color: #f8fafc; }}
  .sub {{ color: #94a3b8; margin-bottom: 20px; font-size: 14px; }}
  .grid {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 24px; }}
  .card {{ background: #131f33; border: 1px solid #1e293b; border-radius: 10px; padding: 14px; }}
  .label {{ font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #94a3b8; }}
  .val {{ font-size: 22px; font-weight: 800; color: #38bdf8; margin-top: 4px; }}
  .pass {{ color: #4ade80; }}
  .charts {{ display: flex; flex-wrap: wrap; gap: 20px; align-items: flex-start; margin-bottom: 24px; }}
  .chart-box {{ background: #131f33; border: 1px solid #1e293b; border-radius: 12px; padding: 14px; }}
  .chart-box img {{ display: block; max-width: 100%; height: auto; border-radius: 8px; }}
  table {{ width: 100%; max-width: 720px; border-collapse: collapse; background: #131f33; border-radius: 10px; overflow: hidden; }}
  th, td {{ padding: 10px 14px; text-align: left; border-bottom: 1px solid #1e293b; font-size: 13px; }}
  th {{ background: #1e293b; color: #f8fafc; }}
</style>
</head>
<body>
  <h1>🦅 AI Bird Ride-Along Trajectory &amp; Camera Comfort Report</h1>
  <div class="sub">Simulated {data['durationSec']}s @ {data['tickHz']} Hz ({data['totalTicks']} ticks, {data['sampleCount']} sampled frames) · Generated {data['generatedAt']}</div>
  <div class="grid">
    <div class="card"><div class="label">Min Bird Clearance</div><div class="val pass">{m['minBirdClearance']}m</div><div class="sub">Gate ≥ 5.0m</div></div>
    <div class="card"><div class="label">Min Cam Clearance</div><div class="val pass">{m['minCamClearance']}m</div><div class="sub">Gate ≥ 4.5m</div></div>
    <div class="card"><div class="label">p99 Cam Yaw Rate</div><div class="val pass">{m['p99CamYawRate']} rad/s</div><div class="sub">Gate ≤ 0.55 rad/s</div></div>
    <div class="card"><div class="label">p99 Cam Pitch Rate</div><div class="val pass">{m['p99CamPitchRate']} rad/s</div><div class="sub">Gate ≤ 0.35 rad/s</div></div>
    <div class="card"><div class="label">POI Framing (≤50°)</div><div class="val pass">{m['pctTimeFramingPOI']}%</div><div class="sub">Gate ≥ 50%</div></div>
    <div class="card"><div class="label">POI Categories</div><div class="val pass">{m['visitedCategories']}</div><div class="sub">Gate ≥ 4</div></div>
    <div class="card"><div class="label">Tick Cost / NaNs</div><div class="val pass">{m['msPerTick']} ms / {m['nanCount']}</div><div class="sub">Gate &lt; 0.05ms, 0 NaNs</div></div>
    <div class="card"><div class="label">Flight States</div><div class="val" style="font-size:15px;">C {m['statePct']['cruise']}% · O {m['statePct']['orbit']}% · T {m['statePct']['thermal']}%</div><div class="sub">Cruise / Orbit / Thermal</div></div>
  </div>
  <div class="charts">
    <div class="chart-box">
      <h3 style="margin-top:0;">Overhead Valley Trajectory (800×800)</h3>
      <img src="bird_trajectory_overhead.png" alt="Bird Overhead Trajectory" />
    </div>
    <div class="chart-box">
      <h3 style="margin-top:0;">180s Elevation &amp; Clearance Profile (900×420)</h3>
      <img src="bird_trajectory_elevation.png" alt="Bird Elevation Profile" />
    </div>
  </div>
  <h3>Tour POIs</h3>
  <table>
    <thead><tr><th>Label</th><th>Category</th><th>Position (x, y, z)</th><th>Orbit Radius</th></tr></thead>
    <tbody>{poi_rows}</tbody>
  </table>
</body>
</html>
"""
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(html)


def main():
    in_path = sys.argv[1] if len(sys.argv) > 1 else '/tmp/bird_trajectories.json'
    out_dir = sys.argv[2] if len(sys.argv) > 2 else 'simtests'
    os.makedirs(out_dir, exist_ok=True)
    with open(in_path, 'r', encoding='utf-8') as f:
        data = json.load(f)

    overhead_png = os.path.join(out_dir, 'bird_trajectory_overhead.png')
    elevation_png = os.path.join(out_dir, 'bird_trajectory_elevation.png')
    html_path = os.path.join(out_dir, 'bird_trajectories_report.html')

    render_overhead(data, overhead_png)
    render_elevation(data, elevation_png)
    render_html(data, html_path)
    print(f'Wrote {overhead_png}, {elevation_png}, {html_path}')


if __name__ == '__main__':
    main()
