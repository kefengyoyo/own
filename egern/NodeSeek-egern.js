// NodeSeek 签到（Egern 版）
// 同一个文件用于 http_response（抓 Cookie）和 schedule（签到）
const TITLE = "NodeSeek🎉";
const STORE_KEY = "nodeseek_headers";
const DEFAULT_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

const isTrue = (v) => ["true", "1", "yes", "on"].includes(String(v || "").trim().toLowerCase());

function notify(ctx, subtitle, body) {
  console.log(`[${TITLE}] ${subtitle}: ${body}`);
  ctx.notify({ title: TITLE, subtitle, body });
}

function capture(ctx) {
  if (!isTrue(ctx.env.ENABLE_CAPTURE)) return;
  if (ctx.response.status !== 200) return; // 忽略挑战页，不覆盖已存 Cookie
  const h = ctx.request.headers;
  const cookie = h.get("cookie") || "";
  if (!cookie.includes("pjwt=")) {
    notify(ctx, "Cookie 失败", "没有 pjwt=，请确认已登录");
    return;
  }
  ctx.storage.setJSON(STORE_KEY, {
    Cookie: cookie,
    "User-Agent": h.get("user-agent") || "",
    "Accept-Language": h.get("accept-language") || ""
  });
  notify(ctx, "Cookie 成功", "已保存，请关闭 Cookie 捕获");
}

async function checkIn(ctx) {
  const saved = ctx.storage.getJSON(STORE_KEY);
  if (!saved || !String(saved.Cookie).includes("pjwt=")) {
    notify(ctx, "缺少 Cookie", "请打开捕获并访问 NodeSeek 个人页面");
    return;
  }
  const fixed = isTrue(ctx.env.FIXED_LEGS);
  const options = {
    headers: {
      Accept: "*/*",
      "Accept-Language": saved["Accept-Language"] || "zh-CN,zh-Hans;q=0.9",
      "Content-Type": "text/plain;charset=UTF-8",
      Origin: "https://www.nodeseek.com",
      Referer: "https://www.nodeseek.com/board",
      "User-Agent": saved["User-Agent"] || DEFAULT_UA,
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
      Cookie: saved.Cookie
    },
    body: "",
    timeout: 30000
  };
  if (ctx.env.NODE) options.policy = ctx.env.NODE;

  let status, text, mitigated;
  try {
    const res = await ctx.http.post(
      `https://www.nodeseek.com/api/attendance?random=${!fixed}`, options);
    status = res.status;
    mitigated = res.headers.get("cf-mitigated");
    text = await res.text();
  } catch (e) {
    notify(ctx, "网络错误", String((e && e.message) || e));
    return;
  }

  let message = "";
  try { message = JSON.parse(text).message || ""; } catch (e) {}

  if (/已.*签到|重复/.test(message)) {
    notify(ctx, "今日已签到", message);
  } else if (status >= 200 && status < 300) {
    notify(ctx, "签到成功", message || "签到完成");
  } else if (status === 403 && (mitigated === "challenge" || /Just a moment|challenge-platform/i.test(text))) {
    notify(ctx, "被 Cloudflare 拦截", "请重新过验证并抓取 Cookie，并确认出口 IP 一致");
  } else {
    notify(ctx, "签到失败", `HTTP ${status}：${message || text.slice(0, 120)}`);
  }
}

export default async function (ctx) {
  if (ctx.response) capture(ctx);
  else await checkIn(ctx);
}
