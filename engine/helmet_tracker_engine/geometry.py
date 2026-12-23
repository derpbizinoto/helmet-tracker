"""Matemática da transformação de similaridade (translação + rotação + escala uniforme).

Convenção: coordenadas de imagem (x para a direita, y para BAIXO). Com y para baixo, a
matriz [[cos, -sin], [sin, cos]] com ângulo positivo gira no sentido HORÁRIO na tela —
o mesmo sentido positivo da Rotação do Premiere (confirmado na Fase 0).
"""

import math

import numpy as np

IDENTITY = np.array([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0]])


def similarity(scale, angle_deg, tx, ty):
    a = math.radians(angle_deg)
    c, s = scale * math.cos(a), scale * math.sin(a)
    return np.array([[c, -s, tx], [s, c, ty]])


def decompose(m):
    """(escala, ângulo em graus no intervalo (-180, 180]) de uma matriz 2×3 de similaridade."""
    a, b = float(m[0, 0]), float(m[1, 0])
    return math.hypot(a, b), math.degrees(math.atan2(b, a))


def unwrap(angle, previous):
    """Escolhe angle + k·360 mais próximo de previous (sem saltos de 360°)."""
    while angle - previous > 180.0:
        angle -= 360.0
    while angle - previous < -180.0:
        angle += 360.0
    return angle


def apply(m, pts):
    pts = np.asarray(pts, dtype=np.float64).reshape(-1, 2)
    return pts @ m[:, :2].T + m[:, 2]


def invert(m):
    a = m[:, :2]
    inv = np.linalg.inv(a)
    return np.hstack([inv, -inv @ m[:, 2:3]])


def region_corners(region):
    """Cantos do retângulo da região (com o ângulo opcional, horário, em torno do centro)."""
    cx = region["x"] + region["width"] / 2.0
    cy = region["y"] + region["height"] / 2.0
    hw, hh = region["width"] / 2.0, region["height"] / 2.0
    local = np.array([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]])
    rot = similarity(1.0, region.get("angle", 0.0), cx, cy)
    return apply(rot, local)


def region_center(region):
    return np.array([region["x"] + region["width"] / 2.0, region["y"] + region["height"] / 2.0])


def visible_fraction(corners, width, height, samples=12):
    """Fração aproximada do quadrilátero que está dentro do quadro (amostragem em grade)."""
    p0, p1, p3 = corners[0], corners[1], corners[3]
    u = np.linspace(0.0, 1.0, samples)
    uu, vv = np.meshgrid(u, u)
    pts = p0 + uu.reshape(-1, 1) * (p1 - p0) + vv.reshape(-1, 1) * (p3 - p0)
    inside = (pts[:, 0] >= 0) & (pts[:, 0] < width) & (pts[:, 1] >= 0) & (pts[:, 1] < height)
    return float(inside.mean())
