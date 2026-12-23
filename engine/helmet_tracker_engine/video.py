"""Leitura do vídeo SEMPRE em sequência (o seek do OpenCV pode errar o frame).

- forward: pula até o startFrame com grab() e lê frame a frame até o endFrame.
- backward: lê o trecho para a frente, guarda os frames (em tons de cinza) num arquivo
  temporário mapeado em memória e devolve do último para o primeiro.
Os frames saem sempre em tons de cinza (uint8, H×W).
"""

import logging
import os
import uuid

import cv2
import numpy as np

from .errors import Cancelled, EngineError
from .platform_paths import default_temp_dir, short_path

log = logging.getLogger("engine.video")


def open_capture(path):
    if not os.path.isfile(path):
        raise EngineError("video_open", f"vídeo não encontrado: {path}")
    cap = cv2.VideoCapture(path, cv2.CAP_FFMPEG)
    if cap.isOpened():
        return cap
    cap.release()
    alt = short_path(path)
    if alt:
        log.debug("abrindo pelo nome curto: %s", alt)
        cap = cv2.VideoCapture(alt, cv2.CAP_FFMPEG)
        if cap.isOpened():
            return cap
        cap.release()
    raise EngineError("video_open", f"o OpenCV não conseguiu abrir o vídeo: {path}")


def basic_meta(cap):
    return {
        "width": int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)),
        "height": int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)),
        "fps": float(cap.get(cv2.CAP_PROP_FPS)),
    }


def probe(path, cancel=None):
    """Tamanho, fps e quantidade EXATA de frames (contados lendo o vídeo inteiro)."""
    cap = open_capture(path)
    try:
        meta = basic_meta(cap)
        n = 0
        while cap.grab():
            n += 1
            if cancel is not None and n % 100 == 0 and cancel.is_set():
                raise Cancelled()
        meta["frameCount"] = n
        return meta
    finally:
        cap.release()


def _gray(frame):
    if frame.ndim == 2:
        return frame
    return cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)


def _read_forward(cap, first, last, cancel):
    """Gera (índice, cinza) de first a last (incluídos), lendo em sequência desde o frame 0."""
    for i in range(first):
        if not cap.grab():
            raise EngineError("frame_range", f"o vídeo acaba antes do frame {first} (tem {i} frames)")
        if cancel is not None and i % 200 == 0 and cancel.is_set():
            raise Cancelled()
    for i in range(first, last + 1):
        ok, frame = cap.read()
        if not ok or frame is None:
            raise EngineError("frame_range", f"o vídeo acaba antes do frame {last} (tem {i} frames)")
        yield i, _gray(frame)


class FrameSource:
    """Itera os frames do job na ordem do tracking."""

    def __init__(self, path, start, end, direction, temp_dir=None, cancel=None):
        self.path = path
        self.start = start
        self.end = end
        self.direction = direction
        self.temp_dir = temp_dir or default_temp_dir()
        self.cancel = cancel
        self.cap = open_capture(path)
        self.meta = basic_meta(self.cap)
        self._buffer_file = None

    @property
    def total(self):
        return abs(self.end - self.start) + 1

    def __iter__(self):
        if self.direction == "forward":
            yield from _read_forward(self.cap, self.start, self.end, self.cancel)
            return
        # backward: guarda o trecho [end, start] e devolve ao contrário
        first, last = self.end, self.start
        n = last - first + 1
        h, w = self.meta["height"], self.meta["width"]
        os.makedirs(self.temp_dir, exist_ok=True)
        self._buffer_file = os.path.join(self.temp_dir, f"frames-{uuid.uuid4().hex}.u8")
        log.debug("backward: %d frames de %dx%d em %s", n, w, h, self._buffer_file)
        buf = np.memmap(self._buffer_file, dtype=np.uint8, mode="w+", shape=(n, h, w))
        try:
            for i, g in _read_forward(self.cap, first, last, self.cancel):
                if g.shape != (h, w):
                    raise EngineError("internal", f"frame {i} com tamanho {g.shape}, esperado {(h, w)}")
                buf[i - first] = g
                if self.cancel is not None and self.cancel.is_set():
                    raise Cancelled()
            for k in range(n - 1, -1, -1):
                yield first + k, np.array(buf[k])
        finally:
            del buf

    def close(self):
        self.cap.release()
        if self._buffer_file and os.path.exists(self._buffer_file):
            try:
                os.remove(self._buffer_file)
            except OSError as e:
                log.warning("não consegui apagar %s: %s", self._buffer_file, e)


def save_preview(path, gray_or_bgr, max_width):
    """JPEG reduzido. imencode + open: cv2.imwrite falha em caminhos com acento no Windows."""
    h, w = gray_or_bgr.shape[:2]
    if w > max_width:
        size = (int(max_width), max(1, int(round(h * max_width / w))))
        gray_or_bgr = cv2.resize(gray_or_bgr, size, interpolation=cv2.INTER_AREA)
    ok, data = cv2.imencode(".jpg", gray_or_bgr, [cv2.IMWRITE_JPEG_QUALITY, 85])
    if not ok:
        raise EngineError("internal", "não consegui gerar a imagem do frame")
    with open(path, "wb") as f:
        f.write(data.tobytes())


def extract(path, out_dir, max_width=1280, on_progress=None, cancel=None):
    """Grava TODOS os frames, em sequência, como f000000.jpg, f000001.jpg…

    Assim a tela mostra sempre o frame exato: o <video> do painel não garante isso. Devolve o
    mesmo que o probe (a contagem é a dos frames realmente lidos).
    """
    if max_width < 16:
        raise EngineError("bad_job", "--max-width precisa ser pelo menos 16")
    os.makedirs(out_dir, exist_ok=True)
    cap = open_capture(path)
    try:
        meta = basic_meta(cap)
        expected = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        n = 0
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            save_preview(os.path.join(out_dir, f"f{n:06d}.jpg"), frame, max_width)
            n += 1
            if cancel is not None and cancel.is_set():
                raise Cancelled()
            if on_progress:
                on_progress(n, max(expected, n))
        if n == 0:
            raise EngineError("video_open", "o vídeo não tem nenhum frame")
        meta["frameCount"] = n
        return meta
    finally:
        cap.release()
