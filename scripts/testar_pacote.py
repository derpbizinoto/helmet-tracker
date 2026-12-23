"""Testa o .zip de dist/ como um usuário faria: extrai, instala, usa o motor, atualiza e desinstala.

Tudo em uma pasta temporária: APPDATA aponta para ela, então a instalação de verdade não é tocada.
(O PlayerDebugMode do registro é gravado de verdade, com o mesmo valor das outras extensões Helmet.)
Rodar: build\\venv\\Scripts\\python scripts\\testar_pacote.py
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SYS32 = Path(os.environ["SYSTEMROOT"]) / "System32"
ZIP = max((ROOT / "dist").glob("HelmetTracker-*.zip"), key=lambda p: p.stat().st_mtime)
WORK = Path(tempfile.mkdtemp(prefix="ht pacote ação (x86) "))
APPDATA = WORK / "Usuário (teste)" / "Roaming"
EXTDIR = APPDATA / "Adobe" / "CEP" / "extensions"
DEST = EXTDIR / "helmet-tracker"
ENV = {k: v for k, v in os.environ.items() if not k.upper().startswith("PYTHON")}
ENV.update(APPDATA=str(APPDATA), LOCALAPPDATA=str(WORK / "Local"), PATH=str(SYS32))  # sem Python no PATH


def bat(path):
    p = subprocess.run([str(SYS32 / "cmd.exe"), "/d", "/c", "call", str(path)], input=b"\r\n", capture_output=True, env=ENV, timeout=90)
    return p.returncode, (p.stdout + p.stderr).decode("cp850", "replace")


def check(name, ok, detail=""):
    print(("  ok     " if ok else "  FALHOU ") + name)
    if not ok:
        print(detail)
        check.failed += 1


check.failed = 0


def junction(target):
    EXTDIR.mkdir(parents=True, exist_ok=True)
    subprocess.run([str(SYS32 / "cmd.exe"), "/d", "/c", "mklink", "/J", str(DEST), str(target)], check=True, capture_output=True)


def engine(*args):
    exe = DEST / "bin" / "helmet-tracker-engine" / "helmet-tracker-engine.exe"
    p = subprocess.run([str(exe), *map(str, args)], capture_output=True, env=ENV, cwd=exe.parent, timeout=60)
    return json.loads(p.stdout.decode("utf-8").strip().splitlines()[-1])


def main():
    with zipfile.ZipFile(ZIP) as z:
        z.extractall(WORK)
    top = WORK / ZIP.stem

    alone = WORK / "sozinho"
    alone.mkdir()
    shutil.copy(top / "instalar.bat", alone)
    code, out = bat(alone / "instalar.bat")
    check("sem extrair o zip: explica e não instala", code == 1 and "Extrair tudo" in out and not DEST.exists(), out)

    fake = WORK / "Adobe Premiere Pro.exe"
    shutil.copy(SYS32 / "PING.EXE", fake)
    proc = subprocess.Popen([str(fake), "-n", "60", "127.0.0.1"], stdout=subprocess.DEVNULL)
    try:
        code, out = bat(top / "instalar.bat")
        check("Premiere aberto: recusa instalar", code == 1 and "Feche o Premiere" in out and not DEST.exists(), out)
    finally:
        proc.kill()
        proc.wait()

    repo = WORK / "repositorio"
    repo.mkdir()
    (repo / "codigo.txt").write_text("meu")
    junction(repo)
    code, out = bat(top / "instalar.bat")
    check("instala por cima da ligação de desenvolvimento", code == 0 and (DEST / "CSXS/manifest.xml").exists(), out)
    check("o repositório ligado fica intacto", [p.name for p in repo.iterdir()] == ["codigo.txt"])
    source = {p.relative_to(top / "helmet-tracker") for p in (top / "helmet-tracker").rglob("*")}
    check("todos os arquivos foram copiados", source == {p.relative_to(DEST) for p in DEST.rglob("*")})
    check("sem sobras da cópia", [p.name for p in EXTDIR.parent.iterdir()] == ["extensions"])
    check("licenças presentes", len(list((DEST / "licencas").iterdir())) == 6)

    check("o motor instalado responde sem Python", engine("--version")["status"] == "done")
    videos = sorted((ROOT / "videos-de-teste").glob("*.mp4"))
    if videos:
        r = engine("probe", videos[0])
        check(f"o motor instalado lê um MP4 ({videos[0].name}: {r.get('probe')})", r.get("probe", {}).get("frameCount", 0) > 0, str(r))
    else:
        check("há vídeo em videos-de-teste para conferir o motor", False)

    (DEST / "velho.txt").write_text("sobra")
    code, out = bat(top / "instalar.bat")
    check("atualizar troca a versão inteira", code == 0 and not (DEST / "velho.txt").exists() and engine("--version")["status"] == "done", out)

    broken = top / "helmet-tracker/bin/helmet-tracker-engine/helmet-tracker-engine.exe"
    good = broken.read_bytes()
    broken.write_bytes(b"nada")
    code, out = bat(top / "instalar.bat")
    broken.write_bytes(good)
    check("motor bloqueado: avisa e mantém a versão instalada", code == 1 and "motor nao abriu" in out and engine("--version")["status"] == "done", out)

    data = APPDATA / "Helmet Tracker" / "snapshots"
    data.mkdir(parents=True)
    code, out = bat(top / "desinstalar.bat")
    check("desinstala e guarda os backups", code == 0 and not DEST.exists() and data.exists(), out)
    junction(repo)
    code, out = bat(top / "desinstalar.bat")
    check("desinstalar a ligação não apaga o repositório", code == 0 and not DEST.exists() and (repo / "codigo.txt").exists(), out)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    print(ZIP.name)
    try:
        main()
    finally:
        shutil.rmtree(WORK, ignore_errors=True)
    print(f"\n{check.failed} falha(s)")
    sys.exit(1 if check.failed else 0)
