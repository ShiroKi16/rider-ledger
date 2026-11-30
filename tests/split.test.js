// 돈 나누기·고정지출 계산 시험 (가짜 데이터만). 실행: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../ledger-core.js");

const day = s => new Date(s + "T10:00:00"); // 그 날 오전 10시 (폰 시간대)
const settingsWith = (budget = {}, extra = {}) => ({
  accounts: [
    { id: "inc", amount: 0, payout: true }, { id: "pocket", amount: 0 }, { id: "save", amount: 0 },
    { id: "em", amount: 0 }, { id: "house", amount: 0 },
  ],
  budget: {
    roles: { income: "inc", allowance: "pocket", savings: "save", emergency: "em", housing: "house" },
    fixed: [], ratiosBefore: { em: 40, sv: 30, al: 30 }, ratiosAfter: { sv: 60, al: 40 },
    splitWeekday: 4, // 목요일
    ...budget,
  },
  ...extra,
});
const out = (date, amount, cat, id = date + amount) => ({ id, type: "out", acct: "inc", amount, cat, date });

// ---------- 나누는 날 ----------
test("매주 목요일: 수요일이면 직전은 지난 목요일, 다음은 내일", () => {
  const s = C.splitSchedule(settingsWith(), day("2030-01-09")); // 2030-01-09 = 수요일
  assert.deepEqual(s, { prev: "2030-01-03", next: "2030-01-10" });
});

test("매주 목요일: 목요일 당일은 오늘이 직전 나누는 날", () => {
  assert.equal(C.splitSchedule(settingsWith(), day("2030-01-10")).prev, "2030-01-10");
});

test("요일이 없으면 매달 9·19일 (기본값)", () => {
  const s = C.splitSchedule(settingsWith({ splitWeekday: null }), day("2030-01-12"));
  assert.deepEqual(s, { prev: "2030-01-09", next: "2030-01-19" });
});

test("매달 하루만 정하면 다음 달로 넘어가요", () => {
  const s = C.splitSchedule(settingsWith({ splitWeekday: null, splitDays: [25] }), day("2030-01-26"));
  assert.deepEqual(s, { prev: "2030-01-25", next: "2030-02-25" });
});

test("잘못된 날짜(29일 이상)만 있으면 기본 9·19일", () => {
  assert.deepEqual(C.splitDays(settingsWith({ splitDays: [30, 31] })), [9, 19]);
});

// ---------- 고정지출 ----------
test("고정지출 이름으로 분류를 추측해요", () => {
  assert.equal(C.fixedCat("통신비"), "통신비");
  assert.equal(C.fixedCat("폰 케어 플러스"), "통신비"); // '폰'이 먼저 걸려요
  assert.equal(C.fixedCat("기기 보증"), "보험·렌트");
  assert.equal(C.fixedCat("영상 구독"), "구독");
  assert.equal(C.fixedCat("부모님 용돈"), "부모님께");
  assert.equal(C.fixedCat("헬스장"), "");
});

test("같은 분류에 금액이 비슷한(±15%) 지출이 있으면 낸 걸로 봐요", () => {
  const st = settingsWith({ fixed: [{ name: "통신비", amount: 50000, day: 15 }] });
  const months = { "2030-01": [out("2030-01-03", 55000, "통신비")] };
  assert.equal(C.fixedStatus(months, st, day("2030-01-20"))[0].paid, true);
  const far = { "2030-01": [out("2030-01-03", 70000, "통신비")] };
  assert.equal(C.fixedStatus(far, st, day("2030-01-20"))[0].paid, false);
});

test("분류가 달라도 같은 금액이 결제일 앞뒤 이틀 안이면 낸 걸로 봐요", () => {
  const st = settingsWith({ fixed: [{ name: "클라우드", amount: 3000, day: 10 }] });
  assert.equal(C.fixedStatus({ "2030-01": [out("2030-01-09", 3000, "기타")] }, st, day("2030-01-20"))[0].paid, true);
  assert.equal(C.fixedStatus({ "2030-01": [out("2030-01-05", 3000, "기타")] }, st, day("2030-01-20"))[0].paid, false);
});

test("지출 하나가 두 고정지출에 겹쳐 쓰이지 않아요", () => {
  const st = settingsWith({ fixed: [{ name: "영상 구독", amount: 7000 }, { name: "음악 구독", amount: 7000 }] });
  const r = C.fixedStatus({ "2030-01": [out("2030-01-05", 7000, "구독")] }, st, day("2030-01-20"));
  assert.deepEqual(r.map(f => f.paid), [true, false]);
});

test("'냈어요' 체크는 이번 달에만 적용돼요", () => {
  const st = settingsWith({ fixed: [{ name: "헬스장", amount: 30000, day: 5 }], paid: { "2030-01": ["헬스장"] } });
  assert.equal(C.fixedStatus({}, st, day("2030-01-20"))[0].manual, true);
  assert.equal(C.fixedStatus({}, st, day("2030-02-20"))[0].paid, false);
});

