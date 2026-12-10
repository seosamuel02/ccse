// 진행 화면에 쓰는 숫자(learn_spec 8장). 전부 저장된 시도 기록에서 그때그때 계산한다.
// 누적 정답률 · 예상 합격 확률은 일부러 만들지 않는다(8.2).

import { EXAM } from '../exam.js';
import { dayStr } from './days.js';
import { statusOf } from './rules.js';
import { scheduleOf, isRestDay, quotaFor, baseQuota, dayShare, scanDay, doneToday, estimateMinutes } from './plan.js';
import { resultView, mockNote, PASS_PCT, TARGET_PCT } from './mock.js';

const BIT_CLEAN = 4;
const BIT_PEEKED = 8;
const WEAK_RECENT = 20;
const WEAK_MIN = 5;
// 실제 시험의 문항당 평균 시간(105분 ÷ 100문항)
const EXAM_MS_PER_QUESTION = Math.round((EXAM.examMinutes * 60000) / EXAM.examQuestions);

export function countByStatus(core) {
  const c = { new: 0, learning: 0, box1: 0, box2: 0, box3: 0, mastered: 0, leech: 0, total: core.qs.length };
  for (const q of core.qs) {
    const it = core.state.items[q.key];
    const s = statusOf(it);
    if (s === 'relearn') c.learning += 1;
    else c[s] += 1;
    if (it && it.leech) c.leech += 1;
  }
  return c;
}

// 약한 주제: 주제별 복습 첫 시도의 깨끗한 정답률(최근 20시도, 5개 미만 제외) 낮은 순 3개.
export function weakTopics(core) {
  const perTopic = new Map();
  for (const q of core.qs) {
    const it = core.state.items[q.key];
    if (!it) continue;
    for (const a of it.attempts) {
      if (a[3] !== 'review') continue;
      if (!perTopic.has(q.topic)) perTopic.set(q.topic, []);
      perTopic.get(q.topic).push(a);
    }
  }
  const out = [];
  for (const [topic, arr] of perTopic) {
    const recent = arr.sort((x, y) => y[0] - x[0]).slice(0, WEAK_RECENT);
    if (recent.length < WEAK_MIN) continue;
    const clean = recent.filter((a) => a[4] & BIT_CLEAN).length;
    const rate = clean / recent.length;
    // 다 맞힌 주제는 약한 주제가 아니다.
    if (rate < 1) out.push({ topic, ...core.topicLabel(topic), n: recent.length, clean, rate });
  }
  return out.sort((a, b) => a.rate - b.rate || b.n - a.n).slice(0, 3);
}

// 날짜별 집계를 한 번에 만든다.
function scanAttempts(core) {
  const perDay = new Map(); // day → { attempts, peeks, review, reviewClean }
  const reviewLatency = [];
  const firstDays = new Map(); // day → 그날 처음 본 문항 수
  for (const q of core.qs) {
    const it = core.state.items[q.key];
    if (!it) continue;
    if (it.firstDay != null) firstDays.set(it.firstDay, (firstDays.get(it.firstDay) || 0) + 1);
    for (const a of it.attempts) {
      const d = perDay.get(a[1]) || { attempts: 0, peeks: 0, review: 0, reviewClean: 0 };
      d.attempts += 1;
      if (a[4] & BIT_PEEKED) d.peeks += 1;
      if (a[3] === 'review') {
        d.review += 1;
        if (a[4] & BIT_CLEAN) d.reviewClean += 1;
        if (Number.isFinite(a[6])) reviewLatency.push([a[0], a[6]]);
      }
      perDay.set(a[1], d);
    }
  }
  return { perDay, reviewLatency, firstDays };
}

function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
}

// '지금 속도면 언제 끝나나': 오늘 남은 할당은 오늘 하고, 그 뒤는 최근 사흘의 하루 평균으로 간다고 본다.
// 아직 속도가 없으면(공부 시작 전 · 첫날) 일정대로 날마다 기본 할당만큼 넣는다고 본다.
// (첫날인 공부 시작일은 반나절 몫이라, 그 값을 하루 속도로 잡으면 멀쩡한 일정이 늦는 것으로 나온다.)
function projectIntake(core, scan, quota, firstDays) {
  const { state, day } = core;
  let remaining = scan.unseen.length;
  if (remaining === 0) {
    const days = [...firstDays.keys()];
    return days.length ? Math.max(...days) : day;
  }
  const sc = scheduleOf(state);
  const recent = [1, 2, 3].map((n) => day - n).filter((d) => (firstDays.get(d) || 0) > 0);
  remaining -= quota.left;
  if (remaining <= 0) return day;
  let d = day;
  if (!recent.length) {
    for (let i = 0; i < 120 && remaining > 0; i++) {
      d += 1;
      remaining -= baseQuota(core, sc, d, remaining);
    }
    return remaining > 0 ? null : d;
  }
  // 반나절로 치는 공부 시작일에 넣은 수는 그 몫으로 나눠 하루치로 바꾼다(12-22에 14개 = 하루 28개 속도).
  const pace = recent.reduce((a, x) => a + firstDays.get(x), 0) / recent.reduce((a, x) => a + (dayShare(core, sc, x) || 1), 0);
  for (let i = 0; i < 120 && remaining > 0; i++) {
    d += 1;
    if (!isRestDay(state, d)) remaining -= pace;
  }
  return remaining > 0 ? null : d;
}

