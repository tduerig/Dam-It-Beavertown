#!/usr/bin/env python3
"""
Beavertown Overhead NPC Trail & Behavior Report Generator
Reads simtests/npc_trails_baseline.json (and optional simtests/npc_trails_after_fix.json),
generates:
  - simtests/npc_trails_report.html (interactive side-by-side HTML5 canvas + diagnostics)
  - simtests/trails_before_dam.png  (static high-res PNG overhead map)
  - simtests/trails_after_dam.png   (static high-res PNG overhead map)
Zero external Python dependencies (uses stdlib json, math, struct, zlib).
"""
import json, math, os, struct, sys, zlib

SPECIES_COLORS = {
    'fish':   (56, 189, 248),  # #38bdf8 cyan
    'turtle': (20, 184, 166),  # #14b8a6 emerald-teal
    'frog':   (74, 222, 128),  # #4ade80 lime
    'otter':  (249, 115, 22),  # #f97316 orange
}
SPECIES_HEX = {
    'fish': '#38bdf8',
    'turtle': '#14b8a6',
    'frog': '#4ade80',
    'otter': '#f97316',
}

def write_png(path, w, h, rgb_buf):
    """Write an RGB bytearray (len = w*h*3) to a standard PNG using stdlib zlib."""
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    raw = bytearray()
    stride = w * 3
    for y in range(h):
        raw.append(0)  # filter type 0
        raw.extend(rgb_buf[y * stride:(y + 1) * stride])
    ihdr = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(bytes(raw), 6)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)

def render_scenario_png(scenario, out_path, size=640):
    buf = bytearray(size * size * 3)
    b = scenario['bounds']
    minX, maxX, minZ, maxZ, gsz = b['minX'], b['maxX'], b['minZ'], b['maxZ'], b['gridSize']
    grid = scenario['waterDepthGrid']

    def to_px(wx, wz):
        px = int((wx - minX) / (maxX - minX) * (size - 1))
        py = int((wz - minZ) / (maxZ - minZ) * (size - 1))
        return px, py

    def blend(x, y, r, g, bl, a=1.0):
        if x < 0 or x >= size or y < 0 or y >= size:
            return
        idx = (y * size + x) * 3
        inv = 1.0 - a
        buf[idx]     = int(buf[idx] * inv + r * a)
        buf[idx + 1] = int(buf[idx + 1] * inv + g * a)
        buf[idx + 2] = int(buf[idx + 2] * inv + bl * a)

    def draw_circle(cx, cy, rad, r, g, bl, a=1.0):
        r2 = rad * rad
        for dy in range(-rad, rad + 1):
            for dx in range(-rad, rad + 1):
                if dx * dx + dy * dy <= r2:
                    blend(cx + dx, cy + dy, r, g, bl, a)

    def draw_line(x0, y0, x1, y1, r, g, bl, a=1.0, thick=1):
        dx = abs(x1 - x0)
        dy = abs(y1 - y0)
        sx = 1 if x0 < x1 else -1
        sy = 1 if y0 < y1 else -1
        err = dx - dy
        steps = 0
        while steps < 2000:
            steps += 1
            if thick <= 1:
                blend(x0, y0, r, g, bl, a)
            else:
                draw_circle(x0, y0, thick - 1, r, g, bl, a)
            if x0 == x1 and y0 == y1:
                break
            e2 = 2 * err
            if e2 > -dy:
                err -= dy
                x0 += sx
            if e2 < dx:
                err += dx
                y0 += sy

    # 1. Background terrain + water depth heatmap
    for py in range(size):
        gz = min(gsz - 1, int(py / size * gsz))
        row_off = gz * gsz
        for px in range(size):
            gx = min(gsz - 1, int(px / size * gsz))
            d = grid[row_off + gx]
            idx = (py * size + px) * 3
            if d > 0.08:
                t = min(1.0, d / 3.5)
                buf[idx]     = int(28 - 18 * t)
                buf[idx + 1] = int(95 - 35 * t)
                buf[idx + 2] = int(165 - 15 * t)
            else:
                buf[idx]     = 30
                buf[idx + 1] = 48
                buf[idx + 2] = 34

    # 2. River centerline guide (faint dashed white)
    cl = scenario.get('riverCenterline', [])
    for i in range(1, len(cl)):
        if i % 2 == 0:
            x0, y0 = to_px(cl[i - 1][0], cl[i - 1][1])
            x1, y1 = to_px(cl[i][0], cl[i][1])
            draw_line(x0, y0, x1, y1, 255, 255, 255, 0.18, 1)

    # 3. Dam cells (warm brown crest)
    for dx, dz in scenario.get('damCells', []):
        px, py = to_px(dx, dz)
        draw_circle(px, py, 5, 160, 95, 45, 0.95)

    # 4. Lilypads (bright forest green rings)
    for lx, lz in scenario.get('lilies', []):
        px, py = to_px(lx, lz)
        draw_circle(px, py, 4, 34, 197, 94, 0.8)

    # 5. Fading entity trails + start dot + end head
    for tr in scenario.get('trails', []):
        sp = tr['species']
        r, g, bl = SPECIES_COLORS.get(sp, (255, 255, 255))
        samples = tr['samples']
        n = len(samples)
        if n == 0:
            continue
        for i in range(1, n):
            # Break polyline if entity slot respawned / jumped > 8m in 0.5s
            if math.hypot(samples[i]['x'] - samples[i - 1]['x'], samples[i]['z'] - samples[i - 1]['z']) > 8.0:
                continue
            a = 0.15 + 0.75 * (i / n)
            x0, y0 = to_px(samples[i - 1]['x'], samples[i - 1]['z'])
            x1, y1 = to_px(samples[i]['x'], samples[i]['z'])
            draw_line(x0, y0, x1, y1, r, g, bl, a, 1 if sp == 'fish' else 2)
        # Start dot (dim) & End marker (bright)
        sx, sy = to_px(samples[0]['x'], samples[0]['z'])
        ex, ey = to_px(samples[-1]['x'], samples[-1]['z'])
        draw_circle(sx, sy, 2, r, g, bl, 0.45)
        draw_circle(ex, ey, 4 if sp != 'fish' else 3, 255, 255, 255, 0.95)
        draw_circle(ex, ey, 3 if sp != 'fish' else 2, r, g, bl, 1.0)

    write_png(out_path, size, size, buf)
    print(f"Rendered {out_path} ({size}x{size})")

