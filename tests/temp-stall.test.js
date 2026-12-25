/* 온도 자동수집 중단 배너 · 줄 판정(보고 간격 안) · 사유 미기재 · PDF 기록부 — index.html 에 실려 있는 코드를 그대로 떼어 돌린다.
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
global.Screens = {}; global.State = {}; global.window = global;
const M = vm.runInThisContext(slice('const TEMP_LIMITS', '/* ── CCP 일지용 냉동창고 온도 선정') + slice('async function generateTempLogPdf', '// ─── EQUIPMENT ───') + slice("Screens['temp-log'] = async", '/* ── 금속검출 실시간현황') +
  '\n;({ tempStall, tempMissingStreak, parseLogTs, tempWaits, tempStateOf, tempRowState, tempLimitFor, tempLogName, tempNeedsReason, tempHms, generateTempLogPdf })');
let pass = 0;
const ok = (name, fn) => { fn(); pass++; console.log('  ✓ ' + name); };
const DAY = '2026-12-26 ', T = s => M.parseLogTs(DAY + s);
const row = (t, v, st, raw) => [DAY + t, 'z2m-fridge1', '냉장고1', v, st, raw || ''];
const count = (rows, now) => (M.tempStall(rows, '냉장고1', T(now)) || { k: 0 }).k;
const SEEN = '2026-12-26 10:00:00', wait = n => Array.from({ length: n }, (_, i) => row(`${10 + Math.floor((i + 1) / 6)}:${(i + 1) % 6}0:47`, '', 'NO_SAMPLE', `마지막 보고 ${SEEN} · 실측 0회`));
const OK = row('10:00:47', '3.4', 'OK', `수신 ${SEEN} · 실측 1회 · 최저 3.4 · 최고 3.4`);

ok('빈틈 40분(NO_SAMPLE 3줄) → 울리지 않음', () => assert.strictEqual(count([OK, ...wait(3)], '10:40:00'), 0));
ok('60분 정각 → 울리지 않음 · 60분 1초 → 울림', () => { assert.strictEqual(count([OK, ...wait(5)], '11:00:00'), 0); assert.strictEqual(count([OK, ...wait(5)], '11:00:01'), 5); });
ok('수신 시각은 기록 시각이 아니라 원시값의 «마지막 보고»', () => assert.strictEqual(count([OK, ...wait(5)], '11:00:30'), 5));
ok('원시값이 없으면 마지막 값 줄의 기록 시각으로', () => { const r = [row('10:00:47', '3.4', 'OK', '34'), ...wait(5).map(x => [...x.slice(0, 5), ''])]; assert.strictEqual(count(r, '11:00:47'), 0); assert.strictEqual(count(r, '11:00:48'), 5); });
ok('받은 기록이 없는 새 기기 → 기록이 시작된 뒤 60분 초과부터(첫 줄 10:10:47)', () => { const r = wait(7).map(x => [...x.slice(0, 5), '']); assert.strictEqual(count(r.slice(0, 3), '10:40:00'), 0); assert.strictEqual(count(r, '11:10:47'), 0); assert.strictEqual(count(r, '11:10:48'), 7); });
ok('60분을 넘으면 빈 줄이 1개여도 울림 · 줄이 끊긴 지 오래면(떼어 낸 기기) 남지 않음', () => { const r = [OK, wait(5)[4]]; assert.strictEqual(count(r, '11:00:00'), 0); assert.strictEqual(count(r, '11:00:01'), 1); assert.strictEqual(count(r, '13:00:00'), 0); });
ok('수신 시각이 깨졌거나 미래면 «방금 받음» 으로 치지 않는다', () => { for (const raw of ['마지막 보고 ?', `마지막 보고 ${DAY}23:00:00`]) { const r = [[...OK.slice(0, 5), '수신 ? · 실측 1회'], ...wait(5).map(x => [...x.slice(0, 5), raw])]; assert.strictEqual(count(r, '10:50:47'), 0); assert.strictEqual(count(r, '10:50:48'), 5); } });
ok('OFFLINE·STALE 3회 → 60분 안이어도 종전처럼 울림 · 이어지지 않으면 60분까지 기다림', () => {
  for (const st of ['OFFLINE', 'STALE']) assert.strictEqual(count([OK, ...wait(3).map(x => [...x.slice(0, 4), st, x[5]])], '10:31:00'), 3);
  const mixed = wait(4); mixed[1][4] = mixed[2][4] = 'OFFLINE'; assert.strictEqual(count([OK, ...mixed], '10:41:00'), 0); mixed[3][4] = 'OFFLINE'; assert.strictEqual(count([OK, ...mixed], '10:41:00'), 4);
  const apart = wait(5); [0, 2, 4].forEach(i => { apart[i][4] = 'OFFLINE'; }); assert.strictEqual(count([OK, ...apart], '10:51:00'), 0); assert.strictEqual(count([OK, ...apart], '11:00:01'), 5);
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
  assert.deepStrictEqual([day.length - 1, hit((r, now) => !!M.tempStall(r, '냉장고1', now)), hit(r => M.tempMissingStreak(r, '냉장고1') >= 3)], [144, 0, 3]);
});
ok('화면 배너가 이 판정을 쓴다', () => assert.ok(/stalled = Object\.keys\(latest\)\.map\(n => \(\{ n, \.\.\.tempStall\(rows, n, Date\.now\(\)\) \}\)\)/.test(SRC)));

const states = (rows, now) => { const w = M.tempWaits(rows, T(now)); return rows.map(r => M.tempStateOf(r, w)); };
const W = '보고 간격 안', next = t => row(t, '3.5', 'OK', `수신 ${DAY}${t} · 실측 1회`);
ok('줄 판정: 빈틈 40분·60분 정각은 보고 간격 안 · 60분 1초면 그 구간 모두 결측', () => {
  assert.deepStrictEqual(states([OK, ...wait(3), next('10:40:00')], '10:41:00'), ['적합', W, W, W, '적합']);
  assert.deepStrictEqual(states([OK, ...wait(5), next('11:00:00')], '11:01:00').slice(1, 6), Array(5).fill(W));
  assert.deepStrictEqual(states([OK, ...wait(5), next('11:00:01')], '11:01:00').slice(1, 6), Array(5).fill('결측'));
  assert.deepStrictEqual([states([OK, ...wait(5)], '11:00:00')[5], states([OK, ...wait(5)], '11:00:01')[5]], [W, '결측']);
});
ok('OFFLINE·STALE 은 바로 결측 · 그 앞 칸은 보고 간격 안 · 그 뒤 칸은 새 값이 올 때까지 결측', () => {
  for (const st of ['OFFLINE', 'STALE']) { const g = wait(3); g[1][4] = st; assert.deepStrictEqual(states([OK, ...g, next('10:40:00')], '10:41:00'), ['적합', W, '결측', '결측', '적합']); }
});
ok('마지막 수신 시각은 줄에 적힌 실제 수신 · 받은 적 없으면 결측', () => {
  const rows = [OK, ...wait(1)]; assert.strictEqual(M.tempHms(M.tempWaits(rows, T('10:12:00')).get(rows[1])), '10:00:00');
  assert.deepStrictEqual(states(wait(1).map(x => [...x.slice(0, 5), '']), '10:12:00'), ['결측']);
});
ok('옛 기록·이탈 판정은 전과 같다 — 값·상태를 섞은 2,000줄', () => {
  let s = 5; const rnd = n => (s = s * 48271 % 2147483647) % n, rows = [];
  for (let i = 0; i < 2000; i++) { const t = new Date(M.parseLogTs(DAY + '00:00:47') + i * 600000), p = n => String(n).padStart(2, '0');
    const v = [String(rnd(12) - 2), '', '-19', '0'][rnd(4)]; rows.push([`${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}:47`, 'x', ['냉장고1', '냉동창고', '기타'][rnd(3)], v, v ? 'OK' : ['OFFLINE', '', 'ERROR', 'STALE'][rnd(4)], '']); }
  const old = r => M.tempRowState(r[3], M.tempLimitFor(M.tempLogName(r), r[0])), end = M.parseLogTs(rows[1999][0]) + 1000;
  assert.strictEqual(M.tempWaits(rows, end).size, 0);
  const mixed = rows.map(r => r[3] === '' && rnd(2) ? [...r.slice(0, 4), 'NO_SAMPLE', ''] : r), w = M.tempWaits(mixed, end);
  assert.ok(w.size > 50); mixed.forEach(r => { if (old(r) !== '결측') assert.strictEqual(M.tempStateOf(r, w), old(r)); });
});

(async () => {
  // 화면·PDF 를 실제 코드로 그린다 — 재생한 하루와 칸 수가 같은 하루 · 시계는 그날 끝에 맞춘다
  const day = replay(), rows = day.map(x => x.r), RealDate = Date, NOW = day[144].t + 1000;
  global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } };
  const el = { innerHTML: '' }, texts = [];
  Object.assign(global, { renderHeader() {}, showLoading() {}, hideLoading() {}, $id: () => el, SheetsAPI: { getAll: async () => rows }, btoa: () => '',
    fetch: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }),
    jspdf: { jsPDF: function () { return new Proxy({}, { get: (_, k) => k === 'text' ? (t, x, y) => texts.push([t, x, y]) : k === 'output' ? () => 'pdf' : () => {} }); } } });
  State.tempPeriod = 0; State.tempLimit = 500;
  await Screens['temp-log']();
  const html = el.innerHTML, n = re => (html.match(re) || []).length;
  ok('화면: 사유 미기재는 OFFLINE 2건만(보고 간격 안 76줄은 사유 단추 없음) · 결측 2 · 배너 없음', () => {
    assert.match(html, /사유 미기재 — 전 기간 2건/); assert.strictEqual(n(/＋사유<\/span>/g), 2);
    assert.strictEqual(n(/>보고 간격 안<\/span>/g), 76); assert.strictEqual(n(/<span class="c-txt-l">마지막 수신 \d\d:\d\d:\d\d<\/span>/g), 76);
    assert.ok(!/중단 의심/.test(html));
  });
  State.tempFilter = 'todo'; await Screens['temp-log']();
  ok('«사유 미기재» 거르기에는 2줄만', () => assert.match(el.innerHTML, /\(2건\)/));
  await M.generateTempLogPdf(0);
  const T0 = texts.map(x => x[0]), c = s => T0.filter(x => x === s).length;
  ok('PDF: 보고 간격 안 76줄은 «—»와 마지막 수신 시각 · 미기재 2 · 이탈/결측 0/2', () => {
    assert.deepStrictEqual([c(W), c('—'), T0.filter(x => /^마지막 수신 \d\d:\d\d:\d\d$/.test(x)).length, c('미기재'), c('결측'), c('0/2')], [76, 76, 76, 2, 2, 1]);
    assert.ok(T0.some(x => /미기재 2건/.test(x)) && T0.some(x => /^보고 간격 안: /.test(x)));
  });
  global.Date = RealDate;
  console.log(`\n${pass} 통과`);
})().catch(e => { console.error(e); process.exit(1); });
