/*********************************************
 * @name 每天60秒读懂世界（修复版）
 * @version 2.0.0
 * @desc 修复：原版首选源 jun.la/news.html 已被作者设为密码保护，
 *       备用源 designnavs.com/60s 停在 2024-09，长图接口 03c3/2xb
 *       冻在 2026-03-20，导致通知一直是旧闻。
 *       本版改走 jun.la/60snews 列表页 + 文章页（实测当日更新），
 *       不再依赖已死的长图接口；通知只带文字 + 当日头图。
 * @cron 30 9 * * *（每天 09:30）
 *
 * Loon 配置（[Script]）：
 *   cron "30 9 * * *" script-path=https://raw.githubusercontent.com/kefengyoyo/own/main/60s.js, timeout=30, tag=每天60秒读懂世界
 * QX 配置（[task_local]）：
 *   30 9 * * * https://raw.githubusercontent.com/kefengyoyo/own/main/60s.js, tag=每天60秒读懂世界, enabled=true
 *********************************************/

const LIST_URL = "https://www.jun.la/60snews/";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

const isQX = typeof $task !== "undefined";
const isLoon = typeof $loon !== "undefined" || (typeof $httpClient !== "undefined" && !isQX);

// ---------- 跨端 http（跟随 301/302 跳转，最多 5 次） ----------
function httpGet(url, _redirects) {
  _redirects = _redirects || 0;
  return new Promise((resolve, reject) => {
    if (isQX) {
      $task.fetch({ url, method: "GET", headers: { "User-Agent": UA } }).then(
        (resp) => {
          if (resp.statusCode >= 200 && resp.statusCode < 300) resolve(resp.body);
          else reject(new Error("HTTP " + resp.statusCode + " " + url));
        },
        (err) => reject(new Error(String(err)))
      );
    } else {
      $httpClient.get({ url, headers: { "User-Agent": UA } }, (err, resp, body) => {
        if (err) return reject(new Error(String(err)));
        const code = resp.status;
        const headers = resp.headers || {};
        const loc = headers.Location || headers.location || headers.LOCATION;
        if (code >= 300 && code < 400 && loc && _redirects < 5) {
          let next = loc;
          if (next.indexOf("http") !== 0) {
            try { next = new URL(next, url).toString(); } catch (e) { return reject(new Error("Bad redirect " + next)); }
          }
          return resolve(httpGet(next, _redirects + 1));
        }
        if (code >= 200 && code < 300) resolve(body);
        else reject(new Error("HTTP " + code + " " + url));
      });
    }
  });
}

// ---------- 跨端通知 ----------
function notify(title, subtitle, body, openUrl, mediaUrl) {
  const opts = {};
  if (openUrl) opts["open-url"] = openUrl;
  if (mediaUrl) opts["media-url"] = mediaUrl;
  if (isQX) {
    $notify(title, subtitle, body, opts);
  } else {
    $notification.post(title, subtitle, body, opts);
  }
}

// ---------- 工具 ----------
function stripTags(s) {
  return s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}
function todayMD() {
  const d = new Date();
  return (d.getMonth() + 1) + "月" + d.getDate() + "日";
}
function todayYMD() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "年" + m + "月" + day + "日";
}

// ---------- 主逻辑 ----------
async function main() {
  // 1. 拉列表页，取最新一篇
  const listHtml = await httpGet(LIST_URL);
  const artMatch = listHtml.match(/<article[^>]*id="post-(\d+)"[^>]*>([\s\S]*?)<\/article>/);
  if (!artMatch) throw new Error("列表页未找到文章");
  const artBody = artMatch[2];
  const linkMatch = artBody.match(/<h2 class="entry-title"><a href="([^"]+)"[^>]*>([^<]+)<\/a><\/h2>/);
  if (!linkMatch) throw new Error("列表页未找到文章链接");
  const articleUrl = linkMatch[1];
  const articleTitle = stripTags(linkMatch[2]);
  const bannerMatch = artBody.match(/data-src="(https:\/\/pic\.jun\.ink[^"]+)"/);
  const banner = bannerMatch ? bannerMatch[1] : "";

  // 2. 日期校验：标题形如 "12月24日，星期四，在这里每天60秒读懂世界！"
  const dateInTitle = (articleTitle.match(/(\d{1,2}月\d{1,2}日)/) || [])[1] || "";
  const today = todayMD();
  if (!dateInTitle || dateInTitle !== today) {
    notify(
      "每天60秒读懂世界",
      "今日未更新",
      "最新一篇是 " + (dateInTitle || "未知日期") + "（今天 " + today + "），请稍后再试。\n" + articleTitle,
      articleUrl,
      banner
    );
    return;
  }

  // 3. 拉文章页，取 15 条新闻 + 每日金句
  const artHtml = await httpGet(articleUrl);
  const pMatches = [...artHtml.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)];
  const news = [];
  let quote = "";
  for (const m of pMatches) {
    const t = stripTags(m[1]);
    if (!t) continue;
    if (/^\d{1,2}、/.test(t)) news.push(t);
    else if (t.indexOf("【每日金句】") === 0) quote = t;
  }
  if (news.length === 0) throw new Error("文章页未解析到新闻条目");

  // 4. 发通知：标题 + 金句当副标题 + 15 条正文
  const body = news.join("\n");
  notify(articleTitle, quote || "每天60秒读懂世界", body, "", banner);
}

main()
  .catch((e) => {
    notify("每天60秒读懂世界", "获取失败", "原因：" + (e && e.message ? e.message : String(e)) + "\n请检查网络或稍后重试。", "", "");
  })
  .finally(() => {
    if (typeof $done === "function") $done();
  });
