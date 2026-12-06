// 퀴즈 핵심 로직 (순수 함수, DOM/저장소 의존 없음) — node --test 로 단위 테스트함.
// OX만 출제한다. 단답형(빈칸) 모드는 없다.

/** 시드 고정 난수 (테스트 재현용). 반환: () => [0,1) */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const randInt = (n, rng) => Math.floor(rng() * n);

export const EXAM_RANGE_OPTIONS = [
  { id: 'final', label: '기말고사 범위' },
  { id: 'mid', label: '중간고사 범위' },
  { id: 'all', label: '전체' },
];
export const DEFAULT_EXAM_RANGE = 'final';

/** 과목의 시험 범위 id (config 또는 과목 id 로부터) */
export function examRangeOfSubject(s) {
  if (s?.examRange) return s.examRange;
  const id = String(s?.id || '');
  if (/final|fin/.test(id)) return 'final';
  if (/mid/.test(id)) return 'mid';
  return null;
}

export function examRangeLabel(range) {
  return (EXAM_RANGE_OPTIONS.find((o) => o.id === range) || {}).label || range || '';
}

/**
 * 화면의 '과목' 묶음 id.
 * 데이터는 중간/기말 범위를 별 subject 로 두지만, 드롭다운에는 한 과목으로 보여 준다.
 */
export function courseIdOfSubject(s) {
  if (s?.courseId) return s.courseId;
  const id = String(s?.id || '');
  return id.replace(/-(mid|final|fin)$/i, '') || id;
}

export function courseNameOfSubject(s) {
  if (s?.courseName) return s.courseName;
  const name = String(s?.name || '').replace(/\s*(중간고사|기말고사|중간|기말)\s*범위\s*$/u, '').trim();
  return name.replace(/\d+$/, '') || name || '형법각론';
}

/** 데이터셋의 과목을 화면용 한 과목으로 묶은 목록. [{id, name, subjectIds}] */
export function listCourses(dataset) {
  const map = new Map();
  for (const s of dataset?.subjects || []) {
    const id = courseIdOfSubject(s);
    if (!map.has(id)) map.set(id, { id, name: courseNameOfSubject(s), subjectIds: [] });
    const row = map.get(id);
    row.subjectIds.push(s.id);
    if (s.courseName) row.name = s.courseName;
  }
  return [...map.values()];
}

/** 선택한 과목(묶음)과 출제 범위에 맞는 내부 subject id */
export function subjectIdForCourseAndRange(dataset, courseId, examRange) {
  const inRange = new Set(subjectIdsForExamRange(dataset, examRange));
  const course = listCourses(dataset).find((c) => c.id === courseId);
  const ids = (course?.subjectIds || []).filter((id) => inRange.has(id));
  return ids[0] || course?.subjectIds[0] || (dataset?.subjects || [])[0]?.id || null;
}

/** 해당 출제 범위에 속하는 과목 id 목록. 'all' 또는 빈 값은 전 과목. */
export function subjectIdsForExamRange(dataset, examRange) {
  const all = (dataset?.subjects || []).map((s) => s.id);
  if (!examRange || examRange === 'all') return all;
  const ids = (dataset?.subjects || []).filter((s) => examRangeOfSubject(s) === examRange).map((s) => s.id);
  return ids.length ? ids : all;
}

/**
 * 설정에 examRange 가 없으면 한 번만 기말고사 범위로 옮기고, 이후 선택은 그대로 저장한다.
 */
export function resolveExamRange(prefs) {
  const v = prefs && prefs.examRange;
  if (v === 'final' || v === 'mid' || v === 'all') return { examRange: v, migrated: false };
  return { examRange: DEFAULT_EXAM_RANGE, migrated: true };
}

export function buildPool(dataset, filter = {}) {
  const out = [];
  let allow = null;
  if (filter.examRange) allow = new Set(subjectIdsForExamRange(dataset, filter.examRange));
  else if (filter.subjectIds && filter.subjectIds.length) allow = new Set(filter.subjectIds);
  for (const s of dataset.subjects) {
    if (allow && !allow.has(s.id)) continue;
    if (!allow && filter.subjectId && s.id !== filter.subjectId) continue;
    const examRange = examRangeOfSubject(s);
    for (const it of s.items) {
      if (filter.precedentOnly && !it.is_precedent) continue;
      const pre = filter.sectionPrefix;
      if (pre && pre.length && !pre.every((h, i) => it.section[i] === h)) continue;
      out.push({ ...it, subjectId: s.id, examRange });
    }
  }
  return out;
}

