/* App do operador: lê o QR da máquina, faz o checklist e envia para a planilha.
   Tudo é guardado no celular antes de enviar; nada se perde sem internet. */
'use strict';
const VERSAO = '1.1';
const $ = id => document.getElementById(id);

/* ---------- Dados guardados no celular ---------- */
const guarda = {
  ler(k, padrao) {
    try { const v = localStorage.getItem('cap_' + k); return v === null ? padrao : JSON.parse(v); }
    catch (e) { return padrao; }
  },
  gravar(k, v) { localStorage.setItem('cap_' + k, JSON.stringify(v)); }
};
const S = {
  acesso: guarda.ler('acesso', null),       // {url, chave}
  cfg: guarda.ler('cfg', null),             // listas da planilha
  oper: guarda.ler('oper', null),           // {nome, turno}
  fila: guarda.ler('fila', []),             // checklists ainda não enviados
  local: guarda.ler('local', null),         // último lugar informado neste celular
  erroEnvio: ''
};
let R = null;                               // checklist em andamento
let trilha = [];                            // telas anteriores, para o botão Voltar
let atual = null;

/* ---------- Montagem das telas ---------- */
function el(tag, props, ...filhos) {
  const e = document.createElement(tag);
  for (const k in props || {}) { if (k === 'class') e.className = props[k]; else e[k] = props[k]; }
  e.append(...filhos.flat(9).filter(f => f !== null && f !== undefined && f !== false && f !== ''));
  return e;
}
const botao = (txt, onclick, classe, sub) =>
  el('button', { class: classe || '', onclick }, txt, sub ? el('small', {}, sub) : null);

function mostrar(fn, semVoltar) {
  fecharCamera();
  if (atual && !semVoltar) trilha.push(atual);
  atual = fn;
  desenhar();
}
function desenhar() {
  $('tela').replaceChildren(...[atual()].flat(9).filter(Boolean));
  scrollTo(0, 0);
  pintarPendentes();
}
function voltar() {
  fecharCamera();
  if (!trilha.length) { inicio(); return; }
  atual = trilha.pop();
  desenhar();
}
const btVoltar = () => botao('‹ Voltar', voltar, 'fraco');
function titulo(t) { $('titulo').textContent = t; }

function pintarPendentes() {
  const n = S.fila.length;
  $('pendentes').hidden = !n;
  $('pendentes').textContent = n ? n + (n === 1 ? ' checklist aguardando envio' : ' checklists aguardando envio') +
    (S.erroEnvio ? '. ' + S.erroEnvio : '') : '';
}

/* ---------- Turnos ---------- */
const minutos = h => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
/** Turno de agora: o que começou por último. chave muda a cada turno novo. */
function turnoAgora(d) {
  d = d || new Date();
  const ts = ((S.cfg && S.cfg.turnos) || []).slice().sort((a, b) => minutos(a.ini) - minutos(b.ini));
  if (!ts.length) return { nome: '', chave: d.toDateString() };
  const m = d.getHours() * 60 + d.getMinutes();
  const dia = new Date(d);
  let t = ts.filter(x => minutos(x.ini) <= m).pop();
  if (!t) { t = ts[ts.length - 1]; dia.setDate(dia.getDate() - 1); }
  return { nome: t.nome, ini: t.ini, fim: t.fim, chave: dia.toDateString() + ' ' + t.nome + ' ' + t.ini };
}
const operadorValido = () => !!(S.oper && S.oper.nome && S.oper.turno === turnoAgora().chave);