export function buildProgress(core) {
  const { state, day } = core;
  const sc = scheduleOf(state);
  const exam = sc.exam;
  const scan = scanDay(core);
  const quota = quotaFor(core, scan);
  const { perDay, reviewLatency, firstDays } = scanAttempts(core);

  const due = { review: scan.due.length, new: quota.left, relearn: scan.carry.length };
  due.total = due.review + due.new + due.relearn;

  const acc = { days: 3, total: 0, clean: 0, rate: null };
  for (let d = day - 2; d <= day; d++) {
    const row = perDay.get(d);
    if (!row) continue;
    acc.total += row.review;
    acc.clean += row.reviewClean;
  }
  if (acc.total > 0) acc.rate = acc.clean / acc.total;

  const start = state.startDay ?? day;
  const peeksByDay = [];
  for (let d = start; d <= day; d++) peeksByDay.push({ day: dayStr(d), count: perDay.get(d)?.peeks || 0 });

  const recentLatency = reviewLatency.sort((a, b) => b[0] - a[0]).slice(0, 50).map((x) => x[1]);

  // 달력은 첫 학습일 · 공부 시작일 · 오늘 가운데 가장 이른 날부터(시작일 뒤에 처음 열었으면 놓친 날도 보이게).
  const calendar = [];
  const from = Math.min(start, sc.start);
  const last = Math.min(Math.max(exam, day), from + 60);
  for (let d = from; d <= last; d++) {
    calendar.push({
      day: dayStr(d),
      dDay: exam - d,
      studied: perDay.has(d),
      goalMet: state.daily[d]?.goalMet === true,
      restDay: isRestDay(state, d),
      isToday: d === day,
      isExam: d === exam,
    });
  }

  const projected = projectIntake(core, scan, quota, firstDays);
  // 마감까지 새 문항을 넣을 수 있는 날 수(오늘 또는 공부 시작일부터, 쉬는 날 제외)와 그 날들에 고르게 나눈 하루 평균.
  // 화면이 '하루 n개씩이면…'을 오늘 할당(쉬는 날 · 시작 전에는 0) 대신 이 값으로 쓸 수 있게 준다.
  let daysLeft = 0;
  for (let d = Math.max(day, sc.start); d <= sc.intakeEnd; d++) if (!isRestDay(state, d)) daysLeft += 1;
  const avgPerDay = scan.unseen.length === 0 ? 0 : daysLeft > 0 ? Math.ceil(scan.unseen.length / daysLeft) : null;
  let afterExam = 0;
  const leeches = [];
  for (const q of core.qs) {
    const it = state.items[q.key];
    if (!it) continue;
    if (it.box >= 1 && it.box <= 3 && it.dueDay != null && it.dueDay >= exam) afterExam += 1;
    if (it.leech) leeches.push({ qid: q.id, stemEn: q.stemEn, ...core.topicOf(q), lapses: it.lapses });
  }

  return {
    day: dayStr(day),
    dDay: exam - day,
    examDay: dayStr(exam),
    counts: countByStatus(core),
    today: { due, done: doneToday(core, scan), estMinutes: estimateMinutes(state, due) },
    intake: {
      remaining: scan.unseen.length,
      perDay: quota.today,
      startDay: dayStr(sc.start), // 공부 시작일(이날부터 새 문항을 넣는다)
      endDay: dayStr(sc.intakeEnd),
      projectedDay: dayStr(projected),
      onTrack: projected != null && projected <= sc.intakeEnd,
      restDay: quota.restDay, // 오늘이 쉬는 날(오늘 할당 0)
      beforeStart: quota.beforeStart, // 공부 시작 전(오늘 할당 0)
      noNewToday: quota.today === 0, // 오늘은 새 문항을 넣지 않는 날(쉬는 날 · 시작 전 · D-2 이후 · 남은 새 문항 없음)
      daysLeft, // 마감까지 새 문항을 넣는 날 수(오늘 또는 시작일부터, 쉬는 날 제외)
      avgPerDay, // 남은 새 문항 ÷ daysLeft(올림). 마감이 지났으면 null
    },
    reviewAccuracy: acc,
    weakTopics: weakTopics(core),
    leeches: leeches.sort((a, b) => b.lapses - a.lapses),
    mocks: state.mocks.map((m) => resultView(core, m, false)),
    mockNote: mockNote(core),
    passPct: PASS_PCT,
    targetPct: TARGET_PCT,
    peeksByDay,
    latency: { reviewMedianMs: median(recentLatency), targetMs: EXAM_MS_PER_QUESTION },
    afterExam,
    calendar,
  };
}
