// Solare 每日签到：Cookie 或账号密码登录（二选一，登录优先，登录后把新 Cookie 存回）
// 账号1/2/3：solare_cookie(+2/+3) / solare_user(+2/+3) + solare_pass(+2/+3)
// 多账号：solare_accounts，每行一个完整 Cookie，或 用户名；密码（全角分号隔开）；行首加 名字和一个中文分号可自定义通知里的名字（以前 名字| 的写法也还能用）
// 通知：固定账号名 solare_name(+2/+3)，不填显示 账号1/2/3
// 会话：GET /api/session，Cookie 认证，返回 {"csrf":"...","user":{...},"site":{...},"aff":...}，取 csrf 备用
// 状态：GET /api/billing，Cookie 认证，返回 d：d.sun（余额）、d.plan、d.daily {amount, base, streak, next_at}
//   next_at（unix 秒）<= 现在 且 base > 0 表示可领；next_at 在未来表示今日已签到
// 签到：POST /api/billing/daily，无请求体，请求头 Cookie + X-CSRF-Token
//   成功 {"claimed":{"amount":5}}；419 表示 CSRF 过期，重新拿 session 再试一次；401 表示 Cookie 已过期
// 登录：POST /api/auth/login，JSON 体 {"login":"...","password":"..."}，成功后 Set-Cookie 里取会话 Cookie 存回
// 奖励每天 +5 Sun 基础，连签最高 +60%（7 天）
// 网络异常自动重试 2 次（间隔 3 秒，单次超时 60 秒），通知里只显示简短原因，不写 Cookie 值
const HOST = "https://me.solare.cc";
const CONSOLE = HOST + "/";
const SESSION_URL = HOST + "/api/session";
const BILLING_URL = HOST + "/api/billing";
const DAILY_URL = HOST + "/api/billing/daily";
const LOGIN_URL = HOST + "/api/auth/login";
const COOKIE_KEY = "solare_cookie";
const USER_KEY = "solare_user";
const PASS_KEY = "solare_pass";
const EXTRA_KEY = "solare_accounts";
const NAME_KEY = "solare_name";
const NAME = "Solare";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Mobile/15E148 Safari/604.1";

function read(k) { return $persistentStore.read(k) || ""; }

// ---------- 自定义签到时间 ----------
// BoxJs 设置：
// solare_time_enabled：开关，启用自定义签到时间（默认关 = 每天 09:00）
// solare_time_mode：fixed = 指定时间 / random = 时间区间随机
// solare_time：指定时间 "HH:MM"，如 09:30
// solare_time_range：时间区间 "HH:MM-HH:MM"，如 08:00-10:00
const TIME_ENABLED_KEY = "solare_time_enabled";
const TIME_MODE_KEY = "solare_time_mode";
const TIME_KEY = "solare_time";
const TIME_RANGE_KEY = "solare_time_range";
const TIME_TARGET_KEY = "solare_time_target"; // 当天随机挑好的时间，格式 "YYYY-MM-DD HH:MM|HH:MM-HH:MM"
const TIME_DONE_KEY = "solare_time_done"; // 自动签到今天已跑过的日期
const MANUAL_DONE_KEY = "solare_manual_done"; // 手动运行一次今天已跑过的日期
const DEFAULT_TIME_MIN = 9 * 60; // 默认 09:00

