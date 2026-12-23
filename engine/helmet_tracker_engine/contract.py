"""Leitura e validação do job.json e gravação do resultado (schemaVersion 1)."""

import json
import math
import os

from . import NAME, SCHEMA_VERSION, VERSION
from .errors import EngineError

DEFAULT_PARAMS = {
    "maxCorners": 300,
    "qualityLevel": 0.01,
    "minDistance": 6,
    "fbMaxError": 1.0,
    "ransacThreshold": 1.5,
    "minInliers": 8,
    "minStartPoints": 12,
    "fullConfidencePoints": 30,
    "minConfidence": 0.35,
    "replenishBelow": 0.6,
    "maxScaleStep": 0.2,
    "maxRotationStep": 20.0,
    "minVisible": 0.5,
    "csrtMinConfidence": 0.3,
    "debug": False,
}

MODES = ("affine", "csrt")
DIRECTIONS = ("forward", "backward")


def _bad(msg):
    raise EngineError("bad_job", msg)


def _number(obj, key, where, minimum=None, positive=False):
    v = obj.get(key)
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        _bad(f"{where}.{key} precisa ser um número")
    if positive and v <= 0:
        _bad(f"{where}.{key} precisa ser maior que zero")
    if minimum is not None and v < minimum:
        _bad(f"{where}.{key} precisa ser >= {minimum}")
    return float(v)


def _int(obj, key, where):
    v = obj.get(key)
    if isinstance(v, bool) or not isinstance(v, int) or v < 0:
        _bad(f"{where}.{key} precisa ser um inteiro >= 0")
    return v


def load_job(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except FileNotFoundError:
        _bad(f"job não encontrado: {path}")
    except (OSError, ValueError) as e:
        _bad(f"job ilegível ({e})")
    return parse_job(data)


def parse_job(data):
    if not isinstance(data, dict):
        _bad("o job precisa ser um objeto JSON")
    if data.get("schemaVersion") != SCHEMA_VERSION:
        _bad(f"schemaVersion {data.get('schemaVersion')!r} não suportado (esperado {SCHEMA_VERSION})")

    video = data.get("video")
    if not isinstance(video, str) or not video:
        _bad("video precisa ser o caminho do arquivo")
    output = data.get("output")
    if not isinstance(output, str) or not output:
        _bad("output precisa ser o caminho do arquivo de resultado")

    start = _int(data, "startFrame", "job")
    end = _int(data, "endFrame", "job")
    direction = data.get("direction")
    if direction not in DIRECTIONS:
        _bad("direction precisa ser 'forward' ou 'backward'")
    if direction == "forward" and end < start:
        _bad("forward exige endFrame >= startFrame")
    if direction == "backward" and end > start:
        _bad("backward exige endFrame <= startFrame")

    mode = data.get("mode", "affine")
    if mode not in MODES:
        _bad("mode precisa ser 'affine' ou 'csrt'")

    region = data.get("region")
    if not isinstance(region, dict):
        _bad("region precisa ser um objeto {x, y, width, height}")
    reg = {
        "x": _number(region, "x", "region"),
        "y": _number(region, "y", "region"),
        "width": _number(region, "width", "region", positive=True),
        "height": _number(region, "height", "region", positive=True),
        "angle": _number(region, "angle", "region") if "angle" in region else 0.0,
    }
    if reg["width"] < 8 or reg["height"] < 8:
        _bad("a região precisa ter pelo menos 8×8 pixels")

    # ponto que as saídas x/y seguem; por padrão, o centro da região
    anchor = data.get("anchor")
    if anchor is None:
        anchor = {"x": reg["x"] + reg["width"] / 2.0, "y": reg["y"] + reg["height"] / 2.0}
    elif isinstance(anchor, dict):
        anchor = {"x": _number(anchor, "x", "anchor"), "y": _number(anchor, "y", "anchor")}
    else:
        _bad("anchor precisa ser um objeto {x, y}")

    initial = data.get("initial") or {}
    if not isinstance(initial, dict):
        _bad("initial precisa ser um objeto {scale, rotation}")
    init = {
        "scale": _number(initial, "scale", "initial", positive=True) if "scale" in initial else 1.0,
        "rotation": _number(initial, "rotation", "initial") if "rotation" in initial else 0.0,
    }

    params = dict(DEFAULT_PARAMS)
    given = data.get("params") or {}
    if not isinstance(given, dict):
        _bad("params precisa ser um objeto")
    for k, v in given.items():
        if k not in DEFAULT_PARAMS:
            _bad(f"parâmetro desconhecido: params.{k}")
        default = DEFAULT_PARAMS[k]
        if isinstance(default, bool):
            if not isinstance(v, bool):
                _bad(f"params.{k} precisa ser true/false")
        elif isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or v < 0:
            _bad(f"params.{k} precisa ser um número >= 0")
        params[k] = v

    temp_dir = data.get("tempDir")
    if temp_dir is not None and not isinstance(temp_dir, str):
        _bad("tempDir precisa ser um caminho")

    return {
        "video": video,
        "output": output,
        "startFrame": start,
        "endFrame": end,
        "direction": direction,
        "mode": mode,
        "region": reg,
        "anchor": anchor,
        "initial": init,
        "params": params,
        "tempDir": temp_dir,
    }


def build_result(job, meta, frames, status):
    channels = ["position", "scale", "rotation"] if job["mode"] == "affine" else ["position", "scale"]
    return {
        "schemaVersion": SCHEMA_VERSION,
        "engine": {"name": NAME, "version": VERSION},
        "video": job["video"],
        "fps": meta["fps"],
        "width": meta["width"],
        "height": meta["height"],
        "mode": job["mode"],
        "direction": job["direction"],
        "startFrame": job["startFrame"],
        "endFrame": job["endFrame"],
        "status": status,
        "channels": channels,
        "frames": sorted(frames, key=lambda f: f["frame"]),
    }


def write_json_atomic(path, obj):
    folder = os.path.dirname(os.path.abspath(path))
    os.makedirs(folder, exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)
