# Bíblia Sateré-Mawé

Site estático (GitHub Pages) para ler a Bíblia em Sateré-Mawé. Funciona sem internet e pode ser instalado como aplicativo (PWA) no Android e no iPhone.

## Como atualizar o texto

1. Exporte a planilha como texto separado por TAB, com as colunas
   `livro, capitulo, versiculo, subtitulo, novo_paragrafo, texto`
   (`livro` = nome em Sateré, igual ao campo `nome` de `data/livros.json`).
2. Rode:

   ```
   python3 scripts/csv_para_json.py dados/minha-traducao.tsv
   ```

   O script gera `data/<ID>.json`, marca o livro como `"traduzido": true`
   em `data/livros.json` e atualiza a versão do cache em `sw.js`, para
   os aparelhos baixarem o texto novo na próxima vez que abrirem com internet.
3. Faça commit e push.

`dados/seed-ienesi.tsv` é só um texto de teste (lorem ipsum) para Ienesi.

## Nomes dos livros

Em `data/livros.json`, só **Ienesi** tem o nome em Sateré. Os outros estão
como `[Nome em português]` (provisório). Troque `nome` pelo nome em Sateré e,
se quiser, preencha `abrev` com a abreviação em Sateré (usada no celular).

## Estrutura

- `index.html`, `css/app.css`, `js/app.js`: o site (sem dependências, sem build).
- `sw.js`: guarda o site e todos os livros traduzidos no aparelho.
- `data/`: `livros.json` e um JSON por livro.
- Novas ações no popup do versículo: lista `ACOES_VERSICULO` em `js/app.js`.

Ao mudar HTML/CSS/JS, aumente `APP_VERSION` em `sw.js`.
