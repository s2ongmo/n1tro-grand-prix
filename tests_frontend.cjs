// Browser-controller regression tests. No browser, package install, or live server required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function browserHarness() {
  const elements = new Map(), windowEvents = new Map(), timers = new Set();
  const state = { now: 0, focused: true, calls: [], draws: [], steps: [], releases: [], timeoutEvents: [] };
  state.fireTimers = (ms) => {
    for (const event of state.timeoutEvents.filter((e) => e.ms === ms && !e.cancelled)) {
      event.cancelled = true; clearTimeout(event.id); timers.delete(event.id); event.fn(...event.args);
    }
  };
  class Element {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attributes = {};
      this.events = new Map(); this.style = { setProperty() {} }; this.hidden = false; this.disabled = false;
      this._class = new Set(); this._text = ''; this.value = ''; this.width = 340; this.height = 300;
      this.classList = { add: (...names) => names.forEach((n) => this._class.add(n)),
        contains: (n) => this._class.has(n), toggle: (n, value) => {
          const on = value === undefined ? !this._class.has(n) : value;
          if (on) this._class.add(n); else this._class.delete(n); return on;
        } };
    }
    set id(value) { this._id = value; elements.set(value, this); }
    get id() { return this._id; }
    set className(value) { this._class = new Set(value.split(/\s+/).filter(Boolean)); }
    get className() { return [...this._class].join(' '); }
    set textContent(value) { this._text = String(value); this.children = []; }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name === 'id') this.id = value;
      if (name === 'class') this.className = value;
      if (name === 'disabled') this.disabled = true;
      if (name === 'hidden') this.hidden = true;
      if (name.startsWith('data-')) this.dataset[name.slice(5)] = String(value);
    }
    append(...nodes) {
      for (let node of nodes) {
        if (!(node instanceof Element)) { const text = new Element('#text'); text.textContent = node; node = text; }
        node.parentNode = this; this.children.push(node);
      }
    }
    replaceChildren(...nodes) { this.children.forEach((n) => { n.parentNode = null; }); this.children = []; this._text = ''; this.append(...nodes); }
    addEventListener(name, fn) { if (!this.events.has(name)) this.events.set(name, []); this.events.get(name).push(fn); }
    fire(name, extra = {}) {
      if (name === 'click' && this.disabled) return Promise.resolve();
      const event = { target: this, currentTarget: this, preventDefault() {}, ...extra };
      return Promise.all((this.events.get(name) || []).map((fn) => fn(event)));
    }
    focus() { document.activeElement = this; }
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); }
    querySelectorAll(selector) {
      const all = [];
      function visit(node) { for (const child of node.children) { all.push(child); visit(child); } }
      visit(this);
      const matches = (node) => selector[0] === '.' ? node.classList.contains(selector.slice(1))
        : selector[0] === '#' ? node.id === selector.slice(1) : node.tagName === selector.toUpperCase();
      return all.filter(matches);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    getContext() { return new Proxy({}, { get: (_target, key) => key === 'measureText' ? () => ({ width: 0 }) : () => {} }); }
  }
  const document = {
    createElement: (tag) => new Element(tag), createTextNode: (value) => { const e = new Element('#text'); e.textContent = value; return e; },
    getElementById: (id) => elements.get(id) || null, hasFocus: () => state.focused,
    querySelectorAll: (selector) => selector === '#starttyres [data-compound]' ? elements.get('starttyres').children : [],
    activeElement: null,
  };
  const html = fs.readFileSync(path.join(__dirname, 'public/index.html'), 'utf8');
  for (const match of html.matchAll(/<([a-z]+)[^>]*\bid="([^"]+)"/g)) { const el = new Element(match[1]); el.id = match[2]; }
  for (const c of ['soft', 'medium', 'hard']) { const el = new Element('button'); el.dataset.compound = c; elements.get('starttyres').append(el); }
  const memValues = { lap: 1, lapMs: 0, trackPos: 0, speed: 0, rpm: 4000, credits: 300, tyre: 100, ers: 100, drs: 0, topSpeed: 300 };
  const pit = { required: 2, completed: 0, remaining: 2, satisfied: false, starting_compound: 'soft', compound: 'soft', active_visit: null, service_compound: null, service_remaining_ms: 0 };
  const car = { front_wing: 3, rear_wing: 3, power_kw: 740, drs: 'zones', engine_map: 'standard' };
  const shop = { wallet: 300, owned: { tyre_soft: 0, tyre_medium: 0, tyre_hard: 0 },
    items: [{ id: 'tyre_soft', name: '소프트', price: 120 }], pit };
  const race = {
    laps: 3, phase: 'race', paused: false, compound: 'soft', pit: { state: 'stopped' },
    COMPOUND: { soft: { name: '소프트', color: 'red' }, medium: { name: '미디엄', color: 'yellow' }, hard: { name: '하드', color: 'white' } },
    mem: { get: (name) => memValues[name] || 0, churn() {} }, keys: {}, ai: [], sectorFlags: [false, false], sectorTimes: [],
    setup(data) { this.laps = data.laps; this.ready = data; }, selectStartingTyre(c) { this.startingCompound = c; },
    applyCar() {}, applyShop(data) { if (data.wallet !== undefined) memValues.credits = data.wallet; },
    on(fn) { state.raceEvent = fn; }, press() {}, drsAvailable: () => false,
    order: () => [{ pos: 1, me: true, color: 'orange', code: 'YOU', gap: 0 }],
    view: () => ({}), step: (dt) => state.steps.push(dt), pitRelease: (...args) => state.releases.push(args),
  };
  function response(data, status = 200) { return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(data), json: async () => data }; }
  state.handler = async (url) => {
    if (url.startsWith('/api/session/state')) return response({ remaining_ms: 600000, pit, events: [], done: false });
    if (url === '/api/v1/shop') return response(shop);
    if (url === '/api/v1/garage/car') return response(car);
    if (url === '/api/v1/me') return response({ role: 'driver' });
    if (url === '/api/v1/pit/enter') return response({ ok: true, visit_id: 'v1', pit: { ...pit, active_visit: 'v1' } });
    return response({ messages: [] });
  };
  const storage = new Map();
  const context = vm.createContext({ console, Node: Element, AbortController, document, navigator: {}, performance: { now: () => state.now },
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    N1: { race, render: { setTeams() {}, draw: (_view, dt) => state.draws.push(dt), toggleCam: () => 'chase' } },
    location: { reload() {} }, requestAnimationFrame() {},
    setInterval: () => 1, clearInterval() {},
    setTimeout: (fn, ms, ...args) => {
      const event = { fn, ms, args, cancelled: false };
      const id = setTimeout(() => { event.cancelled = true; timers.delete(id); fn(...args); }, ms);
      event.id = id; state.timeoutEvents.push(event); timers.add(id); return id;
    },
    clearTimeout: (id) => { clearTimeout(id); timers.delete(id); const event = state.timeoutEvents.find((e) => e.id === id); if (event) event.cancelled = true; },
    addEventListener: (name, fn) => { if (!windowEvents.has(name)) windowEvents.set(name, []); windowEvents.get(name).push(fn); },
    fetch: async (url, options = {}) => { state.calls.push({ url, options }); return state.handler(url, options); },
  });
  for (const file of ['shared.js', 'track3d.js', 'net.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, 'public', file), 'utf8'), context);
  const source = fs.readFileSync(path.join(__dirname, 'public/game3d.js'), 'utf8');
  const startup = source.lastIndexOf("  if (!V.init($('view'))) {");
  assert.ok(startup > 0, 'Frontend startup boundary is present');
  vm.runInContext(source.slice(0, startup) + '\n globalThis.ui = { S, ready, openPit, completePit, garagePanel, shopPanel, setRemaining, remainingMs, applyPit, pitStatus, buildDash, buildTower, frame, submitLap, finishRace, prepareResult };\n})();', context);
  const ui = context.ui;
  ui.S.car = { ...car }; ui.S.shop = { ...shop, owned: { ...shop.owned } }; ui.S.sound = false;
  ui.applyPit(pit);
    return { state, ui, race, car, shop, pit, elements, document, response, net: context.N1.net, memValues,
    windowEvent: (name) => (windowEvents.get(name) || []).forEach((fn) => fn()),
    dispose: () => { for (const timer of timers) clearTimeout(timer); } };
}

const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
async function run(name, fn) {
  const env = browserHarness();
  try { await fn(env); console.log('PASS ' + name); }
  finally { env.dispose(); }
}

(async () => {
  await run('garage polling preserves draft, focus, and visible save result', async (e) => {
    const panel = e.elements.get('menupanel');
    e.ui.garagePanel((...nodes) => panel.replaceChildren(...nodes));
    const wing = panel.querySelectorAll('.wing')[0];
    const chosen = wing.querySelectorAll('button')[4];
    await chosen.fire('click'); chosen.focus();
    e.state.handler = async () => e.response({ ...e.car });
    // Use the real network listener ordering: background refresh must not replace controls.
    await e.net.request('GET', '/api/v1/garage/car');
    assert.equal(chosen.classList.contains('on'), true);
    assert.equal(e.document.activeElement, chosen);
    const pending = deferred();
    e.state.handler = async () => pending.promise;
    const apply = panel.querySelectorAll('button').find((b) => b.textContent === '세팅 적용');
    const first = apply.fire('click'), second = apply.fire('click');
    assert.equal(e.state.calls.filter((r) => r.options.method === 'PATCH').length, 1);
    pending.resolve(e.response({ ...e.car, front_wing: 5 }));
    await Promise.all([first, second]);
    assert.match(panel.textContent, /세팅을 적용했어요/);
    assert.equal(chosen.classList.contains('on'), true);
  });
  await run('pit registration coalesces repeated stop events', async (e) => {
    const pending = deferred();
    e.state.handler = async (url) => url === '/api/v1/pit/enter' ? pending.promise : e.response(e.shop);
    const first = e.ui.openPit(), second = e.ui.openPit();
    assert.equal(e.state.calls.filter((r) => r.url === '/api/v1/pit/enter').length, 1);
    pending.resolve(e.response({ visit_id: 'v1', pit: { ...e.pit, active_visit: 'v1' } }));
    await Promise.all([first, second]);
    assert.equal(e.ui.S.pitVisit, 'v1');
  });
  await run('buying in pit refreshes tire stock and prevents duplicate purchase', async (e) => {
    await e.ui.openPit();
    const pending = deferred();
    e.state.handler = async () => pending.promise;
    const box = e.elements.get('pitbox');
    const buy = box.querySelectorAll('button').find((b) => b.textContent === '구매');
    const first = buy.fire('click'), second = buy.fire('click');
    assert.equal(e.state.calls.filter((r) => r.url === '/api/v1/shop/order').length, 1);
    pending.resolve(e.response({ ...e.shop, wallet: 180, owned: { ...e.shop.owned, tyre_soft: 1 } }));
    await Promise.all([first, second]);
    const soft = box.querySelectorAll('.tyrebtn')[0];
    assert.match(soft.textContent, /1세트/);
    assert.equal(soft.classList.contains('on'), true);
    assert.equal(box.querySelectorAll('button').find((b) => b.textContent === '타이어 교체 · Enter').disabled, false);
  });
  await run('mandatory stop cannot leave without a new set', async (e) => {
    await e.ui.openPit();
    const box = e.elements.get('pitbox');
    const noChange = box.querySelectorAll('button').find((b) => b.textContent === '교체 없이 출발');
    assert.equal(noChange.disabled, true);
    await e.ui.S.pitRelease();
    assert.equal(e.state.releases.length, 0);
  });
  await run('duplicate release fits one set and starts one crew operation', async (e) => {
    e.ui.S.shop.owned.tyre_soft = 1;
    e.state.handler = async (url) => url === '/api/v1/shop' ? e.response(e.ui.S.shop)
      : e.response({ visit_id: 'v1', pit: { ...e.pit, active_visit: 'v1' } });
    await e.ui.openPit();
    const pending = deferred(); e.state.handler = async () => pending.promise;
    const release = e.elements.get('pitbox').querySelectorAll('button').find((b) => b.textContent === '타이어 교체 · Enter');
    const first = release.fire('click'), second = release.fire('click');
    assert.equal(e.state.calls.filter((r) => r.url === '/api/v1/pit/tyres').length, 1);
    pending.resolve(e.response({ pit: { ...e.pit, active_visit: 'v1', service_compound: 'soft' }, owned: { tyre_soft: 0 } }));
    await Promise.all([first, second]);
    assert.equal(e.state.releases.length, 1);
    assert.equal(e.state.releases[0][1], undefined, 'A freshly fitted set must still reset local tire wear');
  });
  await run('pit status recovers a lost fitting response without another set or a reload', async (e) => {
    await e.ui.openPit();
    e.ui.applyPit({ ...e.pit, active_visit: 'v1', service_compound: 'soft', service_remaining_ms: 1000 });
    e.ui.S.shop.owned.tyre_soft = 0;
    e.ui.S.pitView.refresh();
    const release = e.elements.get('pitbox').querySelectorAll('button').find((b) => b.textContent === '크루 작업 계속 · Enter');
    assert.equal(release.disabled, false);
    // A stale reply from a previous visit must not change the fitted compound.
    e.ui.applyPit({ ...e.pit, active_visit: 'old-visit', service_compound: 'hard', service_remaining_ms: 0 });
    await release.fire('click');
    assert.equal(e.state.calls.some((r) => r.url === '/api/v1/pit/tyres'), false);
    assert.equal(e.state.releases[0][0], 'soft');
    assert.equal(e.state.releases[0][1], undefined);
  });
  await run('crew completion holds the vehicle through focus until server acknowledgment', async (e) => {
    e.ui.S.racing = true; e.ui.S.pitVisit = 'v1';
    const pending = deferred(); e.state.handler = async () => pending.promise;
    const first = e.ui.completePit(), second = e.ui.completePit();
    e.windowEvent('focus');
    assert.equal(e.race.paused, true);
    assert.equal(e.ui.S.pitAwaitingAck, true);
    assert.equal(e.state.calls.filter((r) => r.url === '/api/v1/pit/complete').length, 1);
    pending.resolve(e.response({ pit: { ...e.pit, completed: 1, remaining: 1 } }));
    await Promise.all([first, second]);
    assert.equal(e.race.paused, false);
    assert.equal(e.ui.S.pitAwaitingAck, false);
    assert.equal(e.ui.S.pitVisit, null);
    assert.equal(e.ui.pitStatus().remaining, 1);
  });
  await run('resumed fitted visit continues service without buying or fitting twice', async (e) => {
    await e.ui.openPit({ ...e.pit, active_visit: 'old-visit', service_compound: 'soft', service_remaining_ms: 500 });
    await e.ui.S.pitRelease();
    assert.equal(e.state.calls.some((r) => r.url === '/api/v1/pit/enter' || r.url === '/api/v1/pit/tyres'), false);
    assert.equal(e.state.releases.length, 1);
    assert.equal(e.state.releases[0][1].resumed, true);
    assert.equal(e.state.releases[0][1].remainingMs, 500);
  });
  await run('older status replies cannot undo an acknowledged mandatory stop', async (e) => {
    e.ui.applyPit({ ...e.pit, completed: 1 }); e.ui.applyPit({ ...e.pit, completed: 0 });
    assert.equal(e.ui.pitStatus().completed, 1);
    assert.equal(e.race.completedPitStops, 1);
  });
  await run('resuming a stopped frame excludes time spent deliberately paused', async (e) => {
    e.ui.buildDash(); e.ui.buildTower(); e.ui.S.racing = true;
    e.ui.S.lastFrame = 1000; e.race.paused = true; e.state.now = 30000;
    e.windowEvent('focus');
    e.ui.frame(30016);
    assert.ok(e.state.steps[0] < 0.02);
  });
  await run('finish waits for the final lap acknowledgment rather than dropping it', async (e) => {
    const pending = deferred();
    e.state.handler = async (url) => url === '/api/v1/laps' ? pending.promise
      : e.response({ reason: 'flag', finished: true, laps: 3, driver: 'test', best_ms: 60000, finish_ms: 180000,
        race_points: 25, classification: [{ me: true, pos: 1, laps: 3, total_ms: 180000 }], pit: { ...e.pit, completed: 2 } });
    e.ui.S.podiumShown = true;
    const lap = e.ui.submitLap({ lap: 3, ms: 60000, sectors: [20000, 20000, 20000], tyre: 'soft', clean: true });
    const finish = e.ui.finishRace('flag');
    // The previous controller finalized after a 5-second race with this upload.
    e.state.fireTimers(5000);
    for (let i = 0; i < 8; i++) await Promise.resolve();
    assert.equal(e.state.calls.some((r) => r.url === '/api/session/finish'), false);
    pending.resolve(e.response({ best_ms: 60000 }));
    await Promise.all([lap, finish]);
    assert.equal(e.state.calls.filter((r) => r.url === '/api/session/finish').length, 1);
    assert.equal(e.ui.S.done, true);
  });
  await run('server starting compound and pit progress win over a new selection on resume', async (e) => {
    const resumedPit = { ...e.pit, required: 1, completed: 1, remaining: 0, satisfied: true, starting_compound: 'hard' };
    e.state.handler = async (url) => {
      if (url === '/api/session/ready') return e.response({ token: 'test-token', resumed: true, starting_compound: 'hard',
        pit: resumedPit, remaining_ms: 500000, elapsed_ms: 100000, cap_ms: 500000, lights_ms: 0,
        laps: 3, me: { grid: 10 }, ai: [], car: e.car, wallet: 300, owned: e.shop.owned, last_lap_ms: 65000, best_ms: 65000 });
      if (url.startsWith('/api/session/state')) return e.response({ remaining_ms: 500000, pit: resumedPit, events: [], done: false });
      if (url === '/api/v1/garage/car') return e.response(e.car);
      if (url === '/api/v1/shop') return e.response(e.shop);
      return e.response({ messages: [] });
    };
    e.ui.S.startTyre = 'soft';
    await e.ui.ready();
    const sent = e.state.calls.find((r) => r.url === '/api/session/ready');
    assert.equal(JSON.parse(sent.options.body).starting_compound, 'soft');
    assert.equal(e.ui.S.startTyre, 'hard');
    assert.equal(e.ui.pitStatus().required, 1);
    assert.equal(e.ui.pitStatus().completed, 1);
    assert.equal(e.ui.S.lastLapMs, 65000);
    assert.match(e.elements.get('toasts').textContent, /주행 복구로 현재/);
  });
  await run('a completed resumed run confirms its result without replaying the final lap', async (e) => {
    const donePit = { ...e.pit, completed: 2, remaining: 0, satisfied: true };
    e.ui.S.podiumShown = true;
    e.state.handler = async (url) => {
      if (url === '/api/session/ready') return e.response({ token: 'test-token', resumed: true, starting_compound: 'soft',
        pit: donePit, completed_laps: 3, remaining_ms: 400000, cap_ms: 400000, lights_ms: 0,
        laps: 3, me: { grid: 10 }, ai: [], car: e.car, wallet: 300, owned: e.shop.owned });
      if (url === '/api/session/finish') return e.response({ reason: 'flag', finished: true, laps: 3, driver: 'test',
        best_ms: 60000, finish_ms: 180000, race_points: 25, pit: donePit,
        classification: [{ me: true, pos: 1, laps: 3, total_ms: 180000 }] });
      if (url.startsWith('/api/session/state')) return e.response({ remaining_ms: 400000, pit: donePit, events: [], done: false });
      if (url === '/api/v1/garage/car') return e.response(e.car);
      if (url === '/api/v1/shop') return e.response(e.shop);
      return e.response({ messages: [] });
    };
    await e.ui.ready();
    assert.equal(e.state.calls.filter((r) => r.url === '/api/session/finish').length, 1);
    assert.equal(e.state.calls.some((r) => r.url === '/api/v1/laps'), false);
    assert.equal(e.ui.S.resumeExcludedLap, null);
    assert.equal(e.ui.S.done, true);
  });
  await run('reloading before lights out does not label the clean starting lap as excluded', async (e) => {
    e.state.handler = async (url) => {
      if (url === '/api/session/ready') return e.response({ token: 'test-token', resumed: true, starting_compound: 'soft',
        pit: e.pit, completed_laps: 0, remaining_ms: 602000, elapsed_ms: 0, cap_ms: 600000, lights_ms: 2000,
        laps: 3, me: { grid: 10 }, ai: [], car: e.car, wallet: 300, owned: e.shop.owned });
      if (url.startsWith('/api/session/state')) return e.response({ remaining_ms: 602000, pit: e.pit, events: [], done: false });
      if (url === '/api/v1/garage/car') return e.response(e.car);
      if (url === '/api/v1/shop') return e.response(e.shop);
      return e.response({ messages: [] });
    };
    await e.ui.ready();
    assert.equal(e.ui.S.resumeExcludedLap, null);
    assert.doesNotMatch(e.elements.get('toasts').textContent, /주행 복구로 현재/);
  });
  await run('raw elapsed reaches physics while effects are clamped and menu clock follows wall time', async (e) => {
    e.ui.buildDash(); e.ui.buildTower(); e.ui.S.racing = true; e.ui.S.lastFrame = 1000;
    e.ui.setRemaining(600000); e.state.now = 5000;
    e.ui.frame(1500);
    assert.equal(e.state.steps[0], 0.5);
    assert.equal(e.state.draws[0], 0.1);
    assert.equal(e.elements.get('menuremain').textContent, '9:55');
  });
  await run('mandatory pit warning matches the physical entry schedule', async (e) => {
    e.ui.buildDash(); e.ui.buildTower(); e.ui.S.racing = true; e.ui.S.lastFrame = 1000;
    e.ui.frame(1100);
    assert.match(e.elements.get('pitnote').textContent, /이번 랩 피트 필수/);
    e.ui.S.pitRules = null;
    e.ui.applyPit({ ...e.pit, required: 1, completed: 0, remaining: 1 });
    e.memValues.lap = 1; e.ui.frame(1200);
    assert.doesNotMatch(e.elements.get('pitnote').textContent, /이번 랩 피트 필수/);
    e.memValues.lap = 2; e.ui.frame(1300);
    assert.match(e.elements.get('pitnote').textContent, /이번 랩 피트 필수/);
  });
})().catch((error) => { console.error(error); process.exitCode = 1; });
