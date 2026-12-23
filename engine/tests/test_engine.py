"""Testes do motor pelo CONTRATO: cada caso roda o programa de verdade (subprocesso), lê os
eventos do stdout e o arquivo de resultado.

Rodar (na pasta engine):   .venv\\Scripts\\python -m unittest discover -s tests -v
"""

import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE_DIR = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import synth  # noqa: E402

# pasta com espaço e acentos de propósito
WORK = tempfile.mkdtemp(prefix="ht engine ação ")
STATS = {}


def tearDownModule():
    shutil.rmtree(WORK, ignore_errors=True)
    if STATS:
        print("\n  Medidas de precisão:", file=sys.stderr)
        for k, v in STATS.items():
            print(f"    {k}: {describe(v)}", file=sys.stderr)


def describe(v):
    parts = []
    if "perdeu no frame" in v:
        parts.append(f"perdeu no frame {v['perdeu no frame']} ({v['motivo']}), antes disso:")
    if "status" in v:
        parts.append(f"status {v['status']} ·")
    parts.append(f"posição média {v['pos_mean']:.2f} px (máx {v['pos_max']:.2f})")
    if "rot_mean" in v:
        parts.append(f"· rotação média {v['rot_mean']:.3f}° (máx {v['rot_max']:.3f})")
    parts.append(f"· escala média {v['scale_mean'] * 100:.2f}% (máx {v['scale_max'] * 100:.2f}%)")
    return " ".join(parts)


def engine_cmd(*args):
    exe = os.environ.get("HELMET_ENGINE_EXE")  # testar o motor empacotado, com os mesmos testes
    if exe:
        return [exe, *args]
    return [sys.executable, "-m", "helmet_tracker_engine", *args]


def run_engine(*args, timeout=180):
    proc = subprocess.run(engine_cmd(*args), cwd=ENGINE_DIR, capture_output=True, timeout=timeout,
                          stdin=subprocess.DEVNULL)
    events = parse_events(proc.stdout)
    return proc, events


def parse_events(raw):
    events = []
    for line in raw.decode("utf-8").splitlines():
        if not line.strip():
            continue
        obj = json.loads(line)  # stdout só pode ter JSON: se não for, o teste quebra aqui
        assert "event" in obj, line
        events.append(obj)
    return events


_videos = {}


def video(kind, **kw):
    key = (kind, tuple(sorted(kw.items())))
    if key not in _videos:
        frames, truth = synth.scenario(kind, **kw)
        path = os.path.join(WORK, f"vídeo {kind} {len(_videos)}.avi")
        synth.write_video(path, frames)
        _videos[key] = (path, truth)
    return _videos[key]


def job(path, truth, start, end, direction="forward", mode="affine", **extra):
    out = os.path.join(WORK, f"resultado {time.time_ns()}.json")
    j = {
        "schemaVersion": 1,
        "video": path,
        "startFrame": start,
        "endFrame": end,
        "direction": direction,
        "region": synth.start_region(truth[start]),
        "mode": mode,
        "output": out,
        "tempDir": os.path.join(WORK, "temp ç"),
    }
    if "initial" not in extra:
        cx, cy, sc, ang = truth[start]
        j["initial"] = {"scale": sc, "rotation": ang}
    j.update(extra)
    jp = os.path.join(WORK, f"job {time.time_ns()}.json")
    with open(jp, "w", encoding="utf-8") as f:
        json.dump(j, f, ensure_ascii=False)
    return jp, out


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def errors(result, truth, rotation=True):
    pos, rot, scl = [], [], []
    for fr in result["frames"]:
        if fr["status"] == "lost":
            continue
        cx, cy, sc, ang = truth[fr["frame"]]
        pos.append(math.hypot(fr["x"] - cx, fr["y"] - cy))
        scl.append(abs(fr["scale"] / sc - 1.0))
        if rotation:
            rot.append(abs(fr["rotation"] - ang))
    out = {"pos_mean": float(np.mean(pos)), "pos_max": float(np.max(pos)),
           "scale_mean": float(np.mean(scl)), "scale_max": float(np.max(scl)), "n": len(pos)}
    if rotation:
        out.update(rot_mean=float(np.mean(rot)), rot_max=float(np.max(rot)))
    return out


