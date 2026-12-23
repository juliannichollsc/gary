#!/usr/bin/env python3
# GARY — boot animations (owner request 2026-12-23): 4 STYLES of the same husky (original 16-bit · chibi · pixel isotipo ·
# flat geometric) × 5 SCENES each = 20 loops; the Intro screen plays ONE at random per launch (src/intro-gifs.json).
# The husky is the brand and keeps the isotipo colors (black, white, tan, golden eyes) + the brand amber; scenes tell
# what GARY does: play, fetch offers, sniff the boards, check the alert mailbox, say hello.
# Deterministic, no assets besides public/isotipo-clean.png: `python3 scripts/make-intro-gifs.py` (requires Pillow).
# Pixel styles → GIF (hard transparency, crisp ×4); flat geometric → APNG (smooth alpha edges on any palette's bg).
import importlib.util, json, math, os, random
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, ".."))
OUT = os.path.join(REPO, "public", "intro")
MANIFEST = os.path.join(REPO, "src", "intro-gifs.json")
spec = importlib.util.spec_from_file_location("mlg", os.path.join(HERE, "make-loading-gif.py"))
M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)

C = dict(M.PAL)
C.update({"C": (250, 246, 238), "c": (206, 196, 182), "V": (121, 194, 122), "R": (225, 126, 103),
          "M": (130, 138, 152), "m": (86, 92, 106), "K": (24, 24, 22), "k": (46, 46, 42)})
LW, LH, SCALE = 120, 80, 4                      # logical pixel canvas → 480×320

FONT = {
 "A": [".XXX.","X...X","XXXXX","X...X","X...X"], "C": [".XXXX","X....","X....","X....",".XXXX"],
 "D": ["XXXX.","X...X","X...X","X...X","XXXX."], "E": ["XXXXX","X....","XXXX.","X....","XXXXX"],
 "F": ["XXXXX","X....","XXXX.","X....","X...."], "G": [".XXXX","X....","X..XX","X...X",".XXX."],
 "H": ["X...X","X...X","XXXXX","X...X","X...X"], "I": ["XXX",".X.",".X.",".X.","XXX"],
 "L": ["X....","X....","X....","X....","XXXXX"], "M": ["X...X","XX.XX","X.X.X","X...X","X...X"],
 "N": ["X...X","XX..X","X.X.X","X..XX","X...X"], "O": [".XXX.","X...X","X...X","X...X",".XXX."],
 "P": ["XXXX.","X...X","XXXX.","X....","X...."], "R": ["XXXX.","X...X","XXXX.","X..X.","X...X"],
 "S": [".XXXX","X....",".XXX.","....X","XXXX."], "T": ["XXXXX","..X..","..X..","..X..","..X.."],
 "U": ["X...X","X...X","X...X","X...X",".XXX."], "Y": ["X...X",".X.X.","..X..","..X..","..X.."],
 "0": [".XXX.","X..XX","X.X.X","XX..X",".XXX."], "1": [".X.","XX.",".X.",".X.","XXX"],
 "2": ["XXXX.","....X",".XXX.","X....","XXXXX"], "3": ["XXXX.","....X",".XXX.","....X","XXXX."],
 "4": ["X..X.","X..X.","XXXXX","...X.","...X."], "5": ["XXXXX","X....","XXXX.","....X","XXXX."],
 "6": [".XXX.","X....","XXXX.","X...X",".XXX."], ".": [".",".",".",".","X"], " ": ["..","..","..","..",".."], "!": ["X","X","X",".","X"],
}

