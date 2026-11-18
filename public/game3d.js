// N1TRO GRAND PRIX: 게임 화면 흐름 (타이틀, 브리핑, 레이스 HUD, 메뉴, 피트 박스, 결과)
(() => {
  const { h, fmt } = N1;
  const T = N1.track, R = N1.race, V = N1.render, net = N1.net;
  const $ = (id) => document.getElementById(id);
  const DEFAULT_TEAMS = [
    { team: 1, name: 'APEX', color: '#e8212b', accent: '#ffffff', car: 1 },
    { team: 2, name: 'VORTEX', color: '#1e5bff', accent: '#ffd23f', car: 3 },
    { team: 3, name: 'HALCYON', color: '#14b8a6', accent: '#06231f', car: 8 },
    { team: 4, name: 'MERIDIAN', color: '#ff8a00', accent: '#1a1a1a', car: 12 },
    { team: 5, name: 'KESTREL', color: '#22c55e', accent: '#0e2a17', car: 19 },
    { team: 6, name: 'ORBIT', color: '#8b5cf6', accent: '#f6f2ea', car: 26 },
    { team: 7, name: 'N1TRO', color: '#fd5b0b', accent: '#f6f2ea', car: 7 },
    { team: 8, name: 'SOLSTICE', color: '#facc15', accent: '#1a1a1a', car: 33 },
    { team: 9, name: 'TALON', color: '#ec4899', accent: '#ffffff', car: 48 },
    { team: 10, name: 'QUASAR', color: '#cbd5e1', accent: '#1e293b', car: 71 },
  ];
  const S = {
    started: false, racing: false, since: 0, director: false, menu: false, pit: false, done: false, result: null,
    shop: null, car: null, rc: [], rcSeen: 0, radio: [], radioSeen: new Set(), remaining: null, remainingAt: null, lastFrame: 0,
    attractZ: 0, hudT: 0, bestSector: [Infinity, Infinity, Infinity], sectorCol: ['', '', ''], polls: [], sound: true,
    lastLapMs: null, bestLapMs: null, serverBest: null, keyHintT: 0, finishing: false,
    lastPos: null, finalLapShown: false, lapDeltaMs: null, currentTrace: [], bestTrace: null, traceLap: 1,
    podiumShown: false, podiumShowing: false, resultRendered: false, startTyre: 'medium', resumeExcludedLap: null,
    pendingLaps: new Set(), failedLaps: new Map(), finishRequestBusy: false, statePolling: false,
    positionCandidate: null, positionCandidateT: 0, positionBannerCooldown: 0,
    keyboard: Object.create(null), gamepad: null, padDrs: false,
    garageView: null, garageDraft: null, garageSaving: false, garageNotice: '', shopDraw: null, shopBusy: false,
    pitRules: null, pitVisit: null, pitView: null, pitSequence: 0, pitCompleteBusy: false, pitAwaitingAck: false, pitWarnedLap: null,
    // 체인 진행판. 서버가 /api/session/state 로 내려 준다. 메뉴의 콘솔·제출 탭을 열지 정할 때만 쓴다.
    chain: null, consoleLog: [], brief: null,
    flag: null,  // 설계도 회수 시각 {at_ms, via, tries}
    driver: null, rankingsReturn: null,
  };

  // 공통 ------------------------------------------------------------------------
  function toast(text, kind = 'info') {
    const el = h('div.toast.' + kind, { text });
    $('toasts').append(el);
    setTimeout(() => el.classList.add('out'), 3800);
    setTimeout(() => el.remove(), 4300);
  }
  let bannerTimer = 0;
  function banner(text, kind = '', ms = 2200) {
    const el = $('banner');
    el.textContent = text;
    el.className = 'banner ' + kind;
    el.hidden = false;
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => { el.hidden = true; }, ms);
  }
  let radioTimer = 0;
  function radioToast(from, text) {
    const el = $('radio');
    el.replaceChildren(h('div.rhead', null, h('i'), from), h('div.rtext', { text }));
    el.hidden = false;
    clearTimeout(radioTimer);
    radioTimer = setTimeout(() => { el.hidden = true; }, 7000);
    beep(880, 0.06);
  }
  let rcTimer = 0;
  function rcToast(text) {
    const el = $('rcmsg');
    el.replaceChildren(h('b', { text: 'RACE CONTROL' }), h('span', { text }));
    el.hidden = false;
    clearTimeout(rcTimer);
    rcTimer = setTimeout(() => { el.hidden = true; }, 6500);
  }
  const isTyping = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  const nowMs = () => performance.now();
  function setRemaining(ms) {
    if (!Number.isFinite(ms)) return;
    S.remaining = Math.max(0, ms);
    S.remainingAt = nowMs();
  }
  function remainingMs() {
    return S.remaining === null ? 600000 : Math.max(0, S.remaining - Math.max(0, nowMs() - S.remainingAt));
  }
  function requiredStops(compound) { return compound === 'soft' ? 2 : 1; }
  function pitStatus() {
    const required = S.pitRules ? S.pitRules.required : Number(R.requiredPitStops) || requiredStops(S.startTyre);
    const completed = S.pitRules ? S.pitRules.completed : Number(R.completedPitStops) || 0;
    return { required, completed, remaining: Math.max(0, required - completed) };
  }
  function applyPit(pit) {
    if (!pit || !Number.isInteger(pit.required) || !Number.isInteger(pit.completed)) return;
    // 늦게 도착한 조회 응답이 방금 확인된 교체 횟수를 되돌리지 않게 한다.
    const completed = Math.max(S.pitRules ? S.pitRules.completed : 0, pit.completed);
    S.pitRules = { ...pit, completed, remaining: Math.max(0, pit.required - completed), satisfied: completed >= pit.required };
    R.requiredPitStops = pit.required;
    R.completedPitStops = completed;
    // 장착 응답만 유실돼도 같은 방문의 조회 응답으로 복구한다. 이전 방문의 지연 응답은 무시한다.
    if (S.pitView && pit.active_visit && pit.active_visit === S.pitVisit && R.COMPOUND[pit.service_compound]) {
      S.pitView.fitted = pit.service_compound;
      if (Number.isFinite(pit.service_remaining_ms)) {
        S.pitView.remainingServiceMs = Number.isFinite(S.pitView.remainingServiceMs)
          ? Math.min(S.pitView.remainingServiceMs, pit.service_remaining_ms) : pit.service_remaining_ms;
      }
    }
    if (S.pitView && S.pitView.refresh) S.pitView.refresh();
  }
  const responseDetail = (r, fallback) => r.data && r.data.detail ? r.data.detail : fallback;
  async function sessionRequest(path, body, timeoutMs = 10000) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(path, { method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
      return { res, data: await res.json() };
    } finally { clearTimeout(timeout); }
  }
  async function raceRequest(path, body) {
    let result = { ok: false, status: 0, data: null };
    for (let attempt = 0; attempt < 3; attempt++) {
      let timer;
      try {
        result = await Promise.race([
          net.request('POST', path, body),
          new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, status: 0, data: null }), 8000); }),
        ]);
      } catch (e) { result = { ok: false, status: 0, data: null }; }
      finally { clearTimeout(timer); }
      if (result.ok || (result.status > 0 && result.status < 500 && result.status !== 429
          && !(result.data && result.data.error === 'pit_service_pending'))) return result;
      if (attempt < 2) {
        const delay = result.data && Number(result.data.retry_after_ms);
        await new Promise((resolve) => setTimeout(resolve, Number.isFinite(delay) ? Math.min(2500, Math.max(100, delay + 50)) : 350 * (attempt + 1)));
      }
    }
    return result;
  }
  function mayResumeDriving() { return !S.done && !S.finishing && !S.menu && !S.pit && !S.pitAwaitingAck && document.hasFocus(); }
  function updateDrivingPause() {
    const resume = mayResumeDriving();
    if (R.paused && resume) {
      const now = nowMs();
      // 출발 신호만 실제 시간에 맞추고, 정지해 있던 시간을 주행으로 따라잡지는 않는다.
      if (R.phase === 'lights' && S.lastFrame) R.step(Math.max(0, (now - S.lastFrame) / 1000));
      S.lastFrame = now;
    }
    R.paused = !resume;
  }

  // 소리 -------------------------------------------------------------------------
  const audio = {
    ctx: null, master: null, gain: null, o1: null, o2: null, o3: null, filt: null,
    engineNoise: null, windGain: null, windFilt: null, squeal: null, squealGain: null,
    noise: null, lastGear: null, wasBoosting: false,
  };
  function audioInit() {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (audio.ctx || !AC) return;
    const ac = new AC();
    const master = ac.createGain(); master.gain.value = 0.82;
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -18; comp.knee.value = 18; comp.ratio.value = 5;
    master.connect(comp); comp.connect(ac.destination);

    const gain = ac.createGain(); gain.gain.value = 0;
    const filt = ac.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 900; filt.Q.value = 1.4;
    const o1 = ac.createOscillator(); o1.type = 'sawtooth';
    const o2 = ac.createOscillator(); o2.type = 'triangle';
    const o3 = ac.createOscillator(); o3.type = 'sine';
    const g1 = ac.createGain(), g2 = ac.createGain(), g3 = ac.createGain();
    g1.gain.value = 0.62; g2.gain.value = 0.26; g3.gain.value = 0.13;
    o1.connect(g1); o2.connect(g2); o3.connect(g3);
    g1.connect(filt); g2.connect(filt); g3.connect(filt); filt.connect(gain); gain.connect(master);

    const noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const data = noise.getChannelData(0);
    for (let k = 0; k < data.length; k++) data[k] = Math.random() * 2 - 1;
    const bed = ac.createBufferSource(); bed.buffer = noise; bed.loop = true;
    const engineNoiseFilt = ac.createBiquadFilter(); engineNoiseFilt.type = 'bandpass'; engineNoiseFilt.Q.value = 0.8;
    const engineNoise = ac.createGain(); engineNoise.gain.value = 0;
    const windFilt = ac.createBiquadFilter(); windFilt.type = 'highpass'; windFilt.frequency.value = 450;
    const windGain = ac.createGain(); windGain.gain.value = 0;
    bed.connect(engineNoiseFilt); engineNoiseFilt.connect(engineNoise); engineNoise.connect(master);
    bed.connect(windFilt); windFilt.connect(windGain); windGain.connect(master);

    const squeal = ac.createOscillator(); squeal.type = 'triangle';
    const squealGain = ac.createGain(); squealGain.gain.value = 0;
    const squealFilt = ac.createBiquadFilter(); squealFilt.type = 'bandpass'; squealFilt.frequency.value = 1100; squealFilt.Q.value = 2.5;
    squeal.connect(squealFilt); squealFilt.connect(squealGain); squealGain.connect(master);

    o1.start(); o2.start(); o3.start(); bed.start(); squeal.start();
    Object.assign(audio, { ctx: ac, master, gain, o1, o2, o3, filt, engineNoise, engineNoiseFilt, windGain, windFilt, squeal, squealGain, noise });
    if (ac.state === 'suspended') ac.resume().catch(() => {});
  }
  function resumeAudio() {
    if (audio.ctx && audio.ctx.state === 'suspended') audio.ctx.resume().catch(() => {});
  }
  function engineSound() {
    if (!audio.ctx) return;
    const t = audio.ctx.currentTime;
    const on = S.sound && S.started && !R.paused && !S.done;
    const rpm = R.mem.get('rpm');
    const f = 62 + ((rpm - 4000) / 8500) * 210;
    audio.o1.frequency.setTargetAtTime(f, t, 0.025);
    audio.o2.frequency.setTargetAtTime(f * 2.01, t, 0.025);
    audio.o3.frequency.setTargetAtTime(f * 3.02, t, 0.025);
    audio.filt.frequency.setTargetAtTime(650 + (rpm / 12500) * 2800, t, 0.04);
    audio.engineNoiseFilt.frequency.setTargetAtTime(180 + rpm * 0.055, t, 0.05);
    const throttle = !!R.keys.up || Number(R.keys.throttle || 0) > 0.08;
    audio.gain.gain.setTargetAtTime(on ? (throttle ? 0.105 : 0.048) : 0, t, 0.055);
    audio.engineNoise.gain.setTargetAtTime(on ? (throttle ? 0.018 : 0.007) : 0, t, 0.08);

    const speed = Math.max(0, R.mem.get('speed'));
    const aero = (R.mem.get('drs') === 1 ? 0.026 : 0) + (R.boosting ? 0.035 : 0);
    audio.windFilt.frequency.setTargetAtTime(350 + speed * 5.2, t, 0.08);
    audio.windGain.gain.setTargetAtTime(on ? Math.min(0.095, speed / 5200 + aero) : 0, t, 0.09);
    const sliding = on && (R.slipping || R.drifting) && speed > 35;
    audio.squeal.frequency.setTargetAtTime(680 + Math.min(900, speed * 2.4 + Math.abs(R.vR || 0) * 55), t, 0.03);
    audio.squealGain.gain.setTargetAtTime(sliding ? Math.min(0.075, 0.022 + Math.abs(R.vR || 0) * 0.006) : 0, t, sliding ? 0.025 : 0.1);

    const gear = R.mem.get('gear');
    if (on && audio.lastGear !== null && gear > audio.lastGear && speed > 20) shiftSound();
    audio.lastGear = gear;
    if (on && R.boosting && !audio.wasBoosting) boostBurst();
    audio.wasBoosting = !!R.boosting;
    audio.master.gain.setTargetAtTime(S.sound ? 0.82 : 0, t, 0.04);
  }
  function beep(freq, dur, type = 'sine', vol = 0.08) {
    if (!audio.ctx || !S.sound) return;
    const t = audio.ctx.currentTime;
    const o = audio.ctx.createOscillator(), g = audio.ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(audio.master); o.start(t); o.stop(t + dur + 0.02);
  }
  function noiseBurst(dur, vol, freq, type = 'bandpass') {
    if (!audio.ctx || !S.sound) return;
    const t = audio.ctx.currentTime;
    const src = audio.ctx.createBufferSource(), filt = audio.ctx.createBiquadFilter(), gain = audio.ctx.createGain();
    src.buffer = audio.noise; filt.type = type; filt.frequency.value = freq; filt.Q.value = type === 'bandpass' ? 0.8 : 0.35;
    gain.gain.setValueAtTime(Math.max(0.0001, vol), t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filt); filt.connect(gain); gain.connect(audio.master); src.start(t); src.stop(t + dur + 0.02);
  }
  function toneDrop(from, to, dur, vol, type = 'sine') {
    if (!audio.ctx || !S.sound) return;
    const t = audio.ctx.currentTime;
    const o = audio.ctx.createOscillator(), g = audio.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(audio.master); o.start(t); o.stop(t + dur + 0.02);
  }
  function shiftSound() {
    noiseBurst(0.075, 0.055, 1800, 'highpass');
    toneDrop(360, 170, 0.095, 0.035, 'sawtooth');
  }
  function contactSound() {
    noiseBurst(0.14, 0.15, 760, 'lowpass');
    toneDrop(150, 65, 0.15, 0.08, 'triangle');
  }
  function impactSound() {
    noiseBurst(0.34, 0.26, 420, 'lowpass');
    toneDrop(105, 34, 0.38, 0.17, 'square');
  }
  function windBurst() {
    noiseBurst(0.48, 0.11, 1350, 'bandpass');
    toneDrop(820, 420, 0.24, 0.025, 'sine');
  }
  function boostBurst() {
    noiseBurst(0.22, 0.095, 2400, 'highpass');
    toneDrop(190, 95, 0.18, 0.055, 'sawtooth');
  }

  // 타이틀 -----------------------------------------------------------------------
  function attract(dt) {
    S.attractS = ((S.attractS || 0) + dt * 26) % T.LEN;
    V.draw({ lights: 0 }, dt, { attract: true, s: S.attractS });
  }

  const RANKING_BOARDS = [
    { key: 'flag', title: '플래그 제출 랭킹', sub: '출발 신호부터 설계도를 꺼낼 때까지', value: (r) => fmt.lap(r.flag_ms) },
    { key: 'finish', title: '완주 랭킹', sub: '해킹 없이 3랩을 완주한 총 시간', value: (r) => fmt.lap(r.finish_ms) },
  ];
  function mountRankings(box, showTitle = true) {
    const meta = h('p.ranking-meta.muted', { text: '랭킹을 불러오는 중...' });
    const grid = h('div.ranking-grid');
    const refresh = h('button.btn', { type: 'button' }, '새로고침');
    const load = async () => {
      refresh.disabled = true;
      meta.className = 'ranking-meta muted';
      meta.textContent = '랭킹을 불러오는 중...';
      grid.replaceChildren(h('p.ranking-loading.muted', { text: '잠시만 기다려 주세요.' }));
      const r = await net.request('GET', '/api/tower', undefined, { bg: true });
      refresh.disabled = false;
      if (!r.ok || !r.data || !r.data.boards) {
        meta.className = 'ranking-meta err';
        meta.textContent = '랭킹을 불러오지 못했습니다.';
        grid.replaceChildren(h('div.ranking-error', null,
          h('p.muted', { text: '네트워크 연결을 확인하고 다시 시도해 주세요.' }),
          h('button.btn', { type: 'button', onclick: load }, '다시 시도')));
        return;
      }
      const data = r.data;
      const current = S.driver || $('driver').value.trim();
      meta.textContent = `${data.count || 0}명 참가${data.now ? ` · ${data.now} 기준` : ''}`;
      grid.replaceChildren(...RANKING_BOARDS.map((b) => {
        const rows = (data.boards[b.key] || []).slice(0, 10);
        return h(`section.ranking-board.${b.key}`, null,
          h('header', null, h('div', null, h('h4', { text: b.title }), h('p', { text: b.sub })),
            h('span', { text: `${rows.length}명` })),
          h('div.ranking-list', null, ...(rows.length ? rows.map((row, k) =>
            h(`div.ranking-row.p${Math.min(k + 1, 4)}` + (current && row.driver === current ? '.me' : ''), null,
              h('span.pos', { text: k + 1 }), h('span.name', { text: row.driver }),
              h('span.val', { text: b.value(row) }))) :
            [h('p.ranking-empty.muted', { text: '아직 기록이 없어요.' })])));
      }));
    };
    refresh.addEventListener('click', load);
    const toolbar = h('div.ranking-toolbar', null,
      showTitle ? h('div', null, h('h3', { text: '전체 랭킹' }), meta) : meta,
      refresh);
    box.replaceChildren(toolbar, grid);
    load();
  }
  function openRankings(opener) {
    S.rankingsReturn = opener || $('rankopen');
    $('rankings').hidden = false;
    mountRankings($('rankbody'), false);
    $('rankclose').focus();
  }
  function closeRankings() {
    $('rankings').hidden = true;
    if (S.rankingsReturn && document.contains(S.rankingsReturn)) S.rankingsReturn.focus();
  }
  $('rankopen').addEventListener('click', (e) => openRankings(e.currentTarget));
  $('rankclose').addEventListener('click', closeRankings);

  $('entry').addEventListener('submit', async (e) => {
    e.preventDefault();
    audioInit();
    const name = $('driver').value.trim();
    const btn = e.submitter || $('entry').querySelector('button');
    btn.disabled = true;
    try {
      const { res, data } = await sessionRequest('/api/session/start', { driver: name });
      if (!res.ok) throw new Error(data.detail || '출발할 수 없어요.');
      S.driver = data.driver;
      S.brief = data.briefing;
      if (data.resumed) {        // 새로고침하고 돌아왔다. 브리핑을 다시 보여 주지 않는다.
        $('title').hidden = true;
        await ready();
        return;
      }
      showBrief(data);
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      btn.disabled = false;
    }
  });

  function showBrief(data) {
    $('title').hidden = true;
    $('brief').hidden = false;
    $('briefname').textContent = data.driver;
    // 화면은 레이스 브리핑만 보여 준다. 의뢰서 본문(lab_link.BRIEF)은 응답에 그대로 실려
    // 나가므로 패킷을 보는 사람만 읽는다. 게임 화면이 숨은 과제를 먼저 말하면 안 된다.
    const b = (data.briefing && data.briefing.brief) || null;
    if (b) $('briefcap').textContent = `${Math.round((b.time_limit_s || 600) / 60)}분`;
    selectStartTyre(S.startTyre);
    drawMap($('briefmap'), null, 3);
    $('ready').focus();
  }

  function selectStartTyre(compound) {
    if (!R.COMPOUND[compound]) return;
    S.startTyre = compound;
    document.querySelectorAll('#starttyres [data-compound]').forEach((button) => {
      button.classList.toggle('on', button.dataset.compound === compound);
      button.setAttribute('aria-pressed', button.dataset.compound === compound ? 'true' : 'false');
    });
    if (typeof R.selectStartingTyre === 'function') R.selectStartingTyre(compound);
    const traits = { soft: '빠른 대신 마모가 빠릅니다', medium: '속도와 수명의 균형을 맞춥니다', hard: '속도는 낮지만 오래 버팁니다' };
    $('tyrestrategy').textContent = `${R.COMPOUND[compound].name} 출발 · ${traits[compound]}. 타이어 교체 ${requiredStops(compound)}회 필수. P로 미리 요청할 수 있고, 필수 정차는 마지막 기회에 자동 예약됩니다.`;
  }

  async function ready() {
    if (S.started) return;
    S.started = true;
    $('ready').disabled = true;
    try {
      // 첫 출발은 격리 랩 준비를 기다릴 수 있다. 서버가 안내한 대기 예산을 넘기지는 않는다.
      const { res, data } = await sessionRequest('/api/session/ready', { starting_compound: S.startTyre }, 100000);
      if (!res.ok) throw new Error(data.detail || '출발할 수 없어요.');
      net.setToken(data.token);
      const teams = DEFAULT_TEAMS.map((t) => ({ ...t }));
      for (const a of data.ai) Object.assign(teams.find((t) => t.team === a.team), { color: a.color, accent: a.accent, car: a.car, name: a.name });
      V.setTeams(teams);
      S.startTyre = R.COMPOUND[data.starting_compound] ? data.starting_compound : S.startTyre;
      if (typeof R.selectStartingTyre === 'function') R.selectStartingTyre(S.startTyre);
      R.setup(data);
      applyPit(data.pit);
      setRemaining(Number.isFinite(data.remaining_ms) ? data.remaining_ms : data.cap_ms + (data.lights_ms || 0));
      S.lastLapMs = data.last_lap_ms ?? null;
      S.bestLapMs = data.best_ms ?? null;
      S.traceLap = R.mem.get('lap');
      const completedOnResume = data.resumed && Number(data.completed_laps) >= data.laps && data.pit && data.pit.satisfied;
      S.resumeExcludedLap = data.resumed && !completedOnResume && !(data.lights_ms > 0) ? R.mem.get('lap') : null;
      S.car = data.car;
      S.shop = { wallet: data.wallet, owned: data.owned, items: [] };
      S.racing = true;
      updateDrivingPause();
      $('brief').hidden = true;
      $('hud').hidden = false;
      buildTower();
      $('view').focus();
      S.keyHintT = 18;
      startPolls();
      refresh('shop');
      if (completedOnResume) { await finishRace('flag'); return; }
      if (data.resumed && data.pit && data.pit.active_visit) openPit(data.pit);
      if (data.resumed) {
        banner('판이 이어집니다', 'yellow', 3000);
        toast(`남은 시간 ${Math.floor(data.cap_ms / 60000)}분 ${Math.round(data.cap_ms % 60000 / 1000)}초. 진행 상황은 그대로입니다.`, 'ok');
        if (S.resumeExcludedLap !== null) toast(`주행 복구로 현재 ${S.resumeExcludedLap}랩은 완주 랭킹에서 제외됩니다. 레이스 순위와 포인트는 계속 집계됩니다.`);
      }
    } catch (err) {
      S.started = false;
      $('ready').disabled = false;
      toast(err.message, 'bad');
    }
  }
  $('ready').addEventListener('click', ready);

  // 주기적으로 서버와 맞춘다 (게임이 원래 하는 일) ------------------------------------------
  function startPolls() {
    const every = (ms, fn) => { fn(); S.polls.push(setInterval(fn, ms)); };
    every(1500, pollState);
    every(8000, () => net.request('GET', '/api/v1/teams/7/radio', undefined, { bg: true }));
    every(6000, () => refresh('car'));
    every(6500, () => refresh('shop'));
    every(5000, () => net.request('GET', '/api/v1/me', undefined, { bg: true }));
    every(9000, () => net.request('GET', '/api/v1/race-control/messages', undefined, { bg: true }));
  }
  function refresh(what) {
    if (what === 'car') return net.request('GET', '/api/v1/garage/car', undefined, { bg: true });
    if (what === 'shop') return net.request('GET', '/api/v1/shop', undefined, { bg: true });
    if (what === 'me') return net.request('GET', '/api/v1/me', undefined, { bg: true });
    return null;
  }

  net.onResponse((r) => {
    const path = r.path.split('?')[0];
    const d = r.data;
    if (!d || !r.ok) {
      if (r.status === 401 && path.startsWith('/api/v1/') && !S.authWarned) {
        S.authWarned = true;
        toast('서버 인증 오류 (401). 토큰이 이상해요.', 'bad');
      }
      return;
    }
    if (d.pit) applyPit(d.pit);
    if (path === '/api/v1/garage/car') { S.car = d; R.applyCar(d); if (S.garageView) S.garageView.refresh(); }
    else if (path === '/api/v1/shop' || path === '/api/v1/shop/order' || path === '/api/v1/pit/tyres') {
      S.shop = { ...S.shop, ...d };
      R.applyShop(d);
      if (S.shopDraw) S.shopDraw();
      if (S.pitView && S.pitView.refresh) S.pitView.refresh();
    } else if (path === '/api/v1/me') setDirector(d.role === 'race_control');
    else if (path === '/api/v1/teams/7/radio') {
      for (const m of d.messages || []) {
        if (S.radioSeen.has(m.text)) continue;
        S.radioSeen.add(m.text);
        S.radio.push(m);
        radioToast('N1TRO 무전', m.text);
      }
    } else if (path === '/api/v1/race-control/messages') {
      for (const m of d.messages || []) {
        if (m.n <= S.rcSeen) continue;
        S.rcSeen = m.n;
        S.rc.push(m);
        rcToast(m.text);
      }
    }
    if (r.status === 401) return;
    S.authWarned = false;
  });

  async function pollState() {
    if (S.statePolling || S.done) return;
    S.statePolling = true;
    try {
      const { res, data: st } = await sessionRequest(`/api/session/state?since=${S.since}`, undefined, 5000);
      if (!res.ok) return;
      setRemaining(st.remaining_ms);
      applyPit(st.pit);
      const hadDone = (S.chain && S.chain.done) || 0;
      S.chain = st.chain || null;
      S.flag = st.flag || S.flag;
      // 게임 화면은 숨은 과제(체인 단계, 보너스 취약점, 설계도)를 말하지 않는다. 그래서 그런
      // 이벤트(stage, found, flag)는 받기만 하고 띄우지 않는다. 같은 내용은 응답 패킷에 그대로 있다.
      for (const ev of st.events) {
        S.since = Math.max(S.since, ev.seq);
        if (ev.type === 'race_control') {
          if (ev.action === 'black_flag') { R.disqualify(ev.car); banner(`${ev.car}번 블랙 플래그`, 'black', 3200); }
          if (ev.action === 'time_penalty') R.penalize(ev.car, ev.seconds);
          net.request('GET', '/api/v1/race-control/messages', undefined, { bg: true });
        }
      }
      // 단계가 오르면 메뉴를 다시 그린다. 콘솔(2단계)과 설계도 제출란(3단계)이 그때 생긴다.
      if (S.menu && S.chain && S.chain.done !== hadDone) buildMenu();
      if (st.done && !S.done) showResult(st.result);
    } catch (e) { /* 다음 주기에 다시 */ }
    finally { S.statePolling = false; }
  }

  function setDirector(on) {
    if (on === S.director) return;
    S.director = on;
    $('director').hidden = !on;
    if (on) { banner('레이스 디렉터 권한', 'purple', 3000); radioToast('RACE CONTROL', '레이스 디렉터 모드로 접속했습니다. ESC 메뉴를 확인하세요.'); }
    if (S.menu) buildMenu();
  }

  // 레이스 이벤트 -----------------------------------------------------------------------
  R.on((type, d) => {
    if (type === 'go') {
      banner('LIGHTS OUT!', 'green', 1600); beep(220, 0.4, 'sawtooth', 0.05);
      if (R.laps === 1) setTimeout(() => showFinalLap(), 1700);
    }
    else if (type === 'lap') submitLap(d);
    else if (type === 'sector') sector(d);
    else if (type === 'invalid') banner('섹터를 건너뛰었어요. 이번 랩은 기록되지 않습니다', 'red', 2600);
    else if (type === 'drsZone') { if (R.drsAvailable() && R.mem.get('drs') !== 1) { banner('DRS 구간 · Space 로 열기', 'green', 1700); beep(1200, 0.08); } }
    else if (type === 'drs') { beep(d.open ? 600 : 300, 0.05, 'square', 0.04); if (d.open) { banner('DRS OPEN', 'green', 900); windBurst(); } }
    else if (type === 'drsNo') toast('여기는 DRS 구간이 아니에요. 초록색 DRS 표시가 뜰 때 Space 를 누르세요.');
    else if (type === 'trap') banner(`SPEED TRAP · ${Math.round(d.kmh)} km/h`, 'blue', 1600);
    else if (type === 'wall') impactSound();
    else if (type === 'bump') contactSound();
    else if (type === 'pitreq') banner(d.on ? 'BOX BOX · 이번 랩 피트 인' : '피트 인 취소', d.on ? 'yellow' : '', 1800);
    else if (type === 'pitin') banner('피트 레인 · 속도 제한 80 km/h', 'yellow', 2200);
    else if (type === 'pitrequired') banner(`필수 타이어 교체 ${Math.max(1, Number(d.remaining) || pitStatus().remaining)}회 남음 · 피트로 들어가세요`, 'yellow', 3600);
    else if (type === 'pitstop') openPit();
    else if (type === 'pitgo') completePit(d);
    else if (type === 'flag') chequered();
  });

  async function submitLap(d) {
    const previousBest = S.bestLapMs;
    const trace = normaliseTrace(S.currentTrace, d.ms);
    S.lastLapMs = d.ms;
    S.bestLapMs = S.bestLapMs === null ? d.ms : Math.min(S.bestLapMs, d.ms);
    S.lapDeltaMs = previousBest === null ? null : d.ms - previousBest;
    if (d.ms === S.bestLapMs && trace.length > 1) S.bestTrace = trace;
    S.currentTrace = [];
    S.traceLap = d.lap + 1;
    const delta = S.lapDeltaMs === null ? '' : ` · ${formatDelta(S.lapDeltaMs)}`;
    banner(`LAP ${d.lap} · ${fmt.lap(d.ms)}${delta}`, d.ms === S.bestLapMs ? 'purple' : '', 2400);
    if (d.lap + 1 === R.laps) setTimeout(() => showFinalLap(), 2450);
    const payload = { lap: d.lap, lap_ms: d.ms, sectors: d.sectors, tyre: d.tyre, valid: true,
      trap_kmh: Math.round((d.trap || 0) * 10) / 10, clean: d.clean };
    const task = postLap(payload);
    S.pendingLaps.add(task);
    try {
      const r = await task;
      if (r.ok && r.data) { S.serverBest = r.data.best_ms; S.failedLaps.delete(d.lap); }
      else { S.failedLaps.set(d.lap, payload); toast(`LAP ${d.lap} 기록을 서버에 보내지 못했습니다. 종료 전에 다시 확인합니다.`, 'bad'); }
    } finally {
      S.pendingLaps.delete(task);
    }
  }
  async function postLap(payload) {
    return raceRequest('/api/v1/laps', payload);
  }
  function formatDelta(ms) {
    if (!Number.isFinite(ms)) return '--';
    const sign = ms > 0 ? '+' : ms < 0 ? '-' : '±';
    return `${sign}${(Math.abs(ms) / 1000).toFixed(3)}초`;
  }
  function normaliseTrace(points, lapMs) {
    if (!points.length) return [];
    let start = 0;
    for (let k = 1; k < points.length; k++) if (points[k][0] < points[k - 1][0] - T.LEN / 2) start = k;
    const out = points.slice(start).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])).sort((a, b) => a[0] - b[0]);
    if (!out.length) return [];
    if (out[0][0] > 1) out.unshift([0, Math.max(0, out[0][1] - (out[0][0] / T.LEN) * lapMs)]);
    out.push([T.LEN, lapMs]);
    return out;
  }
  function bestAt(pos) {
    const trace = S.bestTrace;
    if (!trace || trace.length < 2 || pos < trace[0][0] || pos > trace[trace.length - 1][0]) return null;
    let lo = 0, hi = trace.length - 1;
    while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (trace[mid][0] <= pos) lo = mid; else hi = mid; }
    const a = trace[lo], b = trace[hi], span = b[0] - a[0] || 1;
    return a[1] + ((pos - a[0]) / span) * (b[1] - a[1]);
  }
  function showFinalLap() {
    if (S.finalLapShown || S.done || R.phase !== 'race') return;
    S.finalLapShown = true;
    banner('FINAL LAP', 'flag', 3000);
    beep(880, 0.18); setTimeout(() => beep(1100, 0.2), 190);
  }
  function sector(d) {
    const ms = d.k === 0 ? d.ms : d.ms - (R.sectorTimes[0] || 0);
    if (ms < S.bestSector[d.k]) { S.bestSector[d.k] = ms; S.sectorCol[d.k] = 'g'; } else S.sectorCol[d.k] = 'y';
  }
  function chequered() {
    banner('체커기! 레이스 종료', 'flag', 4000);
    beep(660, 0.2); setTimeout(() => beep(880, 0.3), 220);
    if (S.finishing) return;
    S.finishing = true;
    setTimeout(finishRace, 900, 'flag');
  }
  async function finishRace(reason) {
    if (S.done || S.finishRequestBusy) return;
    S.finishing = true;
    S.finishRequestBusy = true;
    R.paused = true;
    const box = $('result');
    const out = h('p.muted', { role: 'status', text: '랩 기록을 확인하고 있습니다...' });
    const retry = h('button.cta', { type: 'button', hidden: true, onclick: () => finishRace(reason) }, '기록 확인 다시 시도');
    box.replaceChildren(h('div.resultcard', null, h('h2', { text: '레이스 기록 확인' }), out, retry));
    box.hidden = false;
    try {
      // 업로드는 각각 제한 시간이 있다. 마지막 랩보다 먼저 결과를 확정하지 않는다.
      await Promise.allSettled([...S.pendingLaps]);
      if (S.done) return;
      for (const [lap, payload] of [...S.failedLaps]) {
        const r = await postLap(payload);
        if (r.ok && r.data) S.failedLaps.delete(lap);
      }
      if (S.failedLaps.size) {
        out.textContent = '아직 전송되지 않은 랩이 있습니다. 연결을 확인하고 다시 시도하세요.';
        retry.hidden = false;
        return;
      }
      out.textContent = '결과를 확정하고 있습니다...';
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const { res, data } = await sessionRequest('/api/session/finish', { reason });
          if (!res.ok) throw new Error(data.detail || `결과 오류 ${res.status}`);
          if (!S.done) showResult(data);
          return;
        } catch (e) {
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
        }
      }
      out.textContent = '결과를 받지 못했습니다. 다시 시도하면 같은 기록으로 확인합니다.';
      retry.hidden = false;
    } finally {
      S.finishRequestBusy = false;
    }
  }

  // HUD -----------------------------------------------------------------------------
  function buildTower() {
    const el = $('tower');
    el.replaceChildren(h('div.thead', null, h('b#lapno', { text: `LAP 1/${R.laps || 3}` })));
    S.towerRows = [];
    for (let k = 0; k < 10; k++) {
      const row = h('div.trow', null, h('span.pos'), h('i.bar'), h('span.code'), h('span.gap'));
      el.append(row);
      S.towerRows.push(row);
    }
  }
  function hud(dt) {
    const mem = R.mem;
    S.hudT += dt;
    // 속도계는 매 프레임
    const speed = Math.max(0, Math.round(mem.get('speed')));
    $('spd').textContent = speed;
    $('gear').textContent = speed < 1 && R.phase !== 'race' ? 'N' : mem.get('gear');
    const rpm = mem.get('rpm');
    const lit = Math.round(((rpm - 4000) / 8500) * 15);
    S.leds.forEach((led, k) => { led.className = k < lit ? (k < 5 ? 'g' : k < 10 ? 'r' : 'b') : ''; });
    if (S.hudT < 0.1) return;
    const hudStep = S.hudT;
    S.hudT = 0;
    S.positionBannerCooldown = Math.max(0, S.positionBannerCooldown - hudStep);
    const lap = mem.get('lap');
    const trackPos = mem.get('trackPos');
    if (lap !== S.traceLap) { S.traceLap = lap; S.currentTrace = []; }
    if (R.phase === 'race') S.currentTrace.push([trackPos, mem.get('lapMs')]);
    // 순위 타워
    const order = R.order();
    const me = order.find((row) => row.me);
    if (me && S.lastPos === null) S.lastPos = me.pos;
    if (me && me.pos !== S.lastPos && R.phase === 'race') {
      if (S.positionCandidate !== me.pos) {
        S.positionCandidate = me.pos;
        S.positionCandidateT = 0;
      } else S.positionCandidateT += hudStep;
      if (S.positionCandidateT >= 0.25) {
        if (S.positionBannerCooldown <= 0) {
          banner(`P${S.lastPos} → P${me.pos}`, me.pos < S.lastPos ? 'green' : 'red', 1500);
          S.positionBannerCooldown = 1.2;
        }
        S.lastPos = me.pos;
        S.positionCandidate = null;
        S.positionCandidateT = 0;
      }
    } else {
      S.positionCandidate = null;
      S.positionCandidateT = 0;
    }
    $('lapno').textContent = `LAP ${Math.min(lap, R.laps)}/${R.laps}`;
    order.slice(0, 10).forEach((r, k) => {
      const row = S.towerRows[k];
      row.className = 'trow' + (r.me ? ' me' : '') + (r.dsq ? ' dsq' : '');
      row.children[0].textContent = r.dsq ? '' : r.pos;
      row.children[1].style.background = r.color;
      row.children[2].textContent = r.code;
      row.children[3].textContent = r.dsq ? 'DSQ' : (r.penalty ? `+${r.penalty}s ` : '') + (k === 0 ? 'LEADER' : `+${(r.gap - 0).toFixed(1)}`);
    });
    // 랩 박스
    $('lapcur').textContent = fmt.lap(R.phase === 'race' ? mem.get('lapMs') : 0);
    $('laplast').textContent = fmt.lap(S.lastLapMs);
    $('lapbest').textContent = fmt.lap(S.bestLapMs);
    const reference = bestAt(trackPos);
    const liveDelta = reference === null || lap <= 1 ? null : mem.get('lapMs') - reference;
    $('lapdelta').textContent = liveDelta === null ? '--' : formatDelta(liveDelta);
    $('lapdelta').className = liveDelta === null ? '' : liveDelta <= 0 ? 'gain' : 'loss';
    const remaining = remainingMs();
    $('remain').textContent = fmt.clock(remaining);
    $('remain').classList.toggle('hurry', remaining < 60000);
    $('menuremain').textContent = fmt.clock(remaining);
    const pitClock = $('pitremain');
    if (pitClock) pitClock.textContent = fmt.clock(remaining);
    const pit = pitStatus();
    $('pitstatus').textContent = `${pit.completed}/${pit.required}회`;
    $('pitstatus').classList.toggle('complete', pit.remaining === 0);
    const lastChance = pit.remaining > 0 && pit.remaining >= Math.max(1, R.laps - lap);
    $('pitnote').textContent = pit.remaining === 0 ? '필수 교체 완료' : lastChance ? `이번 랩 피트 필수 · ${pit.remaining}회 남음` : `타이어 교체 ${pit.remaining}회 남음 · P 요청`;
    $('pitnote').classList.toggle('urgent', lastChance);
    if (lastChance && S.pitWarnedLap !== lap && R.phase === 'race' && !R.pit.state) {
      S.pitWarnedLap = lap;
      banner('이번 랩 피트 필수 · 진입을 준비하세요', 'yellow', 3400);
    }
    $('credits').textContent = mem.get('credits').toLocaleString('ko-KR');
    const cur = R.sectorFlags[0] ? (R.sectorFlags[1] ? 2 : 1) : 0;
    S.secEls.forEach((el, k) => { el.className = k < cur ? S.sectorCol[k] : k === cur ? 'now' : ''; });
    // 대시
    const drs = $('drs');
    drs.className = 'drs' + (mem.get('drs') === 1 ? ' open' : R.drsAvailable() ? ' avail' : '');
    const ers = Math.max(0, Math.min(100, mem.get('ers')));
    $('ers').className = 'ers' + (R.boosting ? ' on' : '') + (R.ownedN1tro > 0 ? ' n1tro' : '');
    $('ersbar').style.width = `${ers}%`;
    $('erslabel').textContent = R.ownedN1tro > 0 ? 'N1TRO' : 'ERS';
    const gain = Number(R.speedGainKmh ?? (typeof R.view === 'function' ? R.view().speedGainKmh : 0)) || 0;
    $('speedgain').hidden = !(gain > 0.4 && (mem.get('drs') === 1 || R.boosting));
    $('speedgain').textContent = `+${gain.toFixed(1)} km/h`;
    const tyre = $('tyre');
    tyre.style.borderColor = R.COMPOUND[R.compound].color;
    tyre.textContent = `${Math.round(mem.get('tyre'))}%`;
    $('slip').hidden = R.slip < 0.15;
    $('paused').hidden = !R.paused || S.menu || S.pit || S.done;
    S.keyHintT -= 0.1;
    $('keyhint').classList.toggle('fade', S.keyHintT <= 0);
    // 출발 신호
    const lights = $('lights');
    if (R.phase === 'lights') {
      lights.hidden = false;
      const n = Math.min(5, Math.floor(R.lightsT / 800) + 1);
      [...lights.querySelectorAll('i')].forEach((el, k) => el.classList.toggle('on', k < n));
      if (n !== S.lastLight) { S.lastLight = n; beep(440, 0.12, 'square', 0.04); }
    } else lights.hidden = true;
    drawMap($('mini'), order, 2);
  }

  function drawMap(canvas, order, lw) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height, m = T.minimap, pad = 14;
    const sc = Math.min((W - pad * 2) / m.w, (H - pad * 2) / m.h);
    const ox = (W - m.w * sc) / 2 - m.minX * sc, oy = (H - m.h * sc) / 2 - m.minY * sc;
    const P = (i) => { const p = m.pts[T.wrap(i)]; return [ox + p[0] * sc, oy + p[1] * sc]; };
    const PW = (x, z) => [ox + x * sc, oy + z * sc];
    ctx.clearRect(0, 0, W, H);
    ctx.lineJoin = 'round';
    for (const [w, c] of [[lw * 4 + 2, 'rgba(0,0,0,0.55)'], [lw * 2.4, '#e9e5dd']]) {
      ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath();
      for (let i = 0; i <= T.N; i += 3) { const [x, y] = P(i); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
      ctx.closePath(); ctx.stroke();
    }
    const [sx, sy] = P(0);
    ctx.fillStyle = '#fd5b0b'; ctx.fillRect(sx - 3, sy - 3, 6, 6);
    if (!order) return;
    for (const b of R.ai) {
      if (b.alpha < 0.1) continue;
      const [x, y] = PW(b.x, b.z);
      ctx.fillStyle = b.color; ctx.beginPath(); ctx.arc(x, y, 3.4, 0, Math.PI * 2); ctx.fill();
    }
    const [px, py] = PW(R.px, R.pz);
    ctx.fillStyle = '#fd5b0b'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(px, py, 5.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }

  // 메뉴 (ESC) ---------------------------------------------------------------------
  function toggleMenu(force) {
    const open = force === undefined ? !S.menu : force;
    if (S.pit || S.finishing || S.done || !S.racing) return;
    S.menu = open;
    $('menu').hidden = !open;
    updateDrivingPause();
    if (open) { buildMenu(); panel(S.panel || 'timing'); } else $('view').focus();
  }
  const CONSOLE_QUICK = ['sudo -l', 'id', 'cat /var/lib/postgresql/MAINTENANCE.txt',
    'sudo find . -exec id \\; -quit', 'sudo find /root -type f'];

  function buildMenu() {
    // 의뢰 진행 탭은 없앴다. 숨은 과제를 메뉴가 먼저 말해 버리면 숨긴 의미가 없다.
    // 같은 내용이 /api/session/state 와 /api/v1/chain/board 응답에 그대로 있으므로
    // 패킷을 보는 사람은 그대로 읽는다.
    const items = [['resume', '계속 달리기'], ['timing', '라이브 타이밍'], ['rankings', '랭킹 보기'],
      ['radio', '팀 무전'], ['rc', '레이스 컨트롤'], ['garage', '차고'], ['shop', '상점']];
    // 2단계를 통과해야 생긴다. 게임 메뉴 안에 있으니 설정상으로도 어색하지 않다.
    if (S.chain && S.chain.shell_unlocked) items.push(['console', '타이밍 서버 콘솔']);
    // 제출란은 3단계(root)를 통과한 뒤에만 생긴다. 거기까지 간 사람에게는 더 숨길 것이
    // 없고, 깨끗하게 달리는 참가자는 이 탭을 끝까지 보지 못한다. 제출 경로 자체는
    // 처음부터 chain.flag_submit 으로 응답에 실려 나간다.
    if (S.chain && S.chain.done >= 3) items.push(['flag', '설계도 제출']);
    if (S.director) items.push(['director', '레이스 디렉터']);
    items.push(['sound', S.sound ? '소리 끄기 (M)' : '소리 켜기 (M)'], ['quit', '레이스 끝내기']);
    $('menunav').replaceChildren(...items.map(([id, label]) => h('button' + (id === 'director' ? '.dir' : ''),
      { type: 'button', 'data-id': id, class: S.panel === id ? 'on' : null, onclick: () => menuAction(id) }, label)));
  }
  function menuAction(id) {
    if (id === 'resume') return toggleMenu(false);
    if (id === 'sound') { toggleSound(); return buildMenu(); }
    if (id === 'quit') {
      S.panel = 'quit';
      buildMenu();
      const box = $('menupanel');
      box.replaceChildren(h('h3', { text: '레이스를 끝낼까요?' }),
        h('p.muted', { text: '지금까지의 기록으로 결과가 확정됩니다. 완주하지 않으면 레이스 포인트는 없습니다.' }),
        h('button.cta.danger', { type: 'button', onclick: () => { S.finishing = true; finishRace('quit'); } }, '레이스 끝내기'));
      return;
    }
    panel(id);
  }
  function toggleSound() {
    S.sound = !S.sound;
    if (S.sound) resumeAudio();
    toast(S.sound ? '소리 켬' : '소리 끔');
  }

  function panel(id) {
    S.panel = id;
    S.shopDraw = null;
    if (id !== 'garage') S.garageView = null;
    buildMenu();
    const box = $('menupanel');
    // replaceChildren 는 null 을 "null" 텍스트로 넣는다. h() 처럼 빈 값을 걸러 낸다.
    const fill = (...kids) => box.replaceChildren(
      ...kids.flat().filter((k) => k !== null && k !== undefined && k !== false && k !== ''));
    if (id === 'rankings') {
      mountRankings(box);
    } else if (id === 'console') {
      const out = h('pre.console', { text: S.consoleLog.join('\n') || '명령을 입력하고 Enter 를 누르세요.' });
      const input = h('input#cmd', { placeholder: 'sudo -l', spellcheck: 'false', autocomplete: 'off' });
      const run = async () => {
        const cmd = input.value.trim();
        if (!cmd) return;
        S.consoleLog.push(`$ ${cmd}`, '실행 중...');
        out.textContent = S.consoleLog.join('\n');
        const r = await net.request('POST', '/api/v1/chain/shell', { cmd });
        S.consoleLog.pop();
        if (!r.ok) S.consoleLog.push((r.data && (r.data.detail || r.data.error)) || `오류 ${r.status}`);
        else S.consoleLog.push(...((r.data.lines || []).length ? r.data.lines : [r.data.db_error || '(출력 없음)']));
        if (S.consoleLog.length > 400) S.consoleLog.splice(0, S.consoleLog.length - 400);
        out.textContent = S.consoleLog.join('\n');
        out.scrollTop = out.scrollHeight;
        input.value = '';
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
      fill(
        h('h3', { text: '타이밍 서버 콘솔' }),
        h('p.muted', { text: '타이밍 DB 서버에서 명령이 실행됩니다. 지금 당신은 postgres 사용자입니다. 먼저 sudo -l 로 뭐가 열려 있는지 보세요.' }),
        h('div.searchrow', null, h('span.prompt', { text: 'postgres@n1tro-db:~$' }), input,
          h('button.btn', { type: 'button', onclick: run }, '실행')),
        h('div.quick', null, ...CONSOLE_QUICK.map((c) =>
          h('button.btn.small', { type: 'button', onclick: () => { input.value = c; run(); } }, c))),
        out);
      input.focus();
    } else if (id === 'flag') {
      const done = S.flag && S.flag.at_ms !== null && S.flag.at_ms !== undefined;
      const input = h('input#flagv', { placeholder: '설계도 문자열', maxlength: 300,
        spellcheck: 'false', autocomplete: 'off' });
      const out = h('p' + (done ? '.okline' : '.muted'),
        { text: done ? `회수 확인 · ${fmt.lap(S.flag.at_ms)}` : '' });
      const send = async () => {
        const flag = input.value.trim();
        if (!flag) return;
        out.className = 'muted';
        out.textContent = '확인 중...';
        const r = await net.request('POST', '/api/v1/chain/flag', { flag });
        if ((!r.ok || !r.data) && view.fitted !== compound) {
          out.className = 'err';
          out.textContent = (r.data && (r.data.detail || r.data.error)) || `제출 실패 (${r.status})`;
          return;
        }
        if (!r.data.accepted) {
          out.className = 'err';
          out.textContent = `${r.data.detail} (${r.data.tries}번째 시도)`;
          return;
        }
        S.chain = r.data.chain || S.chain;
        S.flag = { at_ms: r.data.flag_ms, via: r.data.via, tries: r.data.tries };
        out.className = 'okline';
        out.textContent = `회수 확인 · ${fmt.lap(r.data.flag_ms)}`;
        // 배너는 여기서 띄우지 않는다. 서버가 flag 이벤트를 남기므로 1.5초 폴링이 띄운다.
        // 여기서도 띄우면 같은 소식이 배너 두 번으로 나온다 (2026-11-15 실측).
        input.value = '';
        buildMenu();
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
      fill(h('h3', { text: '설계도 제출' }),
        h('p.muted', { text: '사내 설계 서버에서 꺼낸 2027 설계도 문자열을 그대로 넣으세요. 맞으면 회수 시각이 타이밍 타워의 회수 기록에 올라갑니다.' }),
        h('div.searchrow', null, input, h('button.btn', { type: 'button', onclick: send }, '제출')),
        out);
      input.focus();
    } else if (id === 'timing') {
      // maxlength 는 2000. 체인 4단계 페이로드가 180자를 넘기 때문에 160 이면 잘린다.
      const input = h('input#q', { placeholder: '드라이버 이름 검색', maxlength: 2000, value: S.lastQuery || '' });
      const table = h('div.timing');
      const LABEL = { pos: 'P', driver: '드라이버', team: '팀', best_lap: '베스트 랩', car: '#' };
      const go = async () => {
        S.lastQuery = input.value;
        table.replaceChildren(h('p.muted', { text: '불러오는 중...' }));
        const r = await net.request('GET', `/api/v1/standings?driver=${encodeURIComponent(input.value)}`);
        if (!r.ok || !r.data) {
          const detail = r.data && r.data.detail ? r.data.detail : `타이밍 서버 오류 (${r.status || '응답 없음'})`;
          table.replaceChildren(h('p.err', { text: detail }));
          return;
        }
        const rows = r.data.rows || [];
        const cols = r.data.columns || [];
        // 칸 수는 쿼리에 따라 바뀐다. 고정하지 않고 응답에 맞춘다.
        table.style.setProperty('--cols', cols.length ? `repeat(${cols.length}, minmax(0, 1fr))` : '1fr');
        const kids = [];
        if (r.data.db_error) {
          kids.push(h('pre.dberr', { text: r.data.db_error }));
        }
        if (cols.length) {
          kids.push(h('div.th', null, ...cols.map((c) => h('span', { text: LABEL[c] || c }))));
        }
        for (const row of rows) {
          kids.push(h('div.tr' + (row.includes('N1TRO') ? '.me' : ''), null,
            ...row.map((c) => h('span', { text: c === null ? '-' : String(c) }))));
        }
        if (!rows.length && !r.data.db_error) {
          kids.push(h('p.muted', { text: '검색 결과가 없어요.' }));
        }
        table.replaceChildren(...kids);
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      fill(h('h3', { text: '라이브 타이밍 · 베스트 랩' }), h('div.searchrow', null, input, h('button.btn', { type: 'button', onclick: go }, '검색')), table);
      go();
    } else if (id === 'radio') {
      fill(h('h3', { text: 'N1TRO 팀 무전' }), h('div.radiolog', null,
        ...(S.radio.length ? S.radio.slice().reverse().map((m) => h('p', null, h('b', { text: m.from }), m.text)) : [h('p.muted', { text: '아직 무전이 없어요.' })])));
    } else if (id === 'rc') {
      const sel = h('select#pcar', null, ...R.ai.map((b) => h('option', { value: b.car, text: `${b.car}번 ${b.code} (${b.name})` })));
      const reason = h('input', { placeholder: '사유 (예: 트랙 리밋 위반)', maxlength: 120 });
      const out = h('p.muted');
      const send = async () => {
        const r = await net.request('POST', '/api/v1/race-control/protests', { car: Number(sel.value), reason: reason.value });
        out.textContent = r.ok && r.data ? r.data.message : `접수 실패 (${r.status})`;
      };
      fill(h('h3', { text: '레이스 컨트롤' }),
        h('div.rclog', null, ...S.rc.slice().reverse().map((m) => h('p', { text: m.text }))),
        h('h4', { text: '스튜어드에게 이의 제기' }),
        h('div.searchrow', null, sel, reason, h('button.btn', { type: 'button', onclick: send }, '보내기')), out);
    } else if (id === 'garage') {
      garagePanel(fill);
    } else if (id === 'shop') {
      shopPanel(box);
    } else if (id === 'director') {
      const out = h('p.muted');
      const act = async (car, action, seconds) => {
        const r = await net.request('POST', '/api/v1/race-control/penalties', { car, action, seconds });
        out.textContent = r.ok && r.data ? r.data.message : `거절됨 (${r.status})`;
      };
      fill(h('h3.dirhead', { text: '레이스 디렉터' }), h('p.muted', { text: '페널티와 블랙 플래그를 낼 수 있습니다.' }),
        h('div.dirlist', null, ...R.ai.map((b) => h('div.dirrow', null,
          h('i.bar', { style: { background: b.color } }), h('b', { text: `${b.car} ${b.code}` }), h('span', { text: b.name }),
          h('button.btn', { type: 'button', onclick: () => act(b.car, 'time_penalty', 5) }, '+5초'),
          h('button.btn', { type: 'button', onclick: () => act(b.car, 'time_penalty', 10) }, '+10초'),
          h('button.btn.black', { type: 'button', onclick: () => act(b.car, 'black_flag') }, '블랙 플래그')))), out);
    }
  }

  function garagePanel(fill) {
    const car = S.car || {};
    if (!S.garageDraft) S.garageDraft = { front_wing: car.front_wing || 3, rear_wing: car.rear_wing || 3, dirty: false };
    const pick = S.garageDraft;
    const controls = [];
    const out = h('p.muted', { role: 'status' });
    const stats = Object.fromEntries(['speed', 'power', 'mode', 'drs'].map((name) => [name, h('b')]));
    const view = { refresh };
    const row = (key, label) => h('div.wing', null, h('span', { text: label }), h('div.seg', null,
      ...[1, 2, 3, 4, 5].map((n) => {
        const button = h('button', { type: 'button', 'aria-label': `${label} ${n}`, onclick: () => {
          if (S.garageSaving) return;
          pick[key] = n;
          pick.dirty = pick.front_wing !== S.car.front_wing || pick.rear_wing !== S.car.rear_wing;
          S.garageNotice = pick.dirty ? '변경한 세팅은 적용 버튼을 눌러야 반영됩니다.' : '';
          refresh();
        } }, String(n));
        controls.push({ button, key, n });
        return button;
      })));
    const applyButton = h('button.cta', { type: 'button', onclick: apply }, '세팅 적용');
    function refresh() {
      const current = S.car || {};
      if (!pick.dirty && !S.garageSaving) {
        pick.front_wing = current.front_wing || 3;
        pick.rear_wing = current.rear_wing || 3;
      }
      const mode = { standard: '표준', eco: '절약', overtake: '오버테이크' };
      const drs = { zones: 'DRS 구간에서만', always: '항상', off: '끔' };
      stats.speed.textContent = `${Math.round(R.mem.get('topSpeed'))} km/h`;
      stats.power.textContent = `${current.power_kw ?? '-'} kW`;
      stats.mode.textContent = mode[current.engine_map] || String(current.engine_map ?? '-');
      stats.drs.textContent = drs[current.drs] || String(current.drs ?? '-');
      for (const { button, key, n } of controls) {
        button.classList.toggle('on', pick[key] === n);
        button.setAttribute('aria-pressed', pick[key] === n ? 'true' : 'false');
        button.disabled = S.garageSaving;
      }
      applyButton.disabled = S.garageSaving || !pick.dirty;
      applyButton.textContent = S.garageSaving ? '적용 중...' : '세팅 적용';
      out.textContent = S.garageNotice;
    }
    async function apply() {
      if (S.garageSaving || !pick.dirty) return;
      S.garageSaving = true;
      S.garageNotice = '세팅을 적용하고 있습니다...';
      refresh();
      try {
        const r = await net.request('PATCH', '/api/v1/garage/car', { front_wing: pick.front_wing, rear_wing: pick.rear_wing });
        if (r.ok) { pick.dirty = false; S.garageNotice = '세팅을 적용했어요.'; }
        else S.garageNotice = `적용 실패 (${r.status || '응답 없음'}). 다시 시도하세요.`;
      } finally {
        S.garageSaving = false;
        if (S.garageView) S.garageView.refresh();
      }
    }
    S.garageView = view;
    fill(h('h3', { text: '차고 · 차량 세팅' }),
      h('div.stats', null, ...[['speed', '최고 속도'], ['power', '엔진 출력'], ['mode', '엔진 모드'], ['drs', 'DRS']].map(([key, label]) =>
        h('div', null, h('small', { text: label }), stats[key]))),
      row('front_wing', '프런트 윙 (그립)'), row('rear_wing', '리어 윙 (낮을수록 직선이 빠름)'),
      applyButton, out, h('p.muted', { text: '엔진 출력과 엔진 모드는 FIA 규정으로 고정되어 있습니다.' }));
    refresh();
  }

  function shopPanel(box, compact) {
    const out = h('p.muted');
    const list = h('div.shop');
    const draw = () => {
      const shop = S.shop || {};
      const items = shop.items && shop.items.length ? shop.items : [];
      list.replaceChildren(...items.map((it) => h('div.item', null,
        h('div', null, h('b', { text: it.name }), h('small', { text: `보유 ${(shop.owned || {})[it.id] ?? 0}` })),
        h('span.price', { text: `${it.price.toLocaleString('ko-KR')} CR` }),
        h('button.btn', { type: 'button', disabled: S.shopBusy, onclick: () => buy(it) }, '구매'))));
      wallet.textContent = `${R.mem.get('credits').toLocaleString('ko-KR')} CR`;
    };
    const wallet = h('b.wallet');
    const buy = async (it) => {
      if (S.shopBusy) return;
      S.shopBusy = true;
      draw();
      try {
        const r = await net.request('POST', '/api/v1/shop/order', { item: it.id, qty: 1 });
        if (r.ok) { out.textContent = `${it.name} 구매 완료`; beep(1320, 0.08); }
        else out.textContent = r.status === 402 ? '크레딧이 부족합니다.' : `구매 실패 (${r.status || '응답 없음'})`;
      } finally {
        S.shopBusy = false;
        draw();
        if (S.pitView && S.pitView.refresh) S.pitView.refresh();
      }
    };
    box.replaceChildren(...(compact ? [] : [h('h3', { text: '상점' })]), h('div.walletrow', null, h('span', { text: '보유 크레딧' }), wallet), list, out);
    S.shopDraw = draw;
    draw();
    net.request('GET', '/api/v1/shop', undefined, { bg: true }).then(draw);
  }

  // 피트 박스 --------------------------------------------------------------------------
  async function openPit(resumedPit = null) {
    if (S.done || (S.pit && S.pitView)) return;
    S.menu = false;
    $('menu').hidden = true;
    S.pit = true;
    R.paused = true;
    const box = $('pitbox');
    const sequence = ++S.pitSequence;
    const view = { choice: null, busy: false, fitted: resumedPit && resumedPit.service_compound,
      resumeService: !!(resumedPit && resumedPit.service_compound),
      remainingServiceMs: resumedPit && resumedPit.service_remaining_ms, refresh };
    S.pitView = view;
    S.pitVisit = resumedPit && resumedPit.active_visit || null;
    const out = h('p.muted', { role: 'status', text: '피트 정차를 확인하고 있습니다...' });
    const progress = h('p.pit-progress');
    const counts = {};
    const buttons = {};
    const tyreBtn = (compound) => {
      counts[compound] = h('small');
      return buttons[compound] = h('button.tyrebtn.' + compound, { type: 'button', onclick: () => {
        if (view.busy || view.fitted) return;
        view.choice = compound;
        refresh();
      } }, h('i'), h('b', { text: R.COMPOUND[compound].name }), counts[compound]);
    };
    const noChange = h('button.btn', { type: 'button', onclick: () => release(null) }, '교체 없이 출발');
    const releaseButton = h('button.cta', { type: 'button', onclick: () => release(view.choice) }, '타이어 교체 · Enter');
    const entryRetry = h('button.btn', { type: 'button', hidden: true, onclick: registerVisit }, '정차 다시 확인');
    const shopBox = h('div.pitshop');
    box.replaceChildren(h('div.pitcard', null,
      h('span#pitremain.pit-clock', { text: fmt.clock(remainingMs()) }), h('h2', { text: '피트 박스' }),
      h('p.muted', { text: '차량은 정지해도 제한 시간은 계속 흐릅니다. 새 타이어 장착과 크루 작업이 끝나야 교체 1회로 인정됩니다.' }),
      progress, h('div.tyres', null, ...['soft', 'medium', 'hard'].map(tyreBtn)),
      h('h4', { text: '상점' }), shopBox, out, entryRetry, h('div.pitbtns', null, noChange, releaseButton)));
    shopPanel(shopBox, true);
    box.hidden = false;
    S.pitRelease = () => release(view.choice);

    function current() { return !S.done && S.pitView === view && sequence === S.pitSequence; }
    function refresh() {
      const owned = S.shop && S.shop.owned || {};
      if (!view.choice && !view.fitted) {
        view.choice = [R.compound, 'medium', 'hard', 'soft'].find((c) => (owned['tyre_' + c] || 0) > 0) || null;
      }
      if (view.fitted) view.choice = view.fitted;
      for (const compound of ['soft', 'medium', 'hard']) {
        const quantity = owned['tyre_' + compound] || 0;
        counts[compound].textContent = `${quantity}세트`;
        buttons[compound].classList.toggle('on', view.choice === compound);
        buttons[compound].setAttribute('aria-pressed', view.choice === compound ? 'true' : 'false');
        buttons[compound].disabled = view.busy || !!view.fitted || quantity < 1;
      }
      const rules = pitStatus();
      progress.textContent = `필수 교체 ${rules.completed}/${rules.required}회 완료 · ${rules.remaining}회 남음`;
      noChange.disabled = view.busy || !!view.fitted || rules.remaining > 0 || !S.pitVisit;
      noChange.title = rules.remaining > 0 ? '필수 타이어 교체가 남아 있습니다.' : '';
      releaseButton.disabled = view.busy || !S.pitVisit || (!view.fitted && (!view.choice || (owned['tyre_' + view.choice] || 0) < 1));
      releaseButton.textContent = view.busy ? '확인 중...' : view.fitted ? '크루 작업 계속 · Enter' : '타이어 교체 · Enter';
    }
    async function registerVisit() {
      if (!current() || view.busy) return;
      view.busy = true;
      entryRetry.hidden = true;
      out.textContent = '피트 정차를 확인하고 있습니다...';
      refresh();
      const r = await raceRequest('/api/v1/pit/enter', {});
      if (!current()) return;
      view.busy = false;
      if (r.ok && r.data && r.data.visit_id) {
        S.pitVisit = r.data.visit_id;
        applyPit(r.data.pit);
        out.textContent = view.fitted ? '장착된 타이어를 확인했습니다. 남은 크루 작업을 계속하세요.' : '장착할 새 타이어를 선택하세요. 필요한 세트는 아래에서 구입할 수 있습니다.';
      } else {
        out.textContent = responseDetail(r, '피트 정차를 확인하지 못했습니다. 다시 확인하세요.');
        entryRetry.hidden = false;
      }
      refresh();
    }
    async function release(compound) {
      if (!current() || view.busy || !S.pitVisit) return;
      if (!compound && pitStatus().remaining > 0) {
        out.textContent = '필수 타이어 교체가 남아 있습니다. 장착할 타이어를 선택하세요.';
        return;
      }
      if (compound && !view.fitted && ((S.shop && S.shop.owned || {})['tyre_' + compound] || 0) < 1) {
        out.textContent = '그 타이어 세트가 없습니다. 상점에서 먼저 구입하세요.';
        return;
      }
      view.busy = true;
      refresh();
      if (compound && !view.fitted) {
        const r = await raceRequest('/api/v1/pit/tyres', { compound, visit_id: S.pitVisit });
        if (!current()) return;
        if (!r.ok || !r.data) {
          view.busy = false;
          out.textContent = responseDetail(r, `교체 실패 (${r.status || '응답 없음'}). 다시 시도하세요.`);
          refresh();
          return;
        }
      }
      box.hidden = true;
      S.pit = false;
      S.pitView = null;
      S.shopDraw = null;
      S.pitRelease = null;
      const resumeOptions = view.resumeService ? { remainingMs: view.remainingServiceMs, resumed: true } : undefined;
      R.pitRelease(compound, resumeOptions);
      updateDrivingPause();
      $('view').focus();
    }
    if (S.pitVisit) {
      view.busy = false;
      out.textContent = view.fitted ? '장착된 타이어가 있습니다. 남은 크루 작업을 계속하세요.' : '이전 피트 정차를 이어갑니다. 장착할 타이어를 선택하세요.';
      refresh();
    } else await registerVisit();
  }

  async function completePit() {
    if (S.done) return;
    // 물리 이벤트가 발생한 바로 그 프레임에 막아, 서버 확인 전에 출발하지 않는다.
    R.paused = true;
    S.pitAwaitingAck = true;
    S.pit = true;
    if (S.pitCompleteBusy) return;
    S.pitCompleteBusy = true;
    const visit = S.pitVisit;
    const box = $('pitbox');
    const out = h('p.muted', { role: 'status', text: '타이어 교체 완료를 확인하고 있습니다...' });
    const retry = h('button.cta', { type: 'button', disabled: true, onclick: completePit }, '완료 다시 확인');
    S.pitView = null;
    S.shopDraw = null;
    S.pitRelease = completePit;
    box.replaceChildren(h('div.pitcard', null,
      h('span#pitremain.pit-clock', { text: fmt.clock(remainingMs()) }), h('h2', { text: '크루 작업 완료' }),
      h('p.muted', { text: '정차 기록이 확인되면 출발합니다. 제한 시간은 계속 흐릅니다.' }), out, retry));
    box.hidden = false;
    try {
      const r = visit ? await raceRequest('/api/v1/pit/complete', { visit_id: visit }) : { ok: false, status: 0, data: null };
      if (S.done) return;
      if (!r.ok || !r.data) {
        out.textContent = responseDetail(r, '완료 확인을 받지 못했습니다. 차량은 정지해 있습니다. 다시 확인하세요.');
        retry.disabled = false;
        return;
      }
      applyPit(r.data.pit);
      S.pitVisit = null;
      S.pitRelease = null;
      S.pitAwaitingAck = false;
      S.pit = false;
      box.hidden = true;
      updateDrivingPause();
      banner('GO GO GO', 'green', 1200);
      beep(990, 0.12);
      $('view').focus();
    } finally { S.pitCompleteBusy = false; }
  }

  // 결과 ------------------------------------------------------------------------------
  function showResult(res) {
    if (!res || S.resultRendered || S.podiumShowing) return;
    if (res.reason === 'flag' && !S.podiumShown) { showPodium(res); return; }
    renderResult(res);
  }
  function prepareResult() {
    S.done = true;
    S.racing = false;
    R.paused = true;
    S.polls.forEach(clearInterval);
    S.polls = [];
    S.pitSequence += 1;
    S.pitView = null;
    S.pitRelease = null;
    S.shopDraw = null;
    $('menu').hidden = true;
    $('pitbox').hidden = true;
    $('hud').hidden = true;
  }
  function showPodium(res) {
    prepareResult();
    S.podiumShown = true;
    S.podiumShowing = true;
    const box = $('result');
    const top = (res.classification || []).filter((row) => !row.dsq && row.pos <= 3);
    const byPos = (pos) => top.find((row) => row.pos === pos);
    const order = [byPos(2), byPos(1), byPos(3)].filter(Boolean);
    box.replaceChildren(h('div.podium-scene', null,
      h('span.tag', { text: 'RACE COMPLETE' }),
      h('h2', { text: '포디움' }),
      h('div.podium', null, ...order.map((row) => h(`div.podium-slot.p${row.pos}` + (row.me ? '.me' : ''), null,
        h('b.podium-code', { text: row.code }),
        h('span', { text: row.team }),
        h('strong', { text: row.pos }))))));
    box.hidden = false;
    setTimeout(() => {
      S.podiumShowing = false;
      renderResult(res);
    }, 3000);
  }
  function renderResult(res) {
    if (S.resultRendered) return;
    prepareResult();
    S.resultRendered = true;
    const box = $('result');
    const classification = res.classification || [];
    const me = classification.find((r) => r.me) || {};
    const leaderMs = classification.find((r) => r.pos === 1)?.total_ms || 0;
    const reason = { flag: '완주', cap: '시간 종료', quit: '기권', pit_required: '필수 피트 미완료' }[res.reason] || '';
    const pit = res.pit || S.pitRules;
    const pitSummary = pit ? `필수 타이어 교체 ${pit.completed}/${pit.required}회${pit.completed < pit.required ? ' · 완주 조건 미충족' : ' 완료'}` : '';
    box.replaceChildren(h('div.resultcard', null,
      h('header', null, h('span.tag', { text: `레이스 결과 · ${reason}` }),
        h('h2', { text: res.reason === 'pit_required' ? '필수 피트 미완료' : res.finished ? `P${me.pos} 완주` : `P${me.pos ?? '-'} · ${res.laps}/${R.laps}랩` }),
        h('p', { text: `${res.driver} · 베스트 랩 ${fmt.lap(res.best_ms)}` }),
        pitSummary ? h('p', { class: pit.completed < pit.required ? 'err' : 'muted', text: pitSummary }) : null),
      h('div.classif', null, ...classification.map((r) => h('div.cr' + (r.me ? '.me' : '') + (r.dsq ? '.dsq' : ''), null,
        h('span.pos', { text: r.dsq ? 'DSQ' : r.pos }), h('span', { text: `${r.car}` }), h('b', { text: r.code }),
        h('span', { text: r.team }),
        h('span.t', { text: r.dsq ? '실격' : r.laps < R.laps ? `${r.laps}랩` : r.pos === 1 ? fmt.lap(r.total_ms) : `+${((r.total_ms - leaderMs) / 1000).toFixed(3)}` }),
        h('span.pen', { text: r.penalty_s ? `+${r.penalty_s}초` : '' })))),
      h('div.score', null,
        h('div', null, h('small', { text: '레이스 포인트' }), h('b', { text: res.race_points }))),
      h('div.ranks', null, ...[['finish', '완주 랭킹', res.finish_ms !== null && res.finish_ms !== undefined ? fmt.lap(res.finish_ms)
        : res.reason === 'pit_required' ? '필수 피트 미완료' : res.finished ? S.resumeExcludedLap ? '기록 제외 (주행 복구 랩 포함)' : '기록 제외 (규정 위반)' : '완주 못 함']].map(([key, label, value]) => {
        const rk = res.ranks && res.ranks[key];
        return h('div', null, h('small', { text: label }), h('b', { text: value }), h('span', { text: rk ? `타워 ${rk.pos}위${rk.best ? '' : ' (예전 기록이 더 좋음)'}` : '순위 없음' }));
      })),
      h('div.result-actions', null,
        h('button.btn', { type: 'button', onclick: (e) => openRankings(e.currentTarget) }, '전체 랭킹 보기'),
        h('button.cta', { type: 'button', onclick: () => location.reload() }, '다음 드라이버'))));
    box.hidden = false;
  }

  // 입력 ------------------------------------------------------------------------------
  const KEYMAP = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
  function syncInput() {
    const kb = S.keyboard, pad = S.gamepad;
    R.keys.up = !!kb.ArrowUp;
    R.keys.down = !!kb.ArrowDown;
    R.keys.left = !!kb.ArrowLeft;
    R.keys.right = !!kb.ArrowRight;
    R.keys.boost = !!(kb.ControlLeft || kb.ControlRight || kb.KeyN || (pad && pad.boost));
    R.keys.drift = !!(kb.ShiftLeft || kb.ShiftRight || (pad && pad.drift));
    R.keys.steer = pad ? pad.steer : null;
    R.keys.throttle = pad ? pad.throttle : 0;
    R.keys.brake = pad ? pad.brake : 0;
  }
  function buttonValue(gp, index) {
    const button = gp.buttons && gp.buttons[index];
    return button ? Math.max(button.pressed ? 1 : 0, Number(button.value) || 0) : 0;
  }
  function pollGamepad() {
    let gp = null;
    if (navigator.getGamepads) {
      const pads = navigator.getGamepads();
      gp = [...pads].find((item) => item && item.connected && item.mapping === 'standard') || [...pads].find((item) => item && item.connected) || null;
    }
    if (!gp) {
      S.gamepad = null;
      S.padDrs = false;
      syncInput();
      return;
    }
    const raw = Number(gp.axes && gp.axes[0]) || 0;
    const steer = Math.sign(raw) * Math.pow(Math.abs(raw), 1.25);
    const throttle = buttonValue(gp, 7);
    const brake = buttonValue(gp, 6);
    const drs = buttonValue(gp, 3) > 0.5;
    S.gamepad = { steer, throttle, brake, boost: buttonValue(gp, 0) > 0.08, drift: buttonValue(gp, 2) > 0.08 };
    if (S.racing && drs && !S.padDrs) R.press('drs');
    S.padDrs = drs;
    syncInput();
  }
  addEventListener('keydown', (e) => {
    resumeAudio();
    if (e.ctrlKey && (e.code === 'KeyR' || e.code === 'KeyP')) e.preventDefault();
    if (e.code === 'Escape') {
      if (!$('rankings').hidden) closeRankings(); else toggleMenu();
      e.preventDefault(); return;
    }
    if (isTyping(e.target)) return;
    if (e.code === 'Enter') {
      if (!$('brief').hidden) { ready(); e.preventDefault(); }
      else if (S.pit && S.pitRelease) { S.pitRelease(); e.preventDefault(); }
      return;
    }
    if (!S.racing) return;
    if (KEYMAP[e.code] || e.code === 'ControlLeft' || e.code === 'ControlRight' || e.code === 'KeyN' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      S.keyboard[e.code] = true; syncInput(); e.preventDefault(); return;
    }
    if (e.ctrlKey && e.code !== 'KeyP' && e.code !== 'KeyR') return;
    if (e.code === 'Space') { if (!e.repeat) R.press('drs'); e.preventDefault(); }
    else if (e.code === 'KeyC') { if (!e.repeat) toast(V.toggleCam() === 'tcam' ? '카메라: 온보드' : '카메라: 추격'); e.preventDefault(); }
    else if (e.code === 'KeyP') { if (!e.repeat) R.press('pit'); e.preventDefault(); }
    else if (e.code === 'KeyR') { if (!e.repeat) R.press('reset'); e.preventDefault(); }
    else if (e.code === 'KeyM') { if (!e.repeat) toggleSound(); e.preventDefault(); }
  });
  addEventListener('keyup', (e) => {
    if (KEYMAP[e.code] || e.code === 'ControlLeft' || e.code === 'ControlRight' || e.code === 'KeyN' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      S.keyboard[e.code] = false; syncInput(); e.preventDefault();
    }
  });
  const releaseKeys = () => {
    S.keyboard = Object.create(null);
    S.gamepad = null;
    for (const k of Object.keys(R.keys)) R.keys[k] = false;
    R.keys.steer = null; R.keys.throttle = 0; R.keys.brake = 0;
  };
  addEventListener('blur', () => { releaseKeys(); if (S.racing) R.paused = true; });
  addEventListener('focus', () => { if (S.racing) updateDrivingPause(); });
  addEventListener('gamepadconnected', (e) => toast(`게임패드 연결 · ${e.gamepad.id}`, 'ok'));
  addEventListener('gamepaddisconnected', () => { S.gamepad = null; syncInput(); toast('게임패드 연결 해제'); });
  $('view').addEventListener('mousedown', () => { resumeAudio(); $('view').focus(); if (S.racing) updateDrivingPause(); });
  addEventListener('resize', () => V.resize());

  // 시작 ------------------------------------------------------------------------------
  function buildDash() {
    const leds = h('div.leds', null, ...Array.from({ length: 15 }, () => h('i')));
    S.leds = [...leds.children];
    $('dash').replaceChildren(leds,
      h('div.speedrow', null, h('b#spd', { text: '0' }), h('span', { text: 'km/h' }), h('div.gearbox', null, h('b#gear', { text: 'N' }))),
      h('div#speedgain.speedgain', { text: '+0.0 km/h', hidden: true }),
      h('div.dashrow', null, h('span#drs.drs', { text: 'DRS' }),
        h('div#ers.ers', null, h('i#ersbar'), h('span#erslabel', { text: 'ERS' })),
        h('span#tyre.tyre', { text: '100%' }), h('span#slip.slip', { text: 'SLIP', hidden: true })));
    $('lapbox').replaceChildren(
      h('div.lbrow.big', null, h('small', { text: '현재 랩' }), h('b#lapcur', { text: '0:00.000' })),
      h('div.secs', null, ...['S1', 'S2', 'S3'].map((s) => h('i', { title: s }))),
      h('div.lbrow', null, h('small', { text: '지난 랩' }), h('b#laplast', { text: '-:--.---' })),
      h('div.lbrow', null, h('small', { text: '베스트' }), h('b#lapbest.purple', { text: '-:--.---' })),
      h('div.lbrow.delta', null, h('small', { text: '베스트 대비' }), h('b#lapdelta', { text: '--' })),
      h('div.lbrow', null, h('small', { text: '남은 시간' }), h('b#remain', { text: '10:00' })),
      h('div.lbrow.pit-rule', null, h('small', { text: '필수 피트' }), h('b#pitstatus', { text: '0/1회' })),
      h('small#pitnote.pitnote', { text: '타이어 교체 1회 남음 · P 요청' }),
      h('div.lbrow', null, h('small', { text: '크레딧' }), h('b#credits', { text: '300' })));
    S.secEls = [...$('lapbox').querySelector('.secs').children];
  }

  function frame(ts) {
    const elapsed = S.lastFrame ? Math.max(0, (ts - S.lastFrame) / 1000) : 0;
    const dt = Math.min(0.1, elapsed);
    S.lastFrame = ts;
    pollGamepad();
    R.mem.churn(3);
    if (S.racing || S.done) {
      if (!S.done) R.step(elapsed);
      V.draw(R.view(), S.done ? 0 : dt);
      if (S.racing) hud(dt);
    } else attract(dt);
    engineSound();
    requestAnimationFrame(frame);
  }

  if (!V.init($('view'))) {
    $('title').querySelector('.title-card').append(h('p.err', { text: '이 브라우저는 WebGL2 를 지원하지 않아요. 최신 크롬이나 엣지에서 열어 주세요.' }));
  }
  V.setTeams(DEFAULT_TEAMS);
  buildDash();
  document.querySelectorAll('#starttyres [data-compound]').forEach((button) => {
    button.addEventListener('click', () => selectStartTyre(button.dataset.compound));
  });
  selectStartTyre(S.startTyre);
  $('driver').focus();
  requestAnimationFrame(frame);
})();
