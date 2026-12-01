// 청약 자동이체 시험 (가짜 데이터만). 실행: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../ledger-core.js");

const S = (auto = { from: "savings", day: 10 }) => ({
  accounts: [{ id: "inc", amount: 0 }, { id: "sv", amount: 50000 }, { id: "hs", amount: 0 }],
  budget: { roles: { income: "inc", savings: "sv", housing: "hs" }, housingMonthly: 20000, housingAuto: auto, fixed: [], ratiosBefore: { em: 0, sv: 50 }, ratiosAfter: { sv: 50 } },
});
const d = s => new Date(s + "T12:00:00");

test("자동이체 날 전에는 안 적어요", () => {
  const st = { months: {}, settings: S() };
  assert.equal(C.housingAutoXfer(st, d("2030-03-09")), false);
  assert.deepEqual(st.months, {});
});

test("자동이체 날이 지나면 그날 날짜로 저축→청약 이체를 한 번만 적어요", () => {
  const st = { months: {}, settings: S() };
  assert.equal(C.housingAutoXfer(st, d("2030-03-15")), true);
  const e = st.months["2030-03"][0];
  assert.equal(e.type, "xfer"); assert.equal(e.from, "sv"); assert.equal(e.to, "hs"); assert.equal(e.amount, 20000);
  assert.equal(e.date, "2030-03-10"); assert.equal(st.added, true);
  assert.equal(C.housingAutoXfer(st, d("2030-03-20")), false);
  assert.equal(st.months["2030-03"].length, 1);
  assert.equal(C.housingIn(st.months, st.settings, d("2030-03-20")), 20000);
});

test("이번 달 이미 청약으로 이체했거나 체크했으면 안 적어요", () => {
  const st = { months: { "2030-03": [{ id: "x", type: "xfer", date: "2030-03-05", amount: 20000, from: "inc", to: "hs" }] }, settings: S() };
  assert.equal(C.housingAutoXfer(st, d("2030-03-15")), false);
  const s2 = S(); s2.budget.paid = { "2030-03": [C.HOUSING_KEY] };
  assert.equal(C.housingAutoXfer({ months: {}, settings: s2 }, d("2030-03-15")), false);
});

test("자동이체 설정이 없으면 아무것도 안 해요", () => {
  assert.equal(C.housingAutoXfer({ months: {}, settings: S(null) }, d("2030-03-15")), false);
  assert.equal(C.housingVia(S(null)), null);
  assert.equal(C.housingVia(S()), "sv");
});

test("나누기로 자동이체 통장에 미리 보낸 청약 몫은 넣은 걸로 봐요 → 다음 나누기에서 또 안 보내요", () => {
  const months = { "2030-03": [{ id: "p", type: "xfer", date: "2030-03-03", amount: 20000, from: "inc", to: "sv", memo: "정산 나누기 · 청약" }] };
  assert.equal(C.housingIn(months, S(), d("2030-03-06")), 20000);
  const sp = C.computeSplit(100000, { inc: 100000, sv: 50000 }, months, S(), d("2030-03-06"));
  assert.equal(sp.h, 0);
  const sp2 = C.computeSplit(100000, { inc: 100000, sv: 50000 }, {}, S(), d("2030-03-06"));
  assert.equal(sp2.h, 20000);
});

test("자동이체 날 토스 출금 알림(같은 금액)은 이체에 덮여요", () => {
  const st = { months: {}, settings: S() };
  C.housingAutoXfer(st, d("2030-03-10"));
  const at = new Date(2030, 2, 10, 7, 30).getTime();
  assert.equal(C.xferCovered({ amount: 20000, t: at }, "sv", st.months), true);
});

test("나누기로 두 건(청약 몫+저축)을 적고 은행에서는 합쳐서 한 번 보낸 알림도 이체로 알아봐요", () => {
  const t0 = Date.parse("2030-03-03T10:00:00");
  const months = { "2030-03": [
    { id: "a", type: "xfer", date: "2030-03-03", amount: 20000, from: "inc", to: "sv", at: t0, memo: "정산 나누기 · 청약" },
    { id: "b", type: "xfer", date: "2030-03-03", amount: 50000, from: "inc", to: "sv", at: t0 + 1, memo: "정산 나누기 · 저축" },
  ] };
  assert.equal(C.xferCovered({ amount: 70000, t: t0 - 600000 }, "inc", months), true);
  assert.equal(C.xferCovered({ amount: 70000, t: t0 + 3600000 }, "sv", months), true);
  assert.equal(C.xferCovered({ amount: 65000, t: t0 }, "inc", months), false);
});