/* ---------- Conversa com a planilha ---------- */
async function pedir(corpo) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 60000);
  try {
    const r = await fetch(S.acesso.url, {
      method: 'POST', body: JSON.stringify(Object.assign({ chave: S.acesso.chave }, corpo)), signal: c.signal
    });
    const txt = await r.text();
    let j;
    try { j = JSON.parse(txt); } catch (e) { throw new Error('A planilha não respondeu direito. Avise o escritório.'); }
    if (!j.ok) throw Object.assign(new Error(j.erro || 'A planilha recusou o pedido.'), { codigo: j.codigo, planilha: true });
    return j;
  } catch (e) {
    if (e.planilha || /planilha/.test(e.message)) throw e;
    throw Object.assign(new Error('Sem internet'), { rede: true });
  } finally { clearTimeout(t); }
}
async function baixarListas() {
  const j = await pedir({ acao: 'config' });
  delete j.ok;
  const velhos = (S.cfg && S.cfg.ultimos) || {};
  // o horímetro digitado aqui e ainda não enviado continua valendo
  for (const f in velhos) {
    const n = j.ultimos[f];
    if (S.fila.some(r => r.frota === f) && (!n || n[1] < velhos[f][1])) j.ultimos[f] = velhos[f];
  }
  S.cfg = j;
  guarda.gravar('cfg', j);
}
let enviando = false;
async function enviarFila() {
  if (enviando || !S.acesso || !S.fila.length) return;
  enviando = true;
  try {
    while (S.fila.length) {
      const lote = S.fila.slice(0, 5);
      const j = await pedir({ acao: 'enviar', registros: lote });
      const fora = {};
      j.aceitos.forEach(id => { fora[id] = 1; });
      const antes = S.fila.length;
      S.fila = S.fila.filter(r => !fora[r.id]);
      guarda.gravar('fila', S.fila);
      S.erroEnvio = j.recusados.length ? 'Recusado: ' + j.recusados[0].erro + '. Avise o escritório' : '';
      if (S.fila.length === antes) break;
    }
  } catch (e) {
    S.erroEnvio = e.rede ? '' : e.message;
  }
  enviando = false;
  pintarPendentes();
  if (telaFim.pintar) telaFim.pintar();
}
async function sincronizar() {
  if (!S.acesso) return;
  await enviarFila();
  if (S.fila.length && !S.erroEnvio) return;
  try {
    await baixarListas();
    if (atual === telaBloqueada || (atual === telaInicio && (motivoBloqueio() || !operadorValido()))) inicio();
  } catch (e) { if (!e.rede) { S.erroEnvio = e.message; pintarPendentes(); } }
}

/* ---------- Câmera ---------- */
let fluxo = null, lendo = false, pedido = 0;
const quadro = document.createElement('canvas');
const ctx = quadro.getContext('2d', { willReadFrequently: true });
const video = $('video');
function fecharCamera() {
  pedido++;
  lendo = false;
  if (fluxo) fluxo.getTracks().forEach(t => t.stop());
  fluxo = null;
  video.srcObject = null;
}
/** Mostra a câmera dentro de "caixa" e chama aoLer(texto). aoLer devolve uma mensagem se o QR não servir. */
async function abrirCamera(caixa, aoLer) {
  fecharCamera();
  const meu = pedido;
  const visor = el('div', { id: 'visor' }, video, el('i'));
  const msg = el('p', { class: 'erro' });
  video.hidden = false;
  caixa.replaceChildren(visor, msg);
  try {
    if (!navigator.mediaDevices) throw new Error('este navegador não libera a câmera');
    const novo = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }
    });
    if (meu !== pedido) { novo.getTracks().forEach(t => t.stop()); return; }
    fluxo = novo;
    video.srcObject = novo;
    await video.play();
    lendo = true;
    (function procurar() {
      if (!lendo || meu !== pedido) return;
      if (video.videoWidth) {
        const lado = Math.min(video.videoWidth, video.videoHeight), n = Math.min(lado, 640);
        quadro.width = quadro.height = n;
        ctx.drawImage(video, (video.videoWidth - lado) / 2, (video.videoHeight - lado) / 2, lado, lado, 0, 0, n, n);
        const q = jsQR(ctx.getImageData(0, 0, n, n).data, n, n, { inversionAttempts: 'dontInvert' });
        if (q && q.data) {
          const erro = aoLer(String(q.data).trim());
          if (!erro) return;
          msg.textContent = erro;
        }
      }
      setTimeout(procurar, 120);
    })();
  } catch (e) {
    if (meu !== pedido) return;
    fecharCamera();
    caixa.replaceChildren(
      el('p', { class: 'erro' }, e.name === 'NotAllowedError' ? 'A câmera está bloqueada. Toque no botão e depois em Permitir.'
        : 'A câmera não abriu: ' + e.message),
      botao('Abrir a câmera', () => abrirCamera(caixa, aoLer), 'cheio'));
  }
}