# ── RGBA pixel helpers (logical canvas) ──────────────────────────────────────────────────────────────────────
def canvas(w=LW, h=LH): return Image.new("RGBA", (w, h), (0, 0, 0, 0))
def rgba(k, a=255): return C[k] + (a,)
def outline(layer, col="O"):
    """1-px dark outline around every opaque pixel of `layer` (in place) — the 16-bit look."""
    src = layer.copy(); sp = src.load(); lp = layer.load(); w, h = layer.size
    for y in range(h):
        for x in range(w):
            if sp[x, y][3] == 0 and any(0 <= x + dx < w and 0 <= y + dy < h and sp[x + dx, y + dy][3] > 0
                                        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                lp[x, y] = rgba(col)
    return layer
def stack(base, layer, outlined=True):
    if outlined: outline(layer)
    base.alpha_composite(layer); return base
def tw(s, k=1): return (sum(len(FONT[ch][0]) + 1 for ch in s) - 1) * k
def ptext(img, s, x, y, col="A", k=1, outlined=True):
    L = canvas(*img.size); p = L.load()
    for ch in s:
        g = FONT[ch]
        for gy, row in enumerate(g):
            for gx, px in enumerate(row):
                if px == "X":
                    for a in range(k):
                        for b in range(k):
                            if 0 <= x + gx * k + a < img.size[0] and 0 <= y + gy * k + b < img.size[1]: p[x + gx * k + a, y + gy * k + b] = rgba(col)
        x += (len(g[0]) + 1) * k
    stack(img, L, outlined)
def rect(d, x, y, w, h, k): d.rectangle([x, y, x + w - 1, y + h - 1], fill=rgba(k))
def card(img, x, y, tag="A"):
    L = canvas(*img.size); d = ImageDraw.Draw(L)
    rect(d, x, y, 15, 11, "C"); rect(d, x + 2, y + 2, 4, 2, tag); rect(d, x + 2, y + 5, 10, 1, "c"); rect(d, x + 2, y + 7, 7, 1, "c")
    stack(img, L)
def pin(img, x, y, pop):
    L = canvas(*img.size); d = ImageDraw.Draw(L); r = 3 if pop else 2
    d.ellipse([x - r, y - r, x + r, y + r], fill=rgba("A")); d.line([(x, y + r), (x, y + r + 2)], fill=rgba("A")); d.point([(x, y + r + 3)], fill=rgba("a"))
    d.point([(x, y)], fill=rgba("W")); d.point([(x - 1, y - 1)], fill=rgba("L")); stack(img, L)
def envelope(img, x, y):
    L = canvas(*img.size); d = ImageDraw.Draw(L); rect(d, x, y, 13, 9, "C")
    for k in range(7): d.point([(x + k, y + min(k, 4)), (x + 12 - k, y + min(k, 4))], fill=rgba("c"))
    d.point([(x + 6, y + 4)], fill=rgba("A")); stack(img, L)
def mailbox(img, x, y, ground, flag_up):
    L = canvas(*img.size); d = ImageDraw.Draw(L)
    rect(d, x + 9, y + 14, 3, ground - (y + 14), "m"); rect(d, x, y, 22, 14, "M"); rect(d, x, y + 11, 22, 3, "m"); rect(d, x + 3, y + 4, 12, 2, "O")
    if flag_up: rect(d, x + 20, y - 8, 2, 10, "a"); rect(d, x + 22, y - 8, 5, 4, "A")
    else: rect(d, x + 20, y + 2, 8, 2, "a"); rect(d, x + 26, y + 2, 2, 5, "A")
    stack(img, L)
def ball(img, cx, cy, squash):
    L = canvas(*img.size); d = ImageDraw.Draw(L); rx, ry = 4 + squash, 4 - squash
    d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=rgba("A"))
    d.ellipse([cx, cy, cx + rx, cy + ry], fill=rgba("a")); d.ellipse([cx - rx + 1, cy - ry + 1, cx - rx + 3, cy - ry + 3], fill=rgba("L"))
    stack(img, L)
def sparkle(img, x, y, k):
    p = img.load()
    for dd in range(0, 2 + k):
        for dx, dy in ((dd, 0), (-dd, 0), (0, dd), (0, -dd)):
            if 0 <= x + dx < img.size[0] and 0 <= y + dy < img.size[1]: p[x + dx, y + dy] = rgba("W" if dd < 2 else "L")
def ground_line(img, gy, scroll=0):
    p = img.load()
    for x in range(img.size[0]):
        p[x, gy] = rgba("G"); k = (x + scroll) % 32
        if k in (3, 4, 19): p[x, gy + 2] = rgba("g")
        if k == 26: p[x, gy + 3] = rgba("g")
def shadow(img, cx, w, gy):
    p = img.load()
    for x in range(cx - w, cx + w + 1):
        if 0 <= x < img.size[0]: p[x, gy + 1] = rgba("g")
def radar(img, ox, oy, i, reach=118, speed=2):
    p = img.load()
    for k in range(3):
        r = (i * speed + k * 40) % reach
        if r < 6: continue
        for a in range(-45, 46, 3):
            x = round(ox + r * math.cos(math.radians(a))); y = round(oy + r * math.sin(math.radians(a)) * 0.8)
            if 0 <= x < img.size[0] and 0 <= y < img.size[1]: p[x, y] = rgba("A" if r < 50 else ("a" if r < 85 else "g"))
def ease(t): return 1 - (1 - t) ** 3

