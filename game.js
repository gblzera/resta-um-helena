/* Resta Um — interface, animação e fluxos do resolvedor.
 * Usa o motor exposto em window.RestaUmEngine (engine.js). */
(function () {
  'use strict';
  const E = window.RestaUmEngine;
  if (!E) { alert('Falha ao carregar engine.js'); return; }

  // ---- camada de cálculo assíncrona ----------------------------------------
  // Roda o resolvedor num Web Worker (quando servido por http/https) para não
  // travar a interface — essencial no celular. Em file:// (duplo-clique), o
  // Worker normalmente falha; aí caímos para o cálculo síncrono no thread
  // principal (com uma breve cessão para o overlay aparecer).
  let worker = null, workerReady = false, workerSeq = 0;
  const workerPending = new Map();

  function initWorker() {
    if (typeof Worker === 'undefined') return;
    try {
      const engineUrl = new URL('engine.js', location.href).href;
      const src =
        'importScripts(' + JSON.stringify(engineUrl) + ');\n' +
        'var E = self.RestaUmEngine;\n' +
        'self.onmessage = function (e) {\n' +
        '  var d = e.data, r;\n' +
        '  if (d.op === "ping") { self.postMessage({ id: d.id, pong: true }); return; }\n' +
        '  try {\n' +
        '    E.clearSolverCache();\n' +
        '    if (d.op === "findLastWinnable") r = E.findLastWinnable(d.keys, { goalCenter: d.goalCenter });\n' +
        '    else if (d.op === "solve") r = E.solve(d.key, { goalCenter: d.goalCenter, nodeLimit: d.nodeLimit });\n' +
        '    else if (d.op === "solveStart") r = E.solve(E.START_KEY, { goalCenter: d.goalCenter });\n' +
        '  } catch (err) { r = { error: String(err) }; }\n' +
        '  self.postMessage({ id: d.id, result: r });\n' +
        '};';
      const url = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
      const w = new Worker(url);
      w.onmessage = (e) => {
        const d = e.data;
        if (d.pong) { workerReady = true; return; }
        const cb = workerPending.get(d.id);
        if (cb) { workerPending.delete(d.id); cb(d.result); }
      };
      w.onerror = () => { workerReady = false; worker = null; };
      worker = w;
      w.postMessage({ id: ++workerSeq, op: 'ping' }); // handshake
    } catch (e) { worker = null; }
  }

  function callSolver(op, args) {
    return new Promise((resolve) => {
      if (worker && workerReady) {
        const id = ++workerSeq;
        workerPending.set(id, resolve);
        worker.postMessage(Object.assign({ id, op }, args));
      } else {
        // fallback síncrono — cede o thread p/ pintar o overlay antes de bloquear
        setTimeout(() => {
          let r;
          try {
            E.clearSolverCache();
            if (op === 'findLastWinnable') r = E.findLastWinnable(args.keys, { goalCenter: args.goalCenter });
            else if (op === 'solve') r = E.solve(args.key, { goalCenter: args.goalCenter, nodeLimit: args.nodeLimit });
            else if (op === 'solveStart') r = E.solve(E.START_KEY, { goalCenter: args.goalCenter });
          } catch (e) { r = null; }
          resolve(r);
        }, 60);
      }
    });
  }

  // ---- refs do DOM ----------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const boardEl = $('board');
  const pegCountEl = $('peg-count');
  const moveCountEl = $('move-count');
  const movesLeftEl = $('moves-left');
  const statPegs = $('stat-pegs');
  const hintLine = $('hint-line');
  const overlay = $('overlay');
  const ovText = $('ov-text');
  const goalToggle = $('goal-center');
  const solBar = $('solution-bar');

  // ---- estado do jogo -------------------------------------------------------
  let state = E.START_KEY;                       // chave atual
  let history = [{ key: E.START_KEY, move: null }]; // pilha de posições
  let selected = -1;                             // casa selecionada (ou -1)
  let goalCenter = true;                         // objetivo no centro?
  let busy = false;                              // bloqueio durante animação
  let mode = 'play';                             // 'play' | 'solution'
  let sol = null;                                // estado da reprodução da solução
  let savedGame = null;                          // jogo do jogador salvo antes do resolvedor

  // ---- geometria / layout ---------------------------------------------------
  const holeEls = new Array(E.N);
  const pegEls = new Map();   // casa -> elemento de pino (apenas ocupadas)
  let targetEls = [];         // marcadores de destino visíveis
  let cell = 64, pegSize = 40, holeSize = 30, targetSize = 32;

  function buildHoles() {
    boardEl.innerHTML = '';
    for (let i = 0; i < E.N; i++) {
      const d = document.createElement('div');
      d.className = 'hole';
      boardEl.appendChild(d);
      holeEls[i] = d;
    }
  }

  function layout() {
    const vv = window.visualViewport;
    const vw = (vv && vv.width) || window.innerWidth;
    const vh = (vv && vv.height) || window.innerHeight;
    // largura disponível (descontando paddings do corpo e da moldura);
    // altura reservando espaço para cabeçalho + controles ficarem visíveis.
    const maxW = vw - 44;
    const maxH = vh - 250;
    const boardPx = Math.max(240, Math.min(maxW, maxH, 520));
    cell = boardPx / 7;
    pegSize = cell * 0.62;
    holeSize = cell * 0.46;
    targetSize = cell * 0.52;
    boardEl.style.width = boardPx + 'px';
    boardEl.style.height = boardPx + 'px';
    for (let i = 0; i < E.N; i++) {
      const { r, c } = E.CELLS[i];
      const h = holeEls[i];
      h.style.width = holeSize + 'px';
      h.style.height = holeSize + 'px';
      h.style.left = (c * cell + (cell - holeSize) / 2) + 'px';
      h.style.top = (r * cell + (cell - holeSize) / 2) + 'px';
    }
    for (const [idx, el] of pegEls) positionPeg(el, idx, true);
    for (const t of targetEls) positionTarget(t.el, t.idx);
  }

  function cellCenter(idx) {
    const { r, c } = E.CELLS[idx];
    return { x: c * cell + cell / 2, y: r * cell + cell / 2 };
  }
  function positionPeg(el, idx, instant) {
    const { x, y } = cellCenter(idx);
    if (instant) { const t = el.style.transition; el.style.transition = 'none'; el.style.left = (x - pegSize / 2) + 'px'; el.style.top = (y - pegSize / 2) + 'px'; void el.offsetWidth; el.style.transition = t; }
    else { el.style.left = (x - pegSize / 2) + 'px'; el.style.top = (y - pegSize / 2) + 'px'; }
    el.style.width = pegSize + 'px';
    el.style.height = pegSize + 'px';
  }
  function positionTarget(el, idx) {
    const { x, y } = cellCenter(idx);
    el.style.width = targetSize + 'px';
    el.style.height = targetSize + 'px';
    el.style.left = (x - targetSize / 2) + 'px';
    el.style.top = (y - targetSize / 2) + 'px';
  }

  // ---- renderização ---------------------------------------------------------
  function makePeg(idx) {
    const el = document.createElement('div');
    el.className = 'peg';
    el.dataset.idx = idx;
    // lê a casa ATUAL no clique (um pino que se moveu tem novo dataset.idx)
    el.addEventListener('click', (e) => { e.stopPropagation(); onPegClick(+el.dataset.idx); });
    boardEl.appendChild(el);
    positionPeg(el, idx, true);
    pegEls.set(idx, el);
    return el;
  }

  // recria todos os pinos para uma chave (sem animação) — usado em reset/undo/saltos
  function snapTo(key) {
    clearTargets();
    for (const [, el] of pegEls) el.remove();
    pegEls.clear();
    for (let i = 0; i < E.N; i++) if (E.hasPeg(key, i)) makePeg(i);
    state = key;
  }

  function clearTargets() {
    for (const t of targetEls) t.el.remove();
    targetEls = [];
    if (selected >= 0) { const p = pegEls.get(selected); if (p) p.classList.remove('selected', 'hint-from'); }
    selected = -1;
  }

  // anima um único lance (move o pino e captura o saltado); atualiza estado
  function animateMove(m) {
    const pegEl = pegEls.get(m.from);
    const capEl = pegEls.get(m.over);
    pegEls.delete(m.from);
    pegEls.delete(m.over);
    pegEls.set(m.to, pegEl);
    pegEl.dataset.idx = m.to;
    positionPeg(pegEl, m.to, false);
    if (capEl) { capEl.classList.add('captured'); setTimeout(() => capEl.remove(), 240); }
    state = E.applyMove(state, m);
  }

  // ---- estatísticas / status ------------------------------------------------
  function updateStats() {
    const pegs = E.pegCount(state);
    pegCountEl.textContent = pegs;
    moveCountEl.textContent = history.length - 1;
    movesLeftEl.textContent = E.allLegalMoves(state).length;
    statPegs.classList.toggle('win', pegs === 1 && (!goalCenter || E.hasPeg(state, E.CENTER_IDX)));
    $('btn-undo').disabled = history.length <= 1 || mode === 'solution';
  }

  function checkStatus() {
    if (mode === 'solution') return;
    const pegs = E.pegCount(state);
    if (E.isWin(state, goalCenter)) {
      const center = E.hasPeg(state, E.CENTER_IDX);
      showModal({
        emoji: center ? '🏆' : '🎉',
        title: center ? 'Vitória perfeita!' : 'Você venceu!',
        body: center
          ? 'Sobrou exatamente 1 pino no centro. Impecável!'
          : 'Sobrou apenas 1 pino. Quer tentar a versão clássica, terminando no centro?',
        actions: [{ label: 'Novo jogo', primary: true, onClick: newGame }],
      });
      return;
    }
    if (!E.hasAnyMove(state)) {
      // sem lances possíveis
      if (pegs === 1) {
        showModal({
          emoji: '😯', title: 'Quase!',
          body: 'Sobrou 1 pino, mas fora do centro. Veja como dava pra terminar no centro.',
          actions: [
            { label: 'Ver solução', primary: true, onClick: () => { closeModal(); doSolve(); } },
            { label: 'Novo jogo', onClick: newGame },
          ],
        });
      } else {
        showModal({
          emoji: '🚧', title: `Você travou com ${pegs} pinos`,
          body: 'Não há mais lances possíveis. Quer que o resolvedor volte até a última posição em que ainda dava pra vencer e mostre como?',
          actions: [
            { label: '🧠 Mostre como eu poderia ter vencido', primary: true, onClick: () => { closeModal(); doSolve(); } },
            { label: 'Novo jogo', onClick: newGame },
          ],
        });
      }
    }
  }

  // ---- interação do jogador -------------------------------------------------
  function onPegClick(idx) {
    if (busy || mode !== 'play') return;
    clearHint();
    if (selected === idx) { clearTargets(); return; }
    clearTargets();
    const moves = E.legalMovesFrom(state, idx);
    if (moves.length === 0) {
      const p = pegEls.get(idx);
      if (p) { p.classList.add('nomove'); setTimeout(() => p.classList.remove('nomove'), 400); }
      return;
    }
    selected = idx;
    pegEls.get(idx).classList.add('selected');
    for (const m of moves) addTarget(m);
  }

  function addTarget(m, gold) {
    const el = document.createElement('div');
    el.className = 'target' + (gold ? ' hint-to' : '');
    el.dataset.to = m.to;
    el.dataset.from = m.from;
    positionTarget(el, m.to);
    el.addEventListener('click', (e) => { e.stopPropagation(); liveMove(m); });
    boardEl.appendChild(el);
    targetEls.push({ el, idx: m.to });
  }

  function liveMove(m) {
    if (busy) return;
    busy = true;
    clearTargets();
    clearHint();
    animateMove(m);
    history.push({ key: state, move: m });
    updateStats();
    setTimeout(() => { busy = false; updateStats(); checkStatus(); }, 285);
  }

  // ---- botões de jogo -------------------------------------------------------
  function newGame() {
    closeModal();
    exitSolutionMode(true);
    history = [{ key: E.START_KEY, move: null }];
    clearHint();
    snapTo(E.START_KEY);
    updateStats();
  }

  function undo() {
    if (busy || mode === 'solution' || history.length <= 1) return;
    clearHint();
    history.pop();
    snapTo(history[history.length - 1].key);
    updateStats();
  }

  // ---- resolvedor: "Resolver / Me ajuda" ------------------------------------
  function doSolve() {
    if (mode === 'solution') exitSolutionMode(true);
    showOverlay('Calculando a melhor sequência…');
    const keys = history.map((h) => h.key);
    callSolver('findLastWinnable', { keys, goalCenter }).then((res) => {
      hideOverlay();
      if (!res || res.error || typeof res.index !== 'number') {
        showModal({ emoji: '🤔', title: 'Não consegui resolver', body: 'Algo inesperado aconteceu. Tente um novo jogo.', actions: [{ label: 'Novo jogo', primary: true, onClick: newGame }] });
        return;
      }
      const curIndex = history.length - 1;
      let title, sub;
      if (res.fromCurrent) {
        title = '✅ Ainda dá pra vencer a partir daqui!';
        sub = `Siga esta sequência de <b>${res.path.length}</b> lance(s) para terminar ${goalCenter ? 'no centro' : 'com 1 pino'}.`;
      } else {
        const back = curIndex - res.index;
        title = '↩︎ Voltei até onde ainda dava pra vencer';
        const diverge = describeDivergence(res.index, res.path[0]);
        sub = `Da posição atual não há mais vitória possível. Recuei <b>${back}</b> jogada(s), até a sua jogada <b>${res.index}</b>. ` +
              `${diverge}A partir dali, esta sequência de <b>${res.path.length}</b> lances vence:`;
      }
      enterSolution({ startKey: keys[res.index], path: res.path, originIndex: res.index, title, sub });
    });
  }

  // descreve o que o jogador fez vs. o recomendado, no ponto de divergência
  function describeDivergence(index, bestMove) {
    const played = history[index + 1] && history[index + 1].move;
    if (!played) return '';
    const sameSpot = played.from === bestMove.from && played.to === bestMove.to;
    if (sameSpot) return '';
    return `No seu jogo, ali você fez ${coord(played.from)}→${coord(played.to)}; o recomendado era ${coord(bestMove.from)}→${coord(bestMove.to)}. `;
  }
  function coord(idx) {
    const { r, c } = E.CELLS[idx];
    return `(${r + 1},${c + 1})`;
  }

  // ---- resolvedor: desde o início ------------------------------------------
  function solveFromStart() {
    if (mode === 'solution') exitSolutionMode(true);
    showOverlay('Resolvendo desde o início…');
    callSolver('solveStart', { goalCenter }).then((res) => {
      hideOverlay();
      if (!res || !res.solved) { showModal({ emoji: '🤔', title: 'Ops', body: 'Não foi possível resolver.', actions: [{ label: 'OK', primary: true, onClick: closeModal }] }); return; }
      enterSolution({
        startKey: E.START_KEY, path: res.path, originIndex: 0,
        title: '⏮ Solução completa desde o início',
        sub: `Sequência de <b>${res.path.length}</b> lances que termina ${goalCenter ? 'com 1 pino no centro' : 'com 1 pino'}.`,
      });
    });
  }

  // ---- dica -----------------------------------------------------------------
  function doHint() {
    if (busy || mode !== 'play') return;
    clearHint();
    clearTargets();
    const hintKey = state;
    showOverlay('Procurando uma boa jogada…');
    callSolver('solve', { key: hintKey, goalCenter, nodeLimit: 800000 }).then((res) => {
      hideOverlay();
      // ignora se o tabuleiro mudou enquanto calculava
      if (mode !== 'play' || state !== hintKey) return;
      if (res && res.solved && res.path && res.path.length) {
        const m = res.path[0];
        selected = m.from;
        const p = pegEls.get(m.from);
        if (p) p.classList.add('selected', 'hint-from');
        addTarget(m, true);
        hintLine.textContent = `Dica: salte ${coord(m.from)} → ${coord(m.to)}.`;
      } else {
        hintLine.textContent = 'Daqui não há vitória possível. Toque em "Resolver / Me ajuda".';
      }
    });
  }
  function clearHint() { hintLine.textContent = ''; }

  // ---- modo solução (reprodução) -------------------------------------------
  function enterSolution(opts) {
    // salva o jogo do jogador para poder voltar
    savedGame = { state, history: history.map((h) => ({ key: h.key, move: h.move })) };
    mode = 'solution';
    clearTargets();
    clearHint();

    // pré-calcula os estados de cada passo
    const states = [opts.startKey];
    let k = opts.startKey;
    for (const m of opts.path) { k = E.applyMove(k, m); states.push(k); }

    sol = { startKey: opts.startKey, path: opts.path, states, step: 0, originIndex: opts.originIndex, playing: false, timer: null };
    snapTo(opts.startKey);
    updateStats();

    $('sb-title').innerHTML = opts.title;
    $('sb-sub').innerHTML = opts.sub;
    solBar.classList.add('active');
    setPlayControls(false);
    updateSolUI();
    closeModal();
    // rola até a barra de solução
    setTimeout(() => solBar.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80);
  }

  function setPlayControls(enabled) {
    ['btn-undo', 'btn-hint', 'btn-solve', 'btn-solve-start'].forEach((id) => { $(id).disabled = !enabled; });
  }

  function updateSolUI() {
    const total = sol.path.length;
    $('sb-fill').style.width = (100 * sol.step / total) + '%';
    $('sb-prev').disabled = sol.step === 0;
    $('sb-next').disabled = sol.step >= total;
    $('sb-play').textContent = sol.playing ? '⏸ Pausar' : (sol.step >= total ? '↺ Repetir' : '▶︎ Reproduzir');
    const sub = $('sb-sub');
    if (sol.step >= total) {
      sub.dataset.base = sub.dataset.base || sub.innerHTML;
    }
    // linha de passo
    let stepInfo = $('sb-step');
    if (!stepInfo) { stepInfo = document.createElement('div'); stepInfo.id = 'sb-step'; stepInfo.style.cssText = 'margin-top:8px;color:var(--gold);font-size:13px;font-weight:600;min-height:18px'; solBar.appendChild(stepInfo); }
    if (sol.step === 0) stepInfo.textContent = `Pronto: ${total} lances até a vitória.`;
    else if (sol.step >= total) stepInfo.textContent = `✔ Concluído — ${goalCenter ? '1 pino no centro 🎯' : '1 pino restante 🎯'}`;
    else { const m = sol.path[sol.step - 1]; stepInfo.textContent = `Lance ${sol.step}/${total}: ${coord(m.from)} → ${coord(m.to)}`; }
  }

  // cadência do modo AUTOMÁTICO (tempo entre o início de cada lance)
  const AUTOPLAY_MS = 2000;

  // executa um lance da solução (com animação); false se já está no fim
  function solStepForward() {
    if (sol.step >= sol.path.length) return false;
    if (state !== sol.states[sol.step]) snapTo(sol.states[sol.step]);
    animateMove(sol.path[sol.step]);
    sol.step++;
    updateStats();
    updateSolUI();
    return true;
  }

  // avanço MANUAL (botão "Próximo"): imediato, sem espera de 2s
  function solNext() {
    if (busy || !sol) return;
    stopPlay();              // qualquer toque manual pausa o automático
    busy = true;
    solStepForward();
    setTimeout(() => { busy = false; }, 300); // libera logo após a animação
  }

  // tique do modo AUTOMÁTICO: um lance agora, próximo daqui a AUTOPLAY_MS
  function autoTick() {
    if (!sol || !sol.playing) return;
    if (sol.step >= sol.path.length) { stopPlay(); return; }
    solStepForward();
    if (sol.step >= sol.path.length) {
      sol.timer = setTimeout(() => { if (sol) stopPlay(); }, 700); // pausa final
    } else {
      sol.timer = setTimeout(autoTick, AUTOPLAY_MS);
    }
  }

  function solPrev() {
    if (!sol || sol.step === 0 || busy) return;
    stopPlay();
    sol.step--;
    snapTo(sol.states[sol.step]);
    updateStats();
    updateSolUI();
  }

  function togglePlay() {
    if (!sol) return;
    if (sol.playing) { stopPlay(); return; }
    if (sol.step >= sol.path.length) { snapTo(sol.states[0]); sol.step = 0; updateStats(); }
    sol.playing = true;
    updateSolUI();
    autoTick();              // primeiro lance imediato, depois a cada 2s
  }
  function stopPlay() {
    if (sol) { sol.playing = false; if (sol.timer) { clearTimeout(sol.timer); sol.timer = null; } }
    updateSolUI();
  }

  function takeOver() {
    if (!sol) return;
    stopPlay();
    // adota a posição atual da solução como jogo vivo
    const newHist = savedGame.history.slice(0, sol.originIndex + 1);
    let k = sol.startKey;
    for (let s = 0; s < sol.step; s++) { const m = sol.path[s]; k = E.applyMove(k, m); newHist.push({ key: k, move: m }); }
    history = newHist;
    exitSolutionMode(false);
    snapTo(history[history.length - 1].key);
    updateStats();
    checkStatus();
  }

  function exitSolutionMode(restore) {
    if (sol && sol.timer) clearTimeout(sol.timer);
    if (mode === 'solution') {
      mode = 'play';
      solBar.classList.remove('active');
      setPlayControls(true);
      const step = $('sb-step'); if (step) step.remove();
    }
    sol = null;
    if (restore && savedGame) {
      history = savedGame.history;
      snapTo(savedGame.state);
      updateStats();
    }
    savedGame = restore ? null : savedGame;
  }

  // ---- overlay / modal ------------------------------------------------------
  function showOverlay(t) { ovText.textContent = t; overlay.classList.add('active'); }
  function hideOverlay() { overlay.classList.remove('active'); }

  function showModal({ emoji, title, body, actions }) {
    $('m-emoji').textContent = emoji || '';
    $('m-title').textContent = title || '';
    $('m-body').innerHTML = body || '';
    const wrap = $('m-actions');
    wrap.innerHTML = '';
    (actions || []).forEach((a) => {
      const b = document.createElement('button');
      b.className = 'btn' + (a.primary ? ' primary' : '');
      b.textContent = a.label;
      b.addEventListener('click', a.onClick);
      wrap.appendChild(b);
    });
    $('modal-bg').classList.add('active');
  }
  function closeModal() { $('modal-bg').classList.remove('active'); }

  // ---- ligações -------------------------------------------------------------
  $('btn-new').addEventListener('click', newGame);
  $('btn-undo').addEventListener('click', undo);
  $('btn-hint').addEventListener('click', doHint);
  $('btn-solve').addEventListener('click', doSolve);
  $('btn-solve-start').addEventListener('click', solveFromStart);
  $('sb-next').addEventListener('click', () => solNext());
  $('sb-prev').addEventListener('click', solPrev);
  $('sb-play').addEventListener('click', togglePlay);
  $('sb-takeover').addEventListener('click', takeOver);
  $('sb-exit').addEventListener('click', () => exitSolutionMode(true));
  boardEl.addEventListener('click', () => { if (mode === 'play') clearTargets(); });
  goalToggle.addEventListener('change', () => { goalCenter = goalToggle.checked; clearHint(); updateStats(); });
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', () => setTimeout(layout, 150));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', layout);

  // ---- início ---------------------------------------------------------------
  initWorker();
  buildHoles();
  layout();
  snapTo(E.START_KEY);
  updateStats();

  // acessor de depuração/teste (não usado pela UI)
  if (typeof window !== 'undefined') {
    window.__restaUm = {
      getState: () => state, getHistory: () => history,
      getMode: () => mode, isBusy: () => busy, getSol: () => sol,
    };
  }
})();
