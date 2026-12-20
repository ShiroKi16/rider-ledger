// 은행 알림 처리 시험 (가짜 알림·가짜 금액만). 실행: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../ledger-core.js");

const t = s => new Date(s).getTime(); // 폰 시간대 기준 시각
const BASE = t("2030-01-10T00:00:00");
const fresh = (extra = {}) => ({
  months: {},
  settings: {
    baseAt: BASE,
    accounts: [{ id: "inc", amount: 0, payout: true }, { id: "pocket", amount: 0 }],
    bankMap: [
      { pkg: "bank.mg", acct: "inc" },
      { pkg: "bank.k", acct: "pocket" },
      { pkg: "viva.republica.toss", acct: "pocket" },
      { app: "무시은행", acct: "" },
    ],
    ...extra,
  },
});
let n = 0;
const note = (pkg, kind, amount, text, when, more = {}) => ({ id: "n" + (++n), pkg, app: pkg, title: "", text, kind, amount, t: t(when), ...more });
const all = st => Object.values(st.months).flat();

// ---------- 알림 읽기 ----------
test("거래 단어가 없거나 혜택·광고 알림은 은행 알림이 아니에요", () => {
  assert.equal(C.isBankTx({ text: "출금 3,000원 잔액 10,000원" }), true);
  assert.equal(C.isBankTx({ text: "○○전자 71,000원 (+2%)" }), false);
  assert.equal(C.isBankTx({ text: "결제 혜택으로 775원 받았어요" }), false);
});

test("잔액·가게 이름·보낸 사람을 알림 글에서 읽어요", () => {
  assert.equal(C.balanceOf("승인 3,500원 가나마트 카드(1234) | 01/10 15:52 출금가능액 79,166원"), 79166);
  assert.equal(C.balanceOf("잔액: 500원"), 500);
  assert.equal(C.balanceOf("입금 3,000원"), null);
  assert.equal(C.merchantOf("승인 3,500원 가나마트 카드(1234) | 01/10"), "가나마트");
  assert.equal(C.merchantOf("출금 19,384원 토스페이 | 생활통장(1234) 잔액 1원"), "토스페이");
  assert.equal(C.payerOf("[입금] 3,000원 1234-56 잔액 9,000원 01/10 19:14 홍길동"), "홍길동");
});

test("카드 승인과 간편결제 출금은 결제, 취소·환불은 아니에요", () => {
  assert.equal(C.isPayment("승인 1,000원"), true);
  assert.equal(C.isPayment("출금 1,000원 카카오페이"), true);
  assert.equal(C.isPayment("출금 1,000원 홍길동"), false);
  assert.equal(C.NOT_CARD.test("승인 취소 1,000원"), true);
});

test("통장 연결 규칙: 구분 단어가 있는 규칙이 먼저, 앱 이름만으로도 맞춰요", () => {
  const s = { bankMap: [{ pkg: "p", acct: "a" }, { pkg: "p", kw: "적금", acct: "b" }, { app: "앱", acct: "c" }] };
  assert.equal(C.ruleFor({ pkg: "p", text: "적금 입금" }, s).acct, "b");
  assert.equal(C.ruleFor({ pkg: "p", text: "입금" }, s).acct, "a");
  assert.equal(C.ruleFor({ pkg: "x", app: "앱", text: "" }, s).acct, "c");
  assert.equal(C.ruleFor({ pkg: "x", app: "?", text: "" }, s), undefined);
});

test("가게 이름으로 분류, 한 번 고친 가게는 기억한 분류", () => {
  assert.equal(C.guessCat("가나편의점", {}), "식비·카페");
  assert.equal(C.guessCat("다라약국", {}), "병원·약");
  assert.equal(C.guessCat("마바상회", {}), "기타");
  assert.equal(C.guessCat("마바상회", { merchantCat: { "마바상회": "장비" } }), "장비");
});

