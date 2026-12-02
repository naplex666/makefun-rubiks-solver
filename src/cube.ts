export interface CubieState {
  cp: Uint8Array; // length 8: corner permutation
  co: Uint8Array; // length 8: corner orientation (0..2)
  ep: Uint8Array; // length 12: edge permutation
  eo: Uint8Array; // length 12: edge orientation (0..1)
}

export const MOVE_NAMES: readonly string[] = [
  'U', 'U2', "U'",
  'R', 'R2', "R'",
  'F', 'F2', "F'",
  'D', 'D2', "D'",
  'L', 'L2', "L'",
  'B', 'B2', "B'",
];

// Corner facelets in Kociemba URFDLB order: [U/D, clockwise, counter-clockwise]
const CORNER_FACELETS: readonly (readonly [number, number, number])[] = [
  [8, 9, 20],   // 0: URF
  [6, 18, 38],  // 1: UFL
  [0, 36, 47],  // 2: ULB
  [2, 45, 11],  // 3: UBR
  [29, 26, 15], // 4: DFR
  [27, 44, 24], // 5: DLF
  [33, 53, 42], // 6: DBL
  [35, 17, 51], // 7: DRB
];

// Edge facelets in Kociemba URFDLB order: [primary, secondary]
const EDGE_FACELETS: readonly (readonly [number, number])[] = [
  [5, 10],  // 0: UR
  [7, 19],  // 1: UF
  [3, 37],  // 2: UL
  [1, 46],  // 3: UB
  [32, 16], // 4: DR
  [28, 25], // 5: DF
  [30, 43], // 6: DL
  [34, 52], // 7: DB
  [23, 12], // 8: FR
  [21, 41], // 9: FL
  [50, 39], // 10: BL
  [48, 14], // 11: BR
];

const CENTER_INDICES: readonly number[] = [4, 13, 22, 31, 40, 49];

export function createSolvedState(): CubieState {
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) cp[i] = i;
  for (let i = 0; i < 12; i++) ep[i] = i;
  return { cp, co, ep, eo };
}

export function cloneState(s: CubieState): CubieState {
  return {
    cp: new Uint8Array(s.cp),
    co: new Uint8Array(s.co),
    ep: new Uint8Array(s.ep),
    eo: new Uint8Array(s.eo),
  };
}

export function statesEqual(a: CubieState, b: CubieState): boolean {
  for (let i = 0; i < 8; i++) {
    if (a.cp[i] !== b.cp[i] || a.co[i] !== b.co[i]) return false;
  }
  for (let i = 0; i < 12; i++) {
    if (a.ep[i] !== b.ep[i] || a.eo[i] !== b.eo[i]) return false;
  }
  return true;
}

export function isSolved(s: CubieState): boolean {
  for (let i = 0; i < 8; i++) {
    if (s.cp[i] !== i || s.co[i] !== 0) return false;
  }
  for (let i = 0; i < 12; i++) {
    if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  }
  return true;
}

