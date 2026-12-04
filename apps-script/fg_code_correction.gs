/**
 * 스마트팩토리 시트에 바인딩된 Apps Script에서 실행한다.
 * 편집기에서 이 함수를 실행하면 대상 건수와 ID만 기록한다.
 */
function previewFgCodeCorrection() {
  annotateFgCodeCorrection();
}

/** 총괄이 미리보기 결과를 확인한 후 실행하는 쓰기 진입점. */
function applyFgCodeCorrection() {
  annotateFgCodeCorrection(true);
}

function annotateFgCodeCorrection(apply = false) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('스마트팩토리 시트에 바인딩된 프로젝트에서 실행하세요');
  const lock = apply === true ? LockService.getDocumentLock() : null;
  if (lock) lock.waitLock(30000);
  try {
    const tabs = [
      ['완제품LOT', ['lotId', 'itemCode', 'itemName']],
      ['작업지시서', ['woId', 'sopId', 'reqId', 'fgItemCode', 'name']]
    ];
    const plans = tabs.map(([tab, headers]) => {
      const sheet = ss.getSheetByName(tab);
      if (!sheet) throw new Error(tab + ' 탭을 찾을 수 없습니다');
      const rows = sheet.getRange(1, 1, Math.max(1, sheet.getLastRow()), headers.length).getDisplayValues();
      if (!headers.every((header, i) => rows[0][i] === header)) {
        throw new Error(tab + ' 탭의 열 이름 또는 순서가 예상과 다릅니다');
      }
      const codeIndex = headers.length - 2;
      const targets = [];
      rows.slice(1).forEach((row, i) => {
        const code = row[codeIndex].trim();
        const name = row[codeIndex + 1].replace('제조', '').trim();
        const corrected = /^(붕어빵|땅콩빵)( 반죽)?$/.test(name)
          ? (name.startsWith('붕어빵') ? 'FG008' : 'FG009') : '';
        if (!row[0] || !['FG008', 'FG009'].includes(code) || !corrected || code === corrected) return;
        const cell = sheet.getRange(i + 2, codeIndex + 1);
        const marker = '코드 정정 12/04';
        if (cell.getNote().includes(marker)) return;
        targets.push({ id: row[0], code, corrected, cell, rowNumber: i + 2, original: row });
      });
      return { tab, sheet, targets };
    });
    for (const { tab, sheet, targets } of plans) {
      console.log(JSON.stringify({ tab, count: targets.length, ids: targets.map(target => target.id) }));
      if (apply !== true) continue;
      for (const { rowNumber, original } of targets) {
        const current = sheet.getRange(rowNumber, 1, 1, original.length).getDisplayValues()[0];
        if (!original.every((value, i) => value === current[i])) {
          throw new Error(tab + ' 행이 조회 후 변경되었습니다. 미리보기부터 다시 실행하세요');
        }
      }
    }
    if (apply !== true) return;
    for (const { targets } of plans) {
      for (const { cell, code, corrected } of targets) {
        const oldNote = cell.getNote();
        if (oldNote.includes('코드 정정 12/04')) continue;
        const note = `코드 정정 12/04: ${code} → ${corrected} (당시 기록값 보존)`;
        cell.setNote(oldNote ? oldNote + '\n' + note : note);
      }
    }
    SpreadsheetApp.flush();
  } finally {
    if (lock) lock.releaseLock();
  }
}
