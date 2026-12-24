// Simkl get-cookie + 定时访问（三端版：Loon / QX）
// Egern 版见同目录 simkl_visit_egern.js——Egern 2.x 脚本是 ES module，
// 用 export default + ctx（ctx.storage / ctx.notify / ctx.http），
// 不能和 Loon/QX 的经典脚本写进同一个文件（export 语法在经典脚本里会解析失败）。
//
// 用法：
//   Loon：Simkl_visit.plugin 已指向本文件，传仓库覆盖后更新插件、重启隧道。
//   QX：把本文件放进手机 Quantumult X/Scripts，配置里加：
//     [rewrite_local]
//     ^https://simkl\.com/ url script-request-header simkl_visit.js
//     [task_local]
//     0 8 * * * simkl_visit.js, tag=Simkl 定时访问
//     并在 [mitm] hostname 里加上 simkl.com, *.simkl.com。
//     （会替代原来那个 simkl_visit_qx.js 定时任务，Cookie 共用同一个 key，
//      之前存下的 Cookie 不用重抓。）
//
// 逻辑（与 2026-12-23 08:21 修复版一致，只换了平台适配层）：
//   浏览器请求触发 → 读请求头里的 Cookie 保存到本地，顺带存一份请求头画像；
//   定时任务触发 → 用存下的 Cookie 访问 https://simkl.com/ 验证会话是否还有效。
//   没带可用 Cookie 时不再静默退出，改为节流提醒一次，区分“没触发”和“没 Cookie”。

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

// ---------- 平台适配（Loon / QX） ----------
// QX 有 $task / $prefs / $notify / $task.fetch；
// Loon 用 $persistentStore / $notification / $httpClient。
// 这里只区分 QX 与非 QX：非 QX 分支就是 Loon。
var isQX = typeof $task !== "undefined";

var $store = {
  read: function (key) {
    try {
      return isQX ? $prefs.valueForKey(key) : $persistentStore.read(key);
    } catch (_) {
      return "";
    }
  },
  write: function (val, key) {
    try {
      if (isQX) $prefs.setValueForKey(val, key);
      else $persistentStore.write(val, key);
    } catch (_) {}
  }
};

function done(v) {
  try { $done(v || {}); } catch (_) { try { $done(); } catch (__) {} }
}

function notify(title, sub, body) {
  try {
    if (isQX) $notify(title, sub || "", body || "");
    else $notification.post(title, sub || "", body || "");
  } catch (_) {}
}

// 统一的 GET：QX 用 $task.fetch（Promise），Loon 用 $httpClient.get（回调）。
// Loon 分支保留 auto-cookie 与 alpn h1，这两个是 Loon 才有的选项。
function httpGet(url, headers) {
  if (isQX) {
    return $task.fetch({ url: url, headers: headers }).then(function (resp) {
      return { status: resp.statusCode, body: resp.body || "" };
    });
  }
  return new Promise(function (resolve, reject) {
    $httpClient.get(
      {
        url: url,
        timeout: CFG.timeout,
        headers: headers,
        // Build 662+：允许 Loon HTTP Client 自动维护 Set-Cookie。
        "auto-cookie": true,
        // 使用 h1，避免部分站点边缘设备对后台 h2 指纹的差异。
        alpn: "h1"
      },
      function (error, response, data) {
        if (error) return reject(error);
        resolve({
          status: response && response.status ? response.status : 0,
          body: data ? String(data) : ""
        });
      }
    );
  });
}

// ---------- 通用小工具 ----------

// 节流提醒：同一 key 在间隔内只发一次，返回是否真的发了
function notifyThrottled(key, intervalMs, title, sub, body) {
  try {
    var last = parseInt($store.read(key) || "0", 10) || 0;
    var now = Date.now();
    if (now - last < intervalMs) return false;
    $store.write(String(now), key);
    notify(title, sub, body);
    return true;
  } catch (_) {
    notify(title, sub, body);
    return true;
  }
}

function getHeader(headers, name) {
  if (!headers) return "";
  if (headers[name] !== undefined) return headers[name];

  const target = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === target) return headers[keys[i]];
  }
  return "";
}

function isSimklUrl(url) {
  return /^https:\/\/simkl\.com(?:\/|$)/i.test(url || "");
}

function isUsefulCookie(cookie) {
  if (!cookie) return false;

  // 至少应该是 key=value 形式。
  // 不强制要求 cf_clearance，因为正常登录会话不一定每次都有它。
  return /(^|;\s*)[^=\s;]+=[^;]*/.test(cookie);
}

function shortUrl(url) {
  try {
    return String(url || "").replace(/^https:\/\/simkl\.com/i, "") || "/";
  } catch (_) {
    return "/";
  }
}

