const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
for (const file of ['track3d.js', 'race3d.js']) {
  vm.runInThisContext(fs.readFileSync(`public/${file}`, 'utf8'), { filename: file });
}
const race = globalThis.N1.race;
race.phase = 'race';
race.keys.up = true;
race.keys.boost = true;
race.mem.set('ers', 0.6);
let switchedOn = 0;
for (let i = 0; i < 300; i++) {
  race.step(1 / 60);
  if (race.boosting) switchedOn++;
}
assert.equal(switchedOn, 0, 'depleted boost should stay off while held');
assert.equal(race.boostDepleted, true);
assert(race.mem.get('ers') > 0.5, 'battery should recharge without pulsing');
race.keys.boost = false;
race.step(1 / 60);
assert.equal(race.boostDepleted, false);
race.keys.boost = true;
race.step(1 / 60);
assert.equal(race.boosting, true, 'releasing and pressing should reactivate boost');
console.log('ERS depletion and reactivation: OK');
