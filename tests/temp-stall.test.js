/* 온도 자동수집 중단 배너 판정 — index.html 에 실려 있는 코드를 그대로 떼어 돌린다.
   실행:  node tests/temp-stall.test.js
   기준: 센서 보고 간격(NO_SAMPLE)은 마지막 실제 수신부터 60분을 넘어야 울림 · OFFLINE·STALE·옛 판 빈 줄은 종전 3회 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function slice(a, b) {
  const i = SRC.indexOf(a), j = SRC.indexOf(b, i);
  assert.ok(i >= 0 && j > i, '마커 없음: ' + a);
  return SRC.slice(i, j);
}
const M = vm.runInThisContext(slice('function tempNum', 'function isTempDeviation') + slice('function tempMissingStreak', '/* ── 이탈·결측 사유') +
  '\n;({ tempStallCount, tempMissingStreak, parseLogTs })');
let pass = 0;
const ok = (name, fn) => { fn(); pass++; console.log('  ✓ ' + name); };
const DAY = '2026-12-26 ', T = s => M.parseLogTs(DAY + s);
const row = (t, v, st, raw) => [DAY + t, 'z2m-fridge1', '냉장고1', v, st, raw || ''];
const count = (rows, now) => M.tempStallCount(rows, '냉장고1', T(now));
const SEEN = '2026-12-26 10:00:00', wait = n => Array.from({ length: n }, (_, i) => row(`${10 + Math.floor((i + 1) / 6)}:${(i + 1) % 6}0:47`, '', 'NO_SAMPLE', `마지막 보고 ${SEEN} · 실측 0회`));
const OK = row('10:00:47', '3.4', 'OK', `수신 ${SEEN} · 실측 1회 · 최저 3.4 · 최고 3.4`);

ok('빈틈 40분(NO_SAMPLE 3줄) → 울리지 않음', () => assert.strictEqual(count([OK, ...wait(3)], '10:40:00'), 0));
ok('60분 정각 → 울리지 않음 · 60분 1초 → 울림', () => { assert.strictEqual(count([OK, ...wait(5)], '11:00:00'), 0); assert.strictEqual(count([OK, ...wait(5)], '11:00:01'), 5); });
ok('수신 시각은 기록 시각이 아니라 원시값의 «마지막 보고»', () => assert.strictEqual(count([OK, ...wait(5)], '11:00:30'), 5));
ok('원시값이 없으면 마지막 값 줄의 기록 시각으로', () => { const r = [row('10:00:47', '3.4', 'OK', '34'), ...wait(5).map(x => [...x.slice(0, 5), ''])]; assert.strictEqual(count(r, '11:00:47'), 0); assert.strictEqual(count(r, '11:00:48'), 5); });
ok('값이 한 번도 없던 NO_SAMPLE → 울림(모르면 울리는 쪽)', () => assert.strictEqual(count(wait(3).map(x => [...x.slice(0, 5), '']), '10:40:00'), 3));
ok('OFFLINE·STALE 3회 → 60분 안이어도 종전처럼 울림 · NO_SAMPLE 은 그 셈에 넣지 않음', () => {
  for (const st of ['OFFLINE', 'STALE']) assert.strictEqual(count([OK, ...wait(3).map(x => [...x.slice(0, 4), st, x[5]])], '10:31:00'), 3);
  const mixed = wait(4); mixed[1][4] = mixed[2][4] = 'OFFLINE'; assert.strictEqual(count([OK, ...mixed], '10:41:00'), 0); mixed[3][4] = 'OFFLINE'; assert.strictEqual(count([OK, ...mixed], '10:41:00'), 4);
});
ok('옛 판 기록(NO_SAMPLE 없음)은 전과 똑같다 — 모든 길이·상태', () => {
  for (const st of ['', 'OFFLINE', 'ERROR', undefined]) for (let n = 0; n <= 12; n++) {
    const rows = [row('10:00:47', '0', 'OK', '0'), ...wait(n).map(x => [...x.slice(0, 4), st])], k = M.tempMissingStreak(rows, '냉장고1');
    assert.strictEqual(count(rows, '12:30:00'), k >= 3 ? k : 0);
  }
});
/** 사내 인프라 봇이 12/24 17:31 부터 24시간을 새 수집기(60분)로 재생한 칸 수와 같은 하루(칸 자리·온도값은 지어낸 것): 냉장고1 값 66 · NO_SAMPLE 76 · OFFLINE 2 · 3칸 연속 3번 */
function replayStates() {
  var out = ['NO_SAMPLE'];
  for (var i = 0; i < 66; i++) {
    out.push('OK');
    if (i === 25) out.push('OFFLINE', 'OFFLINE');
    else if (i < 65) for (var n = i % 20 === 10 ? 3 : i % 13 === 5 ? 2 : 1; n > 0; n--) out.push('NO_SAMPLE');
  }
  return out;
}
const replay = () => { const t0 = M.parseLogTs('2026-12-25 00:00:47'), p = n => String(n).padStart(2, '0');
  const f = t => { const d = new Date(t); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  let seen = t0 - 610000; return [['OK', -1], ...replayStates().map((s, k) => [s, k])].map(([s, k]) => { const t = t0 + k * 600000; if (s === 'OK') seen = t - 10000;
    return { t, r: [f(t), 'z2m-fridge1', '냉장고1', s === 'OK' ? '3.4' : '', s, s === 'OK' ? `수신 ${f(seen)} · 실측 1회` : s === 'OFFLINE' ? '실측 0회' : `마지막 보고 ${f(seen)} · 실측 0회`] }; }); };
ok('재생한 하루(값 66 · NO_SAMPLE 76 · OFFLINE 2)를 10분마다 봐도 배너 0번 — 옛 판정은 3번', () => {
  const day = replay(), hit = fn => day.filter((x, i) => fn(day.slice(0, i + 1).map(y => y.r), x.t + 1000)).length;
  assert.deepStrictEqual([day.length - 1, hit((r, now) => M.tempStallCount(r, '냉장고1', now)), hit(r => M.tempMissingStreak(r, '냉장고1') >= 3)], [144, 0, 3]);
});
ok('화면 배너가 이 판정을 쓴다', () => assert.ok(/stalled = Object\.keys\(latest\)\.map\(n => \(\{ n, k: tempStallCount\(rows, n, Date\.now\(\)\) \}\)\)/.test(SRC)));
console.log(`\n${pass} 통과`);
