/* 완제품LOT 이상 감지 검증 — index.html 의 <fg-lot-anomaly> 블록과 감사 함수를 그대로 떼어 돌린다.
   실사고(2026-11-30 확인): 11/23 16:24 시트에서 11/20 LOT(FG-002-261120-270520-002) 줄을 복사해 번호만
   FG-002-261123-270523-002 로 바꾼 두 줄(둘 다 WO-20261120-002) — 둘째 줄 잔량 50이 안 줄어 재고가 50봉 부풀었다.
   실행: node tests/fg-lot-anomaly.test.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const block = (a, b) => { const i = SRC.indexOf(a), j = SRC.indexOf(b, i); assert.ok(i !== -1 && j > i, `블록 없음: ${a}`); return SRC.slice(i, j + b.length); };
const fn = sig => {   // 함수 하나 — 끝 = 줄머리 «}» (index.html 은 CRLF 일 수 있다)
  const i = SRC.indexOf(sig); assert.ok(i !== -1, `${sig} 없음`);
  const m = /\r?\n\}\r?\n/.exec(SRC.slice(i)); assert.ok(m, `${sig} 끝을 못 찾음`);
  return SRC.slice(i, i + m.index + m[0].length);
};

const ctx = vm.createContext({ Map, Set, parseInt, console });
vm.runInContext(block('// <fg-lot-anomaly>', '// </fg-lot-anomaly>'), ctx);
vm.runInContext(fn('function auditDuplicateLotIds('), ctx);
vm.runInContext(fn('function auditFgLotRemain('), ctx);
vm.runInContext(fn('function auditFgLotWoMismatch('), ctx);
const { fgLotAnomalies, fgLotDupIdSet, auditDuplicateLotIds, auditFgLotRemain, auditFgLotWoMismatch } = ctx;

const ok = [];
const t = (n, f) => { f(); ok.push(n); };
const same = (a, b, msg) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b, msg);   // vm 쪽 배열은 프로토타입이 달라 그대로 비교하면 같아도 틀린다

// 완제품LOT: [0]id [1]item [2]name [3]qty [4]unit [5]prodDate [6]expDate [7]woId [8]remain [9]status [10]packCount [11]temp
const LOT = (id, wo, remain, status, prod = '2026-11-20') => [id, 'FG002', '앙호두', '255', '5kg', prod, '2027-05-20', wo, String(remain), status, '50', '냉동 -18°C'];
// 작업지시서: [0]woId … [7]packCount … [12]status [14]fgLotId
const WO = (id, lot, status = '출하완료') => { const w = new Array(18).fill(''); w[0] = id; w[3] = 'FG002'; w[7] = '50'; w[12] = status; w[14] = lot; return w; };
const IV = (lot, k, st) => [`${lot}-${String(k).padStart(2, '0')}`, lot, 'FG002', st, '', '', ''];

const A = 'FG-002-261120-270520-002', B = 'FG-002-261123-270523-002';
const REAL_LOTS = [
  LOT('FG-002-261120-270520-001', 'WO-20261120-001', 0, '출하완료'),
  LOT(A, 'WO-20261120-002', 0, '출하완료'),
  LOT(B, 'WO-20261120-002', 21, '출하가능', '2026-11-23'),
  LOT(B, 'WO-20261120-002', 50, '출하가능', '2026-11-23'),
  LOT('FG-002-261125-270525-001', 'WO-20261125-001', 50, '출하가능', '2026-11-25'),
];
const REAL_WOS = [WO('WO-20261120-001', 'FG-002-261120-270520-001'), WO('WO-20261120-002', A), WO('WO-20261125-001', 'FG-002-261125-270525-001', '출하가능')];
const REAL_IVS = [...Array.from({ length: 29 }, (_, k) => IV(B, k + 1, '출하완료')), ...Array.from({ length: 21 }, (_, k) => IV(B, k + 30, '출하가능'))];

t('실사고 — 같은 번호 두 줄(같은 WO)과 작업지시 불일치를 둘 다 잡는다', () => {
  const a = fgLotAnomalies(REAL_LOTS, REAL_WOS, true);
  same(a.dups.map(d => [d.id, d.n, d.sameWo]), [[B, 2, true]]);
  assert.strictEqual(a.woMismatch.length, 1, '같은 (LOT, WO) 는 한 번만');
  assert.strictEqual(a.woMismatch[0].id, B);
  assert.ok(a.woMismatch[0].why.includes(A), '작업지시가 가리키는 진짜 LOT 을 알려 준다');
});

t('정상 데이터는 조용하다(시작 경보가 늘 울리면 아무도 안 본다)', () => {
  const lots = [LOT(A, 'WO-20261120-002', 50, '출하가능'), LOT('FG-002-261125-270525-001', 'WO-20261125-001', 50, '출하가능')];
  const wos = [WO('WO-20261120-002', A, '출하가능'), WO('WO-20261125-001', 'FG-002-261125-270525-001', '출하가능')];
  const a = fgLotAnomalies(lots, wos, true);
  same([a.dups.length, a.woMismatch.length], [0, 0]);
});

t('liveOnly — 이미 끝난 옛 불일치(4월 출하완료)는 시작 경보에서 뺀다 · 전체 보기에선 보인다', () => {
  const lots = [LOT('FG-002-260427-261027-002', 'WO-20260427-001', 0, '출하완료')];
  const wos = [WO('WO-20260427-001', 'FG-002-260427-261027-001')];
  assert.strictEqual(fgLotAnomalies(lots, wos, true).woMismatch.length, 0);
  assert.strictEqual(fgLotAnomalies(lots, wos, false).woMismatch.length, 1);
});

t('삭제·채번예약 줄은 중복으로 세지 않는다 — «삭제» 로 정리하면 경보가 멎는다', () => {
  const fixed = REAL_LOTS.map((l, i) => i === 3 ? Object.assign([...l], { 9: '삭제' }) : l);
  const a = fgLotAnomalies(fixed, REAL_WOS, true);
  assert.strictEqual(a.dups.length, 0);
  assert.strictEqual(fgLotDupIdSet(fixed).size, 0);
  same([...fgLotDupIdSet(REAL_LOTS)], [B]);
});

t('WO 가 없는 재고 LOT 도 잡는다 · WO 의 LOT 칸이 빈 옛 기록은 안 잡는다', () => {
  const lots = [LOT('FG-002-261201-270601-001', 'WO-없음', 50, '출하가능'), LOT('FG-002-260417-261014-001', 'WO-20260417-001', 3, '출하가능')];
  const a = fgLotAnomalies(lots, [WO('WO-20260417-001', '')], true);
  same(a.woMismatch.map(m => [m.id, m.why]), [['FG-002-261201-270601-001', '작업지시 없음']]);
});

t('정합성 검증 «중복 LOT ID» — 줄 복사(같은 WO)면 자동 분리를 막는다(멀쩡한 WO 연결 보호)', () => {
  const sec = auditDuplicateLotIds([], REAL_LOTS, [], REAL_IVS, REAL_WOS);
  const it = sec.issues.find(i => i.id === B);
  assert.ok(it, '중복을 보고한다');
  assert.strictEqual(it.autoFix, undefined, '자동 분리 단추가 없어야 «전체 자동 수정» 에도 안 걸린다');
  assert.ok(it.message.includes('자동 분리 막음') && it.message.includes('시트 줄 복사'));
});

t('정합성 검증 «중복 LOT ID» — 진짜 동시 채번(서로 다른 WO 가 같은 번호 · 개별 100)은 지금처럼 자동 분리', () => {
  const X = 'FG-002-261201-270601-001';
  const lots = [LOT(X, 'WO-1', 50, '출하가능'), LOT(X, 'WO-2', 50, '출하가능')];
  const wos = [WO('WO-1', X, '출하가능'), WO('WO-2', X, '출하가능')];
  const ivs = Array.from({ length: 100 }, (_, k) => IV(X, k + 1, '출하가능'));
  const it = auditDuplicateLotIds([], lots, [], ivs, wos).issues.find(i => i.id === X);
  assert.strictEqual(typeof it.autoFix, 'function');
});

t('정합성 검증 «중복 LOT ID» — 개별이 모자라면(50 < 100) 나눌 수 없으니 막는다', () => {
  const X = 'FG-002-261201-270601-001';
  const lots = [LOT(X, 'WO-1', 50, '출하가능'), LOT(X, 'WO-2', 50, '출하가능')];
  const wos = [WO('WO-1', X, '출하가능'), WO('WO-2', X, '출하가능')];
  const it = auditDuplicateLotIds([], lots, [], Array.from({ length: 50 }, (_, k) => IV(X, k + 1, '출하가능')), wos).issues.find(i => i.id === X);
  assert.strictEqual(it.autoFix, undefined);
});

t('정합성 검증 «잔량» — 중복 번호 LOT 은 자동 수정하지 않는다(번호로 고치면 첫 줄만 바뀐다)', () => {
  const it = auditFgLotRemain(REAL_LOTS, REAL_IVS).issues.find(i => i.id === B);
  assert.ok(it && it.message.includes('50개 → 실제 활성 21개'), '불일치는 보여 준다');
  assert.strictEqual(it.autoFix, undefined);
});

t('정합성 검증 «작업지시와 안 맞는 완제품 LOT» — 실사고 1건 · 자동 수정 없음', () => {
  const sec = auditFgLotWoMismatch(REAL_LOTS, REAL_WOS);
  same(sec.issues.map(i => i.id), [B]);
  assert.ok(sec.issues.every(i => !i.autoFix));
});

t('배선 — 시작 점검·로그인 잔량 보정·검증 화면이 이 블록을 쓴다', () => {
  const chk = fn('async function _checkFgLotIdIntegrity(');
  assert.ok(chk.includes("fgLotAnomalies(rows, wos, true)") && chk.includes("getAll('작업지시서')"), '시작 경보');
  const i = SRC.indexOf('// 완제품 LOT: remainQty = 활성개별수(냉동보관중+출하가능)');
  const loop = SRC.slice(i, i + 900);
  assert.ok(loop.includes('fgLotDupIdSet(fgLots)') && loop.includes('if (fgDupIds.has(lotId)) continue;'), '로그인 잔량 보정이 중복을 건너뛴다');
  assert.ok(SRC.includes('auditFgLotWoMismatch(fgLots, wos),'), '검증 화면 항목 등록');
});

t('재고관리 › 완제품 위에 늘 떠 있는 경고 카드 — 시작 토스트는 다른 알림에 덮인다', () => {
  const a = SRC.indexOf("else if (activeTab === '완제품') {");
  const body = SRC.slice(a, a + 9000);
  assert.ok(body.includes('fgLotAnomalies(State.finishedGoodsLots || []'), '완제품 탭이 이상 감지를 돌린다');
  assert.ok(body.includes('let html = fgAnomHtml;') && body.includes('listEl.innerHTML = fgAnomHtml +'), '재고가 있든 없든 맨 위에 붙는다');
  assert.ok(body.includes("HS_ESC(lines.join('\\n'))"), '시트 값은 이스케이프');
});

t('검증 화면은 시트 값(LOT 번호·작업지시 칸)을 HTML 로 해석하지 않는다 — 시트 직접 편집 = 입력 경로', () => {
  const r = fn('function renderAuditResult(');
  assert.ok(r.includes('${HS_ESC(iss.id)}') && r.includes('${HS_ESC(iss.message)}'), '항목 id·설명 이스케이프');
  assert.ok(!/\$\{iss\.(id|message)\}/.test(r), '이스케이프 안 한 iss.id·iss.message 가 남아 있다');
});

t('재고관리 › 완제품은 LOT 번호 없는 빈 줄을 건너뛴다 — 2026-12-09 시트 끝 공백 한 칸으로 탭이 빈 화면', () => {
  const live = LOT('FG-002-261207-270607-002', 'WO-20261207-002', 50, '출하가능', '2026-12-07');
  const rows = [live, LOT('FG-002-261209-270609-001', 'WO-20261209-001', 0, '채번예약'), [], [], ['', '', '', '', '', '', '', '', ' '], [' ', 'FG002'], null];
  same(ctx.fgInvLiveLots(rows).map(l => l[0]), ['FG-002-261207-270607-002'], '실제 LOT 한 줄만');
  same(ctx.fgInvLiveLots(undefined), [], '목록 없음 = 빈 배열');
  const a = SRC.indexOf("else if (activeTab === '완제품') {");
  assert.ok(SRC.slice(a, a + 3000).includes('fgInvLiveLots(State.finishedGoodsLots)'), '완제품 탭이 이 거르개를 쓴다');
});

console.log(ok.map(n => '  ✓ ' + n).join('\n'));
console.log(`\n✅ 완제품 LOT 이상 감지 ${ok.length}건 통과`);
