/*
 * 배틀 리버스 규칙 + AI 엔진.
 * 브라우저(window.BR), 웹 워커(self.BR), Node(require) 어디서나 같은 코드로 동작합니다.
 *
 * 판: 길이 64 배열. 0 빈칸, 1 선공(단풍), 2 후공(꿀곰), 3 막힌 칸
 * 승패는 돌 개수가 아니라 HP로 정합니다. 돌을 뒤집은 만큼 상대 HP가 깎입니다.
 */
(function (root) {
  'use strict';

  const EMPTY = 0, RED = 1, GOLD = 2, HOLE = 3;
  const MAX_HP = 10000, HOLES = 5;
  const START = [[27, RED], [28, GOLD], [35, GOLD], [36, RED]];

  // 한 수에 뒤집은 개수별 데미지. 8개부터는 개당 140.
  const DAMAGE = [0, 100, 210, 330, 500, 680, 800, 980];
  const damage = n => (n < 8 ? DAMAGE[n] : n * 140);
  const DMG = Array.from({ length: 25 }, (_, n) => damage(n));

  // ---------- 규칙 ----------

  // 칸마다 8방향으로 뻗는 칸 목록. 막힌 칸과 판 끝에서 끊깁니다.
  function buildRays(cells) {
    const rays = [];
    for (let s = 0; s < 64; s++) {
      const list = [];
      if (cells[s] !== HOLE) {
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const ray = [];
          let x = (s & 7) + dx, y = (s >> 3) + dy;
          while (x >= 0 && x < 8 && y >= 0 && y < 8 && cells[y * 8 + x] !== HOLE) {
            ray.push(y * 8 + x);
            x += dx; y += dy;
          }
          if (ray.length >= 2) list.push(Int8Array.from(ray));
        }
      }
      rays.push(list);
    }
    return rays;
  }

  function flipsAt(cells, rays, s, side) {
    const out = [];
    if (cells[s] !== EMPTY) return out;
    const opp = 3 - side;
    for (const ray of rays[s]) {
      let i = 0;
      while (i < ray.length && cells[ray[i]] === opp) i++;
      if (i > 0 && i < ray.length && cells[ray[i]] === side)
        for (let k = 0; k < i; k++) out.push(ray[k]);
    }
    return out;
  }

  function legalMoves(cells, side, rays) {
    rays = rays || buildRays(cells);
    const moves = [];
    for (let s = 0; s < 64; s++) {
      const flips = flipsAt(cells, rays, s, side);
      if (flips.length) moves.push({ s, flips });
    }
    return moves;
  }

  function newBoard(rand) {
    rand = rand || Math.random;
    for (;;) {
      const cells = new Array(64).fill(EMPTY);
      for (const [s, c] of START) cells[s] = c;
      const free = [];
      for (let s = 0; s < 64; s++) if (!cells[s]) free.push(s);
      for (let k = 0; k < HOLES; k++)
        cells[free.splice(Math.floor(rand() * free.length), 1)[0]] = HOLE;
      // 양쪽 모두 첫 수를 고를 여지가 있는 판만 씁니다.
      if (legalMoves(cells, RED).length >= 2 && legalMoves(cells, GOLD).length >= 2) return cells;
    }
  }

  // ---------- 탐색 ----------

  const WIN = 1000000, INF = 1e9;
  const NF = 11;           // 평가 항목 수
  const PHASES = 11;       // 남은 빈칸 5개 단위
  // [PHASES][NF] 가중치(HP 단위). 자가 대국 48,000판을 회귀 분석해 구했습니다.
  let WEIGHTS = [
    [-54.3, 40.2, 18.9, -5.1, -3.3, 25.3, 1.5, -22.6, 89.8, 53.5, 60.9],
    [-68.5, 60.2, 21.3, 13.2, -13.5, 87.1, 13.7, -38, 103.1, 38, 45.8],
    [-69.7, 59.2, 23.2, 19, -27.1, 164.6, 31.7, -52.7, 85.9, 32.4, 35.9],
    [-67.6, 48.1, 19.7, 22.2, -41.2, 241.7, 52, -64.1, 86.9, 31.4, 28.1],
    [-71.7, 40.3, 24.9, 22.8, -53.1, 316.1, 65.9, -71.6, 100.4, 60.2, 18.5],
    [-73.3, 36.6, 12.3, 17.6, -65.8, 395.6, 76.6, -92.2, 97.7, 62.7, 11.1],
    [-87.9, 26.7, -30.7, 14.5, -77, 475.6, 79.4, -118.1, 58.9, 53.6, 16.6],
    [-104.1, 15, -73.5, 7.2, -93.3, 547.8, 60.3, -127.7, 99.8, 79.2, 13.7],
    [-120.3, 10, -32.8, 5.6, -90.8, 550.1, -15, -121.9, 125.8, 131.6, 0.5],
    [-107.7, 3.9, -54, 5.2, -84.1, 535.2, -71.5, -118.8, 107.9, 127.9, 12.8],
    [-87.7, 9.2, -3.4, -12.9, -105.3, 403.3, -8.4, -105.5, 97.8, 139.3, -35.7],
  ];

  const TT_BITS = 19, TT_SIZE = 1 << TT_BITS;
  let ttKey, ttVal, ttInfo;
  const Z = new Int32Array(64 * 3), Z2 = new Int32Array(64 * 3);
  (function () {
    let x = 123456789;
    const r = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x | 0; };
    for (let i = 0; i < Z.length; i++) { Z[i] = r(); Z2[i] = r(); }
  })();

  function Searcher(cells, hpRed, hpGold) {
    this.b = Int8Array.from(cells);
    this.hp = [0, hpRed, hpGold];
    this.rays = buildRays(cells);
    this.nodes = 0;
    this.deadline = Infinity;
    this.stack = new Int8Array(64 * 24);
    this.sp = 0;
    this.f = new Float64Array(NF);
    this.empties = 0;
    this.h1 = 0; this.h2 = 0;

    // 지형 분석: 뒤집힐 수 있는 축이 0개인 칸은 한번 차지하면 영구히 내 것(모서리 효과).
    // 막힌 칸 때문에 판마다 이런 칸의 위치가 달라집니다.
    this.axes = new Int8Array(64);
    this.near = [];
    const ok = (x, y) => x >= 0 && x < 8 && y >= 0 && y < 8 && cells[y * 8 + x] !== HOLE;
    const D = [[1, 0], [0, 1], [1, 1], [1, -1]];
    for (let s = 0; s < 64; s++) {
      const x = s & 7, y = s >> 3, near = [];
      if (cells[s] !== HOLE) {
        for (const [dx, dy] of D) if (ok(x + dx, y + dy) && ok(x - dx, y - dy)) this.axes[s]++;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
          if ((dx || dy) && ok(x + dx, y + dy)) near.push((y + dy) * 8 + x + dx);
      }
      this.near.push(Int8Array.from(near));
    }
    this.anchorNear = this.near.map((n, s) => Array.from(n).filter(t => this.axes[t] === 0));
    // 좋은 자리부터 보도록 한 정적 순서
    this.order = [];
    for (let s = 0; s < 64; s++) if (cells[s] !== HOLE) this.order.push(s);
    const pri = s => (this.axes[s] === 0 ? -100 : this.axes[s] * 2 + this.anchorNear[s].length * 12);
    this.order.sort((a, c) => pri(a) - pri(c));
    for (let s = 0; s < 64; s++) {
      const c = cells[s];
      if (c === EMPTY) this.empties++;
      if (c === RED || c === GOLD) { this.h1 ^= Z[s * 3 + c]; this.h2 ^= Z2[s * 3 + c]; }
    }
    // HP가 바닥날 수 있는 국면에서만 HP를 해시에 넣어 KO를 정확히 구분합니다.
    this.ko = Math.min(hpRed, hpGold) < 5000;
  }

  const P = Searcher.prototype;

  // 돌을 놓고 뒤집은 개수를 돌려줍니다. 둘 수 없으면 0이고 판은 그대로입니다.
  P.play = function (s, side) {
    const b = this.b, opp = 3 - side, rays = this.rays[s], st = this.stack;
    const base = this.sp;
    for (let r = 0; r < rays.length; r++) {
      const ray = rays[r], n = ray.length;
      if (b[ray[0]] !== opp) continue;
      let i = 1;
      while (i < n && b[ray[i]] === opp) i++;
      if (i < n && b[ray[i]] === side) while (i--) st[this.sp++] = ray[i];
    }
    const cnt = this.sp - base;
    if (!cnt) return 0;
    for (let k = base; k < this.sp; k++) {
      const t = st[k];
      b[t] = side;
      this.h1 ^= Z[t * 3 + 1] ^ Z[t * 3 + 2];
      this.h2 ^= Z2[t * 3 + 1] ^ Z2[t * 3 + 2];
    }
    b[s] = side;
    this.h1 ^= Z[s * 3 + side]; this.h2 ^= Z2[s * 3 + side];
    this.empties--;
    this.hp[opp] -= DMG[cnt];
    return cnt;
  };

  P.undo = function (s, side, cnt) {
    const b = this.b, opp = 3 - side, st = this.stack;
    for (let k = 0; k < cnt; k++) {
      const t = st[--this.sp];
      b[t] = opp;
      this.h1 ^= Z[t * 3 + 1] ^ Z[t * 3 + 2];
      this.h2 ^= Z2[t * 3 + 1] ^ Z2[t * 3 + 2];
    }
    b[s] = EMPTY;
    this.h1 ^= Z[s * 3 + side]; this.h2 ^= Z2[s * 3 + side];
    this.empties++;
    this.hp[opp] += DMG[cnt];
  };

  P.count = function (s, side) {
    const b = this.b, opp = 3 - side, rays = this.rays[s];
    let c = 0;
    for (let r = 0; r < rays.length; r++) {
      const ray = rays[r], n = ray.length;
      if (b[ray[0]] !== opp) continue;
      let i = 1;
      while (i < n && b[ray[i]] === opp) i++;
      if (i < n && b[ray[i]] === side) c += i;
    }
    return c;
  };

  // side 관점 평가 항목. 모두 (나 - 상대).
  P.features = function (side) {
    const b = this.b, f = this.f, opp = 3 - side, order = this.order;
    f.fill(0);
    let bestM = 0, bestO = 0, sumM = 0, sumO = 0, mm = 0, mo = 0;
    for (let i = 0; i < order.length; i++) {
      const s = order[i], c = b[s];
      if (c === EMPTY) {
        const near = this.near[s];
        let m = false, o = false;
        for (let k = 0; k < near.length; k++) { const t = b[near[k]]; if (t === side) m = true; else if (t === opp) o = true; }
        const anchor = this.axes[s] === 0;
        if (o) {
          f[3]++;                       // 잠재 기동성
          const n = this.count(s, side);
          if (n) { mm++; sumM += DMG[n]; if (DMG[n] > bestM) bestM = DMG[n]; if (anchor) f[8]++; }
        }
        if (m) {
          f[3]--;
          const n = this.count(s, opp);
          if (n) { mo++; sumO += DMG[n]; if (DMG[n] > bestO) bestO = DMG[n]; if (anchor) f[9]--; }
        }
      } else {
        const sg = c === side ? 1 : -1, ax = this.axes[s];
        f[4] += sg;                     // 돌 수
        if (ax === 0) f[5] += sg;       // 영구 자리
        else if (ax === 1) f[6] += sg;  // 변
        const an = this.anchorNear[s];
        for (let k = 0; k < an.length; k++) if (b[an[k]] === EMPTY) f[7] += sg; // 빈 영구 자리 옆
      }
    }
    f[0] = 1;                           // 차례
    f[1] = mm - mo;                     // 기동성
    f[2] = (mm ? sumM / mm : 0) / 100 - (mo ? sumO / mo : 0) / 100;
    f[10] = (bestM - bestO) / 100;      // 최대 한 방
    return f;
  };

  P.evaluate = function (side) {
    const lead = this.hp[side] - this.hp[3 - side];
    const f = this.features(side), w = WEIGHTS[Math.min(PHASES - 1, (this.empties / 5) | 0)];
    let v = lead;
    for (let i = 0; i < NF; i++) v += w[i] * f[i];
    return Math.round(v);
  };

  P.final = function (side) {
    const d = this.hp[side] - this.hp[3 - side];
    return d > 0 ? WIN + d : d < 0 ? -WIN + d : 0;
  };

  P.search = function (side, depth, alpha, beta, passed) {
    if ((++this.nodes & 1023) === 0 && Date.now() > this.deadline) throw TIMEOUT;
    const opp = 3 - side;
    if (this.hp[side] <= 0) return -2 * WIN;
    if (this.empties === 0) return this.final(side);
    if (depth <= 0) return this.evaluate(side);

    let k1 = this.h1 ^ (side === 1 ? 0x5bd1e995 : 0), k2 = this.h2;
    // 같은 판이라도 HP 차가 다르면 값이 그만큼 다릅니다. 끝까지 읽는 탐색의 승패 판정을 위해 HP 차를 키에 넣습니다.
    const lead = this.hp[1] - this.hp[2];
    k2 ^= Math.imul(lead + 77, 0x9e3779b1);
    if (this.ko) k2 ^= Math.imul(this.hp[1] + 13, 0x85ebca6b);
    const slot = ((k1 ^ (k1 >>> 15)) >>> 0) & (TT_SIZE - 1);
    let ttMove = -1;
    if (ttKey[slot * 2] === k1 && ttKey[slot * 2 + 1] === k2) {
      const info = ttInfo[slot], d = info >> 9, flag = (info >> 7) & 3;
      ttMove = (info & 127) - 1;
      if (d >= depth && !passed) {
        const v = ttVal[slot];
        if (flag === 0 || (flag === 1 && v >= beta) || (flag === 2 && v <= alpha)) return v;
      }
    }

    // 수 생성. 깊을수록 상대 기동성까지 보고 정렬합니다.
    const b = this.b, order = this.order, mv = [], sc = [];
    for (let i = 0; i < order.length; i++) {
      const s = order[i];
      if (b[s] !== EMPTY) continue;
      const n = this.count(s, side);
      if (!n) continue;
      let v;
      if (s === ttMove) v = 1e6;
      else {
        v = (this.axes[s] === 0 ? 900 : 0) - this.anchorNear[s].length * 150 - i;
        if (depth >= 3) {
          const c = this.play(s, side);
          let m = 0;
          for (let j = 0; j < order.length; j++) {
            const t = order[j];
            if (b[t] === EMPTY && this.canPlay(t, opp)) m += 100;
          }
          this.undo(s, side, c);
          v += DMG[n] * 0.4 - m;
        } else v += DMG[n];
      }
      let k = mv.length;
      while (k > 0 && sc[k - 1] < v) { mv[k] = mv[k - 1]; sc[k] = sc[k - 1]; k--; }
      mv[k] = s; sc[k] = v;
    }
    if (!mv.length) {
      if (passed) return this.final(side);
      return -this.search(opp, depth, -beta, -alpha, true);
    }

    const a0 = alpha;
    let best = -INF, bm = -1;
    for (let i = 0; i < mv.length; i++) {
      const s = mv[i], c = this.play(s, side);
      let v;
      if (i === 0) v = -this.search(opp, depth - 1, -beta, -alpha, false);
      else {
        v = -this.search(opp, depth - 1, -alpha - 1, -alpha, false);
        if (v > alpha && v < beta) v = -this.search(opp, depth - 1, -beta, -alpha, false);
      }
      this.undo(s, side, c);
      if (v > best) { best = v; bm = s; if (v > alpha) { alpha = v; if (alpha >= beta) break; } }
    }
    ttKey[slot * 2] = k1; ttKey[slot * 2 + 1] = k2; ttVal[slot] = best;
    ttInfo[slot] = (depth << 9) | ((best >= beta ? 1 : best <= a0 ? 2 : 0) << 7) | (bm + 1);
    return best;
  };

  P.canPlay = function (s, side) {
    const b = this.b, opp = 3 - side, rays = this.rays[s];
    for (let r = 0; r < rays.length; r++) {
      const ray = rays[r], n = ray.length;
      if (b[ray[0]] !== opp) continue;
      let i = 1;
      while (i < n && b[ray[i]] === opp) i++;
      if (i < n && b[ray[i]] === side) return true;
    }
    return false;
  };

  const TIMEOUT = { timeout: true };

  // 루트의 모든 수에 점수를 매깁니다. exact가 true면 모든 수를 정확한 값으로 구합니다.
  P.root = function (side, depth, moves, exact) {
    const out = [];
    let alpha = -INF;
    for (const s of moves) {
      const c = this.play(s, side);
      let v;
      if (exact || !out.length) v = -this.search(3 - side, depth - 1, -INF, INF, false);
      else {
        v = -this.search(3 - side, depth - 1, -alpha - 1, -alpha, false);
        if (v > alpha) v = -this.search(3 - side, depth - 1, -INF, -alpha, false);
      }
      this.undo(s, side, c);
      if (v > alpha) alpha = v;
      out.push({ s, v });
    }
    // 안정 정렬이라 상한값만 아는 수는 최선수를 앞지르지 못합니다.
    return out.sort((a, c) => c.v - a.v);
  };

  function clearTT() {
    if (!ttKey) {
      ttKey = new Int32Array(TT_SIZE * 2); ttVal = new Int32Array(TT_SIZE); ttInfo = new Int32Array(TT_SIZE);
    } else { ttKey.fill(0); ttInfo.fill(0); }
  }

  // ---------- 난이도 ----------
  /*
   * blunder: 가장 나쁜 수를 일부러 두는 확률
   * random : 아무 데나 두는 확률
   * greedy : 눈앞의 데미지만 보는 확률 (초보가 흔히 하는 실수라 오히려 약합니다)
   * depth  : 미리 읽는 수, noise: 평가 흔들림(HP 단위)
   * stat   : 전체 승률 집계 이름. 난이도를 크게 바꾸면 이전 기록과 섞이지 않게 새 이름을 씁니다
   * solve  : 남은 빈칸이 이 값 이하이면 끝까지 계산, time: 수당 생각 시간 상한(ms)
   */
  const LEVELS = [
    { id: 'veryeasy', name: 'Very Easy', blunder: 0.4, random: 0.4, greedy: 0.2, depth: 1, noise: 600, solve: 0, time: 500 },
    { id: 'easy', name: 'Easy', blunder: 0, random: 0.35, greedy: 0.25, depth: 1, noise: 500, solve: 0, time: 500 },
    { id: 'medium', name: 'Medium', blunder: 0, random: 0, greedy: 0.15, depth: 2, noise: 220, solve: 0, time: 500 },
    { id: 'hard', stat: 'hard-v3', name: 'Hard', blunder: 0, random: 0, greedy: 0, depth: 2, noise: 220, solve: 6, time: 1200 },
    { id: 'veryhard', stat: 'veryhard-v2', name: 'Very Hard', blunder: 0, random: 0, greedy: 0, depth: 3, noise: 190, solve: 8, time: 1200 },
  ];

  function chooseMove(state, level, opt) {
    opt = opt || {};
    const rand = opt.rand || Math.random;
    const L = typeof level === 'object' ? level : LEVELS[level];
    const { cells, side, hp } = state;
    const legal = legalMoves(cells, side);
    if (!legal.length) return null;
    if (legal.length === 1) return { s: legal[0].s, depth: 0 };

    let r = rand();
    const blunder = r < L.blunder;
    r -= L.blunder;
    if (!blunder && r < L.random) return { s: legal[Math.floor(rand() * legal.length)].s, depth: 0 };
    if (!blunder && r < L.random + L.greedy) {
      const top = Math.max(...legal.map(m => m.flips.length));
      const pick = legal.filter(m => m.flips.length === top);
      return { s: pick[Math.floor(rand() * pick.length)].s, depth: 0 };
    }

    clearTT();
    const S = new Searcher(cells, hp[1], hp[2]);
    const byOrder = S.order.filter(s => legal.some(m => m.s === s));

    if (L.noise && S.empties > L.solve) {
      const res = S.root(side, L.depth, byOrder, true);
      if (blunder) return { s: res[res.length - 1].s, depth: L.depth };
      for (const m of res) m.v += (rand() + rand() - 1) * L.noise;
      res.sort((a, c) => c.v - a.v);
      return { s: res[0].s, depth: L.depth };
    }

    S.deadline = Date.now() + (opt.time || L.time);
    let best = byOrder[0], done = 0, value = 0, moves = byOrder;
    const run = d => {
      const res = S.root(side, d, moves, false);
      best = res[0].s; value = res[0].v; moves = res.map(m => m.s); done = d;
    };
    try {
      const n = S.empties, full = n <= L.solve;
      const cap = Math.min(L.depth, n);
      for (let d = 1; d <= cap; d++) {
        run(d);
        if (Math.abs(value) >= WIN) break;
        if (full && L.depth < n && d >= Math.min(5, cap)) break;
      }
      if (full && done < n && Math.abs(value) < WIN) run(n);
    } catch (e) { if (e !== TIMEOUT) throw e; }
    return { s: best, depth: done, value, nodes: S.nodes };
  }

  const api = {
    EMPTY, RED, GOLD, HOLE, MAX_HP, LEVELS, NF, PHASES,
    damage, buildRays, flipsAt, legalMoves, newBoard, chooseMove, Searcher,
    setWeights: w => { WEIGHTS = w; }, getWeights: () => WEIGHTS, clearTT,
  };
  root.BR = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
