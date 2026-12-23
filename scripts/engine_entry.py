"""Ponto de partida do motor empacotado (PyInstaller). No desenvolvimento usa-se `-m helmet_tracker_engine`."""

import sys

from helmet_tracker_engine.cli import main

sys.exit(main(sys.argv[1:]))
