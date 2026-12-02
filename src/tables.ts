import {
  type MoveTables,
  N_CP,
  N_EP,
  N_FLIP,
  N_SLICE,
  N_SP,
  N_TWIST,
  buildMoveTables,
} from './coords.ts';

export interface SolverTables {
  moves: MoveTables;
  sliceTwistPrun: Uint8Array;      // 495 * 2187 = 1,082,565 B (max depth 9)
  sliceFlipPrun: Uint8Array;       // 495 * 2048 = 1,013,760 B (max depth 9)
  twistFlipPrun: Uint8Array | null; // 2187 * 2048 = 4,478,976 B (max depth 9)
  cpSlicePrun: Uint8Array;         // 40320 * 24 = 967,680 B (max depth 14)
  epSlicePrun: Uint8Array;         // 40320 * 24 = 967,680 B (max depth 12)
}

function buildPairBfs(
  nA: number,
  nB: number,
  nMoves: number,
  moveA: Uint16Array,
  moveB: Uint16Array,
  queue: Int32Array,
): Uint8Array {
  const total = nA * nB;
  const dist = new Uint8Array(total);
  dist.fill(255);
  dist[0] = 0;

  let head = 0;
  let tail = 0;
  queue[tail++] = 0;

  while (head < tail) {
    const idx = queue[head++];
    const d = dist[idx] + 1;
    const a = (idx / nB) | 0;
    const b = idx - a * nB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;

    for (let m = 0; m < nMoves; m++) {
      const nextIdx = moveA[baseA + m] * nB + moveB[baseB + m];
      if (dist[nextIdx] === 255) {
        dist[nextIdx] = d;
        queue[tail++] = nextIdx;
      }
    }
  }

  return dist;
}

export function initTables(): SolverTables {
  const moves = buildMoveTables();
  const queue = new Int32Array(N_TWIST * N_FLIP);

  const sliceTwistPrun = buildPairBfs(
    N_SLICE,
    N_TWIST,
    18,
    moves.sliceMove,
    moves.twistMove,
    queue,
  );

  const sliceFlipPrun = buildPairBfs(
    N_SLICE,
    N_FLIP,
    18,
    moves.sliceMove,
    moves.flipMove,
    queue,
  );

  const cpSlicePrun = buildPairBfs(
    N_CP,
    N_SP,
    10,
    moves.cpMove10,
    moves.spMove10,
    queue,
  );

  const epSlicePrun = buildPairBfs(
    N_EP,
    N_SP,
    10,
    moves.epMove10,
    moves.spMove10,
    queue,
  );

  // FIX (verified 29 Nov): twistFlipPrun is ALWAYS built now. The old code dropped
  // it when baseline init exceeded 2,200 ms of wall clock (performance.now()),
  // which made the search — and therefore the output bytes — depend on machine
  // load, breaking byte-for-byte determinism. Cost ~687 ms, affordable.
  const twistFlipPrun = buildPairBfs(
    N_TWIST,
    N_FLIP,
    18,
    moves.twistMove,
    moves.flipMove,
    queue,
  );

  return {
    moves,
    sliceTwistPrun,
    sliceFlipPrun,
    twistFlipPrun,
    cpSlicePrun,
    epSlicePrun,
  };
}
