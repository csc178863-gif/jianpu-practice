'use strict';
/* 簡譜練習空間 — 純靜態版
   辨識：使用者自備 Google Gemini API 金鑰（只存 localStorage），照片由瀏覽器直送 Google。
   音源：Salamander Grand Piano（Yamaha C5，Alexander Holm，CC BY 3.0）公開 CDN 取樣。 */

const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICON_HEART = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19.8 5.1a5 5 0 0 0-7.1 0L12 5.8l-.7-.7a5 5 0 1 0-7.1 7.1l7.8 7.8 7.8-7.8a5 5 0 0 0 0-7.1Z"/></svg>';
const ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>';
const ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5Z"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
function setPlayIcon(playing) {
  const btn = $('#btn-play');
  if (btn) btn.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
}
function setFavButton() {
  const fav = $('#btn-fav');
  if (!fav) return;
  fav.innerHTML = ICON_HEART + '<span>收藏</span>';
  fav.classList.toggle('fav-on', !!(state.current && state.current.favorite));
}

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

/* ================= 儲存（IndexedDB，失敗退回 localStorage） ================= */
const DB_NAME = 'jianpu-practice', DB_STORE = 'scores';
let dbPromise = null;
function openDB() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('no idb'));
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
async function idbAll() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(DB_STORE).objectStore(DB_STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function idbPut(score) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(score);
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
  });
}
async function idbDelete(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).delete(id);
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
  });
}
const LS_SCORES = 'jianpu.scores.v1';
let useIDB = true;
async function loadScores() {
  try { return await idbAll(); }
  catch (e) {
    useIDB = false;
    try { return JSON.parse(localStorage.getItem(LS_SCORES) || '[]'); } catch (_) { return []; }
  }
}
async function saveScore(score) {
  score.updatedAt = Date.now();
  if (useIDB) { try { await idbPut(score); return; } catch (e) { useIDB = false; } }
  // localStorage 容量有限：不存原圖
  const all = state.scores.map(s => s.id === score.id ? score : s);
  try {
    localStorage.setItem(LS_SCORES, JSON.stringify(all.map(s => ({ ...s, images: [] }))));
  } catch (e) { toast('儲存空間不足，修改可能未保存'); }
}
async function removeScore(id) {
  if (useIDB) { try { await idbDelete(id); } catch (e) { /* ignore */ } }
  state.scores = state.scores.filter(s => s.id !== id);
  if (!useIDB) {
    try { localStorage.setItem(LS_SCORES, JSON.stringify(state.scores.map(s => ({ ...s, images: [] })))); } catch (e) {}
  }
}

/* ================= 資料模型 =================
   score: {id,title,subtitle,keyName,tempo,timeNum,timeDen,favorite,images:[dataURL],
           measures:[{number,section,chord,rh:[note],lh:[note]}],createdAt,updatedAt}
   note:  {d:0-7（0=休止）, o:八度點（正=高音點、負=低音點）, a:-1|0|1, b:拍數} */
function note(d, b, o, a) { return { d, b: b == null ? 1 : b, o: o || 0, a: a || 0 }; }
function demoScore() {
  const rh = [
    [1, 1, 5, 5, 6, 6, 5, 0], [4, 4, 3, 3, 2, 2, 1, 0],
    [5, 5, 4, 4, 3, 3, 2, 0], [5, 5, 4, 4, 3, 3, 2, 0],
    [1, 1, 5, 5, 6, 6, 5, 0], [4, 4, 3, 3, 2, 2, 1, 0]
  ];
  const chords = ['1', '4', '1', '5', '1', '4'];
  const sections = ['主歌', '', '', '', '', '尾奏'];
  const measures = rh.map((row, i) => ({
    number: i + 1,
    section: sections[i] || '',
    chord: chords[i],
    rh: row.map((d, j) => note(d, j === 6 ? 2 : 1)).filter((n, j) => !(j === 7)),
    lh: [note(chords[i] === '4' ? 4 : chords[i] === '5' ? 5 : 1, 2, -1),
         note(chords[i] === '4' ? 6 : chords[i] === '5' ? 7 : 5, 2, -1)]
  }));
  return {
    id: 'demo', title: '小星星（示範譜）', subtitle: '公有領域童謠 · 先按播放試聽',
    keyName: 'C', tempo: 100, timeNum: 4, timeDen: 4, favorite: false,
    images: [], measures, createdAt: Date.now(), updatedAt: Date.now(), demo: true
  };
}

/* 內建譜（scores.js）：精簡音符陣列展開成一般格式；和聲音放 note.p */
function builtinScores() {
  const expand = arr => (arr || []).map(t => {
    const n = note(t[0], t[1], t[2], t[3]);
    if (Array.isArray(t[4]) && t[4].length)
      n.p = t[4].map(q => ({ d: q[0], o: q[1] || 0, a: q[2] || 0 }));
    return n;
  });
  return (window.JIANPU_BUILTIN || []).map(raw => ({
    id: raw.id, title: raw.title, subtitle: raw.subtitle || '',
    keyName: raw.keyName || 'C', tempo: raw.tempo || 76,
    timeNum: raw.timeNum || 4, timeDen: raw.timeDen || 4, favorite: false,
    images: [], builtin: true,
    measures: (raw.measures || []).map(m => ({
      number: m.number, section: m.section || '', chord: m.chord || '',
      rh: expand(m.rh), lh: expand(m.lh)
    })),
    createdAt: Date.now(), updatedAt: Date.now()
  }));
}
/* 補 seed 尚未種過的內建譜：既有訪客重整後看得到新譜；
   已種過的 id 記在 localStorage，使用者刪掉內建譜不會再長回來；
   只新增、不覆蓋或刪除使用者自己的譜。 */
const LS_BUILTIN_SEEDED = 'jianpu.builtinSeeded.v1';
async function seedBuiltinScores() {
  let seeded = [];
  try { seeded = JSON.parse(localStorage.getItem(LS_BUILTIN_SEEDED) || '[]'); } catch (e) {}
  if (!Array.isArray(seeded)) seeded = [];
  for (const b of builtinScores()) {
    if (!seeded.includes(b.id) && !state.scores.some(s => s.id === b.id)) {
      state.scores.unshift(b);
      await saveScore(b);
    }
    if (!seeded.includes(b.id)) seeded.push(b.id);
  }
  try { localStorage.setItem(LS_BUILTIN_SEEDED, JSON.stringify(seeded)); } catch (e) {}
}

const state = {
  scores: [],
  current: null,          // 目前開啟的譜
  transpose: 0,
  tempo: 76,
  mode: 'all',            // all | no-melody | no-accomp
  editing: false,
  picked: [],             // [{name, dataUrl}] 待辨識照片（累加）
  uploadTargetId: null,   // null=新譜；否則加入既有譜
  queue: [],              // 辨識佇列 strips
  recognizing: false,
  libraryQuery: '',
  favOnly: false,
  pendingDeleteId: null
};

const settings = {
  get key() { return localStorage.getItem('jianpu.geminiKey') || ''; },
  set key(v) { v ? localStorage.setItem('jianpu.geminiKey', v) : localStorage.removeItem('jianpu.geminiKey'); },
  get model() { return localStorage.getItem('jianpu.geminiModel') || 'gemini-2.5-flash'; },
  set model(v) { localStorage.setItem('jianpu.geminiModel', v || 'gemini-2.5-flash'); },
  get inviteCode() { return localStorage.getItem('jianpu.inviteCode') || ''; },
  set inviteCode(v) { v ? localStorage.setItem('jianpu.inviteCode', v) : localStorage.removeItem('jianpu.inviteCode'); }
};
/* 分享連結可帶 ?code=邀請碼：存起來後把網址清乾淨，避免邀請碼留在瀏覽紀錄／被轉傳截圖 */
function captureInviteCodeFromUrl() {
  try {
    const url = new URL(location.href);
    const code = url.searchParams.get('code');
    if (!code) return;
    settings.inviteCode = code.trim();
    url.searchParams.delete('code');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    setTimeout(() => toast('邀請碼已儲存，可以開始上傳辨識了'), 300);
  } catch (_) {}
}