def fmt(e):
    return {k: (round(v, 4) if isinstance(v, float) else v) for k, v in e.items()}


class Accuracy(unittest.TestCase):
    """Alvo plano e texturizado, 1280×720, 150 frames, girando 60° e crescendo 60%."""

    def check_targets(self, e):
        self.assertLess(e["pos_mean"], 1.0, e)
        self.assertLess(e["rot_mean"], 0.5, e)
        self.assertLess(e["scale_mean"], 0.03, e)
        self.assertLess(e["scale_max"], 0.03, e)

    def test_forward(self):
        path, truth = video("planar")
        jp, out = job(path, truth, 0, 149)
        proc, ev = run_engine("track", jp)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode(errors="replace"))
        self.assertEqual(ev[-1]["event"], "done")
        self.assertEqual(ev[-1]["status"], "done")
        self.assertTrue(any(e["event"] == "progress" for e in ev))
        r = load(out)
        self.assertEqual((r["width"], r["height"], r["schemaVersion"]), (1280, 720, 1))
        self.assertEqual([f["frame"] for f in r["frames"]], list(range(150)))
        self.assertEqual(r["frames"][0]["status"], "start")
        e = errors(r, truth)
        STATS["frente (planar)"] = fmt(e)
        self.check_targets(e)

    def test_backward_with_rotated_region(self):
        path, truth = video("planar")
        jp, out = job(path, truth, 149, 0, direction="backward")
        proc, ev = run_engine("track", jp)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode(errors="replace"))
        r = load(out)
        self.assertEqual(r["status"], "done")
        self.assertEqual([f["frame"] for f in r["frames"]], list(range(150)))  # sempre crescente
        self.assertEqual(r["frames"][-1]["status"], "start")
        e = errors(r, truth)
        STATS["trás (planar, região girada 60°)"] = fmt(e)
        self.check_targets(e)
        # o arquivo temporário dos frames foi apagado
        tmp = os.path.join(WORK, "temp ç")
        self.assertEqual([n for n in os.listdir(tmp) if n.endswith(".u8")], [])

    def test_continue_from_middle_without_jump(self):
        """Correção manual: começar no frame 75 com initial = valores do 75 continua sem salto."""
        path, truth = video("planar")
        jp, out = job(path, truth, 75, 149)
        proc, ev = run_engine("track", jp)
        self.assertEqual(proc.returncode, 0)
        r = load(out)
        first = r["frames"][0]
        cx, cy, sc, ang = truth[75]
        self.assertAlmostEqual(first["scale"], sc, places=6)
        self.assertAlmostEqual(first["rotation"], ang, places=4)
        e = errors(r, truth)
        STATS["continuação do frame 75"] = fmt(e)
        self.check_targets(e)


    def test_anchor_survives_region_change(self):
        """Trocar a área de procura no meio (região menor e deslocada) sem o ponto pular."""
        path, truth = video("planar")
        cx, cy, sc, ang = truth[75]
        a = math.radians(ang)
        off = 45 * sc  # desloca a região 45 px "para a direita do alvo", no sistema do alvo
        rx, ry = cx + off * math.cos(a), cy + off * math.sin(a)
        side = 90 * sc
        region = {"x": rx - side / 2, "y": ry - side / 2, "width": side, "height": side, "angle": ang}
        jp, out = job(path, truth, 75, 149, region=region, anchor={"x": cx, "y": cy})
        proc, ev = run_engine("track", jp)
        self.assertEqual(proc.returncode, 0)
        r = load(out)
        self.assertEqual(r["status"], "done")
        self.assertAlmostEqual(r["frames"][0]["x"], cx, places=3)
        e = errors(r, truth)
        STATS["área trocada no meio, mesmo ponto"] = fmt(e)
        self.check_targets(e)