/** 섹션 트리(필터 UI용): [{path:[...], label, depth, count}] — depth 1~maxDepth */
export function listSections(dataset, subjectId, maxDepth = 2) {
  const map = new Map();
  const filterObj = subjectId && typeof subjectId === 'object' ? subjectId : null;
  const allow = filterObj
    ? new Set(subjectIdsForExamRange(dataset, filterObj.examRange))
    : subjectId ? new Set([subjectId]) : null;
  const precedentOnly = !!(filterObj && filterObj.precedentOnly);
  for (const s of dataset.subjects) {
    if (allow && !allow.has(s.id)) continue;
    for (const it of s.items) {
      if (precedentOnly && !it.is_precedent) continue;
      for (let d = 1; d <= Math.min(maxDepth, it.section.length); d++) {
        const path = it.section.slice(0, d);
        const key = path.join('\u0001');
        if (!map.has(key)) map.set(key, { path, label: path[d - 1], depth: d, count: 0 });
        map.get(key).count++;
      }
    }
  }
  return [...map.values()];
}

/**
 * 문제 1개 뽑기 (규칙):
 *  1) 정지문을 균등 확률로 선택
 *  2) 50%: 정지문 그대로 (정답 O)
 *  3) 50%: 그 정지문의 오지문 중 하나를 균등 확률로 (정답 X)
 *     - 사용자가 숨긴 오지문(hidden: Set<오지문ID>)은 후보에서 제외
 *     - 남은 오지문이 없으면(원래 없거나 전부 숨김) 정지문을 그대로 출제 (정답 O)
 * 해설(explanation)과 출처(source.togglePath)는 O/X 어느 쪽이든 정지문 것을 실어 보낸다.
 */
export function pickQuestion(pool, rng = Math.random, hidden = null) {
  if (!pool.length) throw new Error('출제할 문항이 없습니다.');
  const item = pool[randInt(pool.length, rng)];
  return oxQuestion(item, rng, hidden);
}

function questionMeta(item) {
  const source = item.source || null;
  return {
    explanation: item.explanation || '',
    source,
    sourceLabel: (source && source.togglePath) || '',
  };
}

/** 정지문 1개에서 OX 문제 만들기 (50% 정지문 / 50% 숨기지 않은 오지문 중 균등) */
function oxQuestion(item, rng, hidden) {
  const showWrong = rng() < 0.5;
  const meta = questionMeta(item);
  const candidates = visibleWrongs(item, hidden);
  if (showWrong && candidates.length) {
    const w = candidates[randInt(candidates.length, rng)];
    return {
      type: 'ox', itemId: item.id, statementId: w.id, no: w.no, kind: 'false', answer: 'X',
      text: w.text, original: item.answer, point: w.point || null, section: item.section,
      ...meta,
    };
  }
  return {
    type: 'ox', itemId: item.id, statementId: item.id, no: String(item.no), kind: 'true', answer: 'O',
    text: item.answer, original: item.answer, point: null, section: item.section,
    ...meta,
    fallback: showWrong, // 오지문이 없거나 전부 숨겨져 정지문으로 대체된 경우 true
  };
}

/** 숨기지 않은 오지문 목록 */
export function visibleWrongs(item, hidden = null) {
  const ws = item.wrongs || [];
  return hidden && hidden.size ? ws.filter((w) => !hidden.has(w.id)) : ws;
}

/**
 * 채점. choice: 'O' | 'X'
 * 반환 feedback:
 *   'correct'     — 정답
 *   'wrong-true'  — 정지문을 X 라고 답함 → '오답'만 표시
 *   'wrong-false' — 오지문을 O 라고 답함 → '오답' + 원래 정지문 표시
 */
export function grade(question, choice) {
  if (choice !== 'O' && choice !== 'X') throw new Error('choice must be O or X');
  const correct = choice === question.answer;
  const feedback = correct ? 'correct' : question.kind === 'true' ? 'wrong-true' : 'wrong-false';
  return { correct, feedback, showOriginal: feedback === 'wrong-false', choice };
}

/**
 * 시간 초과 채점: 항상 오답. 오답 규칙은 grade() 와 동일
 * (오지문이면 원래 정지문 표시, 정지문이면 '오답'만).
 */
export function gradeTimeout(question) {
  const feedback = question.kind === 'true' ? 'wrong-true' : 'wrong-false';
  return { correct: false, feedback, showOriginal: feedback === 'wrong-false', choice: null, timedOut: true };
}

