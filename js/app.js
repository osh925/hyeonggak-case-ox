// UI 계층: DOM 조작과 화면 전환만 담당.
//   출제/채점/오답노트 규칙 → quiz-core.js (순수 함수)
//   설정·기록·오답노트·숨긴 오지문 → storage.js (이 브라우저 localStorage)
import {
  buildPool, listSections, pickQuestion, grade, newRound, recordAnswer,
  isRoundOver, roundSummary, clampRoundSize, highlightOriginal,
  gradeTimeout, feedbackText, TIMER_OPTIONS, DEFAULT_TIMER_ID, getTimerOption,
  activeWrongNotes, buildWrongNotePool, wrongNoteRoundSize, findVariant, WRONG_NOTE_CLEAR_STREAK,
  missedVariantsForNote,
  EXAM_RANGE_OPTIONS, DEFAULT_EXAM_RANGE, resolveExamRange, subjectIdsForExamRange,
  examRangeOfSubject, examRangeLabel, listCourses, courseIdOfSubject, subjectIdForCourseAndRange,
} from './quiz-core.js';
import { APP_VERSION, STORAGE_NS, RECENT_ROUNDS } from './config.js';
import { createCountdown } from './timer.js';
import { LocalProgressStore } from './storage.js';

const DATA_URL = 'data/questions.json';
const $ = (id) => document.getElementById(id);

const state = {
  data: null,
  itemsById: new Map(),
  store: new LocalProgressStore(undefined, STORAGE_NS),
  mode: 'normal',
  settings: {
    subjectId: null, examRange: DEFAULT_EXAM_RANGE, sectionKey: '',
    roundSize: 15, timerId: DEFAULT_TIMER_ID,
    precedentOnly: false, notesPracticeRange: 'current',
  },
  pool: [],
  round: null,
  question: null,
  answered: false,
  timer: null,
};

function show(screen) {
  for (const el of document.querySelectorAll('.screen')) el.classList.toggle('active', el.id === `screen-${screen}`);
  window.scrollTo(0, 0);
}
function openDialog(dlg) {
  if (typeof dlg.showModal === 'function') {
    try { if (!dlg.open) dlg.showModal(); return; } catch { /* 구형 WebKit 은 속성으로 연다 */ }
  }
  dlg.setAttribute('open', '');
}
function closeDialog(dlg) {
  if (typeof dlg.close === 'function') {
    try { if (dlg.open) dlg.close(); return; } catch { /* 구형 WebKit */ }
  }
  dlg.removeAttribute('open');
}
const SEP = '\u0001';
const sectionPrefixOf = (key) => (key ? key.split(SEP) : []);
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function courseName() {
  return listCourses(state.data)[0]?.name || '형법각론';
}

function fillSubjects() {
  const sel = $('subject-select');
  const courses = listCourses(state.data);
  sel.innerHTML = courses.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
  $('subject-field').hidden = courses.length < 2;
  const cur = courseIdOfSubject({ id: state.settings.subjectId });
  if (!courses.some((c) => c.id === cur)) {
    const sid = subjectIdForCourseAndRange(state.data, courses[0]?.id, state.settings.examRange);
    if (sid) state.settings.subjectId = sid;
  }
  sel.value = courseIdOfSubject({ id: state.settings.subjectId });
}

function examFilter() {
  return { examRange: state.settings.examRange || 'final', precedentOnly: !!state.settings.precedentOnly };
}

function fillExamRanges() {
  const ranges = [...new Set((state.data.subjects || []).map(examRangeOfSubject).filter(Boolean))];
  if (ranges.length < 2) state.settings.examRange = ranges[0] || 'all';
  const cur = state.settings.examRange || 'final';
  $('exam-range-options').innerHTML = segHtml('examRange', EXAM_RANGE_OPTIONS, cur);
  $('exam-range-field').hidden = ranges.length < 2;
}

