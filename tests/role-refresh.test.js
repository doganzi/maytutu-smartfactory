/* 🔐 부팅마다 역할 다시 확인 (`// <role-refresh>` · 2026-12-03 이종훈 신고)

   증상: 승인자(관리자) 폰·크롬에서 «생산 › 승인대기» 목록이 안 뜨는데, 새로 로그인한 브라우저에서는 뜬다.
   원인: 부팅이 localStorage 의 mt_user(첫 로그인 때 저장한 이메일·역할)를 그대로 믿고 «사용자» 탭을 다시 안 읽었다.
         첫 로그인 때 역할 확인이 실패했거나(그러면 기본값 worker 로 저장된다) 나중에 역할이 바뀌면 그 기기는 영영 옛 역할이다.
         ERP 서버 세션(90일)이 다른 계정으로 바뀐 경우에도 화면은 옛 계정으로 남는다.

   확인:  ① 저장된 worker · 시트 admin → admin 으로 바뀌고 화면을 다시 그린다
         ② 바뀐 게 없으면 다시 그리지 않는다
         ③ 토큰 계정이 저장된 계정과 다르면 토큰 계정으로 바로잡는다
         ④ 사용자 탭에 없는 계정은 기존대로 로그아웃
         ⑤ 네트워크 실패 — 저장값 그대로, 아무것도 안 건드린다
         ⑥ 부팅이 저장된 사용자일 때 이것을 부른다

   실행:  node tests/role-refresh.test.js                                                        */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r\n/g, '\n');   // 윈도 체크아웃(CRLF)에서도
const ok = [];
const t = async (n, f) => { await f(); ok.push(n); };

const grab = (name) => {
  const m = SRC.match(new RegExp('\\n  async ' + name + '\\(\\) \\{[\\s\\S]*?\\n  \\},\\n'));
  assert.ok(m, name + ' 를 찾지 못했다');
  return m[0].trim().replace(/,$/, '');
};
const METHODS = grab('refreshIdentity') + ',\n' + grab('checkRole');

function makeEnv({ saved, tokenEmail, users, fetchFails = false, sheetFails = false }) {
  const ls = { mt_user: JSON.stringify(saved) };
  const log = { renders: [], toasts: [], logout: 0 };
  const State = { token: 'tok', user: JSON.parse(ls.mt_user), currentScreen: 'production' };
  const localStorage = {
    getItem: (k) => (k in ls ? ls[k] : null),
    setItem: (k, v) => { ls[k] = String(v); },
    removeItem: (k) => { delete ls[k]; },
  };
  // index.html 의 applyRolePreview 와 같은 뜻: 실제역할 = mt_user
  const applyRolePreview = () => {
    const mu = JSON.parse(localStorage.getItem('mt_user') || 'null');
    State.realRole = mu && mu.role; State.user.role = State.realRole;
  };
  applyRolePreview();
  const fetch = async () => {
    if (fetchFails) throw new Error('offline');
    return { ok: true, json: async () => ({ email: tokenEmail, name: 'x', picture: '' }) };
  };
  const SheetsAPI = { getAll: async () => { if (sheetFails) throw new Error('sheet'); return users; } };
  const toast = (m) => log.toasts.push(m);
  const Router = { go: (s) => log.renders.push(s) };
  const Auth = new Function('State', 'localStorage', 'applyRolePreview', 'fetch', 'SheetsAPI', 'toast', 'Router', 'console',
    'return {' + METHODS + ', logout() { this._lo(); } };')(State, localStorage, applyRolePreview, fetch, SheetsAPI, toast, Router, { warn() {} });
  Auth._lo = () => { log.logout++; State.user = null; localStorage.removeItem('mt_user'); };
  return { Auth, State, ls, log };
}

const A = 'a@x.biz', B = 'b@x.biz';
const USERS = [[A, '가', 'admin'], [B, '나', 'worker']];