/* ================= 畫面切換 ================= */
function show(view) {
  ['library', 'upload', 'score'].forEach(v => { $('#view-' + v).hidden = v !== view; });
  document.body.classList.toggle('score-view', view === 'score');
  $('#player').hidden = view !== 'score';
  if (view !== 'score') Player.stop();
  window.scrollTo(0, 0);
}
function renderLibrary() {
  const list = $('#score-list');
  const q = state.libraryQuery.trim().toLowerCase();
  const scores = [...state.scores]
    .filter(s => !state.favOnly || s.favorite)
    .filter(s => !q || `${s.title || ''} ${s.subtitle || ''}`.toLowerCase().includes(q))
    .sort((a, b) => (b.favorite - a.favorite) || (b.updatedAt - a.updatedAt));
  $('#library-empty').hidden = scores.length > 0;
  $('#library-empty').textContent = state.scores.length
    ? '找不到符合的譜，換個關鍵字或取消收藏篩選。'
    : '譜庫是空的，上傳第一首簡譜吧。';
  list.innerHTML = scores.map(s => `
    <article class="score-card" data-open="${esc(s.id)}" tabindex="0" role="button" aria-label="開啟${esc(s.title || '未命名')}">
      <div class="grow">
        <div class="title">${esc(s.title || '未命名')}</div>
        <div class="meta">${esc(s.subtitle || '')}${s.subtitle ? ' · ' : ''}1=${esc(s.keyName || 'C')} · 拍速 ${s.tempo || 76} · ${s.measures.length} 小節</div>
      </div>
      <button class="card-icon-btn ${s.favorite ? 'fav-on' : ''}" data-card-fav="${esc(s.id)}" aria-label="${s.favorite ? '取消收藏' : '收藏'}">${ICON_HEART}</button>
      ${state.pendingDeleteId === s.id
        ? `<button class="confirm-delete" data-card-delete="${esc(s.id)}">確定刪除</button>`
        : `<button class="card-icon-btn" data-card-delete="${esc(s.id)}" aria-label="刪除">${ICON_TRASH}</button>`}
    </article>`).join('');
  $$('[data-open]', list).forEach(el => {
    el.addEventListener('click', () => openScore(el.dataset.open));
    el.addEventListener('keydown', e => {
      if (e.target.closest('button')) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openScore(el.dataset.open); }
    });
  });
  $$('[data-card-fav]', list).forEach(btn => btn.addEventListener('click', async e => {
    e.stopPropagation();
    const score = state.scores.find(x => x.id === btn.dataset.cardFav);
    if (!score) return;
    score.favorite = !score.favorite;
    await saveScore(score);
    renderLibrary();
    if (state.current && state.current.id === score.id) setFavButton();
  }));
  $$('[data-card-delete]', list).forEach(btn => btn.addEventListener('click', async e => {
    e.stopPropagation();
    const id = btn.dataset.cardDelete;
    if (state.pendingDeleteId !== id) {
      state.pendingDeleteId = id;
      renderLibrary();
      return;
    }
    state.pendingDeleteId = null;
    await removeScore(id);
    if (state.current && state.current.id === id) state.current = null;
    renderLibrary();
    toast('已刪除');
  }));
}

/* ================= 譜面顯示 ================= */
function sortedMeasures(score) {
  return [...score.measures].sort((a, b) => (a.number || 0) - (b.number || 0));
}
function missingRanges(score) {
  const nums = new Set(score.measures.map(m => m.number).filter(n => n > 0));
  if (!nums.size) return [];
  const max = Math.max(...nums), ranges = [];
  let start = null;
  for (let i = 1; i <= max; i++) {
    if (!nums.has(i) && start === null) start = i;
    if (nums.has(i) && start !== null) { ranges.push([start, i - 1]); start = null; }
  }
  if (start !== null) ranges.push([start, max]);
  return ranges;
}
function generatedLhNotes(measure, measureBeats) {
  const m = String(measure.chord || '').match(/^([1-7])(m|maj7|m7|7|dim|aug|sus4)?/);
  if (!m) return [];
  const root = Number(m[1]);
  const degreeAt = steps => {
    const raw = root + steps;
    return { d: ((raw - 1) % 7) + 1, o: -1 + Math.floor((raw - 1) / 7), a: 0 };
  };
  const pattern = [degreeAt(0), degreeAt(4), degreeAt(7), degreeAt(9)];
  // 第三音的實際半音差由播放端 chordAccompaniment 處理；顯示以級數位置呈現生成伴奏
  const count = Math.max(1, Math.round(measureBeats || 4));
  return Array.from({ length: count }, (_, i) => ({ ...pattern[i % pattern.length], b: 1 }));
}
function noteHTML(n, mi, hand, ni, beatStart, generated) {
  const pitches = [{ d: n.d, o: n.o || 0, a: n.a || 0 },
    ...(n.p || []).map(q => ({ d: q.d, o: q.o || 0, a: q.a || 0 }))]
    .sort((a, b) => ((b.d + b.o * 7 + b.a * 0.1) - (a.d + a.o * 7 + a.a * 0.1)));
  const topOct = Math.max(0, ...pitches.map(q => q.o || 0));
  const botOct = Math.max(0, ...pitches.map(q => -(q.o || 0)));
  const dots = count => '<i></i>'.repeat(Math.min(count, 3));
  const lines = n.b >= 1 ? 0 : n.b >= 0.4 ? 1 : n.b >= 0.2 ? 2 : 3;
  const dotted = [0.375, 0.75, 1.5].some(v => Math.abs(n.b - v) < 0.001);
  const dashCount = n.b >= 2 ? Math.max(0, Math.round(n.b) - 1) : 0;
  const suffix = (dotted ? '<span class="suffix">·</span>' : '') +
    (dashCount ? `<span class="dash">${'–'.repeat(Math.min(3, dashCount))}</span>` : '');
  const hasAcc = pitches.some(q => q.a);
  const stack = pitches.map((q, i) => {
    const acc = q.a === 1 ? '<span class="acc">♯</span>' : q.a === -1 ? '<span class="acc">♭</span>' : '';
    return `<span class="pitch">${acc}${q.d}${i === 0 ? suffix : ''}</span>`;
  }).join('');
  const grow = Math.max(n.b || 1, 0.25);
  return `<span class="note${hasAcc ? ' has-acc' : ''}${generated ? ' generated' : ''}"
      style="flex:${grow} 1 0" data-mi="${mi}" data-hand="${hand}" data-ni="${ni}"
      data-beat="${beatStart || 0}" data-dur="${n.b || 1}" title="第 ${mi + 1} 小節">
    <span class="note-main">
      <span class="dots">${dots(topOct)}</span>
      <span class="digit-stack">${stack}</span>
      <span class="under">${'<i></i>'.repeat(lines)}</span>
      <span class="dots bottom">${dots(botOct)}</span>
    </span>
  </span>`;
}
function staffHTML(notes, mi, hand, generated) {
  if (!notes.length) return '<span class="empty-hand">—</span>';
  let beat = 0;
  return notes.map((n, ni) => {
    const html = noteHTML(n, mi, hand, ni, beat, generated);
    beat += n.b || 1;
    return html;
  }).join('');
}

