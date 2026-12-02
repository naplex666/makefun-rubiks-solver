import {
  type CubieState,
  MOVES,
  createSolvedState,
  multiplyState,
} from './cube.ts';

export const N_TWIST = 2187;   // 3^7
export const N_FLIP = 2048;    // 2^11
export const N_SLICE = 495;    // C(12, 4)
export const N_CP = 40320;     // 8!
export const N_EP = 40320;     // 8! (Phase 2 UD-edges)
export const N_SP = 24;        // 4! (Phase 2 UD-slice edges)

// Phase 2 allowed moves (10 moves preserving G1 = <U, D, R2, L2, F2, B2>)
export const P2_TO_P1: readonly number[] = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];

// Precomputed binomial coefficients C[n][k] for n <= 12, k <= 4
const BINOM: readonly Int32Array[] = (() => {
  const c: Int32Array[] = [];
  for (let n = 0; n <= 12; n++) {
    const row = new Int32Array(5);
    row[0] = 1;
    for (let k = 1; k <= 4 && k <= n; k++) {
      row[k] = (c[n - 1]?.[k - 1] ?? 0) + (c[n - 1]?.[k] ?? 0);
    }
    c.push(row);
  }
  return c;
})();

const FACT: readonly number[] = [
  1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600,
];

export function getTwist(s: CubieState): number {
  let ret = 0;
  for (let i = 0; i < 7; i++) {
    ret = ret * 3 + s.co[i];
  }
  return ret;
}

export function setTwist(s: CubieState, twist: number): void {
  let parity = 0;
  let t = twist;
  for (let i = 6; i >= 0; i--) {
    const v = t % 3;
    s.co[i] = v;
    parity += v;
    t = (t / 3) | 0;
  }
  s.co[7] = (3 - (parity % 3)) % 3;
}

export function getFlip(s: CubieState): number {
  let ret = 0;
  for (let i = 0; i < 11; i++) {
    ret = (ret << 1) | s.eo[i];
  }
  return ret;
}

export function setFlip(s: CubieState, flip: number): void {
  let parity = 0;
  let f = flip;
  for (let i = 10; i >= 0; i--) {
    const v = f & 1;
    s.eo[i] = v;
    parity ^= v;
    f >>= 1;
  }
  s.eo[11] = parity;
}

export function getSlice(s: CubieState): number {
  let ret = 0;
  let x = 4;
  for (let j = 11; j >= 0; j--) {
    if (s.ep[j] >= 8) {
      x--;
      if (x === 0) break;
    } else {
      ret += BINOM[j][x - 1];
    }
  }
  return ret;
}

export function setSlice(s: CubieState, slice: number): void {
  let sliceEdge = 8;
  let otherEdge = 0;
  let x = 4;
  let rem = slice;

  for (let j = 11; j >= 0; j--) {
    if (x > 0 && rem >= BINOM[j][x - 1]) {
      rem -= BINOM[j][x - 1];
      s.ep[j] = otherEdge++;
    } else if (x > 0) {
      s.ep[j] = sliceEdge++;
      x--;
    } else {
      s.ep[j] = otherEdge++;
    }
  }
}

export function encodePerm(arr: Uint8Array, offset: number, len: number): number {
  let idx = 0;
  for (let i = 1; i < len; i++) {
    let cnt = 0;
    const v = arr[offset + i];
    for (let j = 0; j < i; j++) {
      if (arr[offset + j] > v) cnt++;
    }
    idx += cnt * FACT[i];
  }
  return idx;
}

export function decodePerm(
  arr: Uint8Array,
  offset: number,
  len: number,
  idx: number,
  baseVal: number,
): void {
  const used = new Uint8Array(len);
  let rem = idx;
  for (let i = len - 1; i >= 0; i--) {
    const f = FACT[i];
    const q = (rem / f) | 0;
    rem %= f;
    let count = 0;
    for (let v = len - 1; v >= 0; v--) {
      if (used[v] === 0) {
        if (count === q) {
          arr[offset + i] = baseVal + v;
          used[v] = 1;
          break;
        }
        count++;
      }
    }
  }
}