def make_diag_rows(scenario):
    rows = []
    for sp in ['fish', 'turtle', 'frog', 'otter']:
        d = scenario['diagnostics'].get(sp, {})
        flags = d.get('flags', [])
        flag_html = ''.join(f'<span class="flag">{f}</span>' for f in flags) if flags else '<span class="ok">OK</span>'
        rows.append(f"""
        <tr>
            <td><span class="dot" style="background:{SPECIES_HEX[sp]}"></span><b>{sp.title()}</b></td>
            <td>{d.get('entityCount', 0)}</td>
            <td>{d.get('minNearestNeighborDist', -1)}m</td>
            <td class="{'warn' if d.get('pctCrowded',0)>=20 else ''}">{d.get('pctCrowded', 0)}%</td>
            <td class="{'warn' if d.get('collinearityScore',0)>=12 else ''}">{d.get('collinearityScore', 0)}%</td>
            <td class="{'warn' if d.get('entityCount',0)>=3 and d.get('lateralSpreadStdX',9)<1.2 else ''}">{d.get('lateralSpreadStdX', 0)}m</td>
            <td class="{'warn' if d.get('pctStuckOrPingPong',0)>=25 else ''}">{d.get('pctStuckOrPingPong', 0)}%</td>
            <td class="{'warn' if d.get('pctDryOrShallow',0)>=5 else ''}">{d.get('pctDryOrShallow', 0)}%</td>
            <td>{d.get('meanSpeed', 0)} m/s</td>
            <td>{flag_html}</td>
        </tr>""")
    return '\n'.join(rows)

