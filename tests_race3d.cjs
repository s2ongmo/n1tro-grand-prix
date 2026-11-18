// Real race physics in an isolated VM. No browser, network, packages or live services.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(options = {}) {
  let seed = 17;
  const math = Object.create(Math);
  math.random = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
  const context = vm.createContext({ Math: math });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'public/track3d.js'), 'utf8'), context);
  const source = fs.readFileSync(path.join(__dirname, 'public/race3d.js'), 'utf8').replace(
    'N1.race = R;', 'N1.race = R; N1.test = {placeAt,timing,botAt,makeBot,positionBot,profile,powerW,brakeDecel,MASS,BOOST_POWER_W,DRS_SPEED_MUL,BOOST_SPEED_MUL};');
  vm.runInContext(source, context);
  const n = context.N1;
  const ready = { laps: 3, me: { grid: 10, code: 'TEST' }, ai: [], lights_ms: 4000,
    car: { power_kw: 740, front_wing: 3, rear_wing: 3, ballast_kg: 12, engine_map: 'standard', drs: 'zones' },
    wallet: 300, owned: { n1tro: 0 }, starting_compound: 'medium', ...options };
  n.race.setup(ready);
  return n;
}
function straight(compound = 'medium') {
  const n = load({ starting_compound: compound, pit: { required: 0, completed: 0 } });
  const T = n.track, R = n.race;
  const segment = { ...T.segs[0], radius: Infinity, drs: false, pit: false, fx: 1, fz: 0, rx: 0, rz: 1, slope: 0 };
  T.pointAt = (s) => ({ i: 0, t: 0, x: s, z: 0, y: 0, fx: 1, fz: 0, rx: 0, rz: 1, slope: 0 });
  T.nearest = (x, z) => ({ i: 0, t: 0, s: x, lat: z, y: 0, seg: segment });
  n.test.placeAt(0, 0); R.phase = 'race'; R.crossedStart = true; R.keys.up = true;
  return n;
}
function run(R, seconds, fps = 120, fresh = false) {
  const frames = Math.ceil(seconds * fps);
  for (let i = 0; i < frames; i++) {
    if (fresh) R.mem.set('tyre', 100);
    R.step(Math.min(1 / fps, seconds - i / fps));
  }
}
function benchmark() {
  const medium = straight(); run(medium.race, 60, 120, true);
  const distance = medium.race.mem.get('trackPos');
  const times = { medium: 60 };
  for (const compound of ['soft', 'hard']) {
    const { race: R } = straight(compound); let time = 0;
    while (R.mem.get('trackPos') < distance && time < 90) {
      R.mem.set('tyre', 100); R.step(1 / 120); time += 1 / 120;
    }
    times[compound] = time;
  }
  return { distance_m: distance, seconds: times };
}