function openScore(id) {
  const s = state.scores.find(x => x.id === id);
  if (!s) return;
  state.current = s;
  state.transpose = 0; state.tempo = s.tempo || 76; state.mode = 'all'; state.editing = false;
  document.body.classList.remove('editing');
  $('#btn-edit-mode').classList.remove('active');
  $('#btn-edit-mode').textContent = '編輯';
  $('#edit-hint').hidden = true;
  $$('.track-mode').forEach(b => b.classList.toggle('active', b.dataset.mode === 'all'));
  renderScore();
  Player.load(s);
  show('score');
}
function renderScore() {
  const s = state.current; if (!s) return;
  $('#score-title').textContent = s.title || '未命名';
  $('#score-subtitle').textContent =
    `${s.subtitle || ''}${s.subtitle ? ' · ' : ''}1=${s.keyName || 'C'} · ${s.timeNum}/${s.timeDen} · ${s.measures.length} 小節`;
  setFavButton();
  $('#transpose-val').textContent = (state.transpose > 0 ? '+' : '') + state.transpose;
  syncTempoUI();

  const measures = sortedMeasures(s);
  // 段落列
  const sections = [];
  measures.forEach((m, i) => { if (m.section) sections.push({ name: m.section, idx: i }); });
  if (!sections.length && measures.length) sections.push({ name: '全曲', idx: 0 });
  sections.forEach((sec, i) => {
    sec.length = (sections[i + 1] ? sections[i + 1].idx : measures.length) - sec.idx;
  });
  $('#section-bar').innerHTML = sections.map((sec, i) =>
    `<button data-section="${i}" data-idx="${sec.idx}" style="flex:${Math.max(sec.length, 1)} 1 0">${esc(sec.name)}</button>`).join('');
  $$('#section-bar button').forEach(b => b.addEventListener('click', () => {
    Player.seekMeasure(Number(b.dataset.idx));
    scrollToMeasure(Number(b.dataset.idx));
  }));

  const miss = missingRanges(s);
  const notice = $('#score-notice');
  if (miss.length) {
    notice.hidden = false;
    notice.textContent = '⚠️ 缺少小節：' + miss.map(r => r[0] === r[1] ? `第 ${r[0]} 小節` : `第 ${r[0]}–${r[1]} 小節`).join('、') +
      '。可用「加入下一頁照片」補上，順序不用排。';
  } else notice.hidden = true;

  const measureBeats = (s.timeNum || 4) * (4 / (s.timeDen || 4));
  $('#measures').innerHTML = measures.map((m, i) => {
    const generated = !m.lh.length && !!m.chord;
    const lhNotes = generated ? generatedLhNotes(m, measureBeats) : m.lh;
    return `
    <div class="measure" id="measure-${i}" data-idx="${i}">
      <div class="measure-head">
        <span class="num">${m.number || i + 1}</span>
        <span class="section">${m.section ? esc(m.section) : ''}</span>
        <span class="head-balance"></span>
      </div>
      <div class="staff rh ${state.mode === 'no-melody' ? 'dim' : ''}">${staffHTML(m.rh, i, 'rh', false)}</div>
      <div class="chord-row">${m.chord ? `<span class="chord">${esc(m.chord)}</span>` : ''}${generated ? '<span class="generated-badge">生成伴奏</span>' : ''}</div>
      <div class="staff lh ${generated ? 'generated' : ''} ${state.mode === 'no-accomp' ? 'dim' : ''}">${staffHTML(lhNotes, i, 'lh', generated)}</div>
    </div>`;
  }).join('');
  $('#original-images').innerHTML = (s.images || []).map(src =>
    `<img src="${src}" alt="簡譜原圖">`).join('') ||
    '<p class="hint">這首譜沒有保存原圖。</p>';
  if (state.editing) bindNoteEditors();
}
function scrollToMeasure(idx) {
  const el = $('#measure-' + idx);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/* ================= 音符編輯 ================= */
let editCtx = null; // {mi, hand, ni}
function bindNoteEditors() {
  $$('#measures .note:not(.generated)').forEach(el => el.addEventListener('click', () => {
    $$('#measures .note.selected').forEach(x => x.classList.remove('selected'));
    el.classList.add('selected');
    openNoteEditor(Number(el.dataset.mi), el.dataset.hand, Number(el.dataset.ni));
  }));
}
function btnGrid(el, options, current, onPick) {
  el.innerHTML = options.map(o =>
    `<button data-v="${o.v}" class="${String(o.v) === String(current) ? 'active' : ''}">${o.label}</button>`).join('');
  $$('button', el).forEach(b => b.addEventListener('click', () => onPick(b.dataset.v)));
}
function openNoteEditor(mi, hand, ni) {
  const s = state.current;
  const m = sortedMeasures(s)[mi];
  const n = m[hand][ni];
  if (!n) return;
  editCtx = { measure: m, hand, ni };
  $('#note-editor-title').textContent =
    `修正音符 · 第 ${m.number || mi + 1} 小節 · ${hand === 'rh' ? '右手' : '左手'}`;
  const refresh = async () => { await saveScore(s); renderScore(); openNoteEditor(mi, hand, editCtx.ni); };
  btnGrid($('#edit-degree'),
    [0, 1, 2, 3, 4, 5, 6, 7].map(d => ({ v: d, label: d === 0 ? '0 休止' : d })), n.d,
    async v => { n.d = Number(v); await refresh(); });
  btnGrid($('#edit-octave'),
    [{ v: 2, label: '•• 高' }, { v: 1, label: '• 高' }, { v: 0, label: '無點' },
     { v: -1, label: '• 低' }, { v: -2, label: '•• 低' }], n.o,
    async v => { n.o = Number(v); await refresh(); });
  btnGrid($('#edit-accidental'),
    [{ v: 1, label: '♯ 升' }, { v: 0, label: '無' }, { v: -1, label: '♭ 降' }], n.a,
    async v => { n.a = Number(v); await refresh(); });
  btnGrid($('#edit-duration'),
    [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4].map(b => ({ v: b, label: b + ' 拍' })), n.b,
    async v => { n.b = Number(v); await refresh(); });
  $('#note-editor').hidden = false;
}

/* ================= 上傳與辨識 ================= */
function renderPicked() {
  $('#pick-count').textContent = state.picked.length ? `已選 ${state.picked.length} 頁` : '尚未選擇';
  $('#btn-start-recognize').disabled = !state.picked.length || state.recognizing;
  $('#btn-start-recognize').textContent = state.picked.length
    ? `開始辨識（共 ${state.picked.length} 頁）` : '開始辨識';
  $('#pick-list').innerHTML = state.picked.map((p, i) => `
    <div class="pick-item">
      <img src="${p.dataUrl}" alt="">
      <button class="rm" data-rm="${i}" aria-label="移除">✕</button>
      <div class="cap">第 ${i + 1} 頁 · ${esc(p.name)}</div>
    </div>`).join('');
  $$('[data-rm]').forEach(b => b.addEventListener('click', () => {
    state.picked.splice(Number(b.dataset.rm), 1); renderPicked();
  }));
}
function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}
/* 縮圖：最長邊 1600px，JPEG，兼顧辨識品質與傳輸量 */
async function normalizeImage(dataUrl) {
  const img = await loadImage(dataUrl);
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  if (scale === 1 && dataUrl.startsWith('data:image/jpeg')) return dataUrl;
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88);
}
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}
/* 一頁切上／下兩段（各 58%，中間重疊），避免整頁辨識逾時或漏行 */
async function splitStrips(dataUrl) {
  const img = await loadImage(dataUrl);
  const strips = [];
  const ranges = [[0, 0.58], [0.42, 1]];
  for (const [from, to] of ranges) {
    const y = Math.floor(img.height * from), h = Math.ceil(img.height * (to - from));
    const c = document.createElement('canvas');
    c.width = img.width; c.height = h;
    c.getContext('2d').drawImage(img, 0, y, img.width, h, 0, 0, img.width, h);
    strips.push(c.toDataURL('image/jpeg', 0.88));
  }
  return strips;
}

const RECOGNIZE_PROMPT = `你是簡譜（數字譜）辨識專家。圖片是簡譜的一部分（可能只是整頁的上半部或下半部）。
請仔細辨識，規則：
- 右手（主旋律）在上、左手（伴奏）在下；綠色文字是和弦記號（如 6m、4maj7、5）。
- 每個小節左上角淡淡的小數字是小節編號，務必讀出並填入 number；真的看不到才填 null。
- 段落標題（如前奏、主歌、副歌、間奏、尾奏）填入該段第一小節的 section，其餘小節 section 填空字串。
- 音符：d 是音階數字 1-7，0 是休止符；o 是高低音點（數字上方一點=+1、兩點=+2，下方一點=-1、兩點=-2，無點=0）；
  a 是升降記號（♯=+1、♭=-1、無=0）；b 是時值拍數（以四分音符=1 拍：數字下無線=1、一條底線=0.5、兩條=0.25、
  附點乘 1.5、數字後每個「—」加 1 拍；例如 5— 是 2 拍，5——— 是 4 拍）。
- 只辨識完整可見的小節；被圖片邊緣切掉一半的小節不要輸出。
- 若看得到曲名、副標題、調性（如 1=C）、拍速（如 ♩=76）、拍號（如 4/4），一併填入；看不到填 null。
只輸出 JSON，不要任何說明文字，格式：
{"title":null,"subtitle":null,"keyName":null,"tempo":null,"timeNum":null,"timeDen":null,
 "measures":[{"number":1,"section":"","chord":"6m","rh":[{"d":5,"o":1,"a":0,"b":1}],"lh":[{"d":6,"o":-1,"a":0,"b":2}]}]}`;

