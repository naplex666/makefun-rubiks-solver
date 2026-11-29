# makefun-rubiks-solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/naplex666/makefun-rubiks-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/naplex666/makefun-rubiks-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for the make.fun bounty "Build the best Rubik's Cube solver, 29 November 2026": one program answers 10 scrambled 3x3x3 cubes in a single run, as short as it can in the half-turn metric.

## How it works

Kociemba two-phase IDA* (own implementation, written from scratch), run as an
anytime search over **6 views** — 3 axes (U/D, R/L, F/B) × {cube, inverse} —
with a deterministic node budget (never the wall clock, so two runs are
byte-identical):

- **Phase A (mandatory):** round-robin across the 6 views in 2M-node slices
  (cap 12M/cube) until the first solution is found, so every cube is always
  answered; fallback to maxLength 24 if needed.
- **Phase B:** one continuous anytime search per view (5M nodes/view), keeping
  the shortest solution found; unused budget rolls over to the remaining cubes
  (shared pool, 320M nodes total, 35M soft cap per cube).
- **Pruning tables, generated at runtime** (nothing shipped): sliceFlip,
  sliceTwist, twistFlip (2187×2048), cpSlice, epSlice — max depths 9, 9, 9,
  14, 12. No lookup tables in the repo; it stays under 50 KB.
- **Views:** a cube is rotated through 3D facelet coordinates, then its
  colours are relabeled so the centres are canonical again (a rotated
  facelet string parses to an invalid cubie state otherwise — the centre
  trap); solutions are mapped back through the rotation's face map and
  verified against the original cube before being written.
- **Post-processing:** a move-cancellation safety scan; every solution is
  re-applied to its cube and must solve it, or the program fails loudly
  instead of writing an unverified answer.

## Measured on the practice set (kit scorer)

| version | score | mean moves | wall |
|---|---|---|---|
| house baseline two-phase 1.0.0 | 564,967 | 21.8 | 1.9 s |
| this solver, no twistFlip | 715,552 | 18.5 | 19.0 s |
| **this solver, with twistFlip** | **721,246** | **18.4** | **21.9 s** |

Per-cube moves (with twistFlip): 16, 18, 18, 20, 17, 19, 20, 19, 20, 17.
Determinism: two runs produce byte-identical outputs (sha256-verified).

## Run it

```sh
node main.ts
```

Reads `$MAKEFUN_INPUT_DIR` (default `/input`): `<id>/cube.txt` for each
instance. Writes `$MAKEFUN_OUTPUT_DIR` (default `/output`):
`<id>/solution.txt` (moves, space-separated, one line). Node 22, no
dependencies, no network, no clock reads in the solving path.

## Layout

- `main.ts` — entry point: I/O, orchestration, self-verification.
- `solver.mjs` — the whole solver: cube model, coordinates, runtime tables,
  two-phase IDA*, 6-view orchestration, node budget.
- `.makefun/owner.json` — claim file (wallet).
