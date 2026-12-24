// V2EX 每日签到（Egern 版）
//
// Egern 2.x 的脚本是 ES module：export default async function (ctx)，
// 不能用 Loon / QX 那套 $persistentStore / $notification / $httpClient / $done / $request。
// 对照官方文档（egernapp.com/docs/javascript-api）：
//   存储    ctx.storage.get(key) / .set(key, value)
//   通知    ctx.notify({ title, subtitle, body })
//   请求    ctx.http.get(url, { headers, timeout }) → Promise<Response>，resp.status / await resp.text()
//   请求脚本里 ctx.request：.method / .url / .headers.get(name)（Headers 对象，大小写不敏感）
//   定时脚本里 ctx.request 是 undefined，靠这个分发。
// 逻辑与 Loon/QX 版 V2EX-签到.js 完全一致：浏览器请求触发抓 Cookie，
// 定时 00:10 按抓包三步走签到（取 daily 拿 once → redeem → 再取 daily 验证）。
// 抓包依据：2026-12-22 10:22 QX 抓包，edge.v2ex.com：
//   GET /mission/daily → GET /mission/daily/redeem?once=32461 → 302 回跳 daily，
//   结果“已成功领取每日登录奖励 10 铜币”。
//
// 配置（加到 Egern 配置文件的 scriptings 里，MITM 主机名里加 edge.v2ex.com 与 www.v2ex.com）：
//   scriptings:
//     - http_request:
//         name: "V2EX 捕获 Cookie"
//         match: "^https://(edge|www)\\.v2ex\\.com/(mission|member)"
//         script_url: "https://raw.githubusercontent.com/kefengyoyo/own/main/V2EX-签到-egern.js"
//         timeout: 10
//     - schedule:
//         name: "V2EX 签到"
//         cron: "10 0 * * *"
//         script_url: "https://raw.githubusercontent.com/kefengyoyo/own/main/V2EX-签到-egern.js"
//         timeout: 30
// 注意：Egern 的存储与 Loon/QX 不互通，三个端各存各的 Cookie，
// 切到 Egern 后要先用已登录的 Safari 打开一次 https://edge.v2ex.com/mission/daily 重新抓。
// 另外：定时签到走 edge.v2ex.com；如果原来 Egern 里还有 curtinp118 的远程 V2EX
// 定时任务（00:10），记得换掉，否则两个任务同时跑会重复通知。

const CFG = {
  cookieKey: "V2EX_Cookie", // 与 Loon/QX 版同名，但各端存储独立，不互通
  lastNoCookieNotifyKey: "v2ex_last_nocookie_notify",
  lastUnchangedNotifyKey: "v2ex_last_unchanged_notify",
  host: "edge.v2ex.com",
  timeout: 15000,
  // 同一类提醒 6 小时内只发一次，避免一次页面加载触发多次请求时刷屏
  notifyIntervalMs: 6 * 60 * 60 * 1000,
  ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1"
};

function isV2exCaptureUrl(url) {
  return /^https:\/\/(edge|www)\.v2ex\.com\/(mission|member)/i.test(url || "");
}

function notifyThrottled(ctx, key, intervalMs, title, sub, body) {
  try {
    const last = parseInt(ctx.storage.get(key) || "0", 10) || 0;
    const now = Date.now();
    if (now - last < intervalMs) return false;
    ctx.storage.set(key, String(now));
    ctx.notify({ title, subtitle: sub || "", body: body || "" });
    return true;
  } catch (_) {
    ctx.notify({ title, subtitle: sub || "", body: body || "" });
    return true;
  }
}

function httpGet(ctx, url, cookie, referer) {
  return ctx.http
    .get(url, {
      headers: {
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-Hans",
        "User-Agent": CFG.ua,
        Referer: referer,
        Cookie: cookie
      },
      timeout: CFG.timeout
    })
    .then(async (resp) => ({ status: resp.status, body: (await resp.text()) || "" }));
}

