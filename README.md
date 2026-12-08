# Sudoku

A small, dependency-free Sudoku game with four difficulty levels. It runs entirely in the browser.

## How puzzles are made

Puzzles are generated on the fly (`sudoku.js`); there is no puzzle database:

1. A backtracking solver fills an empty grid with random digits to make a full solution.
2. Cells are removed in random order. A removal is kept only if the puzzle still has exactly one solution.
3. Difficulty comes from the number of clues **and** the solving techniques the puzzle needs:

| Level  | Clues | Must be solvable with   | Must *not* be solvable with |
|--------|-------|-------------------------|-----------------------------|
| Easy   | 40    | naked singles            | –                           |
| Medium | 32    | naked + hidden singles   | naked singles only          |
| Hard   | ~27   | (unique solution)        | singles only                |
| Expert | ~23   | (unique solution)        | singles only                |

## Features

Notes (pencil marks), undo, hints, conflict highlighting, optional wrong-number highlighting, a timer,
auto-save of the current game, keyboard support (1–9, arrows, Backspace, N for notes, H for a hint, Ctrl+Z), and dark mode.

## Run locally

Open `index.html` in a browser. There's no build step.