// 开关值可能是 "true"/true/"1"/1，都当作开
function isTrue(v) {
  return v === true || v === "true" || v === 1 || v === "1";
}
// 本地日期 YYYY-MM-DD（不用 toISOString，那是 UTC 日期，凌晨会差一天）
function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + day;
}
// 现在是今天的第几分钟（本地时间）
function nowMin() {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}
// "HH:MM" 转分钟，非法返回 null
function parseHM(s) {
  if (!s) return null;
  const m = String(s).trim().match(/^(\d{1,2}):(\d{1,2})$/);
  if (!m) return null;
  const h = parseInt(m[1], 10), mi = parseInt(m[2], 10);
  if (h < 0 || h > 23 || mi < 0 || mi > 59) return null;
  return h * 60 + mi;
}
// 分钟转 "HH:MM"
function fmtHM(min) {
  const h = Math.floor(min / 60), mi = min % 60;
  return String(h).padStart(2, "0") + ":" + String(mi).padStart(2, "0");
}
// 今天的目标签到时间（分钟）。未启用或配置非法时回落到 09:00
function todayTargetMin() {
  if (!isTrue(read(TIME_ENABLED_KEY))) return DEFAULT_TIME_MIN;
  const mode = (read(TIME_MODE_KEY) || "").trim();
  if (mode === "fixed") {
    const t = parseHM(read(TIME_KEY));
    return t === null ? DEFAULT_TIME_MIN : t;
  }
  if (mode === "random") {
    const range = (read(TIME_RANGE_KEY) || "").trim();
    const parts = range.split("-");
    if (parts.length !== 2) return DEFAULT_TIME_MIN;
    const start = parseHM(parts[0]), end = parseHM(parts[1]);
    if (start === null || end === null || end <= start) return DEFAULT_TIME_MIN;
    const today = todayStr();
    const stored = read(TIME_TARGET_KEY);
    if (stored) {
      const sp = stored.split("|");
      if (sp.length === 2 && sp[0].slice(0, 10) === today && sp[1] === range) {
        const t = parseHM(sp[0].slice(11));
        if (t !== null) return t;
      }
    }
    const pick = start + Math.floor(Math.random() * (end - start + 1));
    $persistentStore.write(today + " " + fmtHM(pick) + "|" + range, TIME_TARGET_KEY);
    return pick;
  }
  return DEFAULT_TIME_MIN;
}
// 自动定时是否该跑：目标时间起 60 分钟内且今天还没跑过（窗口外不跑，避免打开 Loon 时补跑）
// 手动运行开关：没传参数时默认关
function manualOn() {
  try {
    if (typeof $argument === "undefined" || !$argument) return false;
    const v = $argument["manualRun"];
    return v === true || v === "true";
  } catch (e) { return false; }
}
function shouldRunAuto() {
  const today = todayStr();
  if (read(TIME_DONE_KEY) === today) return false;
  const target = todayTargetMin();
  const now = nowMin();
  return now >= target && now < target + 60;
}

function parseBody(data) {
  try { return JSON.parse(data); } catch (e) { return null; }
}
// 网络异常时重试：最多 2 次，间隔 3 秒；HTTP 响应（哪怕是业务失败）不重试
function httpReq(method, opts, cb) {
  var tries = 0;
  opts.timeout = 60000; // Loon 的 timeout 单位是毫秒，不是秒
  function go() {
    function done(e, r, d) {
      if (e) {
        tries++;
        if (tries <= 2) { console.log("[Solare签到] 请求异常，第 " + tries + " 次重试"); setTimeout(go, 3000); return; }
      }
      cb(e, r, d);
    }
    if (method === "POST") $httpClient.post(opts, done); else $httpClient.get(opts, done);
  }
  go();
}
// 把 Loon 的长错误串缩成一句人话
function shortErr(e) {
  var s = String(e || "");
  if (/timeout/i.test(s)) return "请求超时";
  if (/cancel/i.test(s)) return "请求被取消";
  if (/not connected|offline|network connection/i.test(s)) return "网络未连接";
  if (/dns|host/i.test(s)) return "域名解析失败";
  return s.length > 30 ? s.slice(0, 30) + "…" : s;
}
// 取响应里的 Set-Cookie（可能是字符串或数组）
function getSetCookie(resp) {
  if (!resp || !resp.headers) return "";
  var h = resp.headers;
  var v = h["Set-Cookie"] || h["set-cookie"] || h["SET-COOKIE"] || "";
  if (Array.isArray(v)) return v.join("\n");
  return v || "";
}
// 从 Set-Cookie 里拼出 Cookie 请求头：只要 name=value 对，跳过 Path/Expires 等属性
// 会话 Cookie 名是服务器定的、事先不知道，所以按名取值，不写死 Cookie 名
function cookieHeaderFromSetCookie(sc) {
  var skip = { "path": 1, "expires": 1, "max-age": 1, "domain": 1, "secure": 1, "httponly": 1, "samesite": 1, "partitioned": 1 };
  var seen = {};
  var pairs = [];
  var re = /([A-Za-z0-9_\-]+)=([^;,\s]+)/g;
  var m;
  while ((m = re.exec(String(sc || ""))) !== null) {
    var name = m[1];
    var low = name.toLowerCase();
    if (skip[low]) continue;
    if (seen[low]) continue;
    seen[low] = true;
    pairs.push(name + "=" + m[2]);
  }
  return pairs.join("; ");
}
function headersFor(acct) {
  return { "Accept": "application/json, text/plain, */*", "User-Agent": UA, "Referer": CONSOLE, "Cookie": acct.cookie };
}
function headersForClaim(acct) {
  var h = headersFor(acct);
  h["X-CSRF-Token"] = acct.csrf || "";
  return h;
}
// 秒数转成 "X小时Y分" / "X分"
function fmtWait(sec) {
  sec = Math.max(0, Math.floor(sec));
  var h = Math.floor(sec / 3600), m = Math.ceil((sec % 3600) / 60);
  if (h > 0) return h + "小时" + (m > 0 ? m + "分" : "");
  return m + "分";
}

