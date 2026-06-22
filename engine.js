/*
 * Resta Um — motor de jogo + resolvedor (solver)
 * --------------------------------------------------
 * Tabuleiro inglês padrão: cruz (+) de 7x7 com os 4 cantos 2x2 removidos = 33 casas.
 *
 * Representação de estado:
 *   - Internamente cada casa válida recebe um índice 0..32.
 *   - O "estado" exposto à UI é uma CHAVE numérica = soma de 2**idx para cada pino presente.
 *     33 bits cabem com folga em um Number (< 2^53), então as operações são exatas
 *     usando aritmética (sem operadores bit-a-bit, que em JS são limitados a 32 bits).
 *
 * Este arquivo funciona como:
 *   - script clássico no navegador  -> define window.RestaUmEngine
 *   - módulo CommonJS no Node        -> module.exports
 */
(function (factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  // globalThis cobre window (página) e self (Web Worker)
  if (typeof globalThis !== 'undefined') globalThis.RestaUmEngine = api;
})(function () {
  'use strict';

  // ---- Geometria do tabuleiro ------------------------------------------------
  const SIZE = 7;

  // casa válida = pertence à cruz (não é um dos cantos 2x2)
  function isValidCell(r, c) {
    if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return false;
    const rOuter = r < 2 || r > 4;
    const cOuter = c < 2 || c > 4;
    return !(rOuter && cOuter);
  }

  // índice por casa e lista de casas
  const cellIndex = [];     // cellIndex[r][c] = idx | -1
  const CELLS = [];         // CELLS[idx] = {r, c}
  for (let r = 0; r < SIZE; r++) {
    cellIndex[r] = [];
    for (let c = 0; c < SIZE; c++) {
      if (isValidCell(r, c)) {
        cellIndex[r][c] = CELLS.length;
        CELLS.push({ r, c });
      } else {
        cellIndex[r][c] = -1;
      }
    }
  }
  const N = CELLS.length;                 // 33
  const CENTER_IDX = cellIndex[3][3];     // casa central

  // potências de 2 exatas (POW[i] = 2**i)
  const POW = new Array(N);
  for (let i = 0; i < N; i++) POW[i] = Math.pow(2, i);

  // ---- Movimentos ------------------------------------------------------------
  // Um movimento: um pino salta sobre um vizinho (h/v) para uma casa vazia 2 adiante,
  // capturando o pino saltado.  {from, over, to}
  const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const MOVES = [];
  for (let idx = 0; idx < N; idx++) {
    const { r, c } = CELLS[idx];
    for (const [dr, dc] of DIRS) {
      const orR = r + dr, orC = c + dc;        // casa do pino saltado
      const toR = r + 2 * dr, toC = c + 2 * dc; // destino
      if (isValidCell(orR, orC) && isValidCell(toR, toC)) {
        MOVES.push({
          from: idx,
          over: cellIndex[orR][orC],
          to: cellIndex[toR][toC],
        });
      }
    }
  }

  // movimentos que partem de cada casa (para destacar na UI)
  const MOVES_FROM = Array.from({ length: N }, () => []);
  for (const m of MOVES) MOVES_FROM[m.from].push(m);

  // ---- Simetrias do tabuleiro (grupo diedral D4, 8 simetrias) ----------------
  // Vencer-no-centro é INVARIANTE sob as 8 simetrias (o centro é fixo em todas).
  // SYM[k][i] = índice para onde a casa i vai sob a simetria k. Usado para
  // canonicalizar estados no cache de "sem-saída" (colapsa até 8 estados em 1).
  const SYM_FNS = [
    (r, c) => [r, c],          // identidade
    (r, c) => [c, 6 - r],      // rot 90
    (r, c) => [6 - r, 6 - c],  // rot 180
    (r, c) => [6 - c, r],      // rot 270
    (r, c) => [r, 6 - c],      // espelho horizontal
    (r, c) => [6 - r, c],      // espelho vertical
    (r, c) => [c, r],          // transposta (diagonal)
    (r, c) => [6 - c, 6 - r],  // anti-transposta
  ];
  const SYM = SYM_FNS.map((f) => {
    const perm = new Int8Array(N);
    for (let i = 0; i < N; i++) {
      const { r, c } = CELLS[i];
      const [nr, nc] = f(r, c);
      perm[i] = cellIndex[nr][nc];
    }
    return perm;
  });
  const NSYM = SYM.length;

  // ---- Estado inicial --------------------------------------------------------
  let FULL_KEY = 0;
  for (let i = 0; i < N; i++) FULL_KEY += POW[i];
  const START_KEY = FULL_KEY - POW[CENTER_IDX]; // tudo cheio, centro vazio

  // ---- Conversões chave <-> vetor -------------------------------------------
  function arrayFromKey(key) {
    const board = new Int8Array(N);
    for (let i = 0; i < N; i++) board[i] = Math.floor(key / POW[i]) % 2;
    return board;
  }

  function pegCount(key) {
    let n = 0;
    for (let i = 0; i < N; i++) if (Math.floor(key / POW[i]) % 2) n++;
    return n;
  }

  function hasPeg(key, idx) {
    return Math.floor(key / POW[idx]) % 2 === 1;
  }

  // ---- Consultas de jogo -----------------------------------------------------
  function isMoveApplicable(key, m) {
    return hasPeg(key, m.from) && hasPeg(key, m.over) && !hasPeg(key, m.to);
  }

  function applyMove(key, m) {
    // assume aplicável
    return key - POW[m.from] - POW[m.over] + POW[m.to];
  }

  function legalMovesFrom(key, fromIdx) {
    const out = [];
    for (const m of MOVES_FROM[fromIdx]) if (isMoveApplicable(key, m)) out.push(m);
    return out;
  }

  function allLegalMoves(key) {
    const out = [];
    for (const m of MOVES) if (isMoveApplicable(key, m)) out.push(m);
    return out;
  }

  function hasAnyMove(key) {
    for (const m of MOVES) if (isMoveApplicable(key, m)) return true;
    return false;
  }

  function isWin(key, goalCenter) {
    if (pegCount(key) !== 1) return false;
    if (!goalCenter) return true;
    return hasPeg(key, CENTER_IDX);
  }

  // ---- Resolvedor (DFS com memorização de estados sem solução) ---------------
  // Um estado está em `failed` quando, a partir dele, é impossível chegar ao
  // objetivo.  Isso independe de como se chegou nele, então o cache é válido
  // para a sessão inteira (por configuração de objetivo).
  const failedCache = {
    center: new Set(),
    any: new Set(),
  };

  function clearSolverCache() {
    failedCache.center.clear();
    failedCache.any.clear();
  }

  // ---- Poda pagoda (resource count) -----------------------------------------
  // Uma função pagoda p atribui pesos às casas com p[a]+p[b] >= p[c] para todo
  // salto (a sobre b -> c). O "potencial" = soma de p sobre as casas ocupadas
  // nunca AUMENTA com um lance. Para vencer no centro precisamos de potencial
  // final = p[centro]; logo, se o potencial atual < p[centro] para ALGUMA pagoda,
  // o centro é inalcançável e podemos podar (corte sólido, nunca dá falso corte).
  let PAGODAS = []; // [{ w:[...], pc:Number }]
  function setPagodas(list) {
    PAGODAS = list.map((w) => ({ w, pc: w[CENTER_IDX] }));
  }

  // Bateria padrão (escolhida por cobertura de estados-sem-saída amostrados).
  // Cada vetor tem 33 pesos, um por casa, satisfazendo a desigualdade pagoda.
  const DEFAULT_PAGODAS = [
    [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0],
    [0, 0, 0, 1, 1, 1, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 2, 1, 1, 0, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 0, 0],
    [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0],
  ];
  setPagodas(DEFAULT_PAGODAS);

  /**
   * Resolve a partir de `startKey`.
   * opts: { goalCenter=true, nodeLimit=20_000_000, useCache=true }
   * Retorna { solved, path:[moves], nodes, aborted }
   */
  function solve(startKey, opts) {
    opts = opts || {};
    const goalCenter = opts.goalCenter !== false;
    const nodeLimit = opts.nodeLimit || 20000000;
    const useCache = opts.useCache !== false;
    const failed = useCache
      ? failedCache[goalCenter ? 'center' : 'any']
      : new Set();

    const board = arrayFromKey(startKey);
    let key = startKey;
    let pegs = pegCount(startKey);
    const path = [];
    let nodes = 0;
    let aborted = false;

    // pagoda só se aplica ao objetivo-centro
    const usePagoda = goalCenter && PAGODAS.length > 0 && opts.usePagoda !== false;
    const nP = usePagoda ? PAGODAS.length : 0;
    const pots = new Float64Array(nP); // potencial corrente de cada pagoda
    if (usePagoda) {
      for (let k = 0; k < nP; k++) {
        const w = PAGODAS[k].w;
        let s = 0;
        for (let i = 0; i < N; i++) if (board[i]) s += w[i];
        pots[k] = s;
      }
    }

    // canonicalização por simetria só é válida para o objetivo-centro
    // (o centro é fixo sob todas as simetrias). Mantemos as 8 chaves
    // transformadas de forma incremental e a canônica = menor delas.
    const useSym = goalCenter && opts.useSym !== false;
    const transKeys = new Float64Array(NSYM);
    if (useSym) {
      for (let k = 0; k < NSYM; k++) {
        const perm = SYM[k];
        let s = 0;
        for (let i = 0; i < N; i++) if (board[i]) s += POW[perm[i]];
        transKeys[k] = s;
      }
    }
    function canonical() {
      let mn = transKeys[0];
      for (let k = 1; k < NSYM; k++) if (transKeys[k] < mn) mn = transKeys[k];
      return mn;
    }

    function dfs() {
      nodes++;
      if (nodes > nodeLimit) { aborted = true; return false; }

      if (pegs === 1) {
        // vitória apenas se objetivo satisfeito
        if (!goalCenter || board[CENTER_IDX] === 1) return true;
        // 1 pino fora do centro: beco sem saída para objetivo-centro
        return false;
      }

      // poda pagoda: se algum potencial caiu abaixo do necessário no centro,
      // a vitória no centro é impossível a partir daqui.
      if (usePagoda) {
        for (let k = 0; k < nP; k++) if (pots[k] < PAGODAS[k].pc) return false;
      }

      const memoKey = useSym ? canonical() : key;
      if (failed.has(memoKey)) return false;

      for (let i = 0; i < MOVES.length; i++) {
        const m = MOVES[i];
        if (board[m.from] && board[m.over] && !board[m.to]) {
          // aplica
          board[m.from] = 0; board[m.over] = 0; board[m.to] = 1;
          key += POW[m.to] - POW[m.from] - POW[m.over];
          pegs--;
          if (usePagoda) {
            for (let k = 0; k < nP; k++) {
              const w = PAGODAS[k].w;
              pots[k] += w[m.to] - w[m.from] - w[m.over];
            }
          }
          if (useSym) {
            for (let k = 0; k < NSYM; k++) {
              const perm = SYM[k];
              transKeys[k] += POW[perm[m.to]] - POW[perm[m.from]] - POW[perm[m.over]];
            }
          }

          const ok = dfs();

          // desfaz
          board[m.from] = 1; board[m.over] = 1; board[m.to] = 0;
          key += POW[m.from] + POW[m.over] - POW[m.to];
          pegs++;
          if (usePagoda) {
            for (let k = 0; k < nP; k++) {
              const w = PAGODAS[k].w;
              pots[k] -= w[m.to] - w[m.from] - w[m.over];
            }
          }
          if (useSym) {
            for (let k = 0; k < NSYM; k++) {
              const perm = SYM[k];
              transKeys[k] -= POW[perm[m.to]] - POW[perm[m.from]] - POW[perm[m.over]];
            }
          }

          if (ok) { path.push(m); return true; }
          if (aborted) return false;
        }
      }

      failed.add(memoKey);
      return false;
    }

    const solved = dfs();
    path.reverse(); // foi montado da folha para a raiz
    return { solved, path, nodes, aborted };
  }

  /**
   * Dado o histórico de estados do jogador (chaves), do início ao atual,
   * encontra o estado MAIS RECENTE a partir do qual ainda era possível vencer,
   * e devolve a solução desse ponto.
   *
   * Varredura do estado atual para trás. Vantagens:
   *   - estados "travados" (sem lances) resolvem instantaneamente;
   *   - o cache de estados-sem-saída esquenta vindo das posições com poucos
   *     pinos (baratas), então ao chegar na fronteira vencível a busca já está
   *     bem podada — evitando o estouro de nós que daria falso-negativo num
   *     ataque "frio" a um estado de muitos pinos.
   *
   * historyKeys[0] = início (sempre solúvel),  historyKeys[last] = estado atual.
   * Retorna { index, path, fromCurrent } ou null (não deveria acontecer).
   */
  function findLastWinnable(historyKeys, opts) {
    opts = Object.assign({ nodeLimit: 1200000 }, opts || {});
    const last = historyKeys.length - 1;
    for (let j = last; j >= 0; j--) {
      const res = solve(historyKeys[j], opts);
      if (res.solved) {
        return { index: j, path: res.path, fromCurrent: j === last };
      }
    }
    // Rede de segurança: o início é sempre vencível; resolve sem limite de nós.
    const res0 = solve(historyKeys[0], Object.assign({}, opts, { nodeLimit: 1e15 }));
    if (res0.solved) return { index: 0, path: res0.path, fromCurrent: last === 0 };
    return null;
  }

  // ---- Função pagoda (opcional, para diagnóstico de posição morta) -----------
  // Não usada no DFS por padrão, mas exposta caso útil.

  return {
    SIZE,
    N,
    CELLS,
    CENTER_IDX,
    MOVES,
    MOVES_FROM,
    START_KEY,
    FULL_KEY,
    isValidCell,
    cellIndexOf: (r, c) => cellIndex[r][c],
    arrayFromKey,
    pegCount,
    hasPeg,
    applyMove,
    isMoveApplicable,
    legalMovesFrom,
    allLegalMoves,
    hasAnyMove,
    isWin,
    solve,
    findLastWinnable,
    clearSolverCache,
    setPagodas,
    getPagodas: () => PAGODAS,
  };
});
