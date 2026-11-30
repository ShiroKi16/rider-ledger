// 라이더 가계부 계산 로직 (화면 코드 없이 돌아가요)
// index.html이 window.LedgerCore로 쓰고, tests/는 node로 같은 파일을 불러 시험해요.
// 여기 함수는 months·settings를 인자로만 받고, 화면이나 저장소를 건드리지 않아요.
(function (root) {
  "use strict";

  /** 수입이 들어오는 통장 id (payout 표시가 없으면 첫 통장) */
  function payoutId(settings) {
    const a = (settings && settings.accounts) || [];
    const p = a.find(x => x.payout) || a[0];
    return p ? p.id : "";
  }

  /** 이 기록이 기준 잔액(직접 맞춘 금액) 뒤에 생긴 건지 */
  function afterBase(e, settings) {
    // 잔액을 맞춘 날보다 앞 날짜의 기록은, 나중에 적었더라도 이미 그 잔액에 들어가 있어요
    // (잔액을 맞춘 뒤 이틀 전 기록을 적었더니 한 번 더 빠진 적이 있어요)
    if (settings.baseDate && e.date && e.date < settings.baseDate) return false;
    if (e.at && settings.baseAt) return e.at > settings.baseAt;
    return settings.baseDate ? e.date > settings.baseDate : true;
  }

  /** 통장별 지금 예상 잔액 {통장id: 금액} */
  function acctBalances(months, settings) {
    const accts = settings.accounts || [];
    const now = {}; accts.forEach(x => now[x.id] = x.amount || 0);
    const fallback = payoutId(settings);
    const add = (id, v) => { const k = id in now ? id : fallback; if (k in now) now[k] += v; };
    // 시간 순서대로 더하고 빼요. 은행 알림으로 받은 잔액(bal)은 그 순간의 잔액으로 맞춰요.
    const when = e => e.at || (Date.parse(e.date + "T12:00:00") || 0);
    const evs = [];
    Object.values(months || {}).forEach(list => list.forEach(e => { if (afterBase(e, settings)) evs.push(e); }));
    evs.sort((a, b) => (when(a) - when(b)) || ((a.type === "bal") - (b.type === "bal")));
    evs.forEach(e => {
      if (e.type === "bal") { if (e.acct in now) now[e.acct] = e.value; return; }
      if (e.type === "in") {
        if (e.src !== "shop" && "pending" in e) return; // 배민·쿠팡 수입은 정산 기록으로 들어옴
        add(e.acct, e.amount); // 처음부터 받은 금액으로 적은 기록 (가게·현금)
      }
      else if (e.type === "settle") add(e.acct, e.amount);
      else if (e.type === "out") add(e.acct, -e.amount);
      else if (e.type === "xfer") { if (e.from in now) now[e.from] -= e.amount; if (e.to in now) now[e.to] += e.amount; }
    });
    return now;
  }

  // ---------- 돈 나누기 ----------
  // now(Date)를 인자로 받아요: 화면에서는 new Date(), 테스트에서는 정한 날짜.
  const pad = n => String(n).padStart(2, "0");
  const ymd = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const curMonth = now => ymd(now).slice(0, 7);
  const monthList = (months, now) => (months || {})[curMonth(now)] || [];
  const floor1k = v => Math.max(0, Math.floor(v / 1000) * 1000);
  const BG = settings => settings.budget || {};

  /** 고정지출 이름으로 지출 분류 추측 */
  function fixedCat(name) {
    if (/통신|휴대폰|핸드폰|폰/.test(name)) return "통신비";
    if (/보험|렌트|리스|할부/.test(name)) return "보험·렌트";
    if (/케어\s*플러스|보증/.test(name)) return "보험·렌트";
    if (/구독|넷플|유튜브|멤버십|프라임/.test(name)) return "구독";
    if (/부모님|엄마|아빠|생활비/.test(name)) return "부모님께";
    return "";
  }
  /** 이번 달 "냈어요" 체크 목록 */
  const paidChecks = (settings, now) => ((BG(settings).paid || {})[curMonth(now)]) || [];

  /** 고정지출마다 이번 달에 냈는지: 직접 체크했거나, 맞는 지출 기록이 있으면 낸 걸로 봐요 */
  function fixedStatus(months, settings, now) {
    const outs = monthList(months, now).filter(e => e.type === "out");
    const checks = paidChecks(settings, now);
    const used = new Set(); // 지출 하나가 두 항목에 겹쳐 쓰이지 않게
    return (BG(settings).fixed || []).map(f => {
      const manual = checks.includes(f.name);
      let auto = false;
      const cat = fixedCat(f.name);
      if (!manual) {
        // 분류가 같고 금액도 비슷한(±15%) 지출만 그 항목을 낸 걸로 봐요
        const near = e => !f.amount || Math.abs(e.amount - f.amount) <= f.amount * 0.15;
        // 분류가 달라도 금액이 똑같고 결제일 앞뒤 이틀 안이면 그 항목이에요 (결제일보다 하루 먼저 빠져나가는 경우)
        const sameDay = e => f.day && f.amount && e.amount === f.amount && Math.abs(Number(e.date.slice(8)) - f.day) <= 2;
        const hit = outs.find(e => !used.has(e.id) && ((cat && e.cat === cat && near(e)) || sameDay(e)));
        if (hit) { used.add(hit.id); auto = true; }
      }
      return { ...f, paid: manual || auto, manual, auto };
    });
  }
  const fixedTotal = settings => (BG(settings).fixed || []).reduce((a, f) => a + (f.amount || 0), 0);
  const fixedPaid = (months, settings, now) => fixedStatus(months, settings, now).filter(f => f.paid).reduce((a, f) => a + (f.amount || 0), 0);
  const fixedNeed = (months, settings, now) => Math.max(0, fixedTotal(settings) - fixedPaid(months, settings, now));
  /** 이번 달 그 통장으로 이체한 합계 */
  const xferTo = (months, id, now) => monthList(months, now).filter(e => e.type === "xfer" && e.to === id).reduce((a, e) => a + e.amount, 0);
  // 청약: 이번 달 이체로 넣었거나, "넣었어요"를 체크했으면 넣은 걸로 봐요 (자동이체로 이미 빠져나간 경우)
  const HOUSING_KEY = "__청약";
  const housingIn = (months, settings, now) => paidChecks(settings, now).includes(HOUSING_KEY)
    ? (BG(settings).housingMonthly || 0) : xferTo(months, (BG(settings).roles || {}).housing, now);

  // 나누는 날: budget.splitWeekday = 0(일)~6(토)이면 매주, 없으면 매달 splitDays(기본 9·19일)
  const splitDays = settings => ((BG(settings).splitDays || []).filter(d => d >= 1 && d <= 28).length ? BG(settings).splitDays : [9, 19]).slice().sort((a, c) => a - c);
  const splitWeekday = settings => { const w = BG(settings).splitWeekday; return Number.isInteger(w) && w >= 0 && w <= 6 ? w : null; };
  /** 직전 나누는 날(오늘 포함)과 다음 나누는 날 */
  function splitSchedule(settings, now) {
    const t = ymd(now), ds = [];
    const w = splitWeekday(settings);
    if (w !== null) {
      const back = (now.getDay() - w + 7) % 7;
      for (let k = -1; k <= 2; k++) ds.push(ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back + 7 * k)));
    }
    else for (let k = -1; k <= 2; k++) splitDays(settings).forEach(d => ds.push(ymd(new Date(now.getFullYear(), now.getMonth() + k, d))));
    ds.sort();
    return { prev: ds.filter(d => d <= t).pop(), next: ds.find(d => d > t) };
  }
  /** 마지막으로 나눈 때 (기록이 없으면 정산 나누기 이체 기록에서 찾아요) */
  function lastSplitAt(months, settings) {
    if (BG(settings).lastSplitAt) return BG(settings).lastSplitAt;
    let t = 0;
    Object.values(months || {}).forEach(l => l.forEach(e => { if (e.type === "xfer" && (e.memo || "").startsWith("정산 나누기")) t = Math.max(t, e.at || 0); }));
    return t;
  }
  /** 마지막으로 나눈 뒤 수입 통장에 들어온 돈: 정산금 + 가게 배달비 + 입금액으로 적은 수입 (수입 통장 잔액까지만) */
  function splitPool(months, settings) {
    const since = lastSplitAt(months, settings);
    let s = 0;
    Object.values(months || {}).forEach(l => l.forEach(e => {
      const dep = e.type === "settle" || (e.type === "in" && (e.src === "shop" || (!e.pending && !e.settleId)));
      if (dep && (e.at || Date.parse(e.date)) > since) s += e.amount;
    }));
    return Math.max(0, Math.min(s, Math.round(acctBalances(months, settings)[(BG(settings).roles || {}).income] || 0)));
  }
  /** 다음 나누는 날까지 빠져나갈 고정지출 중 아직 안 낸 것 (밀린 것 포함, 결제일 안 적은 건 절반만) */
  function fixedDueBeforeNext(months, settings, now) {
    const next = splitSchedule(settings, now).next, cm = curMonth(now);
    let s = 0;
    fixedStatus(months, settings, now).forEach(f => {
      if (!f.day) { if (!f.paid) s += Math.ceil((f.amount || 0) / 2); return; }
      if (!f.paid && cm + "-" + pad(f.day) <= next) s += f.amount || 0;
      if (next.slice(0, 7) > cm && next.slice(0, 7) + "-" + pad(f.day) <= next) s += f.amount || 0; // 다음 달 결제분
    });
    return s;
  }
  /** 정산금 A를 어떻게 나눌지 계산 (정산금은 이미 수입 통장에 들어왔다고 봐요). bals = 통장별 잔액 */
  function computeSplit(A, bals, months, settings, now) {
    const b = BG(settings), r = b.roles || {}, fixed = fixedNeed(months, settings, now);
    let left = A;
    // 1) 청약: 이번 달 아직 안 넣었으면 먼저. 한 달 금액을 한 번에 넣어요
    //    (청약은 한 번에 2만 원 이상만 넣을 수 있어서 쪼개 넣으면 안 들어가요)
    const hNeed = Math.max(0, (b.housingMonthly || 0) - housingIn(months, settings, now));
    const h = hNeed && hNeed <= left ? hNeed : 0;
    left -= h;
    // 2) 고정지출 몫: 다음 나누는 날까지 빠져나갈 고정지출만큼 수입 통장에 남겨요 (이미 충분하면 안 남겨요)
    const incBefore = Math.max(0, (bals[r.income] || 0) - A); // 나누기 전 수입 통장 잔액
    const reserve = Math.min(left, Math.max(0, fixedDueBeforeNext(months, settings, now) - incBefore));
    left -= reserve;
    // 3) 나머지를 비율대로: 비상금을 다 채우기 전과 후가 달라요
    const emBal = bals[r.emergency] || 0, goal = b.emergencyGoal || 0;
    const emDone = goal > 0 && emBal >= goal;
    const ra = emDone ? { em: 0, ...b.ratiosAfter } : b.ratiosBefore;
    let em = floor1k(left * (ra.em || 0) / 100);
    let sv = floor1k(left * (ra.sv || 0) / 100);
    if (goal > 0 && em > goal - emBal) { const need = Math.ceil((goal - emBal) / 1000) * 1000; sv += em - need; em = need; }
    const al = left - em - sv;
    return { h, hWait: hNeed && !h ? hNeed : 0, reserve, em, sv, al, emDone, fixed };
  }

  const api = {
    payoutId, afterBase, acctBalances,
    fixedCat, fixedStatus, fixedTotal, fixedPaid, fixedNeed, xferTo, housingIn, HOUSING_KEY,
    splitDays, splitWeekday, splitSchedule, lastSplitAt, splitPool, fixedDueBeforeNext, computeSplit,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LedgerCore = api;
})(typeof self !== "undefined" ? self : this);