const PROXY_URL = ((window.JIANPU_CONFIG || {}).RECOGNITION_PROXY_URL || '').replace(/\/$/, '');
/* 辨識一段：有站長代理就走代理（訪客免金鑰）；使用者自備金鑰時改直連 Google（進階） */
async function geminiRecognize(dataUrl) {
  const base64 = dataUrl.split(',')[1];
  if (!settings.key && PROXY_URL) {
    const headers = { 'Content-Type': 'application/json' };
    if (settings.inviteCode) headers['X-Invite-Code'] = settings.inviteCode;
    const resp = await fetch(PROXY_URL + '/recognize', {
      method: 'POST',
      headers,
      body: JSON.stringify({ image: base64, mimeType: 'image/jpeg' })
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 401) {
      const err = new Error(data.error || '需要邀請碼才能使用辨識功能，請向站長索取邀請碼後輸入。');
      err.needsInvite = true;
      throw err;
    }
    if (!resp.ok) throw new Error(data.error || ('辨識代理錯誤 HTTP ' + resp.status));
    if (!data.result) throw new Error('辨識代理回傳格式異常');
    return data.result;
  }
  const key = settings.key;
  if (!key) throw new Error('本站尚未設定辨識代理，請站長部署 worker/ 並填 config.js；或在右上角 ⚙️ 自備 Gemini 金鑰');
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(settings.model) + ':generateContent';
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{
        parts: [
          { text: RECOGNIZE_PROMPT },
          { inline_data: { mime_type: 'image/jpeg', data: base64 } }
        ]
      }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0 }
    })
  });
  if (!resp.ok) {
    let msg = 'HTTP ' + resp.status;
    try { const e = await resp.json(); msg += '：' + (e.error && e.error.message || ''); } catch (_) {}
    throw new Error(msg);
  }
  const data = await resp.json();
  const text = (((data.candidates || [])[0] || {}).content || {}).parts
    ?.map(p => p.text || '').join('') || '';
  const jsonText = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  return JSON.parse(jsonText);
}

function sanitizeNote(n) {
  const out = {
    d: clamp(Math.round(Number(n.d) || 0), 0, 7),
    o: clamp(Math.round(Number(n.o) || 0), -2, 2),
    a: clamp(Math.round(Number(n.a) || 0), -1, 1),
    b: clamp(Number(n.b) || 1, 0.125, 8)
  };
  if (Array.isArray(n.p) && n.p.length) {
    out.p = n.p.map(q => ({
      d: clamp(Math.round(Number(q.d) || 0), 0, 7),
      o: clamp(Math.round(Number(q.o) || 0), -2, 2),
      a: clamp(Math.round(Number(q.a) || 0), -1, 1)
    })).filter(q => q.d >= 1);
    if (!out.p.length) delete out.p;
  }
  return out;
}
function sanitizeMeasure(m) {
  return {
    number: m.number == null ? null : Math.max(1, Math.round(Number(m.number)) || 0) || null,
    section: String(m.section || ''),
    chord: String(m.chord || ''),
    rh: Array.isArray(m.rh) ? m.rh.map(sanitizeNote) : [],
    lh: Array.isArray(m.lh) ? m.lh.map(sanitizeNote) : []
  };
}
/* 依小節編號插入；重疊合併、重複跳過。回傳 {added, skipped} */
function mergeMeasures(score, incoming) {
  let added = 0, skipped = 0;
  const byNumber = new Map(score.measures.filter(m => m.number).map(m => [m.number, m]));
  let nextFree = score.measures.length
    ? Math.max(...score.measures.map(m => m.number || 0)) + 1 : 1;
  for (const raw of incoming) {
    const m = sanitizeMeasure(raw);
    if (!m.rh.length && !m.lh.length) { skipped++; continue; }
    if (m.number && byNumber.has(m.number)) {
      const exist = byNumber.get(m.number);
      const same = JSON.stringify(exist.rh) === JSON.stringify(m.rh);
      if (same) { skipped++; continue; }
      // 已有內容較完整就保留；缺的欄位補上
      if (!exist.rh.length && m.rh.length) exist.rh = m.rh;
      if (!exist.lh.length && m.lh.length) exist.lh = m.lh;
      if (!exist.chord && m.chord) exist.chord = m.chord;
      if (!exist.section && m.section) exist.section = m.section;
      skipped++;
      continue;
    }
    if (!m.number) m.number = nextFree;
    nextFree = Math.max(nextFree, m.number + 1);
    score.measures.push(m);
    byNumber.set(m.number, m);
    added++;
  }
  score.measures.sort((a, b) => a.number - b.number);
  return { added, skipped };
}

function progressLog(msg, isErr) {
  const log = $('#progress-log');
  const div = document.createElement('div');
  if (isErr) div.className = 'err';
  div.textContent = msg;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}
