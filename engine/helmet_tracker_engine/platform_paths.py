"""ÚNICO módulo do motor com código que depende do sistema operacional.

O OpenCV 4.14 já abre caminhos com acentos e espaços no Windows (testado), mas versões e
backends diferentes já falharam nisso. Se abrir direto não funcionar, tentamos o "nome curto"
8.3 do Windows, que só tem caracteres ASCII.
"""

import os
import sys


def short_path(path):
    """Nome curto 8.3 do caminho no Windows, ou None se não houver (ou fora do Windows)."""
    if sys.platform != "win32":
        return None
    import ctypes

    buf = ctypes.create_unicode_buffer(32768)
    n = ctypes.windll.kernel32.GetShortPathNameW(str(path), buf, len(buf))
    if n == 0 or n >= len(buf):
        return None
    value = buf.value
    return value if value != str(path) else None


def default_temp_dir():
    import tempfile

    return os.path.join(tempfile.gettempdir(), "helmet-tracker-engine")
