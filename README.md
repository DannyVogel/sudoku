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

- **Daily puzzle**: the same puzzle for everyone each day (seeded from the date). It's easier early in the week and harder at the weekend. Includes a streak and a shareable result.
- **Eight themes**: Classic (light/dark), Paper & ink, Arcade, Toy blocks, Chalkboard, Newsprint, Pocket LCD, Deep sea. Each difficulty has its own accent colour.
- **Animations**: placed numbers spring in, completed rows, columns and boxes ripple, a finished digit flips its key and rings its cells, the win brings a wave and confetti, and new games drop in. All of this is turned off when the system asks for reduced motion.
- **Lives mode** (optional): three wrong numbers and the game is over.
- **Stats**: games won, best and average time per level (best times only count games without hints), and the current and best daily streak.
- **Sound and vibration** (optional; vibration only works on Android): every digit plays a note on a pentatonic scale, and there are chimes for completions.
- **Helpers**: notes, an auto-notes toggle (shows every possible number and keeps them up to date; in Notes mode, tap a number to cross it out), undo, hints, conflict highlighting, optional wrong-number highlighting, and a keypad you can put on the left.
- **Keyboard**: 1–9, arrow keys, Backspace, N (notes), A (auto-notes), H (hint), Ctrl+Z.
- **Saving**: games, settings and stats are saved in the browser.

## Run locally

Open `index.html` in a browser. There's no build step.