/* 邀請碼輸入框：回傳 true=已儲存新邀請碼，false=取消 */
let inviteResolve = null;
function askInviteCode(message) {
  return new Promise(resolve => {
    inviteResolve = resolve;
    $('#invite-msg').textContent = message ||
      '本站辨識需要邀請碼（只有受邀的朋友能使用站長的辨識額度）。請輸入站長給你的邀請碼，輸入一次就會記住。';
    $('#invite-input').value = settings.inviteCode;
    $('#invite-panel').hidden = false;
    setTimeout(() => $('#invite-input').focus(), 50);
  });
}
function closeInvitePanel(saved) {
  $('#invite-panel').hidden = true;
  if (inviteResolve) { const r = inviteResolve; inviteResolve = null; r(saved); }
}
async function runRecognition(score) {
  if (state.recognizing) return;
  if (!settings.key && !PROXY_URL) {
    toast('本站尚未設定辨識代理，請先在 ⚙️ 自備金鑰');
    openSettings();
    return;
  }
  state.recognizing = true;
  $('#btn-start-recognize').disabled = true;
  $('#btn-resume').hidden = true;
  $('#progress-box').hidden = false;
  const started = Date.now();
  const totalPages = new Set(state.queue.map(q => q.page)).size;
  const timer = setInterval(() => updateProgress(started, totalPages, score), 500);
  updateProgress(started, totalPages, score);

  let stoppedForInvite = false;
  for (const item of state.queue) {
    if (stoppedForInvite) break;
    if (item.status === 'done') continue;
    item.status = 'running';
    updateProgress(started, totalPages, score, item);
    let ok = false, lastErr = null;
    for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
      try {
        const result = await geminiRecognize(item.dataUrl);
        if (result.title && (!score.title || score.title === '未命名')) score.title = String(result.title);
        if (result.subtitle && !score.subtitle) score.subtitle = String(result.subtitle);
        if (result.keyName) score.keyName = String(result.keyName).replace(/^1\s*=\s*/, '');
        if (result.tempo) score.tempo = clamp(Math.round(Number(result.tempo)) || 76, 30, 220);
        if (result.timeNum) score.timeNum = clamp(Math.round(Number(result.timeNum)) || 4, 1, 12);
        if (result.timeDen) score.timeDen = clamp(Math.round(Number(result.timeDen)) || 4, 2, 16);
        const { added, skipped } = mergeMeasures(score, result.measures || []);
        await saveScore(score);
        progressLog(`第 ${item.page + 1} 頁${item.strip === 0 ? '上' : '下'}半部完成：新增 ${added} 小節` +
          (skipped ? `，合併／跳過 ${skipped} 小節` : '') + `，目前共 ${score.measures.length} 小節`);
        ok = true;
      } catch (e) {
        lastErr = e;
        if (e.needsInvite) {
          // 邀請碼問題不重試：請使用者輸入，存好後同一段立刻再試；取消則停下整批
          const entered = await askInviteCode(e.message);
          if (entered) { attempt = 0; continue; }
          stoppedForInvite = true;
          break;
        }
        if (attempt < 3) {
          progressLog(`第 ${item.page + 1} 頁${item.strip === 0 ? '上' : '下'}半部失敗（${e.message}），重試 ${attempt}/2…`, true);
          await new Promise(r => setTimeout(r, 2000 * attempt));
        }
      }
    }
    item.status = ok ? 'done' : 'failed';
    if (!ok && stoppedForInvite) {
      progressLog('尚未輸入邀請碼，辨識先停在這裡。向站長索取邀請碼後，按「繼續辨識」即可接著跑，不用重新選照片。', true);
    } else if (!ok) {
      progressLog(`第 ${item.page + 1} 頁${item.strip === 0 ? '上' : '下'}半部跳過（${lastErr && lastErr.message}），稍後可按「繼續辨識」再試。`, true);
    }
    updateProgress(started, totalPages, score);
  }

  clearInterval(timer);
  state.recognizing = false;
  const failed = state.queue.filter(q => q.status === 'failed').length;
  const miss = missingRanges(score);
  updateProgress(started, totalPages, score);
  progressLog(`辨識結束：共 ${score.measures.length} 小節` +
    (miss.length ? `，缺少 ${miss.map(r => r[0] === r[1] ? r[0] : r[0] + '–' + r[1]).join('、')} 小節` : '，無缺漏') +
    (failed ? `，${failed} 段失敗待續跑` : ''));
  $('#btn-resume').hidden = !failed;
  $('#btn-start-recognize').disabled = !state.picked.length;
  renderLibrary();
  if (!failed && score.measures.length) {
    toast(`辨識完成，共 ${score.measures.length} 小節`);
    openScore(score.id);
  }
}
function updateProgress(started, totalPages, score, currentItem) {
  const doneStrips = state.queue.filter(q => q.status === 'done').length;
  const donePages = new Set(state.queue.filter(q => q.status === 'done').map(q => q.page)).size;
  const elapsed = Math.floor((Date.now() - started) / 1000);
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');
  $('#progress-text').textContent =
    `已完成 ${donePages}/${totalPages} 頁 · 目前 ${score.measures.length} 小節 · 已等待 ${mm}:${ss}` +
    (currentItem ? ` · 正在辨識第 ${currentItem.page + 1} 頁${currentItem.strip === 0 ? '上' : '下'}半部…` : '');
  $('#progress-fill').style.width =
    (state.queue.length ? Math.round(doneStrips / state.queue.length * 100) : 0) + '%';
}
async function startUpload() {
  let score;
  if (state.uploadTargetId) {
    score = state.scores.find(s => s.id === state.uploadTargetId);
    if (!score) { toast('找不到要加入的譜'); return; }
  } else {
    score = {
      id: uid(), title: $('#upload-name').value.trim() || '未命名', subtitle: '',
      keyName: 'C', tempo: 76, timeNum: 4, timeDen: 4, favorite: false,
      images: [], measures: [], createdAt: Date.now(), updatedAt: Date.now()
    };
    state.scores.push(score);
    state.uploadTargetId = score.id;
  }
  // 原圖保存（去重）
  for (const p of state.picked) if (!score.images.includes(p.dataUrl)) score.images.push(p.dataUrl);
  await saveScore(score);
  // 建佇列：每頁切兩段
  state.queue = [];
  for (let i = 0; i < state.picked.length; i++) {
    const strips = await splitStrips(state.picked[i].dataUrl);
    strips.forEach((dataUrl, strip) =>
      state.queue.push({ page: i, strip, dataUrl, status: 'pending' }));
  }
  $('#progress-log').innerHTML = '';
  await runRecognition(score);
}

/* ================= 播放 ================= */
const SCALE = [0, 2, 4, 5, 7, 9, 11];
const KEY_OFFSET = { C: 0, G: 7, D: 2, A: 9, E: 4, B: 11, F: 5, Bb: 10, Eb: 3, Ab: 8, Db: 1, Gb: 6 };
function degreeToMidi(d, o, a, hand) {
  const keyOff = KEY_OFFSET[(state.current && state.current.keyName) || 'C'] || 0;
  const base = hand === 'lh' ? 48 : 60;
  return base + keyOff + SCALE[d - 1] + 12 * o + a + state.transpose;
}
/* 和弦記號（如 6m、4maj7/6、5）→ 生成伴奏音（左手琶音） */
function chordAccompaniment(chord, beats) {
  const m = String(chord || '').match(/^([1-7])(m|maj7|m7|7|dim|aug|sus4)?/);
  if (!m) return [];
  const root = Number(m[1]), quality = m[2] || '';
  const third = quality.startsWith('m') && quality !== 'maj7' ? 3 : 4;
  const rootMidi = degreeToMidi(root, 0, 0, 'lh');
  const tones = [rootMidi, rootMidi + 7, rootMidi + 12, rootMidi + third + 12];
  const notes = [];
  const steps = Math.max(1, Math.round(beats));
  for (let i = 0; i < steps; i++) {
    notes.push({ midi: tones[i % tones.length], beat: i, dur: 1, hand: 'lh', generated: true });
  }
  return notes;
}