// ---------- 카드 결제 → 지출 ----------
test("카드 승인 알림은 지출로 적고, 잔액 알림으로 통장 잔액을 맞춰요", () => {
  const st = fresh();
  const it = note("bank.k", "out", 3500, "승인 3,500원 가나마트 카드(1234) | 출금가능액 79,166원", "2030-01-10T15:52:00");
  assert.equal(C.processBank(st, [it], [], it.t), true);
  const out = all(st).find(e => e.type === "out");
  assert.deepEqual([out.acct, out.amount, out.cat, out.shop, out.date], ["pocket", 3500, "식비·카페", "가나마트", "2030-01-10"]);
  const bal = all(st).find(e => e.type === "bal");
  assert.deepEqual([bal.acct, bal.value], ["pocket", 79166]);
  assert.ok(st.settings.bankDone.includes(it.id) && st.settings.sugDone.includes(it.id));
  assert.equal(st.added, true);
});

test("같은 알림은 두 번 처리하지 않아요", () => {
  const st = fresh();
  const it = note("bank.k", "out", 3500, "승인 3,500원 가나마트 카드(1234)", "2030-01-10T15:52:00");
  C.processBank(st, [it], [], it.t);
  assert.equal(C.processBank(st, [it], [], it.t), false);
  assert.equal(all(st).filter(e => e.type === "out").length, 1);
});

test("은행이 같은 출금 알림을 3분 안에 두 번 보내도 한 번만 적어요", () => {
  const st = fresh();
  const a = note("bank.mg", "out", 3800, "승인 3,800원 구독 카드(1)", "2030-01-10T09:00:00");
  const b = note("bank.mg", "out", 3800, "승인 3,800원 구독 카드(1)", "2030-01-10T09:01:30");
  C.processBank(st, [a, b], [], b.t);
  assert.equal(all(st).filter(e => e.type === "out").length, 1);
});

test("어느 통장인지 모르는 알림은 건너뛰고 다음에 다시 봐요, 무시 통장은 끝난 걸로", () => {
  const st = fresh();
  const unknown = note("bank.x", "out", 1000, "승인 1,000원 가게", "2030-01-10T09:00:00");
  const ignored = note("x", "out", 1000, "승인 1,000원 가게", "2030-01-10T09:00:00", { app: "무시은행" });
  C.processBank(st, [unknown, ignored], [], ignored.t);
  assert.equal(all(st).length, 0);
  assert.deepEqual(st.settings.bankDone, [ignored.id]);
});

test("잔액을 맞춘 시각보다 앞선 알림은 처리한 걸로만 표시해요", () => {
  const st = fresh();
  const old = note("bank.k", "out", 1000, "승인 1,000원 가게 잔액 5,000원", "2030-01-09T09:00:00");
  C.processBank(st, [old], [], BASE);
  assert.equal(all(st).length, 0);
  assert.ok(st.settings.bankDone.includes(old.id));
});

test("토스 결제 + 연결 통장 출금은 한 번만: 돈이 빠진 통장 기록만 남기고 가게 이름은 옮겨요", () => {
  const st = fresh();
  const bank = note("bank.mg", "out", 7000, "체크 승인 7,000원", "2030-01-10T12:00:00");
  const toss = note("viva.republica.toss", "out", 7000, "결제 7,000원 가나치킨", "2030-01-10T12:01:00");
  C.processBank(st, [bank, toss], [], toss.t);
  const outs = all(st).filter(e => e.type === "out");
  assert.equal(outs.length, 1);
  assert.deepEqual([outs[0].acct, outs[0].shop, outs[0].cat], ["inc", "가나치킨", "식비·카페"]);
});

test("토스 알림이 먼저 와도 연결 통장 알림이 오면 토스 쪽 기록을 지워요", () => {
  const st = fresh();
  const toss = note("viva.republica.toss", "out", 7000, "결제 7,000원 가나치킨", "2030-01-10T12:00:00");
  const bank = note("bank.mg", "out", 7000, "체크 승인 7,000원", "2030-01-10T12:01:00");
  C.processBank(st, [toss], [], toss.t);
  C.processBank(st, [bank], [], bank.t);
  const outs = all(st).filter(e => e.type === "out");
  assert.equal(outs.length, 1);
  assert.deepEqual([outs[0].acct, outs[0].shop], ["inc", "가나치킨"]);
});