// ---------- 重写模式：从浏览器请求里抓 Cookie ----------
function saveCookieFromBrowser() {
  const req = (typeof $request !== "undefined" && $request) || {};
  const url = req.url || "";

  if (!isSimklUrl(url)) {
    return done({});
  }

  // 捕获 GET 和 POST：Cloudflare 的 /cdn-cgi/rum 信标是 POST，同样带同源 Cookie。
  // 方法判断放脚本里做，插件/重写侧不再只放行 GET，避免漏掉信标请求。
  const method = String(req.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "POST") {
    return done({});
  }

  const headers = req.headers || {};
  const cookie = getHeader(headers, "Cookie");

  console.log("[Simkl] Capture request: " + url);
  console.log("[Simkl] method=" + method);
  console.log("[Simkl] cookiePresent=" + (!!cookie));

  /*
   * 关键修复（之前是静默返回，用户根本不知道脚本跑没跑）：
   * 本次请求没有可用 Cookie 时，不再无声退出，改为节流提醒一次，
   * 让用户能区分“脚本没触发”和“触发了但请求里没带 Cookie”。
   * 旧 Cookie 仍然不被覆盖。
   */
  if (!isUsefulCookie(cookie)) {
    console.log("[Simkl] No usable Cookie; keep existing stored Cookie.");
    notifyThrottled(
      CFG.lastNoCookieNotifyKey,
      CFG.notifyIntervalMs,
      "Simkl 捕获已触发",
      "未发现 Cookie · " + method + " " + shortUrl(url),
      "这次请求里没有登录 Cookie，旧 Cookie 未覆盖。请确认是在已登录 Simkl 的 Safari 里打开，而不是未登录的内置浏览器。"
    );
    return done({});
  }

  const profile = {
    "User-Agent": getHeader(headers, "User-Agent") || CFG.fallbackUA,
    "Accept":
      getHeader(headers, "Accept") ||
      "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language":
      getHeader(headers, "Accept-Language") ||
      "zh-CN,zh-Hans;q=0.9,en;q=0.8"
  };

  const oldCookie = $store.read(CFG.cookieKey) || "";

  $store.write(cookie, CFG.cookieKey);
  $store.write(JSON.stringify(profile), CFG.profileKey);

  const hasCF = /(?:^|;\s*)cf_clearance=/i.test(cookie);
  const changed = cookie !== oldCookie;

  console.log(
    "[Simkl] Cookie " +
      (changed ? "saved" : "unchanged") +
      "; length=" +
      cookie.length +
      "; has_cf_clearance=" +
      hasCF +
      "; ua=" +
      profile["User-Agent"]
  );

  if (changed) {
    notify(
      "Simkl Cookie 已更新",
      hasCF ? "Cookie + cf_clearance 已保存" : "Cookie 已保存",
      hasCF
        ? "浏览器会话捕获成功。"
        : "已保存登录 Cookie；未发现 cf_clearance。"
    );
  } else {
    // Cookie 没变是正常情况（同一次页面加载会触发多次），只节流提醒一次
    notifyThrottled(
      CFG.lastUnchangedNotifyKey,
      CFG.notifyIntervalMs,
      "Simkl Cookie 已刷新",
      hasCF ? "Cookie + cf_clearance 已保存" : "Cookie 已保存",
      "与已保存的 Cookie 一致，无需更新。"
    );
  }

  done({});
}

// ---------- 定时模式：用存下的 Cookie 访问一次，验证会话 ----------
function runVisit() {
  const cookie = $store.read(CFG.cookieKey) || "";

  if (!cookie) {
    notify(
      "Simkl 定时访问",
      "没有保存的 Cookie",
      "请先用 Safari 打开 simkl.com，让 Loon 捕获登录会话。"
    );
    return done({});
  }

  let profile = {};
  try {
    profile = JSON.parse($store.read(CFG.profileKey) || "{}");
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

  console.log(
    "[Simkl] Visiting " +
      CFG.visitUrl +
      "; ua=" +
      headers["User-Agent"] +
      "; has_cf_clearance=" +
      /(?:^|;\s*)cf_clearance=/i.test(cookie)
  );

  httpGet(CFG.visitUrl, headers).then(
    function (res) {
      const status = res.status;
      const body = res.body || "";

      $store.write(new Date().toISOString(), CFG.lastRunKey);

      console.log(
        "[Simkl] Visit finished. status=" +
          status +
          ", bodyLength=" +
          body.length
      );

      if (status === 403) {
        const cfPage = /Just a moment|cf-chl-|Cloudflare/i.test(body);

        console.log("[Simkl] 403 detected; Cloudflare challenge=" + cfPage);

        /*
         * 不再把这个 403 当成 Cookie 获取失败。
         * Cookie 已经由浏览器请求独立保存。
         */
        notify(
          "Simkl 后台访问被拦截",
          "HTTP 403",
          cfPage
            ? "Cookie 已保存；Simkl 首页的 Cloudflare 验证拒绝了 Loon 后台请求。"
            : "Cookie 已保存，但 Simkl 拒绝了后台请求。"
        );

        return done({});
      }

      if (status >= 200 && status < 400) {
        notify(
          "Simkl 定时访问成功",
          "HTTP " + status,
          "Cookie 会话仍可正常访问。"
        );
      } else {
        notify(
          "Simkl 定时访问异常",
          "HTTP " + status,
          "Cookie 捕获功能不受此次后台访问状态影响。"
        );
      }

      done({});
    },
    function (error) {
      console.log("[Simkl] Request error: " + JSON.stringify(error));
      notify("Simkl 定时访问失败", "网络请求错误", String(error));
      done({});
    }
  );
}

/*
 * 分发：
 * 有 $request 就是浏览器请求触发的捕获；没有 $request 就是定时任务的后台访问。
 * 之前要求 $request.headers 必须存在，headers 为空时会被误判成定时任务；
 * 现在只看 $request 本身有没有，headers 缺失也在捕获分支里处理。
 */
if (typeof $request !== "undefined" && $request) {
  saveCookieFromBrowser();
} else {
  runVisit();
}