const Player = {
  ctx: null, master: null, rhGain: null, lhGain: null, clickGain: null,
  samples: new Map(), samplesReady: false, samplesFailed: false,
  score: null, events: [], measureBeats: 4, totalBeats: 0, measureStarts: [],
  playing: false, startCtxTime: 0, startBeat: 0, positionBeat: 0,
  schedulerTimer: null, uiTimer: null, nextEventIdx: 0, nextClickBeat: 0,
  mutedAll: false, playToken: 0,

  /* iOS 17+：宣告 playback 工作階段，聲音可不受靜音開關影響 */
  setPlaybackSession() {
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
    } catch (e) { /* 舊版 iOS 無此 API，忽略 */ }
  },
  ensureCtx() {
    this.setPlaybackSession();
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    // iOS 來電/切換 App 後 ctx 會變 'interrupted'，播放中自動嘗試恢復
    this.ctx.onstatechange = () => {
      if (this.playing && this.ctx.state !== 'running') {
        try { this.ctx.resume(); } catch (e) { /* 下次按播放再試 */ }
      }
    };
    this.master = this.ctx.createGain(); this.master.gain.value = 0.9;
    // 簡易演奏廳殘響
    const convolver = this.ctx.createConvolver();
    convolver.buffer = this.impulse(1.8, 2.5);
    const wet = this.ctx.createGain(); wet.gain.value = 0.18;
    this.master.connect(this.ctx.destination);
    this.master.connect(convolver); convolver.connect(wet); wet.connect(this.ctx.destination);
    this.rhGain = this.ctx.createGain(); this.rhGain.connect(this.master);
    this.lhGain = this.ctx.createGain(); this.lhGain.connect(this.master);
    this.clickGain = this.ctx.createGain(); this.clickGain.connect(this.master);
    this.applyVolumes();
    this.loadSamples();
    return this.ctx;
  },
  /* 必須在使用者手勢（click）內同步呼叫：iOS 要求在手勢內
     建立/恢復 AudioContext 並實際播放一段聲音，否則之後排程的
     音符全部無聲。回傳 resume 的 promise，play() 會等它完成
     才開始排程，避免 ctx 還 suspended 時 currentTime 凍結、
     事件時間錯位被跳過。 */
  unlockAudio() {
    const ctx = this.ensureCtx();
    let resumePromise = Promise.resolve();
    if (ctx.state !== 'running') { // 'suspended' 或 iOS 特有的 'interrupted'
      try { resumePromise = Promise.resolve(ctx.resume()); }
      catch (e) { resumePromise = Promise.resolve(); }
    }
    try {
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate); // 1 sample 靜音
      src.connect(ctx.destination);
      src.start(0);
    } catch (e) { /* unlock 失敗仍靠 resume */ }
    return resumePromise;
  },
  /* 舊版 iOS Safari 的 decodeAudioData 只支援 callback 寫法，
     promise 寫法會回傳 undefined 甚至丟錯；兩種都包裝。 */
  decodeAudio(arrayBuffer) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ok = buf => { if (!settled) { settled = true; resolve(buf); } };
      const ng = err => { if (!settled) { settled = true; reject(err); } };
      try {
        const p = this.ctx.decodeAudioData(arrayBuffer, ok, ng);
        if (p && typeof p.then === 'function') p.then(ok, ng);
      } catch (e) { ng(e); }
    });
  },
  impulse(duration, decay) {
    const rate = this.ctx.sampleRate, len = rate * duration;
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  },
  /* Salamander 取樣：A、C、D#、F# 每小三度一個，公開 CDN */
  async loadSamples() {
    const names = [];
    for (let oct = 1; oct <= 7; oct++) for (const n of ['C', 'Ds', 'Fs', 'A']) names.push(n + oct);
    names.push('C8');
    let loaded = 0;
    await Promise.all(names.map(async name => {
      try {
        const resp = await fetch(`https://tonejs.github.io/audio/salamander/${name}.mp3`);
        if (!resp.ok) throw new Error(resp.status);
        const buf = await this.decodeAudio(await resp.arrayBuffer());
        this.samples.set(name, buf); loaded++;
        this.samplesReady = true; // 有取樣就先用，其餘音高暫用合成音
      } catch (e) { /* 單一取樣失敗就用鄰近音高補 */ }
    }));
    this.samplesReady = loaded > 0;
    this.samplesFailed = loaded === 0;
    if (this.samplesFailed) toast('鋼琴取樣載入失敗，改用合成音');
  },
  sampleFor(midi) {
    const names = { 0: 'C', 3: 'Ds', 6: 'Fs', 9: 'A' };
    let best = null;
    for (let m = 21; m <= 108; m++) {
      const pc = m % 12;
      if (!(pc in names)) continue;
      const name = names[pc] + (Math.floor(m / 12) - 1);
      if (!this.samples.has(name)) continue;
      if (!best || Math.abs(m - midi) < Math.abs(best.midi - midi)) best = { name, midi: m };
    }
    return best;
  },
  playNote(midi, time, durSec, hand, velocity) {
    const dest = hand === 'lh' ? this.lhGain : this.rhGain;
    const nearest = this.samplesReady ? this.sampleFor(midi) : null;
    // 取樣還沒載齊時，離太遠的取樣變調會很怪，改用合成音備援
    const found = nearest && Math.abs(nearest.midi - midi) <= 6 ? nearest : null;
    if (found) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.samples.get(found.name);
      src.playbackRate.value = Math.pow(2, (midi - found.midi) / 12);
      const g = this.ctx.createGain();
      const peak = velocity;
      g.gain.setValueAtTime(peak, time);
      g.gain.setValueAtTime(peak, time + Math.max(0.05, durSec - 0.08));
      g.gain.exponentialRampToValueAtTime(0.001, time + durSec + 0.25);
      src.connect(g); g.connect(dest);
      src.start(time); src.stop(time + durSec + 0.4);
      this.hammerNoise(time, dest, velocity * (midi < 50 ? 0.5 : 0.22));
    } else {
      // 合成音備援
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(velocity * 0.7, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + Math.max(durSec, 0.4));
      osc.connect(g); g.connect(dest);
      osc.start(time); osc.stop(time + Math.max(durSec, 0.4) + 0.05);
    }
  },
  hammerNoise(time, dest, level) {
    const len = Math.floor(this.ctx.sampleRate * 0.03);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 1800;
    const g = this.ctx.createGain(); g.gain.value = level * 0.25;
    src.connect(filter); filter.connect(g); g.connect(dest);
    src.start(time);
  },
  click(time, accent) {
    const osc = this.ctx.createOscillator();
    osc.type = 'sine'; osc.frequency.value = accent ? 1568 : 1046;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(accent ? 0.5 : 0.3, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.06);
    osc.connect(g); g.connect(this.clickGain);
    osc.start(time); osc.stop(time + 0.08);
  },
  applyVolumes() {
    if (!this.ctx) return;
    const mute = this.mutedAll ? 0 : 1;
    const vol = (id, fallback) => {
      const el = $(id);
      const v = el ? parseFloat(el.value) : NaN;
      return (isFinite(v) ? v : fallback) / 100;
    };
    this.rhGain.gain.value = mute * (state.mode === 'no-melody' ? 0 : vol('#vol-rh', 90));
    this.lhGain.gain.value = mute * (state.mode === 'no-accomp' ? 0 : vol('#vol-lh', 75));
    this.clickGain.gain.value = mute * vol('#vol-click', 50);
  },
  load(score) {
    this.stop();
    this.score = score;
    this.buildEvents();
    this.positionBeat = 0;
    this.updateUI();
  },
  buildEvents() {
    const s = this.score;
    this.measureBeats = (s.timeNum || 4) * (4 / (s.timeDen || 4));
    this.events = []; this.measureStarts = [];
    const measures = sortedMeasures(s);
    measures.forEach((m, i) => {
      const start = i * this.measureBeats;
      this.measureStarts.push(start);
      for (const hand of ['rh', 'lh']) {
        let t = 0;
        for (const n of m[hand]) {
          if (n.d >= 1 && n.d <= 7) {
            this.events.push({
              midi: degreeToMidi(n.d, n.o, n.a, hand),
              beat: start + t, dur: n.b, hand,
              accent: t === 0
            });
            for (const q of (n.p || [])) {
              if (q.d >= 1 && q.d <= 7) this.events.push({
                midi: degreeToMidi(q.d, q.o, q.a, hand),
                beat: start + t, dur: n.b, hand, accent: false
              });
            }
          }
          t += n.b;
        }
      }
      if (!m.lh.length && m.chord) {
        for (const g of chordAccompaniment(m.chord, this.measureBeats)) {
          this.events.push({ ...g, beat: start + g.beat, accent: g.beat === 0 });
        }
      }
    });
    this.events.sort((a, b) => a.beat - b.beat);
    this.totalBeats = measures.length * this.measureBeats;
  },
  secPerBeat() { return 60 / state.tempo; },
  currentBeat() {
    if (!this.playing) return this.positionBeat;
    return this.startBeat + (this.ctx.currentTime - this.startCtxTime) / this.secPerBeat();
  },
  loopRange() {
    if ($('#opt-loop-all').checked) return [0, this.totalBeats];
    if ($('#opt-loop-section').checked && this.score) {
      const measures = sortedMeasures(this.score);
      const cur = this.measureIndexAt(this.currentBeat());
      let start = cur, end = cur;
      while (start > 0 && !measures[start].section) start--;
      while (end + 1 < measures.length && !measures[end + 1].section) end++;
      return [start * this.measureBeats, (end + 1) * this.measureBeats];
    }
    return null;
  },
  measureIndexAt(beat) {
    return clamp(Math.floor(beat / this.measureBeats), 0,
      Math.max(0, this.measureStarts.length - 1));
  },
  async play() {
    // 同步段（手勢內）：先 unlock，之後才 await，避免 iOS 判定非手勢觸發
    const token = ++this.playToken;
    const resumed = this.unlockAudio();
    this.buildEvents(); // 移調／模式可能已變
    // 等 ctx 真的 running 再用 currentTime 排程；逾時也繼續排，
    // 音符會在 ctx 恢復後依序響起，不會整段被跳過
    await Promise.race([
      resumed.catch(() => {}),
      new Promise(r => setTimeout(r, 1500))
    ]);
    if (token !== this.playToken) return; // 等待期間已被暫停/停止/重播取代
    this.applyVolumes();
    if (this.positionBeat >= this.totalBeats - 0.01) this.positionBeat = 0;
    const countIn = $('#opt-countin').checked && this.positionBeat === 0;
    const now = this.ctx.currentTime + 0.08;
    const countBeats = countIn ? this.measureBeats : 0;
    if (countIn) {
      for (let i = 0; i < countBeats; i++) {
        this.click(now + i * this.secPerBeat(), i === 0);
      }
    }
    this.startCtxTime = now + countBeats * this.secPerBeat();
    this.startBeat = this.positionBeat;
    this.nextEventIdx = this.events.findIndex(e => e.beat >= this.startBeat - 0.001);
    if (this.nextEventIdx < 0) this.nextEventIdx = this.events.length;
    this.nextClickBeat = Math.ceil(this.startBeat);
    this.playing = true;
    setPlayIcon(true);
    clearInterval(this.schedulerTimer); clearInterval(this.uiTimer);
    this.schedulerTimer = setInterval(() => this.schedule(), 90);
    this.uiTimer = setInterval(() => this.updateUI(), 120);
    this.schedule();
  },
  schedule() {
    if (!this.playing) return;
    const aheadBeat = this.currentBeat() + 0.35 / this.secPerBeat();
    const loop = this.loopRange();
    while (this.nextEventIdx < this.events.length &&
           this.events[this.nextEventIdx].beat <= aheadBeat) {
      const e = this.events[this.nextEventIdx++];
      if (loop && e.beat >= loop[1]) break;
      const time = this.startCtxTime + (e.beat - this.startBeat) * this.secPerBeat();
      if (time >= this.ctx.currentTime - 0.05) {
        this.playNote(e.midi, Math.max(time, this.ctx.currentTime),
          e.dur * this.secPerBeat(), e.hand,
          (e.hand === 'rh' ? 0.85 : 0.6) * (e.accent ? 1.12 : 1));
      }
    }
    if ($('#opt-metronome').checked) {
      while (this.nextClickBeat <= aheadBeat && this.nextClickBeat < this.totalBeats) {
        const time = this.startCtxTime + (this.nextClickBeat - this.startBeat) * this.secPerBeat();
        if (time >= this.ctx.currentTime - 0.05) {
          this.click(Math.max(time, this.ctx.currentTime),
            this.nextClickBeat % this.measureBeats === 0);
        }
        this.nextClickBeat++;
      }
    }
    const pos = this.currentBeat();
    if (loop && pos >= loop[1] - 0.02) {
      this.positionBeat = loop[0];
      this.play();
    } else if (pos >= this.totalBeats) {
      this.stop();
      this.positionBeat = 0;
      this.updateUI();
    }
  },
  pause() {
    this.playToken++; // 取消還在等 resume 的 play()
    this.positionBeat = clamp(this.currentBeat(), 0, this.totalBeats);
    this.playing = false;
    clearInterval(this.schedulerTimer); clearInterval(this.uiTimer);
    setPlayIcon(false);
    this.updateUI();
  },
  stop() {
    this.playToken++;
    this.playing = false;
    this.positionBeat = 0;
    clearInterval(this.schedulerTimer); clearInterval(this.uiTimer);
    setPlayIcon(false);
    $$('.measure.playing').forEach(el => el.classList.remove('playing'));
  },
  seekBeat(beat) {
    const wasPlaying = this.playing;
    if (wasPlaying) this.pause();
    this.positionBeat = clamp(beat, 0, Math.max(0, this.totalBeats - 0.01));
    this.updateUI();
    if (wasPlaying) this.play();
  },
  seekMeasure(idx) { this.seekBeat(idx * this.measureBeats); },
  fmt(sec) {
    sec = Math.max(0, Math.round(sec));
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  },
  updateUI() {
    if (!this.score) return;
    const beat = clamp(this.currentBeat(), 0, this.totalBeats);
    $('#time-cur').textContent = this.fmt(beat * this.secPerBeat());
    $('#time-total').textContent = this.fmt(this.totalBeats * this.secPerBeat());
    $('#seek').value = this.totalBeats ? Math.round(beat / this.totalBeats * 1000) : 0;
    const idx = this.measureIndexAt(beat);
    const measures = sortedMeasures(this.score);
    let sectionName = '';
    measures.forEach((m, i) => { if (m.section && i <= idx) sectionName = m.section; });
    $('#now-measure').textContent = measures.length
      ? `第 ${measures[idx].number || idx + 1} / ${measures.length} 小節${sectionName ? ' · ' + sectionName : ''}` : '';
    $$('.measure').forEach((el, i) => {
      const on = i === idx && (this.playing || beat > 0);
      if (on && !el.classList.contains('playing')) {
        el.classList.add('playing');
        if (this.playing) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (!on) el.classList.remove('playing');
    });
    // 目前音符全綠：只檢查目前小節，避免整首譜重繪
    const beatInMeasure = beat - idx * this.measureBeats;
    $$('#measures .note.now').forEach(el => {
      if (Number(el.dataset.mi) !== idx) el.classList.remove('now');
    });
    const currentMeasure = $('#measure-' + idx);
    if (currentMeasure) {
      $$('.note', currentMeasure).forEach(el => {
        const start = Number(el.dataset.beat || 0);
        const dur = Number(el.dataset.dur || 1);
        el.classList.toggle('now', this.playing && beatInMeasure >= start && beatInMeasure < start + dur);
      });
    }
    // 段落列高亮
    let activeSec = -1;
    measures.forEach((m, i) => { if (m.section && i <= idx) activeSec++; });
    if (activeSec < 0 && measures.length) activeSec = 0;
    $$('#section-bar button').forEach((b, i) => b.classList.toggle('active', i === activeSec));
  }
};

