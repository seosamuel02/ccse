// 모의고사(learn_spec 10장): 문항 구성, 타이머, 채점과 일정 반영.
// 진행 중인 모의고사는 state.mock에, 끝난 결과는 state.mocks에 들어간다.

import { EXAM } from '../exam.js';
import { dayStr } from './days.js';
import { applyMockAttempt } from './rules.js';
import { makeOrder, encodeOrder, decodeOrder, shuffleArray } from './shuffle.js';
import { optionsInOrder } from './questions.js';

// 문항 수 · 시간 · 합격선 · 목표는 exam.js에서 읽는다.
const FULL = EXAM.mockQuestions; // A
const SIZE_B = EXAM.mockBQuestions; // B
const MINI = EXAM.miniQuestions;
const MS_PER_QUESTION = EXAM.mockMsPerQuestion; // 105분 ÷ 100문항
export const PASS_PCT = EXAM.passPct;
export const TARGET_PCT = EXAM.targetPct;
export const VARIANTS = ['A', 'B', 'mini'];

const minutesText = (n) => {
  const s = Math.round((n * MS_PER_QUESTION) / 1000);
  return s % 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${Math.floor(s / 60)}분`;
};

// 화면에 줄 이름과 한 줄 설명. B와 미니가 같은 50문항이라 이름 · 설명으로 가린다.
// basedOnA = B를 A의 결과로 만들었는지(A를 건너뛰었으면 false).
export function mockInfo(variant, basedOnA = true) {
  if (variant === 'A') return { label: '모의고사 A', desc: `실전과 같은 ${FULL}문항 · ${minutesText(FULL)} · 본 문항 전체에서 주제 비율대로` };
  if (variant === 'B') {
    return basedOnA
      ? { label: '모의고사 B', desc: `A 오답 중심 ${SIZE_B}문항 · ${minutesText(SIZE_B)} · A에 안 나온 문항과 A에서 틀렸거나 표시한 문항(모자라면 A에서 오래 걸린 문항)` }
      : { label: '모의고사 B', desc: `약한 문항 중심 ${SIZE_B}문항 · ${minutesText(SIZE_B)} · A를 치르지 않아 자주 틀린 문항 · 복습 단이 낮은 문항부터` };
  }
  return { label: '미니 모의고사', desc: `전 범위 ${MINI}문항 · ${minutesText(MINI)} · 본 문항에서 주제 비율대로 고르게(틀린 문항을 모으지 않아요)` };
}

// 문제집의 문항 수는 학습 대상 수로 센다(데이터에서 중복으로 묶인 문항은 같은 문항이라 빼고 센다).
export function mockNote(core) {
  return `이 점수는 문제집 ${core.qs.length}문항 안에서의 점수예요. 실제 시험에는 처음 보는 문제가 섞여요.`;
}

const seenKeys = (core) => core.qs.filter((q) => (core.state.items[q.key]?.seenCount || 0) > 0).map((q) => q.key);

// 주제 비율대로 n개를 무작위로 뽑는다(나머지는 소수 부분이 큰 주제부터).
function stratified(core, keys, n) {
  if (keys.length <= n) return keys.slice();
  const groups = new Map();
  for (const k of keys) {
    const t = core.byKey.get(k).topic;
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(k);
  }
  const parts = [...groups.values()].map((g) => {
    const exact = (g.length * n) / keys.length;
    return { g, take: Math.floor(exact), frac: exact - Math.floor(exact) };
  });
  let left = n - parts.reduce((s, p) => s + p.take, 0);
  for (const p of parts.slice().sort((a, b) => b.frac - a.frac)) {
    if (left <= 0) break;
    if (p.take < p.g.length) {
      p.take += 1;
      left -= 1;
    }
  }
  return parts.flatMap((p) => shuffleArray(p.g, core.random).slice(0, p.take));
}

const lastAOf = (core) => core.state.mocks.filter((m) => m.variant === 'A').at(-1);

// B에서 마지막 A에도 나온 문항 수(B가 아니거나 A가 없으면 null).
// 화면이 B 점수 옆에 'A에도 나온 문항 n개'를 적을 수 있게 준다.
function overlapWithA(core, variant, keys) {
  const lastA = variant === 'B' ? lastAOf(core) : null;
  if (!lastA) return null;
  const inA = new Set(lastA.items.map((i) => i.key));
  return keys.filter((k) => inA.has(k)).length;
}

// A가 없을 때 B: 약한 문항부터(최종 점검과 같은 순서: 자주 틀림 → 많이 틀린 순 → 복습 단이 낮은 순, 같으면 무작위).
function weakestFirst(core, keys, n) {
  const items = core.state.items;
  const rank = (k) => [items[k].leech ? 0 : 1, -items[k].lapses, items[k].box];
  return shuffleArray(keys, core.random)
    .sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2];
    })
    .slice(0, n);
}

// 아직 안 본 문항은 모의고사에 넣지 않는다(첫 노출은 해설이 바로 나오는 일반 세션에서). 본 문항이 모자라면 있는 만큼만 낸다.
export function composeMock(core, variant) {
  const seen = seenKeys(core);
  if (variant === 'mini') return stratified(core, seen, MINI);
  if (variant === 'A') return stratified(core, seen, FULL);

  // B(50문항) = A에 안 나온 문항 → A에서 틀린 문항(안 답한 문항 포함) → A에서 표시한 문항 → A에서 오래 걸린 순, 앞에서부터 50개.
  //   A에 안 나온 문항을 맨 앞에 둔다: A의 오답은 그날 오답 복습 · 최종 점검에서도 다시 보지만, A에 안 나온 문항은 B가 아니면
  //   시험 조건에서 한 번도 못 풀기 때문이다(A ∪ B = 본 문항 전부). 그것만으로 50개가 넘으면 그 가운데 주제 비율대로 50개.
  //   A에서 틀린 문항이 자리보다 많으면 A에 나온 순서(무작위)대로 자른다.
  // A를 건너뛰었으면 약한 문항부터 50개(weakestFirst). 미니와 같은 무작위 50개가 되지 않게, B의 몫(틀린 문항 다시 보기)을 지킨다.
  const lastA = lastAOf(core);
  if (!lastA) return weakestFirst(core, seen, SIZE_B);
  const inA = new Set(lastA.items.map((i) => i.key));
  const fresh = seen.filter((k) => !inA.has(k));
  if (fresh.length >= SIZE_B) return stratified(core, fresh, SIZE_B);
  const fromA = lastA.items.filter((i) => core.studyKeys.has(i.key));
  const slowFirst = (x, y) => y.timeMs - x.timeMs;
  const refill = [
    ...fromA.filter((i) => !i.correct),
    ...fromA.filter((i) => i.correct && i.marked),
    ...fromA.filter((i) => i.correct && !i.marked).sort(slowFirst),
  ];
  return [...fresh, ...refill.slice(0, SIZE_B - fresh.length).map((i) => i.key)];
}

export function mockPlan(core, variant) {
  const keys = composeMock(core, variant);
  const total = keys.length;
  const studied = seenKeys(core).length;
  return {
    variant,
    ...mockInfo(variant, !!lastAOf(core)), // label · desc
    total,
    limitMs: total * MS_PER_QUESTION,
    unseen: core.qs.length - studied,
    ready: total > 0,
    hasA: core.state.mocks.some((m) => m.variant === 'A'),
    fromA: overlapWithA(core, variant, keys),
  };
}

export function startMockData(core, variant) {
  const keys = shuffleArray(composeMock(core, variant), core.random);
  if (keys.length === 0) return null;
  const ts = core.ts();
  return {
    id: `m${ts.toString(36)}${Math.floor(core.random() * 46656).toString(36)}`,
    variant,
    startedAt: ts,
    limitMs: keys.length * MS_PER_QUESTION,
    idx: null, // 지금 보고 있는 문항
    at: null, // 그 문항을 보기 시작한 시각
    q: keys.map((key) => ({
      key,
      order: encodeOrder(makeOrder(core.byKey.get(key), core.random, null)),
      sel: null,
      marked: false,
      timeMs: 0,
      firstAt: null, // 처음 답을 고른 시점(시작부터 지난 ms)
    })),
  };
}

function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
}

// 저장된 결과(문항은 key) → 화면에 주는 결과(문항은 qid)
export function resultView(core, r, full = true) {
  const idOf = (key) => core.byKey.get(key)?.id ?? key;
  const base = {
    id: r.id,
    variant: r.variant,
    ...mockInfo(r.variant, r.fromA != null), // label · desc(B는 A로 만들었는지에 따라)
    day: dayStr(r.day),
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    durationMs: r.durationMs,
    limitMs: r.limitMs,
    timedOut: r.timedOut,
    total: r.total,
    correct: r.correct,
    pct: r.pct,
    passPct: PASS_PCT,
    targetPct: TARGET_PCT,
    unanswered: r.unanswered,
    fromA: Number.isInteger(r.fromA) ? r.fromA : null, // B에서 그 전 A에도 나온 문항 수(B가 아니면 null)
  };
  if (!full) return base;
  return {
    ...base,
    medianMs: r.medianMs,
    checkpoints: r.checkpoints.map((c) => ({ ...c })),
    byTopic: r.byTopic.map((t) => ({ ...t, ...core.topicLabel(t.topic) })),
    items: r.items.map((i, index) => ({
      index,
      qid: idOf(i.key),
      selectedId: i.sel,
      correctId: i.correctId,
      correct: i.correct,
      marked: i.marked,
      timeMs: i.timeMs,
    })),
    wrong: r.wrong.map(idOf),
    marked: r.marked.map(idOf),
    note: mockNote(core),
  };
}

export function openMock(core, data) {
  const live = () => core.state.mock === data;
  const endsAt = data.startedAt + data.limitMs;
  const clock = () => Math.min(core.ts(), endsAt); // 시간이 끝난 뒤의 체류는 세지 않는다

  function settleTime() {
    const now = clock();
    if (data.idx != null && data.at != null) data.q[data.idx].timeMs += Math.max(0, now - data.at);
    data.at = now;
  }

  function check(i) {
    if (!Number.isInteger(i) || i < 0 || i >= data.q.length) throw core.error('bad-index', `없는 문항 번호: ${i}`);
  }

  function view(i) {
    const row = data.q[i];
    const q = core.byKey.get(row.key);
    return {
      index: i,
      qid: q.id,
      stemEn: q.stemEn,
      options: optionsInOrder(q, decodeOrder(row.order)).map((o) => ({ id: o.id, textEn: o.textEn })),
      selectedId: row.sel,
      marked: row.marked,
    };
  }

  function submit() {
    if (!live()) return null;
    settleTime();
    core.tick(); // 채점은 제출한 학습일 기준
    const day = core.day;
    const ts = core.ts();
    const endedAt = Math.min(ts, endsAt);
    const mode = `mock${data.variant === 'mini' ? 'Mini' : data.variant}`;
    const perTopic = new Map();
    const items = [];
    for (const row of data.q) {
      const q = core.byKey.get(row.key);
      if (!q || !core.studyKeys.has(row.key)) continue;
      const correct = row.sel != null && row.sel === q.correctId;
      // 안 답한 문항은 점수 · 오답 목록에서는 오답이지만 문항 진도(복습 일정)는 그대로 둔다(rules.js applyMockAttempt).
      applyMockAttempt(core.item(row.key), {
        mode,
        correct,
        marked: row.marked,
        selectedId: row.sel,
        latencyMs: row.timeMs,
        order: row.order,
        ts,
        today: day,
      });
      const t = perTopic.get(q.topic) || { topic: q.topic, total: 0, correct: 0 };
      t.total += 1;
      if (correct) t.correct += 1;
      perTopic.set(q.topic, t);
      items.push({ key: row.key, sel: row.sel, correctId: q.correctId, correct, marked: row.marked, timeMs: row.timeMs, firstAt: row.firstAt });
    }
    const total = items.length;
    const right = items.filter((i) => i.correct).length;
    const result = {
      id: data.id,
      variant: data.variant,
      // 채점한 문항 기준으로 다시 센다(푸는 사이 데이터에서 빠진 문항이 있을 수 있다). 그사이 다른 A를 치를 수는 없다.
      fromA: overlapWithA(core, data.variant, items.map((i) => i.key)),
      day,
      startedAt: data.startedAt,
      endedAt,
      durationMs: endedAt - data.startedAt,
      limitMs: data.limitMs,
      timedOut: ts >= endsAt,
      total,
      correct: right,
      pct: total ? Math.round((right / total) * 1000) / 10 : 0,
      unanswered: items.filter((i) => i.sel == null).length,
      medianMs: median(items.map((i) => i.timeMs).filter((ms) => ms > 0)),
      // 25 · 50 · 75% 지점 문항에 처음 답한 시각(시작부터 지난 ms). 안 풀었으면 null
      checkpoints: [25, 50, 75].map((p) => {
        const at = Math.max(1, Math.round((total * p) / 100));
        return { at, elapsedMs: items[at - 1] ? items[at - 1].firstAt : null };
      }),
      byTopic: [...core.topics.keys()]
        .filter((id) => perTopic.has(id))
        .map((id) => {
          const t = perTopic.get(id);
          return { ...t, rate: t.correct / t.total };
        }),
      items: items.map(({ firstAt, ...rest }) => rest),
      wrong: items.filter((i) => !i.correct).map((i) => i.key),
      marked: items.filter((i) => i.marked).map((i) => i.key),
    };
    core.state.mocks.push(result);
    core.state.mock = null;
    core.afterAttempt();
    core.save();
    return resultView(core, result);
  }

  return {
    info: () => ({
      id: data.id,
      variant: data.variant,
      label: mockInfo(data.variant).label,
      total: data.q.length,
      limitMs: data.limitMs,
      startedAt: data.startedAt,
      endsAt,
      index: data.idx,
    }),
    remainingMs: () => (live() ? Math.max(0, endsAt - core.ts()) : 0),
    goto(i) {
      if (!live()) return null;
      check(i);
      settleTime();
      data.idx = i;
      core.save();
      return view(i);
    },
    question(i) {
      check(i);
      return view(i);
    },
    select(i, optionId) {
      if (!live()) return null;
      check(i);
      const row = data.q[i];
      // 시간이 끝난 뒤에는 답을 바꿀 수 없다.
      if (core.ts() >= endsAt) return view(i);
      const q = core.byKey.get(row.key);
      const id = optionId == null ? null : String(optionId);
      if (id != null && !q.options.some((o) => o.id === id)) throw core.error('bad-option', `보기에 없는 값: ${optionId}`);
      row.sel = id;
      if (id != null && row.firstAt == null) row.firstAt = clock() - data.startedAt;
      core.save();
      return view(i);
    },
    mark(i, on) {
      if (!live()) return null;
      check(i);
      data.q[i].marked = on === undefined ? !data.q[i].marked : !!on;
      core.save();
      return view(i);
    },
    overview: () => data.q.map((row, index) => ({ index, answered: row.sel != null, marked: row.marked })),
    unanswered: () => data.q.flatMap((row, i) => (row.sel == null ? [i] : [])),
    marked: () => data.q.flatMap((row, i) => (row.marked ? [i] : [])),
    submit,
  };
}