/* ---------- Instalação ---------- */
function telaInstalar() {
  titulo('Instalar o app');
  const caixa = el('div');
  abrirCamera(caixa, lerInstalacao);
  return [el('h2', {}, 'Leia o QR de instalação'),
    el('p', {}, 'Ele fica na planilha, no menu Checklist. Só precisa ler uma vez.'), caixa,
    S.acesso ? btVoltar() : null];
}
function lerInstalacao(txt) {
  const p = txt.split('|');
  if (p[0] !== 'CAPUAVA-INSTALAR' || p.length !== 3 || !/^https:\/\/script\.google\.com\/.+\/exec$/.test(p[1])) {
    return 'Este não é o QR de instalação.';
  }
  const antes = S.acesso;
  S.acesso = { url: p[1], chave: p[2] };
  mostrar(() => { titulo('Instalar o app'); return [el('h2', {}, 'Baixando as listas…'), el('p', {}, 'Pode levar alguns segundos.')]; }, true);
  baixarListas().then(() => {
    guarda.gravar('acesso', S.acesso);
    S.erroEnvio = '';
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    inicio();
    enviarFila();
  }).catch(e => {
    S.acesso = antes;
    mostrar(() => [el('h2', {}, 'Não deu certo'), el('p', { class: 'erro' }, e.message),
      botao('Tentar de novo', () => mostrar(telaInstalar, true), 'cheio')], true);
  });
  return '';
}

/* ---------- Operador ---------- */
function telaOperador() {
  titulo('Quem vai trabalhar?');
  const t = turnoAgora(), nomes = S.cfg.operadores;
  return [
    el('h2', {}, 'Toque no seu nome'),
    t.nome ? el('p', { class: 'dica' }, 'Turno: ' + t.nome + ', das ' + t.ini + ' às ' + t.fim) : null,
    !nomes.length ? el('p', {}, 'Ainda não há operadores cadastrados.') : null,
    nomes.map(n => botao(n, () => escolher(n))),
    botao('Meu nome não está na lista', () => mostrar(telaNome), 'fraco'),
    operadorValido() ? btVoltar() : null
  ];
}
function telaNome() {
  titulo('Quem vai trabalhar?');
  const i = el('input', { maxLength: 60, autocomplete: 'off', autocapitalize: 'words' });
  i.setAttribute('aria-label', 'Nome e sobrenome');
  const erro = el('p', { class: 'erro' });
  return [el('h2', {}, 'Escreva seu nome e sobrenome'), i, erro, botao('Continuar', () => {
    const n = i.value.trim().replace(/\s+/g, ' ');
    if (n.length < 3) { erro.textContent = 'Escreva o seu nome.'; return; }
    escolher(n);
  }, 'cheio'), btVoltar()];
}
function escolher(nome) {
  S.oper = { nome, turno: turnoAgora().chave };
  guarda.gravar('oper', S.oper);
  inicio();
}

/* ---------- Licença ---------- */
/** Motivo para não abrir checklists novos, ou vazio quando a licença vale. Funciona também sem internet. */
function motivoBloqueio() {
  const l = S.cfg.licenca;
  if (!l) return 'O checklist ainda não tem licença.';
  if (l.estado !== 'ativa') return l.texto;
  return Date.now() > l.fim ? 'A licença venceu em ' + new Date(l.fim).toLocaleDateString('pt-BR') + '.' : '';
}
function avisoLicenca() {
  const l = S.cfg.licenca, dias = Math.floor((l.fim - Date.now()) / 864e5);
  if (dias > l.avisar) return null;
  return el('p', { class: 'erro' }, 'A licença vence ' + (dias > 1 ? 'em ' + dias + ' dias' : dias === 1 ? 'amanhã' : 'hoje') + '. Avise o escritório.');
}
function telaBloqueada() {
  titulo('Checklist da Frota');
  const msg = el('p', { class: 'dica' });
  return [el('div', { class: 'parada' }, motivoBloqueio()),
    el('h2', {}, 'O checklist está parado'),
    el('p', {}, 'Avise o escritório. Confira também se a data do celular está certa.'),
    S.fila.length ? el('p', {}, 'Os checklists que já estão neste celular não foram perdidos.') : null,
    botao('Tentar de novo', async () => {
      msg.textContent = 'Aguarde…';
      try { await enviarFila(); await baixarListas(); inicio(); } catch (e) { msg.textContent = e.message; }
    }, 'cheio'), msg];
}

