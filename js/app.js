/* Bíblia Sateré-Mawé — aplicativo (sem dependências, sem build) */
(function () {
  'use strict';

  // Rótulos das seções da tela inicial (provisórios: a definir).
  var ROTULO_TESTAMENTO = { AT: 'Antigo Testamento', NT: 'Novo Testamento' };

  // ---------------------------------------------------------------
  // Ações do popup do versículo. Para criar uma ação nova (marcar,
  // compartilhar, anotar…), basta acrescentar um objeto nesta lista:
  //   { id, rotulo, icone (SVG interno), mostrar?(sel), executar(sel) }
  // "sel" traz: livro, capitulo, versiculos [{v, t}], referencia, texto
  // ---------------------------------------------------------------
  var ACOES_VERSICULO = [
    {
      id: 'copiar',
      rotulo: 'Copiar',
      icone: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
      executar: function (sel) {
        return copiarTexto(textoParaCopiar(sel)).then(function () {
          avisar('Copiado: ' + sel.referencia);
          fecharPainel();
        }, function () { avisar('Não foi possível copiar'); });
      }
    },
    {
      id: 'compartilhar',
      rotulo: 'Enviar',
      icone: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>',
      executar: function (sel) {
        var txt = textoParaCopiar(Object.assign({}, sel), true);
        if (navigator.share) {
          navigator.share({ text: txt }).then(fecharPainel, function () {});
        } else {
          window.open('https://wa.me/?text=' + encodeURIComponent(txt), '_blank', 'noopener');
          fecharPainel();
        }
      }
    },
    {
      id: 'nota',
      rotulo: 'Nota',
      icone: '<path d="M5 3h10l4 4v14H5z"/><path d="M14 3v5h5M8 12h8M8 16h5"/>',
      ativo: function (sel) { return !!notaDe(sel.livro.id, sel.capitulo, sel.versiculos[0].v); },
      executar: function (sel) {
        var k = chaveVs(sel.livro.id, sel.capitulo, sel.versiculos[0].v);
        var vs = sel.versiculos.map(function (x) { return x.v; });
        fecharPainel();
        abrirNotas(k, { vs: vs });
      }
    },
    {
      id: 'favoritar',
      rotulo: 'Favoritar',
      icone: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
      ativo: function (sel) { return sel.versiculos.every(function (x) { return marcas.favs[chaveVs(sel.livro.id, sel.capitulo, x.v)]; }); },
      executar: function (sel) {
        var tirar = this.ativo(sel);
        sel.versiculos.forEach(function (x) {
          var k = chaveVs(sel.livro.id, sel.capitulo, x.v);
          if (tirar) delete marcas.favs[k]; else marcas.favs[k] = Date.now();
        });
        gravarMarcas();
        avisar(tirar ? 'Removido dos favoritos' : 'Adicionado aos favoritos');
        fecharPainel();
      }
    }
  ];

  // Cores de destaque (a primeira linha do balão)
  var CORES = [
    { id: 'amarelo', nome: 'Amarelo' },
    { id: 'verde', nome: 'Verde' },
    { id: 'azul', nome: 'Azul' },
    { id: 'rosa', nome: 'Rosa' }
  ];

  var PADRAO = {
    nomes: 'sat',          // nomes dos livros na tela inicial: 'sat' ou 'pt'
    tema: 'auto',          // auto | claro | sepia | escuro
    fonte: 19,             // tamanho do texto de leitura (px)
    fonteTipo: 'serifa',   // serifa | sem-serifa
    numeros: true,         // mostrar números dos versículos
    subtitulos: true,      // mostrar subtítulos
    copiarRef: true,       // incluir a referência ao copiar
    telaLigada: false      // manter a tela ligada durante a leitura
  };

  var $app = document.getElementById('app');
  var $titulo = document.getElementById('topo-titulo');
  var $voltar = document.getElementById('btn-voltar');
  var $inicio = document.getElementById('btn-inicio');
  var $config = document.getElementById('btn-config');

  var config = carregarConfig();
  var livros = null;          // conteúdo de data/livros.json
  var cacheLivros = {};       // id -> Promise do JSON do livro
  var pilha = lerPilha();     // histórico interno, para "voltar" e "início"
  var rotaAtual = null;
  var selecao = null;         // versículos selecionados na leitura
  var instalarEvento = null;  // beforeinstallprompt (Android/Chrome)
  var wakeLock = null;
  // destaques e favoritos, salvos só no aparelho
  var marcas = Object.assign({ cores: {}, favs: {}, notas: {}, trechos: {} }, lerLocal('smb-marcas') || {});
  // marcas.trechos[id] = { cor, ts, partes: [{ k: 'GEN.1.6', ini, fim, txt }] }  (destaque de parte do versículo)
  // nota de trecho: marcas.notas['GEN.1.6.t<ts>'] = { vs, titulo, texto, html, ts, partes: [...] }
  function chaveBase(k) { return k.split('.').slice(0, 3).join('.'); }
  // notas: { "GEN.1.6": { vs: [6, 7], texto: "…", ts } } (a chave é o primeiro versículo)
  function notaDe(id, c, v) { return marcas.notas[chaveVs(id, c, v)]; }
  function chaveVs(id, c, v) { return id + '.' + c + '.' + v; }
  function gravarMarcas() { gravarLocal('smb-marcas', marcas); aplicarMarcas(); }

  // ================= utilidades =================
  function el(tag, attrs, filhos) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (attrs[k] == null || attrs[k] === false) continue;
      if (k === 'class') e.className = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    }
    (filhos || []).forEach(function (f) {
      if (f == null) return;
      e.appendChild(typeof f === 'string' || typeof f === 'number' ? document.createTextNode(String(f)) : f);
    });
    return e;
  }
  function svg(d) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>'; }
  var SETA_E = '<path d="M15 5l-7 7 7 7"/>', SETA_D = '<path d="M9 5l7 7-7 7"/>';

  function carregarConfig() {
    try { return Object.assign({}, PADRAO, JSON.parse(localStorage.getItem('smb-config') || '{}')); }
    catch (e) { return Object.assign({}, PADRAO); }
  }
  function salvarConfig() {
    try { localStorage.setItem('smb-config', JSON.stringify(config)); } catch (e) {}
    aplicarConfig();
  }
  function aplicarConfig() {
    var r = document.documentElement;
    if (config.tema === 'auto') delete r.dataset.tema; else r.dataset.tema = config.tema;
    r.dataset.fonteTipo = config.fonteTipo;
    r.style.setProperty('--fs-leitura', config.fonte + 'px');
    document.body.classList.toggle('sem-numeros', !config.numeros);
    document.body.classList.toggle('sem-subtitulos', !config.subtitulos);
    var cor = getComputedStyle(r).getPropertyValue('--bg').trim();
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta && cor) meta.setAttribute('content', cor);
  }

  function lerLocal(chave) { try { return JSON.parse(localStorage.getItem(chave)); } catch (e) { return null; } }
  function gravarLocal(chave, v) { try { localStorage.setItem(chave, JSON.stringify(v)); } catch (e) {} }

  function avisar(msg) {
    var a = document.getElementById('aviso');
    a.textContent = msg; a.hidden = false;
    clearTimeout(avisar.t);
    avisar.t = setTimeout(function () { a.hidden = true; }, 2200);
  }

  function copiarTexto(txt) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(txt);
    return new Promise(function (ok, erro) {
      var t = el('textarea', { readonly: true, style: 'position:fixed;top:-1000px;opacity:0' });
      t.value = txt; document.body.appendChild(t); t.select();
      try { document.execCommand('copy') ? ok() : erro(); } catch (e) { erro(e); }
      t.remove();
    });
  }

  // nome do livro: Sateré ou português; placeholders vêm entre [colchetes]
  function ehProvisorio(l) { return !l.nome || l.nome.charAt(0) === '['; }
  function nomeSat(l) { return ehProvisorio(l) ? l.nome_pt : l.nome; }
  function nomeLivro(l) { return config.nomes === 'pt' ? l.nome_pt : nomeSat(l); }
  function abrevLivro(l) {
    if (config.nomes === 'pt' || ehProvisorio(l)) return l.abrev_pt;
    return l.abrev || l.abrevAuto || l.nome.slice(0, 3);
  }

  // ================= dados =================
  function carregarLivros() {
    return fetch('data/livros.json').then(function (r) {
      if (!r.ok) throw new Error(r.status); return r.json();
    }).then(function (d) { livros = prepararLivros(d); return livros; });
  }

  // Abreviações em português (usadas no celular quando os nomes estão em português)
  var ABREV_PT = {
    GEN: 'Gn', EXO: 'Êx', LEV: 'Lv', NUM: 'Nm', DEU: 'Dt', JOS: 'Js', JDG: 'Jz', RUT: 'Rt', '1SA': '1Sm', '2SA': '2Sm',
    '1KI': '1Rs', '2KI': '2Rs', '1CH': '1Cr', '2CH': '2Cr', EZR: 'Ed', NEH: 'Ne', EST: 'Et', JOB: 'Jó', PSA: 'Sl', PRO: 'Pv',
    ECC: 'Ec', SNG: 'Ct', ISA: 'Is', JER: 'Jr', LAM: 'Lm', EZK: 'Ez', DAN: 'Dn', HOS: 'Os', JOL: 'Jl', AMO: 'Am', OBA: 'Ob',
    JON: 'Jn', MIC: 'Mq', NAM: 'Na', HAB: 'Hc', ZEP: 'Sf', HAG: 'Ag', ZEC: 'Zc', MAL: 'Ml', MAT: 'Mt', MRK: 'Mc', LUK: 'Lc',
    JHN: 'Jo', ACT: 'At', ROM: 'Rm', '1CO': '1Co', '2CO': '2Co', GAL: 'Gl', EPH: 'Ef', PHP: 'Fp', COL: 'Cl', '1TH': '1Ts',
    '2TH': '2Ts', '1TI': '1Tm', '2TI': '2Tm', TIT: 'Tt', PHM: 'Fm', HEB: 'Hb', JAS: 'Tg', '1PE': '1Pe', '2PE': '2Pe',
    '1JN': '1Jo', '2JN': '2Jo', '3JN': '3Jo', JUD: 'Jd', REV: 'Ap'
  };
  // Completa o que livros.json não traz: testamento, abreviações e se tem texto.
  // Se um livro trouxer "abrev" (abreviação em Sateré), ela é usada no lugar da automática.
  function prepararLivros(lista) {
    lista.forEach(function (l, i) {
      if (!l.testamento) l.testamento = i < 39 ? 'AT' : 'NT';
      if (!l.abrev_pt) l.abrev_pt = ABREV_PT[l.id] || l.id;
      if (l.traduzido === undefined) l.traduzido = true;
    });
    gerarAbrevSat(lista.filter(function (l) { return !l.abrev && !ehProvisorio(l); }));
    return lista;
  }
  // Abreviação automática em Sateré: número do livro (1, 2, 3) + começo da palavra principal.
  // Se duas ficarem iguais, acrescenta letras até ficarem diferentes.
  function gerarAbrevSat(lista) {
    // só letras (o saltillo ꞌ também conta como letra no Unicode, então sai à parte)
    function letras(p) { return p.replace(/[^\p{L}]|[\uA78B\uA78C]/gu, ''); }
    var info = lista.map(function (l) {
      var num = /^\d/.test(l.id) ? l.id.charAt(0) : '';
      var pal = l.nome.split(/\s+/);
      var principal;
      if (num) {
        var resto = pal.filter(function (p) { return p !== 'Etiat'; });
        principal = letras(resto[resto.length - 1]);
      } else {
        principal = letras(pal[0]);
      }
      var extra = num ? '' : pal.slice(1).map(function (p) { return letras(p).charAt(0); }).join('');
      return { l: l, num: num, principal: principal, extra: extra, n: 3 };
    });
    function montar(x) {
      if (x.comExtra) return x.principal.slice(0, 3) + x.extra.charAt(0);
      return x.num + x.principal.slice(0, x.num ? x.n - 1 : x.n);
    }
    for (var volta = 0; volta < 6; volta++) {
      var vistos = {};
      info.forEach(function (x) { var a = montar(x); (vistos[a] = vistos[a] || []).push(x); });
      var repetiu = false;
      Object.keys(vistos).forEach(function (a) {
        if (vistos[a].length < 2) return;
        repetiu = true;
        var g = vistos[a];
        // mesma palavra principal (ex.: Iesui …): usa a inicial da palavra seguinte
        var iguais = g.every(function (x) { return x.principal === g[0].principal; });
        g.forEach(function (x) { if (iguais) x.comExtra = true; else x.n++; });
      });
      if (!repetiu) break;
    }
    info.forEach(function (x) { x.l.abrevAuto = montar(x); });
  }
  function livroPorId(id) {
    for (var i = 0; i < livros.length; i++) if (livros[i].id === id) return livros[i];
    return null;
  }
  function carregarLivro(id) {
    if (!cacheLivros[id]) {
      cacheLivros[id] = fetch('data/' + id + '.json').then(function (r) {
        if (!r.ok) throw new Error(r.status); return r.json();
      }).catch(function (e) { delete cacheLivros[id]; throw e; });
    }
    return cacheLivros[id];
  }

  // ================= rotas e histórico =================
  // #/            início
  // #/GEN         capítulos de um livro
  // #/GEN/3       leitura
  // #/config      configurações
  function rotaDe(hash) {
    var p = (hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
    if (!p.length) return { tipo: 'inicio', hash: '#/' };
    if (p[0] === 'config') return { tipo: 'config', hash: '#/config' };
    if (p[0] === 'marcados') {
      var aba = p[1] === 'destaques' || p[1] === 'notas' ? p[1] : 'favoritos';
      return { tipo: 'marcados', aba: aba, hash: '#/marcados' + (aba === 'favoritos' ? '' : '/' + aba) };
    }
    if (p[0] === 'busca') {
      var q = p[1] ? decodeURIComponent(p.slice(1).join('/')) : '';
      return { tipo: 'busca', q: q, hash: '#/busca' + (q ? '/' + encodeURIComponent(q) : '') };
    }
    var id = p[0].toUpperCase();
    if (p.length === 1) return { tipo: 'livro', id: id, hash: '#/' + id };
    var c = parseInt(p[1], 10) || 1, v = parseInt(p[2], 10) || 0;
    return { tipo: 'leitura', id: id, cap: c, v: v, hash: '#/' + id + '/' + c + (v ? '/' + v : '') };
  }
  function pai(rota) {
    if (rota.tipo === 'leitura') return '#/' + rota.id;
    return '#/';
  }
  // telas que voltam para onde a pessoa estava (não para um "pai" fixo)
  var VOLTA_HISTORICO = { config: 1, busca: 1, marcados: 1 };
  function lerPilha() { try { return JSON.parse(sessionStorage.getItem('smb-pilha')) || []; } catch (e) { return []; } }
  function gravarPilha() { try { sessionStorage.setItem('smb-pilha', JSON.stringify(pilha.slice(-50))); } catch (e) {} }

  function ir(hash) { if (location.hash !== hash) location.hash = hash; }
  function substituir(hash) {
    pilha[pilha.length - 1] = hash; gravarPilha();
    location.replace(hash);
  }
  function voltar() {
    if (!rotaAtual) return;
    if (VOLTA_HISTORICO[rotaAtual.tipo]) {
      if (pilha.length > 1) history.back(); else substituir('#/');
      return;
    }
    // veio da busca ou de "meus versículos": volta para lá
    var anterior = pilha.length > 1 && rotaDe(pilha[pilha.length - 2]);
    if (anterior && (anterior.tipo === 'busca' || anterior.tipo === 'marcados')) return history.back();
    var alvo = pai(rotaAtual);
    if (pilha.length > 1 && pilha[pilha.length - 2] === alvo) history.back();
    else substituir(alvo);
  }
  function irInicio() {
    var i = pilha.lastIndexOf('#/');
    if (i >= 0 && i < pilha.length - 1) history.go(-(pilha.length - 1 - i));
    else substituir('#/');
  }

  window.addEventListener('hashchange', function () {
    var h = rotaDe(location.hash).hash;
    if (pilha.length > 1 && pilha[pilha.length - 2] === h) pilha.pop();
    else if (pilha[pilha.length - 1] !== h) pilha.push(h);
    gravarPilha();
    mostrar();
  });

  $voltar.addEventListener('click', voltar);
  document.getElementById('logo').addEventListener('click', function (e) { e.preventDefault(); irInicio(); });
  $inicio.addEventListener('click', irInicio);
  $config.addEventListener('click', function () { ir('#/config'); });
  var $busca = document.getElementById('btn-busca');
  $busca.addEventListener('click', function () { ir('#/busca'); });
  // barra inferior: "Bíblia" volta para a tela inicial; as outras abrem sua tela
  document.getElementById('barra').addEventListener('click', function (e) {
    var a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.aba === 'biblia') return irInicio();
    var destino = a.getAttribute('href');
    if (rotaAtual && rotaAtual.hash.indexOf(destino) === 0) return;
    // trocar entre abas não empilha histórico
    if (rotaAtual && VOLTA_HISTORICO[rotaAtual.tipo]) substituir(destino); else ir(destino);
  });

  function mostrar() {
    var rota = rotaDe(location.hash);
    var mesmaPagina = rotaAtual && rotaAtual.tipo === rota.tipo && rotaAtual.hash.split('/').slice(0, 3).join('/') === rota.hash.split('/').slice(0, 3).join('/');
    if (rotaAtual && rotaAtual.tipo === 'busca' && rota.tipo === 'busca') { rotaAtual = rota; return; }
    rotaAtual = rota;
    fecharPainel();
    $voltar.hidden = rota.tipo === 'inicio';
    $inicio.hidden = rota.tipo === 'inicio' || rota.tipo === 'livro';
    $config.hidden = rota.tipo === 'config';
    $busca.hidden = rota.tipo === 'busca';
    document.body.dataset.rota = rota.tipo;
    var aba = { busca: 'busca', marcados: 'marcados', config: 'config' }[rota.tipo] || 'biblia';
    document.querySelectorAll('#barra a').forEach(function (a) {
      if (a.dataset.aba === aba) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    $titulo.classList.remove('clicavel');
    $titulo.onclick = null;
    fecharPular();
    document.body.classList.remove('notas-abertas');
    if (rota.tipo !== 'leitura') { capAtual = null; $notas = null; notaEditando = null; document.body.classList.remove('editando-nota'); }
    if (!mesmaPagina) window.scrollTo(0, 0);
    liberarTela();

    if (rota.tipo === 'inicio') return telaInicio();
    if (rota.tipo === 'config') return telaConfig();
    if (rota.tipo === 'busca') return telaBusca(rota.q);
    if (rota.tipo === 'marcados') return telaMarcados(rota.aba);
    var livro = livroPorId(rota.id);
    if (!livro) return substituir('#/');
    if (rota.tipo === 'livro') return telaCapitulos(livro);
    if (rota.cap < 1 || rota.cap > livro.capitulos) return substituir('#/' + livro.id + '/1');
    return telaLeitura(livro, rota.cap, rota.v);
  }

  function trocar(conteudo, titulo, pular) {
    $titulo.textContent = titulo || '';
    if (pular) {
      $titulo.appendChild(el('span', { class: 'caret', html: svg('<path d="M7 10l5 5 5-5"/>') }));
      $titulo.classList.add('clicavel');
      $titulo.setAttribute('aria-label', titulo + ': ir para outro livro ou capítulo');
      $titulo.onclick = function () { abrirPular(pular); };
    } else $titulo.removeAttribute('aria-label');
    document.title = titulo ? titulo + ' · Bíblia Sateré-Mawé' : 'Bíblia Sateré-Mawé';
    $app.replaceChildren(conteudo);
  }

  // ================= tela inicial =================
  function telaInicio() {
    var frag = document.createDocumentFragment();
    var ultimo = lerLocal('smb-ultimo');
    var lu = ultimo && livroPorId(ultimo.id);
    if (lu) {
      frag.appendChild(el('a', { class: 'continuar', href: '#/' + lu.id + '/' + ultimo.cap }, [
        el('span', null, [el('small', null, ['Continuar lendo']), el('strong', null, [nomeLivro(lu) + ' ' + ultimo.cap])]),
        el('span', { html: svg(SETA_D) })
      ]));
    }

    var wrap = el('div', { class: 'testamentos' });
    ['AT', 'NT'].forEach(function (t) {
      var grade = el('div', { class: 'grade-livros' });
      livros.filter(function (l) { return l.testamento === t; }).forEach(function (l) {
        var nome = nomeLivro(l);
        grade.appendChild(el('a', {
          class: 'livro' + (l.traduzido ? '' : ' sem-texto'), href: '#/' + l.id,
          'aria-label': nome + (l.traduzido ? '' : ' (ainda sem texto)'), title: nome
        }, [el('span', { class: 'abrev' }, [abrevLivro(l)]), el('span', { class: 'nome-completo' }, [nome])]));
      });
      wrap.appendChild(el('section', { class: 'testamento ' + t.toLowerCase() }, [el('h2', null, [ROTULO_TESTAMENTO[t]]), grade]));
    });
    frag.appendChild(wrap);
    trocar(frag, 'Bíblia Sateré-Mawé');
  }

  // ================= grade de capítulos =================
  function cabLivro(l) {
    return el('header', { class: 'cab-livro' }, [el('h1', null, [nomeSat(l)]), el('p', null, [l.nome_pt])]);
  }
  function telaCapitulos(l) {
    var ultimo = lerLocal('smb-ultimo');
    var frag = document.createDocumentFragment();
    frag.appendChild(cabLivro(l));
    var grade = el('nav', { class: 'grade-caps', 'aria-label': 'Capítulos' });
    for (var c = 1; c <= l.capitulos; c++) {
      grade.appendChild(el('a', {
        class: 'cap' + (ultimo && ultimo.id === l.id && ultimo.cap === c ? ' atual' : '') + (l.traduzido ? '' : ' sem-texto'),
        href: '#/' + l.id + '/' + c
      }, [c]));
    }
    frag.appendChild(grade);
    if (!l.traduzido) frag.appendChild(el('p', { class: 'nota-livro' }, ['Este livro ainda não tem texto publicado.']));
    trocar(frag, nomeSat(l), { id: l.id });
  }

  // ================= leitura =================
  function telaLeitura(l, c, vAlvo) {
    var titulo = nomeSat(l) + ' ' + c;
    gravarLocal('smb-ultimo', { id: l.id, cap: c });
    var wrap = el('article', { class: 'leitura' });
    wrap.appendChild(cabLivro(l));
    wrap.appendChild(navCap(l, c, false));
    var texto = el('div', { class: 'texto', lang: 'mav' }, [el('p', { class: 'carregando' }, ['Carregando…'])]);
    wrap.appendChild(texto);
    wrap.appendChild(navCap(l, c, true));
    capAtual = null; notaEditando = null;
    $notas = el('aside', { class: 'notas', 'aria-label': 'Notas' });
    var fab = el('button', {
      type: 'button', class: 'fab-notas', 'aria-label': 'Notas', html: svg('<path d="M5 3h10l4 4v14H5z"/><path d="M14 3v5h5M8 12h8M8 16h5"/>'),
      onclick: function () { alternarNotas(); }
    });
    trocar(el('div', { class: 'leitura-layout' }, [wrap, $notas, fab]), titulo, { id: l.id, cap: c });
    atualizarFab();
    ativarArraste(wrap, texto, l, c);
    prenderTela();

    carregarLivro(l.id).then(function (dados) {
      if (rotaAtual.tipo !== 'leitura' || rotaAtual.id !== l.id || rotaAtual.cap !== c) return;
      var cap = null;
      for (var i = 0; i < dados.capitulos.length; i++) if (dados.capitulos[i].numero === c) cap = dados.capitulos[i];
      texto.replaceChildren(cap ? montarCapitulo(cap, l) : el('p', { class: 'vazio' }, ['Este capítulo ainda não tem texto publicado.']));
      capAtual = cap ? { livro: l, cap: cap } : null;
      aplicarMarcas();
      desenharNotas();
      if (vAlvo) irParaVersiculo(vAlvo);
    }, function () {
      if (rotaAtual.tipo !== 'leitura' || rotaAtual.id !== l.id || rotaAtual.cap !== c) return;
      texto.replaceChildren(el('p', { class: 'vazio' }, [
        l.traduzido ? 'Não foi possível abrir este texto. Verifique a conexão e tente de novo.' : 'Este livro ainda não tem texto publicado.'
      ]));
    });
  }

  // ================= notas =================
  var capAtual = null;   // { livro, cap } do capítulo aberto
  var $notas = null;
  var notaEditando = null; // { k, vs, nova }
  var telaGrande = window.matchMedia('(min-width: 1000px)');

  function notasAbertas() {
    return telaGrande.matches ? !document.body.classList.contains('notas-fechadas') : document.body.classList.contains('notas-abertas');
  }
  function alternarNotas(abrir) {
    if (abrir === undefined) abrir = !notasAbertas();
    if (telaGrande.matches) {
      document.body.classList.toggle('notas-fechadas', !abrir);
      gravarLocal('smb-notas-fechadas', !abrir);
    } else {
      document.body.classList.toggle('notas-abertas', abrir);
      window.scrollTo(0, 0);
    }
    atualizarFab();
  }
  function atualizarFab() {
    var fab = $app.querySelector('.fab-notas');
    if (!fab) return;
    var aberto = notasAbertas();
    // aberto no celular: o botão volta para o texto
    fab.innerHTML = aberto
      ? svg(telaGrande.matches ? '<path d="M13 6l6 6-6 6M5 12h14"/>' : '<path d="M2 5.5C4.5 4 8 4 12 6c4-2 7.5-2 10-.5V19c-2.5-1.5-6-1.5-10 .5-4-2-7.5-2-10-.5z"/><path d="M12 6v13.5"/>')
      : svg('<path d="M5 3h10l4 4v14H5z"/><path d="M14 3v5h5M8 12h8M8 16h5"/>');
    fab.setAttribute('aria-label', aberto ? (telaGrande.matches ? 'Esconder notas' : 'Voltar ao texto') : 'Abrir notas');
    fab.classList.toggle('ativo', aberto);
  }
  telaGrande.addEventListener('change', atualizarFab);
  if (lerLocal('smb-notas-fechadas')) document.body.classList.add('notas-fechadas');

  // abre o painel; com k, rola até a nota (e edita, se for nova ou se pedir)
  function abrirNotas(k, nova) {
    if (nova) {
      var existente = marcas.notas[k];
      if (!existente) {
        // a nota é criada na hora, com o título igual ao texto do versículo (já selecionado para trocar)
        marcas.notas[k] = { vs: nova.vs, titulo: nova.titulo || textoVersos(nova.vs).texto, texto: '', ts: Date.now() };
        if (nova.partes) marcas.notas[k].partes = nova.partes;
        gravarLocal('smb-marcas', marcas);
        aplicarMarcas();
      }
      notaEditando = { k: k, vs: marcas.notas[k].vs, selecionarTitulo: !existente };
    }
    alternarNotas(true);
    desenharNotas();
    var card = $notas && $notas.querySelector('[data-k="' + k + '"]');
    if (card) {
      card.scrollIntoView({ block: 'center', behavior: 'smooth' });
      card.classList.remove('piscar'); void card.offsetWidth; card.classList.add('piscar');
      var tit = card.querySelector('.nota-campo-titulo');
      if (tit && notaEditando && notaEditando.selecionarTitulo) { tit.focus(); tit.select(); notaEditando.selecionarTitulo = false; }
      else { var ed = card.querySelector('.nota-editor'); if (ed) ed.focus(); }
    }
  }

  function textoVersos(vs) {
    var mapa = {};
    capAtual.cap.secoes.forEach(function (s) { s.paragrafos.forEach(function (p) { p.forEach(function (x) { mapa[x.v] = x; }); }); });
    var todos = [], partes = [];
    vs.forEach(function (v) {
      var x = mapa[v]; if (!x) return;
      for (var n = x.v; n <= (x.ate || x.v); n++) todos.push(n);
      partes.push((vs.length > 1 ? numVs(x) + ' ' : '') + x.t);
    });
    return { ref: capAtual.cap.numero + ':' + intervalos(todos.length ? todos : vs), texto: partes.join(' ') };
  }

  function desenharNotas() {
    if (!$notas || !capAtual) return;
    document.body.classList.toggle('editando-nota', !!notaEditando);
    var pre = capAtual.livro.id + '.' + capAtual.cap.numero + '.';
    var chaves = Object.keys(marcas.notas).filter(function (k) { return k.indexOf(pre) === 0; });
    chaves.sort(function (a, b) { return +a.split('.')[2] - +b.split('.')[2]; });
    var lista = el('div', { class: 'notas-lista' });
    chaves.forEach(function (k) {
      var n = marcas.notas[k];
      lista.appendChild(cartaoNota(k, n));
    });
    $notas.replaceChildren(
      el('h2', { class: 'notas-titulo' }, ['Notas · ' + nomeSat(capAtual.livro) + ' ' + capAtual.cap.numero]),
      chaves.length ? lista : el('p', { class: 'notas-vazio' }, ['Nenhuma nota neste capítulo. Toque num versículo e depois em “Nota”.'])
    );
  }

  function cartaoNota(k, n) {
    var info = textoVersos(n.vs);
    var v = +k.split('.')[2];
    var editando = notaEditando && notaEditando.k === k;
    var card = el('article', { class: 'nota' + (editando ? ' editando' : ''), 'data-k': k });
    var cab = el('div', { class: 'nota-cab' }, [
      el('button', { type: 'button', class: 'nota-ref', title: 'Ir para o versículo', onclick: function () {
        if (!telaGrande.matches) alternarNotas(false);
        irParaVersiculo(v);
      } }, [info.ref])
    ]);
    if (!editando) {
      cab.appendChild(el('button', { type: 'button', class: 'nota-btn', 'aria-label': 'Editar nota', html: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
        onclick: function () { notaEditando = { k: k, vs: n.vs }; desenharNotas(); focar(k); } }));
      cab.appendChild(el('button', { type: 'button', class: 'nota-btn', 'aria-label': 'Excluir nota', html: svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
        onclick: function () { confirmarExclusao(card, k); } }));
    }
    card.appendChild(cab);
    var titulo = n.titulo != null ? n.titulo : info.texto; // notas antigas não têm título
    if (editando) {
      var campoTitulo = el('textarea', { class: 'nota-campo-titulo', rows: 2, placeholder: 'Título', 'aria-label': 'Título da nota' });
      campoTitulo.value = titulo;
      campoTitulo.rows = Math.max(1, Math.min(3, Math.ceil(titulo.length / 40)));
      card.appendChild(campoTitulo);
      var editor = el('div', { class: 'nota-editor', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true',
        'aria-label': 'Descrição da nota', 'data-placeholder': 'Descrição…' });
      editor.innerHTML = htmlDaNota(n);
      card.appendChild(barraFormatacao(editor));
      card.appendChild(editor);
      card.appendChild(el('div', { class: 'nota-acoes' }, [
        el('button', { type: 'button', class: 'btn sec', onclick: function () { notaEditando = null; desenharNotas(); } }, ['Cancelar']),
        el('button', { type: 'button', class: 'btn', onclick: function () {
          var html = limparHtml(editor.innerHTML), tt = campoTitulo.value.trim();
          var plano = textoPlano(html);
          notaEditando = null;
          marcas.notas[k] = Object.assign({}, n, { titulo: tt || info.texto, texto: plano, html: plano ? html : '', ts: Date.now() });
          gravarMarcas();
          avisar('Nota salva');
        } }, ['Salvar'])
      ]));
    } else {
      card.appendChild(el('p', { class: 'nota-titulo' }, [titulo]));
      if (n.texto) card.appendChild(el('div', { class: 'nota-texto', html: htmlDaNota(n) }));
    }
    return card;
  }
  function focar(k) {
    var ed = $notas.querySelector('[data-k="' + k + '"] .nota-editor');
    if (!ed) return;
    ed.focus();
    var r = document.createRange(); r.selectNodeContents(ed); r.collapse(false);
    var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
  }

  // ---- formatação da descrição (salva como HTML limpo) ----
  var FORMATOS = [
    { cmd: 'bold', rot: 'Negrito', html: '<b>N</b>' },
    { cmd: 'italic', rot: 'Itálico', html: '<i>I</i>' },
    { cmd: 'underline', rot: 'Sublinhado', html: '<u>S</u>' },
    { cmd: 'strikeThrough', rot: 'Riscado', html: '<s>R</s>' },
    { cmd: 'destaque', rot: 'Destacar', html: svg('<path d="M4 20h7M14 4l6 6-8 8H6v-6z"/>') },
    { cmd: 'tamanho', valor: 2, rot: 'Texto pequeno', html: '<span style="font-size:11px">A</span>' },
    { cmd: 'tamanho', valor: 3, rot: 'Texto normal', html: '<span style="font-size:14px">A</span>' },
    { cmd: 'tamanho', valor: 5, rot: 'Texto grande', html: '<span style="font-size:18px">A</span>' },
    { cmd: 'insertUnorderedList', rot: 'Lista', html: svg('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>') },
    { cmd: 'removeFormat', rot: 'Limpar formatação', html: svg('<path d="M6 4h12M12 4l-3 16M4 20l16-16"/>') }
  ];
  function barraFormatacao(editor) {
    var barra = el('div', { class: 'nota-barra', role: 'toolbar', 'aria-label': 'Formatação' });
    FORMATOS.forEach(function (f) {
      barra.appendChild(el('button', {
        type: 'button', class: 'fmt', title: f.rot, 'aria-label': f.rot, html: f.html,
        // mousedown evita que o editor perca a seleção
        onmousedown: function (e) { e.preventDefault(); },
        onclick: function (e) {
          e.preventDefault();
          editor.focus();
          if (f.cmd === 'destaque') {
            var dentro = document.queryCommandValue('backColor');
            var ligado = dentro && !/^(transparent|rgba\(0, 0, 0, 0\)|rgb\(255, 255, 255\))$/.test(dentro);
            document.execCommand('styleWithCSS', false, true);
            document.execCommand('backColor', false, ligado && /253, 230, 138|fde68a/i.test(dentro) ? 'transparent' : '#fde68a');
            document.execCommand('styleWithCSS', false, false);
          } else if (f.cmd === 'tamanho') {
            document.execCommand('styleWithCSS', false, false);
            document.execCommand('fontSize', false, String(f.valor));
          } else {
            document.execCommand(f.cmd, false, null);
          }
        }
      }));
    });
    return barra;
  }
  // texto antigo (sem formatação) vira HTML seguro
  function htmlDaNota(n) {
    if (n.html) return limparHtml(n.html);
    var d = document.createElement('div'); d.textContent = n.texto || '';
    return d.innerHTML.replace(/\n/g, '<br>');
  }
  function textoPlano(html) {
    var d = document.createElement('div'); d.innerHTML = html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n');
    return d.textContent.replace(/\n{3,}/g, '\n\n').trim();
  }
  // só deixa passar a formatação conhecida; tira scripts, links, estilos estranhos etc.
  var TAGS_OK = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's', MARK: 'mark',
    BR: 'br', P: 'p', DIV: 'div', UL: 'ul', OL: 'ol', LI: 'li' };
  function limparHtml(html) {
    // documento inerte: nada do HTML salvo é carregado ou executado ao ler
    var origem = new DOMParser().parseFromString('<body>' + (html || '') + '</body>', 'text/html').body;
    var destino = document.createElement('div');
    function copiar(de, para) {
      Array.prototype.forEach.call(de.childNodes, function (no) {
        if (no.nodeType === 3) { para.appendChild(document.createTextNode(no.nodeValue)); return; }
        if (no.nodeType !== 1) return;
        var tag = no.tagName, alvo = para;
        if (/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|TEMPLATE)$/.test(tag)) return;
        var nome = TAGS_OK[tag];
        if (tag === 'FONT' && /^[1-7]$/.test(no.getAttribute('size') || '')) {
          alvo = para.appendChild(document.createElement('font'));
          alvo.setAttribute('size', no.getAttribute('size'));
        } else if (nome) {
          alvo = para.appendChild(document.createElement(nome));
        }
        // estilos vindos do editor: negrito, itálico, riscado, destaque e tamanho
        var st = no.style || {};
        if (st.backgroundColor && !/transparent|rgba\(0, 0, 0, 0\)/.test(st.backgroundColor)) alvo = alvo.appendChild(document.createElement('mark'));
        if (st.fontWeight === 'bold' || +st.fontWeight >= 600) alvo = alvo.appendChild(document.createElement('b'));
        if (st.fontStyle === 'italic') alvo = alvo.appendChild(document.createElement('i'));
        if (/line-through/.test(st.textDecoration || st.textDecorationLine || '')) alvo = alvo.appendChild(document.createElement('s'));
        if (/underline/.test(st.textDecoration || st.textDecorationLine || '')) alvo = alvo.appendChild(document.createElement('u'));
        if (!nome || nome !== 'br') copiar(no, alvo);
      });
    }
    copiar(origem, destino);
    return destino.innerHTML;
  }
  function confirmarExclusao(card, k) {
    if (card.querySelector('.nota-confirma')) return;
    card.appendChild(el('div', { class: 'nota-confirma' }, [
      el('span', null, ['Excluir esta nota?']),
      el('button', { type: 'button', class: 'btn sec', onclick: function () { this.parentNode.remove(); } }, ['Cancelar']),
      el('button', { type: 'button', class: 'btn perigo', onclick: function () {
        delete marcas.notas[k]; gravarMarcas(); avisar('Nota excluída');
      } }, ['Excluir'])
    ]));
  }

  function irParaVersiculo(v) {
    var alvos = Array.prototype.filter.call($app.querySelectorAll('.vs'), function (s) {
      var a = +s.dataset.v, b = +(s.dataset.ate || a);
      return v >= a && v <= b;
    });
    if (!alvos.length) return;
    var r = alvos[0].getBoundingClientRect();
    var topo = document.getElementById('topo').offsetHeight;
    window.scrollTo(0, Math.max(0, window.scrollY + r.top - topo - 70));
    alvos.forEach(function (a) { a.classList.remove('piscar'); void a.offsetWidth; a.classList.add('piscar'); });
  }
  // pinta destaques, estrelas e notas no capítulo aberto
  function aplicarMarcas() {
    if (!rotaAtual || rotaAtual.tipo !== 'leitura') return;
    var pre = rotaAtual.id + '.' + rotaAtual.cap + '.';
    var porVerso = partesDoCapitulo(pre);
    $app.querySelectorAll('.vs').forEach(function (s) {
      var k = pre + s.dataset.v;
      if (marcas.cores[k]) s.dataset.cor = marcas.cores[k]; else delete s.dataset.cor;
      s.classList.toggle('fav', !!marcas.favs[k]);
      pintarVerso(s, porVerso[k] || [], marcas.notas[k] ? k : null);
    });
    iconesNaMargem();
    if (capAtual) desenharNotas();
  }
  // marca invisível onde a nota começa; o ícone fica na margem esquerda, na mesma linha
  function iconeNota(k, inteira) {
    return el('span', { class: 'nota-ancora' + (inteira ? ' inteira' : ''), 'data-k': k });
  }
  var observarTexto = window.ResizeObserver ? new ResizeObserver(function (ent) { ent.forEach(function (e) { iconesNaMargem(e.target); }); }) : null;
  function iconesNaMargem(texto) {
    texto = texto || $app.querySelector('.leitura .texto');
    if (!texto) return;
    if (observarTexto && !texto._observado) { texto._observado = true; observarTexto.observe(texto); }
    texto.querySelectorAll(':scope > .nota-margem').forEach(function (b) { b.remove(); });
    var base = texto.getBoundingClientRect(), linhas = [];
    texto.querySelectorAll('.nota-ancora').forEach(function (a) {
      var r = a.getBoundingClientRect();
      if (!r.height) return;
      var meio = r.top + r.height / 2 - base.top;
      var mesma = linhas.filter(function (x) { return Math.abs(x.meio - meio) < r.height / 2; })[0];
      if (mesma) mesma.chaves.push(a.dataset.k); else linhas.push({ meio: meio, chaves: [a.dataset.k] });
    });
    linhas.forEach(function (x) {
      var b = el('button', {
        type: 'button', class: 'nota-ico nota-margem', 'aria-label': x.chaves.length > 1 ? x.chaves.length + ' notas' : 'Ver nota',
        html: svg('<path d="M5 3h10l4 4v14H5z"/><path d="M14 3v5h5M8 12h8M8 16h5"/>') + (x.chaves.length > 1 ? '<b>' + x.chaves.length + '</b>' : ''),
        onclick: function (e) { e.stopPropagation(); abrirNotas(x.chaves[0]); }
      });
      b.style.top = x.meio + 'px';
      texto.appendChild(b);
    });
  }
  // trechos (destaques e notas) que caem em cada versículo do capítulo
  function partesDoCapitulo(pre) {
    var r = {};
    function add(p, item) { if (p && p.k && p.k.indexOf(pre) === 0) (r[p.k] = r[p.k] || []).push(Object.assign({ p: p }, item)); }
    Object.keys(marcas.trechos || {}).forEach(function (id) {
      var d = marcas.trechos[id];
      (d.partes || []).forEach(function (p) { add(p, { tipo: 'cor', id: id, cor: d.cor, ts: d.ts || 0 }); });
    });
    Object.keys(marcas.notas).forEach(function (k) {
      var n = marcas.notas[k];
      (n.partes || []).forEach(function (p, i) { add(p, { tipo: 'nota', id: k, primeira: i === 0 }); });
    });
    return r;
  }
  // acha o trecho no texto atual; se a tradução mudou, procura o mesmo texto; se não achar, vale o versículo inteiro
  function resolverTrecho(t, p) {
    if (p.txt && t.slice(p.ini, p.fim) === p.txt) return { ini: p.ini, fim: p.fim };
    if (p.txt) {
      var melhor = -1, i = t.indexOf(p.txt);
      while (i >= 0) { if (melhor < 0 || Math.abs(i - p.ini) < Math.abs(melhor - p.ini)) melhor = i; i = t.indexOf(p.txt, i + 1); }
      if (melhor >= 0) return { ini: melhor, fim: melhor + p.txt.length };
    }
    return { ini: 0, fim: t.length };
  }
  function pintarVerso(s, lista, kInteira) {
    var t = s._t;
    if (t != null && (lista.length || s._partido)) {
      Array.prototype.slice.call(s.childNodes).forEach(function (n) { if (!(n.classList && n.classList.contains('vn'))) n.remove(); });
      var cortes = [0, t.length];
      var itens = lista.map(function (x) { var q = resolverTrecho(t, x.p); cortes.push(q.ini, q.fim); return Object.assign({}, x, q); });
      cortes = cortes.filter(function (c, i) { return cortes.indexOf(c) === i; }).sort(function (a, b) { return a - b; });
      for (var i = 0; i < cortes.length - 1; i++) {
        var a = cortes[i], b = cortes[i + 1];
        itens.forEach(function (x) { if (x.tipo === 'nota' && x.primeira && x.ini === a) s.appendChild(iconeNota(x.id)); });
        var cobre = itens.filter(function (x) { return x.ini <= a && x.fim >= b; });
        var cor = cobre.filter(function (x) { return x.tipo === 'cor'; }).sort(function (x, y) { return y.ts - x.ts; })[0];
        var nota = cobre.some(function (x) { return x.tipo === 'nota'; });
        var txt = document.createTextNode(t.slice(a, b));
        if (cor || nota) {
          s.appendChild(el('span', { class: 'tr' + (nota ? ' nota-marca' : ''), 'data-cor': cor ? cor.cor : null, 'data-trecho': cor ? cor.id : null }, [txt]));
        } else s.appendChild(txt);
      }
      s._partido = lista.length > 0;
    }
    var ico = s.querySelector(':scope > .nota-ancora.inteira');
    if (kInteira && !ico) s.insertBefore(iconeNota(kInteira, true), s.firstChild); // no começo do versículo, antes do número
    else if (!kInteira && ico) ico.remove();
  }

  function navCap(l, c, rodape) {
    var ant = c > 1 ? '#/' + l.id + '/' + (c - 1) : null;
    var prox = c < l.capitulos ? '#/' + l.id + '/' + (c + 1) : null;
    function seta(href, d, rot) {
      return el('a', {
        class: 'seta' + (href ? '' : ' off'), href: href || '#', 'aria-label': rot, html: svg(d),
        onclick: function (e) { e.preventDefault(); if (href) substituir(href); }
      });
    }
    return el('nav', { class: 'nav-cap' + (rodape ? ' rodape' : ''), 'aria-label': 'Capítulos' }, [
      seta(ant, SETA_E, 'Capítulo anterior'),
      el('a', { class: 'rotulo', href: '#/' + l.id }, ['Capítulo ' + c]),
      seta(prox, SETA_D, 'Próximo capítulo')
    ]);
  }

  function numVs(x) { return x.ate ? x.v + '-' + x.ate : String(x.v); }
  function montarCapitulo(cap, l) {
    var frag = document.createDocumentFragment();
    var primeiro = true;
    cap.secoes.forEach(function (s) {
      var sec = el('section', { class: 'secao' });
      if (s.subtitulo) sec.appendChild(el('h2', { class: 'subtitulo' }, [s.subtitulo]));
      if (s.referencias) sec.appendChild(el('p', { class: 'referencias' }, [s.referencias]));
      s.paragrafos.forEach(function (par) {
        if (!par.length) return;
        var p = el('p', { class: primeiro ? 'primeiro' : null });
        par.forEach(function (vs, i) {
          if (primeiro && i === 0) {
            p.appendChild(el('span', { class: 'num-cap', 'aria-hidden': 'true' }, [cap.numero]));
          }
          var span = el('span', { class: 'vs', 'data-v': vs.v, 'data-ate': vs.ate || null }, []);
          if (!(primeiro && i === 0 && vs.v === 1 && !vs.ate)) span.appendChild(el('sup', { class: 'vn' }, [numVs(vs)]));
          span.appendChild(document.createTextNode(vs.t));
          span._t = vs.t;
          p.appendChild(span);
          p.appendChild(document.createTextNode(' '));
        });
        primeiro = false;
        sec.appendChild(p);
      });
      frag.appendChild(sec);
    });
    var div = el('div', null, [frag]);
    div.addEventListener('click', function (e) {
      var alvo = e.target.closest('.vs');
      if (!alvo) return;
      var sel = window.getSelection && String(window.getSelection());
      if (sel && sel.length > 1) return; // o usuário está selecionando texto
      var tr = e.target.closest('.tr[data-trecho]');
      if (tr && marcas.trechos[tr.dataset.trecho]) return abrirTrechoExistente(tr.dataset.trecho, tr, e);
      alternarVersiculo(alvo, cap, l, e);
    });
    return div;
  }

  // arrastar o dedo para os lados troca de capítulo
  function ativarArraste(area, texto, l, c) {
    var x0, y0, t0, dx, ativo, horizontal;
    area.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1 || temSelecaoTexto()) { ativo = false; return; }
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
      dx = 0; ativo = true; horizontal = null;
    }, { passive: true });
    area.addEventListener('touchmove', function (e) {
      if (!ativo) return;
      dx = e.touches[0].clientX - x0;
      var dy = e.touches[0].clientY - y0;
      if (horizontal === null && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
        // depois de segurar o dedo (seleção de texto) não troca de capítulo
        horizontal = Date.now() - t0 < 450 && !temSelecaoTexto() && Math.abs(dx) > Math.abs(dy) * 1.4;
      }
      if (horizontal) {
        var limite = (dx > 0 && c === 1) || (dx < 0 && c === l.capitulos) ? 0.2 : 0.6;
        texto.classList.add('arrastando');
        texto.style.transform = 'translateX(' + dx * limite + 'px)';
        texto.style.opacity = String(1 - Math.min(Math.abs(dx) / 600, 0.35));
      }
    }, { passive: true });
    function fim() {
      if (!ativo) return;
      ativo = false;
      texto.classList.remove('arrastando');
      var rapido = Date.now() - t0 < 300 && Math.abs(dx) > 40;
      var destino = null;
      if (horizontal && (Math.abs(dx) > Math.min(110, window.innerWidth * 0.28) || rapido)) {
        if (dx < 0 && c < l.capitulos) destino = c + 1;
        if (dx > 0 && c > 1) destino = c - 1;
      }
      if (destino) {
        texto.style.transform = 'translateX(' + (dx < 0 ? -40 : 40) + 'px)';
        texto.style.opacity = '0';
        setTimeout(function () { substituir('#/' + l.id + '/' + destino); }, 120);
      } else {
        texto.style.transform = ''; texto.style.opacity = '';
      }
    }
    area.addEventListener('touchend', fim);
    area.addEventListener('touchcancel', fim);
  }

  // setas do teclado no computador
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { fecharPainel(); fecharPular(); return; }
    if (!rotaAtual || rotaAtual.tipo !== 'leitura' || e.altKey || e.ctrlKey || e.metaKey) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    var l = livroPorId(rotaAtual.id);
    if (e.key === 'ArrowRight' && rotaAtual.cap < l.capitulos) substituir('#/' + l.id + '/' + (rotaAtual.cap + 1));
    if (e.key === 'ArrowLeft' && rotaAtual.cap > 1) substituir('#/' + l.id + '/' + (rotaAtual.cap - 1));
  });

  // ================= seleção e popup =================
  function alternarVersiculo(span, cap, l, ev) {
    var v = Number(span.dataset.v);
    selecaoTrecho = null;
    if (!selecao || selecao.livro !== l || selecao.capitulo !== cap.numero) {
      limparSelecao();
      selecao = { livro: l, capitulo: cap.numero, cap: cap, vs: [] };
    }
    var i = selecao.vs.indexOf(v);
    if (i >= 0) selecao.vs.splice(i, 1); else selecao.vs.push(v);
    selecao.vs.sort(function (a, b) { return a - b; });
    $app.querySelectorAll('.vs[data-v="' + v + '"]').forEach(function (s) { s.classList.toggle('sel', i < 0); });
    if (!selecao.vs.length) return fecharPainel();
    abrirPainel(i < 0 ? span : $app.querySelector('.vs.sel[data-v="' + selecao.vs[selecao.vs.length - 1] + '"]'), ev);
  }

  function dadosSelecao() {
    var mapa = {};
    selecao.cap.secoes.forEach(function (s) { s.paragrafos.forEach(function (p) { p.forEach(function (x) { mapa[x.v] = x; }); }); });
    var vs = selecao.vs.map(function (v) { var x = mapa[v] || {}; return { v: v, ate: x.ate, t: x.t }; });
    // versículos juntos (ex.: 1-2) entram inteiros na referência
    var todos = [];
    vs.forEach(function (x) { for (var n = x.v; n <= (x.ate || x.v); n++) todos.push(n); });
    return {
      livro: selecao.livro, capitulo: selecao.capitulo, versiculos: vs,
      referencia: nomeSat(selecao.livro) + ' ' + selecao.capitulo + ':' + intervalos(todos)
    };
  }
  function intervalos(lista) {
    var partes = [], ini = lista[0], ant = lista[0];
    for (var i = 1; i <= lista.length; i++) {
      var v = lista[i];
      if (v === ant + 1) { ant = v; continue; }
      partes.push(ini === ant ? String(ini) : ini + '-' + ant);
      ini = ant = v;
    }
    return partes.join(',');
  }
  function textoParaCopiar(sel, comRef) {
    var corpo = sel.versiculos.map(function (x, i) {
      return (sel.versiculos.length > 1 && config.numeros ? numVs(x) + ' ' : '') + x.t;
    }).join(' ');
    return config.copiarRef || comRef ? corpo + '\n— ' + sel.referencia : corpo;
  }

  // balão pequeno logo acima do versículo tocado
  var $painel = document.getElementById('painel');
  function abrirPainel(span, ev) {
    var sel = dadosSelecao();
    $painel.replaceChildren();
    // linha 1: cores de destaque
    var corAtual = null, mesma = true;
    sel.versiculos.forEach(function (x, i) {
      var c = marcas.cores[chaveVs(sel.livro.id, sel.capitulo, x.v)] || null;
      if (i === 0) corAtual = c; else if (c !== corAtual) mesma = false;
    });
    if (!mesma) corAtual = null;
    var linhaCores = el('div', { class: 'painel-cores' });
    CORES.forEach(function (c) {
      linhaCores.appendChild(el('button', {
        type: 'button', class: 'cor', 'data-cor': c.id, 'aria-label': 'Destacar em ' + c.nome.toLowerCase(),
        'aria-pressed': String(corAtual === c.id),
        onclick: function (e) { e.stopPropagation(); destacar(corAtual === c.id ? null : c.id); }
      }));
    });
    var temTrecho = sel.versiculos.some(function (x) { return trechosDosVersos([chaveVs(sel.livro.id, sel.capitulo, x.v)]).length; });
    if (corAtual || !mesma || temTrecho) {
      linhaCores.appendChild(el('button', {
        type: 'button', class: 'cor tirar', 'aria-label': 'Tirar destaque', html: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
        onclick: function (e) { e.stopPropagation(); destacar(null); }
      }));
    }
    $painel.appendChild(linhaCores);
    // linha 2: ações
    var linhaAcoes = el('div', { class: 'painel-acoes' });
    ACOES_VERSICULO.forEach(function (a) {
      if (a.mostrar && !a.mostrar(sel)) return;
      var ativo = a.ativo && a.ativo(sel);
      var b = el('button', {
        class: 'acao' + (ativo ? ' ativo' : ''), type: 'button', 'data-acao': a.id, title: a.rotulo, html: svg(a.icone),
        'aria-pressed': a.ativo ? String(!!ativo) : null,
        onclick: function (e) { e.stopPropagation(); a.executar(dadosSelecao()); }
      });
      b.appendChild(el('span', null, [a.rotulo]));
      linhaAcoes.appendChild(b);
    });
    $painel.appendChild(linhaAcoes);
    $painel.hidden = false;
    posicionarPainel(span, ev);
  }
  function posicionarPainel(span, ev) {
    if (!span) return;
    // escolhe a linha do versículo onde o dedo tocou (um versículo pode ter várias linhas)
    var linhas = Array.prototype.slice.call(span.getClientRects());
    var r = linhas[0];
    if (ev && ev.clientY != null) {
      linhas.forEach(function (q) { if (ev.clientY >= q.top - 2 && ev.clientY <= q.bottom + 2) r = q; });
    }
    if (!r) return;
    var x = ev && ev.clientX != null && ev.clientX >= r.left && ev.clientX <= r.right ? ev.clientX : r.left + r.width / 2;
    posicionarEm(r, x, false);
  }
  // abaixo = preferir embaixo (no celular o menu do próprio sistema aparece em cima da seleção)
  function posicionarEm(r, x, abaixo) {
    var w = $painel.offsetWidth, h = $painel.offsetHeight, m = 8, folga = abaixo ? 30 : 10;
    var topoLivre = document.getElementById('topo').getBoundingClientRect().bottom + m;
    var embaixo = abaixo || r.top - h - 10 < topoLivre;
    if (abaixo && r.bottom + folga + h > window.innerHeight - m && r.top - h - 10 >= topoLivre) { embaixo = false; folga = 10; }
    var top = embaixo ? r.bottom + folga : r.top - h - 10;
    var left = Math.max(m, Math.min(window.innerWidth - w - m, x - w / 2));
    $painel.classList.toggle('embaixo', embaixo);
    $painel.style.top = (top + window.scrollY) + 'px';
    $painel.style.left = (left + window.scrollX) + 'px';
    $painel.style.setProperty('--seta-x', Math.max(14, Math.min(w - 14, x - left)) + 'px');
  }
  function destacar(cor) {
    var sel = dadosSelecao();
    sel.versiculos.forEach(function (x) {
      var k = chaveVs(sel.livro.id, sel.capitulo, x.v);
      if (cor) marcas.cores[k] = cor; else delete marcas.cores[k];
    });
    if (!cor) trechosDosVersos(sel.versiculos.map(function (x) { return chaveVs(sel.livro.id, sel.capitulo, x.v); }))
      .forEach(function (id) { delete marcas.trechos[id]; });
    gravarMarcas();
    fecharPainel();
  }
  function trechosDosVersos(chaves) {
    return Object.keys(marcas.trechos || {}).filter(function (id) {
      return (marcas.trechos[id].partes || []).some(function (p) { return chaves.indexOf(p.k) >= 0; });
    });
  }

  // ================= seleção de parte do versículo =================
  var selecaoTrecho = null; // { partes: [{k, v, ini, fim, txt}], id? (destaque já existente) }
  var ehToque = window.matchMedia('(pointer: coarse)').matches;
  function temSelecaoTexto() { var s = window.getSelection && window.getSelection(); return !!(s && !s.isCollapsed && String(s).trim()); }
  // posição (em caracteres do texto do versículo) de um ponto da seleção
  function posNoVerso(span, no, off) {
    var pt = document.createRange(); pt.setStart(no, off);
    var acc = 0, w = document.createTreeWalker(span, NodeFilter.SHOW_TEXT, null), t;
    while ((t = w.nextNode())) {
      if (t.parentNode.closest('.vn, .nota-ico, .nota-ancora')) continue;
      if (t === no) return acc + off;
      if (pt.comparePoint(t, t.length) <= 0) acc += t.length; else break;
    }
    return Math.min(acc, span._t.length);
  }
  function lerSelecaoTexto() {
    var s = window.getSelection && window.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount || !capAtual) return null;
    var r = s.getRangeAt(0);
    var texto = $app.querySelector('.leitura .texto');
    if (!texto || !texto.contains(r.commonAncestorContainer)) return null;
    var partes = [], pre = capAtual.livro.id + '.' + capAtual.cap.numero + '.';
    texto.querySelectorAll('.vs').forEach(function (span) {
      if (span._t == null || !r.intersectsNode(span)) return;
      var t = span._t;
      var ini = span.contains(r.startContainer) ? posNoVerso(span, r.startContainer, r.startOffset) : 0;
      var fim = span.contains(r.endContainer) ? posNoVerso(span, r.endContainer, r.endOffset) : t.length;
      while (ini < fim && /\s/.test(t.charAt(ini))) ini++;
      while (fim > ini && /\s/.test(t.charAt(fim - 1))) fim--;
      if (fim > ini) partes.push({ k: pre + span.dataset.v, v: +span.dataset.v, ini: ini, fim: fim, txt: t.slice(ini, fim) });
    });
    if (!partes.length) return null;
    var rects = r.getClientRects();
    return { partes: partes, rect: rects.length ? rects[rects.length - 1] : r.getBoundingClientRect() };
  }
  var tSelecao = null, mouseBaixo = false;
  document.addEventListener('mousedown', function (e) { if (!$painel.contains(e.target)) mouseBaixo = true; });
  document.addEventListener('mouseup', function () { if (mouseBaixo) { mouseBaixo = false; clearTimeout(tSelecao); tSelecao = setTimeout(verSelecao, 30); } });
  document.addEventListener('selectionchange', function () {
    if (mouseBaixo) return;
    clearTimeout(tSelecao);
    tSelecao = setTimeout(verSelecao, ehToque ? 450 : 150);
  });
  function verSelecao() {
    if (!rotaAtual || rotaAtual.tipo !== 'leitura') return;
    var info = lerSelecaoTexto();
    if (!info) { if (selecaoTrecho && !selecaoTrecho.id) fecharPainel(); return; }
    if (selecao) limparSelecao();
    selecaoTrecho = { partes: info.partes };
    abrirPainelTrecho(info.rect, null);
  }
  function abrirTrechoExistente(id, alvo, ev) {
    if (selecao) limparSelecao();
    var d = marcas.trechos[id];
    selecaoTrecho = { id: id, partes: d.partes.map(function (p) { return Object.assign({ v: +p.k.split('.')[2] }, p); }) };
    var linhas = Array.prototype.slice.call(alvo.getClientRects()), r = linhas[0];
    linhas.forEach(function (q) { if (ev.clientY >= q.top - 2 && ev.clientY <= q.bottom + 2) r = q; });
    abrirPainelTrecho(r, ev.clientX);
  }
  function vsDoTrecho(info) {
    return info.partes.map(function (p) { return p.v; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
  }
  function abrirPainelTrecho(r, x) {
    var info = selecaoTrecho;
    var corAtual = info.id && marcas.trechos[info.id] ? marcas.trechos[info.id].cor : null;
    function botao(attrs, acao) {
      attrs.type = 'button';
      attrs.onmousedown = function (e) { e.preventDefault(); }; // não desfaz a seleção no computador
      attrs.onclick = function (e) { e.stopPropagation(); acao(); };
      return el('button', attrs);
    }
    $painel.replaceChildren();
    var linhaCores = el('div', { class: 'painel-cores' });
    CORES.forEach(function (c) {
      linhaCores.appendChild(botao({ class: 'cor', 'data-cor': c.id, 'aria-label': 'Destacar trecho em ' + c.nome.toLowerCase(),
        'aria-pressed': String(corAtual === c.id) }, function () { destacarTrecho(corAtual === c.id ? null : c.id); }));
    });
    if (corAtual) linhaCores.appendChild(botao({ class: 'cor tirar', 'aria-label': 'Tirar destaque', html: svg('<path d="M6 6l12 12M18 6L6 18"/>') },
      function () { destacarTrecho(null); }));
    $painel.appendChild(linhaCores);
    var linhaAcoes = el('div', { class: 'painel-acoes' });
    [['copiar', 'Copiar', ACOES_VERSICULO[0].icone, copiarTrecho], ['nota', 'Nota', ACOES_VERSICULO[2].icone, notaTrecho]].forEach(function (a) {
      var b = botao({ class: 'acao', 'data-acao': a[0], title: a[1], html: svg(a[2]) }, a[3]);
      b.appendChild(el('span', null, [a[1]]));
      linhaAcoes.appendChild(b);
    });
    $painel.appendChild(linhaAcoes);
    $painel.hidden = false;
    posicionarEm(r, x != null ? x : r.left + r.width / 2, ehToque && !info.id);
  }
  function soltarSelecao() { var s = window.getSelection && window.getSelection(); if (s) s.removeAllRanges(); }
  function destacarTrecho(cor) {
    var info = selecaoTrecho;
    if (info.id) {
      if (cor) marcas.trechos[info.id].cor = cor; else delete marcas.trechos[info.id];
    } else if (cor) {
      var ts = Date.now();
      marcas.trechos = marcas.trechos || {};
      marcas.trechos['t' + ts] = { cor: cor, ts: ts, partes: info.partes.map(function (p) { return { k: p.k, ini: p.ini, fim: p.fim, txt: p.txt }; }) };
    }
    soltarSelecao();
    gravarMarcas();
    fecharPainel();
  }
  function copiarTrecho() {
    var info = selecaoTrecho;
    var ref = nomeSat(capAtual.livro) + ' ' + capAtual.cap.numero + ':' + intervalos(vsDoTrecho(info));
    var corpo = info.partes.map(function (p) { return p.txt; }).join(' ');
    copiarTexto(config.copiarRef ? corpo + '\n— ' + ref : corpo).then(function () {
      avisar('Copiado: ' + ref); soltarSelecao(); fecharPainel();
    }, function () { avisar('Não foi possível copiar'); });
  }
  function notaTrecho() {
    var info = selecaoTrecho;
    var partes = info.partes.map(function (p) { return { k: p.k, ini: p.ini, fim: p.fim, txt: p.txt }; });
    var k = partes[0].k + '.t' + Date.now();
    var vs = vsDoTrecho(info);
    soltarSelecao();
    fecharPainel();
    abrirNotas(k, { vs: vs, partes: partes, titulo: partes.map(function (p) { return p.txt; }).join(' ') });
  }
  function limparSelecao() {
    $app.querySelectorAll('.vs.sel').forEach(function (s) { s.classList.remove('sel'); });
    selecao = null;
  }
  function fecharPainel() {
    $painel.hidden = true;
    limparSelecao();
    selecaoTrecho = null;
  }
  // tocar fora do texto fecha o balão
  document.addEventListener('click', function (e) {
    if ((!selecao && !selecaoTrecho) || $painel.contains(e.target) || e.target.closest('.vs')) return;
    if (selecaoTrecho && !selecaoTrecho.id && temSelecaoTexto()) return;
    fecharPainel();
  });
  window.addEventListener('resize', function () { if (selecao) fecharPainel(); });

  // ================= pular rápido =================
  var $pular = null;
  function fecharPular() { if ($pular) { $pular.remove(); $pular = null; } }
  function abrirPular(atual) {
    fecharPular();
    var corpo = el('div', { class: 'pular-corpo' });
    var cab = el('div', { class: 'pular-cab' });
    $pular = el('div', { class: 'pular', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Ir para' }, [
      el('div', { class: 'pular-fundo', onclick: fecharPular }),
      el('div', { class: 'pular-caixa' }, [cab, corpo])
    ]);
    function fechar() {
      return el('button', { class: 'topo-btn', type: 'button', 'aria-label': 'Fechar', html: svg('<path d="M6 6l12 12M18 6L6 18"/>'), onclick: fecharPular });
    }
    function verLivros() {
      cab.replaceChildren(el('strong', null, ['Escolha o livro']), fechar());
      corpo.replaceChildren();
      ['AT', 'NT'].forEach(function (t) {
        var grade = el('div', { class: 'grade-livros compacta' });
        livros.filter(function (l) { return l.testamento === t; }).forEach(function (l) {
          grade.appendChild(el('button', {
            type: 'button', class: 'livro' + (l.traduzido ? '' : ' sem-texto') + (l.id === atual.id ? ' atual' : ''),
            title: nomeLivro(l), onclick: function () { verCaps(l); }
          }, [abrevLivro(l)]));
        });
        corpo.appendChild(el('section', { class: 'testamento ' + t.toLowerCase() }, [el('h2', null, [ROTULO_TESTAMENTO[t]]), grade]));
      });
      var a = corpo.querySelector('.atual'); if (a) a.focus();
    }
    function verCaps(l) {
      cab.replaceChildren(
        el('button', { class: 'topo-btn', type: 'button', 'aria-label': 'Voltar aos livros', html: svg(SETA_E), onclick: verLivros }),
        el('strong', null, [nomeLivro(l)]), fechar());
      var grade = el('div', { class: 'grade-caps' });
      for (var c = 1; c <= l.capitulos; c++) (function (c) {
        grade.appendChild(el('button', {
          type: 'button', class: 'cap' + (l.id === atual.id && c === atual.cap ? ' atual' : ''),
          onclick: function () { fecharPular(); ir('#/' + l.id + '/' + c); }
        }, [c]));
      })(c);
      corpo.replaceChildren(grade);
      corpo.scrollTop = 0;
    }
    document.body.appendChild($pular);
    if (atual.cap) verCaps(livroPorId(atual.id)); else verLivros();
  }

  // ================= busca =================
  // normaliza letra por letra (sem acento, minúscula), guardando a posição original
  function normalizarComMapa(txt) {
    var out = '', mapa = [];
    for (var i = 0; i < txt.length; i++) {
      var n = txt[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      for (var j = 0; j < n.length; j++) { out += n[j]; mapa.push(i); }
    }
    return { txt: out, mapa: mapa };
  }
  function normalizar(t) { return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

  function telaBusca(q) {
    var input = el('input', {
      type: 'search', class: 'busca-campo', placeholder: 'Buscar palavra…', 'aria-label': 'Buscar palavra',
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search'
    });
    input.value = q || '';
    var info = el('p', { class: 'busca-info' });
    var lista = el('ol', { class: 'resultados' });
    var pagina = el('div', { class: 'busca' }, [el('form', { class: 'busca-form', onsubmit: function (e) { e.preventDefault(); input.blur(); } }, [
      el('span', { html: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>') }), input
    ]), info, lista]);
    trocar(pagina, 'Buscar');
    var t;
    input.addEventListener('input', function () {
      clearTimeout(t);
      t = setTimeout(function () {
        var v = input.value.trim();
        var h = '#/busca' + (v ? '/' + encodeURIComponent(v) : '');
        if (location.hash !== h) substituir(h);
        buscar(v, info, lista);
      }, 220);
    });
    if (q) buscar(q, info, lista); else { info.textContent = 'Digite uma ou mais palavras. A busca funciona sem internet.'; setTimeout(function () { input.focus(); }, 50); }
  }

  var buscaId = 0;
  function buscar(q, info, lista) {
    var id = ++buscaId;
    var termos = normalizar(q).split(/\s+/).filter(function (x) { return x.length >= 2; });
    lista.replaceChildren();
    if (!termos.length) { info.textContent = q ? 'Digite pelo menos 2 letras.' : 'Digite uma ou mais palavras. A busca funciona sem internet.'; return; }
    info.textContent = 'Buscando…';
    var comTexto = livros.filter(function (l) { return l.traduzido; });
    Promise.all(comTexto.map(function (l) { return carregarLivro(l.id).catch(function () { return null; }); })).then(function (todos) {
      if (id !== buscaId) return;
      var LIMITE = 300, total = 0, frag = document.createDocumentFragment();
      todos.forEach(function (dados, i) {
        if (!dados) return;
        var l = comTexto[i];
        dados.capitulos.forEach(function (cap) {
          cap.secoes.forEach(function (s) { s.paragrafos.forEach(function (p) { p.forEach(function (x) {
            var n = normalizarComMapa(x.t);
            if (!termos.every(function (tm) { return n.txt.indexOf(tm) >= 0; })) return;
            total++;
            if (total > LIMITE) return;
            frag.appendChild(el('li', null, [el('a', { href: '#/' + l.id + '/' + cap.numero + '/' + x.v }, [
              el('strong', null, [nomeSat(l) + ' ' + cap.numero + ':' + numVs(x)]),
              el('span', { class: 'trecho' }, marcarTermos(x.t, n, termos))
            ])]));
          }); }); });
        });
      });
      lista.appendChild(frag);
      info.textContent = total === 0 ? 'Nenhum versículo encontrado.'
        : (total === 1 ? '1 versículo' : total + ' versículos') + (total > LIMITE ? ' (mostrando os primeiros ' + LIMITE + ')' : '');
    });
  }
  function marcarTermos(orig, n, termos) {
    var marcas = [];
    termos.forEach(function (tm) {
      var i = -1;
      while ((i = n.txt.indexOf(tm, i + 1)) >= 0) marcas.push([n.mapa[i], n.mapa[i + tm.length - 1] + 1]);
    });
    marcas.sort(function (a, b) { return a[0] - b[0]; });
    var partes = [], pos = 0;
    marcas.forEach(function (m) {
      if (m[0] < pos) return;
      if (m[0] > pos) partes.push(orig.slice(pos, m[0]));
      partes.push(el('mark', null, [orig.slice(m[0], m[1])]));
      pos = m[1];
    });
    partes.push(orig.slice(pos));
    return partes;
  }

  // ================= meus versículos =================
  function telaMarcados(aba) {
    var itens = [];
    var fonte = aba === 'destaques' ? marcas.cores : aba === 'notas' ? marcas.notas : marcas.favs;
    Object.keys(fonte).forEach(function (k) {
      var p = k.split('.');
      var l = livroPorId(p[0]);
      if (l) itens.push({ k: k, l: l, c: +p[1], v: +p[2], val: fonte[k], ordem: livros.indexOf(l) });
    });
    if (aba === 'destaques') Object.keys(marcas.trechos || {}).forEach(function (id) {
      var d = marcas.trechos[id], p0 = d.partes && d.partes[0];
      var p = p0 ? p0.k.split('.') : [], l = p0 && livroPorId(p[0]);
      if (l) itens.push({ k: p0.k, l: l, c: +p[1], v: +p[2], val: d.cor, ordem: livros.indexOf(l), trecho: d,
        remover: function () { delete marcas.trechos[id]; } });
    });
    if (aba === 'favoritos') itens.sort(function (a, b) { return b.val - a.val; });
    else if (aba === 'notas') itens.sort(function (a, b) { return b.val.ts - a.val.ts; });
    else itens.sort(function (a, b) { return a.ordem - b.ordem || a.c - b.c || a.v - b.v; });

    var abas = el('div', { class: 'seg abas', role: 'tablist' }, [
      el('button', { type: 'button', role: 'tab', 'aria-pressed': String(aba === 'favoritos'), onclick: function () { substituir('#/marcados'); } }, ['Favoritos']),
      el('button', { type: 'button', role: 'tab', 'aria-pressed': String(aba === 'destaques'), onclick: function () { substituir('#/marcados/destaques'); } }, ['Destacados']),
      el('button', { type: 'button', role: 'tab', 'aria-pressed': String(aba === 'notas'), onclick: function () { substituir('#/marcados/notas'); } }, ['Notas'])
    ]);
    var lista = el('ol', { class: 'resultados marcados' });
    var pagina = el('div', { class: 'busca' }, [el('h1', null, ['Meus versículos']), abas, lista]);
    if (!itens.length) {
      pagina.appendChild(el('p', { class: 'busca-info' }, [aba === 'destaques'
        ? 'Nenhum versículo destacado. Toque num versículo e escolha uma cor.'
        : aba === 'notas' ? 'Nenhuma nota. Toque num versículo e depois em “Nota”.'
        : 'Nenhum favorito. Toque num versículo e depois na estrela.']));
    }
    trocar(pagina, 'Meus versículos');
    var porLivro = {};
    itens.forEach(function (it) { (porLivro[it.l.id] = porLivro[it.l.id] || []).push(it); });
    Promise.all(Object.keys(porLivro).map(function (id) {
      return carregarLivro(id).then(function (d) { return [id, d]; }, function () { return [id, null]; });
    })).then(function (res) {
      var textos = {};
      res.forEach(function (r) {
        if (!r[1]) return;
        r[1].capitulos.forEach(function (cap) { cap.secoes.forEach(function (s) { s.paragrafos.forEach(function (p) { p.forEach(function (x) {
          textos[r[0] + '.' + cap.numero + '.' + x.v] = x;
        }); }); }); });
      });
      itens.forEach(function (it) {
        var li = el('li', { 'data-cor': aba === 'destaques' ? it.val : null }, [
          el('a', { href: '#/' + it.l.id + '/' + it.c + '/' + it.v }, [
            el('strong', null, [nomeSat(it.l) + ' ' + it.c + ':' + (textos[chaveBase(it.k)] ? numVs(textos[chaveBase(it.k)]) : it.v)]),
            el('span', { class: 'trecho' }, [aba === 'notas'
              ? [it.val.titulo || (textos[chaveBase(it.k)] ? textos[chaveBase(it.k)].t : ''), it.val.texto].filter(Boolean).join(' — ')
              : it.trecho ? '“' + it.trecho.partes.map(function (q) { return q.txt; }).join(' ') + '”'
              : (textos[it.k] ? textos[it.k].t : '')])
          ]),
          aba === 'notas' ? null : el('button', { type: 'button', class: 'remover', 'aria-label': 'Remover', html: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
            onclick: function () { if (it.remover) it.remover(); else delete fonte[it.k]; gravarMarcas(); li.remove(); } })
        ]);
        lista.appendChild(li);
      });
    });
  }

  // ================= configurações =================
  function opcao(rotulo, ajuda, controle) {
    return el('div', { class: 'opcao' }, [el('div', { class: 'rot' }, [rotulo, ajuda ? el('small', null, [ajuda]) : null]), controle]);
  }
  function segmentado(chave, itens) {
    var box = el('div', { class: 'seg', role: 'group' });
    itens.forEach(function (it) {
      box.appendChild(el('button', {
        type: 'button', 'aria-pressed': String(config[chave] === it[0]),
        onclick: function () {
          config[chave] = it[0]; salvarConfig();
          box.querySelectorAll('button').forEach(function (b, i) { b.setAttribute('aria-pressed', String(itens[i][0] === config[chave])); });
        }
      }, [it[1]]));
    });
    return box;
  }
  function chave(nome, aoMudar) {
    var input = el('input', { type: 'checkbox', role: 'switch' });
    input.checked = !!config[nome];
    input.addEventListener('change', function () { config[nome] = input.checked; salvarConfig(); if (aoMudar) aoMudar(); });
    return el('label', { class: 'chave' }, [input, el('span')]);
  }

  function telaConfig() {
    var out = el('output', null, [config.fonte]);
    function mudarFonte(d) {
      config.fonte = Math.max(14, Math.min(30, config.fonte + d)); out.textContent = config.fonte; salvarConfig();
    }
    var tam = el('div', { class: 'tamanho' }, [
      el('button', { type: 'button', 'aria-label': 'Diminuir texto', onclick: function () { mudarFonte(-1); } }, ['A−']),
      out,
      el('button', { type: 'button', 'aria-label': 'Aumentar texto', onclick: function () { mudarFonte(1); } }, ['A+'])
    ]);
    var amostra = el('p', { class: 'amostra' }, [el('sup', { class: 'vn' }, ['1']), 'Exemplo do texto de leitura com o tamanho escolhido.']);

    var statusOffline = el('small', null, ['Verificando…']);
    var btnInstalar = el('button', { class: 'btn', type: 'button', hidden: !instalarEvento, onclick: pedirInstalacao }, ['Instalar']);

    var pagina = el('div', { class: 'config' }, [
      el('h1', null, ['Configurações']),
      el('section', { class: 'grupo' }, [
        el('h2', null, ['Tela inicial']),
        opcao('Nomes dos livros', null, segmentado('nomes', [['sat', 'Sateré'], ['pt', 'Português']]))
      ]),
      el('section', { class: 'grupo' }, [
        el('h2', null, ['Leitura']),
        opcao('Tamanho do texto', null, tam),
        amostra,
        opcao('Letra', null, segmentado('fonteTipo', [['serifa', 'Clássica'], ['sem-serifa', 'Simples']])),
        opcao('Tema', null, segmentado('tema', [['auto', 'Auto'], ['claro', 'Claro'], ['sepia', 'Sépia'], ['escuro', 'Escuro']])),
        opcao('Números dos versículos', null, chave('numeros')),
        opcao('Subtítulos', null, chave('subtitulos')),
        opcao('Manter a tela ligada', 'Enquanto um capítulo estiver aberto. Útil para ler em voz alta.', chave('telaLigada'))
      ]),
      el('section', { class: 'grupo' }, [
        el('h2', null, ['Copiar']),
        opcao('Incluir a referência', 'Ex.: “— Ienesi 1:3”', chave('copiarRef'))
      ]),
      el('section', { class: 'grupo' }, [
        el('h2', null, ['Uso sem internet']),
        opcao('Texto salvo no aparelho', statusOffline, null),
        opcao('Instalar como aplicativo', ehIOS() && !ehStandalone()
          ? 'No iPhone: toque em Compartilhar e depois em “Adicionar à Tela de Início”.'
          : (ehStandalone() ? 'Já instalado.' : 'Adiciona um ícone na tela do celular.'), btnInstalar)
      ]),
      el('p', { class: 'sobre' }, ['Bíblia Sateré-Mawé'])
    ]);
    trocar(pagina, 'Configurações');
    verificarOffline().then(function (t) { statusOffline.textContent = t; });
  }

  // ================= offline e instalação =================
  function ehIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function ehStandalone() { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }

  function verificarOffline() {
    if (!('serviceWorker' in navigator) || !window.caches) return Promise.resolve('Este navegador não permite uso offline.');
    var arquivos = ['data/livros.json'].concat(livros.filter(function (l) { return l.traduzido; }).map(function (l) { return 'data/' + l.id + '.json'; }));
    return Promise.all(arquivos.map(function (a) { return caches.match(a, { ignoreSearch: true }); })).then(function (r) {
      var ok = r.filter(Boolean).length;
      var n = arquivos.length - 1;
      if (ok === arquivos.length) return 'Tudo pronto: ' + n + (n === 1 ? ' livro salvo.' : ' livros salvos.') + ' Funciona sem internet.';
      return 'Baixando… (' + Math.max(0, ok - 1) + ' de ' + n + ' livros). Mantenha a internet ligada um instante.';
    });
  }

  // aviso de instalar: fixo embaixo (acima da barra de menu), some se o app já está instalado
  function atualizarBanner() {
    var b = document.getElementById('instalar');
    var podeIOS = ehIOS();
    var mostrarBanner = !ehStandalone() && (instalarEvento || podeIOS);
    if (!mostrarBanner) { b.hidden = true; document.body.classList.remove('com-banner'); return; }
    var passos = el('p', { class: 'instalar-passos', hidden: true, html:
      'Toque em <b>Compartilhar</b> ' + svg('<path d="M12 3v12M8 7l4-4 4 4M5 12v8h14v-8"/>') + ' e depois em <b>Adicionar à Tela de Início</b>.' });
    b.replaceChildren(
      el('div', { class: 'instalar-linha' }, [
        el('img', { src: 'icons/logo-96.png', alt: '', width: 32, height: 32 }),
        el('span', null, ['Use sem internet: instale o app']),
        el('button', { class: 'btn', type: 'button', onclick: function () {
          // no iPhone não existe botão automático: mostra o passo a passo
          if (podeIOS) passos.hidden = !passos.hidden; else pedirInstalacao();
        } }, ['Instalar'])
      ]),
      passos
    );
    b.hidden = false;
    document.body.classList.add('com-banner');
  }
  function pedirInstalacao() {
    if (!instalarEvento) return;
    instalarEvento.prompt();
    instalarEvento.userChoice.finally(function () { instalarEvento = null; atualizarBanner(); mostrar(); });
  }
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); instalarEvento = e;
    atualizarBanner();
    if (rotaAtual && rotaAtual.tipo === 'config') mostrar();
  });
  window.addEventListener('appinstalled', function () { instalarEvento = null; atualizarBanner(); avisar('Aplicativo instalado'); });

  // manter a tela ligada (Wake Lock)
  function prenderTela() {
    if (!config.telaLigada || !('wakeLock' in navigator) || wakeLock) return;
    navigator.wakeLock.request('screen').then(function (w) {
      wakeLock = w; w.addEventListener('release', function () { wakeLock = null; });
    }).catch(function () {});
  }
  function liberarTela() { if (wakeLock) { wakeLock.release(); wakeLock = null; } }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && rotaAtual && rotaAtual.tipo === 'leitura') prenderTela();
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    });
    navigator.serviceWorker.addEventListener('message', function (e) {
      if (e.data && e.data.tipo === 'atualizado') {
        cacheLivros = {};
        carregarLivros().then(function () { avisar('Texto atualizado'); if (rotaAtual && rotaAtual.tipo !== 'leitura') mostrar(); });
      }
    });
  }

  // ================= início =================
  aplicarConfig();
  atualizarBanner();
  carregarLivros().then(function () {
    var h = rotaDe(location.hash).hash;
    if (pilha[pilha.length - 1] !== h) { pilha = [h]; gravarPilha(); }
    mostrar();
  }, function () {
    $app.replaceChildren(el('p', { class: 'vazio' }, ['Não foi possível carregar a Bíblia. Abra uma vez com internet para salvar no aparelho.']));
  });
})();
