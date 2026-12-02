import {
  type CubieState,
  MOVES,
  createSolvedState,
  invertState,
  multiplyState,
} from './cube.ts';
import { encodePerm, getCP, getFlip, getTwist } from './coords.ts';

// Algebraic canonicalizer: merge adjacent same-face moves and sort commuting opposite faces
export function simplifyMoves(input: readonly number[]): number[] {
  const arr = input.slice();
  let changed = true;

  while (changed) {
    changed = false;

    // Sort commuting opposite faces so U precedes D, R precedes L, F precedes B
    for (let i = 0; i + 1 < arr.length; i++) {
      const f1 = (arr[i] / 3) | 0;
      const f2 = (arr[i + 1] / 3) | 0;
      if (f1 - f2 === 3) {
        const tmp = arr[i];
        arr[i] = arr[i + 1];
        arr[i + 1] = tmp;
        changed = true;
      }
    }

    // Merge adjacent identical faces
    for (let i = 0; i + 1 < arr.length; i++) {
      const f1 = (arr[i] / 3) | 0;
      const f2 = (arr[i + 1] / 3) | 0;
      if (f1 === f2) {
        const p1 = (arr[i] - f1 * 3) + 1;     // 1..3
        const p2 = (arr[i + 1] - f2 * 3) + 1; // 1..3
        const combined = (p1 + p2) & 3;       // 0..3
        if (combined === 0) {
          arr.splice(i, 2);
        } else {
          arr.splice(i, 2, f1 * 3 + (combined - 1));
        }
        changed = true;
        break;
      }
    }
  }

  return arr;
}

// Lossless 68-bit BigInt packing of full 3x3x3 cubie state (zero collision)
function packFullStateKey(s: CubieState): bigint {
  const twist = BigInt(getTwist(s));
  const flip = BigInt(getFlip(s));
  const cp = BigInt(getCP(s));
  const ep12 = BigInt(encodePerm(s.ep, 0, 12));
  return twist | (flip << 12n) | (cp << 23n) | (ep12 << 39n);
}

// Pack up to 4 moves (5 bits each, 0 = none, m + 1 in 1..18) + length (4 bits)
function packMoveSeq(seq: readonly number[], len: number): number {
  let packed = len & 0xf;
  for (let i = 0; i < len; i++) {
    packed |= (seq[i] + 1) << (4 + i * 5);
  }
  return packed;
}

function unpackMoveSeq(packed: number): number[] {
  const len = packed & 0xf;
  const out = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    out[i] = ((packed >> (4 + i * 5)) & 0x1f) - 1;
  }
  return out;
}

// Sliding-Window Meet-in-the-Middle (MitM) local optimizer for windows w = 6..9
export function optimizeWithMitM(
  initialMoves: readonly number[],
  maxOpsBudget: number,
): number[] {
  let current = simplifyMoves(initialMoves);
  let ops = 0;

  const windows = [6, 7, 8, 9];
  const pathBuf = new Int8Array(8);

  for (let wi = 0; wi < windows.length && ops < maxOpsBudget; wi++) {
    const w = windows[wi];
    const targetMaxLen = w - 1;
    const dF = targetMaxLen >> 1;
    const dB = targetMaxLen - dF;

    let improved = true;
    while (improved && current.length >= w && ops < maxOpsBudget) {
      improved = false;

      for (let start = 0; start + w <= current.length && ops < maxOpsBudget; start++) {
        // Compute net state T = current[start .. start + w - 1]
        const targetState = createSolvedState();
        const tmp = createSolvedState();
        for (let k = 0; k < w; k++) {
          multiplyState(targetState, MOVES[current[start + k]], tmp);
          targetState.cp.set(tmp.cp);
          targetState.co.set(tmp.co);
          targetState.ep.set(tmp.ep);
          targetState.eo.set(tmp.eo);
        }

        // Forward table from Identity up to depth dF
        const fwdMap = new Map<bigint, number>();
        const startPrevFace = start > 0 ? ((current[start - 1] / 3) | 0) : -1;

        function dfsForward(s: CubieState, depth: number, maxD: number, prevFace: number): void {
          if (ops >= maxOpsBudget) return;
          ops++;

          if (depth === maxD) {
            const key = packFullStateKey(s);
            if (!fwdMap.has(key)) {
              fwdMap.set(key, packMoveSeq(pathBuf, depth));
            }
            return;
          }

          const nextS = createSolvedState();
          for (let m = 0; m < 18; m++) {
            const f = (m / 3) | 0;
            if (prevFace >= 0 && (f === prevFace || prevFace - f === 3)) continue;
            pathBuf[depth] = m;
            multiplyState(s, MOVES[m], nextS);
            dfsForward(nextS, depth + 1, maxD, f);
          }
        }

        for (let df = 0; df <= dF && ops < maxOpsBudget; df++) {
          dfsForward(createSolvedState(), 0, df, startPrevFace);
        }

        // Backward search from T (T * M_back^-1 = F_state) up to depth dB
        let replacement: number[] | null = null;
        let bestFoundLen = w;

        function dfsBackward(s: CubieState, depth: number, maxD: number, firstBackFace: number): void {
          if (ops >= maxOpsBudget || replacement !== null) return;
          ops++;

          if (depth === maxD) {
            const key = packFullStateKey(s);
            const fwdPacked = fwdMap.get(key);
            if (fwdPacked !== undefined) {
              const fwdMoves = unpackMoveSeq(fwdPacked);
              const totalLen = fwdMoves.length + depth;
              if (totalLen < bestFoundLen) {
                const candidate = fwdMoves.slice();
                for (let i = depth - 1; i >= 0; i--) {
                  candidate.push(pathBuf[i]);
                }
                const simplified = simplifyMoves(candidate);
                if (simplified.length < bestFoundLen) {
                  bestFoundLen = simplified.length;
                  replacement = simplified;
                }
              }
            }
            return;
          }

          const nextS = createSolvedState();
          for (let m = 0; m < 18; m++) {
            const f = (m / 3) | 0;
            if (firstBackFace >= 0 && (firstBackFace === f || firstBackFace - f === 3)) continue;
            const power = m - f * 3;
            const invPower = power === 1 ? 1 : 2 - power;
            const invM = f * 3 + invPower;

            pathBuf[depth] = m;
            multiplyState(s, MOVES[invM], nextS);
            dfsBackward(nextS, depth + 1, maxD, f);
            if (replacement !== null) return;
          }
        }

        const afterFace = start + w < current.length ? ((current[start + w] / 3) | 0) : -1;
        for (let db = 1; db <= dB && replacement === null && ops < maxOpsBudget; db++) {
          dfsBackward(targetState, 0, db, afterFace);
        }

        if (replacement !== null) {
          current = simplifyMoves([
            ...current.slice(0, start),
            ...replacement,
            ...current.slice(start + w),
          ]);
          improved = true;
          break;
        }
      }
    }
  }

  return current;
}
