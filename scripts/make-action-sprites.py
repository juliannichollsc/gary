#!/usr/bin/env python3
# GARY — husky ACTION sprites for the chat's event cards (owner choice 2026-12-23: OPTIONAL, Ajustes → "Husky en los
# avisos"; default = the plain icons). One small loop per state, same 16-bit husky + isotipo colors as the boot loops:
#   busca (sniff + radar) · tria (cards into ✓/✗) · pregunta (head tilt + ?) · pausa (asleep, z) · listo (happy, sparkles)
#   · envias (Send button with a lock — the last click is the user's).
# `python3 scripts/make-action-sprites.py` → public/sprites/<name>.gif (loop) + <name>.png (still, for reduced motion).
import importlib.util, math, os
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, "..", "public", "sprites"))
spec = importlib.util.spec_from_file_location("mlg", os.path.join(HERE, "make-loading-gif.py"))
M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)
M.PAL.update({"C": (250, 246, 238), "c": (206, 196, 182), "V": (121, 194, 122), "R": (225, 126, 103),
              "M": (130, 138, 152), "m": (86, 92, 106)})
M.KEYS = list(M.PAL); M.IDX = {k: i for i, k in enumerate(M.KEYS)}
GLYPHS = {"?": ["XXX.", "...X", ".XX.", "....", ".X.."], "Z": ["XXXXX", "...X.", "..X..", ".X...", "XXXXX"],
          "E": ["XXXXX", "X....", "XXXX.", "X....", "XXXXX"], "N": ["X...X", "XX..X", "X.X.X", "X..XX", "X...X"],
          "V": ["X...X", "X...X", "X...X", ".X.X.", "..X.."]}
T, N, SCALE = 64, 32, 3

def frame(): return [[0] * M.W for _ in range(M.H)]
def paint(f, layer, outline=True):
    if outline: M.outline(f, layer)
    for (x, y), c in layer.items(): M.put(f, x, y, c)
def rect(layer, x0, y0, w, h, c):
    for y in range(y0, y0 + h):
        for x in range(x0, x0 + w): layer[(x, y)] = c
def text(f, s, x, y, c, outline=True):
    pts = {}
    for ch in s:
        for gy, row in enumerate(GLYPHS[ch]):
            for gx, px in enumerate(row):
                if px == "X": pts[(x + gx, y + gy)] = c
        x += len(GLYPHS[ch][0]) + 1
    paint(f, pts, outline)
def head(x0, y0, look=0, blink=False, tilt=0.0, bob=0):
    rows = [list(r) for r in M.HEAD_GRID]
    for ex, lids in zip(M.EYE_X, M.EYE_LIDS):
        eye = M.EYE_BLINK if blink else [lids[0], M.LOOK[look][0], M.LOOK[look][1], lids[3]]
        for dy, er in enumerate(eye):
            for dx, c in enumerate(er):
                if c != ".": rows[M.EYE_ROW + dy][ex + dx] = c
    layer = {}
    for y, row in enumerate(rows):
        sh = round((y - len(rows) / 2) * tilt)
        for x, c in enumerate(row):
            if c != ".": layer[(x0 + x + sh, y0 + y + bob)] = c
    return layer
def card(x, y, tag):
    L = {}; rect(L, x, y, 15, 11, "C"); rect(L, x + 2, y + 2, 4, 2, tag); rect(L, x + 2, y + 5, 10, 1, "c"); rect(L, x + 2, y + 7, 7, 1, "c")
    return L
def sparkle(f, x, y, k):
    for d in range(1, 2 + k):
        for dx, dy in ((d, 0), (-d, 0), (0, d), (0, -d)): M.put(f, x + dx, y + dy, "L" if d > 1 else "W")
    M.put(f, x, y, "W")

def tile(kind, i):
    f = frame(); hx, hy = 4, 18
    if kind == "busca":
        paint(f, head(hx - 2, hy, 1, bob=(i // 4) % 2))
        for r in (((i * 2) % 24) + 4, ((i * 2 + 12) % 24) + 4):
            for a in range(-40, 41, 8):
                M.put(f, 36 + round(r * math.cos(math.radians(a))), hy + 26 + round(r * math.sin(math.radians(a)) * 0.8), "A")
    elif kind == "tria":
        paint(f, head(hx - 4, hy, 1 if (i // 8) % 2 else -1))
        good = (i // 8) % 2 == 0; p = (i % 8) / 8
        paint(f, card(40 + (6 if good else -2), 8 + round(p * 34), "V" if good else "R"))
        bins = {}; rect(bins, 36, 54, 10, 3, "R"); rect(bins, 49, 54, 10, 3, "V"); paint(f, bins)
    elif kind == "pregunta":
        paint(f, head(hx, hy, 0, tilt=0.12 if (i // 8) % 2 else -0.12))
        text(f, "?", 48, 8 + (1 if (i // 4) % 2 else 0), "A")
    elif kind == "pausa":
        paint(f, head(hx, hy + 2, 0, blink=True))
        for j in range(2):
            zz = (i + j * 16) % 32
            text(f, "Z", 44 + zz // 6, 18 - zz // 3, "L" if j else "A")
    elif kind == "listo":
        paint(f, head(hx, hy, 0, blink=(i // 4) % 4 == 0, bob=(i // 2) % 2))
        for j, (sx, sy) in enumerate(((8, 10), (52, 14), (50, 44))):
            if (i // 4 + j) % 3 == 0: sparkle(f, sx, sy, 1)
    else:  # envias
        paint(f, head(hx - 6, hy, 1))
        btn = {}; rect(btn, 34, 40, 26, 11, "A"); paint(f, btn)
        text(f, "ENV", 38, 43, "O", outline=False)
        lk = {}; rect(lk, 52, 32, 7, 6, "M")
        for y in range(27, 33): lk[(53, y)] = "m"; lk[(57, y)] = "m"
        lk[(54, 27)] = "m"; lk[(55, 26)] = "m"; lk[(56, 27)] = "m"
        if (i // 6) % 2: lk[(55, 34)] = "O"
        paint(f, lk)
    return f

def main():
    M.W, M.H = T, T
    os.makedirs(OUT, exist_ok=True)
    for kind in ("busca", "tria", "pregunta", "pausa", "listo", "envias"):
        frames = [tile(kind, i) for i in range(N)]
        xs = [x for f in frames for y, row in enumerate(f) for x, c in enumerate(row) if c]
        ys = [y for f in frames for y, row in enumerate(f) for x, c in enumerate(row) if c]
        side = max(max(xs) - min(xs), max(ys) - min(ys)) + 1
        cx, cy = (min(xs) + max(xs)) // 2, (min(ys) + max(ys)) // 2
        x0, y0 = cx - side // 2, cy - side // 2
        pal = []
        for k in M.KEYS: pal += M.PAL[k]
        imgs = []
        for f in frames:
            img = Image.new("P", (side, side), 0); img.putpalette(pal + [0] * (768 - len(pal)))
            img.putdata([f[y][x] if 0 <= y < T and 0 <= x < T else 0 for y in range(y0, y0 + side) for x in range(x0, x0 + side)])
            imgs.append(img.resize((side * SCALE, side * SCALE), Image.NEAREST))
        imgs[0].save(os.path.join(OUT, f"{kind}.gif"), save_all=True, append_images=imgs[1:], duration=90, loop=0, transparency=0, disposal=2, optimize=False)
        imgs[0].save(os.path.join(OUT, f"{kind}.png"), transparency=0)
        print(f"wrote public/sprites/{kind}.gif + .png  ({side * SCALE}px)")

if __name__ == "__main__":
    main()
