// solver.mjs — Rubik's Cube solver (Muse version, written from scratch).
// Kociemba two-phase IDA* with runtime-generated pruning tables.
// Conventions: facelet string order U,R,F,D,L,B (54 chars, Kociemba order).
// Move numbering: face*3 + power, face U=0 R=1 F=2 D=3 L=4 B=5,
// power 0 = 90 deg clockwise, 1 = 180 deg, 2 = 270 deg clockwise.
// Cubie model: cp[8] corner permutation, co[8] corner orientation (0..2),
// ep[12] edge permutation, eo[12] edge orientation (0..1).
// Corner indices: 0=URF 1=UFL 2=ULB 3=UBR 4=DFR 5=DLF 6=DBL 7=DRB.
// Edge indices: 0=UR 1=UF 2=UL 3=UB 4=DR 5=DF 6=DL 7=DB 8=FR 9=FL 10=BL 11=BR.

export const FACE_NAMES = 'URFDLB';
export const N_MOVE = 18;

// One 90-degree clockwise turn of each face, as cubie maps.
// For a face f, BASIC[f] = { cp, co, ep, eo } meaning: after the turn, the
// cubie now at position `to` came from position BASIC.cp[to], with the
// orientation twist BASIC.co[to] added (corners), and likewise for edges.
const BASIC = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

export function moveName(m) {
  const f = FACE_NAMES[(m / 3) | 0];
  const p = m % 3;
  return f + (p === 0 ? '' : p === 1 ? '2' : "'");
}

// Facelet indices, computed (not hand-transcribed): f(face, n) is the
// 0-based index of facelet n (1..9) of a face in the Kociemba net.
const _f = (face, n) => 9 * FACE_NAMES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [_f('U', 9), _f('R', 1), _f('F', 3)], [_f('U', 7), _f('F', 1), _f('L', 3)],
  [_f('U', 1), _f('L', 1), _f('B', 3)], [_f('U', 3), _f('B', 1), _f('R', 3)],
  [_f('D', 3), _f('F', 9), _f('R', 7)], [_f('D', 1), _f('L', 9), _f('F', 7)],
  [_f('D', 7), _f('B', 9), _f('L', 7)], [_f('D', 9), _f('R', 9), _f('B', 7)],
];
const EDGE_FACELET = [
  [_f('U', 6), _f('R', 2)], [_f('U', 8), _f('F', 2)], [_f('U', 4), _f('L', 2)], [_f('U', 2), _f('B', 2)],
  [_f('D', 6), _f('R', 8)], [_f('D', 2), _f('F', 8)], [_f('D', 4), _f('L', 8)], [_f('D', 8), _f('B', 8)],
  [_f('F', 6), _f('R', 4)], [_f('F', 4), _f('L', 6)], [_f('B', 6), _f('L', 4)], [_f('B', 4), _f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function parseMoves(text) {
  const out = [];
  for (const tok of String(text).trim().split(/\s+/)) {
    if (!tok) continue;
    const f = FACE_NAMES.indexOf(tok[0]);
    if (f < 0) throw new Error('bad move token ' + tok);
    const p = tok.length === 1 ? 0 : tok[1] === '2' ? 1 : tok[1] === "'" ? 2 : -1;
    if (p < 0) throw new Error('bad move token ' + tok);
    out.push(f * 3 + p);
  }
  return out;
}

export function invertMove(m) {
  const p = m % 3;
  return p === 1 ? m : (m / 3 | 0) * 3 + (2 - p);
}

export function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) out[i] = invertMove(moves[moves.length - 1 - i]);
  return out;
}

