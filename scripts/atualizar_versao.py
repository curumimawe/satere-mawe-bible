#!/usr/bin/env python3
"""Atualiza a versão do cache offline (DATA_VERSION em sw.js).

Rode depois de trocar qualquer arquivo em data/:

    python3 scripts/atualizar_versao.py

A versão é um resumo (hash) dos arquivos JSON de data/. Quando ela muda,
os celulares que já têm o site baixam o texto novo na próxima vez que
abrirem o site com internet.
"""
import hashlib
import re
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
h = hashlib.sha1()
for p in sorted((RAIZ / "data").glob("*.json")):
    h.update(p.name.encode())
    h.update(p.read_bytes())
versao = h.hexdigest()[:10]
sw = RAIZ / "sw.js"
txt = sw.read_text(encoding="utf-8")
novo = re.sub(r"const DATA_VERSION = '[^']*';", f"const DATA_VERSION = '{versao}';", txt)
sw.write_text(novo, encoding="utf-8")
print(f"DATA_VERSION = {versao}" + ("" if novo != txt else " (sem mudança)"))
