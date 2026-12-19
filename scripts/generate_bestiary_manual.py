#!/usr/bin/env python3
"""
Automated Bestiary Field Manual & Isolated 3D Portrait Generator
for Beavers Dam It!

Reads the complete species catalog dynamically from `/bestiary-studio?clean=1`
(`window.__BESTIARY_CATALOG__`), captures a well-framed isolated 3D studio
portrait for every registered species, and generates `docs/BESTIARY_MANUAL.md`.

Zero hardcoded species list: adding a new species to `wildlifeConfig.ts`,
`WildlifeRenderer.tsx`, and `bestiaryCatalog.ts` automatically includes it
on the next run of `npm run bestiary:generate`.
"""
import argparse
import http.server
import os
import socketserver
import threading
import time
from collections import OrderedDict
from playwright.sync_api import sync_playwright


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, directory="dist", **kwargs):
        super().__init__(*args, directory=directory, **kwargs)

    def log_message(self, format, *args):
        pass


def make_handler(dist_dir: str):
    class Handler(QuietHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=dist_dir, **kwargs)

        def do_GET(self):
            clean_path = self.path.split("?", 1)[0]
            if not clean_path.endswith("/") and "." not in os.path.basename(clean_path):
                candidate = os.path.join(dist_dir, clean_path.lstrip("/") + ".html")
                if os.path.isfile(candidate):
                    qs = ("?" + self.path.split("?", 1)[1]) if "?" in self.path else ""
                    self.path = clean_path + ".html" + qs
            return super().do_GET()
    return Handler


def format_elevation_band(entry: dict) -> str:
    band = entry.get("elevationBand", {})
    min_z = band.get("minZ", 0)
    max_z = band.get("maxZ", 0)
    min_y = band.get("minTerrainY")
    base = f"`z ∈ [{min_z}, {max_z}]`"
    if min_y is not None:
        base += f", `y ≥ {min_y}m`"
    return base


def format_palette(palette: dict) -> str:
    keys = ["primary", "secondary", "accent", "eye"]
    parts = [f"{k}: `{palette[k]}`" for k in keys if k in palette]
    return " · ".join(parts)


