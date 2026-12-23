"""Os dois modos de tracking.

affine (principal): pontos (goodFeaturesToTrack) seguidos com Lucas-Kanade, checagem de ida e
volta, e uma transformação de similaridade estimada com RANSAC. Cada ponto guarda a sua posição
de REFERÊNCIA (no frame inicial); a transformação de cada frame é estimada direto da referência
para o frame atual, em vez de somar passo a passo — assim o erro não acumula.

csrt (alternativo): o rastreador CSRT do OpenCV. Só posição e escala; rotação fica None.
"""

import logging
import math

import cv2
import numpy as np

from . import geometry as geo

log = logging.getLogger("engine.tracker")

LK_PARAMS = dict(
    winSize=(21, 21),
    maxLevel=3,
    criteria=(cv2.TERM_CRITERIA_COUNT | cv2.TERM_CRITERIA_EPS, 30, 0.01),
)


class Lost(Exception):
    def __init__(self, reason, confidence=0.0):
        super().__init__(reason)
        self.reason = reason
        self.confidence = confidence


def frame_entry(frame, x, y, scale, rotation, confidence, status):
    def r(v, n):
        return None if v is None else round(float(v), n)

    return {
        "frame": frame,
        "x": r(x, 4),
        "y": r(y, 4),
        "scale": r(scale, 6),
        "rotation": r(rotation, 4),
        "confidence": r(confidence, 4),
        "status": status,
    }


class AffineTracker:
    def __init__(self, params, region, anchor, initial, width, height):
        self.p = params
        self.region = region
        self.initial = initial
        self.width = width
        self.height = height
        self.ref_corners = geo.region_corners(region)
        self.ref_anchor = np.array([anchor["x"], anchor["y"]])
        self.T = geo.IDENTITY.copy()
        self.angle = 0.0
        self.scale = 1.0
        self.prev = None
        self.pts = None   # posições no frame atual (N×2 float32)
        self.refs = None  # posições de referência no frame inicial (N×2 float64)
        self.target_count = 0

    # ---------- detecção ----------

    def _detect(self, gray, corners, exclude=None):
        mask = np.zeros(gray.shape, np.uint8)
        cv2.fillConvexPoly(mask, np.round(corners).astype(np.int32), 255)
        if exclude is not None:
            for x, y in exclude:
                cv2.circle(mask, (int(round(x)), int(round(y))), int(self.p["minDistance"]), 0, -1)
        found = cv2.goodFeaturesToTrack(
            gray,
            maxCorners=int(self.p["maxCorners"]),
            qualityLevel=float(self.p["qualityLevel"]),
            minDistance=float(self.p["minDistance"]),
            mask=mask,
            blockSize=7,
        )
        if found is None:
            return np.zeros((0, 2), np.float32)
        return found.reshape(-1, 2).astype(np.float32)

    def start(self, frame_index, gray):
        pts = self._detect(gray, self.ref_corners)
        if len(pts) < self.p["minStartPoints"]:
            raise Lost("no_features", 0.0)
        self.pts = pts
        self.refs = pts.astype(np.float64)
        self.target_count = len(pts)
        self.prev = gray
        log.debug("frame %d: %d pontos iniciais", frame_index, len(pts))
        return frame_entry(frame_index, self.ref_anchor[0], self.ref_anchor[1],
                           self.initial["scale"], self.initial["rotation"], 1.0, "start")

    # ---------- um frame ----------

    def step(self, frame_index, gray):
        p = self.p
        p0 = self.pts.reshape(-1, 1, 2)
        p1, st1, _ = cv2.calcOpticalFlowPyrLK(self.prev, gray, p0, None, **LK_PARAMS)
        if p1 is None:
            raise Lost("few_points", 0.0)
        back, st2, _ = cv2.calcOpticalFlowPyrLK(gray, self.prev, p1, None, **LK_PARAMS)
        p1 = p1.reshape(-1, 2)
        back = back.reshape(-1, 2)
        fb = np.linalg.norm(back - self.pts, axis=1)
        inside = (p1[:, 0] >= 0) & (p1[:, 0] < self.width) & (p1[:, 1] >= 0) & (p1[:, 1] < self.height)
        good = (st1.ravel() == 1) & (st2.ravel() == 1) & (fb <= p["fbMaxError"]) & inside
        n_good = int(good.sum())
        if n_good < p["minInliers"]:
            raise Lost("few_points", self._conf(n_good, n_good, len(self.pts)))

        refs_g = self.refs[good]
        cur_g = p1[good]
        m, inl = cv2.estimateAffinePartial2D(
            refs_g, cur_g.astype(np.float64), method=cv2.RANSAC,
            ransacReprojThreshold=float(p["ransacThreshold"]), maxIters=2000,
            confidence=0.995, refineIters=10,
        )
        if m is None or inl is None:
            raise Lost("model", 0.0)
        inl = inl.ravel().astype(bool)
        n_in = int(inl.sum())
        conf = self._conf(n_in, n_good, len(self.pts))
        if n_in < p["minInliers"]:
            raise Lost("few_points", conf)

        scale, angle = geo.decompose(m)
        angle = geo.unwrap(angle, self.angle)
        if abs(scale / self.scale - 1.0) > p["maxScaleStep"] or abs(angle - self.angle) > p["maxRotationStep"]:
            raise Lost("jump", conf)
        if conf < p["minConfidence"]:
            raise Lost("low_confidence", conf)
        corners = geo.apply(m, self.ref_corners)
        if geo.visible_fraction(corners, self.width, self.height) < p["minVisible"]:
            raise Lost("out_of_frame", conf)

        # aceita o frame
        self.T = m
        self.scale = scale
        self.angle = angle
        self.pts = cur_g[inl].astype(np.float32)
        self.refs = refs_g[inl]
        self.prev = gray
        self._replenish(gray, corners)

        cx, cy = geo.apply(m, self.ref_anchor)[0]
        return frame_entry(frame_index, cx, cy, self.initial["scale"] * scale,
                           self.initial["rotation"] + angle, conf, "tracked")

    def _conf(self, n_in, n_good, n_before):
        if n_good <= 0:
            return 0.0
        ratio = n_in / n_good
        coverage = min(1.0, n_in / float(self.p["fullConfidencePoints"]))
        return ratio * coverage

    def _replenish(self, gray, corners):
        if len(self.pts) >= self.p["replenishBelow"] * self.target_count:
            return
        new = self._detect(gray, corners, exclude=self.pts)
        if not len(new):
            return
        room = int(self.p["maxCorners"]) - len(self.pts)
        new = new[:max(0, room)]
        refs = geo.apply(geo.invert(self.T), new)
        self.pts = np.vstack([self.pts, new]).astype(np.float32)
        self.refs = np.vstack([self.refs, refs])
        log.debug("repôs %d pontos (total %d)", len(new), len(self.pts))


