(() => {
  const { PEERS, ROW, COL, BOX } = Sudoku;
  const STORAGE_KEY = "sudoku-state-v1";

  const boardEl = document.getElementById("board");
  const padEl = document.getElementById("pad");
  const notesBtn = document.getElementById("notes");
  const timerEl = document.getElementById("timer");
  const showMistakesEl = document.getElementById("show-mistakes");

  let state;          // { level, puzzle, solution, values, notes, elapsed, done, hints }
  let selected = -1;
  let notesMode = false;
  let history = [];
  let tick = null;

  // ---------- Setup ----------

  const cells = [];
  for (let i = 0; i < 81; i++) {
    const el = document.createElement("div");
    el.className = "cell";
    el.setAttribute("role", "gridcell");
    if (COL(i) === 2 || COL(i) === 5) el.classList.add("box-r");
    if (ROW(i) === 2 || ROW(i) === 5) el.classList.add("box-b");
    el.addEventListener("pointerdown", () => select(i));
    boardEl.appendChild(el);
    cells.push(el);
  }

  const padButtons = [];
  for (let d = 1; d <= 9; d++) {
    const b = document.createElement("button");
    b.innerHTML = `${d}<small></small>`;
    b.addEventListener("click", () => input(d));
    padEl.appendChild(b);
    padButtons.push(b);
  }

  document.querySelectorAll(".levels button").forEach((b) =>
    b.addEventListener("click", () => newGame(b.dataset.level))
  );
  document.getElementById("new-game").addEventListener("click", () => newGame(state.level));
  document.getElementById("win-new").addEventListener("click", () => newGame(state.level));
  document.getElementById("undo").addEventListener("click", undo);
  document.getElementById("erase").addEventListener("click", erase);
  document.getElementById("hint").addEventListener("click", hint);
  notesBtn.addEventListener("click", toggleNotes);
  showMistakesEl.addEventListener("change", () => {
    localStorage.setItem("sudoku-show-mistakes", showMistakesEl.checked ? "1" : "");
    render();
  });
  showMistakesEl.checked = !!localStorage.getItem("sudoku-show-mistakes");

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[1-9]$/.test(e.key)) input(+e.key);
    else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") erase();
    else if (e.key.toLowerCase() === "n") toggleNotes();
    else if (e.key.toLowerCase() === "h") hint();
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

  document.addEventListener("visibilitychange", () => (document.hidden ? stopTimer() : startTimer()));

  // ---------- Game actions ----------

  function newGame(level) {
    const { puzzle, solution } = Sudoku.generate(level);
    state = {
      level, puzzle, solution,
      values: puzzle.slice(),
      notes: Array.from({ length: 81 }, () => []),
      elapsed: 0, done: false, hints: 0,
    };
    history = [];
    selected = -1;
    localStorage.setItem("sudoku-level", level);
    save();
    startTimer();
    render();
  }

  function select(i) {
    selected = i;
    render();
  }

  function editable() {
    return !state.done && selected >= 0 && !state.puzzle[selected];
  }

  function snapshot() {
    history.push({ i: selected, value: state.values[selected], notes: state.notes.map((n) => n.slice()) });
    if (history.length > 200) history.shift();
  }

  function input(d) {
    if (!editable()) {
      // Selecting a number with no editable cell just highlights that number.
      if (selected < 0 || state.puzzle[selected]) { highlightDigit = d; render(); }
      return;
    }
    const i = selected;
    if (notesMode) {
      if (state.values[i]) return;
      snapshot();
      const n = state.notes[i];
      const k = n.indexOf(d);
      k >= 0 ? n.splice(k, 1) : n.push(d);
    } else {
      snapshot();
      state.values[i] = state.values[i] === d ? 0 : d;
      if (state.values[i]) {
        state.notes[i] = [];
        // Clear this digit from notes in peer cells.
        for (const p of PEERS[i]) state.notes[p] = state.notes[p].filter((x) => x !== d);
        cells[i].classList.remove("pop"); void cells[i].offsetWidth; cells[i].classList.add("pop");
      }
    }
    afterChange();
  }

  function erase() {
    if (!editable()) return;
    if (!state.values[selected] && !state.notes[selected].length) return;
    snapshot();
    state.values[selected] = 0;
    state.notes[selected] = [];
    afterChange();
  }

  function undo() {
    if (state.done) return;
    const h = history.pop();
    if (!h) return;
    state.values[h.i] = h.value;
    state.notes = h.notes;
    selected = h.i;
    afterChange();
  }

  function hint() {
    if (state.done) return;
    // Fill the selected cell if it's empty or wrong; otherwise pick a random empty one.
    let i = selected;
    if (i < 0 || state.puzzle[i] || state.values[i] === state.solution[i]) {
      const open = [];
      for (let k = 0; k < 81; k++) if (state.values[k] !== state.solution[k]) open.push(k);
      if (!open.length) return;
      i = open[Math.floor(Math.random() * open.length)];
    }
    selected = i;
    snapshot();
    state.values[i] = state.solution[i];
    state.notes[i] = [];
    for (const p of PEERS[i]) state.notes[p] = state.notes[p].filter((x) => x !== state.solution[i]);
    state.hints++;
    afterChange();
  }

  function toggleNotes() {
    notesMode = !notesMode;
    notesBtn.setAttribute("aria-pressed", notesMode);
    document.getElementById("notes-state").textContent = notesMode ? "on" : "off";
  }

  function afterChange() {
    highlightDigit = 0;
    if (state.values.every((v, i) => v === state.solution[i])) {
      state.done = true;
      stopTimer();
    }
    save();
    render();
  }

  // ---------- Timer & persistence ----------

  function startTimer() {
    stopTimer();
    if (!state || state.done) return;
    tick = setInterval(() => {
      state.elapsed++;
      timerEl.textContent = fmt(state.elapsed);
      if (state.elapsed % 5 === 0) save();
    }, 1000);
  }
  function stopTimer() { clearInterval(tick); tick = null; }

  function fmt(s) {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const mm = h ? String(m).padStart(2, "0") : m;
    return (h ? h + ":" : "") + mm + ":" + String(sec).padStart(2, "0");
  }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
  }
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (s && s.puzzle && s.puzzle.length === 81) return s;
    } catch {}
    return null;
  }

  // ---------- Rendering ----------

  let highlightDigit = 0;

  function render() {
    const { values, puzzle, solution, notes } = state;
    const selVal = selected >= 0 ? values[selected] : 0;
    const focusDigit = selVal || highlightDigit;

    // Conflicts: a digit repeated among peers.
    const conflict = new Array(81).fill(false);
    for (let i = 0; i < 81; i++) {
      if (!values[i]) continue;
      for (const p of PEERS[i]) if (values[p] === values[i]) { conflict[i] = true; break; }
    }

    let wrongCount = 0;
    for (let i = 0; i < 81; i++) {
      const el = cells[i];
      const v = values[i];
      const wrong = !!v && !puzzle[i] && v !== solution[i];
      if (wrong) wrongCount++;
      el.className = "cell" +
        (COL(i) === 2 || COL(i) === 5 ? " box-r" : "") +
        (ROW(i) === 2 || ROW(i) === 5 ? " box-b" : "") +
        (puzzle[i] ? " given" : "") +
        (selected >= 0 && i !== selected && (ROW(i) === ROW(selected) || COL(i) === COL(selected) || BOX(i) === BOX(selected)) ? " peer" : "") +
        (focusDigit && v === focusDigit ? " same" : "") +
        (i === selected ? " selected" : "") +
        (conflict[i] && !puzzle[i] ? " conflict" : "") +
        (wrong && showMistakesEl.checked ? " wrong" : "");

      if (v) {
        el.textContent = v;
      } else if (notes[i].length) {
        let html = '<div class="notes-grid">';
        for (let d = 1; d <= 9; d++) {
          const on = notes[i].includes(d);
          html += `<span class="${on && d === focusDigit ? "hl" : ""}">${on ? d : ""}</span>`;
        }
        el.innerHTML = html + "</div>";
      } else {
        el.textContent = "";
      }
      const r = ROW(i) + 1, c = COL(i) + 1;
      el.setAttribute("aria-label", `Row ${r}, column ${c}, ${v || "empty"}`);
    }

    // Number pad: show how many of each digit remain.
    for (let d = 1; d <= 9; d++) {
      const placed = values.filter((v) => v === d).length;
      const left = 9 - placed;
      padButtons[d - 1].querySelector("small").textContent = left > 0 ? left : "";
      padButtons[d - 1].classList.toggle("done", left <= 0);
    }

    document.querySelectorAll(".levels button").forEach((b) =>
      b.classList.toggle("active", b.dataset.level === state.level)
    );
    document.getElementById("level-label").textContent = state.level;
    document.getElementById("mistakes").textContent =
      showMistakesEl.checked && wrongCount ? `${wrongCount} wrong` : "";
    timerEl.textContent = fmt(state.elapsed);

    const win = document.getElementById("win");
    win.hidden = !state.done;
    if (state.done) {
      document.getElementById("win-text").textContent =
        `${state.level[0].toUpperCase() + state.level.slice(1)} in ${fmt(state.elapsed)}` +
        (state.hints ? ` · ${state.hints} hint${state.hints > 1 ? "s" : ""}` : "");
    }
  }

  // ---------- Start ----------

  state = load();
  if (state) { startTimer(); render(); }
  else newGame(localStorage.getItem("sudoku-level") || "easy");
})();