class HardCases(unittest.TestCase):
    """Nos casos difíceis, o esperado é AVISAR a perda e nunca inventar posição."""

    def assert_lost_cleanly(self, r, ev, truth, earliest, latest):
        lost = [e for e in ev if e["event"] == "lost"]
        self.assertEqual(len(lost), 1, ev)
        lf = lost[0]["frame"]
        self.assertGreaterEqual(lf, earliest)
        self.assertLessEqual(lf, latest)
        self.assertEqual(r["status"], "lost")
        last = r["frames"][-1]
        self.assertEqual(last["frame"], lf)
        self.assertEqual(last["status"], "lost")
        self.assertIsNone(last["x"])
        self.assertIsNone(last["rotation"])
        self.assertTrue(all(f["frame"] <= lf for f in r["frames"]))
        e = errors(r, truth)
        self.assertLess(e["pos_max"], 3.0, e)  # o que foi rastreado antes da perda está certo
        return lf, lost[0]["reason"], e

    def test_occlusion(self):
        path, truth = video("occlusion")
        jp, out = job(path, truth, 0, 149)
        proc, ev = run_engine("track", jp)
        self.assertEqual(proc.returncode, 0)
        lf, reason, e = self.assert_lost_cleanly(load(out), ev, truth, 35, 65)
        STATS["coberto"] = {"perdeu no frame": lf, "motivo": reason, **fmt(e)}

    def test_exit_frame(self):
        path, truth = video("exit")
        jp, out = job(path, truth, 0, 149)
        proc, ev = run_engine("track", jp)
        self.assertEqual(proc.returncode, 0)
        # o centro sai do quadro no frame ~111: tem de perder antes disso
        lf, reason, e = self.assert_lost_cleanly(load(out), ev, truth, 70, 112)
        STATS["saindo do quadro"] = {"perdeu no frame": lf, "motivo": reason, **fmt(e)}

    def test_smooth_target(self):
        path, truth = video("smooth", n=20)
        jp, out = job(path, truth, 0, 19)
        proc, ev = run_engine("track", jp)
        self.assertEqual(proc.returncode, 0)
        lost = [e for e in ev if e["event"] == "lost"]
        self.assertEqual(lost[0]["frame"], 0)
        self.assertEqual(lost[0]["reason"], "no_features")
        r = load(out)
        self.assertEqual(len(r["frames"]), 1)
        self.assertEqual(r["frames"][0]["status"], "lost")


class Csrt(unittest.TestCase):
    def test_csrt_position_and_scale(self):
        path, truth = video("translate_scale")
        jp, out = job(path, truth, 0, 149, mode="csrt")
        proc, ev = run_engine("track", jp)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode(errors="replace"))
        r = load(out)
        self.assertEqual(r["channels"], ["position", "scale"])
        self.assertTrue(all(f["rotation"] is None for f in r["frames"]))
        e = errors(r, truth, rotation=False)
        STATS["CSRT (anda e cresce 30%)"] = {"status": r["status"], **fmt(e)}
        self.assertEqual(r["status"], "done")
        # modo alternativo, menos preciso (sem metas na especificação): só não pode desandar
        self.assertLess(e["pos_mean"], 8.0, e)
        self.assertLess(e["scale_mean"], 0.06, e)


