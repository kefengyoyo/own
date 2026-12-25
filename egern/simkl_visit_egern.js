// Simkl get-cookie + 定时访问（Egern 版）
//
// Egern 2.x 的脚本是 ES module：export default async function (ctx)，
// 不能用 Loon / QX 那套 $persistentStore / $notification / $httpClient / $done / $request。
// 对照官方文档（egernapp.com/docs/javascript-api）：
//   存储    ctx.storage.get(key) / .set(key, value)
//   通知    ctx.notify({ title, subtitle, body })
//   请求    ctx.http.get(url, { headers, timeout }) → Promise<Response>，resp.status / await resp.text()
//   请求脚本里 ctx.request：.method / .url / .headers.get(name)（Headers 对象，大小写不敏感）
//   定时脚本里 ctx.request 是 undefined，靠这个分发；ctx.cron 是当前 cron 表达式。
// 逻辑与 Loon/QX 版 simkl_visit.js 完全一致：浏览器请求触发抓 Cookie，
// 定时触发用存下的 Cookie 访问一次验证会话；没带可用 Cookie 时节流提醒一次。
//
// 配置（加到 Egern 配置文件的 scriptings 里，MITM 主机名里加 simkl.com 与 *.simkl.com）：
//   scriptings:
//     - http_request:
//         name: "Simkl 捕获 Cookie"
//         match: "^https://simkl\\.com/"
//         script_url: "https://raw.githubusercontent.com/kefengyoyo/own/main/egern/simkl_visit_egern.js"
//         timeout: 10
//     - schedule:
//         name: "Simkl 定时访问"
//         cron: "0 8 * * *"
//         script_url: "https://raw.githubusercontent.com/kefengyoyo/own/main/egern/simkl_visit_egern.js"
//         timeout: 30
// 注意：Egern 的存储与 Loon/QX 不互通，三个端各存各的 Cookie，
// 切到 Egern 后要先用已登录 Simkl 的 Safari 打开一次 simkl.com 重新抓。

const CFG = {
  cookieKey: "simkl_cookie",
  profileKey: "simkl_header_profile",
  lastRunKey: "simkl_last_run",
  lastNoCookieNotifyKey: "simkl_last_nocookie_notify",
  lastUnchangedNotifyKey: "simkl_last_unchanged_notify",
  visitUrl: "https://simkl.com/",
  timeout: 15000,
  // 同一类提醒 6 小时内只发一次，避免一次页面加载触发多次请求时刷屏
  notifyIntervalMs: 6 * 60 * 60 * 1000,
  fallbackUA:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5.2 Mobile/15E148 Safari/604.1"
};

function isSimklUrl(url) {
  return /^https:\/\/simkl\.com(?:\/|$)/i.test(url || "");
}

function isUsefulCookie(cookie) {
  if (!cookie) return false;
  // 至少应该是 key=value 形式；不强制要求 cf_clearance。
  return /(^|;\s*)[^=\s;]+=[^;]*/.test(cookie);
}