# ── style 1 · ORIGINAL 16-bit husky (the current boot sprite) ───────────────────────────────────────────────
GY = M.GROUND
def orig_dog(img, x, i, look, blink=False):
    shadow(img, x + 18, 20, GY)
    L = canvas(); p = L.load()
    for (px, py), c in M.sprite_layer(x, GY - M.SPRITE_H + 1, i, look, blink).items():
        if 0 <= px < LW and 0 <= py < LH: p[px, py] = rgba(c)
    stack(img, L)
def o_pelota(i, N=48):                       # the current loop, unchanged
    img = canvas(); p = img.load(); f = M.render(i)
    for y in range(LH):
        for x in range(LW):
            if f[y][x]: p[x, y] = rgba(M.KEYS[f[y][x]])
    return img
def o_ofertas(i, N=56):
    img = canvas(); ground_line(img, GY); lands = [6, 18, 30]; got = 0
    for k, t0 in enumerate(lands):
        if i < t0: continue
        pr = min(1, (i - t0) / 10); ex, ey = 62 + k * 3, GY - 12 - k * 4
        card(img, round(132 + (ex - 132) * ease(pr)), round(8 + (ey - 8) * pr - math.sin(math.pi * pr) * 14), "V" if k == 1 else "A")
        if pr >= 1: got += 1
        if 0 <= i - t0 - 10 < 3: sparkle(img, ex + 14, ey - 2, i - t0 - 10)
    fly = any(t0 <= i < t0 + 10 for t0 in lands)
    orig_dog(img, 4, i * (2 if fly else 1), 1 if fly or got else 0, blink=i in (50, 51))
    lab = "1 OFERTA" if got == 1 else f"{got} OFERTAS"; ptext(img, lab, (LW - tw(lab)) // 2 + 22, GY + 7)
    return img
PINS = [(70, 30), (96, 18), (84, 46), (108, 38), (64, 52), (102, 56)]
def o_olfatea(i, N=52):
    img = canvas(); ground_line(img, GY); nose = (22, GY - M.SPRITE_H + 27); radar(img, *nose, i)
    found = 0
    for px, py in PINS:
        dd = math.hypot(px - nose[0], (py - nose[1]) / 0.8)
        if i * 2 >= dd or i >= 40: pin(img, px, py, 0 <= i * 2 - dd < 6); found += 1
    orig_dog(img, 4, i, 1, blink=i in (46, 47))
    lab = f"{found} PISTAS" if found != 1 else "1 PISTA"; ptext(img, lab, (LW - tw(lab)) // 2 + 22, GY + 7)
    return img
def o_alertas(i, N=52):
    img = canvas(); ground_line(img, GY); mx, my = 86, GY - 30; drops = [4, 17, 30]
    inside = sum(1 for t in drops if i >= t + 12); mailbox(img, mx, my, GY, inside > 0)
    for t0 in drops:
        pr = (i - t0) / 12
        if 0 <= pr < 1: envelope(img, round(40 + (mx + 4 - 40) * pr), round(-10 + (my + 6) * pr - math.sin(math.pi * pr) * 10))
        if 0 <= i - t0 - 12 < 3: sparkle(img, mx + 10, my - 4, i - t0 - 12)
    orig_dog(img, 4, i, 1 if any(0 <= i - t < 12 for t in drops) else 0, blink=i in (46, 47))
    lab = "1 ALERTA" if inside == 1 else f"{inside} ALERTAS"; ptext(img, lab, (LW - tw(lab)) // 2 + 22, GY + 7)
    return img
def o_hola(i, N=48):
    img = canvas(); ground_line(img, GY); word = "GARY"; n = max(0, min(4, (i - 4) // 5))
    if n: ptext(img, word[:n], 50 + (68 - tw(word, 2)) // 2, 18, "A", k=2)
    if i >= 26: ptext(img, "LISTO!", 50 + (68 - tw("LISTO!")) // 2, 36, "W")
    for j, (sx, sy) in enumerate(((54, 12), (112, 16), (108, 44), (58, 46))):
        if i >= 24 and (i // 3 + j) % 4 == 0: sparkle(img, sx, sy, 1)
    orig_dog(img, 4, i * 2, 1 if i < 30 else 0, blink=(i // 6) % 4 == 3 and i > 30)
    return img

# ── style 2 · CHIBI husky (big head, big golden eyes) ───────────────────────────────────────────────────────
CGY = 70                                       # chibi ground line
def chibi(i, look=0.0, blink=False, tongue=None, hop=None):
    im = canvas(64, 70); d = ImageDraw.Draw(im)
    hop = round(abs(math.sin(2 * math.pi * i / 20)) * 3) if hop is None else hop
    y0 = 5 - hop; twitch = 1 if (i % 40) in range(26, 30) else 0
    wag = math.sin(2 * math.pi * i / 10) * 0.5; tx, ty = 46, 50 + y0
    d.line([(tx, ty), (tx + 6, ty - 6 + round(wag * 4)), (tx + 5, ty - 12 + round(wag * 6))], fill=rgba("B"), width=4)
    d.ellipse([tx + 2, ty - 15 + round(wag * 6), tx + 8, ty - 9 + round(wag * 6)], fill=rgba("W"))
    d.rounded_rectangle([18, 40 + y0, 46, 60 + y0], 7, fill=rgba("B")); d.ellipse([24, 40 + y0, 40, 58 + y0], fill=rgba("W"))
    for px in (20, 28, 36, 42): d.ellipse([px - 3, 56 + y0, px + 3, 61 + y0], fill=rgba("W"))
    d.polygon([(11, 22 + y0), (15 - twitch, 2 + y0), (27, 12 + y0)], fill=rgba("B")); d.polygon([(53, 22 + y0), (49 + twitch, 2 + y0), (37, 12 + y0)], fill=rgba("B"))
    d.polygon([(15, 18 + y0), (16 - twitch, 7 + y0), (23, 13 + y0)], fill=rgba("H")); d.polygon([(49, 18 + y0), (48 + twitch, 7 + y0), (41, 13 + y0)], fill=rgba("H"))
    d.ellipse([10, 8 + y0, 54, 48 + y0], fill=rgba("B")); d.ellipse([13, 22 + y0, 51, 47 + y0], fill=rgba("T"))
    d.polygon([(32, 10 + y0), (29, 26 + y0), (35, 26 + y0)], fill=rgba("W")); d.ellipse([22, 30 + y0, 42, 46 + y0], fill=rgba("W"))
    lk = round(look * 1.4)
    for ex in (22, 42):
        if blink: d.line([(ex - 4, 29 + y0), (ex + 4, 29 + y0)], fill=rgba("O"), width=2)
        else:
            d.ellipse([ex - 5, 24 + y0, ex + 5, 34 + y0], fill=rgba("O")); d.ellipse([ex - 4, 25 + y0, ex + 4, 33 + y0], fill=rgba("Y"))
            d.ellipse([ex - 2 + lk, 27 + y0, ex + 2 + lk, 32 + y0], fill=rgba("N")); d.point([(ex - 1 + lk, 28 + y0)], fill=rgba("W"))
    d.ellipse([28, 33 + y0, 36, 38 + y0], fill=rgba("N")); d.line([(32, 38 + y0), (32, 41 + y0)], fill=rgba("O"))
    d.arc([25, 37 + y0, 32, 44 + y0], 20, 160, fill=rgba("O")); d.arc([32, 37 + y0, 39, 44 + y0], 20, 160, fill=rgba("O"))
    if (tongue if tongue is not None else (i // 10) % 2): d.ellipse([30, 41 + y0, 34, 46 + y0], fill=rgba("P"))
    return outline(im)
def chibi_on(img, i, **kw):
    shadow(img, 32, 16, CGY); img.alpha_composite(chibi(i, **kw), (0, CGY - 66))
def c_pelota(i, N=48):
    img = canvas(); ground_line(img, CGY); bx = 92 + round(18 * math.sin(2 * math.pi * i / N)); ph = (i % 12) / 12
    hgt = abs(math.sin(math.pi * ph)) * 22; sq = 1 if ph == 0 else 0; by = CGY - 5 - round(hgt) + sq
    shadow(img, bx, 3 if hgt < 8 else 2, CGY); ball(img, bx, by, sq)
    chibi_on(img, i, look=(bx - 92) / 18); return img
def c_ofertas(i, N=56):
    img = canvas(); ground_line(img, CGY); lands = [6, 18, 30]; got = 0
    for k, t0 in enumerate(lands):
        if i < t0: continue
        pr = min(1, (i - t0) / 10); ex, ey = 74 + k * 3, CGY - 12 - k * 4
        card(img, round(132 + (ex - 132) * ease(pr)), round(6 + (ey - 6) * pr - math.sin(math.pi * pr) * 12), "V" if k == 1 else "A")
        if pr >= 1: got += 1
        if 0 <= i - t0 - 10 < 3: sparkle(img, ex + 14, ey - 2, i - t0 - 10)
    chibi_on(img, i, look=1 if any(t0 <= i < t0 + 10 for t0 in lands) else 0.3, tongue=got >= 3)
    lab = f"{got}"; ptext(img, lab, 108, 8, "A", k=2); return img
def c_olfatea(i, N=52):
    img = canvas(); ground_line(img, CGY); radar(img, 40, 40, i); found = 0
    for px, py in [(74, 20), (100, 12), (88, 40), (110, 30), (70, 52), (104, 54)]:
        dd = math.hypot(px - 40, (py - 40) / 0.8)
        if i * 2 >= dd or i >= 40: pin(img, px, py, 0 <= i * 2 - dd < 6); found += 1
    chibi_on(img, i, look=1, tongue=False); return img
def c_alertas(i, N=52):
    img = canvas(); ground_line(img, CGY); mx, my = 90, CGY - 30; drops = [4, 17, 30]
    inside = sum(1 for t in drops if i >= t + 12); mailbox(img, mx, my, CGY, inside > 0)
    for t0 in drops:
        pr = (i - t0) / 12
        if 0 <= pr < 1: envelope(img, round(60 + (mx + 4 - 60) * pr), round(-10 + (my + 6) * pr - math.sin(math.pi * pr) * 8))
        if 0 <= i - t0 - 12 < 3: sparkle(img, mx + 10, my - 4, i - t0 - 12)
    chibi_on(img, i, look=1 if any(0 <= i - t < 12 for t in drops) else 0); return img
def c_hola(i, N=48):
    img = canvas(); ground_line(img, CGY); n = max(0, min(4, (i - 4) // 5))
    if n: ptext(img, "GARY"[:n], 66 + (52 - tw("GARY", 2)) // 2, 22, "A", k=2)
    for j, (sx, sy) in enumerate(((70, 12), (114, 16), (110, 46), (72, 50))):
        if i >= 22 and (i // 3 + j) % 4 == 0: sparkle(img, sx, sy, 1)
    chibi_on(img, i, look=0, blink=i >= 30 and (i // 4) % 3 == 0, tongue=i >= 24, hop=round(abs(math.sin(2 * math.pi * i / 12)) * 4))
    return img

# ── style 3 · ISOTIPO in pixels (the real logo, quantized to the sprite palette) ────────────────────────────
def iso_pixels(size=46):
    src = Image.open(os.path.join(REPO, "public", "isotipo-clean.png")).convert("RGBA").resize((size, size), Image.LANCZOS)
    cand = {k: C[k] for k in ("O", "B", "T", "W", "Y", "N", "t", "w")}; px = {}
    for y in range(size):
        for x in range(size):
            r, g, b, a = src.getpixel((x, y))
            if a < 120: continue
            if r > 238 and g > 238 and b > 238: px[(x, y)] = "bg"; continue
            px[(x, y)] = min(cand, key=lambda c: sum((u - v) ** 2 for u, v in zip(cand[c], (r, g, b))))
    stack_ = [(x, y) for x in range(size) for y in (0, size - 1)] + [(x, y) for y in range(size) for x in (0, size - 1)]; seen = set()
    while stack_:
        q = stack_.pop()
        if q in seen or px.get(q) != "bg": continue
        seen.add(q); px.pop(q); x, y = q; stack_ += [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
    return {q: ("W" if c == "bg" else c) for q, c in px.items()}
ISO = None
IS = 46
def iso_origin(): return (LW - IS) // 2, 6
def iso_put(img, x, y, c, i, blink_frames):
    if c == "Y" and i in blink_frames: c = "O"
    if 0 <= x < LW and 0 <= y < LH: img.load()[x, y] = rgba(c)
def iso_caption(img, i, t0):
    n = max(0, min(4, (i - t0) // 3))
    if n: ptext(img, "GARY"[:n], (LW - tw("GARY")) // 2, 58)
BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
def i_tramado(i, N=48):
    img = canvas(); ox, oy = iso_origin(); lvl = min(16, i); sh = i - 18
    for (x, y), c in ISO.items():
        if BAYER[y % 4][x % 4] >= lvl: continue
        if 0 <= sh < 26 and abs((x + y) - sh * 3) <= 1 and c not in ("O", "N"): c = "W" if c != "W" else "L"
        iso_put(img, ox + x, oy + y, c, i, (38, 39))
    iso_caption(img, i, 20); return img
def i_escaneo(i, N=48):
    img = canvas(); ox, oy = iso_origin(); line_y = min(IS + 2, i * 2)
    for (x, y), c in ISO.items():
        if y < line_y: iso_put(img, ox + x, oy + y, c, i, (38, 39))
    if line_y <= IS:
        for x in range(ox - 4, ox + IS + 4):
            if 0 <= x < LW: img.load()[x, oy + line_y] = rgba("A"); img.load()[x, max(0, oy + line_y - 1)] = rgba("L")
    iso_caption(img, i, 26); return img
def i_mosaico(i, N=48):
    img = canvas(); ox, oy = iso_origin(); steps = [12, 8, 6, 4, 3, 2, 1]; b = steps[min(len(steps) - 1, i // 4)]
    for by in range(0, IS, b):
        for bx in range(0, IS, b):
            cells = [ISO.get((x, y)) for y in range(by, min(IS, by + b)) for x in range(bx, min(IS, bx + b))]
            cells = [c for c in cells if c]
            if len(cells) * 2 < b * b: continue
            c = max(set(cells), key=cells.count)
            for y in range(by, min(IS, by + b)):
                for x in range(bx, min(IS, bx + b)):
                    if b == 1:
                        cc = ISO.get((x, y))
                        if cc: iso_put(img, ox + x, oy + y, cc, i, (38, 39))
                    else: iso_put(img, ox + x, oy + y, c, i, ())
    iso_caption(img, i, 28); return img
TILE_OFF = None
def i_piezas(i, N=48):
    global TILE_OFF
    img = canvas(); ox, oy = iso_origin(); T = 6; rnd = random.Random(7)
    if TILE_OFF is None:
        TILE_OFF = {(tx, ty): (rnd.randint(-70, 70), rnd.randint(-50, 50), rnd.randint(0, 14)) for ty in range(0, IS, T) for tx in range(0, IS, T)}
    for (tx, ty), (dx, dy, delay) in TILE_OFF.items():
        pr = max(0, min(1, (i - delay) / 12)); e = ease(pr)
        if pr <= 0: continue
        sx, sy = round(dx * (1 - e)), round(dy * (1 - e))
        for y in range(ty, min(IS, ty + T)):
            for x in range(tx, min(IS, tx + T)):
                c = ISO.get((x, y))
                if c: iso_put(img, ox + x + sx, oy + y + sy, c, i, (40, 41))
    iso_caption(img, i, 28); return img
def i_radar(i, N=48):
    img = canvas(); ox, oy = iso_origin(); cx, cy = ox + IS / 2, oy + IS / 2; ang = (i / 28) * 2 * math.pi - math.pi / 2
    for (x, y), c in ISO.items():
        a = math.atan2(oy + y - cy, ox + x - cx)
        if i >= 28 or ((a + math.pi / 2) % (2 * math.pi)) <= ((ang + math.pi / 2) % (2 * math.pi)) or i * 1.0 / 28 >= 1:
            iso_put(img, ox + x, oy + y, c, i, (40, 41))
    if i < 28:
        p = img.load()
        for r in range(0, 34):
            x = round(cx + r * math.cos(ang)); y = round(cy + r * math.sin(ang))
            if 0 <= x < LW and 0 <= y < LH: p[x, y] = rgba("A")
    for k, (px, py) in enumerate([(18, 18), (100, 14), (14, 50), (104, 48)]):
        if i >= 8 + k * 6: pin(img, px, py, i - (8 + k * 6) < 3)
    iso_caption(img, i, 30); return img

# ── style 4 · FLAT GEOMETRIC (vector facets, smooth, APNG) ──────────────────────────────────────────────────
GW, GH, SS = 480, 320, 2
def rot(pts, ang, cx, cy):
    s, c = math.sin(ang), math.cos(ang)
    return [(cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c) for x, y in pts]
def geo_head(d, i, tilt=0.0, blink=False, twitch=0, offs=None, scale=1.0, look=0, cx=240, cy=156):
    """The husky face as flat facets. `offs` = per-facet (dx, dy, visible) for the assembly scene."""
    def P(pts, key):
        dx, dy, vis = (offs or {}).get(key, (0, 0, True))
        if not vis: return None
        q = [((x - 128) * scale + cx + dx, (y - 136) * scale + cy + dy) for x, y in pts]
        return [(x * SS, y * SS) for x, y in rot(q, tilt, cx, cy)]
    def poly(pts, key, col):
        q = P(pts, key)
        if q: d.polygon(q, fill=C[col] + (255,))
    poly([(52, 118), (70 - twitch, 30), (110, 82)], "earL", "B"); poly([(204, 118), (186 + twitch, 30), (146, 82)], "earR", "B")
    poly([(70, 104), (74 - twitch, 52), (98, 84)], "earL", "H"); poly([(186, 104), (182 + twitch, 52), (158, 84)], "earR", "H")
    poly([(48, 120), (90, 72), (128, 64), (166, 72), (208, 120), (196, 170), (128, 214), (60, 170)], "cap", "B")
    poly([(56, 132), (100, 116), (128, 124), (156, 116), (200, 132), (190, 170), (128, 212), (66, 170)], "mask", "T")
    poly([(66, 168), (128, 212), (190, 168), (176, 192), (128, 222), (80, 192)], "chin", "t")
    poly([(128, 66), (138, 120), (128, 128), (118, 120)], "blaze", "W")
    poly([(100, 150), (118, 124), (138, 124), (156, 150), (148, 186), (128, 200), (108, 186)], "muzzle", "W")
    for ex in (96, 160):
        if blink:
            q = P([(ex - 14, 128), (ex + 14, 128)], "eyes")
            if q: d.line(q, fill=C["O"] + (255,), width=round(5 * SS * scale))
        else:
            poly([(ex - 16, 128), (ex, 116), (ex + 16, 128), (ex, 138)], "eyes", "Y")
            q = P([(ex - 5 + look * 4, 122), (ex + 5 + look * 4, 134)], "eyes")
            if q: d.ellipse([min(q[0][0], q[1][0]), min(q[0][1], q[1][1]), max(q[0][0], q[1][0]), max(q[0][1], q[1][1])], fill=C["N"] + (255,))
            q = P([(ex - 3 + look * 4, 123), (ex + look * 4, 126)], "eyes")
            if q: d.ellipse([min(q[0][0], q[1][0]), min(q[0][1], q[1][1]), max(q[0][0], q[1][0]), max(q[0][1], q[1][1])], fill=C["W"] + (255,))
    poly([(116, 162), (140, 162), (136, 172), (128, 176), (120, 172)], "nose", "N")
    q = P([(112, 186), (120, 190), (128, 184), (136, 190), (144, 186)], "nose")
    if q: d.line(q, fill=C["O"] + (255,), width=round(3 * SS * scale), joint="curve")
def geo_canvas(): im = Image.new("RGBA", (GW * SS, GH * SS), (0, 0, 0, 0)); return im, ImageDraw.Draw(im)
def geo_done(im): return im.resize((GW, GH), Image.LANCZOS)
def g_facetas(i, N=40):
    im, d = geo_canvas(); keys = ["earL", "earR", "cap", "mask", "chin", "blaze", "muzzle", "eyes", "nose"]
    offs = {}
    for k, key in enumerate(keys):
        pr = max(0, min(1, (i - k * 2) / 12)); e = ease(pr); ang = k * 2.4
        offs[key] = (math.cos(ang) * 260 * (1 - e), math.sin(ang) * 180 * (1 - e), pr > 0)
    geo_head(d, i, blink=i in (34, 35), offs=offs); return geo_done(im)
def g_mirada(i, N=40):
    im, d = geo_canvas(); geo_head(d, i, tilt=math.radians(math.sin(2 * math.pi * i / N) * 5), blink=(i % 20) in (8, 9),
                                   twitch=8 if (i % 20) in range(14, 17) else 0, look=math.sin(2 * math.pi * i / N)); return geo_done(im)
def g_orejas(i, N=40):
    im, d = geo_canvas(); pr = min(1, i / 14); s = 1 + 0.12 * math.sin(pr * math.pi * 2.5) * (1 - pr) if i < 14 else 1.0
    s = s * (0.2 + 0.8 * ease(pr)); tw_ = round(10 * math.sin(i * 0.9)) if 14 <= i < 26 else 0
    geo_head(d, i, scale=s, twitch=tw_, blink=i in (32, 33)); return geo_done(im)
def g_ofertas(i, N=48):
    im, d = geo_canvas(); geo_head(d, i, look=math.cos(2 * math.pi * i / N), blink=i in (40, 41))
    for k in range(3):
        a = 2 * math.pi * (i / N + k / 3); x = 240 + math.cos(a) * 170; y = 156 + math.sin(a) * 70
        if math.sin(a) < -0.2: continue      # behind the head
        w, h = 42, 30
        d.rounded_rectangle([(x - w / 2) * SS, (y - h / 2) * SS, (x + w / 2) * SS, (y + h / 2) * SS], 4 * SS, fill=C["C"] + (255,))
        d.rectangle([(x - 15) * SS, (y - 9) * SS, (x - 5) * SS, (y - 5) * SS], fill=C["A" if k != 1 else "V"] + (255,))
        d.rectangle([(x - 15) * SS, (y - 1) * SS, (x + 14) * SS, (y + 1) * SS], fill=C["c"] + (255,))
        d.rectangle([(x - 15) * SS, (y + 5) * SS, (x + 6) * SS, (y + 7) * SS], fill=C["c"] + (255,))
    return geo_done(im)
def g_pulso(i, N=40):
    im, d = geo_canvas()
    for k in range(3):
        r = ((i * 6 + k * 80) % 240) + 60; a = max(0, 1 - (r - 60) / 240)
        d.ellipse([(240 - r) * SS, (156 - r * 0.62) * SS, (240 + r) * SS, (156 + r * 0.62) * SS], outline=C["A"] + (round(200 * a),), width=3 * SS)
    for k, (px, py) in enumerate([(70, 70), (410, 90), (90, 250), (390, 240)]):
        if i >= 6 + k * 6:
            pop = 1.25 if i - (6 + k * 6) < 3 else 1.0; r = 9 * pop
            d.ellipse([(px - r) * SS, (py - r) * SS, (px + r) * SS, (py + r) * SS], fill=C["A"] + (255,))
            d.polygon([((px - r * 0.7) * SS, (py + r * 0.5) * SS), ((px + r * 0.7) * SS, (py + r * 0.5) * SS), (px * SS, (py + r * 2) * SS)], fill=C["A"] + (255,))
            d.ellipse([(px - 3) * SS, (py - 3) * SS, (px + 3) * SS, (py + 3) * SS], fill=C["W"] + (255,))
    geo_head(d, i, blink=i in (30, 31), scale=1 + 0.02 * math.sin(i * 0.6)); return geo_done(im)

# ── writers ─────────────────────────────────────────────────────────────────────────────────────────────────
def save_gif(frames, path, delay):
    cols = {}
    for f in frames:
        for c in f.getdata():
            if c[3] >= 128: cols.setdefault(c[:3], len(cols) + 1)
    assert len(cols) < 255, f"{path}: {len(cols)} colors"
    pal = [255, 0, 255]
    for c in sorted(cols, key=cols.get): pal += list(c)
    imgs = []
    for f in frames:
        p = Image.new("P", f.size); p.putpalette(pal + [0] * (768 - len(pal)))
        p.putdata([cols[c[:3]] if c[3] >= 128 else 0 for c in f.getdata()])
        imgs.append(p.resize((f.size[0] * SCALE, f.size[1] * SCALE), Image.NEAREST))
    imgs[0].save(path, save_all=True, append_images=imgs[1:], duration=delay, loop=0, transparency=0, disposal=2, optimize=False)
def save_apng(frames, path, delay):
    frames[0].save(path, save_all=True, append_images=frames[1:], duration=delay, loop=0, disposal=0, blend=0, format="PNG")

SCENES = [
    ("original", "pelota", o_pelota, 48, 70), ("original", "ofertas", o_ofertas, 56, 60), ("original", "olfatea", o_olfatea, 52, 65),
    ("original", "alertas", o_alertas, 52, 65), ("original", "hola", o_hola, 48, 70),
    ("chibi", "pelota", c_pelota, 48, 70), ("chibi", "ofertas", c_ofertas, 56, 60), ("chibi", "olfatea", c_olfatea, 52, 65),
    ("chibi", "alertas", c_alertas, 52, 65), ("chibi", "hola", c_hola, 48, 70),
    ("isotipo", "tramado", i_tramado, 48, 70), ("isotipo", "escaneo", i_escaneo, 48, 70), ("isotipo", "mosaico", i_mosaico, 48, 70),
    ("isotipo", "piezas", i_piezas, 48, 70), ("isotipo", "radar", i_radar, 48, 70),
    ("geometrico", "facetas", g_facetas, 40, 80), ("geometrico", "mirada", g_mirada, 40, 80), ("geometrico", "orejas", g_orejas, 40, 80),
    ("geometrico", "ofertas", g_ofertas, 48, 70), ("geometrico", "pulso", g_pulso, 40, 80),
]

def main():
    global ISO
    ISO = iso_pixels(IS)
    os.makedirs(OUT, exist_ok=True)
    manifest = []
    for style, scene, fn, n, delay in SCENES:
        frames = [fn(i, n) for i in range(n)]
        smooth = style == "geometrico"
        name = f"{style}-{scene}.{'png' if smooth else 'gif'}"
        (save_apng if smooth else save_gif)(frames, os.path.join(OUT, name), delay)
        manifest.append({"style": style, "scene": scene, "src": f"/intro/{name}", "ms": n * delay, "smooth": smooth})
        print(f"wrote public/intro/{name}  {n} frames · {n * delay / 1000:.1f}s")
    with open(MANIFEST, "w") as fh: json.dump(manifest, fh, indent=1, ensure_ascii=False); fh.write("\n")
    print("wrote", os.path.relpath(MANIFEST, REPO))

if __name__ == "__main__":
    main()
