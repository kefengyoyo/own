/**
 * V2EX 每日签到 - Egern 原生脚本（Cookie 获取修复版）
 *
 * - http_request 脚本：访问 v2ex.com 页面时，从请求头提取 Cookie 并保存。
 * - schedule 脚本：定时读取 Cookie 完成签到。
 *
 * 修复点：
 *  1. 兼容 headers 为 Headers 对象 / 普通对象，大小写不敏感。
 *  2. storage 读写统一 await，兼容同步/异步实现。
 *  3. 只在 Cookie 含登录凭证（A2/A2O）时覆盖，避免被图片/静态资源请求的空 Cookie 污染。
 *  4. 增加调试日志（请求 URL、头名称、Cookie 长度）。
 *  5. 通知/保存逻辑不再因 Cookie 相同而无反馈，首次必定提示。
 */

const COOKIE_KEY = "V2EX_Cookie";

const COMMON_HEADERS = {
  "Accept": "*/*",
  "Accept-Language": "en,zh-CN;q=0.9,zh;q=0.8",
  "Cache-Control": "max-age=0",
  "Pragma": "no-cache",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Referer": "https://www.v2ex.com/"
};

function buildHeaders(cookie) {
  return Object.assign({}, COMMON_HEADERS, { Cookie: cookie });
}

/* ---------- 工具函数 ---------- */

function getHeader(headers, name) {
  if (!headers) return "";
  const lower = name.toLowerCase();
  if (typeof headers.get === "function") {
    return headers.get(name) || headers.get(lower) || "";
  }
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === lower) {
      const v = headers[k];
      return Array.isArray(v) ? v.join("; ") : (v || "");
    }
  }
  return "";
}

function headerNames(headers) {
  try {
    if (!headers) return [];
    if (typeof headers.keys === "function") return Array.from(headers.keys());
    if (typeof headers.entries === "function") return Array.from(headers.entries()).map(e => e[0]);
    return Object.keys(headers);
  } catch (e) {
    return [];
  }
}

function hasLoginCookie(cookie) {
  return /(?:^|;\s*)A2O?=/.test(cookie || "");
}

async function storeGet(ctx, key) {
  try {
    const v = await ctx.storage.get(key);
    return v || "";
  } catch (e) {
    console.log(`[V2EX] storage.get error: ${e && e.message}`);
    return "";
  }
}

async function storeSet(ctx, key, val) {
  try {
    await ctx.storage.set(key, val);
    return true;
  } catch (e) {
    console.log(`[V2EX] storage.set error: ${e && e.message}`);
    return false;
  }
}

function notify(ctx, opts) {
  try { ctx.notify(opts); } catch (e) { console.log(`[V2EX] notify error: ${e && e.message}`); }
}

/* ---------- 签到逻辑 ---------- */

async function fetchText(ctx, url, cookie) {
  const resp = await ctx.http.get(url, { headers: buildHeaders(cookie) });
  const body = await resp.text();
  console.log(`[V2EX] ${url} -> ${resp.status} (${body.length} bytes)`);
  return body;
}

function formatBalance(html) {
  try {
    const block = html.match(/balance_area bigger[\s\S]*?<\/div>/);
    if (!block) return "";
    const gold   = (block[0].match(/(\d+)\s*<img.*?alt="G"/) || [])[1] || "0";
    const silver = (block[0].match(/(\d+)\s*<img.*?alt="S"/) || [])[1] || "0";
    const bronze = (block[0].match(/(\d+)\s*<img.*?alt="B"/) || [])[1] || "0";
    return `${gold} 金币, ${silver} 银币, ${bronze} 铜币`;
  } catch (e) {
    return "";
  }
}

async function getOnce(ctx, cookie) {
  const html = await fetchText(ctx, "https://www.v2ex.com/mission/daily", cookie);
  if (!html) return { once: "", logged_in: false, already: false, days: "?" };
  if (html.includes("你要查看的页面需要先登录") || html.includes("需要先登录")) {
    return { once: "", logged_in: false, already: false, days: "?" };
  }
  const daysMatch = html.match(/已连续登录\s*(\d+)\s*天/);
  const days = daysMatch ? daysMatch[1] : "?";
  if (html.includes("每日登录奖励已领取")) {
    return { once: "", logged_in: true, already: true, days };
  }
  const onceMatch = html.match(/once=(\d+)/);
  return { once: onceMatch ? onceMatch[1] : "", logged_in: true, already: false, days };
}

