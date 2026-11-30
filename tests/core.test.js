// 계산 로직 시험 (가짜 데이터만). 실행: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../ledger-core.js");

const T0 = Date.parse("2030-01-10T09:00:00+09:00");
const H = 3600_000;
const base = (extra = {}) => ({
  baseAt: T0, baseDate: "2030-01-10",
  accounts: [
    { id: "inc", name: "수입통장", amount: 100000, payout: true },
    { id: "pocket", name: "용돈통장", amount: 20000 },
    { id: "save", name: "저축통장", amount: 50000 },
  ],
  ...extra,
});
const at = h => T0 + h * H;
const bal = (months, s = base()) => C.acctBalances(months, s);

test("기록이 없으면 기준 잔액 그대로", () => {
  assert.deepEqual(bal({}), { inc: 100000, pocket: 20000, save: 50000 });
});

test("지출은 그 통장에서 빠져요", () => {
  const m = { "2030-01": [{ type: "out", acct: "pocket", amount: 3000, date: "2030-01-10", at: at(1) }] };
  assert.equal(bal(m).pocket, 17000);
});

test("이체는 보낸 통장에서 빼고 받은 통장에 더해요", () => {
  const m = { "2030-01": [{ type: "xfer", from: "inc", to: "save", amount: 10000, date: "2030-01-10", at: at(1) }] };
  const r = bal(m);
  assert.equal(r.inc, 90000); assert.equal(r.save, 60000);
});

test("정산 입금은 그 통장에 더해요", () => {
  const m = { "2030-01": [{ type: "settle", acct: "inc", amount: 45000, date: "2030-01-11", at: at(30) }] };
  assert.equal(bal(m).inc, 145000);
});

test("정산 대기 중인 배달 수입은 잔액에 안 들어가요 (정산 기록으로 들어옴)", () => {
  const m = { "2030-01": [
    { type: "in", src: "baemin", pending: true, acct: "inc", amount: 30000, date: "2030-01-10", at: at(2) },
    { type: "in", src: "coupang", pending: false, settleId: "s1", acct: "inc", amount: 20000, date: "2030-01-10", at: at(2) },
  ] };
  assert.equal(bal(m).inc, 100000);
});

test("가게 수입과 손으로 받은 수입은 금액 그대로 더해요", () => {
  const m = { "2030-01": [
    { type: "in", src: "shop", acct: "inc", amount: 3500, date: "2030-01-10", at: at(1) },
    { type: "in", src: "coupang", acct: "pocket", amount: 5000, date: "2030-01-10", at: at(2) },
  ] };
  const r = bal(m);
  assert.equal(r.inc, 103500); assert.equal(r.pocket, 25000);
});

test("기준 시각보다 앞선 기록은 이미 기준 잔액에 들어 있어서 빼지 않아요", () => {
  const m = { "2030-01": [{ type: "out", acct: "pocket", amount: 3000, date: "2030-01-10", at: at(-1) }] };
  assert.equal(bal(m).pocket, 20000);
});

test("기준 날짜보다 앞 날짜 기록은 나중에 적었어도 빼지 않아요", () => {
  const m = { "2030-01": [{ type: "out", acct: "pocket", amount: 3000, date: "2030-01-08", at: at(5) }] };
  assert.equal(bal(m).pocket, 20000);
});

test("은행 잔액 알림(bal)은 그 순간 잔액으로 맞추고, 그 뒤 기록만 더해요", () => {
  const m = { "2030-01": [
    { type: "out", acct: "inc", amount: 1000, date: "2030-01-10", at: at(1) },
    { type: "bal", acct: "inc", value: 80000, date: "2030-01-10", at: at(2) },
    { type: "out", acct: "inc", amount: 500, date: "2030-01-10", at: at(3) },
  ] };
  assert.equal(bal(m).inc, 79500);
});

test("같은 시각이면 잔액 알림을 마지막에 적용해요", () => {
  const m = { "2030-01": [
    { type: "bal", acct: "inc", value: 70000, date: "2030-01-10", at: at(2) },
    { type: "out", acct: "inc", amount: 1000, date: "2030-01-10", at: at(2) },
  ] };
  assert.equal(bal(m).inc, 70000);
});

test("통장을 모르는 기록은 수입 통장으로 처리해요", () => {
  const m = { "2030-01": [{ type: "out", acct: "deleted", amount: 2000, date: "2030-01-10", at: at(1) }] };
  assert.equal(bal(m).inc, 98000);
});

test("시각이 없는 기록은 그날 정오로 보고 순서를 정해요", () => {
  const m = { "2030-01": [
    { type: "bal", acct: "pocket", value: 10000, date: "2030-01-11", at: Date.parse("2030-01-11T09:00:00") },
    { type: "out", acct: "pocket", amount: 1000, date: "2030-01-11" },
  ] };
  assert.equal(bal(m).pocket, 9000);
});

test("여러 달에 걸친 기록도 시간 순서대로 계산해요", () => {
  const m = {
    "2030-02": [{ type: "out", acct: "save", amount: 5000, date: "2030-02-01", at: at(24 * 22) }],
    "2030-01": [{ type: "xfer", from: "inc", to: "save", amount: 10000, date: "2030-01-20", at: at(24 * 10) }],
  };
  assert.equal(bal(m).save, 55000);
});

test("payoutId: payout 표시가 없으면 첫 통장, 통장이 없으면 빈 값", () => {
  assert.equal(C.payoutId(base()), "inc");
  assert.equal(C.payoutId({ accounts: [{ id: "x" }, { id: "y" }] }), "x");
  assert.equal(C.payoutId({}), "");
});

test("afterBase: 기준이 없으면 모든 기록이 반영돼요", () => {
  assert.equal(C.afterBase({ date: "2000-01-01" }, {}), true);
});