/* ================= 設定 ================= */
function openSettings() {
  $('#invite-code').value = settings.inviteCode;
  $('#api-key').value = settings.key;
  $('#api-model').value = settings.model;
  $('#settings-msg').textContent = settings.key
    ? '已設定自備金鑰（只存在此瀏覽器），辨識會改用你的金鑰直連 Google。清除後回到站長代理。'
    : (PROXY_URL
      ? '目前使用站長的辨識代理，不需要金鑰' + (settings.inviteCode ? '，邀請碼已儲存。' : '；若站長有設邀請碼，請在上方填入。')
      : '本站尚未設定辨識代理，可在此自備金鑰。');
  $('#settings-panel').hidden = false;
}

function syncTempoUI() {
  $('#tempo-val').textContent = state.tempo;
  $('#tempo-sheet-val').textContent = state.tempo;
  $('#tempo-range').value = state.tempo;
  const base = state.current ? (state.current.tempo || state.tempo) : state.tempo;
  $$('[data-tempo-pct]').forEach(btn => {
    const target = clamp(Math.round(base * Number(btn.dataset.tempoPct) / 100), 40, 180);
    btn.classList.toggle('active', target === state.tempo);
  });
}
function setTempo(v) {
  state.tempo = clamp(Math.round(Number(v) || state.tempo), 40, 180);
  syncTempoUI();
  if (Player.playing) { Player.pause(); Player.play(); }
  else Player.updateUI();
}

