// /api/team-data.js
// 공지사항 / TODO / 출고요청처럼 용량이 작은 데이터를 팀 전체가 공유하기 위한 API입니다.
// 입고·출고 파일 데이터(api/shared-data.js)와는 별도의 KV 키를 사용해서,
// 큰 파일 데이터 동기화와 사용량 한도(quota)를 나눠 씁니다.
// 환경변수는 api/shared-data.js와 동일한 KV_REST_API_URL / KV_REST_API_TOKEN을 그대로 사용합니다.

const KV_URL = process.env.KV_REST_API_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN;
const KEY = 'lush_team_data_v1';
const KV_TIMEOUT_MS = 8000;

function fetchWithTimeout(url, options) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), KV_TIMEOUT_MS);
  return fetch(url, { ...options, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

async function kvGet() {
  const res = await fetchWithTimeout(`${KV_URL}/get/${KEY}`, {
    headers: { Authorization: `Bearer ${KV_TOKEN}` },
  });
  const json = await res.json();
  return json.result ? JSON.parse(json.result) : null;
}

async function kvSet(value) {
  const res = await fetchWithTimeout(`${KV_URL}/set/${KEY}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KV_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
  return res.ok;
}

// 오류 상세(KV 응답 등)는 화면에 보내지 않고 서버 로그에만 남김(요청 본문·개인정보는 남기지 않음)
function failMsg(where, e) {
  console.error(`team-data ${where} error:`, String((e && e.message) || e).slice(0, 200));
  return '서버 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
}

// 입고리스트 저장소(hash): 필드 = 차수 id(예: JP-141) → { id, country, batchNo, label, date, fileName, sheets, cols, rows, uploadedAt, uploadedBy }
//   GET               차수 전체 목록(행 포함)
//   POST {action:'save', batch}  같은 차수면 새 파일로 교체
//   POST {action:'delete', id}
const LIST_KEY = 'lush_inbound_lists_v1';
async function inboundLists(req, res, user) {
  const store = require('./_lib/auth').kv();
  const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
  try {
    if (req.method === 'GET') {
      const arr = await store.cmd(['HGETALL', LIST_KEY]) || [];
      const batches = [];
      for (let i = 0; i < arr.length; i += 2) { try { batches.push(JSON.parse(arr[i + 1])); } catch (e) { /* 깨진 항목 무시 */ } }
      batches.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (Number(b.batchNo) || 0) - (Number(a.batchNo) || 0));
      return res.status(200).json({ success: true, batches });
    }
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    body = body || {};
    if (body.action === 'delete') {
      if (user.role !== 'admin') return res.status(200).json({ success: false, error: '차수 삭제는 관리자만 할 수 있습니다.' });
      const id = clip(body.id, 60);
      if (!id) return res.status(200).json({ success: false, error: '삭제할 차수를 선택해 주세요.' });
      await store.cmd(['HDEL', LIST_KEY, id]);
      return res.status(200).json({ success: true });
    }
    if (body.action === 'save') {
      const b = body.batch || {};
      const id = clip(b.id, 60);
      // 예: JP-141 · JP-130-AYR · UK-32-33 · JP-110-프세제품 (구분 이름 최대 3개)
      if (!/^[A-Z]{2,3}-\d{1,4}(-[0-9A-Za-z가-힣_]{1,20}){0,3}$/.test(id)) return res.status(200).json({ success: false, error: '차수 정보가 올바르지 않습니다. (예: JP-141)' });
      const cols = (Array.isArray(b.cols) ? b.cols : []).slice(0, 40).map(c => clip(c, 40));
      const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 20000).map(r => ({
        sheet: clip(r.sheet, 40), code: clip(r.code, 40), name: clip(r.name, 200), total: Number(r.total) || 0,
        values: Object.fromEntries(Object.entries(r.values || {}).slice(0, 40).map(([k, v]) => [clip(k, 40), typeof v === 'number' ? v : clip(v, 100)])),
      }));
      const rec = {
        id, country: clip(b.country, 3), batchNo: clip(b.batchNo, 4), part: clip(b.part, 20), label: clip(b.label, 40), date: clip(b.date, 10), fileName: clip(b.fileName, 200),
        sheets: (Array.isArray(b.sheets) ? b.sheets : []).slice(0, 60).map(s => clip(s, 40)), cols, rows,
        // 파일 CHECK 시트 합계(전체·담당별) — 화면 합계는 이 기준
        check: b.check && typeof b.check === 'object' ? { total: Number(b.check.total) || 0, bySheet: Object.fromEntries(Object.entries(b.check.bySheet || {}).slice(0, 60).map(([k, v]) => [clip(k, 40), Number(v) || 0])) } : null,
        uploadedAt: new Date().toISOString(), uploadedBy: user.id,
      };
      const existed = await store.cmd(['HEXISTS', LIST_KEY, id]);
      await store.cmd(['HSET', LIST_KEY, id, JSON.stringify(rec)]);
      // 새 차수를 처음 올렸을 때만 모바일 Push(같은 차수 다시 올려 교체할 때는 보내지 않음). 실패해도 저장 결과는 그대로
      if (!existed) {
        try {
          const owners = new Set(rows.map(r => r.sheet)).size;
          await Promise.race([
            require('./_lib/push').notifyNew(store, [{ kind: 'inboundList', item: { id, label: rec.label, date: rec.date, rows: rows.length, owners } }]),
            new Promise(r => setTimeout(r, 7000)),
          ]);
        } catch (e) { console.error('inbound list push error', e); }
      }
      return res.status(200).json({ success: true, batch: { id, label: rec.label, rows: rows.length } });
    }
    return res.status(200).json({ success: false, error: 'Unsupported action' });
  } catch (e) {
    return res.status(200).json({ success: false, error: failMsg('inbound-lists', e) });
  }
}

// 품질리스트(시험의뢰서 엑셀) 저장소(hash): 필드 = 차수 id(예: Q-142) → { id, batchNo, label, fileName, rows, uploadedAt, uploadedBy }
//   rows: { kind:'단품'|'GIFT', plu, name, lot, date, qty, code(파일 제품코드), items:[GIFT 구성품 {plu,name,lot,date}] }
//   GET / POST {action:'save', batch} / POST {action:'delete', id}(관리자만)
//   차수 번호는 해마다 1차부터 다시 시작(2027년~): 2026년은 예전 그대로 Q-142 / C-142, 2027년부터 Q-2027-1 / C-2027-1
const QUALITY_KEY = 'lush_quality_lists_v1';
const BASE_YEAR = 2026;
const kstDay = v => { const t = v ? Date.parse(v) : NaN; return new Date((isNaN(t) ? Date.now() : t) + 9 * 3600e3).toISOString().slice(0, 10); };
// 차수의 연도: ① 파일에 적힌 연도 ② day(입고는 입고 예정일, 품질은 올린 날짜) 기준. 12월의 30차 이하는 다음 해, 1~3월의 100차 이상은 전년도
function batchYear(no, explicit, day) {
  const n = Number(no) || 0, thisYear = Number(kstDay().slice(0, 4));
  const ey = Number(explicit) || 0;
  if (ey >= BASE_YEAR && ey <= thisYear + 1) return ey;
  let d = /^\d{4}-\d{2}-\d{2}$/.test(String(day || '')) ? String(day) : kstDay();
  if (Number(d.slice(0, 4)) > thisYear + 1) d = kstDay(); // 잘못 적힌 먼 미래 날짜
  let y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7));
  if (m === 12 && n <= 30) y += 1; else if (m <= 3 && n >= 100) y -= 1;
  return Math.max(y, BASE_YEAR);
}
const batchKey = (prefix, no, year) => prefix + '-' + (year > BASE_YEAR ? year + '-' : '') + no;
const batchLabel = (no, year) => (year > BASE_YEAR ? year + '년 ' : '') + no + '차';
// 드라이브 스크립트 기록은 이름의 첫 단어로 차수 겹침을 보므로 띄어쓰기 없이(2027년1차)
const replyLabel = (label, user) => user && user.drive ? label.replace(/년 (?=\d)/, '년') : label;
async function qualityLists(req, res, user) {
  const store = require('./_lib/auth').kv();
  const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
  try {
    if (req.method === 'GET') {
      const arr = await store.cmd(['HGETALL', QUALITY_KEY]) || [];
      const batches = [];
      for (let i = 0; i < arr.length; i += 2) { try { batches.push(JSON.parse(arr[i + 1])); } catch (e) { /* 깨진 항목 무시 */ } }
      batches.sort((a, b) => (Number(b.year) || BASE_YEAR) - (Number(a.year) || BASE_YEAR) || (Number(b.batchNo) || 0) - (Number(a.batchNo) || 0) || String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')));
      return res.status(200).json({ success: true, batches });
    }
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    body = body || {};
    if (body.action === 'delete') {
      if (user.role !== 'admin') return res.status(200).json({ success: false, error: '차수 삭제는 관리자만 할 수 있습니다.' });
      const id = clip(body.id, 60);
      if (!id) return res.status(200).json({ success: false, error: '삭제할 차수를 선택해 주세요.' });
      await store.cmd(['HDEL', QUALITY_KEY, id]);
      return res.status(200).json({ success: true });
    }
    // 구글 드라이브 자동 반영(apps-script/quality-drive-sync.gs): 시트 글자 값을 받아 화면 업로드와 같은 규칙(js/quality-parse.js)으로 해석
    if (body.action === 'import') {
      const sheets = (Array.isArray(body.sheets) ? body.sheets : []).slice(0, 20).map(s => ({
        name: clip(s && s.name, 60),
        aoa: (Array.isArray(s && s.aoa) ? s.aoa : []).slice(0, 6000).map(r => (Array.isArray(r) ? r : []).slice(0, 40).map(v => clip(v, 200))),
      }));
      const fileName = clip(body.fileName, 200);
      const p = require('../js/quality-parse.js').parseSheets(sheets, fileName);
      if (!p.rows.length) return res.status(200).json({ success: false, error: '목록 시트((PLU) 칸이 있는 단품·GIFT 시트)를 찾지 못했습니다.' });
      if (!p.batchNo) return res.status(200).json({ success: false, error: '차수를 찾지 못했습니다. 파일명에 "142차"처럼 차수를 넣어 주세요.' });
      body = { action: 'save', batch: { id: 'Q-' + p.batchNo, batchNo: p.batchNo, year: p.year || clip(body.folderYear, 4), label: p.batchNo + '차', fileName, rows: p.rows, source: 'drive' }, day: kstDay(clip(body.modified, 40)) }; // 연도: 파일에 적힌 연도 → 드라이브 폴더 이름의 연도 → 파일 수정일
    }
    if (body.action === 'save') {
      const b = body.batch || {};
      let id = clip(b.id, 60);
      if (!/^Q-\d{1,4}(-[0-9A-Za-z가-힣_]{1,20}){0,2}$/.test(id)) return res.status(200).json({ success: false, error: '차수 정보가 올바르지 않습니다. (예: 142차 시험의뢰서.xlsx)' });
      // 연도는 여기서 한 번만 정함(화면이 보낸 id의 번호 + 파일에 적힌 연도). 뒤에 글자가 붙은 id는 그대로
      let year = BASE_YEAR, label = clip(b.label, 40);
      const im = id.match(/^Q-(\d{1,4})$/);
      if (im) { year = batchYear(im[1], b.year, body.day); id = batchKey('Q', im[1], year); label = batchLabel(im[1], year); }
      // 화면 업로드: 같은 연도·차수가 이미 있으면 바꿀지 먼저 물어봄
      if (body.ask && !body.replace && await store.cmd(['HEXISTS', QUALITY_KEY, id])) return res.status(200).json({ success: false, exists: true, batch: { id, label } });
      const item = r => ({ plu: clip(r.plu, 20), name: clip(r.name, 200), lot: clip(r.lot, 40), date: clip(r.date, 10) });
      const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 5000).map(r => ({
        kind: r.kind === 'GIFT' ? 'GIFT' : '단품', ...item(r), qty: r.qty == null || r.qty === '' ? null : Number(r.qty) || 0, code: clip(r.code, 40),
        items: r.kind === 'GIFT' ? (Array.isArray(r.items) ? r.items : []).slice(0, 30).map(item) : undefined,
      }));
      const rec = { id, batchNo: clip(b.batchNo, 4), year: String(year), label, fileName: clip(b.fileName, 200), rows, source: b.source === 'drive' ? 'drive' : 'upload', uploadedAt: new Date().toISOString(), uploadedBy: user.id };
      await store.cmd(['HSET', QUALITY_KEY, id, JSON.stringify(rec)]);
      return res.status(200).json({ success: true, batch: { id, label: replyLabel(rec.label, user), rows: rows.length } });
    }
    return res.status(200).json({ success: false, error: 'Unsupported action' });
  } catch (e) {
    return res.status(200).json({ success: false, error: failMsg('quality-lists', e) });
  }
}

// 입고리스트 샘플(수입팀 상품 입고 CHECKLIST) 저장소(hash): 필드 = 차수 id(예: C-142) → { id, batchNo, label, country, orders, eta, info, sheets, cols, rows, etaHistory, fileName, modified, … }
//   rows: { sheet, plu, name, qty, values:{분배처:수량}, details:[{lot,date,ref,cs,qty}] }
//   같은 차수를 다시 받으면 교체. 실시간 입고 예정일이 바뀌면 etaHistory에 남김. 더 오래된 파일(modified가 이전)이 늦게 오면 무시
const CHECKLIST_KEY = 'lush_checklists_v1';
// 체크리스트가 바뀌면 입고 데이터(팀 공유 inbound)도 다시 만듦 — 실패해도 체크리스트 저장은 그대로(새벽 자동·동기화 버튼으로 보정)
async function syncInbound(store) {
  try { await Promise.race([require('./_lib/inbound-checklist').rebuild(store), new Promise(r => setTimeout(r, 8000))]); } catch (e) { console.error('inbound rebuild error', e); }
}
async function checklists(req, res, user) {
  const store = require('./_lib/auth').kv();
  const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
  try {
    if (req.method === 'GET') {
      const arr = await store.cmd(['HGETALL', CHECKLIST_KEY]) || [];
      const batches = [];
      for (let i = 0; i < arr.length; i += 2) { try { batches.push(JSON.parse(arr[i + 1])); } catch (e) { /* 깨진 항목 무시 */ } }
      batches.sort((a, b) => String(b.eta || '').localeCompare(String(a.eta || '')) || (Number(b.batchNo) || 0) - (Number(a.batchNo) || 0));
      return res.status(200).json({ success: true, batches });
    }
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    body = body || {};
    if (body.action === 'delete') {
      if (user.role !== 'admin') return res.status(200).json({ success: false, error: '차수 삭제는 관리자만 할 수 있습니다.' });
      const id = clip(body.id, 60);
      if (!id) return res.status(200).json({ success: false, error: '삭제할 차수를 선택해 주세요.' });
      await store.cmd(['HDEL', CHECKLIST_KEY, id]);
      await syncInbound(store);
      return res.status(200).json({ success: true });
    }
    let p = null;
    if (body.action === 'import') {
      // 구글 드라이브(apps-script/quality-drive-sync.gs) 또는 화면 업로드: 시트 값을 받아 js/checklist-parse.js로 해석
      const sheets = (Array.isArray(body.sheets) ? body.sheets : []).slice(0, 30).map(s => ({
        name: clip(s && s.name, 60),
        aoa: (Array.isArray(s && s.aoa) ? s.aoa : []).slice(0, 4000).map(r => (Array.isArray(r) ? r : []).slice(0, 60).map(v => clip(v, 300))),
      }));
      p = require('../js/checklist-parse.js').parseSheets(sheets, clip(body.fileName, 300));
    } else if (body.action === 'save') {
      p = body.parsed || null; // 화면 업로드: 브라우저에서 해석한 결과
    }
    if (!p) return res.status(200).json({ success: false, error: 'Unsupported action' });
    if (!p.batchNo) return res.status(200).json({ success: false, error: '파일명에서 차수를 찾지 못했습니다. (예: … - 142차)_….xlsx)' });
    if (!Array.isArray(p.rows) || !p.rows.length) return res.status(200).json({ success: false, error: '분배 표(PLU · Description · 수량 · 리테일 …)를 찾지 못했습니다.' });
    const modified = clip(body.modified, 40), no = clip(p.batchNo, 4);
    if (!/^\d{1,4}$/.test(no)) return res.status(200).json({ success: false, error: '차수 정보가 올바르지 않습니다.' });
    const year = batchYear(no, p.year, clip(p.eta, 10) || kstDay(modified));
    const id = batchKey('C', no, year);
    const oldRaw = await store.cmd(['HGET', CHECKLIST_KEY, id]);
    let old = null; try { old = oldRaw ? JSON.parse(oldRaw) : null; } catch (e) { old = null; }
    // 드라이브 자동 반영만: 더 오래된 파일이 늦게 와도 덮어쓰지 않음. 화면에서 직접 올린 파일은 항상 반영
    // (같은 파일명을 다시 보낸 경우는 해석 규칙이 바뀌었을 수 있으니 항상 반영)
    if (user.drive && old && old.modified && modified && modified < old.modified && old.fileName !== clip(body.fileName, 300)) return res.status(200).json({ success: true, skipped: true, reason: '이미 더 최근 파일이 반영되어 있습니다.', batch: { id, label: replyLabel(String(old.label || ''), user) } });
    // 새 파일에서 입고일을 찾지 못하면(Checklist 시트 없음·파일명에 날짜 없음) 이미 저장된 입고일을 유지
    const eta = clip(p.eta, 10) || (old && old.eta) || '';
    const etaHistory = (old && Array.isArray(old.etaHistory) ? old.etaHistory : []).slice(-20);
    if (old && old.eta && eta && old.eta !== eta) etaHistory.push({ from: old.eta, to: eta, at: new Date().toISOString(), file: clip(body.fileName, 200) });
    const num = v => Number(v) || 0;
    const rows = p.rows.slice(0, 5000).map(r => ({
      sheet: clip(r.sheet, 60), plu: clip(r.plu, 20), name: clip(r.name, 200), qty: num(r.qty),
      values: Object.fromEntries(Object.entries(r.values || {}).slice(0, 40).map(([k, v]) => [clip(k, 40), num(v)])), // 표 중간 머리글로 매장 칸이 늘어날 수 있어 40개까지
      details: (Array.isArray(r.details) ? r.details : []).slice(0, 60).map(d => ({ lot: clip(d.lot, 40), date: clip(d.date, 10), ref: clip(d.ref, 40), cs: clip(d.cs, 20), qty: num(d.qty) })),
    }));
    // 입고 정보(Order Number·Pallet 수·주요 입고 제품·수정내역)·제조국·주문 구분도 새 파일에 없으면 기존 값 유지
    const info = p.info || {}, oi = (old && old.info) || {};
    const keep = (v, o, n) => clip(v, n) || clip(o, n);
    const country = keep(p.country, old && old.country, 3);
    const rec = {
      id, batchNo: no, year: String(year), label: batchLabel(no, year) + (country ? ' ' + country : ''), country, orders: keep(p.orders, old && old.orders, 200),
      eta, fileDate: keep(p.fileDate, old && old.fileDate, 10), etaHistory,
      info: { orders: keep(info.orders, oi.orders, 300), pallets: keep(info.pallets, oi.pallets, 40), products: keep(info.products, oi.products, 300), changes: keep(info.changes, oi.changes, 1000) },
      sheets: (Array.isArray(p.sheets) ? p.sheets : []).slice(0, 30).map(s => clip(s, 60)), cols: (Array.isArray(p.cols) ? p.cols : []).slice(0, 40).map(s => clip(s, 40)), rows,
      fileName: clip(body.fileName, 300), modified: user.drive || !old || !old.modified || modified > old.modified ? modified : old.modified, source: user.drive ? 'drive' : 'upload', uploadedAt: new Date().toISOString(), uploadedBy: user.id,
    };
    await store.cmd(['HSET', CHECKLIST_KEY, id, JSON.stringify(rec)]);
    await syncInbound(store); // 입고·월별 입고현황·입고 상세조회 데이터도 체크리스트로 다시 만듦
    return res.status(200).json({ success: true, batch: { id, label: replyLabel(rec.label, user), rows: rows.length, eta, etaChanged: !!(old && old.eta && old.eta !== eta) } });
  } catch (e) {
    return res.status(200).json({ success: false, error: failMsg('checklists', e) });
  }
}

// PLU별 제품코드·담당자(제품 마스터 엑셀): { updatedAt, updatedBy, fileName, map: { PLU: [[제품코드, 담당자, 제품명], ...] } } 한 덩어리로 보관
//   GET / POST {action:'save', fileName, map} — 새 파일을 올리면 통째로 교체
const PLU_KEY = 'lush_plu_master_v1';
const PLU_OVERRIDE_KEY = 'lush_plu_override_v1'; // hash: PLU → { mgr, by, at }
async function pluMaster(req, res, user) {
  const store = require('./_lib/auth').kv();
  const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
  try {
    if (req.method === 'GET') {
      const raw = await store.cmd(['GET', PLU_KEY]);
      let data = null;
      try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = null; }
      // 화면에서 수기로 지정한 담당자(PLU별) — 마스터에 담당자가 없을 때 사용
      const arr = await store.cmd(['HGETALL', PLU_OVERRIDE_KEY]) || [];
      const overrides = {};
      for (let i = 0; i < arr.length; i += 2) { try { overrides[arr[i]] = JSON.parse(arr[i + 1]); } catch (e) { /* 무시 */ } }
      // 게스트에게는 PLU별 담당자(직원 이름)·올린 사람을 빈칸으로, 수기 지정 담당자는 보내지 않음
      if (user.role === 'guest') {
        if (data && data.map && typeof data.map === 'object') {
          const map = {};
          Object.keys(data.map).forEach(k => {
            const v = data.map[k];
            map[k] = Array.isArray(v) ? v.map(e => (Array.isArray(e) ? [e[0], ''].concat(e.slice(2)) : e)) : v;
          });
          data = { ...data, map, updatedBy: '' };
        }
        return res.status(200).json({ success: true, master: data, overrides: {} });
      }
      return res.status(200).json({ success: true, master: data, overrides });
    }
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    body = body || {};
    if (body.action === 'override') {
      const plu = clip(body.plu, 20).trim(), mgr = clip(body.mgr, 40).trim();
      if (!plu) return res.status(200).json({ success: false, error: 'PLU가 없습니다.' });
      if (!mgr) await store.cmd(['HDEL', PLU_OVERRIDE_KEY, plu]);
      else await store.cmd(['HSET', PLU_OVERRIDE_KEY, plu, JSON.stringify({ mgr, by: user.id, at: new Date().toISOString() })]);
      return res.status(200).json({ success: true });
    }
    if (body.action === 'save') {
      const map = {};
      Object.entries(body.map || {}).slice(0, 20000).forEach(([k, list]) => {
        const key = clip(k, 20).trim();
        if (!key || !Array.isArray(list)) return;
        map[key] = list.slice(0, 5).map(x => [clip(x && x[0], 40), clip(x && x[1], 40), clip(x && x[2], 120), clip(x && x[3], 60), clip(x && x[4], 10)]); // 제품코드·담당자·제품명·제품군·단위
      });
      if (!Object.keys(map).length) return res.status(200).json({ success: false, error: 'PLU 정보를 찾지 못했습니다.' });
      const rec = { updatedAt: new Date().toISOString(), updatedBy: user.id, fileName: clip(body.fileName, 200), count: Object.keys(map).length, map };
      await store.cmd(['SET', PLU_KEY, JSON.stringify(rec)]);
      await syncInbound(store); // 제품코드·제품군·단위가 바뀌었을 수 있으니 입고 데이터도 다시 만듦
      return res.status(200).json({ success: true, count: rec.count });
    }
    return res.status(200).json({ success: false, error: 'Unsupported action' });
  } catch (e) {
    return res.status(200).json({ success: false, error: String((e && e.message) || e) });
  }
}

// 제품 정렬 순서(입고리스트·품질리스트): { codes:[제품코드 순서], updatedAt, updatedBy, fileName }
//   엑셀 A열 제품코드를 위에서부터 순서로(담당자 이름은 받지도 저장하지도 않음)
//   GET: 관리자·팀원만(게스트는 빈 목록 — 정렬 미적용) / POST {action:'save', codes, fileName}: 관리자·팀원
const PRODUCT_ORDER_KEY = 'lush_product_order_v1';
async function productOrder(req, res, user) {
  const store = require('./_lib/auth').kv();
  const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
  try {
    if (req.method === 'GET') {
      if (user.role === 'guest') return res.status(200).json({ success: true, order: { codes: [] } });
      const raw = await store.cmd(['GET', PRODUCT_ORDER_KEY]);
      let data = null; try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = null; }
      return res.status(200).json({ success: true, order: data && Array.isArray(data.codes) ? data : { codes: [] } });
    }
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    body = body || {};
    if (body.action !== 'save') return res.status(200).json({ success: false, error: 'Unsupported action' });
    if (user.role !== 'admin' && user.role !== 'member') return res.status(200).json({ success: false, error: '정렬 순서를 바꿀 권한이 없습니다.' }); // 관리자·팀원(게스트는 guard에서도 차단)
    if (!Array.isArray(body.codes)) return res.status(200).json({ success: false, error: '제품코드 목록이 올바르지 않습니다.' });
    const seen = new Set(), codes = [];
    body.codes.slice(0, 10000).forEach(c => { const s = clip(c, 40); const k = s.toUpperCase(); if (s && !seen.has(k)) { seen.add(k); codes.push(s); } });
    const rec = { codes, updatedAt: new Date().toISOString(), updatedBy: user.id, fileName: clip(body.fileName, 200) };
    await store.cmd(['SET', PRODUCT_ORDER_KEY, JSON.stringify(rec)]);
    return res.status(200).json({ success: true, count: codes.length });
  } catch (e) {
    return res.status(200).json({ success: false, error: failMsg('product-order', e) });
  }
}

// 제품코드별 담당 지정(신규 제품 추가 포함): hash 필드 = 제품코드(대문자) → { code, plu, name, mgr, by, at }
//   입고리스트·품질리스트·정렬 순서에서 PLU 담당자 정보보다 먼저 씀. 담당은 구역 이름(뉴·볼케이노·하나미 등) 전제
//   GET: 관리자·팀원 전체, 게스트는 담당 값 빈칸 / POST {action:'set', code, plu, name, mgr} · {action:'delete', code}: 관리자·팀원
const PRODUCT_EXTRA_KEY = 'lush_product_extra_v1';
async function productExtra(req, res, user) {
  const store = require('./_lib/auth').kv();
  const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
  try {
    if (req.method === 'GET') {
      const arr = await store.cmd(['HGETALL', PRODUCT_EXTRA_KEY]) || [];
      const items = [];
      for (let i = 0; i < arr.length; i += 2) { try { const x = JSON.parse(arr[i + 1]); if (user.role === 'guest') x.mgr = ''; delete x.by; items.push(x); } catch (e) { /* 깨진 항목 무시 */ } }
      return res.status(200).json({ success: true, items });
    }
    if (user.role !== 'admin' && user.role !== 'member') return res.status(200).json({ success: false, error: '담당을 지정할 권한이 없습니다.' });
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    body = body || {};
    // 엑셀 일괄 반영: items [{ row, code, plu, name, mgr }] 최대 2,000줄. 잘못된 줄은 건너뛰고 몇 번째 줄인지 돌려줌
    // 빈칸은 이전 값 유지, PLU·담당 둘 다 없으면 건너뜀. 한 번에 읽고(HGETALL) 한 번에 저장(HSET 여러 필드)
    if (body.action === 'bulkSet') {
      const list = Array.isArray(body.items) ? body.items.slice(0, 2000) : [];
      if (!list.length) return res.status(200).json({ success: false, error: '반영할 줄이 없습니다.' });
      const arr = await store.cmd(['HGETALL', PRODUCT_EXTRA_KEY]) || [];
      const cur = {}; for (let i = 0; i < arr.length; i += 2) { try { cur[arr[i]] = JSON.parse(arr[i + 1]); } catch (e) { /* 무시 */ } }
      const at = new Date().toISOString(), saved = {}, skipped = [];
      list.forEach((it, i) => {
        const row = Number(it && it.row) || i + 1;
        const c = clip(it && it.code, 40), p = clip(it && it.plu, 20), n = clip(it && it.name, 120), m = clip(it && it.mgr, 40);
        if (!/^[A-Za-z0-9][A-Za-z0-9\-_.]{0,39}$/.test(c)) { skipped.push({ row, reason: '제품코드 형식' }); return; }
        if (p && !/^\d{1,20}$/.test(p)) { skipped.push({ row, reason: 'PLU는 숫자만' }); return; }
        const f = c.toUpperCase(), old = saved[f] || cur[f] || null;
        const plu = p || (old && old.plu) || '', mgr = m || (old && old.mgr) || '';
        if (!plu && !mgr) { skipped.push({ row, reason: 'PLU·담당 없음' }); return; }
        saved[f] = { code: c, plu, name: n || (old && old.name) || '', mgr, by: user.id, at };
      });
      const fields = Object.keys(saved);
      if (fields.length) await store.cmd(['HSET', PRODUCT_EXTRA_KEY].concat(...fields.map(f => [f, JSON.stringify(saved[f])])));
      // PLU ↔ 제품코드 연결이 있으면 입고·월별 입고현황 데이터도 바로 다시 만듦(실패해도 저장은 그대로, 새벽 자동·동기화 버튼으로 보정)
      if (fields.some(f => saved[f].plu)) await syncInbound(store);
      return res.status(200).json({ success: true, saved: fields.length, skipped: skipped.slice(0, 200), items: fields.map(f => ({ code: saved[f].code, plu: saved[f].plu, name: saved[f].name, mgr: saved[f].mgr, at })) });
    }
    const code = clip(body.code, 40);
    if (!/^[A-Za-z0-9][A-Za-z0-9\-_.]{0,39}$/.test(code)) return res.status(200).json({ success: false, error: '제품코드를 확인해 주세요. (영문·숫자, 40자 이내)' });
    const field = code.toUpperCase();
    if (body.action === 'delete') { await store.cmd(['HDEL', PRODUCT_EXTRA_KEY, field]); await syncInbound(store); return res.status(200).json({ success: true }); }
    if (body.action !== 'set') return res.status(200).json({ success: false, error: 'Unsupported action' });
    const plu = clip(body.plu, 20), name = clip(body.name, 120), mgr = clip(body.mgr, 40);
    if (plu && !/^\d{1,20}$/.test(plu)) return res.status(200).json({ success: false, error: 'PLU는 숫자만 넣어 주세요.' });
    const oldRaw = await store.cmd(['HGET', PRODUCT_EXTRA_KEY, field]);
    let old = null; try { old = oldRaw ? JSON.parse(oldRaw) : null; } catch (e) { old = null; }
    // 담당은 비워도 됨(신제품 PLU ↔ 제품코드만 먼저 등록). 단 PLU도 담당도 없으면 저장할 게 없음
    const keepPlu = plu || (old && old.plu) || '', keepMgr = mgr || (old && old.mgr) || '';
    if (!keepMgr && !keepPlu) return res.status(200).json({ success: false, error: '담당 또는 PLU를 넣어 주세요.' });
    // 비워 보낸 PLU·제품명·담당은 이전 값 유지
    const rec = { code, plu: keepPlu, name: name || (old && old.name) || '', mgr: keepMgr, by: user.id, at: new Date().toISOString() };
    await store.cmd(['HSET', PRODUCT_EXTRA_KEY, field, JSON.stringify(rec)]);
    // PLU 연결이 새로 생기거나 바뀌면 입고 데이터도 바로 다시 만듦(담당만 바꾼 경우는 입고 데이터와 무관)
    if (rec.plu && rec.plu !== ((old && old.plu) || '')) await syncInbound(store);
    return res.status(200).json({ success: true, item: { code: rec.code, plu: rec.plu, name: rec.name, mgr: rec.mgr, at: rec.at } });
  } catch (e) {
    return res.status(200).json({ success: false, error: failMsg('product-extra', e) });
  }
}

// 구글 드라이브 자동 반영: Apps Script가 x-sync-secret 머리글로 보낸 품질리스트 'import'만 로그인 없이 허용
// (비밀값은 Vercel 환경변수 QUALITY_SYNC_SECRET과 Apps Script 스크립트 속성에 같은 값으로 넣음, 코드에는 두지 않음)
function driveSyncUser(req) {
  const expected = process.env.QUALITY_SYNC_SECRET || '';
  const given = String((req.headers && req.headers['x-sync-secret']) || '');
  if (!expected || expected.length < 16 || !given || req.method !== 'POST' || !req.query || ['quality-lists', 'checklists'].indexOf(req.query.part) < 0) return null;
  const crypto = require('crypto');
  const a = crypto.createHash('sha256').update(expected).digest(), b = crypto.createHash('sha256').update(given).digest();
  return crypto.timingSafeEqual(a, b) ? { id: 'google-drive', role: 'editor', drive: true } : null;
}

module.exports = async (req, res) => {
  const drive = driveSyncUser(req);
  if (drive) {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    if (!body || body.action !== 'import') return res.status(200).json({ success: false, error: 'import만 허용됩니다.' });
    res.setHeader('Cache-Control', 'no-store');
    return req.query.part === 'checklists' ? checklists(req, res, drive) : qualityLists(req, res, drive);
  }
  // 로그인한 사람만(api/_lib/auth.js). 게스트는 보기만, 새벽 자동 동기화(Vercel cron)는 허용
  const authUser = await require('./_lib/auth').guard(req, res, { write: r => r.method !== 'GET' });
  if (!authUser) return;
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  // 입고리스트(엑셀 입고 분배리스트)는 차수별로 따로 보관: /api/team-data?part=inbound-lists (팀 공유 데이터를 무겁게 하지 않도록 분리)
  if (req.query && req.query.part === 'inbound-lists') return inboundLists(req, res, authUser);
  // 품질리스트(시험의뢰서) · PLU별 제품코드/담당자
  if (req.query && req.query.part === 'quality-lists') return qualityLists(req, res, authUser);
  if (req.query && req.query.part === 'plu-master') return pluMaster(req, res, authUser);
  // 입고리스트 샘플(수입팀 상품 입고 CHECKLIST)
  if (req.query && req.query.part === 'checklists') return checklists(req, res, authUser);
  // 제품 정렬 순서(입고리스트·품질리스트, 제품코드 순서)
  if (req.query && req.query.part === 'product-order') return productOrder(req, res, authUser);
  // 제품코드별 담당 지정(신규 제품 추가)
  if (req.query && req.query.part === 'product-extra') return productExtra(req, res, authUser);
  if (!KV_URL || !KV_TOKEN) {
    res.status(200).json({ success: false, error: 'KV_REST_API_URL/KV_REST_API_TOKEN 환경변수가 설정되지 않았습니다.' });
    return;
  }
  try {
    if (req.method === 'GET') {
      const data = await kvGet();
      res.status(200).json({ success: true, data: data || { notices: [], todos: [], requests: [] } });
      return;
    }
    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (e) { body = null; }
      }
      if (!body) {
        res.status(200).json({ success: false, error: '잘못된 요청 본문입니다.' });
        return;
      }
      // 화면 버전에 따라 일부 항목(예: 제품 불량 defects)을 모르고 올리는 경우가 있어,
      // 보낸 데이터에 없는 항목은 서버에 있던 값을 그대로 유지합니다.
      const freshItems = []; // 모바일 Push: 서버에 없던 신규 id만(수정·상태 변경·삭제·재저장은 제외)
      try {
        const current = await kvGet();
        // 저장 전 형식 검사(api/_lib/payload.js): 객체가 아니면 저장하지 않고, 서버 항목과 종류가 다른 항목은 서버 값 유지
        const bad = require('./_lib/payload').checkTopLevel(body, current);
        if (bad) { res.status(200).json({ success: false, error: bad }); return; }
        if (current && typeof current === 'object' && body && typeof body === 'object') {
          try {
            const recent = r => { const t = Date.parse(r.createdAt || r.date || ''); return isNaN(t) || Date.now() - t < 3 * 24 * 3600 * 1000; };
            [['notices', 'noticesDeleted'], ['todos', 'todosDeleted'], ['requests', 'requestsDeleted']].forEach(([key, delKey]) => {
              if (!Array.isArray(body[key]) || !Array.isArray(current[key])) return; // 서버에 목록 자체가 없으면(최초 저장) 보내지 않음
              const had = new Set(current[key].map(r => r && r.id).filter(Boolean));
              const gone = new Set([].concat(current[delKey] || [], body[delKey] || []));
              body[key].forEach(r => {
                if (!r || !r.id || had.has(r.id) || gone.has(r.id) || !recent(r)) return;
                const kind = key === 'notices' ? 'notice' : key === 'todos' ? 'todo' : r.type;
                freshItems.push({ kind, item: r });
              });
            });
          } catch (e) { /* 신규 판정 실패는 저장에 영향 없음 */ }
          Object.keys(current).forEach(k => { if (!(k in body)) body[k] = current[k]; });
          // 제품 불량(defects)은 누적 기록: 여러 사람이 동시에 올려도 서로 지우지 않도록 건(id)별로 합칩니다.
          // 같은 건이면 updatedAt이 더 최근인 쪽을 남기고, 삭제는 deleted 표시로 전달됩니다.
          // 출고 요청(requests): 목록을 통째로 올리면 다른 기기에서 막 등록한 요청이 덮여 사라지므로 건(id)별로 합칩니다.
          // 같은 건이면 updatedAt(없으면 createdAt)이 더 최근인 쪽, 지운 요청은 requestsDeleted(id 목록)로 전달돼 다시 살아나지 않음.
          // 공지(notices)·제품 확보(todos)도 같은 방식(지운 건은 noticesDeleted·todosDeleted).
          [['requests', 'requestsDeleted'], ['notices', 'noticesDeleted'], ['todos', 'todosDeleted']].forEach(([key, delKey]) => {
            if (!Array.isArray(current[key]) || !Array.isArray(body[key])) return;
            const deleted = new Set([].concat(current[delKey] || [], body[delKey] || []).filter(Boolean));
            const stamp = r => String(r.updatedAt || r.createdAt || '');
            const byId = new Map();
            const put = r => {
              if (!r || !r.id) return;
              const prev = byId.get(r.id);
              if (!prev || stamp(r) > stamp(prev)) byId.set(r.id, r);
            };
            body[key].forEach(put);    // 보낸 쪽 순서를 먼저 유지
            current[key].forEach(put); // 서버에만 있거나 서버 쪽이 더 최신인 건 반영
            const noId = body[key].filter(r => r && !r.id); // id 없는 예전 기록은 그대로 둠
            body[key] = Array.from(byId.values()).filter(r => !deleted.has(r.id)).concat(noId);
            body[delKey] = Array.from(deleted).slice(-2000);
          });
          // 메뉴 설정(menuConfig): 관리자만 바꿀 수 있고, 더 최신(updatedAt) 것만 반영
          if (body.menuConfig !== undefined) {
            const cur = current.menuConfig, inc = body.menuConfig;
            if (authUser.role !== 'admin' || !inc || !Array.isArray(inc.menus)) { if (cur) body.menuConfig = cur; else delete body.menuConfig; }
            else if (cur && String(cur.updatedAt || '') > String(inc.updatedAt || '')) body.menuConfig = cur;
          }
          // 재고(stock, 화면 '재고'): 제품 불량과 같이 건(id)별 병합, 삭제는 deleted 표시로 전달
          if (Array.isArray(current.stock) && Array.isArray(body.stock)) {
            const byId = new Map();
            const put = d => {
              if (!d || !d.id) return;
              const prev = byId.get(d.id);
              if (!prev || String(d.updatedAt || '') >= String(prev.updatedAt || '')) byId.set(d.id, d);
            };
            current.stock.forEach(put);
            body.stock.forEach(put);
            body.stock = Array.from(byId.values());
          }
          if (Array.isArray(current.defects) && Array.isArray(body.defects)) {
            const byId = new Map();
            const put = d => {
              if (!d || !d.id) return;
              const prev = byId.get(d.id);
              if (!prev || String(d.updatedAt || '') >= String(prev.updatedAt || '')) byId.set(d.id, d);
            };
            current.defects.forEach(put);
            body.defects.forEach(put);
            body.defects = Array.from(byId.values());
          }
        }
      } catch (e) {
        // 병합 실패(서버 데이터 읽기 실패 등) 시 받은 그대로 저장하면 다른 기기의 데이터가 지워질 수 있어 저장하지 않음
        res.status(200).json({ success: false, error: failMsg('merge', e) });
        return;
      }
      // 출고 요청 링크는 http(s)만 저장(javascript: 등은 빈칸)
      if (Array.isArray(body.requests)) {
        const { httpUrl } = require('./_lib/payload');
        body.requests.forEach(r => { if (r && typeof r === 'object' && r.url) r.url = httpUrl(r.url); });
      }
      const ok = await kvSet(body);
      // 저장이 끝난 신규 건만 자동 Push(관리자 설정·중복 확인은 api/_lib/push.js). 실패해도 저장 결과는 그대로
      if (ok && freshItems.length) {
        try {
          const P = require('./_lib/push'), A = require('./_lib/auth');
          await Promise.race([P.notifyNew(A.kv(), freshItems), new Promise(r => setTimeout(r, 7000))]);
        } catch (e) { console.error('push notify error', e); }
      }
      res.status(200).json({ success: ok });
      return;
    }
    res.status(200).json({ success: false, error: 'Unsupported method' });
  } catch (e) {
    res.status(200).json({ success: false, error: failMsg('team-data', e) });
  }
};
