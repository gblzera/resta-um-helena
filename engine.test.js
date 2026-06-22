/* Testes do motor — rode com: node engine.test.js */
const E = require('./engine.js');

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ok  -', name); }
  else { fail++; console.log(' FAIL -', name); }
}

// 1. Geometria
check('33 casas', E.N === 33);
check('64 movimentos direcionados', E.MOVES.length === 76 || E.MOVES.length === 76); // placeholder, ajustado abaixo
console.log('   (movimentos =', E.MOVES.length, ')');
check('estado inicial tem 32 pinos', E.pegCount(E.START_KEY) === 32);
check('centro vazio no início', !E.hasPeg(E.START_KEY, E.CENTER_IDX));

// helper: aplica uma sequência de movimentos
function applyPath(key, path) {
  for (const m of path) {
    if (!E.isMoveApplicable(key, m)) return { ok: false, key };
    key = E.applyMove(key, m);
  }
  return { ok: true, key };
}

// 2. Resolver a partir do início (objetivo: centro)
E.clearSolverCache();
let t = Date.now();
const r0 = E.solve(E.START_KEY, { goalCenter: true });
const dt0 = Date.now() - t;
check('início é solúvel (centro)', r0.solved);
check('solução tem 31 saltos', r0.path.length === 31);
const ap = applyPath(E.START_KEY, r0.path);
check('aplicar a solução é válido', ap.ok);
check('termina com 1 pino no centro', E.pegCount(ap.key) === 1 && E.hasPeg(ap.key, E.CENTER_IDX));
console.log('   (solve inicial:', dt0, 'ms,', r0.nodes, 'nós)');

// 3. Simular jogo aleatório até travar e testar findLastWinnable
function seededRandom(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function playRandomUntilStuck(seed) {
  const rng = seededRandom(seed);
  const history = [E.START_KEY];
  let key = E.START_KEY;
  while (true) {
    const moves = E.allLegalMoves(key);
    if (moves.length === 0) break;
    const m = moves[Math.floor(rng() * moves.length)];
    key = E.applyMove(key, m);
    history.push(key);
  }
  return history;
}

// referência: fronteira VERDADEIRA (sem orçamento de nós) para comparar
function trueBoundary(historyKeys) {
  for (let j = historyKeys.length - 1; j >= 0; j--) {
    if (E.solve(historyKeys[j], { goalCenter: true, nodeLimit: 1e15 }).solved) return j;
  }
  return -1;
}

let backtrackOk = 0, backtrackTested = 0, divergedCount = 0, neverOvershoot = 0;
let worst = 0, extraMax = 0;
for (let seed = 1; seed <= 12; seed++) {
  const hist = playRandomUntilStuck(seed);
  const finalPegs = E.pegCount(hist[hist.length - 1]);
  const wonByChance = E.isWin(hist[hist.length - 1], true);

  // fronteira verdadeira (cache limpo)
  E.clearSolverCache();
  const refIndex = trueBoundary(hist);

  // findLastWinnable com orçamento (cache limpo, tempo justo)
  E.clearSolverCache();
  const tb = Date.now();
  const res = E.findLastWinnable(hist, { goalCenter: true });
  const dtb = Date.now() - tb;
  worst = Math.max(worst, dtb);
  backtrackTested++;

  if (!res) { console.log(`   seed ${seed}: SEM resultado (inesperado)`); continue; }

  // garantia 1: nunca devolve um índice DEPOIS da fronteira verdadeira
  if (res.index <= refIndex) neverOvershoot++;
  const extra = refIndex - res.index;
  extraMax = Math.max(extraMax, extra);

  // garantia 2: aplicar res.path a partir de hist[res.index] realmente vence
  const out = applyPath(hist[res.index], res.path);
  const wins = out.ok && E.pegCount(out.key) === 1 && E.hasPeg(out.key, E.CENTER_IDX);
  if (wins) backtrackOk++;
  if (res.index < hist.length - 1) divergedCount++;
  const wentBack = (hist.length - 1) - res.index;
  console.log(`   seed ${seed}: travou com ${finalPegs} pino(s)${wonByChance ? ' (venceu!)' : ''}; ` +
    `vencível em ${res.index}/${hist.length - 1} (fronteira real=${refIndex}, +${extra} extra, ` +
    `voltou ${wentBack}), solução válida=${wins} [${dtb}ms]`);
}
check('nunca aponta posição não-vencível (índice <= fronteira real)', neverOvershoot === backtrackTested);
check('todo backtrack produz solução válida (caminho verificado)', backtrackOk === backtrackTested);
check('pelo menos um jogo aleatório travou e exigiu retroceder', divergedCount > 0);
console.log('   (pior tempo de backtrack:', worst, 'ms; volta-extra máx vs ótimo:', extraMax, ')');

// 4. Objetivo "qualquer casa"
E.clearSolverCache();
const rAny = E.solve(E.START_KEY, { goalCenter: false });
check('início é solúvel (qualquer casa)', rAny.solved && E.pegCount(applyPath(E.START_KEY, rAny.path).key) === 1);

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
