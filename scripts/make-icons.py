#!/usr/bin/env python3
"""Generates every notalexa icon from the brand logo: assets/icons/notalexa.png

Outputs
  build/icon.icns                    macOS app icon (Dock, Finder, Launchpad, .dmg)
  assets/icons/icon.png              1024 px app icon (README, docs)
  assets/icons/trayTemplate.png      menu-bar icon 22 px  (template: black + alpha,
  assets/icons/trayTemplate@2x.png   menu-bar icon 44 px   macOS tints it for light/dark)
  src/assets/logo.png                full logo for the Settings window
  src/assets/logo-ring.png           ring-only mark for small places (notch, sidebar)

Usage:  python3 scripts/make-icons.py      (needs Pillow:  pip3 install pillow)
The generated files are committed, so building the app does not require Pillow.
"""
import math
import os
import subprocess
import shutil
import sys

try:
    from PIL import Image, ImageChops, ImageDraw, ImageFilter
except ImportError:
    sys.exit("Pillow is required:  pip3 install pillow")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "icons", "notalexa.png")


def p(*parts):
    return os.path.join(ROOT, *parts)


logo = Image.open(SRC).convert("RGBA")

# 1) Crop to the logo (transparent background) with a little breathing room.
bbox = logo.getchannel("A").point(lambda a: 255 if a > 40 else 0).getbbox()
x0, y0, x1, y1 = bbox
size = max(x1 - x0, y1 - y0)
cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
pad = int(size * 0.04)
half = size / 2 + pad
square = logo.crop((int(cx - half), int(cy - half), int(cx + half), int(cy + half)))
S = square.size[0]

# 2) Ring-only version: drop everything inside the circle (the "not alexa" text).
ring = square.copy()
alpha = ring.getchannel("A")
mask = Image.new("L", ring.size, 0)
r_inner = S / 2 - pad - size * 0.055      # just inside the ring stroke
ImageDraw.Draw(mask).ellipse((S / 2 - r_inner, S / 2 - r_inner, S / 2 + r_inner, S / 2 + r_inner), fill=255)
ring.putalpha(ImageChops.subtract(alpha, mask))

os.makedirs(p("src", "assets"), exist_ok=True)
square.resize((512, 512), Image.LANCZOS).save(p("src", "assets", "logo.png"), optimize=True)
ring.resize((128, 128), Image.LANCZOS).save(p("src", "assets", "logo-ring.png"), optimize=True)

# 3) macOS app icon: white squircle (Big Sur grid: 824 px body on a 1024 canvas) + logo + soft shadow.
def app_icon(px=1024):
    canvas = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    body = int(px * 824 / 1024)
    off = (px - body) // 2
    radius = int(body * 0.225)
    shadow = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle((off, off + px * 0.012, off + body, off + body + px * 0.012), radius, fill=(0, 0, 0, 70))
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(px * 0.012)))
    ImageDraw.Draw(canvas).rounded_rectangle((off, off, off + body, off + body), radius, fill=(255, 255, 255, 255))
    inner = int(body * 0.86)
    art = square.resize((inner, inner), Image.LANCZOS)
    canvas.alpha_composite(art, (off + (body - inner) // 2, off + (body - inner) // 2))
    return canvas

icon = app_icon(1024)
icon.save(p("assets", "icons", "icon.png"), optimize=True)

iconset = p("build", "icon.iconset")
shutil.rmtree(iconset, ignore_errors=True)
os.makedirs(iconset)
for s in (16, 32, 128, 256, 512):
    icon.resize((s, s), Image.LANCZOS).save(os.path.join(iconset, f"icon_{s}x{s}.png"))
    icon.resize((s * 2, s * 2), Image.LANCZOS).save(os.path.join(iconset, f"icon_{s}x{s}@2x.png"))
subprocess.run(["iconutil", "-c", "icns", iconset, "-o", p("build", "icon.icns")], check=True)

# 4) Menu-bar template icon: the ring + arrow as a black silhouette.
#    The stroke is thickened first so it stays crisp at 22 px.
def tray(px):
    a = ring.getchannel("A").point(lambda v: 255 if v > 90 else 0)
    a = a.filter(ImageFilter.MaxFilter(int(S * 0.045) | 1))   # thicken stroke
    art = int(px * 0.86)
    a = a.resize((art, art), Image.LANCZOS)
    out = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    black = Image.new("RGBA", (art, art), (0, 0, 0, 255))
    black.putalpha(a)
    out.alpha_composite(black, ((px - art) // 2, (px - art) // 2))
    return out

tray(22).save(p("assets", "icons", "trayTemplate.png"))
tray(44).save(p("assets", "icons", "trayTemplate@2x.png"))

print("icons written from assets/icons/notalexa.png")