// 收集全部账号：账号1/2/3（固定栏位）+ 多账号文本框（每行一个完整 Cookie）
// 名字和账号之间用中文分号隔开：小号；账号；密码 / 小号；Cookie
// 账号本身也用中文分号，所以只有剩下那段像一个完整账号、且名字那段不像账号的一部分时，才把第一个中文分号当名字分隔
// 名字里不要带 @、= 号；密码里有 = 号或中文分号的账号，还用老写法 名字|账号
function looksLikeCred(rest, nm, allowToken) {
  if (!nm || !rest) return false;
  if (nm.indexOf("=") !== -1 || nm.indexOf(";") !== -1 || nm.indexOf("@") !== -1) return false;
  if (nm.length > 20) return false;
  var parts = rest.split("；");
  if (parts.length >= 2) {
    for (var i = 0; i < parts.length; i++) if (!parts[i].trim()) return false;
    return true;
  }
  if (rest.indexOf("=") !== -1 && rest.length >= 10) return true; // Cookie
  if (allowToken !== true) return false;
  return rest.length >= 10 && rest.indexOf(" ") === -1 && rest.indexOf("　") === -1 && rest.indexOf(";") === -1; // 裸 Token
}

function collectAccounts() {
  var list = [];
  for (var n = 0; n < 3; n++) {
    var suf = n === 0 ? "" : String(n + 1);
    var cookie = (read(COOKIE_KEY + suf) || "").trim();
    var name = (read(NAME_KEY + suf) || "").trim();
    var user = (read(USER_KEY + suf) || "").trim();
    var pass = (read(PASS_KEY + suf) || "").trim();
    var label = name || ("账号" + (n + 1));
    if (!cookie && !user) continue;
    list.push({ label: label, cookie: cookie, user: user, pass: pass, cookieKey: COOKIE_KEY + suf, csrf: "", _triedLogin: false });
  }
  var lines = (read(EXTRA_KEY) || "").split("\n");
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;
    var label = "账号" + (list.length + 1);
    var cred = line;
    var user = "", pass = "";
    var bar = line.indexOf("|");
    if (bar > 0) {
      var nm = line.slice(0, bar).trim();
      var rest = line.slice(bar + 1).trim();
      if (nm && rest) { label = nm; cred = rest; }
    } else {
      var parts = line.split("；");
      if (parts.length === 3) {
        // 名字；用户名；密码
        var nm3 = parts[0].trim(), u3 = parts[1].trim(), p3 = parts[2].trim();
        if (nm3 && u3 && p3) { label = nm3; user = u3; pass = p3; cred = ""; }
      } else if (parts.length === 2) {
        var a = parts[0].trim(), b = parts[1].trim();
        if (a && b) {
          // Cookie 是长串（会话值一般 20 字符以上）或含多个键值对：长串当 名字；Cookie，短串当 用户名；密码
          if (b.indexOf("=") !== -1 && (b.length >= 20 || b.indexOf(";") !== -1)) { label = a; cred = b; }
          else { user = a; pass = b; cred = ""; }
        }
      } else {
        // 名字用中文分号隔开：小号；Cookie（以前的写法）
        var semi = line.indexOf("；");
        if (semi > 0) {
          var nm2 = line.slice(0, semi).trim();
          var rest2 = line.slice(semi + 1).trim();
          if (looksLikeCred(rest2, nm2, true)) { label = nm2; cred = rest2; }
        }
      }
    }
    if (!cred && !user) continue;
    list.push({ label: label, cookie: cred, user: user, pass: pass, cookieKey: "", csrf: "", _triedLogin: false });
  }
  return list;
}

var accounts = collectAccounts();
var results = [];
var idx = 0;

function processNext() {
  if (idx >= accounts.length) { finish(); return; }
  var acct = accounts[idx++];
  runAccount(acct, processNext);
}

