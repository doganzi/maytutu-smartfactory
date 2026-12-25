// Run with node --test tests/tuya-temperature-append.test.js.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const { join } = require('node:path');

const script = readFileSync(join(__dirname, '../apps-script/tuya_temp_logger.gs'), 'utf8');
const at = '2026-12-22 09:30:24';
const kstMillis = Date.parse('2026-12-22T09:30:24+09:00');
const a = [at, 'tuya-freezer', '냉동창고', -18.5, 'OK', -185];
const b = [at, 'tuya-fridge', '냉장고1', 2.1, 'OK', 21];
const z = [at, 'z2m-fridge1', '냉장고1', '', 'OFFLINE', ''];
const header = ['기록시각(KST)', '기기ID', '기기명', '온도(℃)', '상태', '원시값', '이탈사유'];

function world(existing = [header]) {
  const rows = existing.map((row) => [...row]);
  const staged = [];
  let locked = false;
  let during = () => {};
  let failId;
  const sheet = {
    getLastRow() { return rows.length; },
    getRange(row, column, height, width) {
      return {
        getValues() {
          assert.equal(locked, true);
          const data = rows.slice(row - 1, row - 1 + height).map((r) => r.slice(column - 1, column - 1 + width));
          during();
          return data;
        },
        setValues(values) { values.forEach((r, i) => { rows[row - 1 + i] = [...r]; }); },
      };
    },
    appendRow(row) {
      assert.equal(locked, true);
      if (row[1] === failId) throw Error('simulated interruption');
      staged.push([...row]);
    },
  };
  const ctx = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => { if (locked) return false; locked = true; return true; },
        releaseLock: () => { assert.equal(staged.length, 0); locked = false; },
      }),
    },
    SpreadsheetApp: {
      openById: () => ({ getSheetByName: () => sheet }),
      flush: () => { assert.equal(locked, true); rows.push(...staged.splice(0)); },
    },
    Utilities: { formatDate: () => at },
    Logger: { log: () => {} },
  });
  vm.runInContext(script, ctx);
  ctx.TUYA = {
    deviceIds: () => ['tuya-freezer'], prop: (_key, fallback) => fallback || 'test-sheet',
    nameOf: () => '냉동창고', device: () => ({ online: true, status: [{ code: 'temp_current', value: -185 }] }),
  };
  return { ctx, rows, sheet, onScan: (f) => { during = f; }, failOn: (id) => { failId = id; } };
}

test('legacy reservation overwrites concurrent Zigbee, and live Tuya trigger appends instead', () => {
  const before = world();
  const index = before.sheet.getLastRow() + 1;
  before.rows.push([...z]);
  before.sheet.getRange(index, 1, 1, 6).setValues([a]);
  assert.deepEqual(before.rows.slice(1), [a]);

  const after = world([header, [at, 'unrelated', '', '', 'OFFLINE', '', 'keep reason']]);
  after.onScan(() => after.rows.push([...z]));
  after.ctx.logTemperatures();
  assert.deepEqual(after.rows.slice(1), [[at, 'unrelated', '', '', 'OFFLINE', '', 'keep reason'], z, a]);
});

test('uses time plus device and accepts Date and one-digit hour for old rows', () => {
  const originalA = [new Date(kstMillis), ...a.slice(1), '기존 사유'];
  const oldB = [at.replace(' 09:', ' 9:'), ...b.slice(1)];
  const w = world([header, originalA, oldB, z]);
  assert.equal(w.ctx.appendTuyaTemperatures_([a, b]), 0);
  assert.deepEqual(w.rows, [header, originalA, oldB, z]);
});

test('concurrent Tuya request loses the lock and repeated batch adds each key once', () => {
  const w = world([header, z]);
  w.onScan(() => assert.throws(() => w.ctx.appendTuyaTemperatures_([a]), /잠금/));
  assert.equal(w.ctx.appendTuyaTemperatures_([a, b, a]), 2);
  w.onScan(() => {});
  assert.equal(w.ctx.appendTuyaTemperatures_([a, b]), 0);
  assert.deepEqual(w.rows, [header, z, a, b]);
});

test('flushes first row under lock before releasing on partial append failure', () => {
  const w = world();
  w.failOn(b[1]);
  assert.throws(() => w.ctx.appendTuyaTemperatures_([a, b]), /interruption/);
  assert.deepEqual(w.rows, [header, a]);
  w.failOn(undefined);
  assert.equal(w.ctx.appendTuyaTemperatures_([a, b]), 1);
  assert.deepEqual(w.rows, [header, a, b]);
});
