"""Vídeos sintéticos com movimento CONHECIDO, para medir o erro do motor.

O alvo é um quadrado texturizado que anda, gira (positivo = horário, como no Premiere) e cresce
sobre um fundo texturizado parado. Os vídeos são gravados sem perda (FFV1), para a compressão não
entrar na conta.
"""

import math
import os

import cv2
import numpy as np


def texture(h, w, seed, contrast=1.0):
    rng = np.random.default_rng(seed)
    img = rng.normal(128, 60, (h, w)).astype(np.float32)
    img = cv2.GaussianBlur(img, (0, 0), 1.6)
    for _ in range(max(4, (h * w) // 2500)):
        x, y = int(rng.integers(0, w)), int(rng.integers(0, h))
        r = int(rng.integers(3, max(4, min(h, w) // 10)))
        color = float(rng.integers(0, 256))
        if rng.random() < 0.5:
            cv2.circle(img, (x, y), r, color, -1)
        else:
            cv2.rectangle(img, (x - r, y - r), (x + r, y + r), color, -1)
    img = cv2.GaussianBlur(img, (0, 0), 0.8)
    img = 128 + (img - 128) * contrast
    return np.clip(img, 0, 255).astype(np.uint8)


def flat(h, w, value):
    return np.full((h, w), value, np.uint8)


def matrix(cx, cy, scale, angle_deg, size):
    """Leva o canto do alvo (u, v) para a imagem: centro em (cx, cy), escala, giro horário."""
    a = math.radians(angle_deg)
    c, s = scale * math.cos(a), scale * math.sin(a)
    h = size / 2.0
    return np.array([[c, -s, cx - (c * h - s * h)], [s, c, cy - (s * h + c * h)]])


def render(bg, tgt, cx, cy, scale, angle, occluder=None):
    h, w = bg.shape
    m = matrix(cx, cy, scale, angle, tgt.shape[0])
    warped = cv2.warpAffine(tgt, m, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
    mask = cv2.warpAffine(np.full(tgt.shape, 255, np.uint8), m, (w, h), flags=cv2.INTER_LINEAR)
    alpha = mask.astype(np.float32) / 255.0
    out = bg.astype(np.float32) * (1 - alpha) + warped.astype(np.float32) * alpha
    if occluder is not None:
        x0, y0, x1, y1, value = occluder
        out[max(0, y0):max(0, y1), max(0, x0):max(0, x1)] = value
    return np.clip(out + 0.5, 0, 255).astype(np.uint8)


def write_video(path, frames, fps=24.0):
    h, w = frames[0].shape
    # grava num nome ASCII e renomeia: o caminho final pode ter acentos
    tmp = os.path.join(os.path.dirname(path), "_tmp_write.avi")
    vw = cv2.VideoWriter(tmp, cv2.VideoWriter_fourcc(*"FFV1"), fps, (w, h), True)
    if not vw.isOpened():
        raise RuntimeError("FFV1 indisponível no OpenCV")
    for f in frames:
        vw.write(cv2.cvtColor(f, cv2.COLOR_GRAY2BGR))
    vw.release()
    os.replace(tmp, path)


def lerp(a, b, t):
    return a + (b - a) * t


def scenario(kind, n=150, width=1280, height=720, size=200):
    """Devolve (frames, verdade) — verdade[i] = (cx, cy, escala, rotação) ou None (alvo ausente)."""
    bg = texture(height, width, seed=11, contrast=0.8)
    tgt = texture(size, size, seed=7)
    if kind == "smooth":
        bg = flat(height, width, 90)
        tgt = flat(size, size, 170)
    frames, truth = [], []
    for i in range(n):
        t = i / (n - 1)
        occ = None
        if kind in ("planar", "smooth"):
            cx = lerp(420, 860, t) + 30 * math.sin(2 * math.pi * t)
            cy = lerp(390, 330, t) + 20 * math.sin(4 * math.pi * t)
            sc, ang = lerp(1.0, 1.6, t), lerp(0.0, 60.0, t)
        elif kind == "translate_scale":
            cx, cy = lerp(400, 860, t), lerp(360, 380, t)
            sc, ang = lerp(1.0, 1.3, t), 0.0
        elif kind == "occlusion":
            cx, cy, sc, ang = lerp(420, 700, t), 360.0, 1.0, lerp(0, 20, t)
            # bloco liso que entra pela esquerda e cobre o alvo inteiro a partir de ~60% do vídeo
            edge = int(lerp(-200, 1100, min(1.0, t / 0.6)))
            occ = (edge - 600, 100, edge, 620, 40)
        elif kind == "exit":
            cx, cy, sc, ang = lerp(640, 1500, t), 360.0, 1.0, lerp(0, 15, t)
        else:
            raise ValueError(kind)
        frames.append(render(bg, tgt, cx, cy, sc, ang, occ))
        truth.append((cx, cy, sc, ang))
    return frames, truth


def start_region(truth_i, size=200, inset=0.9):
    """Região do job no frame da verdade dada: quadrado (girado) um pouco menor que o alvo."""
    cx, cy, sc, ang = truth_i
    side = size * sc * inset
    return {"x": cx - side / 2, "y": cy - side / 2, "width": side, "height": side, "angle": ang}