export class Cube {
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() {
    const c = new Cube();
    c.cp = this.cp.slice(); c.co = this.co.slice();
    c.ep = this.ep.slice(); c.eo = this.eo.slice();
    return c;
  }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  cornerMultiply(m) {
    const ncp = new Array(8), nco = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      ncp[to] = this.cp[from];
      nco[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = ncp; this.co = nco;
  }
  edgeMultiply(m) {
    const nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      nep[to] = this.ep[from];
      neo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = nep; this.eo = neo;
  }
  // Apply one move (0..17): face (m/3|0), (m%3)+1 quarter turns.
  turn(m) {
    const f = (m / 3) | 0, n = (m % 3) + 1;
    for (let i = 0; i < n; i++) {
      this.cornerMultiply(BASIC[f]);
      this.edgeMultiply(BASIC[f]);
    }
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  invert() {
    const c = new Cube();
    for (let i = 0; i < 8; i++) {
      c.cp[this.cp[i]] = i;
      c.co[this.cp[i]] = (3 - this.co[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      c.ep[this.ep[i]] = i;
      c.eo[this.ep[i]] = this.eo[i];
    }
    return c;
  }
  static fromFacelets(s) {
    if (s.length !== 54) throw new Error('facelet string must be 54 chars');
    const c = new Cube();
    for (let i = 0; i < 8; i++) {
      let ori = -1;
      for (let j = 0; j < 3; j++) {
        const col = s[CORNER_FACELET[i][j]];
        if (col === 'U' || col === 'D') { ori = j; break; }
      }
      if (ori < 0) throw new Error('bad corner at ' + i);
      const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      let cubie = -1;
      for (let j = 0; j < 8; j++) {
        if (CORNER_COLOR[j][1] === c1 && CORNER_COLOR[j][2] === c2) { cubie = j; break; }
      }
      if (cubie < 0) throw new Error('bad corner cubie at ' + i);
      c.cp[i] = cubie;
      c.co[i] = ori % 3;
    }
    for (let i = 0; i < 12; i++) {
      let cubie = -1, ori = 0;
      for (let j = 0; j < 12; j++) {
        if (s[EDGE_FACELET[i][0]] === EDGE_COLOR[j][0] && s[EDGE_FACELET[i][1]] === EDGE_COLOR[j][1]) { cubie = j; ori = 0; break; }
        if (s[EDGE_FACELET[i][0]] === EDGE_COLOR[j][1] && s[EDGE_FACELET[i][1]] === EDGE_COLOR[j][0]) { cubie = j; ori = 1; break; }
      }
      if (cubie < 0) throw new Error('bad edge at ' + i);
      c.ep[i] = cubie;
      c.eo[i] = ori;
    }
    return c;
  }
  toFacelets() {
    const facelet = new Array(54);
    for (let i = 0; i < 6; i++) facelet[9 * i + 4] = FACE_NAMES[i]; // centres never move
    for (let i = 0; i < 8; i++) {
      const cubie = this.cp[i], ori = this.co[i];
      for (let j = 0; j < 3; j++) {
        facelet[CORNER_FACELET[i][(j + ori) % 3]] = CORNER_COLOR[cubie][j];
      }
    }
    for (let i = 0; i < 12; i++) {
      const cubie = this.ep[i], ori = this.eo[i];
      facelet[EDGE_FACELET[i][ori]] = EDGE_COLOR[cubie][0];
      facelet[EDGE_FACELET[i][1 - ori]] = EDGE_COLOR[cubie][1];
    }
    return facelet.join('');
  }
}

// ---------------------------------------------------------------------------
// Whole-cube rotations (24 of them), for multi-view solving.
// A rotation is a 3x3 signed permutation matrix (det +1) acting on 3D
// positions. Facelet positions: +X=R, +Y=U, +Z=F.
// Face normals: U=(0,1,0) R=(1,0,0) F=(0,0,1) D=(0,-1,0) L=(-1,0,0) B=(0,0,-1).
// Facelet (face, r, c) position: U: (c-1, 1, r-1); D: (c-1, -1, 1-r);
// F: (c-1, 1-r, 1); B: (1-c, 1-r, -1); R: (1, 1-r, 1-c); L: (-1, 1-r, c-1).

const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];

function faceletPos(face, r, c) {
  switch (face) {
    case 0: return [c - 1, 1, r - 1];
    case 1: return [1, 1 - r, 1 - c];
    case 2: return [c - 1, 1 - r, 1];
    case 3: return [c - 1, -1, 1 - r];
    case 4: return [-1, 1 - r, c - 1];
    default: return [1 - c, 1 - r, -1];
  }
}

function faceletFromPos(face, x, y, z) {
  switch (face) {
    case 0: return [z + 1, x + 1];
    case 1: return [1 - y, 1 - z];
    case 2: return [1 - y, x + 1];
    case 3: return [1 - z, x + 1];
    case 4: return [1 - y, z + 1];
    default: return [1 - y, 1 - x];
  }
}

function matMul(a, b) {
  const out = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  }
  return out;
}
function matVec(m, v) {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
          m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
          m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}
function matKey(m) { return m.join(','); }

// Generators: 90-degree rotations about X, Y, Z axes.
const ROT_X = [1, 0, 0, 0, 0, -1, 0, 1, 0]; // Y->Z, Z->-Y
const ROT_Y = [0, 0, 1, 0, 1, 0, -1, 0, 0]; // Z->X, X->-Z
const ROT_Z = [0, -1, 0, 1, 0, 0, 0, 0, 1]; // X->Y, Y->-X

export function allRotations() {
  const seen = new Map();
  const list = [];
  const queue = [[1, 0, 0, 0, 1, 0, 0, 0, 1]];
  seen.set(matKey(queue[0]), true);
  while (queue.length) {
    const m = queue.shift();
    list.push(m);
    for (const g of [ROT_X, ROT_Y, ROT_Z]) {
      const n = matMul(g, m);
      const k = matKey(n);
      if (!seen.has(k)) { seen.set(k, true); queue.push(n); }
    }
  }
  if (list.length !== 24) throw new Error('rotation generation failed: ' + list.length);
  return list;
}

// For a rotation matrix, compute:
// - faceletPerm[j] = i: the rotated cube's facelet at position j holds the
//   original cube's facelet from position i (facelet i moves to position j).
// - faceMap[g] = the original face that the rotated frame's face g came from
//   (so a move on face g in the rotated frame is a move on face faceMap[g]
//   in the original frame).
export function rotationMaps(mat) {
  const faceletPerm = new Array(54);
  const faceMap = new Array(6);
  for (let face = 0; face < 6; face++) {
    const n2 = matVec(mat, FACE_NORMAL[face]);
    let toFace = -1;
    for (let g = 0; g < 6; g++) {
      if (FACE_NORMAL[g][0] === n2[0] && FACE_NORMAL[g][1] === n2[1] && FACE_NORMAL[g][2] === n2[2]) { toFace = g; break; }
    }
    faceMap[toFace] = face;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const p = matVec(mat, faceletPos(face, r, c));
      const [r2, c2] = faceletFromPos(toFace, p[0], p[1], p[2]);
      faceletPerm[toFace * 9 + r2 * 3 + c2] = face * 9 + r * 3 + c;
    }
  }
  return { faceletPerm, faceMap };
}

export function rotateFacelets(s, faceletPerm) {
  const out = new Array(54);
  for (let j = 0; j < 54; j++) out[j] = s[faceletPerm[j]];
  return out.join('');
}

// Relabel the colours of a facelet string so the centres are canonical again.
// A rotated cube's string has permuted centres (e.g. 'R' at the U centre),
// which fromFacelets rejects (it keys the twist on the U/D *letters*, so a
// permuted-centre string parses to a self-consistent but INVALID cubie state
// — wrong corner/edge parity). The relabeling renames colour c to the face
// that now sits at the position whose centre holds c, i.e. the face that
// rotated to position g is renamed to g, so the parsed cubie state is the
// rotated state expressed in the canonical colour scheme. (v3 §4#1: the
// centre trap.)
export function relabelFacelets(s) {
  const sigma = {};
  for (let g = 0; g < 6; g++) sigma[s[9 * g + 4]] = FACE_NAMES[g];
  return [...s].map((ch) => sigma[ch]).join('');
}

// Rotate a facelet string by a rotation's facelet permutation, then relabel
// colours so the result parses as a canonical cube.
export function rotateAndRelabel(s, faceletPerm) {
  return relabelFacelets(rotateFacelets(s, faceletPerm));
}

export function mapMovesThroughRotation(moves, faceMap) {
  return moves.map((m) => faceMap[(m / 3) | 0] * 3 + (m % 3));
}

// ---------------------------------------------------------------------------
// Coordinates + tables (runtime-generated).
// Binomial coefficients C(n,k) for n <= 12.
const CNK = (() => {
  const t = [];
  for (let n = 0; n <= 12; n++) {
    t[n] = [];
    for (let k = 0; k <= 12; k++) {
      if (k === 0 || k === n) t[n][k] = 1;
      else if (k > n) t[n][k] = 0;
      else t[n][k] = t[n - 1][k - 1] + t[n - 1][k];
    }
  }
  return t;
})();
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// Permutation coordinate over a subset of cubies.
// tracked: cubie ids (e.g. [8,9,10,11] slice edges, [0,1,2,3,4,5] corners).
// n: total positions (8 corners / 12 edges).
// fromEnd: combination counted from the end of the position list (used for
// FRtoBR so that index 0 means "slice edges sit in the slice positions").
// Encoding: index = comb * k! + perm, comb in [0, C(n,k)), perm in [0, k!).
// Scratch buffers reused by get()/set() (single-threaded table building;
// avoids an allocation per coordinate access in the hot build loops).
const _pos = new Array(6);
const _used = new Array(6);

class PermCoord {
  // tableSize: the move table is built over this many states. For most
  // coordinates it is the full combinatorial size; URtoDF is the exception:
  // its full size is C(12,6)*720 = 665280, but only the 20160 states with
  // the six edges inside the eight non-slice positions ever occur in phase 2
  // (the only place the table is read), so the table is built over 20160.
  constructor(tracked, n, fromEnd = false, tableSize = null) {
    this.tracked = tracked;
    this.k = tracked.length;
    this.n = n;
    this.fromEnd = fromEnd;
    this.size = tableSize !== null ? tableSize : CNK[n][this.k] * FACT[this.k];
    this.isTracked = new Array(n).fill(false);
    for (const t of tracked) this.isTracked[t] = true;
  }
  get(arr) {
    const k = this.k;
    let cnt = 0;
    for (let i = 0; i < this.n; i++) {
      if (arr[i] >= 0 && this.isTracked[arr[i]]) { _pos[cnt] = i; _used[cnt] = arr[i]; cnt++; }
    }
    if (cnt !== k) return -1;
    let a = 0;
    for (let j = 0; j < k; j++) {
      const p = this.fromEnd ? this.n - 1 - _pos[k - 1 - j] : _pos[j];
      a += CNK[p][j + 1];
    }
    let b = 0;
    for (let j = 0; j < k; j++) {
      let c = 0;
      for (let t = j + 1; t < k; t++) if (_used[t] < _used[j]) c++;
      b = b * (k - j) + c;
    }
    return a * FACT[k] + b;
  }
  // Decode index into (positions, values) and write into arr (others -1).
  set(arr, index) {
    const k = this.k, n = this.n;
    let a = (index / FACT[k]) | 0, b = index % FACT[k];
    for (let i = 0; i < n; i++) arr[i] = -1;
    // positions from combination index (greedy from the top)
    let rem = a;
    for (let j = k - 1; j >= 0; j--) {
      let p = n - 1;
      while (p >= 0 && CNK[p][j + 1] > rem) p--;
      _pos[j] = p;
      rem -= CNK[p][j + 1];
    }
    // permutation from factorial number system (no splice: pick q-th unused)
    for (let j = 0; j < k; j++) _used[j] = false;
    for (let j = 0; j < k; j++) {
      const f = FACT[k - 1 - j];
      const q = (b / f) | 0;
      b -= q * f;
      let seen = -1, pick = -1;
      for (let t = 0; t < k; t++) {
        if (!_used[t]) { seen++; if (seen === q) { pick = t; break; } }
      }
      _used[pick] = true;
      const p = this.fromEnd ? n - 1 - _pos[k - 1 - j] : _pos[j];
      arr[p] = this.tracked[pick];
    }
  }
}

const COORD = {
  twist: {
    size: 2187,
    get(c) { let v = 0; for (let i = 6; i >= 0; i--) v = v * 3 + c.co[i]; return v; },
    set(c, v) {
      let s = 0;
      for (let i = 0; i < 7; i++) { c.co[i] = v % 3; s += c.co[i]; v = (v / 3) | 0; }
      c.co[7] = (3 - (s % 3)) % 3;
    },
  },
  flip: {
    size: 2048,
    get(c) { let v = 0; for (let i = 10; i >= 0; i--) v = v * 2 + c.eo[i]; return v; },
    set(c, v) {
      let s = 0;
      for (let i = 0; i < 11; i++) { c.eo[i] = v % 2; s += c.eo[i]; v = (v / 2) | 0; }
      c.eo[11] = s % 2;
    },
  },
  frtobr: new PermCoord([8, 9, 10, 11], 12, true),   // 11880, slice = /24
  urftodlf: new PermCoord([0, 1, 2, 3, 4, 5], 8),     // 20160
  urtodf: new PermCoord([0, 1, 2, 3, 4, 5], 12, false, 20160), // phase-2 only
  urtoul: new PermCoord([0, 1, 2], 12),               // 1320
  ubtodf: new PermCoord([3, 4, 5], 12),               // 1320
};

export const N_SLICE = 495;      // C(12,4)
export const N_SLICE2 = 24;      // 4! slice-edge permutation
export const N_TWIST = 2187;
export const N_FLIP = 2048;
export const N_URFtoDLF = 20160;
export const N_URtoDF = 20160;
export const N_URtoUL = 1320;
export const N_UBtoDF = 1320;
export const N_FRtoBR = 11880;

export const MOVES2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U,D,R2,F2,L2,B2

// Quarter turns flip corner parity (a 4-cycle is an odd permutation);
// half turns do not.
const PARITY_MOVE = [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1].map(
  (v, m) => (m % 3 === 1 ? 0 : 1)
);

const T = {
  twist: null, flip: null, frtobr: null, urftodlf: null, urtodf: null,
  urtoul: null, ubtodf: null, merge: null,
  sliceFlip: null, sliceTwist: null, twistFlip: null, sliceURFtoDLFParity: null, sliceURtoDFParity: null,
};
let tablesReady = false;

// Move table for a permutation coordinate (PermCoord). Written with direct
// method calls and no per-iteration dispatch: the generic version was ~36x
// slower here (V8 could not optimize the megamorphic call sites).
function moveTablePerm(coord, isCorner) {
  const table = new Uint16Array(coord.size * 18);
  const cube = new Cube();
  if (isCorner) {
    for (let i = 0; i < coord.size; i++) {
      coord.set(cube.cp, i);
      for (let j = 0; j < 6; j++) {
        for (let k = 0; k < 3; k++) {
          cube.cornerMultiply(BASIC[j]);
          table[i * 18 + j * 3 + k] = coord.get(cube.cp);
        }
        cube.cornerMultiply(BASIC[j]);
      }
    }
  } else {
    for (let i = 0; i < coord.size; i++) {
      coord.set(cube.ep, i);
      for (let j = 0; j < 6; j++) {
        for (let k = 0; k < 3; k++) {
          cube.edgeMultiply(BASIC[j]);
          table[i * 18 + j * 3 + k] = coord.get(cube.ep);
        }
        cube.edgeMultiply(BASIC[j]);
      }
    }
  }
  return table;
}

// Move table for an orientation coordinate (twist/flip): set/get take the cube.
function moveTableOri(coord, isCorner) {
  const table = new Uint16Array(coord.size * 18);
  const cube = new Cube();
  for (let i = 0; i < coord.size; i++) {
    coord.set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        if (isCorner) cube.cornerMultiply(BASIC[j]); else cube.edgeMultiply(BASIC[j]);
        table[i * 18 + j * 3 + k] = coord.get(cube);
      }
      if (isCorner) cube.cornerMultiply(BASIC[j]); else cube.edgeMultiply(BASIC[j]);
    }
  }
  return table;
}

