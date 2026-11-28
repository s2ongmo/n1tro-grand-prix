// Browser-controller regression tests. No browser, package install, or live server required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function browserHarness() {
  const elements = new Map(), windowEvents = new Map(), timers = new Set();
  const state = { now: 0, focused: true, calls: [], draws: [], steps: [], timeoutEvents: [] };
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
    querySelectorAll: () => [],
    activeElement: null,
  };
  const html = fs.readFileSync(path.join(__dirname, 'public/index.html'), 'utf8');
  for (const match of html.matchAll(/<([a-z]+)[^>]*\bid="([^"]+)"/g)) { const el = new Element(match[1]); el.id = match[2]; }
  const memValues = { lap: 1, lapMs: 0, trackPos: 0, speed: 0, rpm: 4000, credits: 300, tyre: 100, ers: 100, drs: 0, topSpeed: 300 };
  const car = { front_wing: 3, rear_wing: 3, power_kw: 740, drs: 'zones', engine_map: 'standard' };
  const shop = { wallet: 300, owned: { n1tro: 0 },
    items: [{ id: 'n1tro', name: 'N1TRO 셀', price: 120 }] };
  const race = {
    laps: 3, phase: 'race', paused: false, compound: 'medium', drifting: false, slipping: false,
    COMPOUND: { soft: { name: '소프트', color: 'red' }, medium: { name: '미디엄', color: 'yellow' }, hard: { name: '하드', color: 'white' } },
    mem: { get: (name) => memValues[name] || 0, churn() {} }, keys: {}, ai: [], sectorFlags: [false, false], sectorTimes: [],
    setup(data) { this.laps = data.laps; this.ready = data; }, selectStartingTyre(c) { this.startingCompound = c; },
    applyCar() {}, applyShop(data) { if (data.wallet !== undefined) memValues.credits = data.wallet; },
    on(fn) { state.raceEvent = fn; }, press() {}, drsAvailable: () => false,
    order: () => [{ pos: 1, me: true, color: 'orange', code: 'YOU', gap: 0 }],
    view: () => ({}), step: (dt) => state.steps.push(dt),
  };
  function response(data, status = 200) { return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(data), json: async () => data }; }
  state.handler = async (url) => {
    if (url.startsWith('/api/session/state')) return response({ remaining_ms: 600000, events: [], done: false });
    if (url === '/api/v1/shop') return response(shop);
    if (url === '/api/v1/garage/car') return response(car);
    if (url === '/api/v1/me') return response({ role: 'driver' });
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
  vm.runInContext(source.slice(0, startup) + '\n globalThis.ui = { S, ready, garagePanel, shopPanel, setRemaining, remainingMs, buildDash, buildTower, frame, submitLap, finishRace, prepareResult, renderResult };\n})();', context);
  const ui = context.ui;
  ui.S.car = { ...car }; ui.S.shop = { ...shop, owned: { ...shop.owned } }; ui.S.sound = false;
  return { state, ui, race, car, shop, elements, document, response, net: context.N1.net, memValues,
    windowEvent: (name) => (windowEvents.get(name) || []).forEach((fn) => fn()),
    dispatchEvent: (name, event) => Promise.all((windowEvents.get(name) || []).map((fn) => fn(event))),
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
  await run('pit UI, controls, events, and API calls are absent', async () => {
    const index = fs.readFileSync(path.join(__dirname, 'public/index.html'), 'utf8');
    const game = fs.readFileSync(path.join(__dirname, 'public/game3d.js'), 'utf8');
    assert.doesNotMatch(index, /id="(?:pitbox|starttyres|tyrestrategy)"|<kbd>P<\/kbd>|피트/);
    assert.match(index, /레이스 메뉴/);
    assert.doesNotMatch(game, /\/api\/v1\/pit\/|\bKeyP\b|R\.press\(['"]pit['"]\)|\bpit(?:req|in|required|stop|go)\b|pit_required/);
  });
  await run('Ctrl or N boost and Shift drift controls remain wired', async (e) => {
    e.ui.S.racing = true;
    const event = (code, ctrlKey = false) => ({ code, ctrlKey, repeat: false, target: null, preventDefault() {} });
    await e.dispatchEvent('keydown', event('ControlLeft', true));
    assert.equal(e.race.keys.boost, true);
    await e.dispatchEvent('keyup', event('ControlLeft'));
    await e.dispatchEvent('keydown', event('KeyN'));
    assert.equal(e.race.keys.boost, true);
    await e.dispatchEvent('keyup', event('KeyN'));
    await e.dispatchEvent('keydown', event('ShiftLeft'));
    assert.equal(e.race.keys.drift, true);
    await e.dispatchEvent('keyup', event('ShiftLeft'));
    assert.equal(e.race.keys.boost, false);
    assert.equal(e.race.keys.drift, false);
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
        race_points: 25, classification: [{ me: true, pos: 1, laps: 3, total_ms: 180000 }] });
    e.ui.S.podiumShown = true;
    const lap = e.ui.submitLap({ lap: 3, ms: 60000, sectors: [20000, 20000, 20000], tyre: 'medium', clean: true });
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
  await run('ready starts and resumes on fixed medium without pit state', async (e) => {
    e.state.handler = async (url) => {
      if (url === '/api/session/ready') return e.response({ token: 'test-token', resumed: true, starting_compound: 'hard',
        remaining_ms: 500000, elapsed_ms: 100000, cap_ms: 500000, lights_ms: 0, completed_laps: 1,
        laps: 3, me: { grid: 10 }, ai: [], car: e.car, wallet: 300, owned: e.shop.owned, last_lap_ms: 65000, best_ms: 65000 });
      if (url.startsWith('/api/session/state')) return e.response({ remaining_ms: 500000, events: [], done: false });
      if (url === '/api/v1/garage/car') return e.response(e.car);
      if (url === '/api/v1/shop') return e.response(e.shop);
      return e.response({ messages: [] });
    };
    await e.ui.ready();
    const sent = e.state.calls.find((r) => r.url === '/api/session/ready');
    assert.equal(JSON.parse(sent.options.body).starting_compound, 'medium');
    assert.equal(e.race.startingCompound, 'medium');
    assert.equal(e.race.ready.starting_compound, 'medium');
    assert.equal(e.ui.S.lastLapMs, 65000);
    assert.match(e.elements.get('toasts').textContent, /주행 복구로 현재/);
  });
  await run('a completed resumed run confirms its result without replaying the final lap', async (e) => {
    e.ui.S.podiumShown = true;
    e.state.handler = async (url) => {
      if (url === '/api/session/ready') return e.response({ token: 'test-token', resumed: true, starting_compound: 'medium',
        completed_laps: 3, remaining_ms: 400000, cap_ms: 400000, lights_ms: 0,
        laps: 3, me: { grid: 10 }, ai: [], car: e.car, wallet: 300, owned: e.shop.owned });
      if (url === '/api/session/finish') return e.response({ reason: 'flag', finished: true, laps: 3, driver: 'test',
        best_ms: 60000, finish_ms: 180000, race_points: 25,
        classification: [{ me: true, pos: 1, laps: 3, total_ms: 180000 }] });
      if (url.startsWith('/api/session/state')) return e.response({ remaining_ms: 400000, events: [], done: false });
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
      if (url === '/api/session/ready') return e.response({ token: 'test-token', resumed: true, starting_compound: 'medium',
        completed_laps: 0, remaining_ms: 602000, elapsed_ms: 0, cap_ms: 600000, lights_ms: 2000,
        laps: 3, me: { grid: 10 }, ai: [], car: e.car, wallet: 300, owned: e.shop.owned });
      if (url.startsWith('/api/session/state')) return e.response({ remaining_ms: 602000, events: [], done: false });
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
  await run('HUD reports actual drift and slip state', async (e) => {
    e.ui.buildDash(); e.ui.buildTower(); e.ui.S.racing = true; e.ui.S.lastFrame = 1000;
    e.race.drifting = true;
    e.ui.frame(1100);
    assert.equal(e.elements.get('slip').hidden, false);
    assert.equal(e.elements.get('slip').textContent, 'DRIFT');
    e.race.drifting = false; e.race.slipping = true; e.ui.frame(1200);
    assert.equal(e.elements.get('slip').hidden, false);
    assert.equal(e.elements.get('slip').textContent, 'SLIP');
    e.race.slipping = false; e.ui.frame(1300);
    assert.equal(e.elements.get('slip').hidden, true);
  });
  await run('result ignores legacy pit data and shows only race outcome', async (e) => {
    e.ui.renderResult({ reason: 'flag', finished: true, laps: 3, driver: 'test', best_ms: 60000,
      finish_ms: 180000, race_points: 25, pit: { required: 2, completed: 0 },
      classification: [{ me: true, pos: 1, car: 7, code: 'YOU', team: 'N1TRO', laps: 3, total_ms: 180000 }] });
    assert.doesNotMatch(e.elements.get('result').textContent, /피트|타이어 교체/);
    assert.match(e.elements.get('result').textContent, /P1 완주/);
  });
})().catch((error) => { console.error(error); process.exitCode = 1; });
