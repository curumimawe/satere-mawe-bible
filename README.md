# Bíblia Sateré-Mawé

Site estático (GitHub Pages) para ler a Bíblia em Sateré-Mawé. Funciona sem internet e pode ser instalado como aplicativo (PWA) no Android e no iPhone.

## Como atualizar o texto

1. Gere os arquivos com o seu script e copie para `data/`
   (`livros.json` e um JSON por livro, ex.: `GEN.json`).
2. Rode:

   ```
   python3 scripts/atualizar_versao.py
   ```

   Isso atualiza a versão do cache em `sw.js`, para os aparelhos baixarem
   o texto novo na próxima vez que abrirem o site com internet.
3. Faça commit e push.

### Formato

- `livros.json`: `[{ "id", "nome", "nome_pt", "capitulos" }]`, na ordem bíblica
  (os 39 primeiros são o Antigo Testamento). Opcional: `"abrev"` com a abreviação
  em Sateré; sem ela o site cria uma abreviação automática.
- `<ID>.json`: `capitulos[] → { numero, secoes[] → { subtitulo, referencias?, paragrafos[][] → { v, ate?, t } } }`.
  - `ate`: versículos juntos, ex. `{ "v": 1, "ate": 2 }` aparece como "1-2".
  - `referencias`: passagens paralelas, mostradas em letra pequena abaixo do subtítulo.

## Estrutura

- `index.html`, `css/app.css`, `js/app.js`: o site (sem dependências, sem build).
- `sw.js`: guarda o site e todos os livros traduzidos no aparelho.
- `data/`: `livros.json` e um JSON por livro.
- Novas ações no popup do versículo: lista `ACOES_VERSICULO` em `js/app.js`.

Ao mudar HTML/CSS/JS, aumente `APP_VERSION` em `sw.js`.
