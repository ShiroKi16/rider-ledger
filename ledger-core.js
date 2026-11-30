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

  const api = { payoutId, afterBase, acctBalances };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LedgerCore = api;
})(typeof self !== "undefined" ? self : this);
