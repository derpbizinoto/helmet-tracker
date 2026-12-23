"""Gera os pacotes do Helmet Tracker em dist/ (rodar pelo scripts/empacotar.bat).

  HelmetTracker-<versão>.zip   com instalar.bat, para distribuir
  HelmetTracker-<versão>.zxp   assinado, para instaladores de ZXP
  HelmetTracker-<versão>-SHA256.txt

A ferramenta da Adobe, o certificado e a senha ficam FORA do repositório, em
%USERPROFILE%\\Helmet-assinatura. O certificado é criado na primeira vez.
"""

import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import zipfile
from importlib.metadata import distribution, version
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUILD, DIST = ROOT / "build", ROOT / "dist"
MODELOS = ROOT / "scripts" / "pacote"
ENGINE = "helmet-tracker-engine"
SIGN_DIR = Path(os.environ.get("HELMET_SIGN_DIR") or Path.home() / "Helmet-assinatura")
SIGN_TOOL, CERT, PASSWORD = SIGN_DIR / "ferramenta" / "ZXPSignCmd.exe", SIGN_DIR / "helmet-tracker.p12", SIGN_DIR / "senha.txt"
FIXED_TIME = 1797984000  # data fixa (23/12/2026 UTC): a mesma entrada gera os mesmos arquivos
FORBIDDEN = {".p12", ".pfx", ".key", ".pem", ".cer", ".crt"}


def run(args, hide=(), **kw):
    """Roda um programa (lista de argumentos, sem shell) e para se ele falhar."""
    p = subprocess.run([str(a) for a in args], capture_output=True, text=True, encoding="utf-8", errors="replace", **kw)
    if p.returncode != 0:
        text = (p.stdout + p.stderr)[-3000:]
        for h in hide:
            text = text.replace(h, "***")
        raise SystemExit(f"FALHA ({p.returncode}) em {Path(str(args[0])).name}:\n{text}")
    return p.stdout


def clean(folder):
    if folder.exists():
        shutil.rmtree(folder)


def bundle_version():
    def find(path, pattern):
        return re.search(pattern, (ROOT / path).read_text(encoding="utf-8")).group(1)

    found = {find("extension/CSXS/manifest.xml", r'ExtensionBundleVersion="([^"]+)"'),
             find("extension/js/bridge.js", r'CLIENT_VERSION = "([^"]+)"'),
             find("extension/jsx/host.jsx", r'VERSION = "([^"]+)"')}
    if len(found) != 1:
        raise SystemExit(f"As versões do painel, do host e do manifest não batem: {sorted(found)}")
    return found.pop()


def build_engine():
    out = BUILD / "motor"
    clean(out)
    env = dict(os.environ, PYTHONHASHSEED="1", SOURCE_DATE_EPOCH=str(FIXED_TIME))
    args = [sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir", "--console", "--noupx",
            "--name", ENGINE, "--paths", ROOT / "engine", "--distpath", out, "--workpath", BUILD / "pyi",
            "--specpath", BUILD]
    for m in ("tkinter", "unittest", "setuptools"):
        args += ["--exclude-module", m]
    run(args + [ROOT / "scripts" / "engine_entry.py"], env=env, cwd=ROOT)
    exe = out / ENGINE / f"{ENGINE}.exe"
    # ambiente mínimo: sem PATH nem variáveis do Python desta máquina
    small = {k: os.environ[k] for k in ("SYSTEMROOT", "TEMP") if k in os.environ}
    if json.loads(run([exe, "--version"], env=small))["status"] != "done":
        raise SystemExit("O motor empacotado não respondeu.")
    return out / ENGINE


def fill(name, target, values):
    text = (MODELOS / name).read_text(encoding="utf-8")
    for k, v in values.items():
        text = text.replace("{" + k + "}", v)
    target.write_text(text, encoding="utf-8-sig", newline="\r\n")


def licenses(target, values):
    target.mkdir()
    fill("LICENCAS.txt", target / "LICENCAS.txt", values)

    def from_package(package, ending, name):
        files = [f for f in distribution(package).files if str(f).replace("\\", "/").endswith(ending)]
        shutil.copyfile(sorted(files, key=lambda f: len(str(f)))[0].locate(), target / name)

    shutil.copyfile(Path(sys.base_prefix) / "LICENSE.txt", target / "python.txt")
    from_package("opencv-contrib-python-headless", "LICENSE.txt", "opencv.txt")
    from_package("opencv-contrib-python-headless", "LICENSE-3RD-PARTY.txt", "opencv-terceiros.txt")
    from_package("numpy", "licenses/LICENSE.txt", "numpy.txt")
    from_package("pyinstaller", "COPYING.txt", "pyinstaller.txt")


