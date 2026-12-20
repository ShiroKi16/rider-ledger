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
  // 청약 자동이체: budget.housingAuto = {from: "savings" 같은 역할, day: 10} → 매달 그날 그 통장에서 청약 통장으로 빠져나가요
  const housingVia = settings => {
    const b = BG(settings), a = b.housingAuto, id = a && (b.roles || {})[a.from];
    return id && a.day >= 1 && a.day <= 28 && id !== (b.roles || {}).housing ? id : null;
  };
  const housingIn = (months, settings, now) => {
    if (paidChecks(settings, now).includes(HOUSING_KEY)) return BG(settings).housingMonthly || 0;
    const via = housingVia(settings);
    // 자동이체 통장으로 미리 보낸 청약 몫도 넣은 걸로 봐요
    const pre = via ? monthList(months, now).filter(e => e.type === "xfer" && e.to === via && e.memo === "정산 나누기 · 청약").reduce((a, e) => a + e.amount, 0) : 0;
    return xferTo(months, (BG(settings).roles || {}).housing, now) + pre;
  };
  /** 자동이체 날이 지났는데 이번 달 청약 이체 기록이 없으면 그날 날짜로 적어요. 바뀌면 true */
  function housingAutoXfer(st, now) {
    const D = now instanceof Date ? now : new Date(now), b = BG(st.settings), via = housingVia(st.settings);
    const to = (b.roles || {}).housing, amt = b.housingMonthly || 0;
    if (!via || !to || !amt || D.getDate() < b.housingAuto.day) return false;
    const m = curMonth(D), id = "hs" + m;
    if ((st.months[m] || []).some(e => e.id === id) || paidChecks(st.settings, D).includes(HOUSING_KEY) || xferTo(st.months, to, D) >= amt) return false;
    const day = b.housingAuto.day;
    st.months = { ...st.months, [m]: [...(st.months[m] || []), { id, type: "xfer", date: m + "-" + pad(day), amount: amt, from: via, to,
      at: new Date(D.getFullYear(), D.getMonth(), day).getTime(), memo: "청약 자동이체", auto: true }] };
    st.added = true;
    return true;
  }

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

  // ---------- 정산 비율 ----------
  const srcOf = e => e.src === "shop" || e.src === "coupang" ? e.src : "baemin";
  /** 정산마다, 수입처마다 실제로 들어온 비율 (세금·보험료 뗀 비율) */
  function settleRatios(months) {
    const gross = {}, srcOfSid = {};
    Object.values(months || {}).forEach(l => l.forEach(e => { if (e.type === "in" && e.settleId) { gross[e.settleId] = (gross[e.settleId] || 0) + e.amount; srcOfSid[e.settleId] = srcOf(e); } }));
    const bySid = {}, by = {}; let g = 0, a = 0;
    Object.values(months || {}).forEach(l => l.forEach(e => {
      if (e.type === "settle" && gross[e.id]) {
        bySid[e.id] = Math.min(1, e.amount / gross[e.id]); g += gross[e.id]; a += e.amount;
        const s = by[srcOfSid[e.id]] || (by[srcOfSid[e.id]] = { g: 0, a: 0 }); s.g += gross[e.id]; s.a += e.amount;
      }
    }));
    const avg = g > 0 ? Math.min(1, a / g) : 0.967;
    // 수입처마다 떼는 비율이 달라요. 아직 정산을 한 번도 안 받은 수입처는 전체 평균으로 추정해요.
    const bySrc = {}; for (const k in by) bySrc[k] = Math.min(1, by[k].a / by[k].g);
    return { bySid, avg, bySrc };
  }
  const netRatio = (months, s) => { const r = settleRatios(months); return (s && r.bySrc[s]) || r.avg; };
  /** 수입 기록 한 건이 실제로 통장에 들어오는(올) 금액. est = 아직 정산 전이라 추정인지 */
  function netOf(e, sr) {
    if (e.src === "shop") return { v: e.amount, est: false };
    if (e.settleId && sr.bySid[e.settleId]) return { v: e.amount * sr.bySid[e.settleId], est: false };
    if (e.pending) return { v: e.amount * (sr.bySrc[srcOf(e)] || sr.avg), est: true };
    return { v: e.amount, est: false }; // 처음부터 입금액으로 적은 기록
  }
  /** 정산 대기 중인 수입 (날짜 순) */
  function pendingList(months, src) {
    const out = [];
    Object.values(months || {}).forEach(l => l.forEach(e => { if (e.type === "in" && e.pending && (!src || srcOf(e) === src)) out.push(e); }));
    return out.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  }

  // ---------- 진짜 시급 ----------
  const WORK_CATS = ["자전거 정비", "장비"];
  /** 배달 기록으로 요일·시간대별 시급 (실제로 받는 돈 ÷ 일한 시간).
   *  시간은 그날 배민·쿠팡 기록 중 긴 쪽(같은 근무). 시간대는 카운터로 저장한 기록의 slots {시: 건수}·span [시작ms, 끝ms]으로.
   *  opts.from / opts.to: "YYYY-MM-DD" (포함) */
  function wageStats(months, opts = {}) {
    const sr = settleRatios(months), from = opts.from || "", to = opts.to || "9999";
    const days = {};
    let cost = 0;
    Object.values(months || {}).forEach(l => l.forEach(e => {
      if (!e.date || e.date < from || e.date > to) return;
      if (e.type === "out" && WORK_CATS.includes(e.cat)) { cost += e.amount; return; }
      if (e.type !== "in" || e.src === "shop") return;
      (days[e.date] || (days[e.date] = [])).push(e);
    }));
    const worked = Object.keys(days).sort().map(date => {
      const ss = sessionsOf(days[date]).map(s => ({ ...s, net: s.list.reduce((a, e) => a + netOf(e, sr).v, 0) }));
      return { date, ss, hours: ss.reduce((a, s) => a + s.hours, 0), net: ss.reduce((a, s) => a + s.net, 0), cnt: ss.reduce((a, s) => a + s.cnt, 0) };
    }).filter(d => d.hours > 0);
    const byDay = [0, 1, 2, 3, 4, 5, 6].map(w => ({ w, days: 0, hours: 0, net: 0, cnt: 0 }));
    const byHour = Array.from({ length: 24 }, (_, h) => ({ h, hours: 0, net: 0, cnt: 0 }));
    let hours = 0, net = 0, cnt = 0, slotDays = 0;
    worked.forEach(d => {
      const [y, m, dd] = d.date.split("-").map(Number), w = byDay[new Date(y, m - 1, dd).getDay()];
      w.days++; w.hours += d.hours; w.net += d.net; w.cnt += d.cnt;
      hours += d.hours; net += d.net; cnt += d.cnt;
      let slotted = false;
      d.ss.forEach(s => {
        const sc = Object.values(s.slots).reduce((a, v) => a + v, 0);
        if (!sc || !s.span || !s.hours) return;
        slotted = true;
        // 일한 시간을 시계 시간대마다 나눠요 (span이 운행 시간보다 짧으면 비율로 늘려요)
        const spanH = (s.span[1] - s.span[0]) / 3600000, k = spanH > 0 ? s.hours / spanH : 1;
        for (let t = s.span[0]; t < s.span[1];) {
          const dt = new Date(t), next = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), dt.getHours() + 1).getTime();
          const end = Math.min(next, s.span[1]);
          byHour[dt.getHours()].hours += (end - t) / 3600000 * k;
          t = end;
        }
        for (const h in s.slots) { const b = byHour[Number(h)]; if (!b) continue; b.net += s.net * s.slots[h] / sc; b.cnt += s.slots[h]; }
      });
      if (slotted) slotDays++;
    });
    const rate = o => o.hours > 0 ? o.net / o.hours : 0;
    byDay.forEach(o => o.rate = rate(o)); byHour.forEach(o => o.rate = rate(o));
    return { days: worked.length, hours, net, cnt, cost, rate: hours ? net / hours : 0, rateAfterCost: hours ? (net - cost) / hours : 0, byDay, byHour, slotDays };
  }
  /** 하루 수입 기록(가게 제외)을 근무 단위로 묶어요: 퇴근 정리로 15분 안에 저장한 배민·쿠팡은 같은 근무라 시간은 긴 쪽 하나,
   *  낮·저녁처럼 따로 정리한 근무는 시간을 더해요 (2026-12-09). 저장 시각(at)이 없는 옛 기록은 한 근무로 봐요. */
  function sessionsOf(list) {
    const ss = [];
    list.slice().sort((a, b) => (a.at || 0) - (b.at || 0)).forEach(e => {
      let s = ss[ss.length - 1];
      if (!s || !(e.at && s.last && e.at - s.last <= 900000)) {
        if (!(s && !e.at && !s.last)) { s = { list: [], hours: 0, cnt: 0, slots: {}, span: null, last: 0 }; ss.push(s); }
      }
      s.list.push(e); s.last = e.at || 0;
      s.hours = Math.max(s.hours, e.hours || 0); s.cnt += e.count || 0;
      if (e.slots) for (const h in e.slots) s.slots[h] = (s.slots[h] || 0) + e.slots[h];
      if (Array.isArray(e.span) && e.span[1] > e.span[0]) s.span = s.span ? [Math.min(s.span[0], e.span[0]), Math.max(s.span[1], e.span[1])] : [e.span[0], e.span[1]];
    });
    // 시간이 적힌 근무가 하나도 없는 묶음(시간 없이 저장한 쿠팡만 따로 등)은 앞 근무에 붙여요
    return ss.reduce((out, s) => { if (!s.hours && out.length) { const p = out[out.length - 1]; p.list.push(...s.list); p.cnt += s.cnt; for (const h in s.slots) p.slots[h] = (p.slots[h] || 0) + s.slots[h]; } else out.push(s); return out; }, []);
  }
  /** 날짜별 운행 시간 (근무별로 더한 값) */
  function dayHours(months) {
    const days = {}, out = {};
    Object.values(months || {}).forEach(l => l.forEach(e => { if (e.type === "in" && e.src !== "shop") (days[e.date] || (days[e.date] = [])).push(e); }));
    for (const d in days) { const h = sessionsOf(days[d]).reduce((a, s) => a + s.hours, 0); if (h > 0) out[d] = h; }
    return out;
  }
  /** 카운터 기록(log: [{s, t}])에서 한 수입처의 시간대별 건수 */
  function slotsOf(log, code) {
    const out = {};
    (log || []).forEach(x => { if (x.s === code && x.t) { const h = new Date(x.t).getHours(); out[h] = (out[h] || 0) + 1; } });
    return out;
  }

  // ---------- 은행 알림 ----------
  // 알림 it = {id, pkg, app, title, text, amount, kind: "in"|"out", t(ms), balance?}
  // 상태 st = {months, settings}: 아래 함수들이 고치고, 화면 쪽이 저장해요.
  //   st.added = 기록을 새로 적었는지, st.msgs = 화면에 알릴 정산 소식 [{type, ...}]
  const CATS = ["식비·카페", "교통", "병원·약", "자전거 정비", "보험·렌트", "장비", "통신비", "구독", "부모님께", "쇼핑·여가", "게임", "기타"];
  // 거래 단어가 없는 알림(증권 뉴스·광고 "○○전자 ○○원" 등)은 은행 알림으로 보지 않아요
  const TX_WORD = /입금|출금|승인|결제|이체|잔액|출금가능액|환불|송금|받았|보냈/;
  // 포인트·캐시백·이벤트 알림("결제 혜택으로 775원 받았어요")도 거래가 아니에요
  const NOISE = /포인트|적립|혜택|캐시백|이벤트|쿠폰|리워드|광고/;
  const isBankTx = it => { const s = (it.title || "") + " " + (it.text || ""); return TX_WORD.test(s) && !NOISE.test(s); };
  const txtOf = it => (it.title || "") + " " + (it.text || "");
  const DAY = 86400000;
  const sugDoneHas = (settings, id) => (settings.sugDone || []).includes(id);
  const addSugDone = (st, id) => { st.settings = { ...st.settings, sugDone: [...(st.settings.sugDone || []), id].slice(-400) }; };

  /** 이미 내 통장 이체로 적은 거래인지 (반대쪽 통장 알림: 같은 금액, 10분 안. 돈 나누기 이체는 하루) */
  function xferCovered(it, acct, months) {
    return Object.values(months || {}).some(l => l.some(e => e.type === "xfer" && e.amount === it.amount &&
      (e.from === acct || e.to === acct) &&
      Math.abs((e.at || 0) - it.t) < (/^(정산 나누기|청약 자동이체)/.test(e.memo || "") ? DAY : 600000))) ||
      // 나누기로 같은 두 통장 사이에 여러 건을 적었는데 은행에서는 한 번에 보낸 경우 (예: 청약 몫 + 저축)
      Object.values(Object.values(months || {}).flat().filter(e => e.type === "xfer" && (e.from === acct || e.to === acct) &&
        (e.memo || "").startsWith("정산 나누기") && Math.abs((e.at || 0) - it.t) < DAY)
        .reduce((g, e) => { const k = e.from + ">" + e.to; g[k] = (g[k] || 0) + e.amount; return g; }, {})).includes(it.amount);
  }
  /** 같은 통장·같은 금액의 지출이 3분 안에 이미 적혀 있는지 (은행이 한 출금에 알림을 두 번 보낼 때가 있어요) */
  function sameOutRecorded(it, acct, months) {
    return it.kind === "out" && Object.values(months || {}).some(l => l.some(e => e.type === "out" && e.acct === acct &&
      e.amount === it.amount && e.id !== "o" + it.id && Math.abs((e.at || 0) - it.t) < 180000));
  }
  /**
   * 토스로 결제·송금했는데 돈은 연결된 다른 통장에서 빠져나간 경우: 토스 알림과 그 통장 알림이
   * 같은 금액으로 1~2분 안에 둘 다 와요. 다른 통장의 같은 금액 자동 지출이 3분 안에 있으면 그 기록을 돌려줘요.
   */
  const isTossApp = pkg => /viva\.republica\.toss/.test(pkg || "");
  function crossOut(it, acct, months) {
    for (const l of Object.values(months || {})) for (const e of l)
      if (e.type === "out" && e.auto && e.acct !== acct && e.amount === it.amount && Math.abs((e.at || 0) - it.t) < 180000) return e;
    return null;
  }
  /** settings.bankMap = [{pkg|app, kw, acct}]: 이 앱의 알림(+구분 단어)은 이 통장. acct ""이면 무시 */
  function ruleFor(it, settings) {
    const txt = txtOf(it);
    // 패키지 이름을 모를 때(PC에서 미리 연결)는 앱 이름으로도 맞춰요
    const rs = (settings.bankMap || []).filter(r => (r.pkg ? r.pkg === it.pkg : !!r.app && r.app === it.app) && (!r.kw || txt.includes(r.kw)));
    return rs.sort((a, b) => (b.kw ? 1 : 0) - (a.kw ? 1 : 0))[0];
  }
  // 카드 알림 예: "승인 3,500원 ○○마트 카드(1234) | 01/01 15:52 출금가능액 79,166원"
  const CARD_PAY = /승인|결제/;
  // "출금 19,384원 토스페이 | 생활통장(1234) 잔액 43,257원"처럼 간편결제로 빠져나간 건 결제로 봐요
  const PAY_OUT = /토스페이|카카오페이|네이버페이|페이코|PAYCO|스마일페이|SSG\s*PAY|쿠페이|쿠팡페이|삼성페이|애플페이/;
  const isPayment = txt => CARD_PAY.test(txt) || (/출금/.test(txt) && PAY_OUT.test(txt));
  const NOT_CARD = /승인\s*취소|결제\s*취소|환불/;
  function balanceOf(txt) {
    const m = txt.match(/(?:잔액|출금가능액|출금\s*가능\s*금액|이용가능금액|잔고)\s*:?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,9})\s*원/);
    return m ? Number(m[1].replace(/,/g, "")) : null;
  }
  /** 알림에서 가게 이름 뽑기: "승인 3,500원 <가게> 카드(…)" */
  function merchantOf(txt) {
    const m = txt.match(/(?:승인|결제|출금)\s*[0-9,]+\s*원\s*(.+?)\s*(?:카드\s*\(|\||출금가능액|잔액|$)/);
    return m ? m[1].replace(/\s*(일시불|체크|할부.*)$/, "").trim().slice(0, 30) : "";
  }
  /** 알림 끝에 붙는 보낸 사람 이름: "… 10/04 19:14 <보낸 사람>" */
  function payerOf(txt) {
    const m = (txt || "").trim().match(/\d{1,2}:\d{2}\s+([^\s\d|]{2,12})\s*$/);
    return m ? m[1] : "";
  }
  /** 가게 이름으로 분류 추측: 한 번 고쳐준 가게는 그대로 기억해요 (settings.merchantCat) */
  function guessCat(shop, settings) {
    const learned = ((settings && settings.merchantCat) || {})[shop];
    if (learned && CATS.includes(learned)) return learned;
    const rules = [
      [/마트|식자재|편의점|GS25|지에스25|CU|씨유|세븐일레븐|이마트24|아이스크림|디저트|과자|제과|떡|도넛|와플|이마트|홈플러스|롯데마트|카페|커피|스타벅스|메가|컴포즈|이디야|빽다방|식당|김밥|분식|치킨|피자|버거|맥도날드|롯데리아|베이커리|빵|국밥|배달의민족|쿠팡이츠|요기요/, "식비·카페"],
      [/교통|버스|지하철|택시|티머니|캐시비|코레일|SRT|고속|시외/, "교통"],
      [/의원|병원|약국|치과|한의원|의료|클리닉|안과|피부과/, "병원·약"],
      [/닭강정|강정|떡볶이|순대|족발|보쌈|중국집|반점|돈까스|냉면|국수|분식|도시락|샌드위치|호프/, "식비·카페"],
      [/볼링|볼러|노래|코인노래|PC방|피씨방|당구|오락|영화|CGV|메가박스|롯데시네마|방탈출/, "쇼핑·여가"],
      [/자전거|바이크|사이클|정비/, "자전거 정비"],
      [/보험|렌트|리스|생명|화재|손해|라이프/, "보험·렌트"],
      [/SKT|KT|LG\s*U|통신|알뜰폰/, "통신비"],
      [/넷플릭스|유튜브|YouTube|Google|구글|Claude|Anthropic|멜론|스포티파이|MYBOX|톡클라우드|구독/, "구독"],
      [/게임|스팀|Steam|닌텐도|플레이스테이션|넥슨|엔씨|넷마블/, "게임"],
      [/올리브영|다이소|무신사|쿠팡|11번가|G마켓|옥션|네이버페이/, "쇼핑·여가"]
    ];
    for (const [re, c] of rules) if (re.test(shop)) return c;
    return "기타";
  }
  /**
   * 금액이 고정지출과 똑같고 결제일 앞뒤 이틀 안이면 그 고정지출의 분류.
   * 체크카드로 빠진 구독료는 알림에 가게 이름 없이 은행 이름으로만 와서 기타로 쌓였어요.
   */
  function catByFixed(amount, date, settings) {
    const day = Number((date || "").slice(8));
    const f = (BG(settings).fixed || []).find(f => f.amount && f.day && f.amount === amount && Math.abs(day - f.day) <= 2);
    if (!f) return "";
    const c = fixedCat(f.name) || guessCat(f.name, settings);
    return c !== "기타" ? c : "";
  }
  /** 이미 기타로 적힌 지출 중 고정지출과 맞는 건 분류를 고쳐요. 바꿨으면 true */
  function fixCatsByFixed(st) {
    let changed = false;
    for (const m in st.months) st.months[m] = st.months[m].map(e => {
      if (e.type !== "out" || e.cat !== "기타") return e;
      const c = catByFixed(e.amount, e.date, st.settings);
      if (!c) return e;
      changed = true; return { ...e, cat: c };
    });
    return changed;
  }
  /** 같은 금액 정산이 하루 안에 두 번 적혔고 하나는 연결된 배달이 없으면, 빈 쪽을 지워요 */
  function dedupeSettles(st) {
    const linked = new Set(); Object.values(st.months).forEach(l => l.forEach(e => { if (e.settleId) linked.add(e.settleId); }));
    const settles = Object.values(st.months).flat().filter(e => e.type === "settle");
    const drop = new Set();
    settles.forEach(a => { if (linked.has(a.id) || drop.has(a.id)) return;
      if (settles.some(b => b !== a && !drop.has(b.id) && b.amount === a.amount && Math.abs((b.at || 0) - (a.at || 0)) < DAY && linked.has(b.id))) drop.add(a.id); });
    if (!drop.size) return false;
    for (const mm in st.months) st.months[mm] = st.months[mm].filter(e => !drop.has(e.id));
    return true;
  }
  /** 이 정산 대기 기록들을 정산 sid로 묶어요 */
  function linkSettled(st, ids, sid) {
    for (const mm in st.months)
      if (st.months[mm].some(e => ids.has(e.id))) st.months[mm] = st.months[mm].map(e => ids.has(e.id) ? { ...e, pending: false, settleId: sid } : e);
  }
  /** 정산 대기 기록들을 정산 처리하고, 받은 금액을 통장에 더하는 정산 기록을 남겨요 */
  function settleEntries(st, list, amount, acct, at, sid, memo) {
    linkSettled(st, new Set(list.map(e => e.id)), sid);
    const d = ymd(new Date(at)), m = d.slice(0, 7);
    st.months[m] = [...(st.months[m] || []), { id: sid, type: "settle", date: d, amount, acct, at, auto: true, memo }];
    st.added = true;
  }
  /** 같은 금액으로 들어왔는데 연결된 배달이 없는 정산 기록.
   *  after(YYYY-MM-DD)를 주면 그날 이후 21일 안의 입금에서 찾아요 (정산 내역 화면을 늦게 열어도 은행 입금과 맞춰지게) */
  function orphanSettle(months, amount, nowMs, after) {
    const linked = new Set(); Object.values(months).forEach(l => l.forEach(e => { if (e.settleId) linked.add(e.settleId); }));
    for (const l of Object.values(months)) for (const e of l)
      if (e.type === "settle" && e.amount === amount && !linked.has(e.id) &&
          (after ? e.date >= after && e.date <= ymd(new Date(new Date(after + "T00:00:00").getTime() + 21 * DAY)) : nowMs - (e.at || 0) < 5 * DAY)) return e;
    return null;
  }
  /**
   * 정산금 입금 → 그 수입처의 정산 대기 기록 중 금액이 맞는 만큼 정산 처리.
   * sure = 보낸 사람이 확실한지 (아니면 금액이 맞을 때만 정산하고 false를 돌려줘요)
   */
  function autoSettle(st, it, acct, src, sure = true) {
    const A = it.amount, who = src === "coupang" ? "쿠팡이츠" : "우아한청년들";
    // 이미 [정산 들어왔어요]로 같은 금액을 적어 뒀으면 건너뛰어요
    const dup = Object.values(st.months).some(l => l.some(e => e.type === "settle" && e.amount === A && Math.abs((e.at || 0) - it.t) < 3 * DAY));
    if (dup) return true;
    // 오래된 배달부터 더해 가며, 떼는 비율을 곱한 합이 입금액과 가장 가까운 지점까지 묶어요
    const list = pendingList(st.months, src);
    let best = 0, bestDiff = Infinity, sum = 0;
    const nr = netRatio(st.months, src);
    list.forEach((e, i) => { sum += e.amount; const diff = Math.abs(sum * nr - A); if (diff < bestDiff) { bestDiff = diff; best = i + 1; } });
    if (best && bestDiff > A * 0.2) best = 0; // 너무 안 맞으면 묶지 않고 돈만 기록
    if (!best && !sure) return false;        // 쿠팡 쇼핑 환불일 수도 있어서 확인할 거래로 남겨요
    const ids = new Set(list.slice(0, best).map(e => e.id));
    const sid = "s" + it.id;
    linkSettled(st, ids, sid);
    const d = ymd(new Date(it.t)), m = d.slice(0, 7);
    st.months[m] = [...(st.months[m] || []), { id: sid, type: "settle", date: d, amount: A, acct, at: it.t, auto: true,
      memo: `${src === "coupang" ? "쿠팡이츠" : "배민"} 정산 (${who}) ${ids.size}건` }];
    (st.msgs || (st.msgs = [])).push({ type: "settle", who, n: ids.size, amount: A });
    return true;
  }
  /** 가게 배달비 입금: 이미 같은 날(±1일) 같은 금액으로 적은 가게 수입이 있으면 그걸로 보고, 없으면 새로 적어요 */
  function shopDeposit(st, it, acct) {
    const d = ymd(new Date(it.t)), m = d.slice(0, 7);
    const near = s => Math.abs(Date.parse(s) - Date.parse(d)) <= DAY;
    let hit = null;
    for (const mm in st.months) {
      const e = st.months[mm].find(e => e.type === "in" && e.src === "shop" && !e.bankId && e.amount === it.amount && near(e.date));
      if (e) { hit = e; st.months[mm] = st.months[mm].map(x => x === e ? { ...x, bankId: it.id } : x); break; }
    }
    if (!hit) st.months[m] = [...(st.months[m] || []), { id: "sh" + it.id, type: "in", src: "shop", date: d, amount: it.amount, acct,
      at: it.t, bankId: it.id, auto: true, memo: "입금 · " + (payerOf(it.title + " " + it.text) || it.app) }];
    addSugDone(st, it.id);
    st.added = true;
  }
  /** 배민 "정산 내역" 화면의 "지급완료" 기간을 정산 처리해요. 바뀐 게 있으면 true */
  function processPayouts(st, payouts, nowMs) {
    const done = new Set(st.settings.payoutDone || []);
    let changed = false;
    (payouts || []).forEach(p => {
      const key = p.from + "~" + p.to;
      if (p.status !== "지급완료" || done.has(key)) return;
      done.add(key); changed = true;
      // 그 기간에 아직 정산 안 된 배민 수입만 (은행 알림으로 이미 정산했거나, 가계부 쓰기 전 기간이면 건너뛰어요)
      const list = pendingList(st.months, "baemin").filter(e => e.date >= p.from && e.date <= p.to);
      if (!list.length) return;
      // 은행 알림으로 같은 금액이 이미 들어와 있으면, 새로 적지 말고 그 입금에 배달만 연결해요
      const twin = orphanSettle(st.months, p.amount, nowMs, p.to);
      if (twin) { linkSettled(st, new Set(list.map(e => e.id)), twin.id); return; }
      const md = s => Number(s.slice(5, 7)) + "/" + Number(s.slice(8, 10));
      settleEntries(st, list, p.amount, payoutId(st.settings), nowMs, "p" + key.replace(/[^0-9]/g, ""),
        `배민 정산 ${md(p.from)}${p.to !== p.from ? "~" + md(p.to) : ""} (정산 내역 화면)`);
      (st.msgs || (st.msgs = [])).push({ type: "payout", from: p.from, to: p.to, amount: p.amount });
    });
    if (changed) st.settings = { ...st.settings, payoutDone: [...done].slice(-200) };
    return changed;
  }

  // 배민 정산금은 "우아한청년들" 이름으로 들어와요
  const BAEMIN_PAYER = /우아한청년들|우아한형제들|배달의민족/;
  const COUPANG_PAYER = /쿠팡\s*이츠|CPEATS|씨피이츠/i;
  /**
   * 은행 알림 처리: 잔액이 적힌 알림으로 통장 잔액을 맞추고, 정산 입금이면 정산하고, 카드 결제는 지출로 적어요.
   * items = 거래 알림 목록(isBankTx로 거른 것), payouts = 배민 정산 내역. 바뀐 게 있으면 true (저장은 부른 쪽이 해요)
   */
  function processBank(st, items, payouts, nowMs) {
    const deduped = dedupeSettles(st) | fixCatsByFixed(st);
    const paid = processPayouts(st, payouts, nowMs) || !!deduped;
    if (!items || !items.length) return paid;
    const done = new Set(st.settings.bankDone || []);
    let changed = false;
    items.slice().sort((a, b) => a.t - b.t).forEach(it => {
      if (done.has(it.id)) return;
      const r = ruleFor(it, st.settings); if (!r) return;   // 어느 통장인지 아직 몰라요
      done.add(it.id); changed = true;
      if (!r.acct || it.t <= (st.settings.baseAt || 0)) return;
      const d = ymd(new Date(it.t)), m = d.slice(0, 7);
      const txt = txtOf(it);
      if (it.kind === "in" && it.amount > 0 && BAEMIN_PAYER.test(txt)) autoSettle(st, it, r.acct, "baemin");
      // 쿠팡이츠 정산금: 보낸 사람에 "쿠팡"이 들어가고, 정산 대기 중인 쿠팡이츠 배달과 금액이 맞으면 정산
      // (쿠팡 쇼핑 환불도 "쿠팡"으로 들어와서, "쿠팡이츠"라고 확실히 적힌 게 아니면 금액이 맞을 때만)
      else if (it.kind === "in" && it.amount > 0 && /쿠팡/.test(payerOf(txt) || txt) && !sugDoneHas(st.settings, it.id) &&
        autoSettle(st, it, r.acct, "coupang", COUPANG_PAYER.test(txt))) addSugDone(st, it.id);
      // 한 번 "가게 배달비"로 정한 사람이 보낸 돈은 자동으로 가게 수입
      else if (it.kind === "in" && it.amount > 0 && (st.settings.shopPayers || []).includes(payerOf(txt)) && !sugDoneHas(st.settings, it.id)) shopDeposit(st, it, r.acct);
      // 카드 승인·결제는 바로 지출로 (이체·출금은 내 통장끼리일 수 있어서 후보로 물어봐요)
      if (it.kind === "out" && it.amount > 0 && isPayment(txt) && !NOT_CARD.test(txt) && !sugDoneHas(st.settings, it.id) && !sameOutRecorded(it, r.acct, st.months)) {
        const shop = merchantOf(txt);
        // 토스 결제 + 연결 통장 출금 = 한 번 쓴 돈. 실제로 돈이 빠진 통장(토스 아닌 쪽) 기록만 남겨요.
        const twin = crossOut(it, r.acct, st.months);
        if (twin && isTossApp(it.pkg)) {
          // 가게 이름은 토스 알림에만 있을 때가 많아서 남겨 둔 기록에 옮겨 줘요
          if (shop && !twin.shop) for (const mm in st.months) st.months[mm] = st.months[mm].map(x => x === twin ? { ...x, shop, memo: shop, cat: guessCat(shop, st.settings) } : x);
        } else {
          if (twin && isTossApp(twin.pkg)) for (const mm in st.months) st.months[mm] = st.months[mm].filter(x => x !== twin);
          const nm = shop || (twin && twin.shop) || "";
          const gc = guessCat(nm, st.settings);
          st.months[m] = [...(st.months[m] || []), { id: "o" + it.id, type: "out", date: d, amount: it.amount, acct: r.acct, cat: gc === "기타" ? (catByFixed(it.amount, d, st.settings) || gc) : gc,
            at: it.t, memo: nm || it.app, auto: true, shop: nm, pkg: it.pkg }];
        }
        addSugDone(st, it.id);
        st.added = true;
      }
      const bal = it.balance != null ? it.balance : balanceOf(txt);
      if (bal != null) st.months[m] = [...(st.months[m] || []), { id: "bal" + it.id, type: "bal", acct: r.acct, value: bal, at: it.t + 1, date: d, memo: it.app }];
    });
    if (!changed) return paid;
    st.settings = { ...st.settings, bankDone: [...done].slice(-400) };
    return true;
  }

  const api = {
    payoutId, afterBase, acctBalances,
    srcOf, settleRatios, netRatio, netOf, pendingList,
    CATS, isBankTx, xferCovered, sameOutRecorded, isTossApp, crossOut, ruleFor, isPayment, NOT_CARD, balanceOf, merchantOf, payerOf,
    guessCat, catByFixed, fixCatsByFixed, dedupeSettles, settleEntries, orphanSettle, autoSettle, shopDeposit, processPayouts,
    BAEMIN_PAYER, COUPANG_PAYER, processBank,
    fixedCat, fixedStatus, fixedTotal, fixedPaid, fixedNeed, xferTo, housingIn, HOUSING_KEY, housingVia, housingAutoXfer,
    splitDays, splitWeekday, splitSchedule, lastSplitAt, splitPool, fixedDueBeforeNext, computeSplit,
    WORK_CATS, wageStats, slotsOf, sessionsOf, dayHours,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LedgerCore = api;
})(typeof self !== "undefined" ? self : this);
