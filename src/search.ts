import {
  CONJ_MOVE_TO_BASE,
  type CubieState,
  MOVES,
  cloneState,
  conjugateStateForAxis,
  createSolvedState,
  invertState,
  isSolved,
  multiplyState,
} from './cube.ts';
import {
  N_FLIP,
  N_SP,
  N_TWIST,
  P2_TO_P1,
  getCP,
  getEP,
  getFlip,
  getSP,
  getSlice,
  getTwist,
} from './coords.ts';
import type { SolverTables } from './tables.ts';

interface ViewContext {
  id: number;
  axis: number;
  isInverse: boolean;
  startState: CubieState;
  twist: number;
  flip: number;
  slice: number;
  cp: number;
  nextDepth1: number;
  exhausted: boolean;
  lowerBound: number;
}

export interface SearchResult {
  moves: number[];
  nodesUsed: number;
}

const MAX_PATH_LEN = 64;

function buildViews(initialState: CubieState): ViewContext[] {
  const invInitial = invertState(initialState);
  const views: ViewContext[] = [];

  for (let axis = 0; axis < 3; axis++) {
    for (let inv = 0; inv < 2; inv++) {
      const base = inv === 0 ? initialState : invInitial;
      const s = conjugateStateForAxis(base, axis);
      views.push({
        id: axis * 2 + inv,
        axis,
        isInverse: inv === 1,
        startState: s,
        twist: getTwist(s),
        flip: getFlip(s),
        slice: getSlice(s),
        cp: getCP(s),
        nextDepth1: 0,
        exhausted: false,
        lowerBound: 0,
      });
    }
  }
  return views;
}

function mapViewSolutionToBase(view: ViewContext, viewMoves: readonly number[]): number[] {
  const conjMap = CONJ_MOVE_TO_BASE[view.axis];
  const len = viewMoves.length;
  const out = new Array<number>(len);

  if (!view.isInverse) {
    for (let i = 0; i < len; i++) {
      out[i] = conjMap[viewMoves[i]];
    }
  } else {
    // (m_0 m_1 ... m_{k-1})^-1 = m_{k-1}^-1 ... m_0^-1
    for (let i = 0; i < len; i++) {
      const mView = viewMoves[len - 1 - i];
      const mBase = conjMap[mView];
      const face = (mBase / 3) | 0;
      const power = mBase - face * 3; // 0: 1x, 1: 2x, 2: 3x
      const invPower = power === 1 ? 1 : 2 - power;
      out[i] = face * 3 + invPower;
    }
  }
  return out;
}