test("다음 나누는 날까지 낼 고정지출: 안 낸 것 + 다음 달 결제분, 결제일 없으면 절반", () => {
  const st = settingsWith({ splitWeekday: 4, fixed: [
    { name: "A", amount: 10000, day: 2 },   // 다음 달 2일: 다음 나누는 날(2/7) 전이라 포함
    { name: "B", amount: 20000, day: 31 },  // 이번 달 31일, 안 냄 → 포함
    { name: "C", amount: 5000 },            // 결제일 없음 → 절반
  ] });
  // 2030-01-31(목) 다음 날 → 다음 나누는 날 2030-02-07
  const now = day("2030-02-01");
  // 2월 기준: A(2/2, 안 냄) 10000 + B(2/31 → 문자열 비교로 2/07보다 큼, 빠짐) + C 2500
  assert.equal(C.fixedDueBeforeNext({}, st, now), 12500);
});

test("고정지출 남은 금액 = 전체 − 낸 것", () => {
  const st = settingsWith({ fixed: [{ name: "통신비", amount: 50000 }, { name: "영상 구독", amount: 7000 }] });
  assert.equal(C.fixedTotal(st), 57000);
  assert.equal(C.fixedNeed({ "2030-01": [out("2030-01-03", 50000, "통신비")] }, st, day("2030-01-20")), 7000);
});

// ---------- 나눌 돈 ----------
test("마지막으로 나눈 뒤 들어온 정산금·가게 수입만 모아요 (수입 통장 잔액까지만)", () => {
  const st = settingsWith({ lastSplitAt: 1000 });
  const months = { "2030-01": [
    { type: "settle", acct: "inc", amount: 40000, date: "2030-01-05", at: 500 },   // 나누기 전
    { type: "settle", acct: "inc", amount: 30000, date: "2030-01-06", at: 2000 },
    { type: "in", src: "shop", acct: "inc", amount: 3500, date: "2030-01-06", at: 3000 },
    { type: "in", src: "baemin", pending: true, acct: "inc", amount: 9999, date: "2030-01-06", at: 3000 },
  ] };
  assert.equal(C.splitPool(months, st), 33500);
  st.accounts[0].amount = -60000; // 잔액(-60000+73500=13500)까지만
  assert.equal(C.splitPool(months, st), 13500);
  st.accounts[0].amount = -80000; // 잔액이 0보다 적으면 0
  assert.equal(C.splitPool(months, st), 0);
});

test("lastSplitAt이 없으면 '정산 나누기' 이체 중 가장 늦은 시각", () => {
  const months = { "2030-01": [
    { type: "xfer", memo: "정산 나누기 · 용돈", at: 100 }, { type: "xfer", memo: "정산 나누기 · 저축", at: 300 }, { type: "xfer", memo: "그냥", at: 900 },
  ] };
  assert.equal(C.lastSplitAt(months, settingsWith()), 300);
});

// ---------- 나누기 ----------
test("비상금 목표 전: 고정지출 몫을 남기고 40/30/30으로 나눠요", () => {
  const st = settingsWith({ emergencyGoal: 1000000, fixed: [{ name: "X", amount: 20000, day: 9 }] });
  // 2030-01-09(수), 다음 나누는 날 01-10. X(9일) 안 냄 → 20000 남김
  const r = C.computeSplit(100000, { inc: 100000, em: 0 }, {}, st, day("2030-01-09"));
  assert.deepEqual(r, { h: 0, hWait: 0, reserve: 20000, em: 32000, sv: 24000, al: 24000, emDone: false, fixed: 20000 });
});

test("수입 통장에 이미 고정지출만큼 있으면 따로 남기지 않아요", () => {
  const st = settingsWith({ fixed: [{ name: "X", amount: 20000, day: 9 }] });
  const r = C.computeSplit(100000, { inc: 130000 }, {}, st, day("2030-01-09"));
  assert.equal(r.reserve, 0);
});

test("청약은 한 달 금액을 한 번에 먼저 넣고, 모자라면 기다려요", () => {
  const st = settingsWith({ housingMonthly: 20000 });
  assert.equal(C.computeSplit(50000, {}, {}, st, day("2030-01-09")).h, 20000);
  const short = C.computeSplit(15000, {}, {}, st, day("2030-01-09"));
  assert.equal(short.h, 0); assert.equal(short.hWait, 20000);
  const done = { "2030-01": [{ type: "xfer", to: "house", amount: 20000, date: "2030-01-02" }] };
  assert.equal(C.computeSplit(50000, {}, done, st, day("2030-01-09")).h, 0);
});

test("비상금이 목표에 거의 차면 필요한 만큼만 넣고 나머지는 저축으로", () => {
  const st = settingsWith({ emergencyGoal: 100000 });
  const r = C.computeSplit(100000, { em: 95000 }, {}, st, day("2030-01-09"));
  assert.equal(r.em, 5000); assert.equal(r.sv, 30000 + 35000); assert.equal(r.al, 30000);
});

test("비상금 목표를 채운 뒤에는 저축 60 / 용돈 40", () => {
  const st = settingsWith({ emergencyGoal: 100000 });
  const r = C.computeSplit(100000, { em: 100000 }, {}, st, day("2030-01-09"));
  assert.deepEqual([r.emDone, r.em, r.sv, r.al], [true, 0, 60000, 40000]);
});

test("천 원 단위로 내리고 남는 잔돈은 용돈으로", () => {
  const r = C.computeSplit(12345, {}, {}, settingsWith(), day("2030-01-09"));
  assert.deepEqual([r.em, r.sv, r.al], [4000, 3000, 5345]);
});
