/* Teste de integração do game.js sem navegador.
 * Usa um shim mínimo de DOM e simula cliques. Rode com: node game.test.js
 *
 * Cobre: jogo vencedor completo via cliques, novo jogo, travar + resolvedor
 * (retrocesso) + reprodução da solução, "assumir daqui", resolver desde o
 * início (autoplay) e desfazer. */
const path = require('path');
const fs = require('fs');
const ROOT = __dirname;

// ---------- shim de DOM + relógio controlável ----------
let timerQueue = [];
global.setTimeout = (fn) => { timerQueue.push(fn); return timerQueue.length; };
global.clearTimeout = () => {};
// drena timers E microtasks (as continuações .then dos Promises do solver)
async function flush(limit = 100000) {
  let n = 0;
  while (timerQueue.length && n < limit) { timerQueue.shift()(); n++; await Promise.resolve(); }
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

class Cls {
  constructor() { this.s = new Set(); }
  add(...c) { c.forEach((x) => x && this.s.add(x)); }
  remove(...c) { c.forEach((x) => this.s.delete(x)); }
  contains(c) { return this.s.has(c); }
  toggle(c, on) { if (on === undefined) on = !this.s.has(c); on ? this.s.add(c) : this.s.delete(c); return on; }
}
class El {
  constructor(tag) { this.tagName = tag; this.children = []; this.parentNode = null; this.style = {}; this.dataset = {}; this.classList = new Cls(); this._l = {}; this._text = ''; }
  set className(v) { this._cn = v; this.classList = new Cls(); String(v).split(/\s+/).forEach((x) => x && this.classList.add(x)); }
  get className() { return this._cn || ''; }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text; }
  set innerHTML(v) { if (v === '') this.children = []; this._html = v; }
  get innerHTML() { return this._html || ''; }
  set checked(v) { this._checked = v; } get checked() { return this._checked; }
  get offsetWidth() { return 100; }
  addEventListener(t, fn) { (this._l[t] = this._l[t] || []).push(fn); }
  removeEventListener() {}
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  scrollIntoView() {}
  click() { (this._l['click'] || []).forEach((fn) => fn({ stopPropagation() {}, target: this })); }
}
const reg = {};
const IDS = ['board', 'peg-count', 'move-count', 'moves-left', 'stat-pegs', 'hint-line', 'overlay', 'ov-text', 'goal-center', 'solution-bar', 'sb-title', 'sb-sub', 'sb-fill', 'sb-prev', 'sb-play', 'sb-next', 'sb-takeover', 'sb-exit', 'm-emoji', 'm-title', 'm-body', 'm-actions', 'modal-bg', 'modal', 'btn-new', 'btn-undo', 'btn-hint', 'btn-solve', 'btn-solve-start'];
IDS.forEach((id) => (reg[id] = new El('div')));
reg['goal-center'].checked = true;
global.document = { getElementById: (id) => reg[id] || (reg[id] = new El('div')), createElement: (t) => new El(t) };
global.window = { innerWidth: 1000, innerHeight: 820, addEventListener() {} };
global.alert = (m) => { throw new Error('alert: ' + m); };

const E = require(path.join(ROOT, 'engine.js'));
global.window.RestaUmEngine = E;
eval(fs.readFileSync(path.join(ROOT, 'game.js'), 'utf8'));

// ---------- utilidades ----------
let pass = 0, fail = 0;
const check = (n, c) => { c ? (pass++, console.log('  ok  -', n)) : (fail++, console.log(' FAIL -', n)); };
const board = reg['board'];
const pegs = () => board.children.filter((c) => c.classList.contains('peg'));
const pegAt = (i) => pegs().find((c) => +c.dataset.idx === i);
const targetTo = (to) => board.children.find((c) => c.classList.contains('target') && +c.dataset.to === to);
async function doMove(m) {
  const p = pegAt(m.from); if (!p) throw new Error('sem pino em ' + m.from); p.click(); await flush();
  const t = targetTo(m.to); if (!t) throw new Error('sem alvo para ' + m.to); t.click(); await flush();
}
const clickF = async (id) => { reg[id].click(); await flush(); };
function seededRandom(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function stuckSeq(seed) { const rng = seededRandom(seed); let key = E.START_KEY; const ms = []; while (true) { const mv = E.allLegalMoves(key); if (!mv.length) break; const m = mv[Math.floor(rng() * mv.length)]; ms.push(m); key = E.applyMove(key, m); } return ms; }

(async () => {
  await flush(); // init

  // 1. jogo vencedor completo via cliques
  E.clearSolverCache();
  const sol = E.solve(E.START_KEY, { goalCenter: true });
  let ok = true; try { for (const m of sol.path) await doMove(m); } catch (e) { ok = false; console.log('   ', e.message); }
  check('jogou a solução completa via UI sem erro', ok);
  check('terminou com 1 pino', pegs().length === 1);
  check('pino final está no centro', pegs()[0] && +pegs()[0].dataset.idx === E.CENTER_IDX);
  check('modal de vitória apareceu', reg['modal-bg'].classList.contains('active'));

  // 2. novo jogo
  await clickF('btn-new');
  check('novo jogo reinicia com 32 pinos', pegs().length === 32);

  // 3. travar e resolver (retrocesso)
  const seq = stuckSeq(10);
  for (const m of seq) await doMove(m);
  check('travou e abriu modal', reg['modal-bg'].classList.contains('active') && /travou/i.test(reg['m-title'].textContent));
  reg['m-actions'].children[0].click(); await flush(); // doSolve
  check('entrou no modo solução', reg['solution-bar'].classList.contains('active'));
  let guard = 0; while (!reg['sb-next'].disabled && guard < 80) { reg['sb-next'].click(); await flush(); guard++; }
  check('solução reproduzida até o fim vence no centro', pegs().length === 1 && +pegs()[0].dataset.idx === E.CENTER_IDX);

  // 4. assumir daqui
  await clickF('btn-new');
  for (const m of seq) await doMove(m);
  reg['m-actions'].children[0].click(); await flush();
  reg['sb-next'].click(); await flush(); reg['sb-next'].click(); await flush();
  await clickF('sb-takeover');
  check('assumir daqui volta ao modo jogo', !reg['solution-bar'].classList.contains('active'));
  check('jogo continua jogável após assumir', pegs().length > 1);

  // 5. resolver desde o início + autoplay
  await clickF('btn-new');
  await clickF('btn-solve-start');
  check('resolver desde o início entra no modo solução', reg['solution-bar'].classList.contains('active'));
  reg['sb-play'].click(); await flush();
  check('autoplay vence com 1 pino', pegs().length === 1);

  // 6. desfazer
  await clickF('btn-new');
  await doMove(E.allLegalMoves(E.START_KEY)[0]);
  check('1 lance -> 31 pinos', pegs().length === 31);
  await clickF('btn-undo');
  check('desfazer -> 32 pinos', pegs().length === 32);

  console.log(`\n${pass} passaram, ${fail} falharam`);
  process.exit(fail ? 1 : 0);
})();