/* ---------- Início ---------- */
function inicio() {
  R = null; trilha = []; atual = null; telaFim.pintar = null;
  mostrar(!S.acesso || !S.cfg ? telaInstalar : motivoBloqueio() ? telaBloqueada : operadorValido() ? telaInicio : telaOperador);
}
function telaInicio() {
  titulo('Checklist da Frota');
  const caixa = el('div');
  abrirCamera(caixa, lerMaquina);
  return [
    el('div', { class: 'cartao quem' }, el('div', {}, 'Operador', el('b', {}, S.oper.nome)),
      botao('Não sou eu', () => mostrar(telaOperador), 'fraco')),
    avisoLicenca(), el('h2', {}, 'Aponte para o QR da máquina'), caixa,
    botao('QR estragado? Digite a frota', () => mostrar(telaDigitar), 'fraco')
  ];
}
const acharFrota = n => S.cfg.frotas.find(f => f[0] === n);
/** Devolve a mensagem de erro, ou vazio quando abriu a máquina. */
function abrirMaquina(n) {
  const f = acharFrota(n);
  if (!f) return 'A frota ' + n + ' não está cadastrada. Avise o escritório.';
  if (f[5]) return 'A frota ' + n + ' está fora do limite do contrato. Avise o escritório.';
  if (f[2]) return 'A frota ' + n + ' é um implemento. Leia o QR do trator.';
  if (!S.cfg.categorias.some(c => c.nome === f[1])) return 'A frota ' + n + ' está sem categoria. Avise o escritório.';
  R = { frota: n, categoria: f[1], descricao: f[4], cat: S.cfg.categorias.find(c => c.nome === f[1]) };
  if (navigator.vibrate) navigator.vibrate(100);
  mostrar(telaMaquina);
  return '';
}
function lerMaquina(txt) {
  const m = /^CAPUAVA:([0-9A-Z-]{1,12})$/i.exec(txt);
  if (!m) return 'Este QR não é de uma máquina da Capuava.';
  return abrirMaquina(m[1].toUpperCase());
}
function entradaFrota() {
  const i = el('input', { class: 'numero', inputMode: 'numeric', maxLength: 12, autocomplete: 'off' });
  i.setAttribute('aria-label', 'Número da frota');
  return i;
}
function telaDigitar() {
  titulo('Número da frota');
  const i = entradaFrota(), erro = el('p', { class: 'erro' });
  return [el('h2', {}, 'Digite o número da frota'), i, erro,
    botao('Continuar', () => {
      const n = i.value.trim().toUpperCase();
      erro.textContent = n ? abrirMaquina(n) : 'Digite o número pintado na máquina.';
    }, 'cheio'), btVoltar()];
}
function cabecaMaquina() {
  return el('div', { class: 'cartao' }, el('div', { class: 'frota' }, R.frota),
    el('p', {}, R.categoria + (R.descricao ? ' · ' + R.descricao : '')));
}
function telaMaquina() {
  titulo('O que você vai fazer?');
  return [cabecaMaquina(),
    botao('Checklist do turno', () => { limpar('Checklist'); mostrar(telaHorimetro); }, 'cheio'),
    botao('Máquina quebrou ou parou', () => { limpar('Quebra'); mostrar(telaMotivo); }, 'ruim'),
    botao('Não é esta máquina', inicio, 'fraco')];
}
/** Começa do zero as respostas, mantendo só a máquina. */
function limpar(tipo) {
  R = { frota: R.frota, categoria: R.categoria, descricao: R.descricao, cat: R.cat, tipo, itens: [], itensImpl: [] };
}
// guarda a categoria do começo: uma atualização das listas não muda o checklist no meio
const categoria = () => R.cat;