function fillSections() {
  const sel = $('section-select');
  const filter = examFilter();
  const secs = listSections(state.data, filter, 2);
  const total = buildPool(state.data, filter).length;
  sel.innerHTML = `<option value="">전범위 (${total}문항)</option>` + secs.map((s) => {
    const indent = s.depth > 1 ? '\u00a0\u00a0\u00a0└ ' : '';
    return `<option value="${escapeHtml(s.path.join(SEP))}">${indent}${escapeHtml(s.label)} (${s.count})</option>`;
  }).join('');
  if (![...sel.options].some((o) => o.value === state.settings.sectionKey)) state.settings.sectionKey = '';
  sel.value = state.settings.sectionKey;
}

function segHtml(name, options, current) {
  return options.map((o) => `
    <label class="seg"><input type="radio" name="${name}" value="${o.id}"${o.id === current ? ' checked' : ''} />
    <span>${escapeHtml(o.label)}</span></label>`).join('');
}

function fillTimerOptions() {
  const box = $('timer-options');
  const cur = getTimerOption(state.settings.timerId).id;
  state.settings.timerId = cur;
  box.innerHTML = TIMER_OPTIONS.map((o) => `
    <label class="seg"><input type="radio" name="timer" value="${o.id}"${o.id === cur ? ' checked' : ''} />
    <span>${escapeHtml(o.label)}</span></label>`).join('');
}

function updatePoolInfo() {
  state.pool = buildPool(state.data, { ...examFilter(), sectionPrefix: sectionPrefixOf(state.settings.sectionKey) });
  const wrongs = state.pool.reduce((n, it) => n + (it.wrongs ? it.wrongs.length : 0), 0);
  const prec = state.settings.precedentOnly ? ' · 판례만' : '';
  $('pool-info').textContent = `출제 범위: 정지문 ${state.pool.length}개 · 오지문 ${wrongs}개${prec}`;
  $('start-form').querySelector('button[type=submit]').disabled = state.pool.length === 0;
  const range = examRangeLabel(state.settings.examRange);
  $('subject-title').textContent = range ? `${courseName()} · ${range}` : courseName();
}

function fmtDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function renderHistory() {
  const rounds = [...state.store.rounds].reverse().slice(0, RECENT_ROUNDS);
  $('history-list').innerHTML = rounds.map((r) => {
    const tags = [r.mode === 'wrongnote' ? '<span class="tag">오답노트</span>' : '',
      r.timerSec ? `<span class="tag">${r.timerSec}초</span>` : ''].join('');
    return `<li><span>${fmtDate(r.endedAt || r.startedAt)} ${tags}</span><b>${r.correct} / ${r.attempted}</b></li>`;
  }).join('');
  $('history-empty').hidden = rounds.length > 0;
}

function renderNotesCount() {
  const n = activeWrongNotes(state.store.notes).length;
  $('notes-count').textContent = n;
  $('notes-sub').textContent = n ? `${WRONG_NOTE_CLEAR_STREAK}번 연속 맞히면 빠져요` : '틀린 문항을 모아 다시 풀어요';
}

function renderHome() {
  renderHistory();
  renderNotesCount();
  updatePoolInfo();
}

function notesPracticeItems(rows) {
  const want = state.settings.notesPracticeRange === 'all' ? 'all' : (state.settings.examRange || 'final');
  const items = want === 'all'
    ? rows.map((r) => r.item)
    : rows.map((r) => r.item).filter((it) => (it.examRange || examRangeOfSubject({ id: it.subjectId || it.id })) === want);
  return state.settings.precedentOnly ? items.filter((it) => it.is_precedent) : items;
}

function fillNotesRangeSelect(rows) {
  const sel = $('notes-range-select');
  if (!sel) return;
  const curRange = state.settings.examRange || 'final';
  const curLabel = examRangeLabel(curRange);
  const nCur = rows.filter((r) => (r.item.examRange || examRangeOfSubject({ id: r.item.subjectId || r.item.id })) === curRange).length;
  sel.innerHTML = `<option value="current">현재 범위 (${escapeHtml(curLabel)} · ${nCur}개)</option>`
    + `<option value="all">전체 (${rows.length}개)</option>`;
  sel.value = state.settings.notesPracticeRange === 'all' ? 'all' : 'current';
}

