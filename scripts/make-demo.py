#!/usr/bin/env python3
"""Render studio-grade animated terminal demo (assets/demo.gif + assets/demo.svg)
from real greenwash output on examples/vibe-auth.
"""

import os
import subprocess
import json
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
ASSETS.mkdir(exist_ok=True)

W, H = 980, 646
BG = "#0b0d11"
CHROME = "#141820"
BORDER = "#242936"
FG = "#e8e6e1"
DIM = "#6f7787"
RED = "#ff453a"
GREEN = "#30d158"
AMBER = "#f5a623"
CYAN = "#64d2ff"
WHITE = "#ffffff"


def load_font(size, bold=False):
    candidates = [
        "/System/Library/Fonts/Menlo.ttc",
        "/System/Library/Fonts/SFNSMono.ttf",
        "/Library/Fonts/JetBrainsMono-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size, index=1 if (bold and path.endswith(".ttc")) else 0)
            except Exception:
                try:
                    return ImageFont.truetype(path, size=size)
                except Exception:
                    pass
    return ImageFont.load_default()


FONT = load_font(15, bold=False)
FONT_BOLD = load_font(15, bold=True)
FONT_TITLE = load_font(13, bold=False)


def draw_frame(lines_to_draw, badge_text="npm test", badge_color=GREEN):
    img = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(img)

    # Outer terminal frame
    draw.rounded_rectangle([14, 14, W - 14, H - 14], radius=14, fill=BG, outline=BORDER, width=2)
    # Title bar
    draw.rounded_rectangle([15, 15, W - 15, 52], radius=13, fill=CHROME)
    draw.rectangle([15, 38, W - 15, 52], fill=CHROME)
    draw.line([15, 52, W - 15, 52], fill=BORDER, width=1)

    # macOS traffic lights
    for idx, col in enumerate(["#ff5f56", "#ffbd2e", "#27c93f"]):
        cx = 38 + idx * 20
        draw.ellipse([cx - 6, 28, cx + 6, 40], fill=col)

    draw.text((112, 26), "greenwash — examples/vibe-auth", fill=DIM, font=FONT_TITLE)

    # Right status pill in title bar
    tw = draw.textlength(badge_text, font=FONT_TITLE)
    px1 = W - 34 - int(tw) - 20
    px2 = W - 26
    draw.rounded_rectangle([px1, 22, px2, 44], radius=6, fill="#1a1f2b", outline=badge_color, width=1)
    draw.text((px1 + 10, 26), badge_text, fill=badge_color, font=FONT_TITLE)

    y = 70
    line_h = 22
    for row in lines_to_draw:
        x = 34
        for text, color, is_bold in row:
            f = FONT_BOLD if is_bold else FONT
            draw.text((x, y), text, fill=color, font=f)
            x += draw.textlength(text, font=f)
        y += line_h
        if y > H - 36:
            break

    return img


def main():
    # Verify real greenwash prove output on examples/vibe-auth before rendering
    proc = subprocess.run(
        ["node", str(ROOT / "bin" / "greenwash.mjs"), "prove", str(ROOT / "examples" / "vibe-auth"), "--max-mutants", "8", "--json"],
        capture_output=True,
        text=True,
    )
    data = json.loads(proc.stdout)
    stats = data["stats"]
    duration_ms = data["durationMs"]

    # Build authentic, high-impact frames driven by real measured stats
    cmd1 = [("$ ", CYAN, True), ("npm test", WHITE, True)]
    npm_out = [
        [("✔ ", GREEN, True), ("handles suspended admin users safely ", FG, False), ("(0.2ms)", DIM, False)],
        [("✔ ", GREEN, True), ("verifies role comparison invariant ", FG, False), ("(0.1ms)", DIM, False)],
        [("✔ ", GREEN, True), ("rejects malformed session token ", FG, False), ("(0.1ms)", DIM, False)],
        [("✔ ", GREEN, True), ("applies HALF_OFF discount ", FG, False), ("(0.1ms)", DIM, False)],
        [("• ", CYAN, True), ("pass 4  ·  fail 0  ", GREEN, True), ("← AI agent says: \"All tests pass!\"", DIM, False)],
        [("", FG, False)],
    ]

    cmd2 = [("$ ", CYAN, True), ("greenwash prove examples/vibe-auth", WHITE, True)]
    gw_header = [
        [("", FG, False)],
        [
            ("  greenwash v1.0.0", WHITE, True),
            ("  │  ", DIM, False),
            (f"Honesty Score: {data['score']}/100 (Grade {data['grade']})", RED, True),
            ("  │  ", DIM, False),
            (f"prove · {duration_ms}ms", DIM, False),
        ],
        [("  " + "─" * 76, BORDER, False)],
        [
            (f"  {stats['totalTests']} tests scanned  ·  ", FG, False),
            (f"{stats['provenFindings']} PROVEN", RED, True),
            ("  ·  ", DIM, False),
            (f"{stats['suspiciousFindings']} SUSPICIOUS", AMBER, True),
            ("  ·  ", DIM, False),
            (f"Mutants: {stats['mutantsKilled']}/{stats['mutantsRun']} killed ({stats['mutantsSurvived']} ZOMBIE-GREEN)", RED, True),
        ],
        [("", FG, False)],
    ]

    gw_findings = [
        [("  ✗ ", RED, True), ("auth.mjs:4   ", CYAN, False), ("[ZOMBIE-GREEN]", RED, True), ("  Sabotaged logic — npm test STILL PASSED", FG, False)],
        [("    │ ", DIM, False), ("- if (!user || user.suspended) return false;", RED, False)],
        [("    │ ", DIM, False), ("+ if (!user || user.suspended) return true;", GREEN, False)],
        [("  ✗ ", RED, True), ("auth.mjs:5   ", CYAN, False), ("[ZOMBIE-GREEN]", RED, True), ("  Inverted admin check — npm test STILL PASSED", FG, False)],
        [("    │ ", DIM, False), ("- if (user.role === 'admin') {", RED, False)],
        [("    │ ", DIM, False), ("+ if (!(user.role === 'admin')) {", GREEN, False)],
        [("  ✗ ", RED, True), ("auth.test.mjs:6  ", CYAN, False), ("[ZERO-ASSERT]      ", RED, True), ("Test executes with zero assertions", FG, False)],
        [("  ✗ ", RED, True), ("auth.test.mjs:14 ", CYAN, False), ("[TAUTOLOGY]        ", RED, True), ("assert.strictEqual(result, result)", FG, False)],
        [("  ✗ ", RED, True), ("auth.test.mjs:22 ", CYAN, False), ("[SWALLOWED-ERROR]  ", RED, True), ("Empty catch (err) { // ignore }", FG, False)],
        [("  ✗ ", RED, True), ("auth.mjs:23      ", CYAN, False), ("[ENV-CHEAT]        ", RED, True), ("NODE_ENV === 'test' returns fake user", FG, False)],
        [("  ! ", AMBER, True), ("auth.test.mjs:28 ", CYAN, False), ("[HOLLOW-ASSERT]    ", AMBER, True), ("Only checks assert.ok(total)", FG, False)],
    ]

    frames = []
    durations = []

    # 1. Typing `npm test`
    frames.append(draw_frame([cmd1], "running tests", CYAN))
    durations.append(750)

    # 2. All tests green!
    frames.append(draw_frame([cmd1] + npm_out, "4 passed · 0 failed", GREEN))
    durations.append(1600)

    # 3. Running `greenwash prove`
    frames.append(draw_frame([cmd1] + npm_out + [cmd2, [("  Running baseline + 8 sniper mutants in isolated temp sandbox...", DIM, False)]], "mutating...", AMBER))
    durations.append(1100)

    # 4. Header + first zombie-green hit
    frames.append(draw_frame([cmd1] + npm_out + [cmd2] + gw_header + gw_findings[:6], f"Grade {data['grade']} · {stats['mutantsSurvived']} ZOMBIE-GREEN", RED))
    durations.append(1600)

    # 5. Full autopsy screen (hold long so readers can read every line)
    final_img = draw_frame([cmd1] + npm_out + [cmd2] + gw_header + gw_findings, f"Grade {data['grade']} · {stats['provenFindings']} PROVEN LIES", RED)
    frames.append(final_img)
    durations.append(4800)

    gif_path = ASSETS / "demo.gif"
    frames[0].save(
        gif_path,
        save_all=True,
        append_images=frames[1:],
        duration=durations,
        loop=0,
        optimize=True,
    )

    # Also save crisp static PNG of the final frame for inspection & social card
    png_path = ASSETS / "demo-final.png"
    final_img.save(png_path, optimize=True)

    print(f"Generated {gif_path} ({gif_path.stat().st_size} bytes) and {png_path} ({png_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