/* ---------- Horímetro ou Km ---------- */
const nBR = n => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
/** "4.520,5" -> 4520.5; "4520.5" -> 4520.5; "4.520" -> 4520. Devolve NaN se não for número. */
function lerNumero(txt) {
  let s = String(txt).trim();
  if (!/^\d[\d.]*(,\d+)?$/.test(s)) return NaN;
  if (s.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  return Number(s);
}
/** Motivo do aviso, ou vazio quando o valor parece certo. */
function estranho(valor, un, ultimo, agora) {
  if (!ultimo) return '';
  const [v, t] = ultimo, horas = Math.max(0, (agora - t) / 36e5);
  if (valor < v) return 'É menor que o último, que foi ' + nBR(v) + '.';
  const max = un === 'Km' ? 1000 * Math.max(1, horas / 24) : horas + 2;
  if (valor - v > max) return 'Aumentou muito. O último foi ' + nBR(v) + '.';
  return '';
}
function telaHorimetro() {
  const un = categoria().un, ult = S.cfg.ultimos[R.frota];
  titulo(un === 'Km' ? 'Quilometragem' : 'Horímetro');
  const i = el('input', { class: 'numero', inputMode: 'decimal', maxLength: 12, autocomplete: 'off', value: R.horTxt || '' });
  i.setAttribute('aria-label', un + ' atual');
  const aviso = el('div');
  const seguir = v => { R.hor = v; R.horTxt = i.value; mostrar(telaLocal); };
  i.oninput = () => aviso.replaceChildren();
  return [cabecaMaquina(), el('h2', {}, un === 'Km' ? 'Quantos Km no painel?' : 'Quanto está no horímetro?'), i,
    ult ? el('p', { class: 'dica' }, 'Último: ' + nBR(ult[0])) : null, aviso,
    botao('Continuar', () => {
      const v = lerNumero(i.value);
      if (!isFinite(v)) { aviso.replaceChildren(el('p', { class: 'erro' }, 'Digite só números, como 4520,5.')); return; }
      const m = estranho(v, un, ult, Date.now());
      if (!m) { seguir(v); return; }
      i.blur();
      aviso.replaceChildren(el('div', { class: 'cartao atencao' }, el('p', { class: 'erro' }, 'Confira: ' + nBR(v) + '. ' + m),
        botao('Corrigir', () => { aviso.replaceChildren(); i.focus(); }, 'cheio'),
        botao('Está certo, continuar', () => seguir(v), 'meio')));
    }, 'cheio'), btVoltar()];
}

/* ---------- Local ---------- */
const textoLocal = l => l.talhao === 'Não cadastrado' ? 'Talhão não cadastrado' + (l.localRef ? ', ' + l.localRef : '')
  : l.talhao ? 'Talhão ' + l.talhao : l.local;
function ficouEm(l) {
  Object.assign(R, { local: '', grupo: '', talhao: '', fazenda: '', localRef: '' }, l);
  S.local = { local: R.local, grupo: R.grupo, talhao: R.talhao, fazenda: R.fazenda, localRef: R.localRef };
  guarda.gravar('local', S.local);
  mostrar(telaEstado);
}
function telaLocal() {
  titulo('Local');
  return [el('h2', {}, 'Onde a máquina está?'),
    S.local ? botao(textoLocal(S.local), () => ficouEm(S.local), 'cheio', 'Mesmo lugar da última vez') : null,
    botao('Talhão', () => mostrar(telaGrupo)),
    S.cfg.apoio.map(a => botao(a[0], () => ficouEm({ local: a[0] }), '', a[1])), btVoltar()];
}
function telaGrupo() {
  titulo('Local');
  const faz = [...new Set(S.cfg.grupos.map(g => g.fazenda))];
  return [el('h2', {}, 'Qual grupo de talhões?'),
    faz.map(f => [el('h3', {}, f), S.cfg.grupos.filter(g => g.fazenda === f)
      .map(g => botao(g.sigla + (g.nome ? ' – ' + g.nome : ''), () => mostrar(() => telaTalhao(g))))]).flat(2),
    el('h3', {}, 'Não achou?'), botao('Talhão não cadastrado', () => mostrar(telaNaoCad)), btVoltar()];
}
function telaTalhao(g) {
  titulo('Local');
  return [el('h2', {}, (g.nome || g.sigla) + ': qual talhão?'),
    el('div', { class: 'grade' }, g.talhoes.map(t =>
      botao(t, () => ficouEm({ local: 'Talhão', grupo: g.sigla, talhao: t, fazenda: g.fazenda })))), btVoltar()];
}
function telaNaoCad() {
  titulo('Local');
  const i = el('input', { maxLength: 100, autocomplete: 'off' });
  i.setAttribute('aria-label', 'Onde fica');
  return [el('h2', {}, 'Onde fica?'), el('p', { class: 'dica' }, 'Pode deixar em branco. Exemplo: área nova perto do SI-03'), i,
    botao('Continuar', () => ficouEm({ local: 'Talhão', talhao: 'Não cadastrado', localRef: i.value.trim() }), 'cheio'), btVoltar()];
}

/* ---------- Estado da máquina ---------- */
function telaEstado() {
  titulo('Estado da máquina');
  return [cabecaMaquina(), el('h2', {}, 'Como está a máquina?'),
    botao('✔ Tudo OK', () => { R.tudoOk = 'Sim'; R.itens = []; R.pode = 'Sim'; depoisDaMaquina(); }, 'cheio'),
    botao('Marcar o que tem problema', () => { R.tudoOk = 'Não'; mostrar(telaItens); }, 'meio'), btVoltar()];
}
/** Lista de itens para marcar os que têm problema. lista = [[grupo, texto, crítico]] */
function marcarItens(tit, lista, marcados, pronto) {
  const erro = el('p', { class: 'erro' });
  const partes = [];
  let g = null;
  lista.forEach(([grupo, txt, crit]) => {
    if (grupo !== g) { g = grupo; partes.push(el('h3', {}, grupo)); }
    const tem = () => marcados.findIndex(m => m[0] === txt);
    const b = botao((crit ? '⚠ ' : '') + txt, () => {
      const i = tem();
      if (i >= 0) marcados.splice(i, 1); else marcados.push([txt, crit]);
      pintar();
    });
    const pintar = () => { b.classList.toggle('marcado', tem() >= 0); b.setAttribute('aria-pressed', String(tem() >= 0)); erro.textContent = ''; };
    pintar();
    partes.push(b);
  });
  return [el('h2', {}, tit), el('p', { class: 'dica' }, 'Toque só no que está com problema. ⚠ para a máquina.'), partes,
    el('div', { class: 'rodape' }, erro, botao('Continuar', () => {
      if (!marcados.length) { erro.textContent = 'Toque em pelo menos um item ou volte.'; return; }
      pronto();
    }, 'cheio'), btVoltar())].flat();
}
const temCritico = l => l.some(m => m[1]);
function telaItens() {
  titulo('Problemas da máquina');
  return marcarItens('O que está com problema?', categoria().itens, R.itens, () => {
    if (temCritico(R.itens)) { R.pode = 'Não'; depoisDaMaquina(); } else mostrar(telaPode);
  });
}
function telaPode() {
  titulo('Estado da máquina');
  return [cabecaMaquina(), el('h2', {}, 'A máquina pode trabalhar?'),
    botao('Sim, pode trabalhar', () => { R.pode = 'Sim'; depoisDaMaquina(); }, 'cheio'),
    botao('Não, está parada', () => { R.pode = 'Não'; depoisDaMaquina(); }, 'ruim'), btVoltar()];
}
function depoisDaMaquina() { mostrar(categoria().impl ? telaTemImpl : telaObs); }

/* ---------- Implemento ---------- */
function telaTemImpl() {
  titulo('Implemento');
  return [el('h2', {}, 'Tem implemento acoplado?'),
    botao('Sim', () => { R.impl = 'Sim'; mostrar(telaNumImpl); }, 'cheio'),
    botao('Não', () => { Object.assign(R, { impl: 'Não', implFrota: '', implTipo: '', itensImpl: [] }); mostrar(telaObs); }, 'meio'),
    btVoltar()];
}
function telaNumImpl() {
  titulo('Implemento');
  const i = entradaFrota(), erro = el('p', { class: 'erro' });
  i.value = R.implFrota || '';
  return [el('h2', {}, 'Número do implemento'), i, erro, botao('Continuar', () => {
    const n = i.value.trim().toUpperCase();
    if (!/^[0-9A-Z-]{1,12}$/.test(n)) { erro.textContent = 'Digite o número pintado no implemento.'; return; }
    const f = acharFrota(n);
    if (f && !f[2]) { erro.textContent = 'A frota ' + n + ' não é um implemento. Confira o número.'; return; }
    const tipo = f && S.cfg.implementos[f[3]] ? f[3] : S.cfg.implGeral;
    if (n !== R.implFrota || tipo !== R.implTipo) R.itensImpl = [];
    Object.assign(R, { implFrota: n, implTipo: tipo, implDesc: f ? f[4] : 'não cadastrado' });
    mostrar(telaImpl);
  }, 'cheio'), btVoltar()];
}
function telaImpl() {
  titulo('Implemento');
  return [el('div', { class: 'cartao' }, el('div', { class: 'frota' }, R.implFrota), el('p', {}, R.implDesc)),
    el('h2', {}, 'Como está o implemento?'),
    botao('✔ Tudo OK', () => { R.itensImpl = []; mostrar(telaObs); }, 'cheio'),
    botao('Marcar o que tem problema', () => mostrar(telaItensImpl), 'meio'), btVoltar()];
}
function telaItensImpl() {
  titulo('Problemas do implemento');
  return marcarItens('O que está com problema?', S.cfg.implementos[R.implTipo] || [], R.itensImpl, () => mostrar(telaObs));
}

/* ---------- Quebra ---------- */
function telaMotivo() {
  titulo('Aviso de quebra');
  return [cabecaMaquina(), el('h2', {}, 'O que aconteceu?'),
    S.cfg.motivos.map(m => botao(m, () => { R.motivo = m; mostrar(telaParou); })), btVoltar()];
}
function telaParou() {
  titulo('Aviso de quebra');
  return [cabecaMaquina(), el('h2', {}, 'A máquina parou?'),
    botao('Parou totalmente', () => { R.parou = 'Sim'; mostrar(telaObs); }, 'ruim'),
    botao('Está rodando com problema', () => { R.parou = 'Não'; mostrar(telaObs); }, 'meio'), btVoltar()];
}

/* ---------- Conferência e envio ---------- */
const vaiParar = () => R.tipo === 'Quebra' ? R.parou === 'Sim' : R.pode === 'Não' || temCritico(R.itens) || temCritico(R.itensImpl);
function resumo() {
  if (R.tipo === 'Quebra') return [R.motivo, R.parou === 'Sim' ? 'Parou totalmente' : 'Está rodando com problema'];
  const n = R.itens.length + R.itensImpl.length;
  return [categoria().un + ': ' + nBR(R.hor), textoLocal(R), n ? n + (n === 1 ? ' problema marcado' : ' problemas marcados') : 'Tudo OK',
    R.impl === 'Sim' ? 'Implemento ' + R.implFrota : ''].filter(Boolean);
}
function telaObs() {
  titulo('Conferir e enviar');
  const o = el('textarea', { rows: 3, maxLength: 500, value: R.obs || '' });
  o.setAttribute('aria-label', 'Observação');
  o.oninput = () => { R.obs = o.value; };
  return [cabecaMaquina(), el('div', { class: 'cartao' }, resumo().map(t => el('p', {}, t))),
    vaiParar() ? el('div', { class: 'parada' }, 'A máquina vai ficar como PARADA e a oficina será avisada.') : null,
    el('p', { class: 'dica' }, 'Quer escrever alguma coisa? (opcional)'), o,
    botao('Enviar', concluir, vaiParar() ? 'ruim' : 'cheio'), btVoltar()];
}
function novoId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
}
function concluir() {
  if (!R || R.id) return;                   // toque duplo não grava duas vezes
  const feitoEm = Date.now(), quebra = R.tipo === 'Quebra';
  R.id = novoId();
  const reg = {
    id: R.id, feitoEm, tipo: R.tipo, operador: S.oper.nome, turno: turnoAgora().nome, frota: R.frota, categoria: R.categoria,
    hor: R.hor, local: R.local, grupo: R.grupo, talhao: R.talhao, fazenda: R.fazenda, localRef: R.localRef,
    tudoOk: R.tudoOk, itens: R.itens, pode: R.pode, impl: R.impl, implFrota: R.implFrota, implTipo: R.implTipo,
    itensImpl: R.itensImpl, motivo: R.motivo, parou: R.parou, obs: (R.obs || '').trim(), versao: VERSAO
  };
  S.fila.push(reg);
  try { guarda.gravar('fila', S.fila); } catch (e) {
    S.fila.pop();
    R.id = '';
    $('tela').prepend(el('p', { class: 'erro' }, 'O celular está sem espaço e não guardou o checklist. Avise o escritório.'));
    scrollTo(0, 0);
    return;
  }
  if (!quebra) { S.cfg.ultimos[R.frota] = [R.hor, feitoEm]; guarda.gravar('cfg', S.cfg); }
  telaFim.id = R.id;
  telaFim.parada = vaiParar() || quebra;
  trilha = []; atual = null;
  mostrar(telaFim);
  enviarFila();
}
function telaFim() {
  titulo('Pronto');
  const caixa = el('div', { class: 'cartao fim' });
  telaFim.pintar = () => {
    const falta = S.fila.some(r => r.id === telaFim.id);
    caixa.replaceChildren(...[
      el('div', { class: 'sinal' }, '✔'), el('h2', {}, falta ? 'Guardado no celular' : 'Enviado!'),
      el('p', {}, falta ? 'Será enviado sozinho quando houver internet.' : 'O checklist já está na planilha.'),
      telaFim.parada ? el('br') : null,
      telaFim.parada ? el('p', falta ? { class: 'parada' } : {}, falta ? 'A oficina ainda NÃO foi avisada.' : 'A oficina já foi avisada.') : null
    ].filter(Boolean));
  };
  telaFim.pintar();
  return [caixa, botao('Concluir', inicio, 'cheio')];
}

