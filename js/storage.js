// 이 기기의 설정·풀이 기록·오답노트·숨긴 오지문. 서버는 없다.
// localStorage 가 막혀 있으면(사파리 사생활 보호 모드 등) 메모리에만 둔다.
//
// key: `${ns}.v1`
// {
//   schema: 1,
//   userId, createdAt,
//   prefs: { roundSize, subjectId, sectionKey, timerId, examRange, precedentOnly, notesPracticeRange },
//   rounds: [ ... ]            // 오래된 것부터, 최대 MAX_ROUNDS
//   stats: { [statementId]: { seen, wrong, timeout, lastSeenAt, lastWrongAt } },
//   notes: { [itemId]: wrongNote },
//   hidden: [ { variant_id, item_id, created_at } ],
//   attempts: [ { item_id, variant_id, correct, created_at } ]
// }

import { applyWrongNote, dismissWrongNote } from './quiz-core.js';

const MAX_ROUNDS = 200;
const MAX_ATTEMPTS = 1000;
const SCHEMA = 1;

function uid() {
  if (globalThis.crypto?.randomUUID) return 'u-' + crypto.randomUUID();
  return 'u-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

export class LocalProgressStore {
  constructor(storage, ns = 'hyeonggak-ox') {
    try {
      this.storage = storage || globalThis.localStorage;
      const t = `__${ns}_probe__`;
      this.storage.setItem(t, '1');
      this.storage.removeItem(t);
    } catch {
      this.storage = memoryStorage();
      this.volatile = true;
    }
    this.ns = ns;
    this.key = `${ns}.v1`;
    this.state = null;
  }

  _read() {
    if (this.state) return this.state;
    let s = null;
    try { s = JSON.parse(this.storage.getItem(this.key) || 'null'); } catch { s = null; }
    if (!s || s.schema !== SCHEMA) {
      s = {
        schema: SCHEMA, userId: uid(), createdAt: new Date().toISOString(),
        prefs: {}, rounds: [], stats: {}, notes: {}, hidden: [], attempts: [],
      };
    }
    if (!s.prefs) s.prefs = {};
    if (!s.rounds) s.rounds = [];
    if (!s.stats) s.stats = {};
    if (!s.notes) s.notes = {};
    if (!s.hidden) s.hidden = [];
    if (!s.attempts) s.attempts = [];
    this.state = s;
    return s;
  }

  _write() {
    try { this.storage.setItem(this.key, JSON.stringify(this.state)); } catch (e) { console.warn('저장 실패', e); }
  }

  async load() { return JSON.parse(JSON.stringify(this._read())); }
  async getPrefs() { return { ...this._read().prefs }; }
  async savePrefs(prefs) { const s = this._read(); s.prefs = { ...s.prefs, ...prefs }; this._write(); }

  get notes() { return this._read().notes; }
  get rounds() { return this._read().rounds; }
  get hiddenList() { return this._read().hidden; }
  get hidden() { return new Set(this._read().hidden.map((h) => h.variant_id)); }

  newRoundId() {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
    return 'r-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  /** 문항 1개 응답. ctx 가 있으면 오답노트도 같이 갱신한다. */
  async recordAttempt(question, result, ctx = null) {
    const s = this._read();
    const now = new Date().toISOString();
    if (question.statementId) {
      const st = (s.stats[question.statementId] ||= { seen: 0, wrong: 0 });
      st.seen++;
      st.lastSeenAt = now;
      if (!result.correct) { st.wrong++; st.lastWrongAt = now; }
      if (result.timedOut) st.timeout = (st.timeout || 0) + 1;
    }
    if (ctx && question.itemId) {
      const variantId = question.kind === 'false' ? (question.statementId || null) : null;
      const next = applyWrongNote(s.notes[question.itemId] || null, {
        itemId: question.itemId, correct: !!result.correct, mode: ctx.mode || 'normal', variantId, at: now,
      });
      if (next) s.notes[question.itemId] = next;
      else delete s.notes[question.itemId];
      s.attempts.push({
        item_id: question.itemId, variant_id: variantId, correct: !!result.correct, created_at: now,
      });
      if (s.attempts.length > MAX_ATTEMPTS) s.attempts.splice(0, s.attempts.length - MAX_ATTEMPTS);
    }
    this._write();
  }

  /** 라운드 종료 기록 */
  async saveRound(entry) {
    const s = this._read();
    s.rounds.push({ ...entry, endedAt: entry.endedAt || new Date().toISOString() });
    if (s.rounds.length > MAX_ROUNDS) s.rounds.splice(0, s.rounds.length - MAX_ROUNDS);
    this._write();
  }

  missedAttempts(itemId) {
    return this._read().attempts.filter((a) => a.item_id === itemId);
  }

  dismissNote(itemId, hideVariantIds = []) {
    const s = this._read();
    const at = new Date().toISOString();
    if (s.notes[itemId]) s.notes[itemId] = dismissWrongNote(s.notes[itemId], at);
    const have = new Set(s.hidden.map((h) => h.variant_id));
    for (const v of hideVariantIds) {
      if (v && !have.has(v)) {
        s.hidden.unshift({ variant_id: v, item_id: itemId, created_at: at });
        have.add(v);
      }
    }
    this._write();
  }

  unhideVariant(variantId) {
    const s = this._read();
    s.hidden = s.hidden.filter((h) => h.variant_id !== variantId);
    this._write();
  }

  async reset() {
    const keepId = this._read().userId;
    this.state = {
      schema: SCHEMA, userId: keepId, createdAt: new Date().toISOString(),
      prefs: {}, rounds: [], stats: {}, notes: {}, hidden: [], attempts: [],
    };
    this._write();
  }
}
