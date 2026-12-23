"""Ferramenta de DESENVOLVIMENTO: vídeos com o número do frame gravado na imagem.

Servem para conferir, no Premiere, se o primeiro e o último frame exportados são mesmo os da
timeline (Fase 2). Um vídeo por fps: 23,976, 29,97 e 60. Precisa do ffmpeg instalado.

Uso:  python tools/make_test_videos.py <pasta de saída>
"""

import math
import os
import subprocess
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tests"))
import synth  # noqa: E402

RATES = [("23,976", "24000/1001"), ("29,97", "30000/1001"), ("60", "60")]
W, H, SECONDS = 1920, 1080, 8


def label(img, text, y, size, thick):
    (tw, _), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, size, thick)
    org = ((W - tw) // 2, y)
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, size, (0, 0, 0), thick * 3, cv2.LINE_AA)
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, size, (255, 255, 255), thick, cv2.LINE_AA)


def make(path, name, rate):
    num, den = (rate.split("/") + ["1"])[:2]
    n = int(round(SECONDS * int(num) / int(den)))
    bg = cv2.cvtColor(synth.texture(H, W, seed=3, contrast=0.35), cv2.COLOR_GRAY2BGR)
    target = synth.texture(260, 260, seed=7)
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{W}x{H}",
           "-r", rate, "-i", "-", "-c:v", "libx264", "-crf", "16", "-preset", "veryfast",
           "-pix_fmt", "yuv420p", path]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for i in range(n):
        t = i / (n - 1)
        img = bg.copy()
        m = synth.matrix(500 + 900 * t, 760 + 60 * math.sin(6 * t), 1 + 0.4 * t, 40 * t, 260)
        cv2.warpAffine(cv2.cvtColor(target, cv2.COLOR_GRAY2BGR), m, (W, H), dst=img,
                       borderMode=cv2.BORDER_TRANSPARENT)
        label(img, f"FRAME {i:04d}", 330, 6.0, 14)
        label(img, f"{name} fps - o primeiro e 0000, o ultimo e {n - 1:04d}", 450, 1.6, 4)
        proc.stdin.write(img.astype(np.uint8).tobytes())
    proc.stdin.close()
    if proc.wait() != 0:
        raise SystemExit(f"o ffmpeg falhou em {path}")
    print(f"{path}: {n} frames")


if __name__ == "__main__":
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    for name, rate in RATES:
        make(os.path.join(out, f"numerado {name} fps.mp4"), name, rate)