test("기타로 분류될 결제가 고정지출과 금액·날짜가 맞으면 그 분류로", () => {
  const st = fresh({ budget: { fixed: [{ name: "영상 구독", amount: 7000, day: 12 }] } });
  const it = note("bank.mg", "out", 7000, "승인 7,000원 카드(1)", "2030-01-11T09:00:00");
  C.processBank(st, [it], [], it.t);
  assert.equal(all(st).find(e => e.type === "out").cat, "구독");
});

// ---------- 정산 입금 ----------
const pendingIn = (src, date, amount, id) => ({ id, type: "in", src, pending: true, acct: "inc", amount, date, at: t(date + "T20:00:00") });

test("배민 정산금이 들어오면 오래된 배달부터 금액이 맞는 만큼 정산 처리해요", () => {
  const st = fresh();
  st.months["2030-01"] = [pendingIn("baemin", "2030-01-10", 30000, "a"), pendingIn("baemin", "2030-01-11", 20000, "b"), pendingIn("baemin", "2030-01-12", 40000, "c")];
  // 처음 정산이라 비율은 기본 96.7%: (30000+20000)×0.967 = 48350
  const it = note("bank.mg", "in", 48350, "[입금] 48,350원 우아한청년들 잔액 48,350원", "2030-01-13T10:00:00");
  C.processBank(st, [it], [], it.t);
  const ins = Object.fromEntries(all(st).filter(e => e.type === "in").map(e => [e.id, e]));
  assert.equal(ins.a.settleId, "s" + it.id); assert.equal(ins.b.pending, false); assert.equal(ins.c.pending, true);
  const s = all(st).find(e => e.type === "settle");
  assert.deepEqual([s.amount, s.acct, s.memo], [48350, "inc", "배민 정산 (우아한청년들) 2건"]);
  assert.deepEqual(st.msgs, [{ type: "settle", who: "우아한청년들", n: 2, amount: 48350 }]);
});

test("이미 같은 금액 정산을 손으로 적었으면 다시 적지 않아요", () => {
  const st = fresh();
  const it = note("bank.mg", "in", 10000, "[입금] 10,000원 우아한청년들", "2030-01-13T10:00:00");
  st.months["2030-01"] = [{ id: "m1", type: "settle", amount: 10000, acct: "inc", date: "2030-01-13", at: it.t - 3600000 }];
  C.processBank(st, [it], [], it.t);
  assert.equal(all(st).filter(e => e.type === "settle").length, 1);
});

test("'쿠팡' 입금은 금액이 맞을 때만 쿠팡이츠 정산 (쇼핑 환불일 수 있어서)", () => {
  const st = fresh();
  st.months["2030-01"] = [pendingIn("coupang", "2030-01-10", 20000, "c1")];
  const refund = note("bank.mg", "in", 5000, "[입금] 5,000원 01/13 10:00 쿠팡", "2030-01-13T10:00:00");
  C.processBank(st, [refund], [], refund.t);
  assert.equal(all(st).filter(e => e.type === "settle").length, 0);
  const pay = note("bank.mg", "in", 19340, "[입금] 19,340원 01/13 11:00 쿠팡", "2030-01-13T11:00:00");
  C.processBank(st, [pay], [], pay.t);
  assert.equal(all(st).find(e => e.id === "c1").settleId, "s" + pay.id);
});

test("가게 배달비로 정한 사람이 보낸 돈은 가게 수입, 같은 날 손으로 적은 게 있으면 그걸 연결", () => {
  const st = fresh({ shopPayers: ["홍길동"] });
  st.months["2030-01"] = [{ id: "h1", type: "in", src: "shop", amount: 3500, acct: "inc", date: "2030-01-12" }];
  const a = note("bank.mg", "in", 3500, "[입금] 3,500원 잔액 1원 01/12 19:14 홍길동", "2030-01-12T19:14:00");
  const b = note("bank.mg", "in", 7000, "[입금] 7,000원 잔액 1원 01/12 20:00 홍길동", "2030-01-12T20:00:00");
  C.processBank(st, [a, b], [], b.t);
  const shop = all(st).filter(e => e.type === "in" && e.src === "shop");
  assert.equal(shop.length, 2);
  assert.equal(shop.find(e => e.id === "h1").bankId, a.id);
  const auto = shop.find(e => e.id === "sh" + b.id);
  assert.deepEqual([auto.amount, auto.memo], [7000, "입금 · 홍길동"]);
});