function renderNotes() {
  const notes = activeWrongNotes(state.store.notes);
  const rows = notes.map((n) => ({ n, item: state.itemsById.get(n.item_id) })).filter((r) => r.item);
  $('notes-title-count').textContent = `(${rows.length})`;
  $('notes-empty').hidden = rows.length > 0;
  fillNotesRangeSelect(rows);
  const playable = notesPracticeItems(rows).length;
  const size = wrongNoteRoundSize(state.settings.roundSize, playable);
  const timer = getTimerOption(state.settings.timerId);
  $('notes-help').textContent = rows.length
    ? `오답노트 모드에서 ${WRONG_NOTE_CLEAR_STREAK}번 연속 맞히면 빠집니다. 한 라운드 ${size}문항 · OX · 제한 시간 ${timer.label} (처음 화면에서 변경)`
    : '';
  const start = $('notes-start');
  start.disabled = size === 0;
  start.textContent = !rows.length ? '오답노트가 비어 있어요'
    : size ? `오답노트로 풀기 (${size}문항)` : '이 범위에서 낼 문항이 없어요';
  $('notes-list').innerHTML = rows.map(({ n, item }) => {
    const v = findVariant(item, n.last_variant_id);
    const missed = v
      ? `<p class="small muted">틀렸던 오지문 (바뀐 부분 강조)</p><p>${highlightOriginal(item.answer, v.text)
        .map((s) => (s.changed ? `<mark>${escapeHtml(s.text)}</mark>` : escapeHtml(s.text))).join('')}</p>`
        + (v.point ? `<p class="small muted">〔${escapeHtml(v.point.type)}〕 ${escapeHtml(v.point.change)}</p>` : '')
      : n.last_variant_id
        ? '<p class="small muted">틀렸던 오지문은 현재 데이터에 없어요.</p>'
        : '<p class="small muted">정지문(옳은 지문)을 X로 답했거나 시간 초과로 틀렸어요.</p>';
    const rangeTag = item.examRange || examRangeOfSubject({ id: item.subjectId || item.id });
    const rangeHtml = rangeTag ? `<span class="tag">${escapeHtml(examRangeLabel(rangeTag).replace(' 범위', ''))}</span> ` : '';
    return `<li class="card note">
      <p class="section-path">${rangeHtml}${escapeHtml(item.section.join(' › '))}</p>
      <p class="note-text">${escapeHtml(item.answer)}</p>
      <p class="note-meta small muted">틀린 횟수 <b>${n.wrong_count}</b> · 마지막 ${fmtDate(n.last_wrong_at)} · 연속 정답 ${n.correct_streak}/${WRONG_NOTE_CLEAR_STREAK}</p>
      <div class="note-actions">
        <details><summary>틀렸던 지문 보기</summary>${missed}</details>
        <button type="button" class="btn ghost small-btn note-del" data-item="${escapeHtml(n.item_id)}" aria-label="오답노트에서 삭제">삭제</button>
      </div>
    </li>`;
  }).join('');
  renderHiddenList();
}

const markDiff = (from, to) => highlightOriginal(from, to)
  .map((s) => (s.changed ? `<mark>${escapeHtml(s.text)}</mark>` : escapeHtml(s.text))).join('');

function renderHiddenList() {
  const list = state.store.hiddenList;
  $('hidden-count').textContent = `(${list.length})`;
  $('hidden-empty').hidden = list.length > 0;
  $('hidden-list').innerHTML = list.map((h) => {
    const item = state.itemsById.get(h.item_id);
    const v = item && findVariant(item, h.variant_id);
    const body = v
      ? `<p class="section-path">${escapeHtml(item.section.join(' › '))}</p><p><span class="tag">오지문</span> ${markDiff(item.answer, v.text)}</p>`
      : `<p class="small muted">${escapeHtml(h.variant_id)} (현재 데이터에 없는 오지문)</p>`;
    return `<li>${body}<button type="button" class="btn ghost small-btn unhide" data-variant="${escapeHtml(h.variant_id)}">되돌리기</button></li>`;
  }).join('');
}

