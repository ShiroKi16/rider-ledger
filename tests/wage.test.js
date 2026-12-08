// 진짜 시급 계산 시험 (가짜 데이터만). 실행: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../ledger-core.js");

const t = s => new Date(s).getTime(); // 이 PC 시간대 기준
const inc = (date, src, amount, extra = {}) => ({ id: date + src + amount, type: "in", date, src, amount, ...extra });

test("기록이 없으면 0", () => {
  const r = C.wageStats({});
  assert.equal(r.days, 0); assert.equal(r.rate, 0); assert.equal(r.byDay.length, 7); assert.equal(r.byHour.length, 24);
});

test("시간이 없는 날·가게 수입은 빼요", () => {
  const r = C.wageStats({ "2030-01": [
    inc("2030-01-07", "baemin", 30000, { hours: 3 }),
    inc("2030-01-08", "baemin", 99999),
    inc("2030-01-07", "shop", 5000, { hours: 1 }),
  ] });
  assert.equal(r.days, 1); assert.equal(r.hours, 3); assert.equal(r.net, 30000); assert.equal(r.rate, 10000);
});

test("같은 날 배민·쿠팡은 긴 시간 하나로, 돈은 합쳐요", () => {
  const r = C.wageStats({ "2030-01": [
    inc("2030-01-07", "baemin", 20000, { hours: 4 }),
    inc("2030-01-07", "coupang", 20000, { hours: 2 }),
  ] });
  assert.equal(r.hours, 4); assert.equal(r.rate, 10000);
  assert.equal(r.byDay[1].days, 1); // 2030-01-07은 월요일
  assert.equal(r.byDay[1].rate, 10000);
});

test("정산 대기는 지난 정산 비율로 줄여서 계산", () => {
  const r = C.wageStats({ "2030-01": [
    inc("2030-01-01", "baemin", 10000, { settleId: "s1" }),
    { id: "s1", type: "settle", date: "2030-01-03", amount: 9000 },
    inc("2030-01-07", "baemin", 10000, { hours: 2, pending: true }),
  ] });
  assert.equal(Math.round(r.rate), 4500);
});

test("운행비(자전거 정비·장비)를 시간당으로 빼요", () => {
  const r = C.wageStats({ "2030-01": [
    inc("2030-01-07", "baemin", 40000, { hours: 4 }),
    { id: "o1", type: "out", date: "2030-01-07", amount: 8000, cat: "자전거 정비" },
    { id: "o2", type: "out", date: "2030-01-07", amount: 5000, cat: "식비·카페" },
  ] });
  assert.equal(r.cost, 8000); assert.equal(r.rateAfterCost, 8000);
});

test("기간(from~to) 밖은 빼요", () => {
  const r = C.wageStats({ "2030-01": [
    inc("2030-01-07", "baemin", 40000, { hours: 4 }),
    inc("2030-01-20", "baemin", 10000, { hours: 4 }),
  ] }, { from: "2030-01-10" });
  assert.equal(r.days, 1); assert.equal(r.rate, 2500);
});

test("시간대: span을 시계 시간마다 나누고 돈은 건수 비율로", () => {
  const r = C.wageStats({ "2030-01": [
    inc("2030-01-07", "baemin", 30000, { hours: 2, slots: { 18: 1, 19: 2 }, span: [t("2030-01-07T18:00:00"), t("2030-01-07T20:00:00")] }),
  ] });
  assert.equal(r.slotDays, 1);
  assert.equal(r.byHour[18].hours, 1); assert.equal(r.byHour[19].hours, 1);
  assert.equal(r.byHour[18].net, 10000); assert.equal(r.byHour[19].net, 20000);
  assert.equal(r.byHour[19].rate, 20000);
});

test("시간대: 운행 시간이 span보다 길면 비율로 늘려요", () => {
  const r = C.wageStats({ "2030-01": [
    inc("2030-01-07", "baemin", 30000, { hours: 3, slots: { 12: 3 }, span: [t("2030-01-07T12:00:00"), t("2030-01-07T14:00:00")] }),
  ] });
  assert.equal(r.byHour[12].hours + r.byHour[13].hours, 3);
});

test("slotsOf: 카운터 기록을 시간대별로 세요", () => {
  const log = [{ s: "b", t: t("2030-01-07T11:10:00") }, { s: "b", t: t("2030-01-07T11:50:00") }, { s: "c", t: t("2030-01-07T12:05:00") }, { s: "b", t: t("2030-01-07T13:00:00") }];
  assert.deepEqual(C.slotsOf(log, "b"), { 11: 2, 13: 1 });
  assert.deepEqual(C.slotsOf(log, "c"), { 12: 1 });
});

test("하루 두 번 나간 날(낮·저녁 따로 퇴근 정리)은 운행 시간을 더해요", () => {
  const at = s => new Date(s).getTime();
  const m = { "2030-01": [
    inc("2030-01-07", "baemin", 5000, { hours: 3.5, at: at("2030-01-07T15:36:00") }),
    inc("2030-01-07", "coupang", 3000, { at: at("2030-01-07T15:36:30") }),
    inc("2030-01-07", "baemin", 4000, { hours: 2.5, at: at("2030-01-07T20:40:00") }),
    inc("2030-01-07", "coupang", 12000, { at: at("2030-01-07T20:41:00") }),
  ] };
  const r = C.wageStats(m);
  assert.equal(r.hours, 6); assert.equal(r.net, 24000); assert.equal(r.rate, 4000);
  assert.deepEqual(C.dayHours(m), { "2030-01-07": 6 });
});

test("같은 퇴근 정리에서 배민·쿠팡 둘 다 시간이 있으면 긴 쪽 하나, 저장 시각 없는 옛 기록도 한 근무", () => {
  const at = s => new Date(s).getTime();
  assert.equal(C.wageStats({ "2030-01": [
    inc("2030-01-07", "baemin", 5000, { hours: 4, at: at("2030-01-07T21:00:00") }),
    inc("2030-01-07", "coupang", 5000, { hours: 3, at: at("2030-01-07T21:01:00") }),
  ] }).hours, 4);
  assert.equal(C.wageStats({ "2030-01": [
    inc("2030-01-07", "baemin", 5000, { hours: 4 }),
    inc("2030-01-07", "coupang", 5000, { hours: 3 }),
  ] }).hours, 4);
});
