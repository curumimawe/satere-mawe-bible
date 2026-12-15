#!/usr/bin/env python3
"""Converte o CSV da tradução (separado por TAB) nos arquivos JSON do site.

Uso:
    python3 scripts/csv_para_json.py dados/minha-traducao.tsv [outro.tsv ...]

Colunas (com ou sem linha de cabeçalho):
    livro, capitulo, versiculo, subtitulo, novo_paragrafo (sim/não), texto

- "livro" pode ser o nome em Sateré (campo "nome" de data/livros.json),
  o código de 3 letras (GEN) ou o nome em português.
- O subtítulo vale até aparecer outro, mesmo atravessando capítulos.
- Abre seção nova quando o subtítulo muda ou quando começa um capítulo
  (a seção que continua do capítulo anterior repete o subtítulo).
- Abre parágrafo novo quando novo_paragrafo = sim, quando a seção muda
  ou quando começa um capítulo.

O script grava data/<ID>.json para cada livro do CSV, marca
"traduzido": true em data/livros.json e atualiza a versão do cache
offline em sw.js, para os aparelhos baixarem o texto novo.
"""
import csv
import hashlib
import json
import re
import sys
import unicodedata
from collections import OrderedDict
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
DATA = RAIZ / "data"
SIM = {"sim", "s", "yes", "y", "1", "true", "x"}


def norm(s):
    s = unicodedata.normalize("NFD", (s or "").strip().lower())
    return "".join(c for c in s if unicodedata.category(c) != "Mn")


def carregar_livros():
    return json.loads((DATA / "livros.json").read_text(encoding="utf-8"))


def indice_nomes(livros):
    idx = {}
    for l in livros:
        for chave in (l["id"], l["nome"], l["nome_pt"]):
            if chave and not chave.startswith("["):
                idx[norm(chave)] = l["id"]
    return idx


def ler_linhas(caminho):
    with open(caminho, encoding="utf-8-sig", newline="") as f:
        for n, row in enumerate(csv.reader(f, delimiter="\t"), start=1):
            if not row or not any(c.strip() for c in row):
                continue
            if n == 1 and norm(row[0]) == "livro":
                continue  # cabeçalho
            row = (row + [""] * 6)[:6]
            yield n, row


def converter(arquivos):
    livros = carregar_livros()
    por_id = {l["id"]: l for l in livros}
    nomes = indice_nomes(livros)
    versos = OrderedDict()  # id -> lista de (cap, v, sub, novo, texto)
    erros = []

    for arq in arquivos:
        for n, (livro, cap, ver, sub, novo, texto) in ler_linhas(arq):
            lid = nomes.get(norm(livro))
            if not lid:
                erros.append(f"{arq}:{n}: livro desconhecido '{livro}' (cadastre o nome em data/livros.json)")
                continue
            try:
                c, v = int(cap), int(ver)
            except ValueError:
                erros.append(f"{arq}:{n}: capítulo/versículo inválido '{cap}:{ver}'")
                continue
            if c < 1 or c > por_id[lid]["capitulos"]:
                erros.append(f"{arq}:{n}: {livro} não tem capítulo {c}")
                continue
            versos.setdefault(lid, []).append((c, v, sub.strip(), norm(novo) in SIM, texto.strip()))

    if erros:
        print("\n".join(erros), file=sys.stderr)
        sys.exit(1)

    for lid, lista in versos.items():
        lista.sort(key=lambda x: (x[0], x[1]))
        vistos = set()
        for c, v, *_ in lista:
            if (c, v) in vistos:
                sys.exit(f"Versículo repetido: {lid} {c}:{v}")
            vistos.add((c, v))

        info = por_id[lid]
        capitulos = []
        sub_atual = ""
        cap_atual = None
        for c, v, sub, novo, texto in lista:
            if c != cap_atual:
                cap_atual = c
                capitulos.append({"numero": c, "secoes": []})
                if sub:
                    sub_atual = sub
                capitulos[-1]["secoes"].append({"subtitulo": sub_atual, "paragrafos": [[]]})
            elif sub and sub != sub_atual:
                sub_atual = sub
                capitulos[-1]["secoes"].append({"subtitulo": sub_atual, "paragrafos": [[]]})
            elif novo and capitulos[-1]["secoes"][-1]["paragrafos"][-1]:
                capitulos[-1]["secoes"][-1]["paragrafos"].append([])
            capitulos[-1]["secoes"][-1]["paragrafos"][-1].append({"v": v, "t": texto})

        saida = {"id": lid, "nome": info["nome"], "nome_pt": info["nome_pt"], "capitulos": capitulos}
        (DATA / f"{lid}.json").write_text(
            json.dumps(saida, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
        )
        info["traduzido"] = True
        print(f"{lid}: {len(capitulos)} capítulo(s), {len(lista)} versículo(s)")

    # marca livros com texto existente
    for l in livros:
        if (DATA / f"{l['id']}.json").exists():
            l["traduzido"] = True
    (DATA / "livros.json").write_text(
        "[\n" + ",\n".join("  " + json.dumps(l, ensure_ascii=False) for l in livros) + "\n]\n",
        encoding="utf-8",
    )
    atualizar_versao_cache()


def atualizar_versao_cache():
    h = hashlib.sha1()
    for p in sorted(DATA.glob("*.json")):
        h.update(p.name.encode())
        h.update(p.read_bytes())
    versao = h.hexdigest()[:10]
    sw = RAIZ / "sw.js"
    if sw.exists():
        txt = sw.read_text(encoding="utf-8")
        txt = re.sub(r"const DATA_VERSION = '[^']*';", f"const DATA_VERSION = '{versao}';", txt)
        sw.write_text(txt, encoding="utf-8")
    print(f"versão dos dados: {versao}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    converter(sys.argv[1:])