let dismissCtx = null;

function openDismiss(itemId) {
  const item = state.itemsById.get(itemId);
  const note = state.store.notes[itemId];
  if (!item || !note) return;
  const hidden = state.store.hidden;
  const variants = missedVariantsForNote(item, note, state.store.missedAttempts(itemId), hidden);
  dismissCtx = { itemId, variants };
  $('dismiss-item-text').textContent = item.answer;
  $('dismiss-step1').hidden = false;
  $('dismiss-step2').hidden = true;
  $('dismiss-yes').disabled = false;
  openDialog($('dismiss-dialog'));
}

function confirmDismiss() {
  if (!dismissCtx) return;
  const variants = dismissCtx.variants || [];
  if (!variants.length) { finishDismiss([]); return; }
  const item = state.itemsById.get(dismissCtx.itemId);
  $('dismiss-variants').innerHTML = variants.map((v, i) => `
    <li><label class="pick">
      <input type="checkbox" value="${escapeHtml(v.id)}"${i === 0 ? ' checked' : ''} />
      <span><span class="tag">오지문</span> ${markDiff(item.answer, v.text)}</span>
    </label></li>`).join('');
  $('hide-title').textContent = variants.length > 1
    ? '이 오지문들이 앞으로 등장하지 않게 할까요?'
    : '이 오지문이 앞으로 등장하지 않게 할까요?';
  $('dismiss-step1').hidden = true;
  $('dismiss-step2').hidden = false;
}

function finishDismiss(hideIds) {
  const ctx = dismissCtx;
  dismissCtx = null;
  closeDialog($('dismiss-dialog'));
  if (!ctx) return;
  state.store.dismissNote(ctx.itemId, hideIds);
  renderNotes();
  renderNotesCount();
}

function openNotes() {
  renderNotes();
  show('notes');
}

function stopTimer() {
  if (state.timer) state.timer.stop();
  state.timer = null;
}

function renderTimer(remainingMs, totalMs) {
  const sec = Math.ceil(remainingMs / 1000);
  $('timer-text').textContent = `${sec}초`;
  $('timer-bar').style.transform = `scaleX(${totalMs ? remainingMs / totalMs : 0})`;
  $('timer').classList.toggle('urgent', remainingMs <= 3000);
}

function startQuestionTimer() {
  stopTimer();
  const opt = getTimerOption(state.round.timerId);
  $('timer').hidden = !opt.seconds;
  if (!opt.seconds) return;
  const q = state.question;
  state.timer = createCountdown({
    seconds: opt.seconds,
    onTick: renderTimer,
    onExpire: () => {
      if (state.question !== q || state.answered) return;
      showResult({ ...gradeTimeout(q), ms: opt.seconds * 1000 });
    },
  });
  state.timer.start();
}

function goHome() {
  stopTimer();
  closeDialog($('result-dialog'));
  state.round = null;
  state.mode = 'normal';
  renderHome();
  show('start');
}

function startRound(mode = state.mode) {
  let pool, size;
  const hidden = state.store.hidden;
  if (mode === 'wrongnote') {
    const notesFilter = {
      ...(state.settings.notesPracticeRange === 'all' ? {} : { examRange: state.settings.examRange || 'final' }),
      ...(state.settings.precedentOnly ? { precedentOnly: true } : {}),
    };
    pool = buildWrongNotePool(state.data, state.store.notes, notesFilter);
    size = wrongNoteRoundSize(state.settings.roundSize, pool.length);
    if (!size) { alert(pool.length ? '이 범위에서 낼 오답노트 문항이 없어요.' : '오답노트가 비어 있어요.'); goHome(); return; }
  } else {
    pool = state.pool;
    size = state.settings.roundSize;
    if (!pool.length) { alert('선택한 범위에 문항이 없습니다.'); return; }
  }
  stopTimer();
  state.mode = mode;
  state.roundPool = pool;
  state.roundHidden = hidden;
  const timer = getTimerOption(state.settings.timerId);
  state.round = newRound(size, {
    id: state.store.newRoundId(), mode,
    subjectId: state.settings.subjectId, examRange: state.settings.examRange,
    sectionKey: state.settings.sectionKey, dataVersion: state.data.version,
    timerId: timer.id,
  });
  $('mode-badge').hidden = mode !== 'wrongnote';
  show('quiz');
  nextQuestion();
}