function runAccount(acct, next) {
  if (acct.cookie) {
    getSession(acct, next);
  } else if (acct.user && acct.pass) {
    doLogin(acct, function (ok) {
      if (!ok) { next(); return; }
      getSession(acct, next);
    });
  } else {
    results.push(acct.label + "：Cookie 和账号密码都没填");
    next();
  }
}

// 账号密码登录：POST /api/auth/login，成功后 Set-Cookie 里取会话 Cookie 存回该账号的 Cookie 栏位
function doLogin(acct, cb) {
  httpReq("POST", {
    url: LOGIN_URL,
    headers: { "Accept": "application/json, text/plain, */*", "User-Agent": UA, "Referer": HOST + "/login", "Content-Type": "application/json" },
    body: JSON.stringify({ login: acct.user, password: acct.pass })
  }, function (e, r, d) {
    if (e) { results.push(acct.label + "：登录网络异常，" + shortErr(e)); cb(false); return; }
    if (r && (r.status === 401 || r.status === 403)) {
      results.push(acct.label + "：账号或密码错误");
      cb(false); return;
    }
    var cookie = cookieHeaderFromSetCookie(getSetCookie(r));
    if (r && r.status === 200 && cookie) {
      acct.cookie = cookie;
      if (acct.cookieKey) $persistentStore.write(acct.cookie, acct.cookieKey);
      cb(true); return;
    }
    if (r && r.status === 200) {
      results.push(acct.label + "：登录成功但没拿到 Cookie，请打开控制台重新抓取");
      cb(false); return;
    }
    var body = parseBody(d);
    var msg = body ? String(body.message || body.msg || body.error || "") : "";
    results.push(acct.label + "：登录失败，" + (msg || ("HTTP " + (r && r.status))));
    cb(false);
  });
}

// 401 时用账号密码重新登录一次（每账号每轮最多一次），成功后重跑当前步骤；
// 没账号密码或已试过登录的，报 Cookie 过期
function onAuthExpired(acct, retryFn, next) {
  if (!acct._triedLogin && acct.user && acct.pass) {
    acct._triedLogin = true;
    doLogin(acct, function (ok) {
      if (ok) retryFn(); else next();
    });
    return;
  }
  results.push(acct.label + "：Cookie 已过期，打开控制台重新抓取或在 BoxJs 里填账号密码");
  next();
}

// 只拿 session（刷新 csrf），不继续往下走：给 419 重试用
function getSessionOnly(acct, cb) {
  httpReq("GET", {
    url: SESSION_URL,
    headers: headersFor(acct)
  }, function (e, r, d) {
    if (e) { cb(false); return; }
    var body = parseBody(d);
    if (body && body.csrf) { acct.csrf = String(body.csrf); cb(true); return; }
    cb(false);
  });
}

// 拿 session + csrf，顺便校验 Cookie 是否还有效
function getSession(acct, next) {
  httpReq("GET", {
    url: SESSION_URL,
    headers: headersFor(acct)
  }, function (e, r, d) {
    if (e) { results.push(acct.label + "：查询会话网络异常，" + shortErr(e)); next(); return; }
    if (r && r.status === 401) { onAuthExpired(acct, function () { getSession(acct, next); }, next); return; }
    var body = parseBody(d);
    if (!body || !body.csrf) {
      results.push(acct.label + "：查询会话失败，服务器返回无法解析（HTTP " + (r && r.status) + "）");
      next(); return;
    }
    acct.csrf = String(body.csrf);
    getBilling(acct, next);
  });
}

function getBilling(acct, next) {
  httpReq("GET", {
    url: BILLING_URL,
    headers: headersFor(acct)
  }, function (e, r, d) {
    if (e) { results.push(acct.label + "：查询签到状态网络异常，" + shortErr(e)); next(); return; }
    if (r && r.status === 401) { onAuthExpired(acct, function () { getSession(acct, next); }, next); return; }
    var body = parseBody(d);
    if (!body || !body.daily) {
      results.push(acct.label + "：查询签到状态失败，服务器返回无法解析（HTTP " + (r && r.status) + "）");
      next(); return;
    }
    var dl = body.daily;
    var balance = (typeof body.sun === "number") ? body.sun : null;
    var nowSec = Math.floor(Date.now() / 1000);
    if (typeof dl.next_at === "number" && dl.next_at > nowSec) {
      var tail = "";
      if (balance !== null) tail += "，余额 " + balance + " Sun";
      if (typeof dl.streak === "number") tail += "，连签 " + dl.streak + " 天";
      results.push(acct.label + "：今日已签到" + tail + "（下次可领约 " + fmtWait(dl.next_at - nowSec) + "后）");
      next(); return;
    }
    if (!(typeof dl.base === "number" && dl.base > 0)) {
      var tail2 = "";
      if (balance !== null) tail2 += "，余额 " + balance + " Sun";
      results.push(acct.label + "：今日暂无可领奖励" + tail2);
      next(); return;
    }
    claim(acct, next, 0);
  });
}

