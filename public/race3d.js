// 레이스 시뮬레이션 (3D): 게임 메모리, 내 차 물리(회전과 미끄러짐), 봇 9대, 랩/섹터, DRS, ERS 부스트, 타이어, 피트 스톱.
(() => {
  const N1 = (globalThis.N1 = globalThis.N1 || {});
  const T = N1.track;
  const { N, LEN, W } = T;

  // 물리 상수 (미터, 초) -------------------------------------------------------------
  const MASS = 800;
  const WHEELBASE = 3.6;
  const A_START = 9;            // 봇 스탠딩 스타트 가속
  const PIT_LIMIT = 80 / 3.6;   // 피트 레인 제한 속도
  const CAR_HALF_W = 1.0, CAR_HALF_L = 2.6;
  const COMPOUND = { soft: { grip: 1.08, wear: 0.0105, color: '#ff3b30', name: '소프트' },
    medium: { grip: 1.0, wear: 0.0068, color: '#ffd23f', name: '미디엄' },
    hard: { grip: 0.93, wear: 0.0047, color: '#f2f2f2', name: '하드' } };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function topSpeedKmh(car) {
    const power = clamp(Number(car.power_kw) || 740, 400, 1100);
    const wing = clamp(Number(car.rear_wing) || 3, 1, 5);
    const map = car.engine_map === 'overtake' ? 1.04 : car.engine_map === 'eco' ? 0.96 : 1;
    const ballast = 1 - clamp(Number(car.ballast_kg) || 0, 0, 80) * 0.0006;
    return 300 * Math.cbrt(power / 740) * (1 + (3 - wing) * 0.018) * map * ballast;
  }
  const powerW = (car) => clamp(Number(car.power_kw) || 740, 400, 1100) * 1000 * (car.engine_map === 'overtake' ? 1.05 : 1);
  const latGrip = (v, mu) => mu * (19 + 0.006 * v * v);      // 다운포스: 빠를수록 그립이 커진다
  const brakeDecel = (v, mu) => mu * (14 + 0.005 * v * v);

  // 봇과 이상 랩타임: 실제 코너 반경으로 속도 곡선을 만든다
  function profile(vTop, mu, P) {
    const v = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const r = T.segs[i].radius;
      if (!Number.isFinite(r)) { v[i] = vTop; continue; }
      const den = 1 - 0.006 * mu * r;
      v[i] = den <= 0.02 ? vTop : Math.min(vTop, Math.sqrt((19 * mu * r) / den) * 0.985);
    }
    const cD = P / (MASS * vTop ** 3);
    for (let pass = 0; pass < 2; pass++) {
      for (let k = N - 1; k >= 0; k--) {
        const nx = v[T.wrap(k + 1)];
        v[k] = Math.min(v[k], Math.sqrt(nx * nx + 2 * brakeDecel(nx, mu) * 0.9 * T.segs[k].len));
      }
      for (let k = 0; k < N; k++) {
        const pv = v[T.wrap(k - 1)];
        const acc = Math.max(0.3, Math.min(P / (MASS * Math.max(pv, 6)), 13) - cD * pv * pv);
        v[k] = Math.min(v[k], Math.sqrt(pv * pv + 2 * acc * T.segs[T.wrap(k - 1)].len));
      }
    }
    const t = new Float32Array(N + 1);
    for (let i = 0; i < N; i++) t[i + 1] = t[i] + T.segs[i].len / ((v[i] + v[T.wrap(i + 1)]) / 2);
    return { v, t, lap: t[N] };
  }
  const BASE_CAR = { power_kw: 740, rear_wing: 3, front_wing: 3, engine_map: 'standard', ballast_kg: 12 };
  const TRAP_SEG = T.mark.t1 - 18;   // 스피드 트랩: 메인 스트레이트 끝, T1 브레이킹 직전
  const BOT = profile(topSpeedKmh(BASE_CAR) / 3.6, 0.98, powerW(BASE_CAR));

  // 게임 상태 저장소: 속도, 랩타임, 타이어, 크레딧 등을 한곳에 모아 둔다 ----------------
  // freezes / timeScale / churn 은 예전 메모리 스캐너용 잔재이고 지금은 아무도 건드리지
  // 않는다(= 항상 기본값). 물리와 HUD 가 이 저장소를 통째로 쓰고 있어 그대로 둔다.
  const mem = (() => {
    const SLOTS = 4096;
    const base = (0x0A000000 + Math.floor(Math.random() * 0x3F0) * 0x10000) >>> 0;
    const dv = new DataView(new ArrayBuffer(SLOTS * 4));
    const kind = new Uint8Array(SLOTS);
    for (let i = 0; i < SLOTS; i++) {
      const r = Math.random();
      if (r < 0.46) dv.setInt32(i * 4, Math.floor(Math.random() * (Math.random() < 0.75 ? 500 : 100000)), true);
      else if (r < 0.82) { dv.setFloat32(i * 4, Math.random() * (Math.random() < 0.5 ? 1 : 400), true); kind[i] = 1; }
      else dv.setInt32(i * 4, (Math.random() * 0xffffffff) | 0, true);
    }
    const vars = {};
    const used = new Set();
    const read = (slot, type) => (type === 'f32' ? dv.getFloat32(slot * 4, true) : dv.getInt32(slot * 4, true));
    const write = (slot, type, val) => {
      if (!Number.isFinite(val)) return;
      if (type === 'f32') dv.setFloat32(slot * 4, val, true);
      else dv.setInt32(slot * 4, Math.round(clamp(val, -2147483648, 2147483647)) | 0, true);
    };
    function alloc(name, type, init) {
      let s;
      do { s = 32 + Math.floor(Math.random() * (SLOTS - 64)); } while (used.has(s));
      used.add(s);
      kind[s] = 2;
      vars[name] = { slot: s, type };
      write(s, type, init);
    }
    const get = (name) => read(vars[name].slot, vars[name].type);
    const set = (name, val) => write(vars[name].slot, vars[name].type, val);
    function churn(n) {
      for (let k = 0; k < n; k++) {
        const s = Math.floor(Math.random() * SLOTS);
        if (kind[s] === 2) continue;
        if (kind[s] === 1) dv.setFloat32(s * 4, dv.getFloat32(s * 4, true) + (Math.random() - 0.5) * 3, true);
        else dv.setInt32(s * 4, dv.getInt32(s * 4, true) + Math.floor(Math.random() * 7) - 3, true);
      }
    }
    const freezes = new Map();
    const applyFreeze = () => { for (const [slot, f] of freezes) write(slot, f.type, f.value); };
    return { SLOTS, base, vars, alloc, get, set, read, write, churn, freezes, applyFreeze,
      snapshot: () => dv.buffer.slice(0),
      addr: (slot) => '0x' + (base + slot * 4).toString(16).toUpperCase().padStart(8, '0') };
  })();
  for (const [name, type, init] of [
    ['speed', 'f32', 0], ['speedShown', 'i32', 0], ['topSpeed', 'f32', 298], ['lapMs', 'i32', 0], ['lap', 'i32', 1],
    ['credits', 'i32', 300], ['ers', 'f32', 100], ['tyre', 'f32', 100], ['drs', 'i32', 0], ['timeScale', 'f32', 1],
    ['trackPos', 'f32', 0], ['position', 'i32', 10], ['gear', 'i32', 1], ['rpm', 'i32', 4000],
    ['ai1', 'f32', 0], ['ai2', 'f32', 0], ['ai3', 'f32', 0], ['ai4', 'f32', 0], ['ai5', 'f32', 0],
  ]) mem.alloc(name, type, init);

  // 상태 ----------------------------------------------------------------------------
  const R = {
    mem, COMPOUND, BOT, topSpeedKmh, KMH: 3.6,
    laps: 4, phase: 'idle', paused: false, raceTime: 0, lightsT: 0, lightsMs: 4000,
    px: 0, pz: 0, py: 0, th: 0, vR: 0, om: 0, steerIn: 0, lat: 0, segI: 0, lastPos: 0,
    offroad: false, kerb: false, shake: 0, hitT: 0, slipping: false, wheelSpin: 0,
    car: { ...BASE_CAR, drs: 'zones', team: 7 }, compound: 'medium',
    keys: { up: false, down: false, left: false, right: false, boost: false },
    pit: { request: false, state: null, crewT: 0, stopT: 0 },
    boosting: false, boostDepleted: false, ownedN1tro: 0, inDrsZone: false, slip: 0, lapTrap: 0, lapTampered: false, tamperFlag: false,
    sectorFlags: [false, false], crossedStart: false, sectorTimes: [], lastLapMs: null, bestLapMs: null,
    ai: [], me: null, listeners: [], finishedAt: null,
  };
  const emit = (type, data = {}) => { for (const fn of R.listeners) fn(type, data); };
  R.on = (fn) => R.listeners.push(fn);

  // 봇 -------------------------------------------------------------------------------
  function makeBot(info) {
    const slot = info.grid;
    const s0 = T.segs[T.gridSeg(slot)].s;
    const d = LEN - s0;
    const tg = Math.sqrt((2 * d) / A_START);
    const laps = info.laps.map((ms) => ms / 1000);
    const segsT = [tg, Math.max(laps[0] - tg, BOT.lap * 0.8), ...laps.slice(1)];
    return { ...info, slot, d, tg, segsT, lateral: (slot % 2 ? -1 : 1) * (0.4 + Math.random() * 1.2),
      s: s0, lat: T.gridX(slot), v: 0, progress: -d, lap: 0, dsq: false, dsqT: 0, alpha: 1, penalty: 0, avoid: 0,
      x: 0, y: 0, z: 0, th: 0, pitch: 0 };
  }
  function flying(lapIdx, tau, dur) {
    const tb = (tau / dur) * BOT.lap;
    let lo = 0, hi = N;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (BOT.t[mid] <= tb) lo = mid; else hi = mid - 1;
    }
    const i = Math.min(lo, N - 1);
    const span = BOT.t[i + 1] - BOT.t[i] || 1e-6;
    const f = (tb - BOT.t[i]) / span;
    return { p: lapIdx * LEN + T.segs[i].s + f * T.segs[i].len, v: BOT.v[i] * (BOT.lap / dur) };
  }
  function botAt(b, t) {
    if (t <= 0) return { p: -b.d, v: 0 };
    if (t < b.tg) return { p: -b.d + 0.5 * A_START * t * t, v: A_START * t };
    let rest = t - b.tg;
    for (let k = 1; k < b.segsT.length; k++) {
      if (rest < b.segsT[k]) return flying(k - 1, rest, b.segsT[k]);
      rest -= b.segsT[k];
    }
    const cool = b.segsT[b.segsT.length - 1] * 1.25;
    const n = Math.floor(rest / cool);
    return flying(R.laps + n, rest - n * cool, cool);
  }

  // 준비 -----------------------------------------------------------------------------
  function placeAt(s, lat) {
    const p = T.pointAt(s);
    R.px = p.x + p.rx * lat;
    R.pz = p.z + p.rz * lat;
    R.py = p.y;
    R.th = Math.atan2(p.fz, p.fx);
    R.vR = 0;
    R.om = 0;
    R.segI = p.i;
    R.lat = lat;
    R.lastPos = ((s % LEN) + LEN) % LEN;
    mem.set('trackPos', R.lastPos);
  }
  R.setup = (ready) => {
    R.laps = ready.laps;
    R.me = { ...ready.me };
    R.ai = ready.ai.map(makeBot);
    R.phase = 'lights';
    R.lightsMs = ready.lights_ms;
    R.lightsT = 0;
    R.raceTime = 0;
    R.boosting = false;
    R.boostDepleted = false;
    R.applyCar(ready.car);
    R.applyShop({ wallet: ready.wallet, owned: ready.owned });
    const slot = ready.me.grid;
    placeAt(T.segs[T.gridSeg(slot)].s, T.gridX(slot));
    for (const k of ['speed', 'lapMs']) mem.set(k, 0);
    mem.set('lap', 1); mem.set('tyre', 100); mem.set('drs', 0); mem.set('timeScale', 1); mem.set('ers', 100);
    for (const b of R.ai) positionBot(b, 0.016);
  };
  R.applyCar = (car) => {
    if (!car || typeof car !== 'object') return;
    R.car = { ...R.car, ...car };
    mem.set('topSpeed', topSpeedKmh(R.car));
  };
  R.applyShop = (shop) => {
    if (!shop) return;
    if (typeof shop.wallet === 'number') mem.set('credits', shop.wallet);
    if (shop.owned && typeof shop.owned.n1tro === 'number') R.ownedN1tro = shop.owned.n1tro;
  };
  R.fitTyres = (compound) => {
    if (!COMPOUND[compound]) return;
    R.compound = compound;
    mem.set('tyre', 100);
  };

  // 입력 -----------------------------------------------------------------------------
  R.drsAvailable = () => {
    if (R.pit.state || R.car.drs === 'off') return false;
    return R.car.drs === 'always' || R.inDrsZone;
  };
  R.press = (what) => {
    if (R.phase !== 'race' || R.paused) return;
    if (what === 'drs') {
      if (R.drsAvailable()) { mem.set('drs', mem.get('drs') === 1 ? 0 : 1); emit('drs', { open: mem.get('drs') === 1 }); }
      else emit('drsNo');
    } else if (what === 'pit') {
      if (!R.pit.state) { R.pit.request = !R.pit.request; emit('pitreq', { on: R.pit.request }); }
    } else if (what === 'reset') {
      if (!R.pit.state) { placeAt(mem.get('trackPos'), clamp(R.lat, -W + 1.5, W - 1.5)); mem.set('speed', Math.min(mem.get('speed'), 40)); }
    }
  };
  R.segIndex = () => R.segI;
  R.myProgress = () => {
    const s = mem.get('trackPos');
    if (!R.crossedStart) return s - LEN;
    return (mem.get('lap') - 1) * LEN + s;
  };
  function aheadGap() {
    const me = R.myProgress();
    let best = null;
    for (const b of R.ai) {
      if (b.dsq) continue;
      const d = b.progress - me;
      if (d > 0 && (best === null || d < best)) best = d;
    }
    return best === null ? null : best / (LEN / BOT.lap);
  }
  R.aheadGap = aheadGap;

  function positionBot(b, dt) {
    const s = ((b.progress % LEN) + LEN) % LEN;
    const p = T.pointAt(s);
    const lineLat = R.raceTime < b.tg + 1.5 ? T.gridX(b.slot) : T.line[p.i] + b.lateral;
    const prevLat = b.lat;
    b.lat += (lineLat + b.avoid - b.lat) * Math.min(1, dt * 1.6);
    b.lat = clamp(b.lat, -W + 1.2, W - 1.2);
    if (b.dsq) b.lat = Math.min(b.lat + dt * 1.2 * 3, W + 4);
    const dLat = dt > 0 && b.v > 1 ? (b.lat - prevLat) / (b.v * dt) : 0;
    b.s = s;
    b.x = p.x + p.rx * b.lat;
    b.z = p.z + p.rz * b.lat;
    b.y = p.y;
    b.th = Math.atan2(p.fz, p.fx) + Math.atan(clamp(dLat, -0.3, 0.3));
    b.pitch = Math.atan(p.slope);
  }

  // 한 프레임 -------------------------------------------------------------------------
  function step(dtReal) {
    mem.applyFreeze();
    if (R.phase === 'lights') {
      R.lightsT += dtReal * 1000;
      if (R.lightsT >= R.lightsMs) { R.phase = 'race'; R.raceTime = 0; mem.set('lapMs', 0); emit('go'); }
      mem.set('rpm', clamp(mem.get('rpm') + (R.keys.up ? 9000 : -6000) * dtReal, 4000, 12500));
      return;
    }
    if (R.phase !== 'race' && R.phase !== 'finished') return;

    const scale = clamp(mem.get('timeScale'), 0.1, 10);
    const dt = dtReal * scale;            // 내 차 물리만 배속을 탄다 (스피드핵)
    // 게임 쪽 '부정행위 감지': 메모리 고정, 배속, 외부에서 메모리를 쓴 흔적이 있으면 이번 랩은 깨끗하지 않다
    if (mem.freezes.size > 0 || Math.abs(scale - 1) > 0.001 || R.tamperFlag) R.lapTampered = true;
    R.tamperFlag = false;
    R.raceTime += dtReal;
    if (R.phase === 'race') mem.set('lapMs', mem.get('lapMs') + dtReal * 1000);

    // 봇
    for (const b of R.ai) {
      const st = botAt(b, R.raceTime);
      b.progress = st.p;
      b.v = st.v;
      b.lap = Math.floor(st.p / LEN) + 1;
      b.avoid *= Math.max(0, 1 - dtReal * 0.45);
      if (b.dsq) { b.dsqT += dtReal; b.alpha = Math.max(0, 1 - b.dsqT / 3); }
      positionBot(b, dtReal);
    }

    // 메모리에서 현재 값 읽기 (누가 바꿨으면 그대로 반영된다)
    let vF = Math.max(0, mem.get('speed') / 3.6);
    const memPos = mem.get('trackPos');
    if (Math.abs(memPos - R.lastPos) > 3 && Math.abs(Math.abs(memPos - R.lastPos) - LEN) > 3) placeAt(memPos, R.lat);
    const vTop = Math.max(10, mem.get('topSpeed') / 3.6);
    let drsOpen = mem.get('drs') === 1;
    const n1tro = R.ownedN1tro > 0;
    let ers = mem.get('ers');

    // 내 차 주변
    const q = T.nearest(R.px, R.pz, R.segI);
    R.segI = q.i;
    R.lat = q.lat;
    const s0 = q.seg;
    R.inDrsZone = s0.drs;
    const absLat = Math.abs(q.lat);
    R.kerb = absLat > W && absLat <= W + T.KERB;
    R.offroad = absLat > W + T.KERB;
    const auto = R.pit.state;

    // 슬립스트림
    let slip = 0;
    const me = R.myProgress();
    for (const b of R.ai) {
      if (b.dsq) continue;
      const d = b.progress - me;
      if (d > 6 && d < 55 && Math.abs(b.lat - q.lat) < 2.6) slip = Math.max(slip, 1 - d / 55);
    }
    R.slip = slip;

    // 입력
    const k = R.keys;
    let steerT = 0, throttle = false, brake = false;
    if (R.phase === 'finished') {
      const look = T.pointAt(q.s + 14);
      steerT = steerToward(look, T.line[look.i], 2.2);
      throttle = vF < 45; brake = vF > 50;
    } else if (auto) {
      const r = pitAuto(q, vF, dt);
      steerT = r.steer; throttle = r.throttle; brake = r.brake;
      if (r.stop) vF = 0;
    } else {
      steerT = (k.right ? 1 : 0) - (k.left ? 1 : 0);
      throttle = k.up;
      brake = k.down;
    }
    const rate = steerT === 0 || Math.sign(steerT) !== Math.sign(R.steerIn) ? 7 : 3.2;
    R.steerIn += clamp(steerT - R.steerIn, -rate * dt, rate * dt);

    // ERS 부스트
    // 배터리가 바닥나면 키를 놓을 때까지 다시 켜지 않는다. 낮은 충전량에서
    // 부스트가 프레임마다 켜졌다 꺼지는 현상을 막는다.
    if (!k.boost) R.boostDepleted = false;
    R.boosting = !auto && k.boost && !R.boostDepleted && ers > 0.5 && throttle && R.phase === 'race';
    if (R.boosting) {
      ers -= (n1tro ? 14 : 22) * dt;
      if (ers <= 0.5) { ers = 0; R.boosting = false; R.boostDepleted = true; }
    } else ers += (brake ? 16 : throttle ? 1.5 : 4) * (n1tro ? 1.6 : 1) * dt;
    mem.set('ers', clamp(ers, 0, 100));

    // 힘
    const life = mem.get('tyre');
    const surface = R.offroad ? 0.55 : R.kerb ? 0.95 : 1;
    const wing = 1 + 0.03 * (clamp(R.car.front_wing, 1, 5) + clamp(R.car.rear_wing, 1, 5) - 6);
    const mu = (COMPOUND[R.compound] || COMPOUND.medium).grip * (0.8 + 0.2 * clamp(life, 0, 100) / 100) * surface * (drsOpen ? 0.9 : 1);
    const aLat = latGrip(vF, mu) * wing;
    const P = powerW(R.car) + (R.boosting ? (n1tro ? 320000 : 130000) : 0);
    const vMaxEff = vTop * (drsOpen ? 1.07 : 1) * (1 + 0.06 * slip) * (R.boosting ? (n1tro ? 1.12 : 1.05) : 1) * (auto ? 1 : 1);
    const cD = P / (MASS * vMaxEff ** 3);
    let a = 0;
    if (throttle) a += Math.min(P / (MASS * Math.max(vF, 6)), mu * 13 + 2);
    a -= cD * vF * vF + 0.25;
    if (brake) a -= brakeDecel(vF, mu);
    else if (!throttle) a -= 1.6;
    if (R.offroad) a -= 3 + 0.05 * vF;
    vF = Math.max(0, vF + a * dt);
    if (auto && vF > PIT_LIMIT) vF = Math.max(PIT_LIMIT, vF - 20 * dt);

    // 조향과 회전 (자전거 모델 + 그립 한계)
    const delta = (R.steerIn * 0.32) / (1 + vF / 26);
    let omT = (vF * Math.tan(delta)) / WHEELBASE;
    const omMax = (aLat * 1.08) / Math.max(vF, 4);
    omT = clamp(omT, -omMax, omMax);
    R.om += (omT - R.om) * Math.min(1, dt * 9);
    const thPrev = R.th;
    R.th += R.om * dt;
    // 속도 벡터는 그대로 두고 차만 돌린 뒤, 그립만큼 옆미끄럼을 지운다
    const vx = Math.cos(thPrev) * vF - Math.sin(thPrev) * R.vR;
    const vz = Math.sin(thPrev) * vF + Math.cos(thPrev) * R.vR;
    const fx = Math.cos(R.th), fz = Math.sin(R.th);
    vF = Math.max(0, vx * fx + vz * fz);
    let vR = vx * -fz + vz * fx;
    const cancel = aLat * dt;
    vR = Math.abs(vR) <= cancel ? 0 : vR - Math.sign(vR) * cancel;
    R.vR = vR;
    R.slipping = Math.abs(vR) > 1.6 && vF > 8;

    // 이동
    R.px += (fx * vF - fz * vR) * dt;
    R.pz += (fz * vF + fx * vR) * dt;

    // 벽
    const qn = T.nearest(R.px, R.pz, R.segI);
    const sn = qn.seg;
    const wallR = sn.pit ? (auto ? T.PIT_OUT : T.PIT_WALL) : T.WALL;
    const wallL = -T.WALL;
    let pen = 0;
    if (qn.lat > wallR - CAR_HALF_W) pen = qn.lat - (wallR - CAR_HALF_W);
    else if (qn.lat < wallL + CAR_HALF_W) pen = qn.lat - (wallL + CAR_HALF_W);
    if (pen !== 0) {
      R.px -= sn.rx * pen;
      R.pz -= sn.rz * pen;
      const vOut = (fx * vF - fz * vR) * sn.rx * Math.sign(pen) + (fz * vF + fx * vR) * sn.rz * Math.sign(pen);
      if (vOut > 0) {
        const hard = vOut > 3;
        vF *= hard ? 0.72 : 0.96;
        R.vR = -Math.sign(pen) * Math.min(Math.abs(R.vR), 1.5);
        // 벽을 따라 미끄러지도록 차 방향을 트랙 쪽으로 조금 돌린다
        const trackTh = Math.atan2(sn.fz, sn.fx);
        let dth = ((trackTh - R.th + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        R.th += dth * (hard ? 0.35 : 0.12);
        R.om *= 0.3;
        if (hard) { R.shake = 0.55; R.hitT = 0.35; emit('wall'); }
      }
    }
    R.shake = Math.max(0, R.shake - dtReal);
    R.hitT = Math.max(0, R.hitT - dtReal);

    // 봇과 부딪힘. 봇은 정해진 시간표로 달리므로, 미리 옆으로 비켜 가게 해서 겹치는 일을 줄인다
    R.bumpT = Math.max(0, (R.bumpT || 0) - dtReal);
    if (!auto) {
      for (const b of R.ai) {
        if (b.dsq || b.alpha < 0.5) continue;
        const bfx = Math.cos(b.th), bfz = Math.sin(b.th);
        const dx = R.px - b.x, dz = R.pz - b.z;
        const dl = dx * bfx + dz * bfz, dr = dx * -bfz + dz * bfx;
        if (dl > -8 && dl < 32 && Math.abs(dr) < 3.4) {
          // 내 차가 봇 앞에 있으면 봇이 빈 쪽으로 비킨다 (트랙 끝 쪽이면 반대편으로)
          let side = dr >= 0 ? -1 : 1;
          if (Math.abs(b.lat + side * 3) > W - 1.2) side = -side;
          b.avoid = Math.max(-4.6, Math.min(4.6, b.avoid + side * dtReal * 6));
        }
        if (Math.abs(dl) < CAR_HALF_L * 2 && Math.abs(dr) < CAR_HALF_W * 2) {
          const penL = CAR_HALF_L * 2 - Math.abs(dl), penR = CAR_HALF_W * 2 - Math.abs(dr);
          const rel = Math.abs(vF - b.v);
          if (penL < penR) {
            R.px += bfx * penL * Math.sign(dl || -1);
            R.pz += bfz * penL * Math.sign(dl || -1);
            if (dl < 0) vF = Math.min(vF, b.v * 0.95);
          } else {
            R.px += -bfz * penR * Math.sign(dr || 1);
            R.pz += bfx * penR * Math.sign(dr || 1);
            vF *= 0.985;
          }
          if (rel > 3 && R.bumpT <= 0) { R.shake = Math.max(R.shake, 0.25); R.bumpT = 0.6; emit('bump'); }
        }
      }
    }

    // DRS 는 브레이크를 밟거나 구간을 벗어나면 닫힌다
    if (drsOpen && (brake || !R.drsAvailable())) drsOpen = false;
    mem.set('drs', drsOpen ? 1 : 0);

    // 결과 기록
    const qf = T.nearest(R.px, R.pz, R.segI);
    R.segI = qf.i;
    R.lat = qf.lat;
    R.py = qf.y;
    R.pitch = Math.atan(qf.seg.slope);
    const prevPos = R.lastPos;
    const pos = qf.s;
    R.lastPos = pos;
    mem.set('trackPos', pos);
    mem.set('speed', vF * 3.6);
    mem.set('speedShown', Math.round(vF * 3.6));
    const kmh = vF * 3.6;
    const gear = kmh < 3 ? 1 : clamp(Math.ceil(kmh / 42), 1, 8);
    mem.set('gear', gear);
    mem.set('rpm', Math.round(4000 + 7500 * ((kmh % 42) / 42 || 0)));
    R.wheelSpin = (R.wheelSpin + (vF * dt) / 0.36) % (Math.PI * 2);
    const wearMul = 1 + (Number.isFinite(s0.radius) ? 30 / s0.radius : 0) + (R.boosting ? 0.3 : 0) + (R.slipping ? 1.5 : 0) + (R.offroad ? 2 : 0);
    if (R.phase === 'race') mem.set('tyre', Math.max(0, life - COMPOUND[R.compound].wear * wearMul * vF * dt / 2.6));

    if (R.phase === 'race') timing(prevPos, pos);
    mem.set('position', R.position());
    ['ai1', 'ai2', 'ai3', 'ai4', 'ai5'].forEach((n, idx) => { if (R.ai[idx]) mem.set(n, R.ai[idx].v * 3.6); });
  }

  function steerToward(look, lat, gain) {
    const tx = look.x + look.rx * lat, tz = look.z + look.rz * lat;
    const want = Math.atan2(tz - R.pz, tx - R.px);
    const err = ((want - R.th + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    return clamp(err * gain, -1, 1);
  }
  R.steerToward = steerToward;

  // 랩, 섹터, DRS 구간
  function timing(prev, pos) {
    const fwd = pos - prev;
    const wrapped = fwd < -LEN / 2;
    if (fwd > LEN / 2) return;   // 거꾸로 결승선을 넘은 경우
    const iPrev = T.nearest(R.px, R.pz, R.segI).i;
    const crossed = (mark) => {
      const ms = T.segs[mark].s;
      return wrapped ? prev < ms || pos >= ms : prev < ms && pos >= ms;
    };
    T.sectors.forEach((mark, k) => {
      if (R.crossedStart && crossed(mark) && !R.sectorFlags[k]) {
        R.sectorFlags[k] = true;
        R.sectorTimes[k] = mem.get('lapMs');
        emit('sector', { k, ms: R.sectorTimes[k] });
      }
    });
    for (const z of T.drs) if (crossed(z.from)) emit('drsZone', { name: z.name });
    if (crossed(TRAP_SEG)) {
      const kmh = mem.get('speed');
      R.lapTrap = Math.max(R.lapTrap, kmh);
      emit('trap', { kmh });
    }
    void iPrev;
    if (!wrapped) return;
    if (!R.crossedStart) { R.crossedStart = true; return; }
    const lap = mem.get('lap');
    const ms = Math.max(0, Math.round(mem.get('lapMs')));
    const valid = R.sectorFlags[0] && R.sectorFlags[1];
    R.sectorFlags = [false, false];
    if (!valid) { mem.set('lapMs', 0); emit('invalid', { lap }); return; }
    const sectors = [R.sectorTimes[0], R.sectorTimes[1] - R.sectorTimes[0], ms - R.sectorTimes[1]];
    R.lastLapMs = ms;
    R.bestLapMs = R.bestLapMs === null ? ms : Math.min(R.bestLapMs, ms);
    mem.set('lapMs', 0);
    emit('lap', { lap, ms, sectors, tyre: R.compound, trap: R.lapTrap, clean: !R.lapTampered });
    R.lapTrap = 0;
    R.lapTampered = mem.freezes.size > 0 || Math.abs(mem.get('timeScale') - 1) > 0.001;
    if (lap >= R.laps) { R.phase = 'finished'; R.finishedAt = R.raceTime; emit('flag', { lap }); }
    else mem.set('lap', lap + 1);
  }

  // 피트 스톱 자동 주행: 진입, 정차, 크루, 출구, 합류
  function pitAuto(q, vF, dt) {
    const p = R.pit;
    const out = { steer: 0, throttle: false, brake: false, stop: false };
    const look = T.pointAt(q.s + 10);
    if (p.state === 'in' || p.state === 'out') {
      out.steer = steerToward(look, T.PIT_LANE, 2.4);
      out.throttle = vF < PIT_LIMIT * 0.97;
      out.brake = vF > PIT_LIMIT * 1.05;
      if (p.state === 'in') {
        const toBox = T.segs[T.pit.box].s - q.s;
        const dist = toBox < -LEN / 2 ? toBox + LEN : toBox;
        if (dist < 30) { out.throttle = vF < Math.max(3, dist * 0.6); out.brake = vF > Math.max(3, dist * 0.6) + 1; }
        if (dist <= 1.2 && dist > -5) { p.state = 'stopped'; out.stop = true; emit('pitstop'); }
      } else if (!q.seg.pit && q.i > T.pit.exit) {
        p.state = 'merge';
      }
    } else if (p.state === 'stopped') {
      out.stop = true;
    } else if (p.state === 'crew') {
      out.stop = true;
      p.crewT += dt;
      if (p.crewT >= p.stopT) { p.state = 'out'; emit('pitgo'); }
    } else if (p.state === 'merge') {
      out.steer = steerToward(look, 3, 2.4);
      out.throttle = true;
      if (q.lat < 5) { p.state = null; emit('pitdone'); }
    }
    return out;
  }
  R.pitEnter = () => {
    if (R.pit.request && !R.pit.state && R.phase === 'race') {
      const d = T.segs[T.pit.entry].s - mem.get('trackPos');
      if (d > -8 && d < 4) { R.pit.request = false; R.pit.state = 'in'; emit('pitin'); }
    }
  };
  R.pitRelease = (compound) => {
    if (R.pit.state !== 'stopped') return;
    if (compound) R.fitTyres(compound);
    R.pit.state = 'crew';
    R.pit.crewT = 0;
    R.pit.stopT = compound ? 2.2 + Math.random() * 0.8 : 0.6;
  };

  R.position = () => {
    const me = R.myProgress();
    let pos = 1;
    for (const b of R.ai) if (!b.dsq && b.progress > me) pos++;
    return pos;
  };
  R.order = () => {
    const rows = R.ai.filter((b) => b.alpha > 0.05).map((b) => ({ code: b.code, car: b.car, color: b.color, p: b.progress,
      dsq: b.dsq, penalty: b.penalty, me: false }));
    rows.push({ code: R.me ? R.me.code : 'YOU', car: 7, color: '#fd5b0b', p: R.myProgress(), dsq: false, penalty: 0, me: true });
    rows.sort((x, y) => (x.dsq - y.dsq) || (y.p - x.p));
    const vAvg = LEN / BOT.lap;
    const lead = rows[0] ? rows[0].p : 0;
    return rows.map((r, n) => ({ ...r, pos: n + 1, gap: (lead - r.p) / vAvg }));
  };
  R.disqualify = (car) => { const b = R.ai.find((x) => x.car === car); if (b) b.dsq = true; };
  R.penalize = (car, seconds) => { const b = R.ai.find((x) => x.car === car); if (b) b.penalty = seconds; };

  R.step = (dt) => {
    // 출발 신호는 서버 시계에 묶여 있어서 일시정지와 상관없이 흐른다
    if (R.paused && R.phase !== 'lights') { mem.applyFreeze(); return; }
    const steps = Math.min(8, Math.max(1, Math.ceil(dt / (1 / 120))));
    const h = Math.min(dt, 0.1) / steps;
    for (let n = 0; n < steps; n++) step(h);
    R.pitEnter();
  };

  R.view = () => {
    const v = mem.get('speed') / 3.6;
    return { px: R.px, py: R.py, pz: R.pz, th: R.th, pitch: R.pitch || 0, v, speedPct: v / 83, steer: R.steerIn,
      drsOpen: mem.get('drs') === 1, boost: R.boosting, n1tro: R.ownedN1tro > 0, offroad: R.offroad,
      shake: R.shake, hit: R.hitT > 0, braking: R.keys.down && v > 15, slipping: R.slipping, wheelSpin: R.wheelSpin,
      pit: R.pit.state, crew: R.pit.state === 'crew' ? R.pit.crewT / R.pit.stopT : R.pit.state === 'stopped' ? 0 : null,
      lights: R.phase === 'lights' ? Math.min(5, Math.floor(R.lightsT / 800) + 1) : R.phase === 'idle' ? 0 : -1,
      cars: R.ai, compound: R.compound, team: R.car.team, flag: R.phase === 'finished', vR: R.vR };
  };

  N1.race = R;
})();