function shortUrl(url) {
  try {
    return String(url || "").replace(/^https:\/\/simkl\.com/i, "") || "/";
  } catch (_) {
    return "/";
  }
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

// ---------- 重写模式：从浏览器请求里抓 Cookie ----------
async function saveCookieFromBrowser(ctx) {
  const req = ctx.request || {};
  const url = req.url || "";

  if (!isSimklUrl(url)) return;

  // 捕获 GET 和 POST：Cloudflare 的 /cdn-cgi/rum 信标是 POST，同样带同源 Cookie。
  const method = String(req.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "POST") return;

  const headers = req.headers;
  const cookie = (headers && headers.get("Cookie")) || "";

  // 本次请求没有可用 Cookie 时不再静默退出，改为节流提醒一次，
  // 区分“脚本没触发”和“触发了但请求里没带 Cookie”。旧 Cookie 不被覆盖。
  if (!isUsefulCookie(cookie)) {
    notifyThrottled(
      ctx,
      CFG.lastNoCookieNotifyKey,
      CFG.notifyIntervalMs,
      "Simkl 捕获已触发",
      "未发现 Cookie · " + method + " " + shortUrl(url),
      "这次请求里没有登录 Cookie，旧 Cookie 未覆盖。请确认是在已登录 Simkl 的 Safari 里打开，而不是未登录的内置浏览器。"
    );
    return;
  }

  const profile = {
    "User-Agent": (headers && headers.get("User-Agent")) || CFG.fallbackUA,
    "Accept":
      (headers && headers.get("Accept")) ||
      "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language":
      (headers && headers.get("Accept-Language")) ||
      "zh-CN,zh-Hans;q=0.9,en;q=0.8"
  };

  const oldCookie = ctx.storage.get(CFG.cookieKey) || "";

  ctx.storage.set(CFG.cookieKey, cookie);
  ctx.storage.set(CFG.profileKey, JSON.stringify(profile));

  const hasCF = /(?:^|;\s*)cf_clearance=/i.test(cookie);
  const changed = cookie !== oldCookie;

  if (changed) {
    ctx.notify({
      title: "Simkl Cookie 已更新",
      subtitle: hasCF ? "Cookie + cf_clearance 已保存" : "Cookie 已保存",
      body: hasCF ? "浏览器会话捕获成功。" : "已保存登录 Cookie；未发现 cf_clearance。"
    });
  } else {
    // Cookie 没变是正常情况（同一次页面加载会触发多次），只节流提醒一次
    notifyThrottled(
      ctx,
      CFG.lastUnchangedNotifyKey,
      CFG.notifyIntervalMs,
      "Simkl Cookie 已刷新",
      hasCF ? "Cookie + cf_clearance 已保存" : "Cookie 已保存",
      "与已保存的 Cookie 一致，无需更新。"
    );
  }
}

// ---------- 定时模式：用存下的 Cookie 访问一次，验证会话 ----------
async function runVisit(ctx) {
  const cookie = ctx.storage.get(CFG.cookieKey) || "";

  if (!cookie) {
    ctx.notify({
      title: "Simkl 定时访问",
      subtitle: "没有保存的 Cookie",
      body: "请先用 Safari 打开 simkl.com，让 Egern 捕获登录会话。"
    });
    return;
  }

  let profile = {};
  try {
    profile = JSON.parse(ctx.storage.get(CFG.profileKey) || "{}");
  } catch (_) {
    profile = {};
  }

  const headers = Object.assign(
    {
      "User-Agent": CFG.fallbackUA,
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "zh-CN,zh-Hans;q=0.9,en;q=0.8"
    },
    profile,
    {
      "Cache-Control": "no-cache",
      Pragma: "no-cache"
    }
  );
  headers["Cookie"] = cookie;

  let resp;
  try {
    resp = await ctx.http.get(CFG.visitUrl, {
      headers,
      timeout: CFG.timeout
    });
  } catch (e) {
    ctx.notify({
      title: "Simkl 定时访问失败",
      subtitle: "网络请求错误",
      body: String((e && e.message) || e)
    });
    return;
  }

  const status = resp.status;
  const body = await resp.text();

  ctx.storage.set(CFG.lastRunKey, new Date().toISOString());

  if (status === 403) {
    const cfPage = /Just a moment|cf-chl-|Cloudflare/i.test(body);
    // 403 不当成 Cookie 获取失败，Cookie 已经由浏览器请求独立保存。
    ctx.notify({
      title: "Simkl 后台访问被拦截",
      subtitle: "HTTP 403",
      body: cfPage
        ? "Cookie 已保存；Simkl 首页的 Cloudflare 验证拒绝了 Egern 后台请求。"
        : "Cookie 已保存，但 Simkl 拒绝了后台请求。"
    });
    return;
  }

  if (status >= 200 && status < 400) {
    ctx.notify({
      title: "Simkl 定时访问成功",
      subtitle: "HTTP " + status,
      body: "Cookie 会话仍可正常访问。"
    });
  } else {
    ctx.notify({
      title: "Simkl 定时访问异常",
      subtitle: "HTTP " + status,
      body: "Cookie 捕获功能不受此次后台访问状态影响。"
    });
  }
}

// 分发：有 ctx.request 就是浏览器请求触发的捕获；没有就是定时任务。
export default async function (ctx) {
  if (ctx.request) {
    await saveCookieFromBrowser(ctx);
  } else {
    await runVisit(ctx);
  }
}
