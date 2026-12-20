#!/usr/bin/env python3
"""
Builds an interactive Side-by-Side (Before vs. After) Bestiary & Flora Change Viewer
at `docs/bestiary_sxs.html` using:
  - Before portraits: `docs/bestiary_before/<id>.png`
  - After portraits:  `docs/bestiary/<id>.png`
  - Optional Flora before/after pairs in `docs/flora_before/` & `docs/flora/`

Zero external dependencies. Supports both interactive split-slider and Side-by-Side modes.
"""
import json
import os

SPECIES = [
    {"id": "beaver", "emoji": "🦫", "name": "Beaver", "biome": "Keystone", "beforeScore": 5.8, "changed": False,
     "note": "Best of batch — buck teeth, snout & bead eyes read instantly; round ears & floating box arms noted for future polish."},
    {"id": "bear", "emoji": "🐻", "name": "Grizzly Bear", "biome": "Alpine Peak", "beforeScore": 4.5, "changed": False,
     "note": "Recognizable hump + tan muzzle; adding eyes & softened hump flagged as future polish."},
    {"id": "goat", "emoji": "🐐", "name": "Mountain Goat", "biome": "Alpine Peak", "beforeScore": 3.5, "changed": False,
     "note": "Clear silhouette on dark legs; needs ears/eyes/beard in a future pass."},
    {"id": "dipper", "emoji": "🐦", "name": "American Dipper", "biome": "Alpine Peak", "beforeScore": 2.3, "changed": False,
     "note": "Close runner-up (#2 worst in Alpine batch) — white chest bib z-fights slightly; future polish candidate."},
    {"id": "eagle", "emoji": "🦅", "name": "Bald Eagle", "biome": "Alpine / River", "beforeScore": 5.3, "changed": False,
     "note": "Iconic white/brown/gold contrast carries the soaring silhouette."},
    {"id": "woodpecker", "emoji": "🪶", "name": "Woodpecker", "biome": "Alpine / Forest", "beforeScore": 1.5, "changed": True,
     "note": "TIED #1 UGLIEST (1.50/10) → REDESIGNED: Replaced mailbox block + dunce-cap cone + white visor with tilted slate-charcoal cling torso, sculpted swept-back crimson crest, ivory cheek stripes, bead eyes, chisel beak, barred wings, wedged prop tail & perched feet."},
    {"id": "fish", "emoji": "🐟", "name": "Minnow / Trout", "biome": "River", "beforeScore": 4.25, "changed": False,
     "note": "Clean blue/teal palette with swept dorsal fin; adding eyes & pectoral fins noted for future pass."},
    {"id": "salmon", "emoji": "Salmon", "name": "Pacific Salmon", "biome": "River", "beforeScore": 1.5, "changed": True,
     "note": "TIED #1 UGLIEST (1.50/10) → REDESIGNED: Replaced overhanging spearhead cone + rectangular belly brick with tapered fusiform spawning sockeye/coho body, integrated silver-cream keel, olive-teal head w/ kype jaw, eyes, dorsal/adipose/pectoral fins & forked caudal tail."},
    {"id": "otter", "emoji": "🦦", "name": "River Otter", "biome": "River", "beforeScore": 5.25, "changed": False,
     "note": "Best of River batch — warm brown/cream palette & ear nubs read immediately."},
    {"id": "frog", "emoji": "🐸", "name": "Pond Frog", "biome": "Wetland", "beforeScore": 2.25, "changed": False,
     "note": "Runner-up in River batch — eyes need dark pupils in a future pass."},
    {"id": "turtle", "emoji": "🐢", "name": "Pond Turtle", "biome": "Wetland", "beforeScore": 4.75, "changed": False,
     "note": "Clear domed teal shell + amber rim silhouette."},
    {"id": "duck", "emoji": "🦆", "name": "Mallard Duck", "biome": "Wetland", "beforeScore": 3.5, "changed": False,
     "note": "Mallard colors carry it well; white neck ring & eyes would elevate it further."},
    {"id": "heron", "emoji": "🦩", "name": "Great Blue Heron", "biome": "Wetland", "beforeScore": 3.5, "changed": False,
     "note": "Best of Wetland/Sea batch — crisp wading palette & silhouette."},
    {"id": "insect", "emoji": "Dragonfly", "name": "Dragonfly / Firefly", "biome": "Wetland", "beforeScore": 1.5, "changed": True,
     "note": "TIED #1 UGLIEST (1.50/10) → REDESIGNED: Replaced 2 colliding primitives (wedge impaled by plank) with faceted head + amber compound eyes, rounded teal thorax, 3-segment banded abdomen, 4 swept gossamer wings in a shallow V dihedral (zero clipping) & tucked legs."},
    {"id": "seal", "emoji": "🦭", "name": "Harbor Seal", "biome": "Estuary", "beforeScore": 1.75, "changed": False,
     "note": "Close runner-up (#2 worst in Sea batch) — floating flippers & brick belly noted for next pass."},
    {"id": "gull", "emoji": "🕊️", "name": "Coastal Gull", "biome": "Estuary", "beforeScore": 2.75, "changed": False,
     "note": "Clean coastal palette; dihedral wings & head/beak would boost close-up charm."},
    {"id": "orca", "emoji": "🐋", "name": "Estuary Orca", "biome": "Estuary", "beforeScore": 3.25, "changed": False,
     "note": "Blunt melon nose & dorsal/eye-patch markings read cleanly against the ocean."},
]

