// 시험별 값을 한곳에 모았다. 엔진(js/engine/)과 화면(js/ui/)은 이 파일에서 읽고, 같은 값을 따로 적어 두지 않는다.
// 시험 시각이 정해지면 examAt만 고친다. 이미 쓰던 기기의 기록도 이 값을 따른다(설정에서 시험 일시를 직접 바꾼 기기만 그 값을 쓴다).
// 날짜는 'YYYY-MM-DD'(학습일, 새벽 4시에 바뀐다), 시각은 기기 현지 시각이다.

export const EXAM = Object.freeze({
  // ── 앱 ──
  appName: 'CCSE 암기', // 홈 화면 아이콘 이름 · 창 제목
  appId: 'ccse-memo', // 기록 · 백업 안의 앱 표시. 다른 앱의 기록을 가려낸다
  prefix: 'ccse', // 저장 머리말: localStorage 'ccse.*', 캐시 'ccse-*', 내보내는 파일 'ccse-*'
  backupPrefix: 'CCSEZ1:', // 압축 백업 글의 머리
  dataMagic: 'CCSE1', // data.enc 파일의 첫 5바이트

  // ── 시험 ──
  examName: 'CCSE R82',
  examCode: '156-315.82',
  examTitle: 'Check Point Certified Security Expert R82',
  examAt: '2026-12-30T13:30', // 시험 일시. 시각은 아직 몰라 13:30으로 둔다
  examQuestions: 100,
  examMinutes: 105, // 90분 + 비영어권 15분
  passPct: 70, // 합격선(모의고사 결과에도 쓴다)

  // ── 일정 ──
  // 엔진은 아래 날짜를 시험일과의 차이(D-n)로 바꿔 쓴다. 설정에서 시험 날짜를 옮기면 마감 · 모의고사 · 최종 점검이
  // 같은 D-n으로 따라 옮겨 가고, 공부 시작일만 그대로 둔다.
  studyStart: '2026-12-22', // 공부 시작일. 이날 전에는 새 문항을 넣지 않는다(앱을 열기만 해서는 일정이 안 바뀐다)
  startDayShare: 0.5, // 공부 시작일을 하루의 몇으로 칠지. CCSA 시험을 본 날 오후부터라 반나절로 친다
  intakeEnd: '2026-12-26', // 새 문항 마감일(D-4). 이날까지 전 문항을 한 번씩 본다
  mockA: '2026-12-27', // 모의고사 A(D-3). 마감까지 못 본 새 문항은 이날부터 따라잡는다
  mockB: '2026-12-28', // 모의고사 B(D-2). 이날부터 시험 날까지는 하루 상한 없이 남은 새 문항을 넣는다
  finalCheck: '2026-12-29', // 최종 점검(D-1)
  warmup: '2026-12-30', // 오전 워밍업(D-0, 시험일과 같아야 한다)

  // ── 모의고사 ──
  mockQuestions: 100, // 모의고사 A(실전과 같은 길이)
  mockBQuestions: 50, // 모의고사 B(A 오답 중심, 사용자 결정 12-10)
  miniQuestions: 50, // 미니 모의고사(전 범위에서 고르게)
  mockMsPerQuestion: 63000, // 제한 시간 = 문항 수 × 63초(100문항 105분)
  targetPct: 90, // 모의고사 목표선

  // ── 같은 출처(같은 GitHub Pages 주소)를 쓰는 다른 앱 ──
  // 그 앱의 기록 · 키 · 캐시는 읽지도 지우지도 덮지도 않는다. 그 앱의 백업을 가져오기에 넣으면 알아듣게 거절한다.
  sibling: Object.freeze({ appName: 'CCSA 암기', appId: 'ccsa-memo', prefix: 'ccsa', backupPrefix: 'CCSAZ1:' }),
});

// 이 앱의 localStorage · sessionStorage 키. storageKey('state') → 'ccse.state'
export const storageKey = (name) => `${EXAM.prefix}.${name}`;
