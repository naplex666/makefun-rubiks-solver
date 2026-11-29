// main.ts — entry point for rubiks-cube-solver-01-run-20261129.
// Node 22, no dependencies, no network, no clock: the search is budgeted
// purely by node counts, so two runs produce byte-identical outputs.
// Reads $MAKEFUN_INPUT_DIR/<id>/cube.txt, writes
// $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (moves, space-separated, one line).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName, initTables, solveCube, TOTAL_NODE_CAP, verifySolution } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
const ids = readdirSync(I).sort();
const pool = { remaining: TOTAL_NODE_CAP, cubesLeft: ids.length };
for (const id of ids) {
  const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  const { moves } = solveCube(cube, pool);
  if (!verifySolution(cube, moves)) throw new Error(`${id}: solution does not solve the cube`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
