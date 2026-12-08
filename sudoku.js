// Sudoku generation, solving and difficulty rating.
// A board is an array of 81 numbers, 0 = empty.

const Sudoku = (() => {
  const ROW = (i) => Math.floor(i / 9);
  const COL = (i) => i % 9;
  const BOX = (i) => Math.floor(ROW(i) / 3) * 3 + Math.floor(COL(i) / 3);

  // For each cell, the 20 other cells that share a row, column or box.
  const PEERS = Array.from({ length: 81 }, (_, i) => {
    const set = new Set();
    for (let j = 0; j < 81; j++) {
      if (j !== i && (ROW(j) === ROW(i) || COL(j) === COL(i) || BOX(j) === BOX(i))) set.add(j);
    }
    return [...set];
  });

  // The 27 units (9 rows, 9 columns, 9 boxes), each a list of 9 cell indexes.
  const UNITS = [];
  for (let k = 0; k < 9; k++) {
    UNITS.push(Array.from({ length: 9 }, (_, c) => k * 9 + c));
    UNITS.push(Array.from({ length: 9 }, (_, r) => r * 9 + k));
    const br = Math.floor(k / 3) * 3, bc = (k % 3) * 3;
    UNITS.push(Array.from({ length: 9 }, (_, n) => (br + Math.floor(n / 3)) * 9 + bc + (n % 3)));
  }

  function shuffle(arr, rng = Math.random) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function candidates(board, i) {
    const used = new Set();
    for (const p of PEERS[i]) if (board[p]) used.add(board[p]);
    const out = [];
    for (let d = 1; d <= 9; d++) if (!used.has(d)) out.push(d);
    return out;
  }

  // Backtracking solver. Counts solutions up to `limit`.
  // If `randomize`, tries digits in random order (used to build full grids).
  function solve(board, { limit = 1, randomize = false, rng = Math.random } = {}) {
    const b = board.slice();
    let count = 0;
    let first = null;

    function recurse() {
      // Pick the empty cell with the fewest candidates.
      let best = -1, bestCands = null;
      for (let i = 0; i < 81; i++) {
        if (b[i]) continue;
        const c = candidates(b, i);
        if (c.length === 0) return false;
        if (!bestCands || c.length < bestCands.length) {
          best = i; bestCands = c;
          if (c.length === 1) break;
        }
      }
      if (best === -1) {
        count++;
        if (!first) first = b.slice();
        return count >= limit;
      }
      if (randomize) shuffle(bestCands, rng);
      for (const d of bestCands) {
        b[best] = d;
        if (recurse()) return true;
      }
      b[best] = 0;
      return false;
    }

    recurse();
    return { count, solution: first };
  }

  function solutionCount(board, limit = 2) {
    return solve(board, { limit }).count;
  }

  // Logical solver using only "human" techniques.
  // level 1: naked singles only. level 2: naked + hidden singles.
  // Returns true if the puzzle can be finished with those techniques alone.
  function solvableWith(board, level) {
    const b = board.slice();
    let progress = true;
    while (progress) {
      progress = false;
      // Naked singles: a cell with only one possible digit.
      for (let i = 0; i < 81; i++) {
        if (b[i]) continue;
        const c = candidates(b, i);
        if (c.length === 0) return false;
        if (c.length === 1) { b[i] = c[0]; progress = true; }
      }
      if (progress || level < 2) continue;
      // Hidden singles: a digit that fits in only one cell of a unit.
      for (const unit of UNITS) {
        for (let d = 1; d <= 9; d++) {
          if (unit.some((i) => b[i] === d)) continue;
          const spots = unit.filter((i) => !b[i] && candidates(b, i).includes(d));
          if (spots.length === 1) { b[spots[0]] = d; progress = true; }
        }
      }
    }
    return b.every((v) => v);
  }

  // Difficulty settings: target clue count, and the strongest technique allowed.
  // technique 0 = no restriction (only a unique solution is required).
  const LEVELS = {
    easy:   { clues: 40, technique: 1 },
    medium: { clues: 32, technique: 2 },
    hard:   { clues: 27, technique: 0 },
    expert: { clues: 23, technique: 0 },
  };

  // rng: optional seeded random function, so a daily puzzle is the same for everyone.
  function generate(level = "easy", rng = Math.random) {
        // Each level (except easy) rejects puzzles that an easier technique can finish.
    const tooEasy = { easy: 0, medium: 1, hard: 2, expert: 2 }[level];
    let p = generateOnce(level, rng);
    for (let t = 0; t < 8 && tooEasy && solvableWith(p.puzzle, tooEasy); t++) p = generateOnce(level, rng);
    return p;
  }

  function generateOnce(level, rng) {
    const { clues, technique } = LEVELS[level];
    const solution = solve(new Array(81).fill(0), { randomize: true, rng }).solution;
    const puzzle = solution.slice();
    let filled = 81;

    for (const i of shuffle([...Array(81).keys()], rng)) {
      if (filled <= clues) break;
      const keep = puzzle[i];
      puzzle[i] = 0;
      const ok = solutionCount(puzzle) === 1 && (technique === 0 || solvableWith(puzzle, technique));
      if (ok) filled--;
      else puzzle[i] = keep;
    }
    return { puzzle, solution };
  }

  return { generate, candidates, PEERS, ROW, COL, BOX, LEVELS, solutionCount, solvableWith };
})();

if (typeof module !== "undefined") module.exports = Sudoku;