class Cancel(unittest.TestCase):
    def start(self, path, truth):
        jp, out = job(path, truth, 0, 149)
        proc = subprocess.Popen(engine_cmd("track", jp, "--watch-stdin"), cwd=ENGINE_DIR,
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        first = proc.stdout.readline()  # espera o 1º evento: o trabalho começou
        self.assertIn(b"progress", first)
        return proc, out

    def finish(self, proc, out):
        t0 = time.monotonic()
        try:
            stdout, _ = proc.communicate(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
            self.fail("o motor não parou em 10 s depois do cancelamento")
        self.assertLess(time.monotonic() - t0, 5.0)
        self.assertEqual(proc.returncode, 3)
        done = [e for e in parse_events(stdout) if e["event"] == "done"]
        self.assertEqual(done[-1]["status"], "cancelled")
        r = load(out)
        self.assertEqual(r["status"], "cancelled")
        self.assertLess(len(r["frames"]), 150)

    def test_cancel_line(self):
        path, truth = video("planar")
        proc, out = self.start(path, truth)
        proc.stdin.write(b"cancel\n")
        proc.stdin.flush()
        self.finish(proc, out)

    def test_parent_gone(self):
        """O painel morreu: o stdin fecha e o motor não pode ficar órfão."""
        path, truth = video("planar")
        proc, out = self.start(path, truth)
        proc.stdin.close()
        self.finish(proc, out)


class Contract(unittest.TestCase):
    def test_probe_counts_frames(self):
        path, truth = video("smooth", n=20)
        proc, ev = run_engine("probe", path)
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(ev[-1]["probe"]["frameCount"], 20)
        self.assertEqual(ev[-1]["probe"]["width"], 1280)

    def test_extract_saves_every_frame_in_order(self):
        path = os.path.join(WORK, "degraus ç.avi")
        synth.write_video(path, [synth.flat(720, 1280, 20 + i * 10) for i in range(20)])
        out = os.path.join(WORK, "imagens ação")
        proc, ev = run_engine("extract", path, out, "--max-width", "640")
        self.assertEqual(proc.returncode, 0, proc.stderr.decode(errors="replace"))
        self.assertEqual(ev[-1]["probe"]["frameCount"], 20)
        self.assertEqual(ev[-2]["done"], 20)
        self.assertEqual(sorted(os.listdir(out)), [f"f{i:06d}.jpg" for i in range(20)])
        for i in range(20):
            img = cv2.imdecode(np.fromfile(os.path.join(out, f"f{i:06d}.jpg"), np.uint8), cv2.IMREAD_COLOR)
            self.assertEqual(img.shape[:2], (360, 640))
            self.assertAlmostEqual(float(img.mean()), 20 + i * 10, delta=2)

    def test_bad_job(self):
        jp = os.path.join(WORK, "ruim.json")
        with open(jp, "w", encoding="utf-8") as f:
            json.dump({"schemaVersion": 1, "startFrame": 0}, f)
        proc, ev = run_engine("track", jp)
        self.assertEqual(proc.returncode, 2)
        self.assertEqual(ev, [{"event": "error", "code": "bad_job", "message": ev[0]["message"]}])

    def test_wrong_schema_version(self):
        path, truth = video("smooth", n=20)
        jp, out = job(path, truth, 0, 5, schemaVersion=99)
        proc, ev = run_engine("track", jp)
        self.assertEqual(ev[-1]["code"], "bad_job")

    def test_missing_video(self):
        path, truth = video("smooth", n=20)
        jp, out = job(os.path.join(WORK, "não existe.mp4"), truth, 0, 5)
        proc, ev = run_engine("track", jp)
        self.assertEqual(proc.returncode, 2)
        self.assertEqual(ev[-1]["code"], "video_open")

    def test_frame_range(self):
        # começar depois do fim do vídeo (o painel confere antes com o probe, mas o motor também)
        path, truth = video("smooth", n=20)
        region = {"x": 100, "y": 100, "width": 50, "height": 50}
        jp, out = job(path, truth * 2, 25, 30, region=region)
        proc, ev = run_engine("track", jp)
        self.assertEqual(proc.returncode, 2)
        self.assertEqual(ev[-1]["code"], "frame_range")
        self.assertFalse(os.path.exists(out))

    def test_direction_mismatch(self):
        path, truth = video("smooth", n=20)
        jp, out = job(path, truth, 10, 5, direction="forward")
        proc, ev = run_engine("track", jp)
        self.assertEqual(ev[-1]["code"], "bad_job")

    def test_version(self):
        proc = subprocess.run(engine_cmd("--version"), cwd=ENGINE_DIR, capture_output=True)
        self.assertEqual(proc.returncode, 0)
        self.assertIn(b"helmet-tracker-engine", proc.stdout)


if __name__ == "__main__":
    unittest.main()