function paintQuestion() {
  const q = state.question;
  const n = (state.round?.answered.length || 0) + 1;
  const size = state.round?.size || 1;
  $('progress-text').textContent = `${n} / ${size}`;
  $('progress-bar').style.width = `${((n - 1) / size) * 100}%`;
  $('q-section').textContent = (q.section || []).join(' › ');
  $('q-text').textContent = q.text;
  $('feedback').hidden = true;
  $('next-btn').hidden = true;
  $('ox-buttons').hidden = false;
  for (const b of document.querySelectorAll('.btn.ox')) { b.disabled = false; b.classList.remove('chosen'); }
  startQuestionTimer();
}

function nextQuestion() {
  if (isRoundOver(state.round)) { finishRound(); return; }
  try {
    state.question = pickQuestion(state.roundPool, Math.random, state.roundHidden);
  } catch (e) {
    alert(e.message || String(e));
    goHome();
    return;
  }
  state.answered = false;
  paintQuestion();
}

function answer(choice) {
  if (state.answered || !state.question) return;
  let ms = null;
  if (state.timer) {
    const inTime = state.timer.stop();
    if (!inTime) return;
    ms = state.timer.elapsedMs();
  }
  showResult({ ...grade(state.question, choice), ms });
}

function showResult(res) {
  if (state.answered) return;
  state.answered = true;
  if (state.timer && state.timer.status === 'running') state.timer.stop();
  state.timer = null;
  const q = state.question;
  state.round = recordAnswer(state.round, q, res);
  state.store.recordAttempt(q, res, { mode: state.round.mode, roundId: state.round.id });

  for (const b of document.querySelectorAll('.btn.ox')) {
    b.disabled = true;
    b.classList.toggle('chosen', b.dataset.choice === res.choice);
  }
  const fb = $('feedback');
  fb.className = `feedback ${res.correct ? 'ok' : 'ng'}`;
  const txt = feedbackText(res);
  $('fb-title').textContent = txt.title;
  $('fb-label').textContent = txt.label;
  $('fb-label').hidden = !txt.label;
  const orig = $('fb-original');
  orig.hidden = !res.showOriginal;
  if (res.showOriginal) {
    const segs = highlightOriginal(q.text, q.original);
    $('fb-original-text').innerHTML = segs
      .map((s) => (s.changed ? `<mark>${escapeHtml(s.text)}</mark>` : escapeHtml(s.text))).join('');
    const pt = $('fb-point');
    pt.hidden = !q.point;
    pt.open = !segs.some((s) => s.changed);
    if (q.point) $('fb-point-text').textContent = `〔${q.point.type}〕 ${q.point.change}`;
  }
  const expl = $('fb-explanation');
  if (q.explanation) {
    expl.hidden = false;
    expl.innerHTML = `<span class="fb-kicker">해설</span>${escapeHtml(q.explanation)}`;
  } else expl.hidden = true;
  const src = $('fb-source');
  if (q.sourceLabel) {
    src.hidden = false;
    src.textContent = `출처 · ${q.sourceLabel}`;
  } else src.hidden = true;
  fb.hidden = false;
  $('progress-bar').style.width = `${(state.round.answered.length / state.round.size) * 100}%`;
  $('ox-buttons').hidden = true;
  const next = $('next-btn');
  next.textContent = isRoundOver(state.round) ? '결과 보기' : '다음';
  next.hidden = false;
  next.focus({ preventScroll: true });
  fb.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function finishRound() {
  stopTimer();
  const sum = roundSummary(state.round);
  const timer = getTimerOption(state.round.timerId);
  state.store.saveRound({
    id: state.round.id, mode: state.round.mode, timerSec: timer.seconds,
    total: state.round.size, attempted: sum.attempted, correct: sum.correct, timeouts: sum.timeouts,
    startedAt: state.round.startedAt,
  });
  $('result-title').textContent = state.round.mode === 'wrongnote' ? '오답노트 라운드 결과' : '라운드 결과';
  $('result-correct').textContent = sum.correct;
  $('result-attempted').textContent = sum.attempted;
  $('result-rate').textContent = `정답률 ${Math.round(sum.rate * 100)}%` + (sum.timeouts ? ` · 시간 초과 ${sum.timeouts}` : '');
  openDialog($('result-dialog'));
}

function bind() {
  $('subject-select').addEventListener('change', (e) => {
    const sid = subjectIdForCourseAndRange(state.data, e.target.value, state.settings.examRange);
    if (sid) state.settings.subjectId = sid;
    state.settings.sectionKey = '';
    fillSections(); updatePoolInfo(); state.store.savePrefs(state.settings);
  });
  $('exam-range-options').addEventListener('change', (e) => {
    if (e.target.name !== 'examRange') return;
    state.settings.examRange = e.target.value;
    const course = courseIdOfSubject({ id: state.settings.subjectId });
    const sid = subjectIdForCourseAndRange(state.data, course, state.settings.examRange);
    if (sid) state.settings.subjectId = sid;
    state.settings.sectionKey = '';
    fillSections(); updatePoolInfo(); state.store.savePrefs(state.settings);
  });
  $('precedent-only').addEventListener('change', (e) => {
    state.settings.precedentOnly = !!e.target.checked;
    fillSections(); updatePoolInfo(); state.store.savePrefs(state.settings);
  });
  $('notes-range-select').addEventListener('change', (e) => {
    state.settings.notesPracticeRange = e.target.value === 'all' ? 'all' : 'current';
    state.store.savePrefs(state.settings);
    renderNotes();
  });
  $('section-select').addEventListener('change', (e) => {
    state.settings.sectionKey = e.target.value; updatePoolInfo(); state.store.savePrefs(state.settings);
  });
  $('size-range').addEventListener('input', (e) => {
    state.settings.roundSize = clampRoundSize(e.target.value);
    $('size-value').textContent = state.settings.roundSize;
  });
  $('size-range').addEventListener('change', () => state.store.savePrefs(state.settings));
  $('timer-options').addEventListener('change', (e) => {
    if (e.target.name !== 'timer') return;
    state.settings.timerId = getTimerOption(e.target.value).id;
    state.store.savePrefs(state.settings);
  });
  $('update-reload').addEventListener('click', () => location.reload());
  $('update-close').addEventListener('click', () => { $('update-toast').hidden = true; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.timer) state.timer.check(); });
  $('start-form').addEventListener('submit', (e) => { e.preventDefault(); startRound('normal'); });
  for (const b of document.querySelectorAll('.btn.ox')) b.addEventListener('click', () => answer(b.dataset.choice));
  $('next-btn').addEventListener('click', nextQuestion);
  $('quit-btn').addEventListener('click', () => {
    if (!state.round || state.round.answered.length === 0 || confirm('이번 라운드를 그만둘까요? (푼 문항의 오답 기록은 남습니다)')) goHome();
  });
  $('again-btn').addEventListener('click', () => {
    closeDialog($('result-dialog'));
    startRound(state.round?.mode || 'normal');
  });
  $('home-btn').addEventListener('click', goHome);
  $('result-dialog').addEventListener('cancel', (e) => { e.preventDefault(); goHome(); });
  $('notes-card').addEventListener('click', openNotes);
  $('notes-back').addEventListener('click', goHome);
  $('notes-start').addEventListener('click', () => startRound('wrongnote'));
  $('notes-list').addEventListener('click', (e) => {
    const b = e.target.closest('.note-del');
    if (b) openDismiss(b.dataset.item);
  });
  $('hidden-list').addEventListener('click', (e) => {
    const b = e.target.closest('.unhide');
    if (!b) return;
    state.store.unhideVariant(b.dataset.variant);
    renderHiddenList();
    updatePoolInfo();
  });
  $('dismiss-yes').addEventListener('click', confirmDismiss);
  $('dismiss-cancel').addEventListener('click', () => {
    dismissCtx = null;
    closeDialog($('dismiss-dialog'));
  });
  $('hide-yes').addEventListener('click', () => finishDismiss(
    [...document.querySelectorAll('#dismiss-variants input:checked')].map((i) => i.value)));
  $('hide-no').addEventListener('click', () => finishDismiss([]));
  $('dismiss-dialog').addEventListener('cancel', () => { dismissCtx = null; });
  document.addEventListener('keydown', (e) => {
    if (!$('screen-quiz').classList.contains('active') || $('result-dialog').open) return;
    const k = e.key.toLowerCase();
    if (!state.answered && (k === 'o' || k === 'arrowleft')) answer('O');
    else if (!state.answered && (k === 'x' || k === 'arrowright')) answer('X');
    else if (state.answered && (k === 'enter' || k === ' ') && document.activeElement !== $('next-btn')) {
      e.preventDefault(); nextQuestion();
    }
  });
}