// ---------- 정산 내역 화면·정리 ----------
test("배민 정산 내역 '지급완료' 기간을 정산 처리하고, 같은 기간은 한 번만", () => {
  const st = fresh();
  st.months["2030-01"] = [pendingIn("baemin", "2030-01-06", 10000, "a"), pendingIn("baemin", "2030-01-08", 10000, "b"), pendingIn("baemin", "2030-01-12", 10000, "c")];
  const now = t("2030-01-14T09:00:00");
  const pays = [{ from: "2030-01-06", to: "2030-01-09", amount: 19000, status: "지급완료" }, { from: "2030-01-10", to: "2030-01-16", amount: 9000, status: "지급예정" }];
  assert.equal(C.processBank(st, [], pays, now), true);
  const s = all(st).find(e => e.type === "settle");
  assert.deepEqual([s.amount, s.acct, s.memo], [19000, "inc", "배민 정산 1/6~1/9 (정산 내역 화면)"]);
  assert.equal(all(st).find(e => e.id === "c").pending, true);
  assert.equal(C.processBank(st, [], pays, now), false);
});

test("정산 내역보다 은행 알림이 먼저 같은 금액을 적었으면 그 입금에 배달만 연결해요", () => {
  const st = fresh();
  const now = t("2030-01-14T09:00:00");
  st.months["2030-01"] = [pendingIn("baemin", "2030-01-06", 10000, "a"), { id: "s9", type: "settle", amount: 9500, acct: "inc", date: "2030-01-13", at: now - 3600000 }];
  C.processBank(st, [], [{ from: "2030-01-06", to: "2030-01-06", amount: 9500, status: "지급완료" }], now);
  assert.equal(all(st).filter(e => e.type === "settle").length, 1);
  assert.equal(all(st).find(e => e.id === "a").settleId, "s9");
});

test("같은 금액 정산이 하루 안에 두 번이고 하나만 배달과 연결돼 있으면 빈 쪽을 지워요", () => {
  const st = fresh();
  st.months["2030-01"] = [
    { id: "x1", type: "settle", amount: 5000, at: 1000 }, { id: "x2", type: "settle", amount: 5000, at: 2000 },
    { id: "d", type: "in", src: "baemin", pending: false, settleId: "x2", amount: 5200 },
  ];
  assert.equal(C.dedupeSettles(st), true);
  assert.deepEqual(all(st).filter(e => e.type === "settle").map(e => e.id), ["x2"]);
});

test("정산 비율: 실제 받은 금액 ÷ 배달료, 수입처마다 따로", () => {
  const months = { "2030-01": [
    { type: "in", src: "baemin", settleId: "s1", amount: 10000 }, { type: "settle", id: "s1", amount: 9400 },
    { type: "in", src: "coupang", settleId: "s2", amount: 10000 }, { type: "settle", id: "s2", amount: 9700 },
  ] };
  const r = C.settleRatios(months);
  assert.equal(r.bySrc.baemin, 0.94); assert.equal(r.bySrc.coupang, 0.97); assert.equal(r.avg, 0.955);
  assert.equal(C.settleRatios({}).avg, 0.967);
});

test("정산 내역 화면을 늦게 열어도 은행으로 이미 들어온 같은 금액 정산에 연결 (두 번 적지 않음)", () => {
  const st = fresh();
  st.months["2030-01"] = [
    pendingIn("baemin", "2030-01-12", 9000, "b1"),
    { id: "s1", type: "settle", date: "2030-01-15", amount: 8500, acct: "inc", at: t("2030-01-15T13:00:00"), auto: true },
  ];
  C.processPayouts(st, [{ from: "2030-01-12", to: "2030-01-12", amount: 8500, status: "지급완료" }], t("2030-01-24T20:00:00"));
  const settles = all(st).filter(e => e.type === "settle");
  assert.equal(settles.length, 1);
  assert.equal(all(st).find(e => e.id === "b1").settleId, "s1");
});
