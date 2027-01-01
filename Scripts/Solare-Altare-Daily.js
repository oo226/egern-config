// Surge iOS. Single-account check-in using credentials supplied by the owner.
// No MITM, password handling, session capture, redirects, retries or challenge solvers.
// Terms and session lifetimes: https://solare.cc/tos https://solare.cc/pp
// https://altare.gg/en/terms https://altare.gg/en/privacy
// Unofficial web contracts, cross-checked against Crack22/loon-plugins,
// Felixgmail/daily-checkin and btpp03/solare-daily-checkin. No imported code.
// Schedule reference: 許諾 (Crack22/loon-plugins, f3079452), loon-solare
// and loon-altare. This standalone variant uses native Surge schedules.
(function () {
  "use strict";
  const args = (typeof $argument === "string" ? $argument : "").split("|")
    .map(x => x.trim()).map(x => x === "-" ? "" : x);
  const site = args[0];
  const sol = site === "solare";
  if ((!sol && site !== "altare") || args.slice(1, 3).every(x => !x)) {
    $done();
    return;
  }

  const name = sol ? "Solare" : "Altare";
  const origin = sol ? "https://me.solare.cc" : "https://console.altare.gg";
  const page = origin + (sol ? "/" : "/billing/rewards/daily");
  const mark = "oo226.daily.v1." + site;
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].join("-");
  const verified = "需要官网验证，已停止本次任务。";
  const expired = "会话已失效，请在官网重新登录并更新本机模块参数。";
  const invalid = "请检查本机模块参数，仅填本人对应站点的会话值。";
  const unknown = "返回格式异常，未确认领取。";
  const base = { Accept: "application/json" };

  // Never include raw errors, headers, identifiers, or server text in notifications.
  function stop(reason) { throw new LocalError(reason); }
  class LocalError extends Error {}
  function notify(message) {
    $notification.post(name + " 签到", "", message, {action: "open-url", url: page});
  }
  function field(value, prefix) {
    if (!value) return "";
    const v = value.startsWith(prefix) ? value.slice(prefix.length) : value;
    if (!/^[a-zA-Z0-9._~+%:/-]{8,8192}={0,2}$/.test(v)) stop(invalid);
    return v;
  }
  function object(v) { return v && typeof v === "object" && !Array.isArray(v); }
  function positive(n) { return Number.isFinite(n) && n > 0; }

  // Surge schedules the candidate times. Choose locally before making any
  // HTTP request, without a long timer or an all-day polling job.
  function isDue() {
    if (typeof $cronexp !== "string" || !$cronexp.trim()) return true; // manual run
    const parts = $cronexp.trim().split(/\s+/);
    if (parts.length === 6 && parts[0] === "0") parts.shift();
    const [minute, hour] = parts;
    const range = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(hour);
    const step = /^\*\/(15|20|30)$/.exec(minute);
    const first = range ? Number(range[1]) : NaN;
    const last = range && range[2] ? Number(range[2]) : first;
    if (!range || last < first || last > 23 || parts.slice(2).join(" ") !== "* * *" ||
        !(step || /^[0-5]?\d$/.test(minute))) {
      stop("请检查时间。小时填 0–23 或 9-11，分钟填 0–59 或 */15。");
    }

    const key = mark + ".schedule";
    const state = $persistentStore.read(key);
    const ran = day + "|done";
    if (state === ran || $persistentStore.read(mark) === day) return false;
    if (first === last && !step) return true; // a single daily cron
    const currentHour = now.getHours();
    if (currentHour < first || currentHour > last) return false;
    const current = currentHour * 60 + now.getMinutes();
    const slots = [];
    for (let h = first; h <= last; h++) {
      if (!step) slots.push(h * 60 + Number(minute));
      else for (let m = 0; m < 60; m += Number(step[1])) slots.push(h * 60 + m);
    }
    if (current < slots[0]) return false;
    const prefix = day + "|" + hour + "|" + minute + "|";
    let target = state && state.startsWith(prefix) ? Number(state.slice(prefix.length)) : -1;
    if (!slots.includes(target)) {
      // If enabled midway through the window, include the current tick and future slots.
      const start = slots.filter(t => t <= current).length - 1;
      target = slots[start + Math.floor(Math.random() * (slots.length - start))];
    }
    // A later scheduled wake can cover a missed tick. Once started, never
    // retry later in the window, including on a rejection or login failure.
    const due = current >= target;
    const next = due ? ran : prefix + target;
    if (next !== state && (!$persistentStore.write(next, key) || $persistentStore.read(key) !== next))
      stop("保存本地时间失败，未提交。");
    return due;
  }

  function call(path, extra) {
    const post = extra !== undefined;
    const headers = Object.assign({}, base);
    if (post) Object.assign(headers, {Origin: origin, Referer: page,
      "Content-Type": "application/json"}, extra);
    const options = {url: origin + "/api/" + path, headers, timeout: 8,
      insecure: false, "auto-cookie": false, "auto-redirect": false};
    if (post && sol) options.body = "{}";
    return new Promise((resolve, reject) => {
      const cb = (error, response, body) => {
        if (error || !response) {
          reject(new LocalError(post ? "网络异常，提交结果未知。请到官网核实。" : "网络异常，未提交。"));
          return;
        }
        let data = null;
        try { data = JSON.parse(body); } catch (_) {}
        resolve({status: Number(response.status), data});
      };
      if (post) $httpClient.post(options, cb);
      else $httpClient.get(options, cb);
    }).then(({status, data}) => {
      if (status === 401 || status === 419) stop(expired);
      if (status === 429) stop("站点限流，本次停止。");
      if (object(data) && (data.code === "action_check" ||
          data.code === "refresh_check" || data.challenge || data.captchaRequired ||
          data.requiresVerification || data.requires2FA)) stop(verified);
      if (status === 403) stop("访问被拒绝，可能需要验证或重新登录。");
      if (status >= 300 && status < 400) stop("官网要求跳转，已停止。请检查登录状态。");
      if (!sol && post && status === 400 && object(data) &&
          /^already claimed today[.!]?$/i.test(data.error)) stop("官网显示今天已领取。");
      if (!(status >= 200 && status < 300))
        stop("请求未成功" + (Number.isInteger(status) ? "（HTTP " + status + "）" : "") + "。");
      if (status !== 200 || !object(data) || data.error ||
          (data.ok !== undefined && data.ok !== true) ||
          (data.success !== undefined && data.success !== true)) stop(unknown);
      return data;
    });
  }

  async function claim(path, headers) {
    // Only a day marker is stored. Do not retry even if the POST result is lost.
    if ($persistentStore.read(mark) === day) stop("今天已尝试提交，未重复发送。");
    if (!$persistentStore.write(day, mark) || $persistentStore.read(mark) !== day)
      stop("无法保存防重复标记，未提交。");
    return call(path, headers);
  }

  async function solare() {
    if (args.length !== 2) stop(invalid);
    base.Cookie = "solare_sid=" + field(args[1], "solare_sid=");
    const session = await call("session");
    if (!object(session.user)) stop(expired);
    if (typeof session.csrf !== "string" || !/^[!-~]{1,1024}$/.test(session.csrf)) stop(unknown);
    const billing = await call("billing");
    const d = billing.daily;
    if (!object(d)) stop(unknown);
    if (billing.daily_ready === false || d.canClaim === false) stop("当前不可领取，未提交。");
    if (Number.isFinite(d.next_at) && d.next_at > Date.now() / 1000)
      stop("尚未到下次领取时间。");
    if (billing.daily_ready !== true && d.canClaim !== true &&
        !(positive(d.base) && Number.isFinite(d.next_at) && d.next_at >= 0)) {
      // Some versions omit next_at for the first claim. Ask for explicit eligibility.
      const info = await call("overview");
      if (info.daily_ready === false) stop("当前不可领取，未提交。");
      if (info.daily_ready !== true) stop(unknown);
    }
    const result = await claim("billing/daily", {"X-CSRF-Token": session.csrf});
    if (!object(result.claimed) || !positive(result.claimed.amount)) stop(unknown);
    return "已领取 " + result.claimed.amount + " Sun";
  }

  // A request identifier only, never an authentication secret.
  function requestId() {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
      const n = Math.floor(Math.random() * 16);
      return (c === "x" ? n : (8 | (n & 3))).toString(16);
    });
  }
  async function altare() {
    if (args.length !== 4) stop(invalid);
    const cookie = field(args[1], "altare_session=");
    const token = field(args[2].replace(/^Bearer +/i, ""), "");
    if (cookie) base.Cookie = "altare_session=" + cookie;
    if (token) base.Authorization = "Bearer " + token;
    const selected = args[3] || "auto";
    const validTeam = /^[A-Za-z0-9_-]{1,128}$/;
    if (!validTeam.test(selected)) stop(invalid);
    const data = await call("tenants");
    if (!Array.isArray(data.items)) stop(unknown);
    const owned = data.items.filter(t => object(t) && t.role === "owner")
      .map(t => Number.isSafeInteger(t.id) ? String(t.id) : t.id);
    if (owned.some(id => typeof id !== "string" || !validTeam.test(id))) stop(invalid);
    if (selected === "auto" && owned.length !== 1)
      stop("无法确定唯一自有团队，请在 AltareTeam 填写本人团队 ID。");
    const team = selected === "auto" ? owned[0] : selected;
    if (!owned.includes(team)) stop("当前会话并非所选团队的所有者，未提交。");
    const path = "tenants/" + team + "/rewards";
    const rewards = await call(path);
    if (!object(rewards.daily)) stop(unknown);
    if (rewards.daily.canClaim === false) stop("今天已领取或暂不可领，未提交。");
    if (rewards.daily.canClaim !== true) stop(unknown);
    const result = await claim(path + "/claim", {"Idempotency-Key": requestId()});
    if (!Number.isSafeInteger(result.totalRewardCents) || result.totalRewardCents <= 0) stop(unknown);
    return "已领取 " + (result.totalRewardCents / 100).toFixed(2) + " Bolts";
  }

  async function run() {
    if (isDue()) notify(await (sol ? solare() : altare()));
  }
  run().catch(e => {
    notify(e instanceof LocalError ? e.message : "执行异常，未确认领取。");
  }).then(() => $done(), () => $done());
})();