/* ================= 事件綁定 ================= */
function bindEvents() {
  $('#search-input').addEventListener('input', e => {
    state.libraryQuery = e.target.value;
    state.pendingDeleteId = null;
    renderLibrary();
  });
  $('#btn-fav-filter').addEventListener('click', e => {
    state.favOnly = !state.favOnly;
    e.currentTarget.classList.toggle('active', state.favOnly);
    e.currentTarget.setAttribute('aria-pressed', String(state.favOnly));
    state.pendingDeleteId = null;
    renderLibrary();
  });
  $$('[data-back]').forEach(b => b.addEventListener('click', () => { renderLibrary(); show('library'); }));
  $$('[data-close]').forEach(b => b.addEventListener('click', () => { $('#' + b.dataset.close).hidden = true; }));
  $$('.sheet').forEach(sheet => sheet.addEventListener('click', e => {
    if (e.target !== sheet) return;
    if (sheet.id === 'invite-panel') closeInvitePanel(false);
    else sheet.hidden = true;
  }));

  $('#btn-settings').addEventListener('click', openSettings);
  $('#btn-save-settings').addEventListener('click', () => {
    settings.inviteCode = $('#invite-code').value.trim();
    settings.key = $('#api-key').value.trim();
    settings.model = $('#api-model').value.trim();
    $('#settings-msg').textContent = '已儲存。邀請碼與金鑰只存在此瀏覽器。';
    toast('設定已儲存');
  });
  $('#btn-clear-key').addEventListener('click', () => {
    settings.key = ''; $('#api-key').value = '';
    $('#settings-msg').textContent = '金鑰已清除。';
  });
  $('#btn-clear-invite').addEventListener('click', () => {
    settings.inviteCode = ''; $('#invite-code').value = '';
    $('#settings-msg').textContent = '邀請碼已清除。之後辨識需重新輸入邀請碼。';
  });
  $('#btn-invite-save').addEventListener('click', () => {
    const code = $('#invite-input').value.trim();
    if (!code) { $('#invite-msg').textContent = '請先輸入邀請碼，或按取消。'; return; }
    settings.inviteCode = code;
    closeInvitePanel(true);
  });
  $('#btn-invite-cancel').addEventListener('click', () => closeInvitePanel(false));
  $('#invite-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') $('#btn-invite-save').click();
  });

  $('#btn-new').addEventListener('click', () => {
    state.uploadTargetId = null;
    state.picked = []; state.queue = [];
    $('#upload-title').textContent = '上傳簡譜';
    $('#upload-name').value = '';
    $('#upload-name').closest('.field').hidden = false;
    $('#progress-box').hidden = true;
    renderPicked();
    show('upload');
  });
  $('#btn-add-pages').addEventListener('click', () => {
    if (!state.current) return;
    state.uploadTargetId = state.current.id;
    state.picked = []; state.queue = [];
    $('#upload-title').textContent = `加入下一頁照片 · ${state.current.title}`;
    $('#upload-name').closest('.field').hidden = true;
    $('#progress-box').hidden = true;
    renderPicked();
    show('upload');
  });
  $('#file-input').addEventListener('change', async e => {
    const files = Array.from(e.target.files || []);
    e.target.value = ''; // 允許再次選同一批／分次累加
    for (const f of files) {
      try {
        const raw = await fileToDataUrl(f);
        const dataUrl = await normalizeImage(raw);
        state.picked.push({ name: f.name, dataUrl });
      } catch (_) { toast(`讀取失敗：${f.name}`); }
    }
    renderPicked();
  });
  $('#btn-start-recognize').addEventListener('click', startUpload);
  $('#btn-resume').addEventListener('click', async () => {
    const score = state.scores.find(s => s.id === state.uploadTargetId);
    if (score) await runRecognition(score);
  });

  // 譜面控制
  $('#transpose-down').addEventListener('click', () => setTranspose(state.transpose - 1));
  $('#transpose-up').addEventListener('click', () => setTranspose(state.transpose + 1));
  function setTranspose(v) {
    state.transpose = clamp(v, -11, 11);
    $('#transpose-val').textContent = (state.transpose > 0 ? '+' : '') + state.transpose;
    if (Player.playing) { Player.pause(); Player.play(); }
  }
  $('#btn-tempo-open').addEventListener('click', () => {
    syncTempoUI();
    $('#tempo-panel').hidden = false;
  });
  $('#tempo-range').addEventListener('input', e => setTempo(e.target.value));
  $('#tempo-down').addEventListener('click', () => setTempo(state.tempo - 1));
  $('#tempo-up').addEventListener('click', () => setTempo(state.tempo + 1));
  $$('[data-tempo-pct]').forEach(btn => btn.addEventListener('click', () => {
    const base = state.current ? (state.current.tempo || state.tempo) : state.tempo;
    setTempo(base * Number(btn.dataset.tempoPct) / 100);
  }));
  $$('.track-mode').forEach(b => b.addEventListener('click', () => {
    state.mode = b.dataset.mode;
    $$('.track-mode').forEach(x => x.classList.toggle('active', x === b));
    Player.applyVolumes();
    renderScore();
  }));
  $('#view-jianpu').addEventListener('click', () => setScoreView(false));
  $('#view-original').addEventListener('click', () => setScoreView(true));
  function setScoreView(original) {
    $('#view-jianpu').classList.toggle('active', !original);
    $('#view-original').classList.toggle('active', original);
    $('#measures').hidden = original;
    $('#original-images').hidden = !original;
  }
  $('#btn-fav').addEventListener('click', async () => {
    if (!state.current) return;
    state.current.favorite = !state.current.favorite;
    await saveScore(state.current);
    renderScore(); renderLibrary();
  });
  $('#btn-edit-mode').addEventListener('click', () => {
    state.editing = !state.editing;
    document.body.classList.toggle('editing', state.editing);
    $('#btn-edit-mode').classList.toggle('active', state.editing);
    $('#btn-edit-mode').textContent = state.editing ? '完成' : '編輯';
    $('#edit-hint').hidden = !state.editing;
    renderScore();
  });
  $('#btn-rename').addEventListener('click', async () => {
    if (!state.current) return;
    const name = prompt('曲名', state.current.title || '');
    if (name == null) return;
    state.current.title = name.trim() || state.current.title;
    await saveScore(state.current);
    renderScore(); renderLibrary();
  });
  $('#btn-delete').addEventListener('click', async () => {
    if (!state.current) return;
    if (!confirm(`確定刪除「${state.current.title}」？此動作無法復原。`)) return;
    await removeScore(state.current.id);
    state.current = null;
    renderLibrary(); show('library');
    toast('已刪除');
  });
  $('#btn-note-delete').addEventListener('click', async () => {
    if (!editCtx) return;
    editCtx.measure[editCtx.hand].splice(editCtx.ni, 1);
    await saveScore(state.current);
    $('#note-editor').hidden = true;
    renderScore();
  });
  $('#btn-note-add').addEventListener('click', async () => {
    if (!editCtx) return;
    editCtx.measure[editCtx.hand].splice(editCtx.ni + 1, 0, note(1, 1));
    await saveScore(state.current);
    renderScore();
    toast('已加入一音，點它即可修正');
  });

  // 播放
  $('#btn-play').addEventListener('click', () => {
    if (Player.playing) Player.pause(); else Player.play();
  });
  $('#seek').addEventListener('input', e => {
    Player.seekBeat(Number(e.target.value) / 1000 * Player.totalBeats);
  });
  $('#btn-tracks').addEventListener('click', () => { $('#tracks-panel').hidden = false; });
  $('#btn-restart-section').addEventListener('click', () => {
    if (!state.current) return;
    const measures = sortedMeasures(state.current);
    const idx = Player.measureIndexAt(Player.currentBeat());
    let start = idx;
    while (start > 0 && !measures[start].section) start--;
    Player.seekMeasure(start);
    scrollToMeasure(start);
  });
  $('#btn-landscape').addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      await document.documentElement.requestFullscreen();
      if (screen.orientation && screen.orientation.lock) {
        await screen.orientation.lock('landscape');
      }
    } catch (e) {
      toast('此裝置不支援由網頁切換橫屏，請旋轉手機');
    }
  });
  ['vol-rh', 'vol-lh', 'vol-click'].forEach(id =>
    $('#' + id).addEventListener('input', () => Player.applyVolumes()));
  $('#btn-mute-all').addEventListener('click', e => {
    Player.mutedAll = !Player.mutedAll;
    e.target.textContent = Player.mutedAll ? '取消靜音' : '全部靜音';
    e.target.classList.toggle('active', Player.mutedAll);
    Player.applyVolumes();
  });
}

/* ================= 啟動 ================= */
(async function init() {
  captureInviteCodeFromUrl();
  setPlayIcon(false);
  setFavButton();
  bindEvents();
  state.scores = await loadScores();
  if (!state.scores.length) {
    const demo = demoScore();
    state.scores = [demo];
    await saveScore(demo);
  }
  await seedBuiltinScores();
  if (!PROXY_URL && !settings.key) {
    $('#library-hint').textContent =
      '本站尚未設定辨識代理：站長請部署 worker/ 並填 config.js；訪客也可點右上角 ⚙️ 自備 Gemini 金鑰（進階）。';
  }
  renderLibrary();
  show('library');
})();
