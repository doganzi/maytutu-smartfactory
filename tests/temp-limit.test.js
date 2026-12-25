/* 냉장고1 기준 0~10℃(적용일부터) · 옛 기록은 0~5℃ 그대로 — index.html 코드를 떼어 판정·화면·PDF 를 돌린다.
   실행:  node tests/temp-limit.test.js */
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
const M = vm.runInThisContext(slice('const TEMP_LIMITS', '/* ── CCP 일지용 냉동창고 온도 선정') + slice('async function generateTempLogPdf', '// ─── EQUIPMENT ───') +
  slice("Screens['temp-log'] = async", '/* ── 금속검출 실시간현황') + '\n;({ TEMP_LIMITS, tempLimitFor, tempRowState, tempLogName, generateTempLogPdf })');
let pass = 0;
const ok = (name, fn) => { fn(); pass++; console.log('  ✓ ' + name); };
const FROM = M.TEMP_LIMITS['냉장고1'].from, BEFORE = '2026-12-26 23:59:59', AFTER = FROM + ' 00:00:00';
ok('적용일 = 2026-12-27(12/26 배포 예정 · 더 늦으면 배포 다음 날로)', () => assert.strictEqual(FROM, '2026-12-27'));
const st = (name, at, v) => M.tempRowState(v, M.tempLimitFor(name, at));

ok('적용일부터: 0·10 적합 · 10.1·−0.1 이탈', () => assert.deepStrictEqual(['0', '10', '10.1', '-0.1'].map(v => st('냉장고1', AFTER, v)), ['적합', '적합', '이탈', '이탈']));
ok('적용일 전: 옛 기준 그대로 0·5 적합 · 5.1·10·−0.1 이탈 (경계 1초)', () => assert.deepStrictEqual(['0', '5', '5.1', '10', '-0.1'].map(v => st('냉장고1', BEFORE, v)), ['적합', '적합', '이탈', '이탈', '이탈']));
ok('기록시각을 못 읽으면 옛(좁은) 기준', () => assert.strictEqual(st('냉장고1', '', '7'), '이탈'));
ok('냉동창고 −18℃ · 기준 없는 기기 · 결측은 그대로', () => {
  for (const at of [BEFORE, AFTER]) assert.deepStrictEqual([st('냉동창고', at, '-18'), st('냉동창고', at, '-17.9'), st('기타', at, '99'), st('냉장고1', at, '')], ['적합', '이탈', '적합', '결측']);
});
ok('온도 화면·PDF 에 0~5℃ 를 따로 박은 곳이 없다', () => {
  const body = slice('동결온도 모니터링 (Tuya', '/* ── 금속검출 실시간현황') + slice('async function generateTempLogPdf', '// ─── EQUIPMENT ───');
  assert.strictEqual((body.match(/0~5℃/g) || []).length, 1); assert.ok(!/tempLimitFor\([^,()]*(\([^()]*\))?\)/.test(body.replace('function tempLimitFor', '')), '기록시각 없이 기준을 찾는 곳');
});

(async () => {
  const rows = [[BEFORE, 'z', '냉장고1', '7', 'OK', '', '문 열림 — 재고 점검·정리', 'kim', '2026-12-26 23:59:59'], [AFTER, 'z', '냉장고1', '7', 'OK', ''], [FROM + ' 00:10:00', 'z', '냉장고1', '10.1', 'OK', '']];
  const frozen = JSON.stringify(rows), RealDate = Date, NOW = new Date(2026, 11, 27, 0, 11).getTime(), el = { innerHTML: '' }, T = [];
  global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } };
  Object.assign(global, { renderHeader() {}, showLoading() {}, hideLoading() {}, $id: () => el, SheetsAPI: { getAll: async () => rows }, btoa: () => '',
    fetch: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }),
    jspdf: { jsPDF: function () { return new Proxy({}, { get: (_, k) => k === 'text' ? t => T.push(t) : k === 'output' ? () => 'pdf' : () => {} }); } } });
  State.tempPeriod = 0;
  await Screens['temp-log'](); await M.generateTempLogPdf(0);
  global.Date = RealDate;
  ok('화면: 같은 7℃ 가 전날은 이탈(사유 그대로) · 적용일은 적합 · 현황 카드 0~10℃ · 안내글', () => {
    assert.strictEqual((el.innerHTML.match(/>이탈<\/span>/g) || []).length, 2); assert.strictEqual((el.innerHTML.match(/font-size:10px">적합<\/span>/g) || []).length, 1);
    assert.match(el.innerHTML, /문 열림 — 재고/); assert.match(el.innerHTML, /\(기준 0~10℃\)/); assert.match(el.innerHTML, /냉장고 0~10℃\(2026-12-27 전 기록은 0~5℃\)/);
  });
  ok('PDF: 줄 판정 이탈 2·적합 1 · 요약 기준에 둘 다 · 바닥글', () => {
    assert.deepStrictEqual([T.filter(x => x === '이탈').length, T.filter(x => x === '적합').length], [2, 1]);
    assert.ok(T.includes('0~5℃ → 0~10℃')); assert.ok(T.some(x => x.includes('냉장고 0~10℃(2026-12-27 전 기록은 0~5℃)')));
  });
  ok('저장된 줄은 건드리지 않는다', () => assert.strictEqual(JSON.stringify(rows), frozen));
  console.log(`\n${pass} 통과`);
})().catch(e => { console.error(e); process.exit(1); });