# Fix emoji labels cleanly
for s in SPECIES:
    if s["id"] == "salmon":
        s["emoji"] = "🐠"
    elif s["id"] == "insect":
        s["emoji"] = "🪰"

def find_flora_pairs(base_dir: str):
    before_dir = os.path.join(base_dir, "flora_before")
    after_dir = os.path.join(base_dir, "flora")
    pairs = []
    if os.path.isdir(before_dir) and os.path.isdir(after_dir):
        for fn in sorted(os.listdir(after_dir)):
            if fn.endswith(".png") and os.path.isfile(os.path.join(before_dir, fn)):
                fid = fn[:-4]
                pairs.append({
                    "id": fid,
                    "emoji": "🌿",
                    "name": fid.replace("_", " ").title(),
                    "biome": "Flora",
                    "beforeScore": None,
                    "changed": True,
                    "note": "Flora before/after portrait comparison.",
                    "before": f"./flora_before/{fn}",
                    "after": f"./flora/{fn}",
                })
    return pairs

def main():
    docs_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "docs")
    items = []
    for s in SPECIES:
        sid = s["id"]
        entry = dict(s)
        entry["before"] = f"./bestiary_before/{sid}.png"
        entry["after"] = f"./bestiary/{sid}.png"
        items.append(entry)
    flora_items = find_flora_pairs(docs_dir)

    data_json = json.dumps({"bestiary": items, "flora": flora_items}, indent=2)

    html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Beavers Dam It! — SxS Bestiary & Flora Before/After Viewer</title>