function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let frontier = [0], depth = 0, done = 1;
  while (done < size) {
    const nextFrontier = [];
    for (const i of frontier) {
      for (const m of moves) {
        const j = next(i, m);
        if (j >= 0 && j < size && table[j] === 255) {
          table[j] = depth + 1; done++; nextFrontier.push(j);
        }
      }
    }
    frontier = nextFrontier;
    depth++;
    if (depth > 40 || frontier.length === 0) throw new Error('pruning BFS stalled at depth ' + depth);
  }
  return { table, max: depth };
}

export function initTables() {
  if (tablesReady) return;
  T.twist = moveTableOri(COORD.twist, true);
  T.flip = moveTableOri(COORD.flip, false);
  T.frtobr = moveTablePerm(COORD.frtobr, false);
  T.urftodlf = moveTablePerm(COORD.urftodlf, true);
  T.urtodf = moveTablePerm(COORD.urtodf, false);
  T.urtoul = moveTablePerm(COORD.urtoul, false);
  T.ubtodf = moveTablePerm(COORD.ubtodf, false);
  // merge: URtoUL (336) x UBtoDF (336) -> URtoDF
  T.merge = new Uint16Array(336 * 336);
  {
    const a = new Cube(), b = new Cube();
    for (let x = 0; x < 336; x++) {
      COORD.urtoul.set(a.ep, x);
      for (let y = 0; y < 336; y++) {
        COORD.ubtodf.set(b.ep, y);
        for (let i = 0; i < 8; i++) {
          if (a.ep[i] !== -1) {
            if (b.ep[i] !== -1) b.ep[i] = -1; // conflict: unreachable from real cubes
            else b.ep[i] = a.ep[i];
          }
        }
        T.merge[x * 336 + y] = COORD.urtodf.get(b.ep);
        // restore b.ep for next y
        for (let i = 0; i < 12; i++) b.ep[i] = -1;
      }
    }
  }
  const ALL18 = Array.from({ length: 18 }, (_, i) => i);
  T.sliceFlip = pruningTable(N_FLIP * N_SLICE, ALL18, (i, m) => {
    const flip = (i / N_SLICE) | 0, slice = i % N_SLICE;
    return T.flip[flip * 18 + m] * N_SLICE + ((T.frtobr[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceTwist = pruningTable(N_TWIST * N_SLICE, ALL18, (i, m) => {
    const twist = (i / N_SLICE) | 0, slice = i % N_SLICE;
    return T.twist[twist * 18 + m] * N_SLICE + ((T.frtobr[slice * 24 * 18 + m] / 24) | 0);
  });
  // twistFlip (2187x2048): phase-1 heuristic on (twist, flip) alone. v3 probe D:
  // it beats max(sliceTwist, sliceFlip) on 26.7% of states (+0.293/state), so
  // it prunes phase 1 further; whether that buys moves at a fixed node budget
  // is an empirical A/B (M5 gate), toggled by USE_TWISTFLIP in phase1.
  T.twistFlip = pruningTable(N_TWIST * N_FLIP, ALL18, (i, m) => {
    const twist = (i / N_FLIP) | 0, flip = i % N_FLIP;
    return T.twist[twist * 18 + m] * N_FLIP + T.flip[flip * 18 + m];
  });
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * 2, MOVES2, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % N_SLICE2, c = ((i / 2 / N_SLICE2) | 0);
    return (T.urftodlf[c * 18 + m] * N_SLICE2 + T.frtobr[slice * 18 + m]) * 2 + (parity ^ PARITY_MOVE[m]);
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * 2, MOVES2, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % N_SLICE2, c = ((i / 2 / N_SLICE2) | 0);
    return (T.urtodf[c * 18 + m] * N_SLICE2 + T.frtobr[slice * 18 + m]) * 2 + (parity ^ PARITY_MOVE[m]);
  });
  tablesReady = true;
}

export function tableStats() {
  return {
    sliceFlipMax: T.sliceFlip.max, sliceTwistMax: T.sliceTwist.max,
    twistFlipMax: T.twistFlip.max,
    sliceURFtoDLFParityMax: T.sliceURFtoDLFParity.max,
    sliceURtoDFParityMax: T.sliceURtoDFParity.max,
  };
}

// A/B flag for the twistFlip phase-1 heuristic (M5). true = h1 includes
// twistFlip; false = h1 is max(sliceFlip, sliceTwist) only.
export const USE_TWISTFLIP = true;

// Corner permutation parity (0 even, 1 odd) of a cube.
export function cornerParity(cube) {
  let inv = 0;
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (cube.cp[i] > cube.cp[j]) inv++;
  return inv % 2;
}

// ---------------------------------------------------------------------------
// Search: two-phase IDA*, anytime (keeps the best solution found within a
// deterministic node budget; never reads the clock).
// Move restrictions (cubejs NEXT1/NEXT2): after a move on face f, the next
// move may not repeat f, and may not use the opposite face of f when that
// face has the lower index (opposite faces commute, so only one order of
// each commuting pair is explored). This also makes boundary-move
// cancellation patterns impossible in generated sequences (verified: the
// canonicalizer below is a no-op safety scan, ROI 0).

const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
    }
  }
  return out;
});
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)));
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Anytime two-phase search of ONE cube in ONE orientation.
// opts: maxLength, nodeLimit, first (stop at first solution), initialBest.
// Returns { moves (array or null), nodes, stopped }.
export function searchOrientation(cube, { maxLength = 22, nodeLimit = Infinity, first = false, initialBest = null } = {}) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.frtobr.get(cube.ep);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.urftodlf.get(cube.cp);
  const urtoul0 = COORD.urtoul.get(cube.ep);
  const ubtodf0 = COORD.ubtodf.get(cube.ep);

  const path = new Int8Array(64);
  let best = initialBest ? initialBest.slice() : null;
  let bestLen = best ? best.length : maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(
      T.sliceURtoDFParity.table[(N_SLICE2 * urtodf + frtobr) * 2 + parity],
      T.sliceURFtoDLFParity.table[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodeLimit) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1,
        T.urtodf[urtodf * 18 + m], T.urftodlf[urftodlf * 18 + m],
        T.frtobr[frtobr * 18 + m], parity ^ PARITY_MOVE[m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0, frtobr = frtobr0, parity = parity0;
    let urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.urftodlf[urftodlf * 18 + m];
      frtobr = T.frtobr[frtobr * 18 + m];
      parity ^= PARITY_MOVE[m];
      urtoul = T.urtoul[urtoul * 18 + m];
      ubtodf = T.ubtodf[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodeLimit) { stop = true; return; }
    // Phase-1 heuristic with short-circuit: twistFlip is looked up only when
    // the first two tables do not already prune (or prove solved) the node.
    // This keeps the per-node cost near the 2-table version while retaining
    // twistFlip's extra pruning (it beats max(sliceFlip, sliceTwist) on
    // 26.7% of states, v3 probe D).
    let h = T.sliceFlip.table[N_SLICE * flip + slice];
    const hT = T.sliceTwist.table[N_SLICE * twist + slice];
    if (hT > h) h = hT;
    if (togo === 0) {
      if (h === 0 && (!USE_TWISTFLIP || T.twistFlip.table[N_FLIP * twist + flip] === 0) && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (h > togo) return;
    if (USE_TWISTFLIP && T.twistFlip.table[N_FLIP * twist + flip] > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1,
        T.flip[flip * 18 + m], T.twist[twist * 18 + m],
        (T.frtobr[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeLimit), stopped: stop };
}

// ---------------------------------------------------------------------------
// Multi-view solving.
// The phase-1 subgroup G1 = <U,D,R2,F2,L2,B2> has exactly 3 conjugates
// (one per axis: U/D, R/L, F/B); rotations about the U/D axis preserve G1,
// so 24 rotations collapse to 3 axes. Solving the inverse cube is a
// genuinely different search, giving 6 views total.
const VIEWS = (() => {
  const views = [];
  for (const mat of allRotations()) {
    const { faceletPerm, faceMap } = rotationMaps(mat);
    if (faceMap[0] === 0 || faceMap[0] === 1 || faceMap[0] === 2) {
      if (!views.some((v) => v.faceMap[0] === faceMap[0])) views.push({ faceletPerm, faceMap });
    }
  }
  if (views.length !== 3) throw new Error('expected 3 axis views, got ' + views.length);
  return views;
})();

// Solve one view (axis rotation + optional inverse), map the moves back to
// the original frame. The view cube is the rotated cube with colours
// relabeled so its centres are canonical (see relabelFacelets); the move
// mapping back is faceMap[g] (the original face now at position g), same
// power. Returns { moves, nodes } (moves null if none found).
function solveView(cube, view, inverse, opts) {
  const facelets = rotateAndRelabel(cube.toFacelets(), view.faceletPerm);
  let vcube = Cube.fromFacelets(facelets);
  if (inverse) vcube = vcube.invert();
  const r = searchOrientation(vcube, opts);
  if (!r.moves) return { moves: null, nodes: r.nodes };
  let moves = r.moves;
  if (inverse) moves = invertMoves(moves);
  moves = mapMovesThroughRotation(moves, view.faceMap);
  return { moves, nodes: r.nodes };
}

// Algebraic simplifier (safety scan; the move restrictions make these
// patterns unreachable in generated sequences, so this is normally a no-op):
// - adjacent same-face moves merge (U U -> U2, U U' -> cancel, ...)
// - X a X' -> a for commuting opposite faces (U D U' -> D)
export function canonicalize(moves) {
  const out = [];
  const opp = (f) => (f + 3) % 6;
  const push = (m) => {
    // merge with previous if same face
    if (out.length > 0) {
      const prev = out[out.length - 1];
      if ((prev / 3 | 0) === (m / 3 | 0)) {
        const q = ((prev % 3) + 1) + ((m % 3) + 1); // quarter turns, 2..6
        out.pop();
        const r = q % 4;
        if (r !== 0) out.push(((m / 3) | 0) * 3 + (r - 1));
        return;
      }
      // X a X' -> a : previous two are X, a and new move is X'
      if (out.length > 1) {
        const x = out[out.length - 2], a = out[out.length - 1];
        const fx = (x / 3) | 0, fa = (a / 3) | 0, fm = (m / 3) | 0;
        if (fx === fm && fa === opp(fx) && (m % 3) === (2 - (x % 3))) {
          out.splice(out.length - 2, 1); // drop X, keep a
          return;
        }
      }
    }
    out.push(m);
  };
  for (const m of moves) push(m);
  return out;
}

// Verify a move sequence solves the cube (defense against mapping bugs).
export function verifySolution(cube, moves) {
  const c = cube.clone();
  c.apply(moves);
  return c.isSolved();
}

// Solve one cube with the wave schedule (v3 §5).
// pool: { remaining, cubesLeft } — shared node budget with 100% rollover.
// Per-cube soft cap 35M; TOTAL_NODE_CAP 320M. Returns { moves, nodes }.
export function solveCube(cube, pool) {
  const totalNodes = { n: 0 };
  let best = null;
  const note = (r) => {
    totalNodes.n += r.nodes;
    if (r.moves && (!best || r.moves.length < best.length)) best = r.moves;
  };
  const perCube = Math.min(35_000_000, Math.floor(pool.remaining / pool.cubesLeft));
  const budgetLeft = () => perCube - totalNodes.n;
  const viewList = [];
  for (const v of VIEWS) { viewList.push([v, false]); viewList.push([v, true]); }
  // Phase A (MANDATORY, v3 §5 M3): guarantee an answer. Round-robin across
  // the 6 views in small slices (2M/view, cap 12M total) until the first
  // solution is found; 2M/view is measured to answer all 10 practice cubes.
  for (const [v, inv] of viewList) {
    if (best || budgetLeft() <= 0) break;
    const r = solveView(cube, v, inv, { maxLength: 22, nodeLimit: Math.min(2_000_000, budgetLeft()), first: true });
    note(r);
  }
  if (!best) {
    // Extremely defensive fallback: longer maxLength, bigger cap.
    const a2 = solveView(cube, VIEWS[0], false, { maxLength: 24, nodeLimit: 20_000_000, first: true });
    note(a2);
  }
  if (!best) throw new Error('no solution found in Phase A');
  // Phase B: one continuous anytime search per view (v3 §5 M5). A single call
  // per view with a 5M cap (6x5M = 30M/cube anchor) — restarting the search
  // across waves re-explores shallow phase-1 depths and wastes the budget,
  // which is why the 3-wave schedule stalled at the 6M/cube score despite a
  // 32M/cube budget. The remaining budget is shared evenly over the views
  // not yet tried, so a view that finishes early frees budget for the rest.
  for (let vi = 0; vi < viewList.length; vi++) {
    if (best.length <= 16 || budgetLeft() <= 0) break;
    const [v, inv] = viewList[vi];
    const viewsRemaining = viewList.length - vi;
    const cap = Math.min(5_000_000, Math.floor(budgetLeft() / viewsRemaining));
    if (cap <= 0) break;
    const r = solveView(cube, v, inv, { maxLength: 22, nodeLimit: cap, initialBest: best });
    note(r);
  }
  // Remainder pass: if budget is left (a view finished early), spend it in
  // a second pass over the views, split evenly.
  if (budgetLeft() > 0 && best.length > 16) {
    const perView = Math.floor(budgetLeft() / 6);
    for (const [v, inv] of viewList) {
      if (best.length <= 16 || budgetLeft() <= 0) break;
      const r = solveView(cube, v, inv, { maxLength: 22, nodeLimit: Math.min(perView, budgetLeft()), initialBest: best });
      note(r);
    }
  }
  pool.remaining -= totalNodes.n;
  pool.cubesLeft -= 1;
  let moves = canonicalize(best);
  if (!verifySolution(cube, moves)) {
    // Canonicalizer must never break a solution; fall back to the raw best.
    moves = best;
    if (!verifySolution(cube, moves)) throw new Error('solution does not solve the cube');
  }
  return { moves, nodes: totalNodes.n };
}

export const TOTAL_NODE_CAP = 320_000_000;