(async () => {
  await t('① 저장된 worker · 시트 admin → admin 으로, 화면 다시 그림', async () => {
    const e = makeEnv({ saved: { email: A, role: 'worker' }, tokenEmail: A, users: USERS });
    await e.Auth.refreshIdentity();
    assert.strictEqual(e.State.user.role, 'admin');
    assert.strictEqual(JSON.parse(e.ls.mt_user).role, 'admin', '다음 부팅을 위해 저장도 바뀌어야 한다');
    assert.deepStrictEqual(e.log.renders, ['production']);
  });

  await t('② 바뀐 게 없으면 다시 그리지 않는다', async () => {
    const e = makeEnv({ saved: { email: A, role: 'admin' }, tokenEmail: A, users: USERS });
    await e.Auth.refreshIdentity();
    assert.strictEqual(e.State.user.role, 'admin');
    assert.deepStrictEqual(e.log.renders, []);
    assert.deepStrictEqual(e.log.toasts, []);
  });

  await t('③ 토큰 계정이 다르면 토큰 계정으로', async () => {
    const e = makeEnv({ saved: { email: B, role: 'worker' }, tokenEmail: A, users: USERS });
    e.ls.mt_role_preview = 'worker';
    await e.Auth.refreshIdentity();
    assert.strictEqual(e.State.user.email, A);
    assert.strictEqual(e.State.user.role, 'admin');
    assert.ok(!('mt_role_preview' in e.ls), '다른 사람의 미리보기 설정을 물려받으면 안 된다');
    assert.deepStrictEqual(e.log.renders, ['production']);
  });

  await t('④ 사용자 탭에 없는 계정은 로그아웃', async () => {
    const e = makeEnv({ saved: { email: 'z@x.biz', role: 'admin' }, tokenEmail: 'z@x.biz', users: USERS });
    await e.Auth.refreshIdentity();
    assert.strictEqual(e.log.logout, 1);
    assert.deepStrictEqual(e.log.renders, []);
  });

  await t('⑤ 네트워크 실패 — 그대로', async () => {
    const e = makeEnv({ saved: { email: A, role: 'worker' }, tokenEmail: A, users: USERS, fetchFails: true });
    await e.Auth.refreshIdentity();
    assert.strictEqual(e.State.user.role, 'worker');
    assert.deepStrictEqual(e.log.renders, []);
    const f = makeEnv({ saved: { email: A, role: 'worker' }, tokenEmail: A, users: USERS, sheetFails: true });
    await f.Auth.refreshIdentity();
    assert.strictEqual(f.State.user.role, 'worker', '시트를 못 읽으면 저장 역할을 지우지 않는다');
    assert.deepStrictEqual(f.log.renders, []);
  });

  await t('⑦ 옛 역할로 시작한 그리기가 끝난 뒤에 다시 그린다(늦게 끝난 옛 화면이 덮지 않게)', async () => {
    const e = makeEnv({ saved: { email: A, role: 'worker' }, tokenEmail: A, users: USERS });
    let finish; e.State._renderP = new Promise((r) => { finish = r; });
    const run = e.Auth.refreshIdentity();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepStrictEqual(e.log.renders, [], '옛 그리기가 안 끝났는데 다시 그렸다 — 옛 화면이 나중에 덮는다');
    finish(); await run;
    assert.deepStrictEqual(e.log.renders, ['production']);
    const rej = makeEnv({ saved: { email: A, role: 'worker' }, tokenEmail: A, users: USERS });
    rej.State._renderP = Promise.reject(new Error('render failed'));
    await rej.Auth.refreshIdentity();
    assert.deepStrictEqual(rej.log.renders, ['production'], '옛 그리기가 실패해도 다시 그려야 한다');
    assert.ok(SRC.includes('State._renderP = renderer(params);'), 'Router.render 가 그리기 약속을 남기지 않는다');
  });

  await t('⑥ 부팅 배선', async () => {
    assert.ok(SRC.includes("if (savedUser) Auth.refreshIdentity().catch(e => console.warn('[role-refresh]', e));"));
    const boot = SRC.indexOf("if (savedUser) Auth.refreshIdentity()");
    assert.ok(boot > SRC.indexOf('ShipApprovePush.consumeGo() && !restoreLastScreen()'), '첫 화면을 그린 뒤에 불러야 한다(부팅을 막지 않게)');
  });

  console.log('✅ role-refresh ' + ok.length + '건 통과\n  - ' + ok.join('\n  - '));
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