/** 피드백 문구 (UI 표시용, 테스트 가능하도록 여기 둠) */
export function feedbackText(result) {
  return {
    title: result.correct ? '정답입니다' : '오답입니다',
    label: result.timedOut ? '시간 초과' : '',
  };
}

// ------------------------------------------------------------ 문항당 제한 시간 옵션
// 옵션 추가는 이 배열에만 하면 됨 (seconds: 0 = 무제한, 타이머 UI 없음). id 는 localStorage 에 저장되므로 바꾸지 말 것.
export const TIMER_OPTIONS = Object.freeze([
  { id: 'none', label: '무제한', seconds: 0 },
  { id: '10s', label: '10초', seconds: 10 },
  { id: '30s', label: '30초', seconds: 30 },
]);
export const DEFAULT_TIMER_ID = 'none';
export function getTimerOption(id) {
  return TIMER_OPTIONS.find((o) => o.id === id) || TIMER_OPTIONS.find((o) => o.id === DEFAULT_TIMER_ID);
}

/** 라운드 상태 (불변 객체로 다룸) */
export function newRound(size, meta = {}) {
  const n = Math.max(1, Math.floor(size));
  return { size: n, answered: [], startedAt: Date.now(), ...meta };
}
export function recordAnswer(round, question, result) {
  return {
    ...round,
    answered: [...round.answered, {
      statementId: question.statementId, itemId: question.itemId, kind: question.kind, type: question.type || 'ox',
      choice: result.choice, correct: result.correct, timedOut: !!result.timedOut, overridden: !!result.overridden,
      ms: result.ms ?? null, at: Date.now(),
    }],
  };
}
export const isRoundOver = (round) => round.answered.length >= round.size;
export function roundSummary(round) {
  const attempted = round.answered.length;
  const correct = round.answered.filter((a) => a.correct).length;
  const timeouts = round.answered.filter((a) => a.timedOut).length;
  const by = (t) => {
    const xs = round.answered.filter((a) => (a.type || 'ox') === t);
    return { attempted: xs.length, correct: xs.filter((a) => a.correct).length };
  };
  const overrides = round.answered.filter((a) => a.overridden).length;
  return { attempted, correct, wrong: attempted - correct, timeouts, rate: attempted ? correct / attempted : 0,
    ox: by('ox'), cloze: by('cloze'), overrides };
}

export const clampRoundSize = (n, min = 10, max = 20, dflt = 15) => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : dflt;
};

// ------------------------------------------------------------ 간단 diff (단어 → 글자 2단계)
function tokenize(s) {
  return s.match(/\s+|[^\s]+/g) || [];
}
function lcsDiff(a, b) {
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push(['eq', a[i]]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push(['del', a[i]]); i++; }
    else { ops.push(['ins', b[j]]); j++; }
  }
  while (i < n) ops.push(['del', a[i++]]);
  while (j < m) ops.push(['ins', b[j++]]);
  return ops;
}
function merge(ops) {
  const out = [];
  for (const [t, s] of ops) {
    if (out.length && out[out.length - 1].type === t) out[out.length - 1].text += s;
    else out.push({ type: t, text: s });
  }
  return out;
}
/**
 * from(오지문) → to(정지문) diff. 반환 [{type:'eq'|'del'|'ins', text}]
 * 'ins' = 정지문에만 있는 부분(하이라이트 대상), 'del' = 오지문에만 있던 부분.
 * 단어 단위 LCS 후, 바뀐 단어 덩어리는 글자 단위로 한 번 더 다듬음(조사 차이 등).
 */
export function diffStatements(from, to) {
  const ops = merge(lcsDiff(tokenize(from), tokenize(to)));
  const out = [];
  for (let k = 0; k < ops.length; k++) {
    const cur = ops[k], nxt = ops[k + 1];
    if (cur.type === 'del' && nxt && nxt.type === 'ins' && cur.text.length + nxt.text.length < 400) {
      for (const seg of merge(lcsDiff([...cur.text], [...nxt.text]))) out.push(seg);
      k++;
    } else out.push(cur);
  }
  return out;
}

/**
 * 정지문(to) 만 화면에 보여주면서, 오지문(from)과 다른 부분을 표시하기 위한 조각.
 * 반환 [{text, changed:boolean}] — 이어 붙이면 정확히 to 가 됨.
 * 바뀐 조각 사이의 공백 또는 1글자짜리 공통 조각은 읽기 쉽게 changed 로 흡수.
 */