export function getCP(s: CubieState): number {
  return encodePerm(s.cp, 0, 8);
}

export function setCP(s: CubieState, cp: number): void {
  decodePerm(s.cp, 0, 8, cp, 0);
}

export function getEP(s: CubieState): number {
  return encodePerm(s.ep, 0, 8);
}

export function setEP(s: CubieState, ep: number): void {
  decodePerm(s.ep, 0, 8, ep, 0);
}

export function getSP(s: CubieState): number {
  return encodePerm(s.ep, 8, 4);
}

export function setSP(s: CubieState, sp: number): void {
  decodePerm(s.ep, 8, 4, sp, 8);
}

export interface MoveTables {
  twistMove: Uint16Array;   // 2187 * 18
  flipMove: Uint16Array;    // 2048 * 18
  sliceMove: Uint16Array;   // 495 * 18
  cpMove18: Uint16Array;    // 40320 * 18
  cpMove10: Uint16Array;    // 40320 * 10
  epMove10: Uint16Array;    // 40320 * 10
  spMove10: Uint16Array;    // 24 * 10
}

export function buildMoveTables(): MoveTables {
  const twistMove = new Uint16Array(N_TWIST * 18);
  const flipMove = new Uint16Array(N_FLIP * 18);
  const sliceMove = new Uint16Array(N_SLICE * 18);
  const cpMove18 = new Uint16Array(N_CP * 18);
  const cpMove10 = new Uint16Array(N_CP * 10);
  const epMove10 = new Uint16Array(N_EP * 10);
  const spMove10 = new Uint16Array(N_SP * 10);

  const a = createSolvedState();
  const b = createSolvedState();

  for (let i = 0; i < N_TWIST; i++) {
    setTwist(a, i);
    const base = i * 18;
    for (let m = 0; m < 18; m++) {
      multiplyState(a, MOVES[m], b);
      twistMove[base + m] = getTwist(b);
    }
  }

  for (let i = 0; i < N_FLIP; i++) {
    setFlip(a, i);
    const base = i * 18;
    for (let m = 0; m < 18; m++) {
      multiplyState(a, MOVES[m], b);
      flipMove[base + m] = getFlip(b);
    }
  }

  for (let i = 0; i < N_SLICE; i++) {
    setSlice(a, i);
    const base = i * 18;
    for (let m = 0; m < 18; m++) {
      multiplyState(a, MOVES[m], b);
      sliceMove[base + m] = getSlice(b);
    }
  }

  for (let i = 0; i < N_CP; i++) {
    setCP(a, i);
    const base18 = i * 18;
    for (let m = 0; m < 18; m++) {
      multiplyState(a, MOVES[m], b);
      cpMove18[base18 + m] = getCP(b);
    }
    const base10 = i * 10;
    for (let m2 = 0; m2 < 10; m2++) {
      cpMove10[base10 + m2] = cpMove18[base18 + P2_TO_P1[m2]];
    }
  }

  for (let i = 0; i < N_EP; i++) {
    setEP(a, i);
    const base10 = i * 10;
    for (let m2 = 0; m2 < 10; m2++) {
      multiplyState(a, MOVES[P2_TO_P1[m2]], b);
      epMove10[base10 + m2] = getEP(b);
    }
  }

  for (let i = 0; i < N_SP; i++) {
    setSP(a, i);
    const base10 = i * 10;
    for (let m2 = 0; m2 < 10; m2++) {
      multiplyState(a, MOVES[P2_TO_P1[m2]], b);
      spMove10[base10 + m2] = getSP(b);
    }
  }

  return {
    twistMove,
    flipMove,
    sliceMove,
    cpMove18,
    cpMove10,
    epMove10,
    spMove10,
  };
}
