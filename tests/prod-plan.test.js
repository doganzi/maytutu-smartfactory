/* 주간 생산량 제안 검증 — index.html 의 <prod-plan> 블록을 그대로 떼어 돌린다.
   (사본을 두면 원본과 갈라져서 통과해도 의미가 없다 — factory-pnl.test.js 와 같은 방식)

   실행:  node tests/prod-plan.test.js
   기준선: 2026-08-21 실데이터 — 마켓봄 실판매 8주 [288,292,284,196,226,241,249,270],
           재고 760봉 + 냉동중 80봉 → 수요 246.5봉/주(최근 4주 단순 평균 · 2026-09-17 사용자 결정 — 옛 8주 선형가중 249.6) · 3.41주치 · 권장 0배치.
           이 숫자가 바뀌면 산식이 바뀐 것이니, 바뀐 게 의도인지부터 확인할 것.        */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const i = SRC.indexOf('// <prod-plan>');
const j = SRC.indexOf('// </prod-plan>');
assert.ok(i !== -1 && j > i, 'index.html 에서 <prod-plan> 블록을 찾지 못함');
const ctx = vm.createContext({ Math, Date, Map, Set, parseFloat, isFinite, console });
vm.runInContext(SRC.slice(i, j), ctx);
const { planWeekStart, planDate, planPacksPerBox, planSalesEvents, planWeeklySeries, calcProductionPlan, buildPlanChartSeries } = ctx;
const PLAN_CFG = vm.runInContext('PLAN_CFG', ctx);   // const 는 컨텍스트 객체에 안 붙는다