async function queryBalance(ctx, cookie) {
  const html = await fetchText(ctx, "https://www.v2ex.com/balance", cookie);
  const rewardMatch = html.match(/\d+ 的每日登录奖励 \d+ 铜币/);
  const bonusMatch  = html.match(/每日登录奖励\s*([+-]?\d+)\s*铜币/);
  return {
    reward:  rewardMatch ? rewardMatch[0] : "",
    bonus:   bonusMatch  ? bonusMatch[1]  : "",
    balance: formatBalance(html)
  };
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function doCheckin(ctx, cookie, attempt = 0, maxRetry = 3) {
  console.log(`[V2EX] Attempt ${attempt + 1}/${maxRetry}`);
  try {
    const info = await getOnce(ctx, cookie);

    if (!info.logged_in) {
      notify(ctx, { title: "V2EX", subtitle: "Cookie 已失效", body: "请重新访问 V2EX 个人主页更新 Cookie" });
      return;
    }

    if (info.already) {
      const q = await queryBalance(ctx, cookie);
      let body = `连续签到 ${info.days} 天`;
      if (q.balance) body += `\n${q.balance}`;
      notify(ctx, { title: "V2EX 今日已签到", body });
      return;
    }

    if (!info.once) {
      if (attempt + 1 < maxRetry) {
        await sleep(3000);
        return doCheckin(ctx, cookie, attempt + 1, maxRetry);
      }
      notify(ctx, { title: "V2EX 签到失败", body: "未找到 once 码，已达最大重试次数" });
      return;
    }

    console.log(`[V2EX] once=${info.once} | 连续 ${info.days} 天`);
    await fetchText(ctx, `https://www.v2ex.com/mission/daily/redeem?once=${info.once}`, cookie);
    const q = await queryBalance(ctx, cookie);
    let body = `连续签到 ${info.days} 天`;
    if (q.reward)  body += `\n${q.reward}`;
    if (q.balance) body += `\n余额 ${q.balance}`;
    notify(ctx, { title: "V2EX 签到成功", body });

  } catch (e) {
    const msg = (e && (e.message || String(e))) || "Unknown error";
    console.log(`[V2EX] Error: ${msg}`);
    if (attempt + 1 < maxRetry) {
      await sleep(3000);
      return doCheckin(ctx, cookie, attempt + 1, maxRetry);
    }
    notify(ctx, { title: "V2EX 网络错误", body: msg });
  }
}

/* ---------- 入口 ---------- */

export default async function (ctx) {
  const req = ctx.request || ctx.req;

  // ── 抓包模式：保存 Cookie ──────────────────────────────────────────
  if (req) {
    const url = req.url || "";
    const names = headerNames(req.headers);
    const cookie = getHeader(req.headers, "Cookie").trim();
    console.log(`[V2EX] capture ${url} | headers: ${names.join(",")} | cookie length: ${cookie.length}`);

    if (!cookie) {
      console.log("[V2EX] 请求头中没有 Cookie（可能是静态资源/未登录请求，或该域名未开启 MITM）");
      return;
    }

    const old = await storeGet(ctx, COOKIE_KEY);

    // 已有登录 Cookie，而新请求不含登录凭证 → 不覆盖
    if (hasLoginCookie(old) && !hasLoginCookie(cookie)) {
      console.log("[V2EX] 新 Cookie 不含登录凭证 (A2)，跳过覆盖");
      return;
    }

    if (old === cookie) {
      console.log("[V2EX] Cookie 未变化");
      return;
    }

    const ok = await storeSet(ctx, COOKIE_KEY, cookie);
    if (ok) {
      console.log(`[V2EX] Cookie saved (${cookie.length} chars, login=${hasLoginCookie(cookie)})`);
      notify(ctx, {
        title: "V2EX",
        body: hasLoginCookie(cookie)
          ? "Cookie 已更新，后续将自动签到"
          : "已保存 Cookie，但未检测到登录凭证(A2)，请确认已登录"
      });
    } else {
      notify(ctx, { title: "V2EX", body: "Cookie 保存失败，请查看脚本日志" });
    }
    return; // 透传请求，不修改
  }

  // ── 定时签到模式 ───────────────────────────────────────────────────
  console.log("[V2EX] ===== 签到开始 =====");
  const cookie = await storeGet(ctx, COOKIE_KEY);
  if (!cookie) {
    notify(ctx, { title: "V2EX", body: "未获取到 Cookie，请先登录并访问 V2EX 个人主页" });
    return;
  }
  await doCheckin(ctx, cookie);
  console.log("[V2EX] ===== 签到结束 =====");
}