export function highlightOriginal(from, to) {
  const segs = diffStatements(from, to).filter((s) => s.type !== 'del')
    .map((s) => ({ text: s.text, changed: s.type === 'ins' }));
  for (let k = 1; k < segs.length - 1; k++) {
    if (!segs[k].changed && (segs[k].text.length === 1 || segs[k].text.trim() === '') &&
        segs[k - 1].changed && segs[k + 1].changed) segs[k].changed = true;
  }
  const out = [];
  for (const s of segs) {
    if (out.length && out[out.length - 1].changed === s.changed) out[out.length - 1].text += s.text;
    else out.push({ ...s });
  }
  return out;
}

// ------------------------------------------------------------ 오답노트
// 묶음 단위 = 정지문(item). 정지문이든 그 오지문이든 틀리면 해당 정지문이 오답노트에 들어감.
// 오답노트 모드에서 WRONG_NOTE_CLEAR_STREAK 번 연속으로 맞히면 오답노트에서 빠짐(cleared).
// 어디서든 다시 틀리면 연속 정답 수가 0 이 되고 다시 활성화됨.
export const WRONG_NOTE_CLEAR_STREAK = 2;

/**
 * 오답노트 항목 1개 갱신 (순수 함수). note 가 없으면 null 로 전달.
 * attempt: { itemId, correct, mode: 'normal'|'wrongnote', variantId|null, at: ISO }
 * 반환: 새 note 객체 또는 (변화 없음이면) 기존 note 그대로 / null
 */
export function applyWrongNote(note, attempt, clearStreak = WRONG_NOTE_CLEAR_STREAK) {
  const at = attempt.at || new Date().toISOString();
  if (!attempt.correct) {
    return {
      item_id: attempt.itemId,
      wrong_count: (note?.wrong_count || 0) + 1,
      last_wrong_at: at,
      correct_streak: 0,
      cleared: false,
      cleared_at: null,
      last_variant_id: attempt.variantId ?? null,
      dismissed: false,
      dismissed_at: null,
    };
  }
  if (attempt.mode === 'wrongnote' && note && !note.cleared) {
    const streak = note.correct_streak + 1;
    const cleared = streak >= Math.max(1, clearStreak);
    return { ...note, correct_streak: streak, cleared, cleared_at: cleared ? at : null };
  }
  return note ?? null;
}

/** 활성(아직 안 빠진) 오답노트 항목, 최근 틀린 순 */
export function activeWrongNotes(notes) {
  return Object.values(notes || {}).filter((n) => n && !n.cleared)
    .sort((a, b) => String(b.last_wrong_at).localeCompare(String(a.last_wrong_at)));
}

/** 오답노트 모드 출제 풀: 활성 오답노트 항목 중 현재 데이터셋에 있는 정지문만 */
export function buildWrongNotePool(dataset, notes, filter = {}) {
  const active = new Set(activeWrongNotes(notes).map((n) => n.item_id));
  return buildPool(dataset, filter).filter((it) => active.has(it.id));
}

/** 오답노트 라운드 길이 = min(설정값, 항목 수). 항목이 0 이면 0 (시작 불가) */
export const wrongNoteRoundSize = (requested, count) => Math.max(0, Math.min(requested, count));

/** 오지문 ID → 객체 찾기 (오답노트 화면 표시용) */
export function findVariant(item, variantId) {
  if (!variantId || !item) return null;
  return (item.wrongs || []).find((w) => w.id === variantId) || null;
}

/** 사용자가 오답노트에서 직접 삭제. 다시 틀리면 applyWrongNote 가 되살림 */
export function dismissWrongNote(note, at = new Date().toISOString()) {
  if (!note) return null;
  return { ...note, cleared: true, dismissed: true, dismissed_at: at, correct_streak: 0 };
}

/**
 * 삭제 확인창에 보여 줄 '틀렸던 오지문' 목록 (최근 것부터, 중복 제거, 이미 숨긴 것·데이터에 없는 것 제외).
 * attempts: [{ variant_id, correct, created_at }] (해당 정지문의 응답들), note.last_variant_id 도 포함.
 */
export function missedVariantsForNote(item, note, attempts = [], hidden = null) {
  const ids = [];
  const seen = new Set();
  const push = (id) => { if (id && !seen.has(id)) { seen.add(id); ids.push(id); } };
  push(note?.last_variant_id);
  [...attempts].filter((a) => a && !a.correct && a.variant_id)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .forEach((a) => push(a.variant_id));
  return ids.map((id) => findVariant(item, id)).filter((v) => v && !(hidden && hidden.has(v.id)));
}