async function init() {
  try {
    const res = await fetch(DATA_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.data = await res.json();
    if (!state.data.subjects?.length) throw new Error('과목 데이터가 없습니다.');
  } catch (e) {
    $('screen-loading').innerHTML = `<div class="center">문항 데이터를 불러오지 못했습니다.<br><span class="small muted">${escapeHtml(String(e))}</span></div>`;
    return;
  }
  for (const s of state.data.subjects) for (const it of s.items) {
    it.subjectId = s.id;
    it.examRange = examRangeOfSubject(s);
    state.itemsById.set(it.id, it);
  }
  const prefs = await state.store.getPrefs();
  const resolved = resolveExamRange(prefs);
  const ids = subjectIdsForExamRange(state.data, resolved.examRange);
  state.settings = {
    subjectId: (resolved.examRange !== 'all' && ids[0]) ? ids[0] : (prefs.subjectId || state.data.subjects[0].id),
    examRange: resolved.examRange,
    sectionKey: resolved.migrated ? '' : (prefs.sectionKey || ''),
    roundSize: clampRoundSize(prefs.roundSize ?? 15),
    timerId: getTimerOption(prefs.timerId).id,
    precedentOnly: !!prefs.precedentOnly,
    notesPracticeRange: prefs.notesPracticeRange === 'all' ? 'all' : 'current',
  };
  if (resolved.migrated) state.store.savePrefs(state.settings);
  $('size-range').value = state.settings.roundSize;
  $('size-value').textContent = state.settings.roundSize;
  $('precedent-only').checked = !!state.settings.precedentOnly;
  fillSubjects(); fillExamRanges(); fillSections(); fillTimerOptions(); updatePoolInfo();
  const gen = (state.data.generatedAt || '').slice(0, 10);
  let ver = `v${APP_VERSION} · 데이터 ${state.data.version || ''}${gen ? ' · ' + gen : ''}`;
  if (state.store.volatile) ver += ' · 이 브라우저는 기록을 유지하지 못합니다';
  $('data-version').textContent = ver;
  bind();
  window.__oxquiz = { state, answer, nextQuestion, startRound, paintQuestion, showResult };
  renderHome();
  show('start');
}

init();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { scope: './' }).then((reg) => {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch((e) => console.warn('서비스 워커 등록 실패', e));
  });
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // 첫 설치는 안내하지 않음
    const t = document.getElementById('update-toast');
    if (t) t.hidden = false;
  });
}
