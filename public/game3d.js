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
    shop: null, car: null, rc: [], rcSeen: 0, radio: [], radioSeen: new Set(), remaining: null, lastFrame: 0,
    attractZ: 0, hudT: 0, bestSector: [Infinity, Infinity, Infinity], sectorCol: ['', '', ''], polls: [], sound: true,
    lastLapMs: null, bestLapMs: null, serverBest: null, keyHintT: 0, finishing: false,
    // 레드팀 체인. 서버가 /api/session/state 로 내려 준다.
    chain: null, chainHints: [], debrief: null, found: {}, vulns: [], points: 0, consoleLog: [], brief: null,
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

  // 소리 -------------------------------------------------------------------------
  const audio = { ctx: null, gain: null, o1: null, o2: null, filt: null };
  function audioInit() {
    if (audio.ctx || !('AudioContext' in globalThis)) return;
    const ac = new AudioContext();
    const gain = ac.createGain(); gain.gain.value = 0;
    const filt = ac.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 900;
    const o1 = ac.createOscillator(); o1.type = 'sawtooth';
    const o2 = ac.createOscillator(); o2.type = 'square';
    const g2 = ac.createGain(); g2.gain.value = 0.35;
    o1.connect(filt); o2.connect(g2); g2.connect(filt); filt.connect(gain); gain.connect(ac.destination);
    o1.start(); o2.start();
    Object.assign(audio, { ctx: ac, gain, o1, o2, filt });
  }
  function engineSound() {
    if (!audio.ctx) return;
    const t = audio.ctx.currentTime;
    const on = S.sound && S.started && !R.paused && !S.done;
    const rpm = R.mem.get('rpm');
    const f = 55 + ((rpm - 4000) / 8500) * 190 * (R.boostT > 0 ? 1.15 : 1);
    audio.o1.frequency.setTargetAtTime(f, t, 0.03);
    audio.o2.frequency.setTargetAtTime(f / 2, t, 0.03);
    audio.filt.frequency.setTargetAtTime(600 + (rpm / 12500) * 1800, t, 0.05);
    audio.gain.gain.setTargetAtTime(on ? (R.keys.up ? 0.07 : 0.035) : 0, t, 0.06);
  }
  function beep(freq, dur, type = 'sine', vol = 0.08) {
    if (!audio.ctx || !S.sound) return;
    const t = audio.ctx.currentTime;
    const o = audio.ctx.createOscillator(), g = audio.ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(audio.ctx.destination); o.start(t); o.stop(t + dur + 0.02);
  }

  // 타이틀 -----------------------------------------------------------------------
  function attract(dt) {
    S.attractS = ((S.attractS || 0) + dt * 26) % T.LEN;
    V.draw({ lights: 0 }, dt, { attract: true, s: S.attractS });
  }

  $('entry').addEventListener('submit', async (e) => {
    e.preventDefault();
    audioInit();
    const name = $('driver').value.trim();
    const btn = e.submitter || $('entry').querySelector('button');
    btn.disabled = true;
    try {
      const res = await fetch('/api/session/start', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driver: name }), credentials: 'same-origin' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || '출발할 수 없어요.');
      S.brief = data.briefing;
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
    // 의뢰서 본문은 서버가 준 brief 로 채운다 (lab_link.BRIEF).
    const b = (data.briefing && data.briefing.brief) || null;
    if (b) {
      const mins = Math.round((b.time_limit_s || 600) / 60);
      $('briefcap').textContent = `${mins}분`;
      $('briefgoal').textContent = b.goal;
      $('briefscope').replaceChildren(
        ...(b.scope_in || []).map((x) => h('li', null, h('b', { text: '범위 안' }), ` ${x}`)),
        ...(b.scope_out || []).map((x) => h('li.muted', null, h('b', { text: '범위 밖' }), ` ${x}`)));
      $('briefrules').replaceChildren(
        ...(b.rules || []).map((x) => h('li', { text: x })),
        h('li.muted', { text: b.note || '' }));
    }
    drawMap($('briefmap'), null, 3);
    $('ready').focus();
  }

  async function ready() {
    if (S.started) return;
    S.started = true;
    $('ready').disabled = true;
    try {
      const res = await fetch('/api/session/ready', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: '{}', credentials: 'same-origin' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || '출발할 수 없어요.');
      net.setToken(data.token);
      const teams = DEFAULT_TEAMS.map((t) => ({ ...t }));
      for (const a of data.ai) Object.assign(teams.find((t) => t.team === a.team), { color: a.color, accent: a.accent, car: a.car, name: a.name });
      V.setTeams(teams);
      R.setup(data);
      S.car = data.car;
      S.shop = { wallet: data.wallet, owned: data.owned, items: [] };
      S.racing = true;
      $('brief').hidden = true;
      $('hud').hidden = false;
      buildTower();
      $('view').focus();
      S.keyHintT = 18;
      startPolls();
      refresh('shop');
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
    if (path === '/api/v1/garage/car') { S.car = d; R.applyCar(d); if (S.menu && S.panel === 'garage') panel('garage'); }
    else if (path === '/api/v1/shop' || path === '/api/v1/shop/order' || path === '/api/v1/pit/tyres') {
      S.shop = { ...S.shop, ...d };
      R.applyShop(d);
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
    try {
      const res = await fetch(`/api/session/state?since=${S.since}`, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) return;
      const st = await res.json();
      S.remaining = st.remaining_ms;
      S.points = st.points;
      const hadShell = !!(S.chain && S.chain.shell_unlocked);
      S.chain = st.chain || null;
      S.chainHints = st.chain_hints || [];
      S.debrief = st.chain_debrief || null;
      S.found = st.found || {};
      S.vulns = st.vulns || [];
      for (const ev of st.events) {
        S.since = Math.max(S.since, ev.seq);
        if (ev.type === 'race_control') {
          if (ev.action === 'black_flag') { R.disqualify(ev.car); banner(`${ev.car}번 블랙 플래그`, 'black', 3200); }
          if (ev.action === 'time_penalty') R.penalize(ev.car, ev.seconds);
          net.request('GET', '/api/v1/race-control/messages', undefined, { bg: true });
        } else if (ev.type === 'stage') {
          banner(`${STAGE_NO[ev.stage] || ev.stage}단계 통과 · ${ev.title} +${ev.worth}`, 'green', 4200);
          radioToast('CLIENT', `${ev.impact} (${ev.cwe})`);
          beep(880, 0.18, 'square', 0.05);
        } else if (ev.type === 'hint') {
          radioToast(`${STAGE_NO[ev.stage] || ev.stage}단계 힌트 ${ev.level}`, ev.text);
        } else if (ev.type === 'found') {
          banner(`보너스 발견 · ${ev.title} +${ev.worth}`, 'purple', 3200);
        }
      }
      // 2단계를 통과하면 메뉴에 타이밍 서버 콘솔이 생긴다.
      if (!hadShell && S.chain && S.chain.shell_unlocked) {
        radioToast('CLIENT', '타이밍 DB 서버에 셸이 열렸습니다. Esc 메뉴에 콘솔이 생겼어요.');
        if (S.menu) buildMenu();
      }
      if (S.menu && (S.panel === 'brief' || S.panel === 'console')) refreshOpenPanel();
      if (st.done && !S.done) showResult(st.result);
    } catch (e) { /* 다음 주기에 다시 */ }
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
    if (type === 'go') { banner('LIGHTS OUT!', 'green', 1600); beep(220, 0.4, 'sawtooth', 0.05); }
    else if (type === 'lap') submitLap(d);
    else if (type === 'sector') sector(d);
    else if (type === 'invalid') banner('섹터를 건너뛰었어요. 이번 랩은 기록되지 않습니다', 'red', 2600);
    else if (type === 'drsZone') { if (R.drsAvailable() && R.mem.get('drs') !== 1) { banner('DRS 구간 · Space 로 열기', 'green', 1700); beep(1200, 0.08); } }
    else if (type === 'drs') { beep(d.open ? 600 : 300, 0.05, 'square', 0.04); if (d.open) banner('DRS OPEN', 'green', 900); }
    else if (type === 'drsNo') toast('여기는 DRS 구간이 아니에요. 초록색 DRS 표시가 뜰 때 Space 를 누르세요.');
    else if (type === 'trap') banner(`SPEED TRAP · ${Math.round(d.kmh)} km/h`, 'blue', 1600);
    else if (type === 'wall') beep(70, 0.25, 'square', 0.12);
    else if (type === 'pitreq') banner(d.on ? 'BOX BOX · 이번 랩 피트 인' : '피트 인 취소', d.on ? 'yellow' : '', 1800);
    else if (type === 'pitin') banner('피트 레인 · 속도 제한 80 km/h', 'yellow', 2200);
    else if (type === 'pitstop') openPit();
    else if (type === 'pitgo') { banner('GO GO GO', 'green', 1200); beep(990, 0.12); }
    else if (type === 'flag') chequered();
  });

  async function submitLap(d) {
    S.lastLapMs = d.ms;
    S.bestLapMs = S.bestLapMs === null ? d.ms : Math.min(S.bestLapMs, d.ms);
    banner(`LAP ${d.lap} · ${fmt.lap(d.ms)}`, d.ms === S.bestLapMs ? 'purple' : '', 2400);
    const r = await net.request('POST', '/api/v1/laps', { lap: d.lap, lap_ms: d.ms, sectors: d.sectors, tyre: d.tyre, valid: true,
      trap_kmh: Math.round((d.trap || 0) * 10) / 10, clean: d.clean });
    if (r.ok && r.data) S.serverBest = r.data.best_ms;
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
    setTimeout(finishRace, 3500, 'flag');
  }
  async function finishRace(reason) {
    try {
      const res = await fetch('/api/session/finish', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }), credentials: 'same-origin' });
      const data = await res.json();
      if (res.ok) showResult(data);
    } catch (e) { toast('결과를 받지 못했어요. 잠시 뒤 다시 확인합니다.', 'bad'); }
  }

  // HUD -----------------------------------------------------------------------------
  function buildTower() {
    const el = $('tower');
    el.replaceChildren(h('div.thead', null, h('b#lapno', { text: 'LAP 1/4' })));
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
    S.hudT = 0;
    // 순위 타워
    const order = R.order();
    $('lapno').textContent = `LAP ${Math.min(mem.get('lap'), R.laps)}/${R.laps}`;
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
    $('remain').textContent = S.remaining === null ? '7:00' : fmt.clock(S.remaining);
    $('remain').classList.toggle('hurry', S.remaining !== null && S.remaining < 60000);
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
    if (S.pit || S.done || !S.racing) return;
    S.menu = open;
    $('menu').hidden = !open;
    R.paused = open || !document.hasFocus();
    if (open) { buildMenu(); panel(S.panel || 'timing'); } else $('view').focus();
  }
  const STAGE_NO = { S1: '1', S2: '2', S3: '3', S4: '4' };
  const CONSOLE_QUICK = ['sudo -l', 'id', 'cat /var/lib/postgresql/MAINTENANCE.txt',
    'sudo find . -exec id \\; -quit', 'sudo find /root -type f'];
  function refreshOpenPanel() {
    // 콘솔은 다시 그리면 입력 중인 명령이 날아간다. 의뢰 진행판만 새로 그린다.
    if (S.panel === 'brief') panel('brief');
  }

  function buildMenu() {
    const items = [['resume', '계속 달리기'], ['brief', '의뢰 진행'], ['timing', '라이브 타이밍'],
      ['radio', '팀 무전'], ['rc', '레이스 컨트롤'], ['garage', '차고'], ['shop', '상점']];
    // 2단계를 통과해야 생긴다. 게임 메뉴 안에 있으니 설정상으로도 어색하지 않다.
    if (S.chain && S.chain.shell_unlocked) items.push(['console', '타이밍 서버 콘솔']);
    if (S.director) items.push(['director', '레이스 디렉터']);
    items.push(['sound', S.sound ? '소리 끄기 (M)' : '소리 켜기 (M)'], ['quit', '레이스 끝내기']);
    $('menunav').replaceChildren(...items.map(([id, label]) => h('button' + (id === 'director' ? '.dir' : ''),
      { type: 'button', 'data-id': id, class: S.panel === id ? 'on' : null, onclick: () => menuAction(id) }, label)));
  }
  function menuAction(id) {
    if (id === 'resume') return toggleMenu(false);
    if (id === 'sound') { toggleSound(); return buildMenu(); }
    if (id === 'quit') {
      // S.panel 을 안 바꾸면, 의뢰 진행판을 열어 둔 상태에서 이걸 누를 때
      // 1.5초 뒤 폴링의 refreshOpenPanel 이 이 확인 화면을 덮어 버린다.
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
    toast(S.sound ? '소리 켬' : '소리 끔');
  }

  function panel(id) {
    S.panel = id;
    buildMenu();
    const box = $('menupanel');
    // replaceChildren 는 null 을 "null" 텍스트로 넣는다. h() 처럼 빈 값을 걸러 낸다.
    const fill = (...kids) => box.replaceChildren(
      ...kids.flat().filter((k) => k !== null && k !== undefined && k !== false && k !== ''));
    if (id === 'brief') {
      const c = S.chain;
      const b = (S.brief && S.brief.brief) || null;
      const rows = c ? c.stages.map((s) => h('div.crow.' + s.state, null,
        h('span.cno', { text: STAGE_NO[s.id] || s.id }),
        h('span.ctac', { text: s.tactic }),
        h('span.ctit', null, s.state === 'locked' ? '잠김' : s.title,
          h('small.cgoal', { text: s.state === 'locked' ? '' : s.goal })),
        h('span.ccwe', { text: s.cwe }),
        h('span.cpts', { text: s.state === 'done' ? `+${s.points}`
          : (s.elapsed_s === null || s.elapsed_s === undefined ? '' : `${s.elapsed_s}s / ${s.budget_s}s`) }))) : [];
      const hints = (S.chainHints || []).map((x) =>
        h('p.hintline', { text: `${STAGE_NO[x.stage] || x.stage}단계 힌트 ${x.level}. ${x.text}` }));
      const bonus = (S.vulns || []).map((v) => {
        const got = S.found[v.id] !== undefined;
        return h('div.brow' + (got ? '.got' : ''), null,
          h('b', { text: v.id }), h('span', { text: v.area }),
          h('span.bs', { text: got ? (v.title || '찾음') : '아직 못 찾음' }),
          h('span.bp', { text: `${v.points}점` }));
      });
      fill(
        h('h3', { text: '의뢰 진행' }),
        b ? h('p.muted', { text: `${b.client} · ${b.goal}` }) : null,
        c ? h('div.chainsum', null,
          h('b', { text: `${c.done} / ${c.total}` }),
          h('span.muted', { text: `체인 ${c.points} / ${c.max_points}점` }),
          h('span.muted', { text: `힌트 ${(S.chainHints || []).length}개 (하나당 -${c.hint_cost})` }),
          h('span.muted', { text: `총점 ${S.points || 0}점` })) : null,
        S.debrief
          ? h('div.chain', null, ...S.debrief.map((d) => h('div.crow.' + (d.solved ? 'done' : 'locked'), null,
            h('span.cno', { text: STAGE_NO[d.id] || d.id }), h('span.ctac', { text: d.tactic }),
            h('span.ctit', null, d.title, h('small.cgoal', { text: d.lesson })),
            h('span.ccwe', { text: d.cwe }), h('span.cpts', { text: d.solved ? '통과' : '미통과' }))))
          : h('div.chain', null, ...rows),
        hints.length ? h('div.hints', null, ...hints) : null,
        h('p.muted.tiny', { text: '입구는 이 메뉴의 라이브 타이밍 검색창 하나입니다. 막히면 기다리세요. 힌트가 단계마다 저절로 열립니다.' }),
        bonus.length ? h('h3', { text: '보너스 과제' }) : null,
        bonus.length ? h('p.muted.tiny', { text: '체인과 무관합니다. 게임이 쓰는 API 안에 있고, 브라우저 개발자도구나 프록시로 찾습니다.' }) : null,
        bonus.length ? h('div.bonus', null, ...bonus) : null,
      );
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
      const car = S.car || {};
      const pick = { front_wing: car.front_wing || 3, rear_wing: car.rear_wing || 3 };
      const row = (key, label) => h('div.wing', null, h('span', { text: label }), h('div.seg', null,
        ...[1, 2, 3, 4, 5].map((n) => h('button' + (pick[key] === n ? '.on' : ''), { type: 'button', onclick: (e) => {
          pick[key] = n; [...e.target.parentNode.children].forEach((b, k) => b.classList.toggle('on', k + 1 === n));
        } }, String(n)))));
      const out = h('p.muted');
      const apply = async () => {
        const r = await net.request('PATCH', '/api/v1/garage/car', { front_wing: pick.front_wing, rear_wing: pick.rear_wing });
        out.textContent = r.ok ? '세팅을 적용했어요.' : `적용 실패 (${r.status})`;
      };
      const label = { standard: '표준', eco: '절약', overtake: '오버테이크' };
      const drsLabel = { zones: 'DRS 구간에서만', always: '항상', off: '끔' };
      fill(h('h3', { text: '차고 · 차량 세팅' }),
        h('div.stats', null,
          h('div', null, h('small', { text: '최고 속도' }), h('b', { text: `${Math.round(R.mem.get('topSpeed'))} km/h` })),
          h('div', null, h('small', { text: '엔진 출력' }), h('b', { text: `${car.power_kw ?? '-'} kW` })),
          h('div', null, h('small', { text: '엔진 모드' }), h('b', { text: label[car.engine_map] || String(car.engine_map ?? '-') })),
          h('div', null, h('small', { text: 'DRS' }), h('b', { text: drsLabel[car.drs] || String(car.drs ?? '-') }))),
        row('front_wing', '프런트 윙 (그립)'), row('rear_wing', '리어 윙 (낮을수록 직선이 빠름)'),
        h('button.cta', { type: 'button', onclick: apply }, '세팅 적용'), out,
        h('p.muted', { text: '엔진 출력과 엔진 모드는 FIA 규정으로 고정되어 있습니다.' }));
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

  function shopPanel(box, compact) {
    const out = h('p.muted');
    const list = h('div.shop');
    const draw = () => {
      const shop = S.shop || {};
      const items = shop.items && shop.items.length ? shop.items : [];
      list.replaceChildren(...items.map((it) => h('div.item', null,
        h('div', null, h('b', { text: it.name }), h('small', { text: `보유 ${(shop.owned || {})[it.id] ?? 0}` })),
        h('span.price', { text: `${it.price.toLocaleString('ko-KR')} CR` }),
        h('button.btn', { type: 'button', onclick: () => buy(it) }, '구매'))));
      wallet.textContent = `${R.mem.get('credits').toLocaleString('ko-KR')} CR`;
    };
    const wallet = h('b.wallet');
    const buy = async (it) => {
      const r = await net.request('POST', '/api/v1/shop/order', { item: it.id, qty: 1 });
      if (r.ok) { out.textContent = `${it.name} 구매 완료`; beep(1320, 0.08); }
      else out.textContent = r.status === 402 ? '크레딧이 부족합니다.' : `구매 실패 (${r.status})`;
      draw();
    };
    box.replaceChildren(...(compact ? [] : [h('h3', { text: '상점' })]), h('div.walletrow', null, h('span', { text: '보유 크레딧' }), wallet), list, out);
    draw();
    net.request('GET', '/api/v1/shop', undefined, { bg: true }).then(draw);
  }

  // 피트 박스 --------------------------------------------------------------------------
  function openPit() {
    S.pit = true;
    R.paused = true;
    const box = $('pitbox');
    const owned = (S.shop && S.shop.owned) || {};
    let choice = null;
    const out = h('p.muted');
    const tyreBtn = (c, label) => h('button.tyrebtn.' + c, { type: 'button', onclick: (e) => {
      choice = c;
      box.querySelectorAll('.tyrebtn').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
    } }, h('i'), h('b', { text: label }), h('small', { text: `${owned['tyre_' + c] ?? 0}세트` }));
    const shopBox = h('div.pitshop');
    box.replaceChildren(h('div.pitcard', null,
      h('h2', { text: '피트 박스' }),
      h('p.muted', { text: '끼울 타이어를 고르고 릴리즈하세요. 세트가 없으면 상점에서 사야 합니다.' }),
      h('div.tyres', null, tyreBtn('soft', '소프트'), tyreBtn('medium', '미디엄'), tyreBtn('hard', '하드')),
      h('h4', { text: '상점' }), shopBox, out,
      h('div.pitbtns', null,
        h('button.btn', { type: 'button', onclick: () => release(null) }, '교체 없이 출발'),
        h('button.cta', { type: 'button', onclick: () => release(choice) }, '릴리즈 · Enter'))));
    shopPanel(shopBox, true);
    box.hidden = false;
    async function release(c) {
      if (c) {
        const r = await net.request('POST', '/api/v1/pit/tyres', { compound: c });
        if (!r.ok) { out.textContent = r.status === 409 ? '그 타이어 세트가 없어요. 상점에서 먼저 사세요.' : `교체 실패 (${r.status})`; return; }
      }
      box.hidden = true;
      S.pit = false;
      S.pitRelease = null;
      R.paused = !document.hasFocus();
      R.pitRelease(c);
      $('view').focus();
    }
    S.pitRelease = () => release(choice);
  }

  // 결과 ------------------------------------------------------------------------------
  function showResult(res) {
    if (!res || S.done) return;
    S.done = true;
    S.racing = false;
    R.paused = true;
    S.polls.forEach(clearInterval);
    $('menu').hidden = true;
    $('pitbox').hidden = true;
    $('hud').hidden = true;
    const box = $('result');
    const me = res.classification.find((r) => r.me) || {};
    const leaderMs = res.classification.find((r) => r.pos === 1)?.total_ms || 0;
    const reason = { flag: '완주', cap: '시간 종료', quit: '기권' }[res.reason] || '';
    box.replaceChildren(h('div.resultcard', null,
      h('header', null, h('span.tag', { text: `레이스 결과 · ${reason}` }),
        h('h2', { text: res.finished ? `P${me.pos} 완주` : `P${me.pos ?? '-'} · ${res.laps}/${R.laps}랩` }),
        h('p', { text: `${res.driver} · 베스트 랩 ${fmt.lap(res.best_ms)}` })),
      h('div.classif', null, ...res.classification.map((r) => h('div.cr' + (r.me ? '.me' : '') + (r.dsq ? '.dsq' : ''), null,
        h('span.pos', { text: r.dsq ? 'DSQ' : r.pos }), h('span', { text: `${r.car}` }), h('b', { text: r.code }),
        h('span', { text: r.team }),
        h('span.t', { text: r.dsq ? '실격' : r.laps < R.laps ? `${r.laps}랩` : r.pos === 1 ? fmt.lap(r.total_ms) : `+${((r.total_ms - leaderMs) / 1000).toFixed(3)}` }),
        h('span.pen', { text: r.penalty_s ? `+${r.penalty_s}초` : '' })))),
      h('div.score', null,
        h('div', null, h('small', { text: '레이스 포인트' }), h('b', { text: res.race_points })),
        h('div', null, h('small', { text: `레드팀 체인 ${S.chain ? S.chain.done : 0}/4` }),
          h('b', { text: S.chain ? S.chain.points : 0 })),
        h('div', null, h('small', { text: `보너스 ${res.found.length}/${(S.vulns || []).length}` }), h('b', { text: res.vuln_points })),
        h('div.total', null, h('small', { text: '총점' }), h('b', { text: res.points }))),
      h('p.reveal', { text: (S.chain && S.chain.done === 4)
        ? '라이브 타이밍 검색창 하나로 SQL 인젝션에서 시작해 DB 서버 셸, root, 사내 설계도까지 갔습니다. 핵심 취약점은 SQL 인젝션이고, 그것을 서버 장악으로 키운 것은 앱이 DB 슈퍼유저로 붙어 있었다는 점입니다.'
        : `이 게임의 서버에는 레드팀 체인 4단계가 숨어 있었습니다. ${S.chain ? S.chain.done : 0}단계까지 갔습니다. Esc 메뉴의 의뢰 진행에서 해설을 볼 수 있어요.` }),
      h('div.ranks', null, ...[['circuit', '서킷 레코드', res.clean_ms ? fmt.lap(res.clean_ms) : '기록 없음'],
        ['hack', '해킹 점수', `${res.hack_points}점`], ['trap', '스피드 트랩', res.trap_kmh ? `${Math.round(res.trap_kmh)} km/h` : '기록 없음']]
        .map(([key, label, value]) => {
          const rk = res.ranks && res.ranks[key];
          return h('div', null, h('small', { text: label }), h('b', { text: value }), h('span', { text: rk ? `타워 ${rk.pos}위${rk.best ? '' : ' (예전 기록이 더 좋음)'}` : '순위 없음' }));
        })),
      h('button.cta', { type: 'button', onclick: () => location.reload() }, '다음 드라이버')));
    box.hidden = false;
  }

  // 입력 ------------------------------------------------------------------------------
  const KEYMAP = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
  addEventListener('keydown', (e) => {
    if (e.code === 'Escape') { toggleMenu(); e.preventDefault(); return; }
    if (isTyping(e.target)) return;
    if (e.code === 'Enter') {
      if (!$('brief').hidden) { ready(); e.preventDefault(); }
      else if (S.pit && S.pitRelease) { S.pitRelease(); e.preventDefault(); }
      return;
    }
    if (!S.racing) return;
    if (KEYMAP[e.code]) { R.keys[KEYMAP[e.code]] = true; e.preventDefault(); }
    else if (e.code === 'Space') { R.press('drs'); e.preventDefault(); }
    else if (e.code === 'KeyN' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') { R.keys.boost = true; e.preventDefault(); }
    else if (e.code === 'KeyC') toast(V.toggleCam() === 'tcam' ? '카메라: 온보드' : '카메라: 추격');
    else if (e.code === 'KeyP') R.press('pit');
    else if (e.code === 'KeyR') R.press('reset');
    else if (e.code === 'KeyM') toggleSound();
  });
  addEventListener('keyup', (e) => {
    if (KEYMAP[e.code]) R.keys[KEYMAP[e.code]] = false;
    if (e.code === 'KeyN' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') R.keys.boost = false;
  });
  const releaseKeys = () => { for (const k of Object.keys(R.keys)) R.keys[k] = false; };
  addEventListener('blur', () => { releaseKeys(); if (S.racing) R.paused = true; });
  addEventListener('focus', () => { if (S.racing && !S.menu && !S.pit) R.paused = false; });
  $('view').addEventListener('mousedown', () => { $('view').focus(); if (S.racing && !S.menu && !S.pit) R.paused = false; });
  addEventListener('resize', () => V.resize());

  // 시작 ------------------------------------------------------------------------------
  function buildDash() {
    const leds = h('div.leds', null, ...Array.from({ length: 15 }, () => h('i')));
    S.leds = [...leds.children];
    $('dash').replaceChildren(leds,
      h('div.speedrow', null, h('b#spd', { text: '0' }), h('span', { text: 'km/h' }), h('div.gearbox', null, h('b#gear', { text: 'N' }))),
      h('div.dashrow', null, h('span#drs.drs', { text: 'DRS' }),
        h('div#ers.ers', null, h('i#ersbar'), h('span#erslabel', { text: 'ERS' })),
        h('span#tyre.tyre', { text: '100%' }), h('span#slip.slip', { text: 'SLIP', hidden: true })));
    $('lapbox').replaceChildren(
      h('div.lbrow.big', null, h('small', { text: '현재 랩' }), h('b#lapcur', { text: '0:00.000' })),
      h('div.secs', null, ...['S1', 'S2', 'S3'].map((s) => h('i', { title: s }))),
      h('div.lbrow', null, h('small', { text: '지난 랩' }), h('b#laplast', { text: '-:--.---' })),
      h('div.lbrow', null, h('small', { text: '베스트' }), h('b#lapbest.purple', { text: '-:--.---' })),
      h('div.lbrow', null, h('small', { text: '남은 시간' }), h('b#remain', { text: '7:00' })),
      h('div.lbrow', null, h('small', { text: '크레딧' }), h('b#credits', { text: '300' })));
    S.secEls = [...$('lapbox').querySelector('.secs').children];
  }

  function frame(ts) {
    const dt = Math.min(0.1, (ts - S.lastFrame) / 1000 || 0);
    S.lastFrame = ts;
    R.mem.churn(3);
    if (S.racing || S.done) {
      if (!S.done) R.step(dt);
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
  $('driver').focus();
  requestAnimationFrame(frame);
})();