def _create_csrt():
    if hasattr(cv2, "TrackerCSRT_create"):
        return cv2.TrackerCSRT_create()
    return cv2.legacy.TrackerCSRT_create()


class CsrtTracker:
    """Modo alternativo: só posição e escala. A confiança é a correlação (NCC) entre o recorte
    atual e o do frame inicial."""

    PATCH = 48

    def __init__(self, params, region, anchor, initial, width, height):
        self.p = params
        self.region = region
        self.anchor = anchor
        self.initial = initial
        self.width = width
        self.height = height
        self.tracker = None
        self.w0 = region["width"]
        # distância do centro da região até o ponto seguido (cresce junto com o alvo)
        self.dx = anchor["x"] - (region["x"] + region["width"] / 2.0)
        self.dy = anchor["y"] - (region["y"] + region["height"] / 2.0)
        self.template = None

    def _patch(self, gray, box):
        x, y, w, h = box
        x0, y0 = int(round(max(0, x))), int(round(max(0, y)))
        x1, y1 = int(round(min(self.width, x + w))), int(round(min(self.height, y + h)))
        if x1 - x0 < 4 or y1 - y0 < 4:
            return None
        crop = gray[y0:y1, x0:x1]
        return cv2.resize(crop, (self.PATCH, self.PATCH), interpolation=cv2.INTER_AREA)

    def start(self, frame_index, gray):
        r = self.region
        box = (int(round(r["x"])), int(round(r["y"])), int(round(r["width"])), int(round(r["height"])))
        self.template = self._patch(gray, box)
        if self.template is None or float(self.template.std()) < 2.0:
            raise Lost("no_features", 0.0)
        self.tracker = _create_csrt()
        self.tracker.init(cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR), box)
        return frame_entry(frame_index, self.anchor["x"], self.anchor["y"],
                           self.initial["scale"], None, 1.0, "start")

    def step(self, frame_index, gray):
        ok, box = self.tracker.update(cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR))
        if not ok:
            raise Lost("csrt_failed", 0.0)
        x, y, w, h = [float(v) for v in box]
        cx, cy = x + w / 2.0, y + h / 2.0
        if not (0 <= cx < self.width and 0 <= cy < self.height):
            raise Lost("out_of_frame", 0.0)
        patch = self._patch(gray, (x, y, w, h))
        if patch is None:
            raise Lost("out_of_frame", 0.0)
        ncc = float(cv2.matchTemplate(patch, self.template, cv2.TM_CCOEFF_NORMED)[0, 0])
        conf = max(0.0, min(1.0, ncc))
        if not math.isfinite(conf) or conf < self.p["csrtMinConfidence"]:
            raise Lost("low_confidence", conf if math.isfinite(conf) else 0.0)
        k = w / self.w0
        return frame_entry(frame_index, cx + self.dx * k, cy + self.dy * k, self.initial["scale"] * k, None, conf, "tracked")


def make_tracker(mode, params, region, anchor, initial, width, height):
    cls = AffineTracker if mode == "affine" else CsrtTracker
    return cls(params, region, anchor, initial, width, height)
