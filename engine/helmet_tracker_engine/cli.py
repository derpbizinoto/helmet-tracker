"""Linha de comando do motor. stdout = só JSON (um evento por linha); stderr = depuração."""

import argparse
import json
import logging
import signal
import sys
import threading
import time

from . import NAME, VERSION
from .contract import build_result, load_job, write_json_atomic
from .errors import Cancelled, EngineError
from .trackers import Lost, frame_entry, make_tracker
from .video import FrameSource, extract, probe

log = logging.getLogger("engine")

EXIT_OK, EXIT_ERROR, EXIT_CANCELLED = 0, 1, 3
PROGRESS_INTERVAL = 0.05  # segundos entre eventos de progresso

_out_lock = threading.Lock()


def emit(event, **fields):
    obj = {"event": event}
    obj.update(fields)
    line = json.dumps(obj, ensure_ascii=True)
    with _out_lock:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()


def watch_stdin(cancel):
    """Uma linha 'cancel' ou o fim do stdin (o painel fechou/morreu) cancelam o trabalho."""

    def run():
        try:
            for line in sys.stdin:
                if line.strip().lower() == "cancel":
                    log.debug("recebi 'cancel'")
                    break
        except (OSError, ValueError) as e:
            log.debug("stdin falhou: %s", e)
        log.debug("cancelando (pedido ou fim do stdin)")
        cancel.set()

    threading.Thread(target=run, name="stdin-watch", daemon=True).start()


def throttled_progress():
    last = [0.0]

    def report(done, total):
        now = time.monotonic()
        if now - last[0] >= PROGRESS_INTERVAL or done == total:
            emit("progress", done=done, total=total)
            last[0] = now

    return report


def run_track(job_path, cancel):
    job = load_job(job_path)
    if job["params"]["debug"]:
        logging.getLogger().setLevel(logging.DEBUG)
    source = FrameSource(job["video"], job["startFrame"], job["endFrame"], job["direction"],
                         job["tempDir"], cancel)
    frames = []
    status = "done"
    last_good = None
    meta = source.meta
    try:
        tracker = make_tracker(job["mode"], job["params"], job["region"], job["anchor"], job["initial"],
                               meta["width"], meta["height"])
        total = source.total
        done = 0
        last_emit = 0.0
        for index, gray in source:
            if cancel.is_set():
                raise Cancelled()
            try:
                entry = tracker.start(index, gray) if done == 0 else tracker.step(index, gray)
            except Lost as lost:
                frames.append(frame_entry(index, None, None, None, None, lost.confidence, "lost"))
                emit("lost", frame=index, confidence=round(lost.confidence, 4), reason=lost.reason)
                status = "lost"
                break
            frames.append(entry)
            last_good = index
            done += 1
            now = time.monotonic()
            if now - last_emit >= PROGRESS_INTERVAL or done == total:
                emit("progress", done=done, total=total,
                     **{k: entry[k] for k in ("frame", "x", "y", "scale", "rotation", "confidence")})
                last_emit = now
    except Cancelled:
        status = "cancelled"
    finally:
        source.close()

    write_json_atomic(job["output"], build_result(job, meta, frames, status))
    emit("done", status=status, result=job["output"], frames=len(frames), lastGoodFrame=last_good)
    return EXIT_CANCELLED if status == "cancelled" else EXIT_OK


def main(argv):
    sys.stderr.reconfigure(encoding="utf-8", errors="backslashreplace")  # o painel lê em UTF-8
    logging.basicConfig(stream=sys.stderr, level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    if argv[:1] == ["--version"]:  # também em JSON: o stdout só tem JSON
        emit("done", status="done", name=NAME, version=VERSION)
        return EXIT_OK
    parser = argparse.ArgumentParser(prog=NAME, description="Motor de tracking do Helmet Tracker")
    sub = parser.add_subparsers(dest="command", required=True)
    t = sub.add_parser("track", help="rastreia conforme um job.json")
    t.add_argument("job")
    t.add_argument("--watch-stdin", action="store_true", help="'cancel' ou fim do stdin cancelam")
    pr = sub.add_parser("probe", help="tamanho, fps e quantidade exata de frames de um vídeo")
    pr.add_argument("video")
    ex = sub.add_parser("extract", help="grava todos os frames em JPEG reduzido (visualização)")
    ex.add_argument("video")
    ex.add_argument("out_dir")
    ex.add_argument("--max-width", type=int, default=1280)
    for p in (pr, ex):
        p.add_argument("--watch-stdin", action="store_true", help="'cancel' ou fim do stdin cancelam")

    try:
        args = parser.parse_args(argv)
    except SystemExit as e:
        if e.code not in (0, None):
            emit("error", code="bad_job", message="argumentos inválidos (veja o stderr)")
        return 2 if e.code not in (0, None) else 0

    cancel = threading.Event()
    try:
        signal.signal(signal.SIGINT, lambda *_: cancel.set())
    except ValueError:
        pass
    if getattr(args, "watch_stdin", False):
        watch_stdin(cancel)

    try:
        if args.command == "probe":
            info = probe(args.video, cancel)
            emit("done", status="done", probe=info)
            return EXIT_OK
        if args.command == "extract":
            info = extract(args.video, args.out_dir, args.max_width, throttled_progress(), cancel)
            emit("done", status="done", probe=info)
            return EXIT_OK
        return run_track(args.job, cancel)
    except Cancelled:
        emit("done", status="cancelled", result=None, frames=0, lastGoodFrame=None)
        return EXIT_CANCELLED
    except EngineError as e:
        emit("error", code=e.code, message=e.message)
        return e.exit_code
    except Exception as e:  # nunca engolir: vira evento de erro + traceback no stderr
        log.exception("erro interno")
        emit("error", code="internal", message=f"{type(e).__name__}: {e}")
        return EXIT_ERROR