def certificate():
    """Certificado próprio (autoassinado), criado uma vez só e guardado fora do repositório."""
    if CERT.exists() != PASSWORD.exists():
        raise SystemExit(f"Em {SIGN_DIR}, falta o certificado ou a senha. Recupere os dois do seu backup.")
    if not CERT.exists():
        PASSWORD.write_text(secrets.token_urlsafe(24), encoding="ascii")
        secret = PASSWORD.read_text(encoding="ascii")
        try:
            run([SIGN_TOOL, "-selfSignedCert", "BR", "NA", "Helmet", "Helmet Tracker", secret, CERT,
                 "-validityDays", "7300"], hide=[secret])
        except SystemExit:
            PASSWORD.unlink()
            raise
        print(f"      certificado criado em {SIGN_DIR} (faça uma cópia de segurança dessa pasta)")
    return PASSWORD.read_text(encoding="ascii").strip()


def zip_folder(folder, target):
    """Zip com ordem e datas fixas."""
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for f in sorted(p for p in folder.rglob("*") if p.is_file()):
            info = zipfile.ZipInfo(f.relative_to(folder.parent).as_posix(), (2026, 12, 23, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, f.read_bytes(), compresslevel=6)


def main():
    ver = bundle_version()
    if SIGN_DIR.resolve().is_relative_to(ROOT):
        raise SystemExit("A pasta de assinatura não pode ficar dentro do repositório.")
    name = f"HelmetTracker-{ver}"
    print(f"Helmet Tracker {ver}")
    print("[1/4] Gerando o motor...")
    engine = build_engine()

    print("[2/4] Montando a extensão...")
    values = {"VERSAO": ver, "PYTHON": sys.version.split()[0], "NUMPY": version("numpy"),
              "OPENCV": version("opencv-contrib-python-headless"), "PYINSTALLER": version("pyinstaller")}
    stage = BUILD / "pacote"
    clean(stage)
    top = stage / name
    ext = top / "helmet-tracker"
    shutil.copytree(ROOT / "extension", ext,
                    ignore=shutil.ignore_patterns("bin", ".debug", ".gitkeep", "*.log", "*.tmp", "Thumbs.db", "desktop.ini"))
    shutil.copytree(engine, ext / "bin" / ENGINE)
    licenses(ext / "licencas", values)
    bad = [str(f) for f in ext.rglob("*") if f.suffix.lower() in FORBIDDEN]
    if bad:
        raise SystemExit("Certificado ou chave dentro do pacote; nada foi gerado: " + ", ".join(bad))

    DIST.mkdir(exist_ok=True)
    zxp, zipped, sums = DIST / f"{name}.zxp", DIST / f"{name}.zip", DIST / f"{name}-SHA256.txt"
    for f in (zxp, zipped, sums):
        f.unlink(missing_ok=True)

    print("[3/4] Assinando...")
    if SIGN_TOOL.exists():
        secret = certificate()
        run([SIGN_TOOL, "-sign", ext, zxp, CERT, secret], hide=[secret])
        run([SIGN_TOOL, "-verify", zxp])
        # o .zip leva a extensão já assinada
        shutil.rmtree(ext)
        with zipfile.ZipFile(zxp) as z:
            z.extractall(ext)
        run([SIGN_TOOL, "-verify", ext])
    else:
        print(f"      AVISO: sem {SIGN_TOOL}; o .zxp NÃO foi gerado e o .zip vai sem assinatura.")

    print("[4/4] Gerando o .zip...")
    for f in ("instalar.bat", "desinstalar.bat"):
        text = (MODELOS / f).read_text(encoding="ascii")  # cmd: só ASCII e CRLF
        (top / f).write_text(text, encoding="ascii", newline="\r\n")
    shutil.copy(ROOT / "LICENSE", top)
    shutil.copy(ROOT / "CHANGELOG.md", top)
    fill("LEIA-ME.txt", top / "LEIA-ME.txt", values)
    zip_folder(top, zipped)

    made = [f for f in (zipped, zxp) if f.exists()]
    sums.write_text("".join(f"{hashlib.sha256(f.read_bytes()).hexdigest()}  {f.name}\n" for f in made), encoding="ascii")
    for f in made:
        print(f"Pronto: {f} ({f.stat().st_size / 1e6:.0f} MB)")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