<style>
  :root {{
    --bg: #0b1220; --card: #121c2f; --border: #24334d;
    --text: #f1f5f9; --muted: #94a3b8; --accent: #38bdf8;
    --good: #22c55e; --warn: #f59e0b; --bad: #ef4444;
  }}
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); }}
  header {{
    position: sticky; top: 0; z-index: 20;
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
    padding: 14px 20px; background: rgba(11,18,32,0.92); backdrop-filter: blur(10px);
    border-bottom: 1px solid var(--border);
  }}
  h1 {{ font-size: 18px; margin: 0; letter-spacing: -0.01em; }}
  .sub {{ font-size: 12px; color: var(--muted); }}
  .controls {{ display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }}
  button, a.btn {{
    padding: 7px 12px; border-radius: 999px; border: 1px solid var(--border);
    background: var(--card); color: var(--text); font-size: 12px; font-weight: 600;
    cursor: pointer; text-decoration: none;
  }}
  button.active {{ background: #0284c7; border-color: #38bdf8; color: #fff; }}
  main {{ max-width: 1480px; margin: 0 auto; padding: 20px; }}
  .banner {{
    background: linear-gradient(135deg, rgba(34,197,94,0.12), rgba(56,189,248,0.12));
    border: 1px solid rgba(56,189,248,0.3); border-radius: 14px;
    padding: 14px 18px; margin-bottom: 18px; font-size: 13px; line-height: 1.5;
  }}
  .grid {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(430px, 1fr)); gap: 16px; }}
  .card {{
    background: var(--card); border: 1px solid var(--border); border-radius: 14px;
    overflow: hidden; display: flex; flex-direction: column;
  }}
  .card.changed {{ border-color: var(--good); box-shadow: 0 0 0 1px rgba(34,197,94,0.35), 0 8px 24px rgba(0,0,0,0.35); }}
  .card-head {{
    padding: 10px 14px; display: flex; justify-content: space-between; align-items: center;
    border-bottom: 1px solid var(--border);
  }}
  .title {{ font-weight: 700; font-size: 15px; }}
  .badge {{
    font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 999px;
    text-transform: uppercase; letter-spacing: 0.04em;
  }}
  .badge.changed {{ background: rgba(34,197,94,0.2); color: #86efac; border: 1px solid rgba(34,197,94,0.5); }}
  .badge.unchanged {{ background: rgba(148,163,184,0.15); color: #cbd5e1; }}
  .badge.score-bad {{ background: rgba(239,68,68,0.22); color: #fca5a5; }}
  .badge.score-mid {{ background: rgba(245,158,11,0.22); color: #fde68a; }}
  .badge.score-ok {{ background: rgba(56,189,248,0.2); color: #bae6fd; }}
  .sxs {{ display: grid; grid-template-columns: 1fr 1fr; gap: 2px; background: #000; }}
  .sxs figure {{ margin: 0; position: relative; aspect-ratio: 4/3; background: #0b1220; }}
  .sxs img {{ width: 100%; height: 100%; object-fit: cover; display: block; }}
  .tag {{
    position: absolute; top: 6px; left: 6px; padding: 2px 7px; border-radius: 6px;
    font-size: 10px; font-weight: 800; letter-spacing: 0.06em;
    background: rgba(11,18,32,0.82); color: #f8fafc;
  }}
  .tag.after {{ background: rgba(22,163,74,0.88); left: auto; right: 6px; }}
  .slider-wrap {{ position: relative; aspect-ratio: 4/3; overflow: hidden; background: #000; cursor: ew-resize; user-select: none; }}
  .slider-wrap img {{ position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; pointer-events: none; }}
  .slider-after {{ position: absolute; inset: 0; overflow: hidden; width: 50%; border-right: 2px solid #22c55e; }}
  .slider-after img {{ width: auto; height: 100%; max-width: none; }}
  .slider-input {{
    position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: ew-resize; margin: 0;
  }}
  .note {{ padding: 10px 14px; font-size: 12px; color: #cbd5e1; line-height: 1.45; }}
  .empty {{ padding: 40px; text-align: center; color: var(--muted); border: 1px dashed var(--border); border-radius: 14px; }}
</style>
</head>
<body>
<header>
  <div>
    <h1>🦫 Beavers Dam It! — SxS Bestiary &amp; Flora Before/After Viewer</h1>
    <div class="sub">All 17 Watershed Bestiary species judged by a 3-agent Gemini Helium swarm · Drop flora pairs into <code>docs/flora_before/</code> &amp; <code>docs/flora/</code> to compare flora models too.</div>
  </div>
  <div class="controls">
    <button id="btnAll" class="active">All 17</button>
    <button id="btnChanged">Redesigned (3)</button>
    <button id="btnFlora">Flora Models</button>
    <button id="btnSxs" class="active">Side-by-Side</button>
    <button id="btnSlider">Split Slider</button>
  </div>
</header>
<main>
  <div class="banner">
    <strong>Helium Swarm Verdict (3-way tie for #1 Ugliest at 1.50 / 10):</strong>
    All three tied lowest-scoring models were redesigned in <code>src/components/WildlifeRenderer.tsx</code> with zero extra draw calls:
    <strong>🪶 Woodpecker</strong> (mailbox + dunce cap → sculpted pileated woodpecker),
    <strong>🪰 Dragonfly</strong> (colliding wedge/plank → segmented dragonfly with 4 dihedral wings), and
    <strong>🐠 Pacific Salmon</strong> (harpoon cone + belly brick → tapered spawning sockeye/coho with kype jaw &amp; fins).
  </div>
  <div id="grid" class="grid"></div>
</main>
<script>
const DATA = {data_json};
let filter = 'all';
let mode = 'sxs';

function scoreBadge(s) {{
  if (s == null) return '';
  const cls = s <= 2.5 ? 'score-bad' : (s < 4.5 ? 'score-mid' : 'score-ok');
  return `<span class="badge ${{cls}}">Before: ${{s.toFixed(1)}}/10</span>`;
}}

function render() {{
  const grid = document.getElementById('grid');
  let items = filter === 'flora' ? DATA.flora : DATA.bestiary;
  if (filter === 'changed') items = items.filter(x => x.changed);

  if (!items.length) {{
    grid.innerHTML = '<div class="empty">No flora before/after PNG pairs found yet. Add matching PNGs to <code>docs/flora_before/</code> and <code>docs/flora/</code> and re-run <code>python3 scripts/build_bestiary_sxs.py</code>.</div>';
    return;
  }}

  grid.innerHTML = items.map(item => {{
    const media = mode === 'sxs'
      ? `<div class="sxs">
          <figure><img src="${{item.before}}" alt="${{item.name}} before" /><span class="tag">BEFORE</span></figure>
          <figure><img src="${{item.after}}" alt="${{item.name}} after" /><span class="tag after">AFTER</span></figure>
         </div>`
      : `<div class="slider-wrap" data-id="${{item.id}}">
          <img src="${{item.after}}" alt="${{item.name}} after" />
          <div class="slider-after" style="width:50%"><img src="${{item.before}}" alt="${{item.name}} before" /></div>
          <span class="tag">BEFORE</span><span class="tag after">AFTER</span>
          <input class="slider-input" type="range" min="0" max="100" value="50" />
         </div>`;
    return `<article class="card ${{item.changed ? 'changed' : ''}}">
      <div class="card-head">
        <span class="title">${{item.emoji}} ${{item.name}} <span style="color:#64748b;font-weight:500;font-size:12px;">· ${{item.biome}}</span></span>
        <span style="display:flex;gap:6px;align-items:center;">
          ${{scoreBadge(item.beforeScore)}}
          <span class="badge ${{item.changed ? 'changed' : 'unchanged'}}">${{item.changed ? 'Redesigned' : 'Baseline'}}</span>
        </span>
      </div>
      ${{media}}
      <div class="note">${{item.note}}</div>
    </article>`;
  }}).join('');

  if (mode === 'slider') {{
    document.querySelectorAll('.slider-wrap').forEach(wrap => {{
      const input = wrap.querySelector('.slider-input');
      const overlay = wrap.querySelector('.slider-after');
      const beforeImg = overlay.querySelector('img');
      const syncWidth = () => {{ beforeImg.style.width = wrap.clientWidth + 'px'; }};
      syncWidth();
      window.addEventListener('resize', syncWidth);
      input.addEventListener('input', () => {{ overlay.style.width = input.value + '%'; }});
    }});
  }}
}}

function setFilter(f) {{
  filter = f;
  ['btnAll','btnChanged','btnFlora'].forEach(id => document.getElementById(id).classList.remove('active'));
  document.getElementById(f === 'all' ? 'btnAll' : f === 'changed' ? 'btnChanged' : 'btnFlora').classList.add('active');
  render();
}}
function setMode(m) {{
  mode = m;
  document.getElementById('btnSxs').classList.toggle('active', m === 'sxs');
  document.getElementById('btnSlider').classList.toggle('active', m === 'slider');
  render();
}}

document.getElementById('btnAll').onclick = () => setFilter('all');
document.getElementById('btnChanged').onclick = () => setFilter('changed');
document.getElementById('btnFlora').onclick = () => setFilter('flora');
document.getElementById('btnSxs').onclick = () => setMode('sxs');
document.getElementById('btnSlider').onclick = () => setMode('slider');
render();
</script>
</body>
</html>
"""
    out = os.path.join(docs_dir, "bestiary_sxs.html")
    with open(out, "w", encoding="utf-8") as f:
        f.write(html)
    print(f"Wrote {out} ({len(items)} bestiary species, {len(flora_items)} flora pairs)")

if __name__ == "__main__":
    main()