// out = a * b
export function multiplyState(a: CubieState, b: CubieState, out: CubieState): void {
  for (let i = 0; i < 8; i++) {
    const perm = b.cp[i];
    out.cp[i] = a.cp[perm];
    out.co[i] = (a.co[perm] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const perm = b.ep[i];
    out.ep[i] = a.ep[perm];
    out.eo[i] = (a.eo[perm] + b.eo[i]) & 1;
  }
}

export function invertState(s: CubieState): CubieState {
  const inv = createSolvedState();
  for (let i = 0; i < 8; i++) {
    const c = s.cp[i];
    inv.cp[c] = i;
    inv.co[c] = (3 - s.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const e = s.ep[i];
    inv.ep[e] = i;
    inv.eo[e] = s.eo[i];
  }
  return inv;
}

function makeMove(
  cp: readonly number[],
  co: readonly number[],
  ep: readonly number[],
  eo: readonly number[],
): CubieState {
  return {
    cp: Uint8Array.from(cp),
    co: Uint8Array.from(co),
    ep: Uint8Array.from(ep),
    eo: Uint8Array.from(eo),
  };
}

// Basic 90-degree clockwise face turns: U, R, F, D, L, B
const BASIC_MOVES: readonly CubieState[] = [
  // U
  makeMove(
    [3, 0, 1, 2, 4, 5, 6, 7],
    [0, 0, 0, 0, 0, 0, 0, 0],
    [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  ),
  // R
  makeMove(
    [4, 1, 2, 0, 7, 5, 6, 3],
    [2, 0, 0, 1, 1, 0, 0, 2],
    [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  ),
  // F
  makeMove(
    [1, 5, 2, 3, 0, 4, 6, 7],
    [1, 2, 0, 0, 2, 1, 0, 0],
    [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
    [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  ),
  // D
  makeMove(
    [0, 1, 2, 3, 5, 6, 7, 4],
    [0, 0, 0, 0, 0, 0, 0, 0],
    [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  ),
  // L
  makeMove(
    [0, 2, 6, 3, 4, 1, 5, 7],
    [0, 1, 2, 0, 0, 2, 1, 0],
    [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  ),
  // B
  makeMove(
    [0, 1, 3, 7, 4, 5, 2, 6],
    [0, 0, 1, 2, 0, 0, 2, 1],
    [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
    [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  ),
];

export const MOVES: readonly CubieState[] = (() => {
  const all: CubieState[] = [];
  for (let axis = 0; axis < 6; axis++) {
    const m1 = cloneState(BASIC_MOVES[axis]);
    const m2 = createSolvedState();
    const m3 = createSolvedState();
    multiplyState(m1, m1, m2);
    multiplyState(m2, m1, m3);
    all.push(m1, m2, m3);
  }
  return all;
})();

// 120-degree whole-cube rotation around URF-DBL axis (U -> R -> F -> U, D -> L -> B -> D)
// FIX (verified 29 Nov): corner orientations were negated mod 3 (same sign error as
// BASIC_MOVES R/F/L/B). Correct co is [1,2,1,2,2,1,2,1]: with the old values,
// SYM*U*SYM^-1 was not a face move, so CONJ_MOVE_TO_BASE axes 1/2 were mostly
// zeros and view solutions mapped to garbage (6/10 practice cubes unsolved).
export const SYM_URF3: CubieState = makeMove(
  [0, 4, 5, 1, 3, 7, 6, 2],
  [1, 2, 1, 2, 2, 1, 2, 1],
  [1, 8, 5, 9, 3, 11, 7, 10, 0, 4, 6, 2],
  [1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1],
);

export const SYM_URF3_INV: CubieState = invertState(SYM_URF3);

// View conjugation tables for the 3 fundamental G1 axes:
// Axis 0: U/D (identity), Axis 1: R/L (S_URF3^-1 * X * S_URF3), Axis 2: F/B (S_URF3 * X * S_URF3^-1)
export const CONJ_MOVE_TO_BASE: readonly Int8Array[] = (() => {
  const tables: Int8Array[] = [
    new Int8Array(18),
    new Int8Array(18),
    new Int8Array(18),
  ];
  const tmp1 = createSolvedState();
  const tmp2 = createSolvedState();

  for (let m = 0; m < 18; m++) {
    tables[0][m] = m;

    // Axis 1: baseMove = SYM_URF3 * MOVES[m] * SYM_URF3_INV
    multiplyState(SYM_URF3, MOVES[m], tmp1);
    multiplyState(tmp1, SYM_URF3_INV, tmp2);
    for (let k = 0; k < 18; k++) {
      if (statesEqual(tmp2, MOVES[k])) {
        tables[1][m] = k;
        break;
      }
    }

    // Axis 2: baseMove = SYM_URF3_INV * MOVES[m] * SYM_URF3
    multiplyState(SYM_URF3_INV, MOVES[m], tmp1);
    multiplyState(tmp1, SYM_URF3, tmp2);
    for (let k = 0; k < 18; k++) {
      if (statesEqual(tmp2, MOVES[k])) {
        tables[2][m] = k;
        break;
      }
    }
  }
  return tables;
})();

export function conjugateStateForAxis(s: CubieState, axis: number): CubieState {
  if (axis === 0) return cloneState(s);
  const tmp = createSolvedState();
  const out = createSolvedState();
  if (axis === 1) {
    // SYM_URF3_INV * s * SYM_URF3
    multiplyState(SYM_URF3_INV, s, tmp);
    multiplyState(tmp, SYM_URF3, out);
    return out;
  }
  // Axis 2: SYM_URF3 * s * SYM_URF3_INV
  multiplyState(SYM_URF3, s, tmp);
  multiplyState(tmp, SYM_URF3_INV, out);
  return out;
}

export function fromFacelets(facelets: string): CubieState {
  const clean = facelets.trim();
  if (clean.length !== 54) {
    throw new Error(`Invalid facelet length: ${clean.length}`);
  }

  const colorToFace = new Map<string, number>();
  for (let f = 0; f < 6; f++) {
    colorToFace.set(clean[CENTER_INDICES[f]], f);
  }
  if (colorToFace.size !== 6) {
    throw new Error('Invalid center colors in facelet string');
  }

  const f = new Uint8Array(54);
  for (let i = 0; i < 54; i++) {
    const mapped = colorToFace.get(clean[i]);
    if (mapped === undefined) {
      throw new Error(`Unknown facelet char at ${i}: ${clean[i]}`);
    }
    f[i] = mapped;
  }

  const state = createSolvedState();

  // Decode corners
  for (let i = 0; i < 8; i++) {
    const [f0, f1, f2] = CORNER_FACELETS[i];
    const c0 = f[f0];
    const c1 = f[f1];
    const c2 = f[f2];

    let ori = 0;
    if (c0 === 0 || c0 === 3) ori = 0;
    else if (c1 === 0 || c1 === 3) ori = 1;
    else ori = 2;

    const uColor = ori === 0 ? c0 : ori === 1 ? c1 : c2;
    const cwColor = ori === 0 ? c1 : ori === 1 ? c2 : c0;
    const ccwColor = ori === 0 ? c2 : ori === 1 ? c0 : c1;

    let matched = -1;
    for (let j = 0; j < 8; j++) {
      const [sf0, sf1, sf2] = CORNER_FACELETS[j];
      const sc0 = (sf0 / 9) | 0;
      const sc1 = (sf1 / 9) | 0;
      const sc2 = (sf2 / 9) | 0;
      if (sc0 === uColor && sc1 === cwColor && sc2 === ccwColor) {
        matched = j;
        break;
      }
    }
    if (matched < 0) {
      throw new Error(`Invalid corner at slot ${i}`);
    }
    state.cp[i] = matched;
    state.co[i] = ori;
  }

  // Decode edges
  for (let i = 0; i < 12; i++) {
    const [f0, f1] = EDGE_FACELETS[i];
    const c0 = f[f0];
    const c1 = f[f1];

    let matched = -1;
    let ori = 0;
    for (let j = 0; j < 12; j++) {
      const [sf0, sf1] = EDGE_FACELETS[j];
      const sc0 = (sf0 / 9) | 0;
      const sc1 = (sf1 / 9) | 0;
      if (sc0 === c0 && sc1 === c1) {
        matched = j;
        ori = 0;
        break;
      }
      if (sc0 === c1 && sc1 === c0) {
        matched = j;
        ori = 1;
        break;
      }
    }
    if (matched < 0) {
      throw new Error(`Invalid edge at slot ${i}`);
    }
    state.ep[i] = matched;
    state.eo[i] = ori;
  }

  return state;
}

export function parseMoveString(moveStr: string): number[] {
  const trimmed = moveStr.trim();
  if (trimmed.length === 0) return [];
  const tokens = trimmed.split(/\s+/);
  const result: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const idx = MOVE_NAMES.indexOf(tokens[i]);
    if (idx < 0) {
      throw new Error(`Invalid move token: ${tokens[i]}`);
    }
    result.push(idx);
  }
  return result;
}

export function formatMoveSequence(moves: readonly number[]): string {
  const out = new Array<string>(moves.length);
  for (let i = 0; i < moves.length; i++) {
    out[i] = MOVE_NAMES[moves[i]];
  }
  return out.join(' ');
}

export function verifySolution(facelets: string, moveStr: string): boolean {
  try {
    const state = fromFacelets(facelets);
    const moves = parseMoveString(moveStr);
    const next = createSolvedState();
    for (let i = 0; i < moves.length; i++) {
      multiplyState(state, MOVES[moves[i]], next);
      state.cp.set(next.cp);
      state.co.set(next.co);
      state.ep.set(next.ep);
      state.eo.set(next.eo);
    }
    return isSolved(state);
  } catch {
    return false;
  }
}
