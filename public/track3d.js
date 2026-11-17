// N1TRO 서킷 (3D): 구간마다 커브와 높이를 정하고, 그걸 적분해 실제 좌표(미터)로 된 중심선을 만든다.
(() => {
  const N1 = (globalThis.N1 = globalThis.N1 || {});
  const W = 7;            // 도로 반폭 (m)
  const KERB = 1.4;       // 연석 폭
  const WALL = 19;        // 중심선에서 방호벽까지
  const PIT_WALL = 8.8;   // 피트 월 (메인 스트레이트 오른쪽)
  const PIT_LANE = 12.6;  // 피트 레인 중심
  const PIT_OUT = 16.6;   // 피트 레인 바깥 끝
  const BASE_STEP = 2.3;  // 직선 구간 한 칸 길이 (m)
  const R_MIN = 24;       // 코너 최소 반경 (m). 더 작으면 헤어핀 양쪽 직선이 붙어 버린다
  const segs = [];
  const mark = {};

  const easeIn = (a, b, p) => a + (b - a) * p * p;
  const easeInOut = (a, b, p) => a + (b - a) * (-Math.cos(p * Math.PI) / 2 + 0.5);
  let lastH = 0;
  function seg(curve, h) {
    segs.push({ index: segs.length, curve, h0: lastH, h1: h });
    lastH = h;
  }
  function road(enter, hold, leave, curve, height = 0) {
    const y0 = lastH, y1 = y0 + height * 0.7, total = enter + hold + leave;
    for (let n = 0; n < enter; n++) seg(easeIn(0, curve, n / enter), easeInOut(y0, y1, (n + 1) / total));
    for (let n = 0; n < hold; n++) seg(curve, easeInOut(y0, y1, (enter + n + 1) / total));
    for (let n = 0; n < leave; n++) seg(easeInOut(curve, 0, n / leave), easeInOut(y0, y1, (enter + hold + n + 1) / total));
  }
  const at = (name) => { mark[name] = segs.length; };

  // 레이아웃 (출발선에서 시작)
  at('line');
  road(0, 120, 0, 0);
  at('t1'); road(20, 40, 20, 6);
  road(30, 40, 30, 0, 20);
  at('t2'); road(15, 25, 15, -3);
  at('t3'); road(15, 25, 15, 3);
  at('t4'); road(30, 80, 30, -2.5, -20);
  road(0, 60, 0, 0);
  at('t5'); road(25, 40, 25, 8);
  at('back'); road(50, 120, 50, 0, -10);
  at('t6'); road(10, 15, 10, -6);
  at('t7'); road(10, 15, 10, 6);
  at('t8'); road(20, 40, 20, 4, 6);
  at('t9'); road(15, 20, 15, -1.5);
  at('t10'); road(20, 35, 20, 5, 4);
  at('main'); road(0, 200, 0, 0);
  segs[segs.length - 1].h1 = 0;

  const N = segs.length;
  const wrap = (i) => ((i % N) + N) % N;
  const inRange = (i, from, to) => (from <= to ? i >= from && i < to : i >= from || i < to);

  // 중심선: 커브 합이 한 바퀴(2π)가 되게 하고, 코너일수록 칸을 짧게 해서 반경을 줄인다
  let curveSum = 0;
  for (const s of segs) curveSum += s.curve;
  const K = (2 * Math.PI) / curveSum;
  {
    let x = 0, z = 0, th = 0, cum = 0;
    for (const s of segs) {
      s.dth = s.curve * K;
      s.step = Math.max(BASE_STEP / (1 + Math.abs(s.curve) * 0.28), Math.abs(s.dth) * R_MIN);
      s.x = x; s.z = z; s.cum = cum;
      th += s.dth / 2;
      x += Math.cos(th) * s.step;
      z += Math.sin(th) * s.step;
      th += s.dth / 2;
      cum += s.step;
    }
    for (const s of segs) {   // 닫히도록 끝점 오차를 길이 비례로 나눠 뺀다
      const f = s.cum / cum;
      s.x -= x * f;
      s.z -= z * f;
    }
  }
  let LEN = 0;
  for (let i = 0; i < N; i++) {
    const s = segs[i], nx = segs[wrap(i + 1)];
    const dx = nx.x - s.x, dz = nx.z - s.z;
    s.len = Math.hypot(dx, dz);
    s.fx = dx / s.len; s.fz = dz / s.len;      // 앞
    s.rx = -s.fz; s.rz = s.fx;                 // 오른쪽
    s.y = s.h0;
    s.s = LEN;
    LEN += s.len;
    s.radius = Math.abs(s.dth) > 1e-6 ? s.len / Math.abs(s.dth) : Infinity;
  }
  for (let i = 0; i < N; i++) {
    const s = segs[i], nx = segs[wrap(i + 1)];
    s.slope = (nx.y - s.y) / s.len;
  }

  // 구간 정보 (세그먼트 번호 기준)
  const sectors = [mark.t4, mark.t6];
  const pit = { entry: mark.main + 60, box: N - 30, exit: 60 };
  const drs = [
    { det: mark.t9, from: mark.main + 30, to: 60, name: 'DRS 1' },
    { det: mark.t5, from: mark.back + 40, to: mark.t6 - 25, name: 'DRS 2' },
  ];
  const GRID_GAP = 4;
  const gridSeg = (slot) => N - (4 + (slot - 1) * GRID_GAP);
  const gridX = (slot) => (slot % 2 ? -2.4 : 2.4);
  for (let i = 0; i < N; i++) {
    const s = segs[i];
    s.kerb = Math.abs(s.curve) >= 1.4;
    s.pit = inRange(i, pit.entry, pit.exit);
    s.runoff = s.kerb || Math.abs(segs[wrap(i + 12)].curve) >= 1.4 || Math.abs(segs[wrap(i - 12)].curve) >= 1.4;
    s.drs = drs.some((d) => inRange(i, d.from, d.to));
  }

  // 레이싱 라인 (오른쪽 +, 미터): 코너 안쪽으로 붙는다
  const line = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let sum = 0;
    for (let k = -14; k <= 14; k++) sum += segs[wrap(i + k)].curve;
    line[i] = Math.max(-4.3, Math.min(4.3, (sum / 29) * 1.05));
  }

  // 위치 질의 ----------------------------------------------------------------------
  function pointAt(s) {
    const d = ((s % LEN) + LEN) % LEN;
    let lo = 0, hi = N - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segs[mid].s <= d) lo = mid; else hi = mid - 1;
    }
    const a = segs[lo], b = segs[wrap(lo + 1)];
    const t = (d - a.s) / a.len;
    const fx = a.fx + (b.fx - a.fx) * t, fz = a.fz + (b.fz - a.fz) * t;
    const fl = Math.hypot(fx, fz) || 1;
    return { i: lo, t, x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t,
      fx: fx / fl, fz: fz / fl, rx: -fz / fl, rz: fx / fl, slope: a.slope };
  }
  function project(px, pz, i) {
    const a = segs[i];
    const dx = px - a.x, dz = pz - a.z;
    const along = dx * a.fx + dz * a.fz;
    const t = Math.max(0, Math.min(1, along / a.len));
    const lat = dx * a.rx + dz * a.rz;
    const ex = dx - a.fx * t * a.len, ez = dz - a.fz * t * a.len;
    return { i, t, lat, d2: ex * ex + ez * ez, s: a.s + t * a.len };
  }
  function nearest(px, pz, hint) {
    let best = null;
    const scan = (from, to, stride) => {
      for (let k = from; k <= to; k += stride) {
        const r = project(px, pz, wrap(k));
        if (!best || r.d2 < best.d2) best = r;
      }
    };
    if (hint === undefined || hint === null) scan(0, N - 1, 2);
    else scan(hint - 12, hint + 30, 1);
    if (best.d2 > 60 * 60) { best = null; scan(0, N - 1, 2); }
    if (best) {
      const around = best.i;
      best = null;
      scan(around - 3, around + 3, 1);
    }
    const a = segs[best.i], b = segs[wrap(best.i + 1)];
    best.y = a.y + (b.y - a.y) * best.t;
    best.seg = a;
    return best;
  }
  function trackDistance(px, pz) {
    let d2 = Infinity;
    for (let k = 0; k < N; k += 2) d2 = Math.min(d2, project(px, pz, k).d2);
    return Math.sqrt(d2);
  }

  // 배치물 (render 가 3D 로 만든다). lat 은 오른쪽 + 미터.
  const objects = [];
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const put = (i, type, lat, extra = {}) => objects.push({ i: wrap(i), type, lat, ...extra });

  for (let i = mark.main + 8; i < N + 110; i += 16) put(i, 'stand', -27);
  let g = 0;
  for (let i = pit.entry + 10; i < N + pit.exit - 6; i += 9) {
    const ii = wrap(i);
    const team = Math.abs(ii - pit.box) < 5 ? 7 : [1, 2, 3, 4, 5, 6, 8, 9, 10][g++ % 9];
    put(ii, 'garage', 21.5, { team });
  }
  put(pit.entry - 6, 'sign', PIT_WALL + 0.6, { text: 'PIT IN' });
  put(pit.exit + 6, 'sign', W + 3, { text: 'PIT OUT' });
  put(0, 'gantry', 0);
  put(110, 'bridge', 0, { text: 'OWASP SEOUL · N1TRO GRAND PRIX' });
  put(mark.back + 70, 'bridge', 0, { text: 'BUG BOUNTY GRAND PRIX' });
  const boards = (corner, side) => [[30, '150'], [20, '100'], [10, '50']].forEach(([d, t]) => put(corner - d, 'board', side * (W + 3.2), { text: t }));
  boards(mark.t1, -1);
  boards(mark.t5, -1);
  boards(mark.t6, 1);
  for (const z of drs) {
    put(z.det, 'drsboard', W + 3.4, { text: 'DRS DETECTION' });
    put(z.from, 'drsboard', -(W + 3.4), { text: 'DRS' });
  }
  const ads = ['OWASP SEOUL', 'N1TRO', 'BUG BOUNTY', 'OWASP SEOUL', 'N1TRO.ORG', 'HACK THE GRID', 'OWASP SEOUL', 'PATCH YOUR CAR'];
  let a = 0;
  for (const c of ['t1', 't2', 't4', 't5', 't6', 't8', 't10']) {
    const s = segs[mark[c] + 12];
    const outside = s.curve > 0 ? -1 : 1;
    put(mark[c] + 6, 'billboard', outside * (WALL + 2.5), { text: ads[a++ % ads.length] });
  }
  for (const i of [mark.t2 + 10, mark.back + 20, mark.t8 + 30, mark.main + 120]) {
    put(i, 'billboard', (i % 2 ? 1 : -1) * (WALL + 2.5), { text: ads[a++ % ads.length] });
  }
  // 나무: 다른 트랙 구간과 겹치지 않는 곳에만
  for (let i = 0; i < N; i += 2) {
    const s = segs[i];
    if (inRange(i, mark.main - 10, N) || i < 125) continue;
    if (rnd() > 0.7) continue;
    const lat = (rnd() < 0.5 ? -1 : 1) * (WALL + 6 + rnd() * 60);
    const px = s.x + s.rx * lat, pz = s.z + s.rz * lat;
    if (trackDistance(px, pz) < WALL + 4) continue;
    objects.push({ i, type: rnd() < 0.65 ? 'tree' : 'pine', lat, scale: 0.8 + rnd() * 0.7 });
  }

  // 미니맵
  const minimap = (() => {
    const pts = segs.map((s) => [s.x, s.z]);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    return { pts, minX, minY, w: maxX - minX, h: maxY - minY };
  })();

  N1.track = { W, KERB, WALL, PIT_WALL, PIT_LANE, PIT_OUT, N, LEN, segs, mark, sectors, pit, drs, line, objects, minimap,
    GRID_GAP, wrap, inRange, gridSeg, gridX, pointAt, nearest, trackDistance, three: true };
})();