def main():
    in_path = sys.argv[1] if len(sys.argv) > 1 else 'simtests/npc_trails_baseline.json'
    out_html = sys.argv[2] if len(sys.argv) > 2 else 'simtests/npc_trails_report.html'
    prefix = sys.argv[3] if len(sys.argv) > 3 else 'trails'

    if not os.path.exists(in_path):
        print(f"Missing {in_path}")
        sys.exit(1)

    with open(in_path) as f:
        data = json.load(f)

    before = data['before_dam']
    after = data['after_dam']

    render_scenario_png(before, f"simtests/{prefix}_before_dam.png")
    render_scenario_png(after, f"simtests/{prefix}_after_dam.png")

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Beavertown Overhead NPC Trail & Behavior Analyzer</title>
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{ font-family: -apple-system, BlinkMacSystemFont, 'Inter', sans-serif; background: #0f172a; color: #f8fafc; padding: 20px; }}
  h1 {{ color: #38bdf8; margin-bottom: 4px; }}
  .sub {{ color: #94a3b8; font-size: 13px; margin-bottom: 16px; }}
  .controls {{ display: flex; gap: 14px; align-items: center; background: #1e293b; padding: 10px 16px; border-radius: 10px; margin-bottom: 16px; flex-wrap: wrap; }}
  .controls label {{ display: flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer; }}
  .dot {{ display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 4px; }}
  .maps {{ display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-bottom: 20px; }}
  .panel {{ background: #1e293b; border-radius: 12px; padding: 14px; border: 1px solid #334155; }}
  .panel h2 {{ font-size: 15px; margin-bottom: 10px; color: #e2e8f0; }}
  canvas {{ width: 100%; height: auto; aspect-ratio: 1 / 1; border-radius: 8px; border: 1px solid #475569; cursor: crosshair; display: block; }}
  .hover-info {{ margin-top: 8px; font-family: monospace; font-size: 12px; color: #cbd5e1; min-height: 18px; }}
  table {{ width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }}
  th, td {{ padding: 7px 8px; border-bottom: 1px solid #334155; text-align: left; }}
  th {{ color: #94a3b8; font-weight: 600; }}
  .warn {{ color: #fb7185; font-weight: 700; }}
  .flag {{ display: inline-block; background: #991b1b; color: #fecaca; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 700; margin-right: 4px; }}
  .ok {{ display: inline-block; background: #065f46; color: #a7f3d0; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 700; }}
</style>
</head>
<body>
  <h1>Beavertown Overhead NPC Trail &amp; Behavior Analyzer</h1>
  <div class="sub">Source: {in_path} • Generated {data.get('generatedAt', '')} • 90s @ 15 TPS (Before Dam vs. After Dam)</div>

  <div class="controls">
    <strong>Species Filter:</strong>
    <label><input type="checkbox" id="chk_fish" checked /><span class="dot" style="background:#38bdf8"></span>Fish</label>
    <label><input type="checkbox" id="chk_turtle" checked /><span class="dot" style="background:#14b8a6"></span>Turtles</label>
    <label><input type="checkbox" id="chk_frog" checked /><span class="dot" style="background:#4ade80"></span>Frogs</label>
    <label><input type="checkbox" id="chk_otter" checked /><span class="dot" style="background:#f97316"></span>Otters</label>
    <span style="color:#94a3b8; font-size:12px; margin-left:auto;">Hover any entity head to inspect ID, state, depth &amp; flow</span>
  </div>

  <div class="maps">
    <div class="panel">
      <h2>{before['label']}</h2>
      <canvas id="cvs_before" width="640" height="640"></canvas>
      <div class="hover-info" id="info_before">Hover map to inspect entity...</div>
      <table>
        <thead><tr><th>Species</th><th>N</th><th>Min NN</th><th>Crowded</th><th>Conga/Collin</th><th>Spread σX</th><th>PingPong</th><th>Dry</th><th>Speed</th><th>Flags</th></tr></thead>
        <tbody>{make_diag_rows(before)}</tbody>
      </table>
    </div>
    <div class="panel">
      <h2>{after['label']}</h2>
      <canvas id="cvs_after" width="640" height="640"></canvas>
      <div class="hover-info" id="info_after">Hover map to inspect entity...</div>
      <table>
        <thead><tr><th>Species</th><th>N</th><th>Min NN</th><th>Crowded</th><th>Conga/Collin</th><th>Spread σX</th><th>PingPong</th><th>Dry</th><th>Speed</th><th>Flags</th></tr></thead>
        <tbody>{make_diag_rows(after)}</tbody>
      </table>
    </div>
  </div>

<script>
const DATA = {json.dumps(data)};
const COLORS = {json.dumps(SPECIES_HEX)};

function drawMap(canvasId, infoId, sc) {{
  const cvs = document.getElementById(canvasId);
  const ctx = cvs.getContext('2d');
  const W = cvs.width, H = cvs.height;
  const b = sc.bounds;
  const gsz = b.gridSize;
  const toPx = (wx, wz) => [((wx - b.minX) / (b.maxX - b.minX)) * W, ((wz - b.minZ) / (b.maxZ - b.minZ)) * H];

  const visible = {{
    fish: document.getElementById('chk_fish').checked,
    turtle: document.getElementById('chk_turtle').checked,
    frog: document.getElementById('chk_frog').checked,
    otter: document.getElementById('chk_otter').checked,
  }};

  // 1. Water depth heatmap
  const img = ctx.createImageData(W, H);
  for (let py = 0; py < H; py++) {{
    const gz = Math.min(gsz - 1, Math.floor((py / H) * gsz));
    for (let px = 0; px < W; px++) {{
      const gx = Math.min(gsz - 1, Math.floor((px / W) * gsz));
      const d = sc.waterDepthGrid[gz * gsz + gx];
      const idx = (py * W + px) * 4;
      if (d > 0.08) {{
        const t = Math.min(1, d / 3.5);
        img.data[idx] = 28 - 18 * t;
        img.data[idx + 1] = 95 - 35 * t;
        img.data[idx + 2] = 165 - 15 * t;
      }} else {{
        img.data[idx] = 30; img.data[idx + 1] = 48; img.data[idx + 2] = 34;
      }}
      img.data[idx + 3] = 255;
    }}
  }}
  ctx.putImageData(img, 0, 0);

  // 2. River centerline
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  sc.riverCenterline.forEach((pt, i) => {{
    const [x, y] = toPx(pt[0], pt[1]);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }});
  ctx.stroke();
  ctx.setLineDash([]);

  // 3. Dam cells
  ctx.fillStyle = '#a05f2d';
  for (const [dx, dz] of sc.damCells) {{
    const [x, y] = toPx(dx, dz);
    ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill();
  }}

  // 4. Lilies
  ctx.fillStyle = 'rgba(34,197,94,0.85)';
  for (const [lx, lz] of sc.lilies) {{
    const [x, y] = toPx(lx, lz);
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
  }}

  // 5. Fading trails
  const heads = [];
  for (const tr of sc.trails) {{
    if (!visible[tr.species] || !tr.samples.length) continue;
    const col = COLORS[tr.species];
    const s = tr.samples;
    for (let i = 1; i < s.length; i++) {{
      if (Math.hypot(s[i].x - s[i - 1].x, s[i].z - s[i - 1].z) > 8.0) continue;
      const [x0, y0] = toPx(s[i - 1].x, s[i - 1].z);
      const [x1, y1] = toPx(s[i].x, s[i].z);
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.12 + 0.78 * (i / s.length);
      ctx.lineWidth = tr.species === 'fish' ? 1.2 : 2.0;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }}
    ctx.globalAlpha = 1;
    const last = s[s.length - 1];
    const [ex, ey] = toPx(last.x, last.z);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(ex, ey, 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(ex, ey, 2.8, 0, Math.PI * 2); ctx.fill();
    heads.push({{ ex, ey, id: tr.id, species: tr.species, last }});
  }}

  cvs.onmousemove = (ev) => {{
    const rect = cvs.getBoundingClientRect();
    const mx = ((ev.clientX - rect.left) / rect.width) * W;
    const my = ((ev.clientY - rect.top) / rect.height) * H;
    let best = null, bestD = 18;
    for (const h of heads) {{
      const d = Math.hypot(h.ex - mx, h.ey - my);
      if (d < bestD) {{ bestD = d; best = h; }}
    }}
    document.getElementById(infoId).textContent = best
      ? `${{best.id}} | state=${{best.last.state}} | pos=(${{best.last.x}}, ${{best.last.z}}) | depth=${{best.last.depth}}m | flow=${{best.last.flow}}m/s | scale=${{best.last.scale}}`
      : 'Hover map to inspect entity...';
  }};
}}

function renderAll() {{
  drawMap('cvs_before', 'info_before', DATA.before_dam);
  drawMap('cvs_after', 'info_after', DATA.after_dam);
}}
['chk_fish','chk_turtle','chk_frog','chk_otter'].forEach(id => document.getElementById(id).addEventListener('change', renderAll));
renderAll();
</script>
</body>
</html>"""
    with open(out_html, 'w') as f:
        f.write(html)
    print(f"Wrote interactive report to {out_html}")

if __name__ == '__main__':
    main()
