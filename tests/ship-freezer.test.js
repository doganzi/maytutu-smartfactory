/* node tests/ship-freezer.test.js — 실제 화면·판정 코드를 고정 시각과 가짜 시트로 실행 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require.resolve('../index.html'), 'utf8');
function part(start, end) {
  const i = src.indexOf(start), j = src.indexOf(end, i);
  assert.ok(i >= 0 && j > i, start);
  return src.slice(i, j);
}
const code = part('const TEMP_LIMITS', '/* 사유 입력 다이얼로그') +
  part('// ─── 출하 처리 (스캔 후)', '// ── 출하 확인 팝업') +
  part('function normFreezeTemp', '// (동결 종료기록 수기 저장');
const current = (time, value, reason = '') => ['2026-12-30 ' + time, 'z2m-freezer1', '냉동창고', value, 'OK', '', reason];
const old = at => [at, 'eb4f4b651417e545beiirj', '냉동창고', '-2.5'];
const normal = current('11:50:00', '-18');
const recentOld = old('2026-12-30 11:59:00');
function fixture(rows) {
  const content = {}, alerts = [];
  const ctx = vm.createContext({
    SheetsAPI: { getAll: async () => rows }, toast: msg => alerts.push(msg),
    $id: () => content, wo: [], woStatus: '', freezeHours: 12, canApprove: true,
    freezeSd: {}, records: [], CCP: {}, ccpLabel: () => ''
  });
  vm.runInContext(code + "\nDate.now = () => parseLogTs('2026-12-30 12:00:00');", ctx);
  return { ctx, content, alerts };
}
for (const [name, rows, expected] of [
  ['정상 한계값', [normal], '-18.0'],
  ['끊김과 전날 종료 기기', [current('01:00:00', -20), old('2026-12-29 04:00:00')], null],
  ['6시간 안 종료 기기만', [recentOld], null],
  ['더 최근인 종료 기기 제외', [normal, recentOld], '-18.0'],
  ['둘 다 없음', [], null],
  ['정확히 6시간', [current('06:00:00', -21)], '-21.0'],
  ['6시간 1초', [current('05:59:59', -21)], null],
  ['미래 측정', [current('12:00:01', -21)], null],
  ['이탈', [normal, current('11:58:00', -17)], '-17.0'],
  ['제상 제외', [normal, current('11:58:00', -17, '성애 제거(제상)')], '-18.0'],
]) test(name, async () => {
  const { ctx, alerts } = fixture(rows);
  const stamp = await ctx.getShipFreezerStamp();
  ctx.warnShipStamp(stamp);
  if (expected === null) {
    assert.equal(stamp, null);
    assert.match(alerts[0], /기록 없음/);
  } else {
    assert.equal(stamp.temp, expected);
    assert.equal(stamp.productTemp, expected);
  }
});
for (const [rows, judge] of [[[], '온도미확인'], [[normal], '적합'], [[current('11:59:00', -17)], '부적합']]) {
  test('승인 화면 ' + judge, async () => {
    const { ctx, content } = fixture(rows);
    await vm.runInContext('(async () => {' + part('const shipStamp = await getShipFreezerStamp()', 'hideLoading();') + '})()', ctx);
    assert.ok(content.innerHTML.includes('>' + judge + '<'));
    for (const id of ['freeze-dev', 'freeze-action']) {
      assert.equal(content.innerHTML.includes('id="' + id + '"'), judge !== '적합');
    }
  });
}

test('온도미확인 승인 시 사유 저장 및 PDF 양호 체크 방지', async () => {
  const { ctx } = fixture([recentOld]);
  let saved;
  Object.assign(ctx, {
    woId: 'WO', CCP: { FREEZE: {} }, formatDateTime: () => '2026-12-30 12:00:00',
    $id: id => ({ value: id === 'freeze-dev' ? '통신 중단' : '수기 측정' })
  });
  ctx.SheetsAPI.getAll = async name => name === '공정기록' ? [['WO', '', '', 'store', '', '{}']] : [recentOld];
  ctx.SheetsAPI.updateRowByIndex = async (_, __, data) => { saved = JSON.parse(data[5]); };
  await vm.runInContext('(async () => {' + part('const _stamp = await getShipFreezerStamp()', '} catch (e) { console.warn(\'[승인]') + '})()', ctx);
  assert.equal(saved.판정, '온도미확인');
  assert.equal(saved.이탈내용, '통신 중단');
  assert.equal(saved.개선조치, '수기 측정');
  assert.equal(saved.종료온도, '');
  assert.equal(saved.제품온도, '');
  let row;
  Object.assign(ctx, { stepData: saved, fin: {}, fout: {}, inDev: false, inTemp: '', frow: (...args) => { row = args; } });
  vm.runInContext(part('const done = !!(stepData.제품온도', 'for (let i = 0; i < 5; i++) frow'), ctx);
  assert.equal(row[1], null);
  assert.equal(row[2], '');
});