// ---------- 重写模式：从浏览器请求里抓 Cookie ----------
async function captureCookie(ctx) {
  const req = ctx.request || {};
  const url = req.url || "";
  if (!isV2exCaptureUrl(url)) return;

  const method = String(req.method || "GET").toUpperCase();
  if (method !== "GET") return;

  const headers = req.headers;
  const cookie = (headers && headers.get("Cookie")) || "";

  // A2 是 V2EX 的登录会话 Cookie，没有它说明这次请求没带登录态。
  // 没带可用 Cookie 时不再静默退出，改为节流提醒一次，
  // 区分“脚本没触发”和“触发了但请求里没带 Cookie”。旧 Cookie 不被覆盖。
  if (!cookie || cookie.indexOf("A2=") === -1) {
    notifyThrottled(
      ctx,
      CFG.lastNoCookieNotifyKey,
      CFG.notifyIntervalMs,
      "V2EX 捕获已触发",
      "未发现 Cookie · " + method + " " + url.replace(/^https:\/\/(edge|www)\.v2ex\.com/i, ""),
      "这次请求里没有登录 Cookie，旧 Cookie 未覆盖。请确认是在已登录 V2EX 的 Safari 里打开，而不是未登录的内置浏览器。"
    );
    return;
  }

  const old = ctx.storage.get(CFG.cookieKey) || "";
  ctx.storage.set(CFG.cookieKey, cookie);

  if (cookie !== old) {
    ctx.notify({
      title: "V2EX",
      subtitle: "Cookie 已保存",
      body: "定时签到可直接用"
    });
  } else {
    notifyThrottled(
      ctx,
      CFG.lastUnchangedNotifyKey,
      CFG.notifyIntervalMs,
      "V2EX",
      "Cookie 已刷新",
      "与已保存的 Cookie 一致，无需更新。"
    );
  }
}

// ---------- 定时模式：签到（按抓包三步走） ----------
async function checkIn(ctx) {
  const cookie = (ctx.storage.get(CFG.cookieKey) || "").trim();
  if (!cookie) {
    ctx.notify({
      title: "V2EX",
      subtitle: "没有 Cookie",
      body: "先打开一次 V2EX 日常任务页保存 Cookie"
    });
    return;
  }

  const dailyUrl = "https://" + CFG.host + "/mission/daily";

  let r1;
  try {
    // 第 1 步：取 daily 页，拿 once
    r1 = await httpGet(ctx, dailyUrl, cookie, "https://" + CFG.host + "/");
  } catch (e) {
    ctx.notify({ title: "V2EX", subtitle: "签到失败", body: String((e && e.message) || e) });
    return;
  }
  const html = r1.body || "";

  // 未登录：页面会跳登录
  if (html.indexOf("/signin") !== -1 && html.indexOf("每日登录奖励") === -1) {
    ctx.notify({
      title: "V2EX",
      subtitle: "Cookie 已失效",
      body: "请重新登录 V2EX 后再打开一次日常任务页"
    });
    return;
  }

  // 今天已领过：daily 页显示“每日登录奖励已领取”，且没有 redeem 链接
  if (html.indexOf("每日登录奖励已领取") !== -1) {
    ctx.notify({ title: "V2EX", subtitle: "今日已领取", body: "不用再领了" });
    return;
  }

  const m = html.match(/\/mission\/daily\/redeem\?once=(\d+)/);
  if (!m) {
    ctx.notify({
      title: "V2EX",
      subtitle: "签到失败",
      body: "未找到 once，页面结构可能变了"
    });
    return;
  }

  try {
    // 第 2 步：领奖励（抓包里这步返回 302 回跳 daily）
    await httpGet(ctx, dailyUrl + "/redeem?once=" + m[1], cookie, dailyUrl);

    // 第 3 步：再取 daily 页验证，不依赖客户端是否自动跟随 302
    const r3 = await httpGet(ctx, dailyUrl, cookie, dailyUrl);
    const html3 = r3.body || "";

    const ok = html3.match(/已成功领取每日登录奖励\s*(\d+)\s*铜币/);
    if (ok) {
      ctx.notify({
        title: "V2EX",
        subtitle: "签到成功",
        body: "已领取每日登录奖励 " + ok[1] + " 铜币"
      });
    } else if (html3.indexOf("每日登录奖励已领取") !== -1) {
      ctx.notify({ title: "V2EX", subtitle: "签到成功", body: "每日登录奖励已领取" });
    } else if (html3.indexOf("/signin") !== -1) {
      ctx.notify({
        title: "V2EX",
        subtitle: "Cookie 已失效",
        body: "请重新登录 V2EX 后再打开一次日常任务页"
      });
    } else {
      ctx.notify({
        title: "V2EX",
        subtitle: "签到结果未知",
        body: "请打开 V2EX 日常任务页确认"
      });
    }
  } catch (e) {
    ctx.notify({ title: "V2EX", subtitle: "签到失败", body: String((e && e.message) || e) });
  }
}

// 分发：有 ctx.request 就是浏览器请求触发的捕获；没有就是定时任务。
export default async function (ctx) {
  if (ctx.request) {
    await captureCookie(ctx);
  } else {
    await checkIn(ctx);
  }
}
