(() => {
  const { PEERS, ROW, COL, BOX } = Sudoku;
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

  const KEYS = {
    free: "sudoku-state-v1",
    daily: "sudoku-daily-v1",
    settings: "sudoku-settings-v1",
    stats: "sudoku-stats-v1",
    view: "sudoku-view",
  };
  const LEVELS = ["easy", "medium", "hard", "expert"];
  // Daily difficulty by weekday (Sunday first): easier early in the week, harder at the weekend.
  const DAILY_LEVEL = ["expert", "easy", "medium", "medium", "hard", "hard", "expert"];
  const MAX_LIVES = 3;

  // ---------- Storage ----------

  const store = {
    get(key, fallback = null) {
      try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
    },
  };

  const settings = Object.assign(
    { skin: "classic", lives: false, showMistakes: false, sound: false, haptics: false, lefty: false, autoNotes: false },
    store.get(KEYS.settings, {})
  );
  // Carry over the setting from the first version.
  try {
    if (localStorage.getItem("sudoku-show-mistakes")) {
      settings.showMistakes = true;
      localStorage.removeItem("sudoku-show-mistakes");
      store.set(KEYS.settings, settings);
    }
  } catch {}

  const blankLevel = () => ({ won: 0, lost: 0, best: null, total: 0 });
  const stats = store.get(KEYS.stats, null) || {
    levels: Object.fromEntries(LEVELS.map((l) => [l, blankLevel()])),
    daily: { streak: 0, best: 0, last: null, results: {} },
  };

  const saveSettings = () => store.set(KEYS.settings, settings);
  const saveStats = () => store.set(KEYS.stats, stats);

  // ---------- Dates & seeded random ----------

  function dayKey(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function parseDay(key) {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  function prevDay(key) {
    const d = parseDay(key);
    d.setDate(d.getDate() - 1);
    return dayKey(d);
  }
  function seededRandom(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    let a = h >>> 0;
    return () => {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- Sound & vibration ----------

  const Sfx = (() => {
    let ctx = null;
    const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19]; // pentatonic, so every digit sounds nice
    const freq = (n) => 523.25 * Math.pow(2, n / 12);
    function audio() {
      if (!ctx) {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return null;
        try { ctx = new C(); } catch { return null; }
      }
      if (ctx.state === "suspended") ctx.resume();
      return ctx;
    }
    function tone(f, at = 0, dur = 0.16, type = "triangle", vol = 0.12) {
      const a = audio();
      if (!a) return;
      const t = a.currentTime + at;
      const o = a.createOscillator(), g = a.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(a.destination);
      o.start(t); o.stop(t + dur + 0.05);
    }
    const seq = (notes, step, dur, type, vol) => notes.forEach((n, k) => tone(freq(n), k * step, dur, type, vol));
    return {
      play(kind, d) {
        if (!settings.sound) return;
        switch (kind) {
          case "place": tone(freq(scale[d - 1]), 0, 0.18); break;
          case "note": tone(freq(scale[d - 1] + 12), 0, 0.07, "sine", 0.05); break;
          case "erase": tone(240, 0, 0.08, "sine", 0.07); break;
          case "mistake": tone(170, 0, 0.12, "square", 0.04); tone(135, 0.1, 0.2, "square", 0.04); break;
          case "unit": seq([0, 4, 7, 12], 0.06, 0.22, "triangle", 0.09); break;
          case "digit": seq([7, 12, 16, 19, 24], 0.05, 0.2, "sine", 0.08); break;
          case "hint": seq([12, 19, 24], 0.05, 0.15, "sine", 0.06); break;
          case "win": seq([0, 4, 7, 12, 7, 12, 16, 24], 0.1, 0.35, "triangle", 0.1); break;
          case "lose": seq([7, 3, 0, -5], 0.16, 0.32, "sine", 0.09); break;
          case "click": tone(880, 0, 0.04, "sine", 0.04); break;
        }
      },
    };
  })();

  const canVibrate = "vibrate" in navigator;
  function buzz(pattern) {
    if (settings.haptics && canVibrate) { try { navigator.vibrate(pattern); } catch {} }
  }

  // ---------- Game state ----------

  let state = null;     // the game on screen
  let freeGame = null;  // the last non-daily game, kept while you look at the daily
  let selected = -1;
  let notesMode = false;
  let highlightDigit = 0;
  let history = [];
  let tick = null;
  let busy = false;
  let openSheetId = null;

  function makeGame(level, mode, rng) {
    const { puzzle, solution } = Sudoku.generate(level, rng);
    return {
      mode, level, puzzle, solution,
      values: puzzle.slice(),
      notes: Array.from({ length: 81 }, () => []),
      elapsed: 0, done: false, lost: false, hints: 0, mistakes: 0,
      lives: settings.lives ? MAX_LIVES : null,
      date: mode === "daily" ? dayKey() : null,
      result: null,
      autoNotes: settings.autoNotes,
      excluded: Array.from({ length: 81 }, () => []), // candidates crossed out while auto-notes is on
    };
  }

  function normalize(g) {
    if (!g || !Array.isArray(g.puzzle) || g.puzzle.length !== 81) return null;
    return Object.assign(
      { mode: "free", done: false, lost: false, hints: 0, mistakes: 0, lives: null, elapsed: 0, result: null,
        autoNotes: false, excluded: Array.from({ length: 81 }, () => []) },
      g
    );
  }

  function todaysDaily() {
    const today = dayKey();
    const saved = normalize(store.get(KEYS.daily));
    if (saved && saved.date === today) return saved;
    const level = DAILY_LEVEL[new Date().getDay()];
    return makeGame(level, "daily", seededRandom("sudoku-daily-" + today));
  }

  function save() {
    if (!state) return;
    store.set(state.mode === "daily" ? KEYS.daily : KEYS.free, state);
  }

  // ---------- Building the board ----------

  const cells = [];
  const cellHtml = new Array(81).fill(null);
  for (let i = 0; i < 81; i++) {
    const el = document.createElement("div");
    el.className = "cell";
    el.setAttribute("role", "gridcell");
    if (COL(i) === 2 || COL(i) === 5) el.classList.add("box-r");
    if (ROW(i) === 2 || ROW(i) === 5) el.classList.add("box-b");
    // Tapping the selected cell again deselects it.
    el.addEventListener("pointerdown", () => select(selected === i ? -1 : i));
    $("board").appendChild(el);
    cells.push(el);
  }

  const padButtons = [];
  for (let d = 1; d <= 9; d++) {
    const b = document.createElement("button");
    b.dataset.d = d;
    b.setAttribute("aria-label", String(d));
    b.innerHTML = `<span class="d">${d}</span><small></small>`;
    b.addEventListener("click", () => input(d));
    $("pad").appendChild(b);
    padButtons.push(b);
  }

  // ---------- Animation helpers ----------

  // Adds a one-shot animation class (delay passed to CSS as --d) and removes it afterwards.
  const animTimers = new WeakMap();
  function animate(el, cls, delay, duration) {
    if (reduceMotion.matches) return;
    const timers = animTimers.get(el) || {};
    clearTimeout(timers[cls]);
    el.classList.remove(cls);
    void el.offsetWidth; // restart the animation if it's already running
    el.style.setProperty("--d", delay + "ms");
    el.classList.add(cls);
    timers[cls] = setTimeout(() => el.classList.remove(cls), delay + duration);
    animTimers.set(el, timers);
  }
  const animateCell = (i, cls, delay, duration) => animate(cells[i], cls, delay, duration);

  function unitsOf(i) {
    const r = ROW(i), c = COL(i), b = BOX(i);
    const all = [...Array(81).keys()];
    return [all.filter((k) => ROW(k) === r), all.filter((k) => COL(k) === c), all.filter((k) => BOX(k) === b)];
  }
  const isCorrect = (k) => state.values[k] === state.solution[k];

  // With auto-notes on, notes are the live candidates minus any you crossed out.
  function shownNotes(k) {
    if (state.values[k]) return [];
    if (!state.autoNotes) return state.notes[k];
    return Sudoku.candidates(state.values, k).filter((d) => !state.excluded[k].includes(d));
  }

  // After a correct placement: light up finished rows, columns and boxes, and finished digits.
  function celebrate(i, d) {
    const delays = new Map();
    for (const unit of unitsOf(i)) {
      if (!unit.every(isCorrect)) continue;
      for (const k of unit) {
        const dist = Math.abs(ROW(k) - ROW(i)) + Math.abs(COL(k) - COL(i));
        delays.set(k, Math.min(delays.get(k) ?? Infinity, dist * 45));
      }
    }
    if (delays.size) {
      delays.forEach((delay, k) => animateCell(k, "anim-burst", delay, 650));
      Sfx.play("unit");
      buzz([10, 30, 10]);
    }
    const spots = [];
    for (let k = 0; k < 81; k++) if (state.values[k] === d && isCorrect(k)) spots.push(k);
    if (spots.length === 9) {
      animate(padButtons[d - 1], "anim-flip", 0, 600);
      spots.forEach((k, n) => animateCell(k, "anim-ring", n * 60, 700));
      setTimeout(() => Sfx.play("digit"), delays.size ? 250 : 0);
    }
  }

  // Old numbers shrink away, then the new puzzle's clues drop in diagonally.
  function transition(next) {
    if (busy) return;
    if (!state || reduceMotion.matches) { next(); return; }
    busy = true;
    for (let k = 0; k < 81; k++) animateCell(k, "anim-out", (ROW(k) + COL(k)) * 12, 300);
    setTimeout(() => {
      for (const el of cells) el.classList.remove("anim-out");
      next();
      dropIn();
      busy = false;
    }, 300 + 16 * 12);
  }
  function dropIn() {
    for (let k = 0; k < 81; k++) {
      if (state.puzzle[k]) animateCell(k, "anim-drop", (ROW(k) + COL(k)) * 22, 500);
    }
  }

  // ---------- Switching games ----------

  function show(game, { animated = true } = {}) {
    const apply = () => {
      stopTimer();
      state = game;
      if (game.mode === "free") freeGame = game;
      history = [];
      selected = -1;
      highlightDigit = 0;
      cellHtml.fill(null);
      store.set(KEYS.view, game.mode);
      save();
      render();
      showCard(false);
      startTimer();
    };
    animated ? transition(apply) : apply();
  }

  function newGame(level) {
    show(makeGame(level, "free"));
  }

  function chooseLevel(level) {
    Sfx.play("click");
    if (level === "daily") {
      if (state.mode !== "daily") show(todaysDaily());
      return;
    }
    if (state.mode === "free" && state.level === level && !state.done && !state.lost) return;
    // Coming back from the daily: resume the free game if it's the level you tapped.
    if (state.mode === "daily" && freeGame && freeGame.level === level && !freeGame.done && !freeGame.lost) {
      show(freeGame);
      return;
    }
    newGame(level);
  }

  // ---------- Player actions ----------

  const playable = () => state && !state.done && !state.lost && !busy;

  function select(i) {
    if (!state) return;
    selected = i;
    highlightDigit = 0;
    render();
  }

  function snapshot() {
    history.push({
      i: selected,
      value: selected >= 0 ? state.values[selected] : 0,
      notes: state.notes.map((n) => n.slice()),
      excluded: state.excluded.map((n) => n.slice()),
    });
    if (history.length > 300) history.shift();
  }

  function input(d) {
    if (!playable()) return;
    if (selected < 0 || state.puzzle[selected]) {
      // Nothing editable selected: tapping a number highlights where it is.
      highlightDigit = highlightDigit === d ? 0 : d;
      render();
      return;
    }
    const i = selected;

    if (notesMode) {
      if (state.values[i]) return;
      if (state.autoNotes && !Sudoku.candidates(state.values, i).includes(d)) return;
      snapshot();
      // With auto-notes on, tapping a number crosses that candidate out (or brings it back).
      const n = state.autoNotes ? state.excluded[i] : state.notes[i];
      const k = n.indexOf(d);
      k >= 0 ? n.splice(k, 1) : n.push(d);
      Sfx.play("note", d);
      buzz(5);
      commit();
      return;
    }

    snapshot();
    if (state.values[i] === d) {
      state.values[i] = 0;
      Sfx.play("erase");
      commit();
      return;
    }
    state.values[i] = d;
    state.notes[i] = [];
    state.excluded[i] = [];
    for (const p of PEERS[i]) state.notes[p] = state.notes[p].filter((x) => x !== d);

    const wrong = d !== state.solution[i];
    if (wrong && state.lives != null) {
      state.mistakes++;
      state.lives--;
      if (state.lives <= 0) state.lost = true;
    }
    if (commit()) return; // solved

    animateCell(i, "anim-pop", 0, 400);
    const conflict = PEERS[i].some((p) => state.values[p] === d);
    if (wrong && state.lives != null) {
      animateCell(i, "anim-shake", 0, 450);
      const hearts = $("lives").querySelectorAll(".heart");
      if (hearts[state.lives]) animate(hearts[state.lives], "anim-break", 0, 500);
      Sfx.play("mistake");
      buzz([40, 60, 40]);
      if (state.lost) lose();
    } else if (conflict || (wrong && settings.showMistakes)) {
      animateCell(i, "anim-shake", 0, 450);
      Sfx.play("mistake");
      buzz([30, 50, 30]);
    } else {
      Sfx.play("place", d);
      buzz(8);
      if (!wrong) celebrate(i, d);
    }
  }

  function erase() {
    if (!playable() || selected < 0 || state.puzzle[selected]) return;
    if (!state.values[selected] && !state.notes[selected].length && !state.excluded[selected].length) return;
    snapshot();
    state.values[selected] = 0;
    state.notes[selected] = [];
    state.excluded[selected] = [];
    Sfx.play("erase");
    commit();
  }

  function undo() {
    if (!playable()) return;
    const h = history.pop();
    if (!h) return;
    if (h.i >= 0) { state.values[h.i] = h.value; selected = h.i; }
    state.notes = h.notes;
    state.excluded = h.excluded;
    Sfx.play("erase");
    commit();
  }

  function toggleAutoNotes() {
    if (!playable()) return;
    state.autoNotes = !state.autoNotes;
    settings.autoNotes = state.autoNotes; // new games start the way you left it
    saveSettings();
    Sfx.play(state.autoNotes ? "hint" : "click");
    commit();
    if (state.autoNotes) {
      for (let k = 0; k < 81; k++) {
        if (!state.values[k]) animateCell(k, "anim-pop", (ROW(k) + COL(k)) * 15, 400);
      }
    }
  }

  function hint() {
    if (!playable()) return;
    // Fix the selected cell if it's empty or wrong; otherwise pick a random unsolved cell.
    let i = selected;
    if (i < 0 || state.puzzle[i] || isCorrect(i)) {
      const open = [];
      for (let k = 0; k < 81; k++) if (!isCorrect(k)) open.push(k);
      if (!open.length) return;
      i = open[Math.floor(Math.random() * open.length)];
    }
    selected = i;
    snapshot();
    const d = state.solution[i];
    state.values[i] = d;
    state.notes[i] = [];
    state.excluded[i] = [];
    for (const p of PEERS[i]) state.notes[p] = state.notes[p].filter((x) => x !== d);
    state.hints++;
    if (commit()) return;
    animateCell(i, "anim-pop", 0, 400);
    Sfx.play("hint");
    celebrate(i, d);
  }

  function toggleNotes() {
    notesMode = !notesMode;
    $("notes").setAttribute("aria-pressed", notesMode);
    document.body.classList.toggle("notes-on", notesMode);
    Sfx.play("click");
  }

  // Save, redraw, and check for a win. Returns true if the puzzle was just solved.
  function commit() {
    highlightDigit = 0;
    const solved = !state.lost && state.values.every((v, k) => v === state.solution[k]);
    if (solved) {
      state.done = true;
      win();
    }
    save();
    render();
    return solved;
  }

  // ---------- Win / lose ----------

  function win() {
    stopTimer();
    const L = stats.levels[state.level] || (stats.levels[state.level] = blankLevel());
    L.won++;
    L.total += state.elapsed;
    let best = false;
    if (!state.hints && (L.best == null || state.elapsed < L.best)) { L.best = state.elapsed; best = true; }
    let streak = null;
    if (state.mode === "daily") {
      const d = stats.daily;
      if (d.last !== state.date) {
        d.streak = d.last === prevDay(state.date) ? d.streak + 1 : 1;
        d.last = state.date;
        d.best = Math.max(d.best, d.streak);
      }
      d.results[state.date] = { level: state.level, time: state.elapsed, hints: state.hints, mistakes: state.mistakes, lives: state.lives };
      streak = d.streak;
    }
    state.result = { best, streak };
    saveStats();

    Sfx.play("win");
    buzz([20, 40, 20, 40, 80]);
    selected = -1;
    for (let k = 0; k < 81; k++) animateCell(k, "anim-wave", (ROW(k) + COL(k)) * 38, 900);
    setTimeout(() => { confetti(); showCard(true); }, reduceMotion.matches ? 0 : 950);
  }

  function lose() {
    stopTimer();
    const L = stats.levels[state.level] || (stats.levels[state.level] = blankLevel());
    L.lost++;
    saveStats();
    save();
    Sfx.play("lose");
    buzz([80, 60, 120]);
    setTimeout(() => showCard(true), reduceMotion.matches ? 0 : 600);
  }

  function retry() {
    state.values = state.puzzle.slice();
    state.notes = Array.from({ length: 81 }, () => []);
    state.excluded = Array.from({ length: 81 }, () => []);
    state.lives = MAX_LIVES;
    state.lost = false;
    history = [];
    selected = -1;
    save();
    showCard(false);
    transition(() => { render(); startTimer(); });
  }

  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  function dayLabel(key) {
    return parseDay(key).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  }

  function showCard(visible) {
    const overlay = $("overlay"), card = $("card");
    if (!visible || !state || !(state.done || state.lost)) {
      overlay.hidden = true;
      overlay.classList.remove("show");
      return;
    }
    const daily = state.mode === "daily";
    const what = daily ? `Daily · ${cap(state.level)}` : cap(state.level);
    let html;
    if (state.done) {
      const badges = [];
      if (state.result?.best) badges.push("New best time");
      if (state.result?.streak > 1) badges.push(`${state.result.streak}-day streak`);
      if (!state.hints && !state.mistakes) badges.push("Flawless");
      const extras = [];
      if (state.hints) extras.push(plural(state.hints, "hint"));
      if (state.mistakes) extras.push(plural(state.mistakes, "mistake"));
      html = `<h2>Solved!</h2>
        <p class="meta">${what} in ${fmt(state.elapsed)}</p>
        ${badges.length ? `<div class="badges">${badges.map((b) => `<span class="badge">${b}</span>`).join("")}</div>` : ""}
        ${extras.length ? `<p class="small">${extras.join(" · ")}</p>` : ""}
        ${daily ? `<p class="small">A new daily puzzle arrives tomorrow.</p>` : ""}
        <div class="card-actions">
          ${daily
            ? `<button class="primary" data-act="share">Share result</button><button class="secondary" data-act="free">Free play</button>`
            : `<button class="primary" data-act="new">New game</button><button class="secondary" data-act="stats">Stats</button>`}
        </div>`;
    } else {
      html = `<h2>Out of lives</h2>
        <p class="meta">${what} · ${fmt(state.elapsed)}</p>
        <p class="small">Three wrong numbers. Try the same puzzle again or start fresh.</p>
        <div class="card-actions">
          <button class="primary" data-act="retry">Try again</button>
          <button class="secondary" data-act="${daily ? "free" : "new"}">${daily ? "Free play" : "New game"}</button>
        </div>`;
    }
    card.innerHTML = html;
    overlay.hidden = false;
    requestAnimationFrame(() => overlay.classList.add("show"));
  }

  $("card").addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "new") newGame(state.level);
    else if (act === "stats") openSheet("stats");
    else if (act === "share") shareDaily();
    else if (act === "retry") retry();
    else if (act === "free") chooseLevel(freeGame?.level || "easy");
  });

  // ---------- Sharing ----------

  function shareText() {
    const r = stats.daily.results[state.date] || {};
    const lines = [`Sudoku Daily · ${dayLabel(state.date)} · ${cap(state.level)}`];
    let line = `Solved in ${fmt(r.time ?? state.elapsed)}`;
    if (r.hints) line += ` · ${plural(r.hints, "hint")}`;
    if (r.lives != null) line += ` · ${"♥".repeat(r.lives)}${"♡".repeat(MAX_LIVES - r.lives)}`;
    lines.push(line);
    if (stats.daily.streak > 1) lines.push(`${stats.daily.streak}-day streak`);
    if (/github\.io$/.test(location.hostname)) lines.push(location.origin + location.pathname);
    return lines.join("\n");
  }

  async function shareDaily() {
    const text = shareText();
    const touch = matchMedia("(pointer: coarse)").matches;
    if (touch && navigator.share) {
      try { await navigator.share({ text }); return; } catch (e) { if (e.name === "AbortError") return; }
    }
    try {
      await navigator.clipboard.writeText(text);
      toast("Result copied");
    } catch {
      toast("Couldn't copy. Sharing isn't available here.");
    }
  }

  let toastTimer;
  function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }

  // ---------- Confetti ----------

  function confetti() {
    if (reduceMotion.matches) return;
    const canvas = $("confetti");
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const W = innerWidth, H = innerHeight;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);
    canvas.hidden = false;
    const css = getComputedStyle(root);
    const colors = ["--lv-easy", "--lv-medium", "--lv-hard", "--lv-expert", "--lv-daily", "--accent"]
      .map((v) => css.getPropertyValue(v).trim()).filter(Boolean);
    const board = $("board").getBoundingClientRect();
    const parts = Array.from({ length: 180 }, () => ({
      x: board.left + board.width / 2 + (Math.random() - 0.5) * board.width * 0.6,
      y: board.top + board.height * 0.45,
      vx: (Math.random() - 0.5) * 15,
      vy: -Math.random() * 15 - 5,
      rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.35,
      w: 6 + Math.random() * 6, h: 3 + Math.random() * 5,
      c: colors[Math.floor(Math.random() * colors.length)] || "#888",
    }));
    const t0 = performance.now(), life = 3200;
    function frame(t) {
      const age = t - t0;
      ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = Math.max(0, 1 - Math.max(0, age - 2000) / (life - 2000));
      for (const p of parts) {
        p.vy += 0.32; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 1.7)) + 1);
        ctx.restore();
      }
      if (age < life) requestAnimationFrame(frame);
      else { ctx.clearRect(0, 0, W, H); canvas.hidden = true; }
    }
    requestAnimationFrame(frame);
  }

  // ---------- Timer ----------

  function startTimer() {
    stopTimer();
    if (!state || state.done || state.lost || document.hidden || openSheetId) return;
    tick = setInterval(() => {
      state.elapsed++;
      $("timer").textContent = fmt(state.elapsed);
      if (state.elapsed % 5 === 0) save();
    }, 1000);
  }
  function stopTimer() { clearInterval(tick); tick = null; }

  function fmt(s) {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(sec).padStart(2, "0");
  }

  // ---------- Rendering ----------

  function render() {
    const { values, puzzle, solution } = state;
    const selVal = selected >= 0 ? values[selected] : 0;
    const focus = selVal || highlightDigit;
    const showWrong = settings.showMistakes || state.lives != null;

    root.dataset.level = state.mode === "daily" ? "daily" : state.level;

    for (let i = 0; i < 81; i++) {
      const el = cells[i];
      const v = values[i];
      const peer = selected >= 0 && i !== selected &&
        (ROW(i) === ROW(selected) || COL(i) === COL(selected) || BOX(i) === BOX(selected));
      const conflict = !!v && !puzzle[i] && PEERS[i].some((p) => values[p] === v);
      el.classList.toggle("given", !!puzzle[i]);
      el.classList.toggle("peer", peer);
      el.classList.toggle("same", !!focus && v === focus);
      el.classList.toggle("selected", i === selected);
      el.classList.toggle("conflict", conflict);
      el.classList.toggle("wrong", showWrong && !!v && !puzzle[i] && v !== solution[i]);

      let html, shown;
      if (v) html = `<span class="v">${v}</span>`;
      else if ((shown = shownNotes(i)).length) {
        html = '<div class="notes-grid">';
        for (let d = 1; d <= 9; d++) {
          const on = shown.includes(d);
          html += `<span${on && d === focus ? ' class="hl"' : ""}>${on ? d : ""}</span>`;
        }
        html += "</div>";
      } else html = "";
      if (cellHtml[i] !== html) { el.innerHTML = html; cellHtml[i] = html; }
      el.setAttribute("aria-label", `Row ${ROW(i) + 1}, column ${COL(i) + 1}, ${v || "empty"}`);
    }

    for (let d = 1; d <= 9; d++) {
      const left = 9 - values.filter((v) => v === d).length;
      const b = padButtons[d - 1];
      b.querySelector("small").textContent = left > 0 ? left : "";
      b.classList.toggle("done", left <= 0);
    }

    document.querySelectorAll(".levels button").forEach((b) =>
      b.classList.toggle("active", state.mode === "daily" ? b.dataset.level === "daily" : b.dataset.level === state.level)
    );
    $("subtitle").textContent = state.mode === "daily" ? `Daily · ${cap(state.level)}` : "";
    $("timer").textContent = fmt(state.elapsed);
    $("new-game").disabled = state.mode === "daily";
    $("auto-notes").setAttribute("aria-pressed", !!state.autoNotes);
    renderLives();
  }

  function renderLives() {
    const el = $("lives");
    if (state.lives == null) { el.innerHTML = ""; el.dataset.html = ""; el.removeAttribute("aria-label"); return; }
    let html = "";
    for (let k = 0; k < MAX_LIVES; k++) {
      html += `<svg class="heart${k < state.lives ? "" : " lost"}" viewBox="0 0 24 24"><use href="#i-heart"/></svg>`;
    }
    if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
    el.setAttribute("aria-label", `${state.lives} of ${MAX_LIVES} lives left`);
  }

  // ---------- Sheets: settings & stats ----------

  function openSheet(id) {
    closeSheet();
    if (id === "stats") renderStats();
    if (id === "settings") syncSettingsUI();
    const s = $(id);
    s.hidden = false;
    requestAnimationFrame(() => s.classList.add("show"));
    openSheetId = id;
    stopTimer();
  }
  function closeSheet() {
    if (!openSheetId) return;
    const s = $(openSheetId);
    s.classList.remove("show");
    s.hidden = true;
    openSheetId = null;
    startTimer();
  }
  document.querySelectorAll(".sheet").forEach((s) => {
    s.addEventListener("click", (e) => {
      if (e.target === s || e.target.closest("[data-close]")) closeSheet();
    });
  });

  function renderStats() {
    const d = stats.daily;
    const today = dayKey();
    const current = d.last === today || d.last === prevDay(today) ? d.streak : 0;
    const totalWon = LEVELS.reduce((n, l) => n + (stats.levels[l]?.won || 0), 0);
    const rows = LEVELS.map((l) => {
      const s = stats.levels[l] || blankLevel();
      return `<tr><td>${cap(l)}</td><td>${s.won}</td><td>${s.best != null ? fmt(s.best) : "–"}</td><td>${s.won ? fmt(Math.round(s.total / s.won)) : "–"}</td><td>${s.lost}</td></tr>`;
    }).join("");
    const todayResult = d.results[today];
    const todayLevel = DAILY_LEVEL[new Date().getDay()];
    $("stats-body").innerHTML = `
      <div class="stat-tiles">
        <div class="tile"><b>${current}</b><span>Daily streak</span></div>
        <div class="tile"><b>${d.best}</b><span>Best streak</span></div>
        <div class="tile"><b>${totalWon}</b><span>Games won</span></div>
      </div>
      <table class="stat-table">
        <thead><tr><th>Level</th><th>Won</th><th>Best</th><th>Avg</th><th>Lost</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="small">Best times only count games without hints.</p>
      <div class="daily-today">
        ${todayResult
          ? `<p>Today's daily (${cap(todayResult.level)}): solved in ${fmt(todayResult.time)}.</p>
             ${state.mode === "daily" ? `<button class="primary" data-act="share">Share</button>` : ""}`
          : `<p>Today's daily is ${cap(todayLevel)}. Not solved yet.</p>`}
      </div>`;
  }
  $("stats-body").addEventListener("click", (e) => {
    if (e.target.closest("[data-act=share]")) shareDaily();
  });

  function applySkin() {
    root.dataset.skin = settings.skin;
    document.body.classList.toggle("lefty", settings.lefty);
  }

  function syncSettingsUI() {
    document.querySelectorAll(".skins button").forEach((b) => b.classList.toggle("active", b.dataset.skin === settings.skin));
    $("set-lives").checked = settings.lives;
    $("set-mistakes").checked = settings.showMistakes;
    $("set-lefty").checked = settings.lefty;
    $("set-sound").checked = settings.sound;
    $("set-haptics").checked = settings.haptics;
  }

  document.querySelectorAll(".skins button").forEach((b) =>
    b.addEventListener("click", () => {
      settings.skin = b.dataset.skin;
      saveSettings();
      applySkin();
      syncSettingsUI();
      Sfx.play("click");
    })
  );
  const bindToggle = (id, key, after) =>
    $(id).addEventListener("change", (e) => {
      settings[key] = e.target.checked;
      saveSettings();
      if (after) after();
    });
  bindToggle("set-lives", "lives", () => {
    // Lives mode starts with the next game, or right away if no number has been entered yet.
    const untouched = state.values.every((v, k) => v === state.puzzle[k]) && !state.done && !state.lost;
    if (untouched) { state.lives = settings.lives ? MAX_LIVES : null; state.mistakes = 0; save(); render(); }
  });
  bindToggle("set-mistakes", "showMistakes", render);
  bindToggle("set-lefty", "lefty", applySkin);
  bindToggle("set-sound", "sound", () => Sfx.play("place", 5));
  bindToggle("set-haptics", "haptics", () => buzz(15));
  if (!canVibrate) $("row-haptics").hidden = true;

  // ---------- Wiring ----------

  document.querySelectorAll(".levels button").forEach((b) => b.addEventListener("click", () => chooseLevel(b.dataset.level)));
  $("new-game").addEventListener("click", () => { Sfx.play("click"); newGame(state.level); });
  $("undo").addEventListener("click", undo);
  $("erase").addEventListener("click", erase);
  $("hint").addEventListener("click", hint);
  $("auto-notes").addEventListener("click", toggleAutoNotes);
  $("notes").addEventListener("click", toggleNotes);
  $("open-stats").addEventListener("click", () => openSheet("stats"));
  $("open-settings").addEventListener("click", () => openSheet("settings"));

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { openSheetId ? closeSheet() : select(-1); return; }
    if (openSheetId) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (/^[1-9]$/.test(e.key)) input(+e.key);
    else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") erase();
    else if (k === "n") toggleNotes();
    else if (k === "h") hint();
    else if (k === "a") toggleAutoNotes();
    else if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      const i = selected < 0 ? 40 : selected;
      let r = ROW(i), c = COL(i);
      if (e.key === "ArrowUp") r = (r + 8) % 9;
      if (e.key === "ArrowDown") r = (r + 1) % 9;
      if (e.key === "ArrowLeft") c = (c + 8) % 9;
      if (e.key === "ArrowRight") c = (c + 1) % 9;
      select(r * 9 + c);
    }
  });

  // Tapping empty space (anything that isn't the board or a control) deselects the cell,
  // so the keypad goes back to highlighting numbers.
  document.addEventListener("pointerdown", (e) => {
    if (openSheetId || selected < 0) return;
    if (e.target.closest(".board, .controls, button, input, label, .sheet, .overlay")) return;
    select(-1);
  });

  document.addEventListener("visibilitychange", () => (document.hidden ? stopTimer() : startTimer()));

  // ---------- Start ----------

  applySkin();
  freeGame = normalize(store.get(KEYS.free));
  const view = store.get(KEYS.view, "free");
  if (view === "daily") show(todaysDaily(), { animated: false });
  else show(freeGame || makeGame("easy", "free"), { animated: false });
  if (state.done || state.lost) showCard(true);
  else dropIn();
})();
// END app.js