/* ---------- Menu ---------- */
function telaMenu() {
  titulo('Menu');
  const msg = el('p', { class: 'dica' });
  return [
    botao('Trocar o operador', () => { if (motivoBloqueio()) inicio(); else mostrar(telaOperador); }),
    botao('Enviar e atualizar agora', async () => {
      msg.textContent = 'Aguarde…';
      try {
        await enviarFila();
        await baixarListas();
        msg.textContent = S.fila.length ? 'Ainda há checklists para enviar. ' + S.erroEnvio : 'Tudo enviado e listas atualizadas.';
      } catch (e) { msg.textContent = e.rede ? 'Sem internet agora. O app tenta de novo sozinho.' : e.message; }
    }), msg,
    botao('Tema claro ou escuro', () => { guarda.gravar('noite', document.body.classList.toggle('noite')); }),
    botao('Ler o QR de instalação', () => mostrar(telaInstalar)),
    el('p', { class: 'dica' }, 'Versão ' + VERSAO), btVoltar()];
}

/* ---------- Partida ---------- */
$('btMenu').onclick = () => { if (S.acesso && S.cfg && atual !== telaMenu && atual !== telaFim) mostrar(telaMenu); };
if (guarda.ler('noite', false)) document.body.classList.add('noite');

// botão Voltar do Android volta uma tela, sem fechar o app no meio do checklist
history.pushState(1, '');
addEventListener('popstate', () => { history.pushState(1, ''); if (atual !== telaInicio && atual !== telaFim) voltar(); });

function conferirTurno() {
  if (!S.cfg || document.hidden) return;
  if (atual === telaInicio && (motivoBloqueio() || !operadorValido())) inicio();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { fecharCamera(); return; }
  if (atual === telaInicio || atual === telaInstalar) { conferirTurno(); if (!fluxo) desenhar(); }
  sincronizar();
});
addEventListener('online', sincronizar);
setInterval(() => { conferirTurno(); if (S.fila.length) enviarFila(); }, 30000);

if ('serviceWorker' in navigator) {
  const tinha = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
  // versão nova do app: só recarrega se não houver checklist em andamento
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (tinha && !R) location.reload(); });
}
inicio();
sincronizar();
