"""Ferramenta de DESENVOLVIMENTO (não vai na extensão): testa o motor num vídeo de verdade.

Rastreia um quadrado no CENTRO do primeiro frame e grava um vídeo de conferência com o
quadrado rastreado, a trajetória e a confiança desenhados por cima. O vídeo original não é
alterado; tudo é gravado em %TEMP%\\Helmet Tracker - teste do motor.

Uso:  python tools/preview_overlay.py [vídeo] [frames] [modo]
Sem vídeo (ou com um caminho que não existe), pede para soltar o vídeo na janela.
"""

import json
import os
import signal
import subprocess
import sys
import tempfile
import time

import cv2
import numpy as np

ENGINE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ENGINE_DIR)
from helmet_tracker_engine import geometry as geo  # noqa: E402
from helmet_tracker_engine.errors import EngineError  # noqa: E402
from helmet_tracker_engine.video import open_capture, probe  # noqa: E402


def clean_path(text):
    """Caminho como o terminal o cola ao soltar um arquivo: com ou sem aspas, ou com "& " antes."""
    text = text.strip()
    if text.startswith("& "):
        text = text[2:].strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'":
        text = text[1:-1]
    return text


def ask_video(given):
    """Usa o vídeo recebido; se faltar ou não existir, pede na janela até receber um que exista."""
    path = clean_path(given)
    while not os.path.isfile(path):
        if path:
            print(f"Não encontrei este arquivo: {path}\n")
        print("Arraste o vídeo para DENTRO desta janela e aperte Enter")
        print("(ou só aperte Enter, sem nada, para sair):")
        try:
            path = clean_path(input("> "))
        except EOFError:
            path = ""
        if not path:
            return None
    return path


def show(line):
    ev = json.loads(line)
    if ev["event"] == "progress":
        print(f"\r  frame {ev['frame']}  ({ev['done']}/{ev['total']})  confiança {ev['confidence']:.2f}   ", end="")
    else:
        print("\n  " + json.dumps(ev, ensure_ascii=False))


def main():
    video = ask_video(sys.argv[1] if len(sys.argv) > 1 else "")
    if video is None:
        print("Nenhum vídeo escolhido.")
        return 2
    want = int(sys.argv[2]) if len(sys.argv) > 2 else 150
    mode = sys.argv[3] if len(sys.argv) > 3 else "affine"

    out_dir = os.path.join(tempfile.gettempdir(), "Helmet Tracker - teste do motor")
    os.makedirs(out_dir, exist_ok=True)

    print(f"Vídeo: {video}")
    info = probe(video)
    print(f"  {info['width']}x{info['height']} · {info['fps']:.3f} fps · {info['frameCount']} frames (contados)")
    last = min(info["frameCount"], want) - 1
    side = info["height"] * 0.2
    region = {"x": info["width"] / 2 - side / 2, "y": info["height"] / 2 - side / 2, "width": side, "height": side}

    stamp = time.strftime("%Y%m%d-%H%M%S")
    result_path = os.path.join(out_dir, f"resultado-{stamp}.json")
    job = {"schemaVersion": 1, "video": video, "startFrame": 0, "endFrame": last,
           "direction": "forward", "region": region, "mode": mode, "output": result_path,
           "tempDir": os.path.join(out_dir, "temp")}
    job_path = os.path.join(out_dir, f"job-{stamp}.json")
    with open(job_path, "w", encoding="utf-8") as f:
        json.dump(job, f, ensure_ascii=False, indent=1)

    print(f"\nRastreando {last + 1} frames (modo {mode}). Ctrl+C cancela.")
    proc = subprocess.Popen([sys.executable, "-m", "helmet_tracker_engine", "track", job_path],
                            cwd=ENGINE_DIR, stdout=subprocess.PIPE)
    # O motor recebe o mesmo Ctrl+C e para sozinho. Aqui só avisamos e continuamos lendo, para
    # mostrar o evento final ("cancelled") em vez de abandonar a leitura no meio.
    previous = signal.signal(signal.SIGINT, lambda *_: print("\n  Ctrl+C: esperando o motor parar..."))
    for line in proc.stdout:
        show(line)
    proc.wait()
    signal.signal(signal.SIGINT, previous)
    print(f"  o motor saiu com código {proc.returncode}")
    if not os.path.exists(result_path):
        print("Sem resultado para desenhar.")
        return 1

    with open(result_path, encoding="utf-8") as f:
        result = json.load(f)
    by_frame = {fr["frame"]: fr for fr in result["frames"]}
    overlay_path = os.path.join(out_dir, f"conferencia-{stamp}.avi")
    cap = open_capture(video)
    tmp = os.path.join(out_dir, "_tmp.avi")
    vw = cv2.VideoWriter(tmp, cv2.VideoWriter_fourcc(*"MJPG"), info["fps"] or 24, (info["width"], info["height"]))
    local = geo.region_corners({"x": -side / 2, "y": -side / 2, "width": side, "height": side})
    trail = []
    for i in range(last + 1):
        ok, frame = cap.read()
        if not ok:
            break
        fr = by_frame.get(i)
        if fr and fr["x"] is not None:
            rot = fr["rotation"] if fr["rotation"] is not None else 0.0
            m = geo.similarity(fr["scale"], rot, fr["x"], fr["y"])
            box = np.round(geo.apply(m, local)).astype(np.int32)
            trail.append((int(round(fr["x"])), int(round(fr["y"]))))
            color = (80, 214, 100) if fr["confidence"] >= 0.6 else (107, 195, 242)
            cv2.polylines(frame, [box], True, color, 2, cv2.LINE_AA)
            cv2.circle(frame, trail[-1], 4, color, -1, cv2.LINE_AA)
            text = f"frame {i}  conf {fr['confidence']:.2f}  escala {fr['scale']:.3f}  rot {rot:.1f}"
        elif fr:
            color = (145, 111, 255)
            text = f"frame {i}  PERDIDO"
        else:
            color = (150, 150, 150)
            text = f"frame {i}  (sem tracking)"
        if len(trail) > 1:
            cv2.polylines(frame, [np.array(trail, np.int32)], False, (245, 168, 200), 2, cv2.LINE_AA)
        cv2.putText(frame, text, (20, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (0, 0, 0), 4, cv2.LINE_AA)
        cv2.putText(frame, text, (20, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.0, color, 2, cv2.LINE_AA)
        vw.write(frame)
    vw.release()
    cap.release()
    os.replace(tmp, overlay_path)
    print(f"\nVídeo de conferência: {overlay_path}")
    if sys.platform == "win32" and not os.environ.get("HT_NO_EXPLORER"):
        subprocess.Popen(["explorer.exe", "/select,", overlay_path])
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except EngineError as e:
        print(f"\nERRO: {e.message}")
        sys.exit(1)
    except KeyboardInterrupt:
        print("\nInterrompido com Ctrl+C.")
        sys.exit(1)
