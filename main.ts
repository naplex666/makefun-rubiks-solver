import fs from 'node:fs';
import path from 'node:path';
import {
  formatMoveSequence,
  fromFacelets,
  verifySolution,
} from './src/cube.ts';
import { initTables } from './src/tables.ts';
import { solveCube } from './src/search.ts';
import { optimizeWithMitM, simplifyMoves } from './src/postprocess.ts';

// Hard deterministic node cap across all 10 cubes (calibrated for Node 22 at 20-22M nodes/s)
const TOTAL_NODE_CAP = 350_000_000;
const MAX_MITM_OPS_PER_CUBE = 2_000_000;
const MAX_SOLUTION_BYTES = 1024;

interface CubeJob {
  id: string;
  cubePath: string;
  outPath: string;
}

function discoverJobs(inputRoot: string, outputRoot: string): CubeJob[] {
  const directCube = path.join(inputRoot, 'cube.txt');
  if (fs.existsSync(directCube) && fs.statSync(directCube).isFile()) {
    return [
      {
        id: 'single',
        cubePath: directCube,
        outPath: path.join(outputRoot, 'solution.txt'),
      },
    ];
  }

  const entries = fs.readdirSync(inputRoot, { withFileTypes: true });
  const dirs = entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort(); // Strict lexicographical order for 100% determinism

  const jobs: CubeJob[] = [];
  for (let i = 0; i < dirs.length; i++) {
    const dirName = dirs[i];
    const cubePath = path.join(inputRoot, dirName, 'cube.txt');
    if (fs.existsSync(cubePath)) {
      jobs.push({
        id: dirName,
        cubePath,
        outPath: path.join(outputRoot, dirName, 'solution.txt'),
      });
    }
  }
  return jobs;
}

function main(): void {
  const inputRoot = process.env.MAKEFUN_INPUT_DIR ?? process.argv[2] ?? '/input';
  const outputRoot = process.env.MAKEFUN_OUTPUT_DIR ?? process.argv[3] ?? '/output';

  const jobs = discoverJobs(inputRoot, outputRoot);
  if (jobs.length === 0) return;

  const tables = initTables();

  let remainingNodes = TOTAL_NODE_CAP;
  const numCubes = jobs.length;

  for (let i = 0; i < numCubes; i++) {
    const job = jobs[i];
    const rawFacelets = fs.readFileSync(job.cubePath, 'utf8').trim();
    const initialState = fromFacelets(rawFacelets);

    const cubesLeft = numCubes - i;
    const baseSlice = Math.floor(remainingNodes / cubesLeft);
    // Allow up to 1.45x average slice when rollover quota is accumulated
    const cubeBudget = Math.min(remainingNodes, Math.floor(baseSlice * 1.45));

    // Par floor is 14 (scrambles are 16-18 moves, par = L - 2 in {14, 15, 16})
    const result = solveCube(initialState, tables, cubeBudget, 14);
    remainingNodes = Math.max(0, remainingNodes - result.nodesUsed);

    let finalMoves = simplifyMoves(result.moves);
    if (finalMoves.length > 14) {
      finalMoves = optimizeWithMitM(finalMoves, MAX_MITM_OPS_PER_CUBE);
    }

    let solutionText = formatMoveSequence(finalMoves);

    // Self-verification safeguard: fall back to un-optimized valid search sequence if needed
    if (
      Buffer.byteLength(solutionText, 'utf8') > MAX_SOLUTION_BYTES ||
      !verifySolution(rawFacelets, solutionText)
    ) {
      const fallbackText = formatMoveSequence(simplifyMoves(result.moves));
      if (verifySolution(rawFacelets, fallbackText)) {
        solutionText = fallbackText;
      }
    }

    fs.mkdirSync(path.dirname(job.outPath), { recursive: true });
    fs.writeFileSync(job.outPath, `${solutionText}\n`, 'utf8');
  }
}

main();