const ok = [];
const t = (n, f) => { f(); ok.push(n); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} ≠ ${b} (±${tol})`);

const AS_OF = new Date('2026/08/21 15:00');          // 금요일 — 진행 중인 주는 08/17 시작
const DAY = 86400000;

/* ── 1. 날짜·주 경계 ──────────────────────────────────────────────────────── */
t('시트 날짜의 한 자리 시각도 파싱된다', () => {
  assert.ok(planDate('2026-08-21 8:59'), '한 자리 시(8:59)가 버려졌다');
  assert.strictEqual(planDate('2026-08-21').getDate(), 21);
  assert.strictEqual(planDate(''), null);
  assert.strictEqual(planDate('없는날짜'), null);
});

t('주는 월요일에 시작한다', () => {
  assert.strictEqual(planWeekStart(new Date('2026/08/21')).getDay(), 1);
  assert.strictEqual(planWeekStart(new Date('2026/08/17')).getDate(), 17);
  assert.strictEqual(planWeekStart(new Date('2026/08/16')).getDate(), 10);   // 일 → 전주 월
});

/* ── 1-2. 마켓봄 연결 — 코드로만, 봉수는 규격 표기 우선 ─────────────────── */
t('봉수/박스 — 품명 규격 표기가 있으면 그걸 쓴다', () => {
  assert.strictEqual(planPacksPerBox({ name: '앙호두 전용반죽(5kg*3ea)', qty: 3, supply: 196365 }), 3);
  assert.strictEqual(planPacksPerBox({ name: '앙호두 전용반죽 (5kg x 4)', qty: 1, supply: 0 }), 4);
});

t('봉수/박스 — 규격 표기가 없는 옛 SKU 는 공급가로 역산한다', () => {
  assert.strictEqual(planPacksPerBox({ name: '앙호두 전용반죽', qty: 1, supply: 86364 }), 4);   // ANG00266
  assert.strictEqual(planPacksPerBox({ name: '앙호두 전용반죽', qty: 1, supply: 94546 }), 4);   // ANG00002(옛 단가)
  assert.strictEqual(planPacksPerBox({ name: '알 수 없음' }), 1, '근거가 없으면 1봉 — 부풀리지 않는다');
});

t('연결은 마켓봄코드로만 — 품명이 비슷한 굿즈가 딸려오지 않는다', () => {
  const rows = [
    { date: '2026-08-10', code: 'ANG00276', name: '앙호두 전용반죽(5kg*3ea)', qty: 2, supply: 130910 },
    { date: '2026-08-10', code: 'ANG00266', name: '앙호두 전용반죽', qty: 1, supply: 86364 },
    { date: '2026-08-10', code: 'ANG00300', name: '앙호두 앞치마', qty: 5, supply: 50000 },
    { date: '2026-08-10', code: 'ANG00223', name: '앙붕어빵 반죽', qty: 3, supply: 240000 },
  ];
  const ev = planSalesEvents(rows, ['ANG00002', 'ANG00266', 'ANG00276']);
  assert.strictEqual(ev.length, 2, '반죽 2행만 잡혀야 한다 — 앞치마·앙붕어빵은 우리 수요가 아니다');
  assert.strictEqual(ev.reduce((s, e) => s + e.packs, 0), 2 * 3 + 1 * 4);
  assert.deepStrictEqual([...planSalesEvents(rows, [])], [], '연결이 비면 아무것도 잡지 않는다(출하로 폴백)');
});

/* ── 2. 주간 시계열 — 진행 주 제외 · 빈 주 0 ────────────────────────────── */
t('진행 중인 주는 빠지고, 안 판 주는 0 으로 채워진다', () => {
  const ser = planWeeklySeries([
    { date: '2026-07-29', packs: 100 },                    // 07/27 주
    { date: '2026-07-30', packs: 40 },                     // 07/27 주 (합산)
    // 08/03 주 = 판매 없음 → 0
    { date: '2026-08-11 9:30', packs: 60 },                // 08/10 주
    { date: '2026-08-19', packs: 999 },                    // 진행 주 → 제외
    { date: '없는날짜', packs: 10 },
    { date: '2026-08-11', packs: 0 },                      // 0봉 → 무시
  ], AS_OF);
  assert.deepStrictEqual([...ser].map(x => x.packs), [140, 0, 60]);
  assert.strictEqual(planWeeklySeries([], AS_OF).length, 0);
});

/* ── 3. 산식 — 2026-08-21 실데이터 기준선 ───────────────────────────────── */
const REAL = [288, 292, 284, 196, 226, 241, 249, 270];     // 마켓봄 실판매(봉) 06/22~08/10
const ser = REAL.map((packs, k) => ({ week: k, packs }));

t('실데이터 기준선 — 수요 246.5봉/주(최근 4주 단순 평균) · 3.41주치 · 권장 0배치', () => {
  const p = calcProductionPlan({ series: ser, stock: 760, pending: 80 });
  assert.strictEqual(p.weeks, 8);
  assert.strictEqual(PLAN_CFG.DEMAND_WEEKS, 4, '수요 창이 최근 4주가 아니다(2026-09-17 사용자 결정)');
  near(p.demand, 246.5, 0.001, '최근 4주 단순 평균(226·241·249·270)');
  near(p.mean, 255.75, 0.01, '8주 단순평균(참고)');
  assert.ok(p.demand < p.mean, '판매가 줄고 있으면 최근 4주 평균이 8주 평균보다 낮아야 한다');
  near(p.trend, -0.0698, 0.0005, '최근 4주 대 직전 4주');
  assert.strictEqual(p.avail, 840);
  near(p.weeksOnHand, 3.408, 0.001, '주치');
  near(p.target, 739.5, 0.01, '목표 = 3D');
  assert.strictEqual(p.need, 0, '재고가 목표보다 많으면 부족분 0');
  assert.strictEqual(p.batches, 0, '넘치면 0배치가 정답 — 늘 만들라고 하면 과잉재고가 굳는다');
  near(p.surplus, 100.5, 0.01, '목표 대비 여유');
  near(p.safetyLine, 493, 0.01, '안전재고 2주선');
  near(p.daysToSafety, 9.854, 0.01, '2주선까지 남은 일수');
  assert.strictEqual(PLAN_CFG.BATCH_PACKS, 50, '배치 = 50봉(255kg · 사용자 확정 2026-11-30 · 옛 40봉)');
  assert.strictEqual(p.balanceBatches, 4.9, '소비만큼 만들면 4.9배치(246.5 ÷ 50)');
});

t('재고가 마르면 배치 수가 나온다 (같은 수요, 재고만 300봉)', () => {
  const p = calcProductionPlan({ series: ser, stock: 300, pending: 0 });
  near(p.need, 439.5, 0.01, '부족분');
  assert.strictEqual(p.batches, 9, '439.5봉 ÷ 50봉 → 올림 9배치');
  assert.strictEqual(p.produce, 450);
  assert.ok(p.produce >= p.need, '배치 올림이 부족분을 못 덮으면 안 된다');
  assert.strictEqual(p.daysToSafety, 0, '이미 안전재고선 아래');
});

t('부족분이 배치 1개에 못 미쳐도 1배치는 나온다', () => {
  const p = calcProductionPlan({ series: ser, stock: 730, pending: 0 });
  assert.ok(p.need > 0 && p.need < PLAN_CFG.BATCH_PACKS);
  assert.strictEqual(p.batches, 1);
});

t('냉동보관중 물량은 가용재고로 친다 — 12시간 뒤 출하 가능', () => {
  const a = calcProductionPlan({ series: ser, stock: 600, pending: 0 });
  const b = calcProductionPlan({ series: ser, stock: 600, pending: 160 });
  assert.strictEqual(b.avail - a.avail, 160);
  assert.ok(b.batches < a.batches, '냉동중 물량을 빼먹으면 있는 재고를 또 만든다');
});

t('안전재고 주수·배치 크기는 밖에서 바꿀 수 있다', () => {
  const p = calcProductionPlan({ series: ser, stock: 0, pending: 0, safetyWeeks: 1, batchPacks: 100 });
  near(p.target, 493, 0.01, '1주 안전재고 + 다음 주 소비');
  assert.strictEqual(p.batches, 5);
  assert.strictEqual(p.produce, 500);
});

t('관측 창은 최근 8주만 — 그 앞은 계획에 끼지 않는다', () => {
  const long = [900, 900, 900, 900].concat(REAL).map((packs, k) => ({ week: k, packs }));
  const p = calcProductionPlan({ series: long, stock: 760, pending: 80 });
  assert.strictEqual(p.weeks, PLAN_CFG.WEEKS);
  near(p.demand, 246.5, 0.001, '두 달 전 성수기가 예측을 끌어올리면 안 된다');
});

t('수요는 최근 4주만 — 관측 창(8주) 안이라도 5~8주 전 판매는 수요에 안 들어간다(추세 비교에만 쓴다)', () => {
  const hot = [900, 900, 900, 900, 226, 241, 249, 270].map((packs, k) => ({ week: k, packs }));
  const p = calcProductionPlan({ series: hot, stock: 760, pending: 80 });
  near(p.demand, 246.5, 0.001, '5~8주 전 성수기가 수요에 섞였다(옛 8주 가중평균이면 481.3)');
  assert.ok(p.trend < -0.7, '추세 비교(최근 4주 대 직전 4주)는 그대로 8주를 봐야 한다');
  //  이력이 4주보다 짧으면 있는 만큼의 평균
  near(calcProductionPlan({ series: [{ week: 0, packs: 100 }, { week: 1, packs: 300 }], stock: 0, pending: 0 }).demand, 200, 0.001, '짧은 이력의 평균이 틀렸다');
});

t('추세는 8주가 안 되면 안 낸다 (없는 근거를 지어내지 않는다)', () => {
  const short = [200, 220, 240].map((packs, k) => ({ week: k, packs }));
  assert.strictEqual(calcProductionPlan({ series: short, stock: 0, pending: 0 }).trend, null);
});

t('판매 이력이 없으면 null — 감으로 배치를 뽑지 않는다', () => {
  assert.strictEqual(calcProductionPlan({ series: [], stock: 500, pending: 0 }), null);
  assert.strictEqual(calcProductionPlan({ series: [{ week: 1, packs: 0 }], stock: 500, pending: 0 }), null);
});

/* ── 3-2. 그래프 시계열 — 과거 역산 + 향후 시뮬레이션 ───────────────────── */
const wkTime = n => planWeekStart(AS_OF).getTime() - n * 7 * DAY;   // n주 전 주 시작
const ev = (weekAgo, packs, dayOffset = 2) => ({ date: new Date(wkTime(weekAgo) + dayOffset * DAY), packs });

t('과거 재고는 현재고에서 역산한다 (재고ᵢ₋₁ = 재고ᵢ − 생산ᵢ + 출하ᵢ)', () => {
  const s = buildPlanChartSeries({
    useEvents: [ev(0, 200), ev(1, 272), ev(2, 248)],       // ev(0)=이번 주 진행분
    prodEvents: [ev(1, 240), ev(2, 320)],
    stockNow: 840, demand: 250, asOf: AS_OF, weeksBack: 2, weeksAhead: 3,
  });
  assert.strictEqual(s.splitIndex, 2, '「지금」 은 과거 2주 뒤');
  // 라벨은 「M월 D일주차」 — 그 주가 시작하는 월요일 날짜(2026-08-03·10·17·24·31·09-07)
  assert.deepStrictEqual([...s.labels], ['8월 3일주차', '8월 10일주차', '8월 17일주차', '8월 24일주차', '8월 31일주차', '9월 7일주차']);
  // 마지막 완결주말 = 840 + 이번주출하 200 − 이번주생산 0 = 1040 · 그 전주 = 1040 − 240 + 272 = 1072
  assert.deepStrictEqual([...s.stock].slice(0, 3), [1072, 1040, 840]);
  assert.deepStrictEqual([...s.use].slice(0, 3), [248, 272, 200], '「지금」 칸에도 진행 중인 주 실적이 들어간다');
  assert.deepStrictEqual([...s.prod].slice(0, 3), [320, 240, 0], '이번 주 생산은 0 — 값이 없을 뿐 null 이 아니다');
});

t('향후 계획 — 목표를 채우는 배치만 만들고, 넘치면 0을 낸다', () => {
  const s = buildPlanChartSeries({
    useEvents: [], prodEvents: [], stockNow: 840, demand: 249.6389,
    asOf: AS_OF, weeksBack: 8, weeksAhead: 6,
  });
  assert.strictEqual(s.labels.length, 15, '과거 8 + 지금 1 + 미래 6');
  assert.strictEqual(s.splitIndex, 8);
  assert.deepStrictEqual([...s.prod].slice(9), [50, 250, 250, 250, 250, 250], '이번 주 남은 소비까지 반영한 계획(배치 50봉 단위)');
  assert.deepStrictEqual([...s.stock].slice(9), [533, 534, 534, 534, 535, 535]);
  assert.strictEqual(s.safety[0], 499, '안전재고 2주선(봉)');
  assert.strictEqual(s.recBatches, 0, '이번 주 권장 배치');
  assert.strictEqual(s.steadyBatches, 5, '안정 구간 배치/주(249.6 ÷ 50)');
  assert.ok(s.stock.slice(10).every(v => v >= s.safety[0]), '계획대로면 안전재고선 아래로 안 떨어진다');
  assert.deepStrictEqual([...s.use].slice(9), [250, 250, 250, 250, 250, 250], '미래 사용량 = 예측 소비');
  assert.strictEqual(s.use[s.splitIndex], 0, '진행 중인 주에 실적이 없으면 0');
});

t('재고가 마른 상태에서 시작하면 첫 주부터 배치가 나온다', () => {
  const s = buildPlanChartSeries({
    useEvents: [], prodEvents: [], stockNow: 200, demand: 250,
    asOf: AS_OF, weeksBack: 4, weeksAhead: 2,
  });
  assert.strictEqual(s.recBatches, 11, '(250×3 − 200) ÷ 50 → 11배치');
  assert.strictEqual(s.recPacks, 550, '화면에 크게 띄우는 값은 «봉»이다');
  assert.ok(s.stock[s.splitIndex + 1] >= s.safety[0], '한 주 만에 안전재고선 위로 올라온다');
});

t('기본 구간은 앞뒤 2주씩(5칸) — 예측 관측창(8주)과 별개다', () => {
  const s = buildPlanChartSeries({ useEvents: [], prodEvents: [], stockNow: 840, demand: 249.6389, asOf: AS_OF });
  assert.strictEqual(PLAN_CFG.CHART_BACK, 2, '폰에서 막대가 가늘어지지 않게 5칸만 본다');
  assert.strictEqual(PLAN_CFG.CHART_AHEAD, 2);
  assert.strictEqual(s.labels.length, 5, '과거 2 + 지금 1 + 미래 2');
  assert.strictEqual(s.splitIndex, 2);
  assert.strictEqual(s.labels[s.splitIndex], '8월 17일주차', '진행 중인 주(2026-08-17 시작)');
  // 「바로 다음 주」 = 강조 칸. 관측창이 8주 그대로라 예측값은 안 흔들린다.
  assert.strictEqual(s.recIndex, s.splitIndex, '권장은 «이번 주» 칸에 붙는다');
  assert.strictEqual(s.labels[s.recIndex], '8월 17일주차', '권장 칸 = 진행 중인 주');
  assert.strictEqual(s.recPacks, 0, '지금은 재고가 넘쳐 0봉');
  assert.strictEqual(s.prod[s.recIndex], 0, '권장 칸의 막대는 «실적» — 권장은 밴드 수치로 따로 보여준다');
  assert.deepStrictEqual([...s.prod].slice(3), [50, 250], '이번 주 권장(0봉) + 남은 소비를 반영한 2주 계획(배치 50봉 단위)');
});

t('과거 재고 역산은 0 밑으로 안 내려간다', () => {
  const s = buildPlanChartSeries({
    useEvents: [], prodEvents: [ev(1, 5000)], stockNow: 10, demand: 100,
    asOf: AS_OF, weeksBack: 3, weeksAhead: 1,
  });
  assert.ok(s.stock.every(v => v >= 0), '음수 재고는 그리지 않는다');
});

t('수요가 0이면 그래프를 만들지 않는다 (0으로 나누지 않는다)', () => {
  assert.strictEqual(buildPlanChartSeries({ useEvents: [], prodEvents: [], stockNow: 500, demand: 0, asOf: AS_OF }), null);
});

t('출하승인 재고와 생산 중(미승인)을 나눠서 보여준다', () => {
  const s = buildPlanChartSeries({
    useEvents: [], prodEvents: [], stockNow: 780, pendingPacks: 80,
    lastApproved: { at: '2026-08-25 10:23', packs: 80 }, demand: 240, asOf: AS_OF,
  });
  assert.strictEqual(s.approvedNow, 780, '출하승인까지 끝난 재고');
  assert.strictEqual(s.pendingNow, 80, '생산 중·미승인');
  assert.strictEqual(s.availNow, 860, '가용 = 승인 + 생산중');
  assert.strictEqual(s.stock[s.splitIndex], 860, '재고 선은 가용 기준(미승인도 12시간 뒤면 출하된다)');
  assert.strictEqual(s.prodPending[s.splitIndex], 80, '「지금」 칸에만 미승인이 쌓인다');
  assert.ok(s.prodPending.slice(0, s.splitIndex).every(v => v === 0), '과거는 전부 승인 끝');
  assert.deepStrictEqual(s.lastApproved, { at: '2026-08-25 10:23', packs: 80 });
  // 권장은 «가용» 기준 — 미승인을 빼면 이미 만든 걸 또 만들라고 한다
  assert.strictEqual(s.recPacks, Math.ceil(Math.max(0, 240 * 3 - 860) / PLAN_CFG.BATCH_PACKS) * PLAN_CFG.BATCH_PACKS);
});

t('미승인이 없으면 승인 재고 = 가용 재고', () => {
  const s = buildPlanChartSeries({ useEvents: [], prodEvents: [], stockNow: 500, demand: 200, asOf: AS_OF });
  assert.strictEqual(s.pendingNow, 0);
  assert.strictEqual(s.availNow, 500);
  assert.strictEqual(s.lastApproved, null, '승인 기록이 없으면 null — 지어내지 않는다');
});

/* ── 4. 종단 — 원본 판매행에서 배치까지 ─────────────────────────────────── */
t('마켓봄 판매행에서 배치 수까지 이어진다', () => {
  const cur = planWeekStart(AS_OF).getTime();
  const rows = REAL.map((packs, k) => ({ date: new Date(cur - (8 - k) * 7 * DAY + 2 * DAY), packs }));
  const p = calcProductionPlan({ series: planWeeklySeries(rows, AS_OF), stock: 760, pending: 80 });
  assert.strictEqual(p.weeks, 8);
  near(p.demand, 246.5, 0.001, '주 귀속이 어긋나면 여기서 틀어진다');
  assert.strictEqual(p.batches, 0);
});

/* ── 5. 반죽 세 채널(마켓봄·자사몰·콜로) — 2026-10-04 물류 감사 ─────────────────
   D 가 마켓봄만 셌다 → 자사몰 이행(10월 마켓봄 0건) 뒤 몇 주 안에 0 이 되어 카드가 사라진다.
   ERP `/api/logistics?only=dough` 가 행마다 코드표 봉수(packsPerBox)·마켓봄 코드(mbCode)를 붙여 준다.
   ⚠️ ERP tests/dough_demand.test.mjs 의 공용 블록 시험과 **같은 값**이어야 한다. */
const FG002 = ['ANG00002', 'ANG00266', 'ANG00276'];
t('봉수는 코드표 1순위 — 자사몰 쿠폰 공급가로 역산하면 틀린다', () => {
  const row = { name: '[점주용] 호두과자 전용반죽', qty: 4, supply: 194320 };   // 박스당 48,580 ÷ 21,591 = 2.25
  assert.strictEqual(planPacksPerBox(row), 2, '코드표 없이 공급가 역산이면 2봉 — 이게 고친 결함이다');
  assert.strictEqual(planPacksPerBox({ ...row, packsPerBox: 3 }), 3, '코드표 봉수가 이긴다');
  assert.strictEqual(planPacksPerBox({ ...row, packsPerBox: null }), 2, '코드표가 모르면(null) 옛 규칙으로 떨어진다');
  assert.strictEqual(planPacksPerBox({ name: '앙호두 전용반죽(5kg*3ea)', qty: 1, supply: 64773, packsPerBox: 4 }), 4, '품명 규격보다도 코드표가 먼저다');
});

t('완제품 연결은 행의 mbCode 로(콜로 ANG00179 → ANG00276) · mbCode \'\' 면 code 로 떨어지지 않는다', () => {
  const rows = [
    { date: '2026-09-28', channel: '콜로세움', code: 'ANG00179', mbCode: 'ANG00276', qty: 2, packsPerBox: 4 },
    { date: '2026-09-28', channel: '콜로세움', code: 'ANG00002', mbCode: '', qty: 5, packsPerBox: 4 },
    { date: '2026-09-28', code: 'ANG00276', name: '앙호두 전용반죽(5kg*3ea)', qty: 1, supply: 64773 },   // 옛 마켓봄 행
  ];
  const ev = planSalesEvents(rows, FG002);
  assert.strictEqual(ev.length, 2);
  assert.strictEqual(ev.reduce((a, e) => a + e.packs, 0), 8 + 3);
});

t('«마켓봄 0 + 자사몰 N» — 수요 D 가 0 으로 떨어지지 않는다 (마켓봄만이면 null)', () => {
  const asOf = new Date('2026/10/30 15:00');                 // 금 — 진행 중인 주 10/26
  const cur = planWeekStart(asOf).getTime();
  const at = (w) => new Date(cur - w * 7 * DAY + 2 * DAY);
  const rows = [];
  for (const w of [5, 6, 7]) rows.push({ date: at(w), channel: '마켓봄', code: 'ANG00276', mbCode: 'ANG00276', qty: 100, packsPerBox: 3 });
  for (const w of [1, 2, 3, 4]) {
    rows.push({ date: at(w), channel: '자사몰', code: 'ANG00276', mbCode: 'ANG00276', qty: 40, supply: 40 * 48580, packsPerBox: 3 });
    rows.push({ date: at(w), channel: '콜로세움', code: 'ANG00179', mbCode: 'ANG00276', qty: 2, packsPerBox: 4 });
  }
  const plan = calcProductionPlan({ series: planWeeklySeries(planSalesEvents(rows, FG002), asOf), stock: 300, pending: 0 });
  assert.ok(plan, '세 채널이면 계획이 나와야 한다');
  assert.strictEqual(plan.demand, 128, 'D = 자사몰 120봉 + 콜로 8봉');
  assert.strictEqual(plan.batches, 2, '(128×3 − 300) = 84봉 ÷ 50 → 올림 2배치');
  const mbOnly = rows.filter(r => r.channel === '마켓봄');
  assert.strictEqual(calcProductionPlan({ series: planWeeklySeries(planSalesEvents(mbOnly, FG002), asOf), stock: 300, pending: 0 }), null,
    '픽스처가 사고를 재현하지 못한다 — 마켓봄만이면 null 이어야 한다');
});

/* ── 6. 안전재고 대비 % — ERP 공장 06 과 같은 판정 (2026-11-30) ─────────────────
   ERP 는 FG002 를 «안전재고 대비 69% (안전재고 669봉 미달)» 로, 공장 앱 재고관리 › 완제품은 «주 75박스 기준 가용 2.1주(충족)» 로 말했다.
   공장 앱도 <prod-plan> 의 safetyPctNow 하나로 판정한다 — 옛 75박스 고정값은 다시 들어오면 안 된다. */
t('안전재고 대비 % — ERP 화면 실측(보유 462봉 · 안전재고 669봉 → 69%)', () => {
  const s = buildPlanChartSeries({ useEvents: [], prodEvents: [], stockNow: 462, pendingPacks: 0, demand: 334.5, asOf: AS_OF });
  assert.strictEqual(s.safety[0], 669, '안전재고 = D × 2주');
  assert.strictEqual(s.safetyPctNow, 69, '462 ÷ 669 = 69%');
  assert.strictEqual(s.safetyPct[s.splitIndex], s.safetyPctNow, '그래프 이번 주 칸과 머리 숫자가 같다');
  assert.strictEqual(s.safetyPct.length, s.labels.length, '칸마다 하나');
});

t('안전재고 대비 % 는 생산중(미승인)을 포함한다 — ERP «생산중 포함» 과 같게', () => {
  const s = buildPlanChartSeries({ useEvents: [], prodEvents: [], stockNow: 400, pendingPacks: 100, demand: 250, asOf: AS_OF });
  assert.strictEqual(s.safetyPctNow, 100, '(400 + 100) ÷ (250 × 2) = 100%');
});

t('ERP <prod-plan> 과 같은 식 — safetyPct 두 줄이 글자 그대로 같다(ERP_INDEX=<erp app/index.html> 를 주면 대조)', () => {
  const mine = SRC.slice(i, j);
  const L1 = 'safetyPct: stock.map(v => Math.round(v / (d * sw) * 100)),';
  const L2 = 'safetyPctNow: Math.round(stock[splitIndex] / (d * sw) * 100),';
  assert.ok(mine.includes(L1) && mine.includes(L2), '공장 앱 <prod-plan> 에 ERP 와 같은 safetyPct 식이 없다');
  if (process.env.ERP_INDEX) {
    const erp = fs.readFileSync(process.env.ERP_INDEX, 'utf8');
    const e = erp.slice(erp.indexOf('// <prod-plan>'), erp.indexOf('// </prod-plan>'));
    assert.ok(e.includes(L1) && e.includes(L2), 'ERP <prod-plan> 의 safetyPct 식이 바뀌었다 — 두 화면이 다른 숫자를 말한다');
  }
});

t('재고관리 › 완제품 머리 카드는 <prod-plan> 을 읽는다 — 옛 «주 75박스 → 가용 N주» 금지', () => {
  const a = SRC.indexOf("else if (activeTab === '완제품') {");
  assert.ok(a !== -1, '완제품 탭을 찾지 못함');
  const body = SRC.slice(a, a + 6000);
  assert.ok(body.includes('loadFgPlanCards()'), '완제품 탭이 공용 계산(loadFgPlanCards)을 안 읽는다');
  assert.ok(body.includes('sc.safetyPctNow'), '완제품 탭이 안전재고 대비 % 를 안 그린다');
  const code = body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');   // 주석은 옛 기준을 설명할 수 있다 — 코드만 본다
  assert.ok(!/BOXES_PER_WEEK|75박스|가용 <span/.test(code), '옛 주 75박스 고정값이 남아 있다');
  const home = SRC.slice(SRC.indexOf('async function loadHomeProdPlan() {'), SRC.indexOf('// ─── PRODUCTION ───'));
  assert.ok(home.includes('loadFgPlanCards()') && home.includes('s.safetyPctNow'), '홈도 같은 계산·같은 % 를 쓴다');
});

/* ── 7. 고정 안전재고 (2026-12-07 · <fg-safety-fixed>) ─────────────────────────
   붕어빵 반죽 60봉 = 대표 확정 · 땅콩빵 반죽 = 임시. 공유 블록은 그대로 두고 안전주수 = 봉 ÷ 주 수요로 넘긴다. */
const fa = SRC.indexOf('// <fg-safety-fixed>'), fb = SRC.indexOf('// </fg-safety-fixed>');
t('고정 안전재고 — 붕어빵 60봉(대표 확정) · 12/7 라이브(주 20봉 · 재고 60봉 → 100% · 이번 주 50봉 권장)', () => {
  assert.ok(fa !== -1 && fb > fa, '<fg-safety-fixed> 블록을 찾지 못함');
  vm.runInContext(SRC.slice(fa, fb), ctx);
  const FIX = vm.runInContext('FG_SAFETY_FIXED', ctx), swOf = vm.runInContext('fgSafetyWeeks', ctx);
  assert.strictEqual(FIX.FG009.packs, 60, '붕어빵 반죽 안전재고가 대표 확정 60봉이 아니다');
  assert.strictEqual(FIX.FG008.tag, '임시', '땅콩빵 반죽은 임시값이다');
  assert.strictEqual(swOf('FG002', 314.25), undefined, '전용반죽은 자동(4주 평균 × 2주) 그대로');
  assert.strictEqual(swOf('FG009', 0), undefined, '수요가 없으면 고정값도 넘기지 않는다(0 나눗셈 금지)');
  const sw = swOf('FG009', 20);
  const s = buildPlanChartSeries({ useEvents: [], prodEvents: [], stockNow: 60, pendingPacks: 0, demand: 20, asOf: AS_OF, safetyWeeks: sw });
  assert.strictEqual(s.safety[0], 60, '안전재고선 = 고정 60봉');
  assert.strictEqual(s.safetyPctNow, 100, '60 ÷ 60 = 100%');
  const p = calcProductionPlan({ series: [{ week: 0, packs: 22 }, { week: 1, packs: 18 }], stock: 60, pending: 0, safetyWeeks: sw });
  assert.strictEqual(p.safetyLine, 60, '권장 계산의 안전재고선도 60봉');
  assert.strictEqual(p.batches, 1, '(60 + 20) − 60 = 20봉 → 50봉 1배치');
  const s8 = buildPlanChartSeries({ useEvents: [], prodEvents: [], stockNow: 32, pendingPacks: 0, demand: 9, asOf: AS_OF, safetyWeeks: swOf('FG008', 9) });
  assert.strictEqual(s8.safety[0], FIX.FG008.packs, '땅콩빵 안전재고선 = 임시값');
  if (process.env.ERP_BOARD) {   // ERP_BOARD=<erp app/js/factory-board.js> — 두 화면이 같은 값을 말하는지
    const erp = fs.readFileSync(process.env.ERP_BOARD, 'utf8');
    for (const [code, f] of Object.entries(FIX)) assert.ok(new RegExp(code + ': \\{ packs: ' + f.packs + ', tag: "' + f.tag + '"').test(erp), code + ' 안전재고가 ERP 와 다르다');
  }
});

t('고정 안전재고는 계획 카드 한 곳(loadFgPlanCards)에서만 넘긴다 — 홈·재고관리 카드가 같은 값', () => {
  const body = SRC.slice(SRC.indexOf('async function loadFgPlanCards() {'), SRC.indexOf('async function loadHomeProdPlan() {'));
  assert.ok(/calcProductionPlan\(\{ series, stock, pending, safetyWeeks: sw \}\)/.test(body), '권장 계산에 고정 안전주수를 안 넘긴다');
  assert.ok(/demand: plan\.demand, asOf, safetyWeeks: sw \}\)/.test(body), '그래프에 고정 안전주수를 안 넘긴다');
});

console.log(ok.map(n => '  ✓ ' + n).join('\n'));
console.log(`\n✅ 생산량 제안 ${ok.length}건 통과`);