test('raw elapsed time keeps lights and race clocks consistent at 1, 5, 10, 60 FPS', () => {
  for (const fps of [1, 5, 10, 60]) {
    const { race: R } = load();
    run(R, 4, fps); assert.equal(R.phase, 'race', `lights at ${fps} FPS`);
    run(R, 6, fps); assert.ok(Math.abs(R.raceTime - 6) < 0.03, `race clock at ${fps} FPS`);
  }
});
test('pausing freezes physics while lights can still expire', () => {
  const { race: R } = load(); R.paused = true; R.step(5);
  assert.equal(R.phase, 'race'); assert.equal(R.raceTime, 0);
  R.step(2); assert.equal(R.raceTime, 0);
});
test('driving uses stable substeps across frame rates', () => {
  const values = [1, 5, 30, 60, 120].map(fps => {
    const { race: R } = straight(); run(R, 4, fps); return R.mem.get('trackPos');
  });
  assert.ok(Math.max(...values) - Math.min(...values) < 0.03);
});
test('fresh tire straight benchmark is soft about55s, medium60s, hard about65s', () => {
  const result = benchmark(); console.log('Straight benchmark:', JSON.stringify(result));
  assert.ok(result.seconds.soft > 54 && result.seconds.soft < 56.5);
  assert.ok(result.seconds.hard > 63.5 && result.seconds.hard < 66.5);
});
test('tire compounds do not change engine power and have distinct braking', () => {
  const results = [];
  for (const compound of ['soft', 'medium', 'hard']) {
    const n = straight(compound), R = n.race;
    assert.equal(n.test.powerW(R.car), 740000);
    R.mem.set('speed', 200); R.keys.up = false; R.keys.down = true;
    let time = 0;
    while (R.mem.get('speed') > 100 && time < 20) { R.step(1 / 120); time += 1 / 120; }
    results.push(time);
  }
  assert.ok(results[0] < results[1] && results[1] < results[2]);
});
test('soft wears for one lap, medium two laps, hard lasts the race', () => {
  const { track: T, race: R } = load();
  const integral = T.segs.reduce((sum, s) => sum + s.len * (1 + (Number.isFinite(s.radius) ? 30 / s.radius : 0)) / 2.6, 0);
  const s = 100 - R.COMPOUND.soft.wear * integral;
  const m = 100 - R.COMPOUND.medium.wear * integral * 2;
  const h = 100 - R.COMPOUND.hard.wear * integral * 3;
  console.log('Stint-end tire life:', JSON.stringify({ soft1: s, medium2: m, hard3: h }));
  assert.ok(s > 25 && s < 40 && m > 25 && m < 40 && h > 50);
  const lives = ['soft', 'medium', 'hard'].map(c => { const { race: r } = straight(c); run(r, 8); return r.mem.get('tyre'); });
  assert.ok(lives[0] < lives[1] && lives[1] < lives[2]);
});
test('low-speed boost does not waste ERS, high-speed boost adds acceleration', () => {
  const low = straight(); low.race.keys.boost = true; run(low.race, 4.5);
  assert.ok(low.race.mem.get('ers') > 99.9);
  const normal = straight(), boosted = straight();
  for (const n of [normal, boosted]) n.race.mem.set('speed', 270);
  boosted.race.keys.boost = true; run(normal.race, 1); run(boosted.race, 1);
  assert.ok(boosted.race.mem.get('speed') > normal.race.mem.get('speed') + 1);
  assert.ok(boosted.race.mem.get('ers') < 95);
});
test('mandatory pit triggers on soft lap1 and medium/hard lap2 even at low FPS', () => {
  for (const compound of ['soft', 'medium', 'hard']) {
    const n = load({ starting_compound: compound }), R = n.race;
    R.phase = 'race'; R.crossedStart = true;
    n.test.placeAt(n.track.segs[n.track.pit.entry].s - 10, 0); R.mem.set('speed', 150); R.step(0.5);
    assert.equal(R.pit.state === 'in', compound === 'soft');
    if (compound !== 'soft') {
      n.test.placeAt(n.track.segs[n.track.pit.entry].s - 10, 0); R.mem.set('lap', 2); R.mem.set('speed', 150); R.step(0.5);
      assert.equal(R.pit.state, 'in');
    }
  }
});
test('only a completed tire change counts, including a new set of same compound', () => {
  const n = load(), R = n.race; R.phase = 'race';
  n.test.placeAt(n.track.segs[n.track.pit.box].s, n.track.PIT_LANE); R.pit.state = 'stopped';
  R.pitRelease('medium'); run(R, 2); assert.equal(R.completedPitStops, 0);
  run(R, 1); assert.equal(R.completedPitStops, 1);
  run(R, 1); assert.equal(R.completedPitStops, 1);
  R.pit.state = 'stopped'; R.pitRelease(null); run(R, 1);
  assert.equal(R.completedPitStops, 1);
});
test('pitgo handler can pause before car departs or remaining substeps advance', () => {
  const n = load(), R = n.race; R.phase = 'race';
  n.test.placeAt(n.track.segs[n.track.pit.box].s, n.track.PIT_LANE); R.pit.state = 'stopped';
  const point = [R.px, R.pz];
  R.on(type => { if (type === 'pitgo') R.paused = true; }); R.pitRelease('soft'); R.step(10);
  assert.equal(R.completedPitStops, 1); assert.ok(R.raceTime < 3.1);
  assert.ok(Math.hypot(R.px - point[0], R.pz - point[1]) < 0.01);
});
test('missing pit stops cannot emit final flag; satisfied finish keeps full progress', () => {
  for (const completed of [0, 1]) {
    const n = load({ pit: { required: 1, completed } }), R = n.race, T = n.track;
    R.phase = 'race'; R.crossedStart = true; R.mem.set('lap', 3); R.mem.set('lapMs', 60000);
    R.sectorFlags = [true, true]; R.sectorTimes = [20000, 40000];
    n.test.placeAt(T.LEN - 0.1, 0); const before = R.myProgress(); R.mem.set('trackPos', 0.1);
    const events = []; R.on(type => events.push(type)); n.test.timing(T.LEN - 0.1, 0.1);
    assert.equal(events.includes('flag'), completed === 1);
    if (completed) assert.ok(R.myProgress() > before);
    else assert.equal(R.pit.request, true);
  }
});
test('bot motion stays continuous and meets all scheduled pit-adjusted lap deadlines', () => {
  const n = load(), T = n.track;
  const b = n.test.makeBot({ grid: 1, laps: [76000, 55000, 54000], pit_lap: 1, pit_loss_ms: 21000 });
  for (const node of b.motion.slice(1, -1)) {
    const left = n.test.botAt(b, node.t - 1e-5), right = n.test.botAt(b, node.t + 1e-5);
    assert.ok(Math.abs(left.p - right.p) < 0.01);
    assert.ok(Math.abs(left.v - right.v) < 0.05);
  }
  for (const [seconds, lap] of [[76, 1], [131, 2], [185, 3]]) assert.ok(Math.abs(n.test.botAt(b, seconds).p - lap * T.LEN) < 0.01);
  const dwell = b.motion.findIndex((x, i) => i && x.p === b.motion[i - 1].p);
  assert.ok(dwell > 0);
  const stopped = n.test.botAt(b, (b.motion[dwell].t + b.motion[dwell - 1].t) / 2);
  assert.ok(stopped.v < 1e-6);
});
test('resume restores lap, active pit visit and only remaining crew time', () => {
  const n = load({ resumed: true, lights_ms: 0, completed_laps: 1, lap_times: { 1: 60000 }, current_lap_ms: 35000,
    last_lap_ms: 60000, best_ms: 60000, elapsed_ms: 95000,
    pit: { required: 1, completed: 0, active_visit: 'fixture', compound: 'medium', service_compound: 'soft', service_remaining_ms: 500 } });
  const R = n.race; assert.equal(R.phase, 'race'); assert.equal(R.mem.get('lap'), 2); assert.equal(R.pit.state, 'stopped');
  R.pitRelease('soft', { resumed: true, remainingMs: 500 }); R.step(0.6);
  assert.equal(R.completedPitStops, 1);
});
test('resume keeps current compound while original soft requirement remains two', () => {
  const { race: R } = load({ resumed: true, lights_ms: 0, starting_compound: 'soft',
    pit: { required: 2, completed: 1, active_visit: null, compound: 'hard' } });
  assert.equal(R.startingCompound, 'soft'); assert.equal(R.compound, 'hard');
  assert.equal(R.requiredPitStops, 2); assert.equal(R.completedPitStops, 1);
});
test('reload during red lights waits only the server remaining countdown without an early start', () => {
  const { race: R } = load({ resumed: true, lights_ms: 1500, elapsed_ms: 0,
    completed_laps: 0, current_lap_ms: 0, lap_times: {}, pit: { required: 1, completed: 0 } });
  R.keys.up = true;
  assert.equal(R.phase, 'lights'); assert.equal(R.lapTampered, false); assert.equal(R.crossedStart, false);
  R.step(1); assert.equal(R.phase, 'lights'); assert.equal(R.raceTime, 0); assert.equal(R.mem.get('speed'), 0);
  R.step(0.5); assert.equal(R.phase, 'race'); assert.ok(R.raceTime < 0.01); assert.equal(R.lapTampered, false);
  R.step(0.5); assert.ok(R.raceTime >= 0.49); assert.ok(R.mem.get('speed') > 0);
});
test('stationary non-pit resume keeps restored lap elapsed when bots pass the finish line', () => {
  const ai = Array.from({ length: 9 }, (_, i) => ({ grid: i + 1, team: i + 20, car: i + 30,
    starting_compound: 'medium', pit_lap: (i + 1) % 2 + 1, pit_loss_ms: 21000,
    laps: (i + 1) % 2 ? [55000, 76000, 55000] : [76000, 55000, 55000] }));
  const { race: R } = load({ resumed: true, lights_ms: 0, ai, elapsed_ms: 108000,
    current_lap_ms: 108000, completed_laps: 0, lap_times: {}, pit: { required: 1, completed: 0 } });
  const invalid = []; R.on(type => { if (type === 'invalid') invalid.push(type); });
  assert.ok(R.mem.get('trackPos') >= 8);
  run(R, 60);
  assert.equal(invalid.length, 0);
  assert.ok(R.mem.get('lapMs') >= 167900);
  assert.equal(R.mem.get('lap'), 1);
});
test('full forced-pit route completes both soft tire services without missing low-FPS entry', () => {
  const n = load({ starting_compound: 'soft' }), R = n.race, T = n.track;
  R.phase = 'race'; R.crossedStart = true; R.keys.up = true;
  const events = [];
  R.on(type => { if (type.startsWith('pit')) events.push(type); if (type === 'pitstop') R.pitRelease('soft'); });
  const durations = [];
  for (let lap = 1; lap <= 2; lap++) {
    n.test.placeAt(T.segs[T.pit.entry].s - 10, 0); R.mem.set('speed', 250); R.mem.set('lap', lap);
    const start = R.raceTime, doneBefore = events.filter(x => x === 'pitdone').length;
    for (let frames = 0; frames < 300 && events.filter(x => x === 'pitdone').length === doneBefore; frames++) R.step(0.2);
    assert.equal(events.filter(x => x === 'pitdone').length, doneBefore + 1);
    assert.equal(R.completedPitStops, lap);
    durations.push(R.raceTime - start);
  }
  assert.equal(R.pitStatus().satisfied, true);
  console.log('Forced soft pit routes seconds:', JSON.stringify(durations));
});
test('natural-wear sprint remains fastest on soft for a one-circuit straight stint', () => {
  const distance = load().track.LEN;
  const results = {};
  for (const compound of ['soft', 'medium', 'hard']) {
    const { race: R } = straight(compound); let time = 0;
    while (R.mem.get('trackPos') < distance && time < 90) { R.step(1 / 120); time += 1 / 120; }
    results[compound] = { seconds: time, tire_life: R.mem.get('tyre') };
  }
  console.log('Natural-wear one-circuit straight:', JSON.stringify({ distance_m: distance, results }));
  assert.ok(results.soft.seconds < results.medium.seconds && results.medium.seconds < results.hard.seconds);
});
test('natural-wear 60-second reference distinguishes sprint pace from stint endurance', () => {
  const { race: medium } = straight(); run(medium, 60);
  const distance = medium.mem.get('trackPos');
  const results = { medium: { seconds: 60, tire_life: medium.mem.get('tyre') } };
  for (const compound of ['soft', 'hard']) {
    const { race: R } = straight(compound); let time = 0;
    while (R.mem.get('trackPos') < distance && time < 120) { R.step(1 / 120); time += 1 / 120; }
    results[compound] = { seconds: time, tire_life: R.mem.get('tyre') };
  }
  console.log('Natural-wear medium60s distance:', JSON.stringify({ distance_m: distance, results }));
  assert.ok(results.soft.tire_life < results.medium.tire_life && results.medium.tire_life < results.hard.tire_life);
});
test('bots fit a new medium set by default, matching the backend schedule', () => {
  const n = load(), T = n.track;
  const b = n.test.makeBot({ grid: 1, laps: [76000, 55000, 54000], pit_lap: 1,
    starting_compound: 'medium', pit_loss_ms: 21000 });
  b.progress = T.segs[T.pit.box].s + 2; n.test.positionBot(b, 1 / 60);
  assert.equal(b.compound, 'medium');
});
test('all legal wing and tire combinations retain margin above the clean-lap floor', () => {
  const n = load(), R = n.race, T = n.track, I = n.test, N = T.N;
  // Optimistic bound: permanent full ERS/DRS, fresh tires, ideal line, no steering lag.
  // This is a calibration envelope, not a claim that an actual player can drive it.
  function envelope(compound, front, rear) {
    const tyre = R.COMPOUND[compound], mu = tyre.grip, wing = 1 + 0.03 * (front + rear - 6);
    const car = { power_kw: 740, rear_wing: rear, ballast_kg: 12, engine_map: 'standard' };
    const top = R.topSpeedKmh(car) / 3.6 * tyre.pace * I.DRS_SPEED_MUL * I.BOOST_SPEED_MUL;
    const power = I.powerW(car) + I.BOOST_POWER_W;
    const v = Array(N).fill(top);
    for (let i = 0; i < N; i++) {
      const radius = T.segs[i].radius, den = 1 - 0.006 * mu * wing * 1.08 * radius;
      if (Number.isFinite(radius) && den > 0.001) v[i] = Math.min(top, Math.sqrt(19 * mu * wing * 1.08 * radius / den));
    }
    for (let pass = 0; pass < 5; pass++) {
      for (let i = N - 1; i >= 0; i--) {
        const next = v[(i + 1) % N];
        v[i] = Math.min(v[i], Math.sqrt(next ** 2 + 2 * I.brakeDecel(next, mu) * tyre.braking * T.segs[i].len));
      }
      for (let i = 0; i < N; i++) {
        const prev = (i + N - 1) % N, speed = v[prev];
        const accel = Math.max(0, Math.min(power / (I.MASS * Math.max(speed, 6)), mu * 13 + 2)
          - power / (I.MASS * top ** 3) * speed ** 2 - 0.25);
        v[i] = Math.min(v[i], Math.sqrt(speed ** 2 + 2 * accel * T.segs[prev].len));
      }
    }
    return T.segs.reduce((sum, segment, i) => sum + 2 * segment.len / (v[i] + v[(i + 1) % N]), 0);
  }
  const results = {};
  for (const compound of ['soft', 'medium', 'hard']) {
    let best = Infinity;
    for (let front = 1; front <= 5; front++) for (let rear = 1; rear <= 5; rear++) best = Math.min(best, envelope(compound, front, rear));
    results[compound] = best;
  }
  console.log('Optimistic fresh full-ERS/DRS lap envelope seconds:', JSON.stringify(results));
  const backend = fs.readFileSync(path.join(__dirname, 'game.py'), 'utf8');
  const floor = Number(backend.match(/^CLEAN_FLOOR_MS\s*=\s*([\d_]+)/m)[1].replaceAll('_', ''));
  const forged = Number(backend.match(/^FORGED_LAP_MS\s*=\s*([\d_]+)/m)[1].replaceAll('_', ''));
  assert.ok(Math.min(...Object.values(results)) * 1000 > floor);
  assert.ok(forged < floor);
});