export function solveCube(
  initialState: CubieState,
  tables: SolverTables,
  cubeNodeBudget: number,
  targetPar: number,
): SearchResult {
  if (isSolved(initialState)) {
    return { moves: [], nodesUsed: 0 };
  }

  const views = buildViews(initialState);
  const {
    moves,
    sliceTwistPrun,
    sliceFlipPrun,
    twistFlipPrun,
    cpSlicePrun,
    epSlicePrun,
  } = tables;

  const {
    twistMove,
    flipMove,
    sliceMove,
    cpMove18,
    cpMove10,
    epMove10,
    spMove10,
  } = moves;

  const path = new Int8Array(MAX_PATH_LEN);
  const scratchEp = new Uint8Array(12);
  const tempEp = new Uint8Array(12);

  let bestMoves: number[] = [];
  let bestLen = 99;
  let totalNodes = 0;

  // Initialize heuristic lower bounds per view
  for (let v = 0; v < 6; v++) {
    const view = views[v];
    const hST = sliceTwistPrun[view.slice * N_TWIST + view.twist];
    const hSF = sliceFlipPrun[view.slice * N_FLIP + view.flip];
    let h1 = hST > hSF ? hST : hSF;
    if (twistFlipPrun !== null) {
      const hTF = twistFlipPrun[view.twist * N_FLIP + view.flip];
      if (hTF > h1) h1 = hTF;
    }
    view.nextDepth1 = h1;
    view.lowerBound = h1;
  }

  // Recursive Phase 2 IDA*
  function searchPhase2(
    cp: number,
    ep: number,
    sp: number,
    depth2: number,
    maxDepth2: number,
    prevFace: number,
    d1: number,
    nodeLimit: number,
  ): boolean {
    if (totalNodes >= nodeLimit) return false;
    totalNodes++;

    const hCP = cpSlicePrun[cp * N_SP + sp];
    const hEP = epSlicePrun[ep * N_SP + sp];
    const h2 = hCP > hEP ? hCP : hEP;

    if (depth2 + h2 > maxDepth2) return false;
    if (h2 === 0) {
      const totalLen = d1 + depth2;
      if (totalLen < bestLen) {
        bestLen = totalLen;
        const seq = new Array<number>(totalLen);
        for (let i = 0; i < totalLen; i++) seq[i] = path[i];
        bestMoves = seq;
      }
      return true;
    }

    const cpBase = cp * 10;
    const epBase = ep * 10;
    const spBase = sp * 10;

    for (let m2 = 0; m2 < 10; m2++) {
      const m1 = P2_TO_P1[m2];
      const f = (m1 / 3) | 0;
      if (prevFace >= 0 && (f === prevFace || prevFace - f === 3)) continue;

      path[d1 + depth2] = m1;
      const found = searchPhase2(
        cpMove10[cpBase + m2],
        epMove10[epBase + m2],
        spMove10[spBase + m2],
        depth2 + 1,
        maxDepth2,
        f,
        d1,
        nodeLimit,
      );
      if (found && bestLen <= d1 + depth2 + 1) {
        // Re-tighten maxDepth2 dynamically if better solution found
        if (d1 + depth2 >= bestLen - 1) return true;
      }
      if (totalNodes >= nodeLimit) return false;
    }
    return false;
  }

  // Recursive Phase 1 IDA*
  function searchPhase1(
    view: ViewContext,
    twist: number,
    flip: number,
    slice: number,
    cp: number,
    depth1: number,
    maxDepth1: number,
    prevFace: number,
    stopOnFirst: boolean,
    nodeLimit: number,
  ): boolean {
    if (totalNodes >= nodeLimit) return false;
    totalNodes++;

    const hST = sliceTwistPrun[slice * N_TWIST + twist];
    const hSF = sliceFlipPrun[slice * N_FLIP + flip];
    let h1 = hST > hSF ? hST : hSF;
    if (twistFlipPrun !== null) {
      const hTF = twistFlipPrun[twist * N_FLIP + flip];
      if (hTF > h1) h1 = hTF;
    }

    if (depth1 + h1 > maxDepth1) return false;

    if (h1 === 0 && depth1 === maxDepth1) {
      // Reconstruct edge permutation at G1 entry (only ~6-11 steps)
      scratchEp.set(view.startState.ep);
      for (let i = 0; i < depth1; i++) {
        const mvEp = MOVES[path[i]].ep;
        for (let e = 0; e < 12; e++) {
          tempEp[e] = scratchEp[mvEp[e]];
        }
        scratchEp.set(tempEp);
      }

      const ep = getEP(
        Object.assign(createSolvedState(), { ep: scratchEp }),
      );
      const sp = getSP(
        Object.assign(createSolvedState(), { ep: scratchEp }),
      );

      const hCP = cpSlicePrun[cp * N_SP + sp];
      const hEP = epSlicePrun[ep * N_SP + sp];
      const minH2 = hCP > hEP ? hCP : hEP;

      const maxAllowedD2 = stopOnFirst ? 18 : bestLen - 1 - depth1;
      if (minH2 > maxAllowedD2) return false;

      for (let maxD2 = minH2; maxD2 <= maxAllowedD2; maxD2++) {
        const found = searchPhase2(
          cp,
          ep,
          sp,
          0,
          maxD2,
          prevFace,
          depth1,
          nodeLimit,
        );
        if (found) {
          if (stopOnFirst) return true;
          break;
        }
        if (totalNodes >= nodeLimit) return false;
      }
      return bestLen <= targetPar;
    }

    const tBase = twist * 18;
    const fBase = flip * 18;
    const sBase = slice * 18;
    const cBase = cp * 18;

    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0;
      if (prevFace >= 0 && (f === prevFace || prevFace - f === 3)) continue;

      path[depth1] = m;
      const done = searchPhase1(
        view,
        twistMove[tBase + m],
        flipMove[fBase + m],
        sliceMove[sBase + m],
        cpMove18[cBase + m],
        depth1 + 1,
        maxDepth1,
        f,
        stopOnFirst,
        nodeLimit,
      );
      if (done) return true;
      if (totalNodes >= nodeLimit) return false;
    }

    return false;
  }

  let bestBaseMoves: number[] = [];

  function runViewSlice(view: ViewContext, sliceBudget: number, stopOnFirst: boolean): void {
    if (view.exhausted || sliceBudget <= 0) return;
    const sliceLimit = totalNodes + sliceBudget;

    while (totalNodes < sliceLimit && bestLen > targetPar) {
      const d1 = view.nextDepth1;
      if (!stopOnFirst && d1 >= bestLen) {
        view.exhausted = true;
        view.lowerBound = bestLen;
        break;
      }
      if (d1 > 14) {
        view.exhausted = true;
        break;
      }

      const prevBest = bestLen;
      searchPhase1(
        view,
        view.twist,
        view.flip,
        view.slice,
        view.cp,
        0,
        d1,
        -1,
        stopOnFirst,
        sliceLimit,
      );

      if (bestLen < prevBest) {
        bestBaseMoves = mapViewSolutionToBase(view, bestMoves);
      }

      if (stopOnFirst && bestBaseMoves.length > 0) {
        break;
      }

      if (totalNodes < sliceLimit) {
        view.nextDepth1 = d1 + 1;
        view.lowerBound = d1 + 1;
      }
    }
  }

  // Stage A: Guarantee at least 1 valid solution fast before anytime exploration
  for (let d1 = views[0].nextDepth1; d1 <= 14 && bestBaseMoves.length === 0; d1++) {
    for (let v = 0; v < 6 && bestBaseMoves.length === 0; v++) {
      const view = views[v];
      if (view.nextDepth1 <= d1) {
        runViewSlice(view, 250_000, true);
      }
    }
  }

  // Reset views cleanly for full 6-view anytime waves now that upper bound is locked
  const anytimeViews = buildViews(initialState);
  for (let v = 0; v < 6; v++) {
    const view = anytimeViews[v];
    const hST = sliceTwistPrun[view.slice * N_TWIST + view.twist];
    const hSF = sliceFlipPrun[view.slice * N_FLIP + view.flip];
    let h1 = hST > hSF ? hST : hSF;
    if (twistFlipPrun !== null) {
      const hTF = twistFlipPrun[view.twist * N_FLIP + view.flip];
      if (hTF > h1) h1 = hTF;
    }
    view.nextDepth1 = h1;
    view.lowerBound = h1;
  }

  // Stage B: 3-Wave Round-Robin across all 6 views with deterministic node budget
  const wave1PerView = Math.min(1_000_000, Math.floor((cubeNodeBudget - totalNodes) / 6));
  if (wave1PerView > 0 && bestLen > targetPar) {
    for (let v = 0; v < 6 && bestLen > targetPar; v++) {
      runViewSlice(anytimeViews[v], wave1PerView, false);
    }
  }

  const wave2PerView = Math.min(2_000_000, Math.floor((cubeNodeBudget - totalNodes) / 6));
  if (wave2PerView > 0 && bestLen > targetPar) {
    for (let v = 0; v < 6 && bestLen > targetPar; v++) {
      runViewSlice(anytimeViews[v], wave2PerView, false);
    }
  }

  // Wave 3: Distribute remaining cube budget evenly across non-exhausted views
  while (totalNodes < cubeNodeBudget && bestLen > targetPar) {
    let activeCount = 0;
    for (let v = 0; v < 6; v++) {
      if (!anytimeViews[v].exhausted && anytimeViews[v].lowerBound < bestLen) {
        activeCount++;
      }
    }
    if (activeCount === 0) break;

    const rem = cubeNodeBudget - totalNodes;
    const perActive = Math.max(50_000, Math.floor(rem / activeCount));
    for (let v = 0; v < 6 && totalNodes < cubeNodeBudget && bestLen > targetPar; v++) {
      const view = anytimeViews[v];
      if (!view.exhausted && view.lowerBound < bestLen) {
        runViewSlice(view, Math.min(perActive, cubeNodeBudget - totalNodes), false);
      }
    }
  }

  return {
    moves: bestBaseMoves,
    nodesUsed: totalNodes,
  };
}