function claim(acct, next, retry419) {
  httpReq("POST", {
    url: DAILY_URL,
    headers: headersForClaim(acct),
    body: ""
  }, function (e, r, d) {
    if (e) { results.push(acct.label + "：签到网络异常，" + shortErr(e)); next(); return; }
    if (r && r.status === 419) {
      // CSRF 过期：重新拿 session 再试一次
      if (retry419 < 1) {
        getSessionOnly(acct, function (ok) {
          if (ok) claim(acct, next, retry419 + 1);
          else { results.push(acct.label + "：签到失败，验证已过期，请稍后手动再跑一次"); next(); }
        });
        return;
      }
      results.push(acct.label + "：签到失败，验证已过期，请稍后手动再跑一次");
      next(); return;
    }
    if (r && r.status === 401) { onAuthExpired(acct, function () { getSession(acct, next); }, next); return; }
    var body = parseBody(d);
    if (body && body.claimed && typeof body.claimed.amount === "number") {
      var amount = body.claimed.amount;
      // 领完再查一次余额，通知里报新余额
      getBillingBalance(acct, amount, next);
      return;
    }
    var msg = body ? String(body.message || body.msg || body.error || "") : "";
    if (msg.indexOf("已签") !== -1 || msg.indexOf("already") !== -1) {
      results.push(acct.label + "：今日已签到");
      next(); return;
    }
    if (!body) {
      results.push(acct.label + "：签到失败，服务器返回无法解析（HTTP " + (r && r.status) + "）");
    } else {
      results.push(acct.label + "：签到失败，" + (msg || ("HTTP " + (r && r.status))));
    }
    next();
  });
}

// 领完再查一次余额，通知里报新余额；查不到就只报领到的数量
function getBillingBalance(acct, amount, next) {
  httpReq("GET", {
    url: BILLING_URL,
    headers: headersFor(acct)
  }, function (e, r, d) {
    var tail = "";
    var body = parseBody(d);
    if (body && typeof body.sun === "number") tail += "，余额 " + body.sun + " Sun";
    if (body && body.daily && typeof body.daily.streak === "number") tail += "，连签 " + body.daily.streak + " 天";
    results.push(acct.label + "：签到成功，+" + amount + " Sun" + tail);
    next();
  });
}

function finish() {
  // 跑完一轮就写 done，不管成功失败（失败也不再每分钟重试）
  $persistentStore.write(todayStr(), TIME_DONE_KEY);
  if (results.length === 0) {
    $notification.post(NAME + "签到", "还没填账号", "打开控制台一次自动抓取 Cookie，或在 BoxJs 里填账号密码");
  } else {
    $notification.post(NAME + "签到", "共 " + results.length + " 个账号", results.join("\n"));
  }
  if (manualOn()) $persistentStore.write(todayStr(), MANUAL_DONE_KEY);
  $done({});
}

function main() {
  try {
    if (manualOn()) {
      // 手动运行不拦截：手动权限大于自动，只要开了手动开关就跑（跑完需手动关开关）
      try {
        var _now = new Date();
        var _startText = String(_now.getHours()).padStart(2, "0") + ":" + String(_now.getMinutes()).padStart(2, "0");
        $notification.post(NAME + "签到", "手动开始 " + _startText, "手动触发已收到，正在跑签到…跑完会再发一条汇总");
      } catch (e) {}
      runAll();
    } else if (!shouldRunAuto()) {
      $done({});
    } else {
      runAll();
    }
  } catch (err) {
    $persistentStore.write(todayStr(), TIME_DONE_KEY);
    $notification.post(NAME + "签到", "签到异常", String(err && err.message ? err.message : err));
    $done({});
  }
}
function runAll() {
  if (accounts.length === 0) { finish(); return; }
  processNext();
}
main();