def build_manual_markdown(catalog: list, img_prefix: str = "./bestiary") -> str:
    grouped = OrderedDict()
    for entry in catalog:
        grouped.setdefault(entry["biomeGroup"], []).append(entry)

    lines = [
        "# Beavers Dam It! — Official Watershed Bestiary & Field Manual",
        "",
        f"> **Auto-generated from live 3D models & simulation configs** ({len(catalog)} species, Peak → Sea).  ",
        "> Source of truth: [`src/utils/bestiaryCatalog.ts`](../src/utils/bestiaryCatalog.ts), [`src/utils/wildlifeConfig.ts`](../src/utils/wildlifeConfig.ts), and [`src/components/WildlifeRenderer.tsx`](../src/components/WildlifeRenderer.tsx).",
        "",
        "---",
        "",
        "## Quick Index (Peak to Sea)",
        "",
    ]

    for biome, items in grouped.items():
        links = " · ".join(
            f"[{item['emoji']} {item['name']}](#{item['id']})" for item in items
        )
        lines.append(f"- **{biome}:** {links}")

    lines.extend(["", "---", ""])

    for biome, items in grouped.items():
        lines.append(f"## {biome}")
        lines.append("")
        for item in items:
            sid = item["id"]
            caps = item["caps"]
            lines.append(f"<a id=\"{sid}\"></a>")
            lines.append(f"### {item['emoji']} {item['name']}")
            lines.append(f"*{item['scientificName']}* — **{item['role']}**")
            lines.append("")
            lines.append(f"![{item['name']} — Isolated 3D Studio Portrait]({img_prefix}/{sid}.png)")
            lines.append("")
            lines.append(item["summary"])
            lines.append("")
            lines.append("| Attribute | Value |")
            lines.append("| :--- | :--- |")
            lines.append(f"| **Habitat & Range** | {item['habitatSummary']} ({format_elevation_band(item)}) |")
            lines.append(f"| **Trophic Tier** | {item['trophicTier']} |")
            lines.append(f"| **Diet** | {item['diet']} |")
            lines.append(f"| **Predators** | {item['predators']} |")
            lines.append(f"| **Base Speed / Radius** | `{item['baseSpeed']} m/s` · `{item['radius']} m` |")
            lines.append(f"| **Pool Caps (Low / Med / High)** | `{caps['low']} / {caps['medium']} / {caps['high']}` |")
            lines.append(f"| **Color Palette** | {format_palette(item['palette'])} |")
            lines.append("")
            lines.append("**Observed Behaviors & State Machine:**")
            for b in item["behaviors"]:
                lines.append(f"- **{b['state']}:** {b['description']}")
            lines.append("")
            lines.append(f"> **Beaver Dam Impact:** {item['beaverImpact']}")
            lines.append("")
            lines.append("---")
            lines.append("")

    lines.extend([
        "## Extending the Bestiary (Adding Future Fauna)",
        "",
        "This manual and its isolated 3D portraits are **100% data-driven** and compile-time enforced so future species never fall out of sync:",
        "",
        "1. **Add Species Config:** Add the new ID to `WildlifeSpeciesId` and `SPECIES_CONFIGS` in [`src/utils/wildlifeConfig.ts`](../src/utils/wildlifeConfig.ts) (plus simulation behavior in [`src/utils/wildlifeEngine.ts`](../src/utils/wildlifeEngine.ts)).",
        "2. **Register 3D Model:** Add its merged low-poly builder to `WILDLIFE_GEOMETRY_BUILDERS` in [`src/components/WildlifeRenderer.tsx`](../src/components/WildlifeRenderer.tsx) (facing canonical `+Z` forward — TypeScript enforces exhaustiveness).",
        "3. **Add Field Guide Entry:** Add its naturalist notes, `behaviors[]`, and `beaverImpact` to `BESTIARY_ENTRIES` in [`src/utils/bestiaryCatalog.ts`](../src/utils/bestiaryCatalog.ts) (TypeScript + `bestiaryCatalog.test.ts` enforce completeness; camera framing auto-fits from the model's `Box3`!).",
        "4. **Regenerate Manual & Portraits:** Run:",
        "   ```bash",
        "   npm run bestiary:generate",
        "   ```",
        "   This rebuilds the web studio bundle, captures isolated 3D portraits for every registered species into `docs/bestiary/`, and regenerates `docs/BESTIARY_MANUAL.md` automatically.",
        "",
    ])

    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description="Generate Bestiary isolated 3D portraits & manual.")
    parser.add_argument("--dist", default="dist", help="Path to exported Expo web dist/ folder")
    parser.add_argument("--out-docs", default="docs", help="Output docs directory (writes BESTIARY_MANUAL.md and bestiary/*.png)")
    parser.add_argument("--width", type=int, default=720)
    parser.add_argument("--height", type=int, default=540)
    args = parser.parse_args()

    if not os.path.isdir(args.dist):
        raise SystemExit(f"Error: '{args.dist}' not found. Run Expo web export first.")

    img_dir = os.path.join(args.out_docs, "bestiary")
    os.makedirs(img_dir, exist_ok=True)

    httpd = socketserver.TCPServer(("127.0.0.1", 0), make_handler(args.dist))
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()

    url = f"http://127.0.0.1:{port}/bestiary-studio?species=beaver&clean=1"
    print(f"[BestiaryGen] Loading studio at {url} ({args.width}x{args.height})", flush=True)
    t0 = time.time()
    errors = []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=[
                "--use-gl=angle",
                "--use-angle=swiftshader",
                "--enable-unsafe-swiftshader",
                "--ignore-gpu-blocklist",
            ],
        )
        page = browser.new_page(viewport={"width": args.width, "height": args.height})
        page.on("pageerror", lambda e: errors.append(str(e)))

        page.goto(url, wait_until="domcontentloaded")
        page.wait_for_selector("canvas", timeout=25000)
        page.wait_for_function("() => Array.isArray(window.__BESTIARY_CATALOG__) && window.__BESTIARY_CATALOG__.length > 0", timeout=25000)

        catalog = page.evaluate("() => window.__BESTIARY_CATALOG__")
        print(f"[BestiaryGen] Discovered {len(catalog)} species from live catalog.", flush=True)

        for idx, entry in enumerate(catalog):
            sid = entry["id"]
            page.evaluate("(id) => window.__SELECT_SPECIES__(id)", sid)
            page.wait_for_function(
                "(expected) => window.__BESTIARY_READY__ === expected",
                arg=sid,
                timeout=30000,
            )
            # Small settle for shadow map flush
            time.sleep(0.15)
            out_png = os.path.join(img_dir, f"{sid}.png")
            page.screenshot(path=out_png, timeout=30000)
            print(f"[BestiaryGen] ({idx+1}/{len(catalog)}) Captured {sid}.png — {entry['name']}", flush=True)

        browser.close()

    httpd.shutdown()

    manual_path = os.path.join(args.out_docs, "BESTIARY_MANUAL.md")
    md = build_manual_markdown(catalog, img_prefix="./bestiary")
    with open(manual_path, "w", encoding="utf-8") as f:
        f.write(md)

    print(
        f"[BestiaryGen] DONE in {time.time() - t0:.1f}s | {len(catalog)} portraits -> {img_dir}/ | "
        f"Manual -> {manual_path} | Errors: {len(errors)}",
        flush=True,
    )
    if errors:
        print("[BestiaryGen] PageErrors:", errors[:5], flush=True)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
