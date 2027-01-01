"""Carpeta de ajustes y registros de la voz. Está fuera del programa y la comparte la interfaz (interfaz/carpetas.ts)."""
import os
from pathlib import Path

DATOS = Path(os.environ.get("JARVIS_DATOS") or Path.home() / ".jarvis") / "voz"
