// V2EX 每日签到（Loon 版，按抓包重写）
// 抓包依据：2026-12-22 10:22 QX 抓包，Safari，edge.v2ex.com，MITM：
//   02:22:12 GET https://edge.v2ex.com/mission/daily
//   02:22:19 GET https://edge.v2ex.com/mission/daily/redeem?once=32461
//   02:22:20 GET https://edge.v2ex.com/mission/daily （redeem 302 回跳）
//   结果：页面显示“已成功领取每日登录奖励 10 铜币”
// 流程（定时模式，严格按抓包三步走）：
//   GET /mission/daily 取 once → GET /mission/daily/redeem?once=xxx
//   → 再 GET /mission/daily 验证，页面含“已成功领取每日登录奖励 N 铜币”即成功
// 两种用法（同一个文件）：
//   1. 重写抓 Cookie：打开 V2EX 日常任务页/个人主页时自动保存 Cookie
//      （edge.v2ex.com 和 www.v2ex.com 的 /mission、/member 都触发）
//   2. 定时签到：每天 00:10 自动跑（插件里 CRON 可改）
//
// 安装：把本文件和 V2EX-签到.lpx 传到仓库根目录覆盖，Loon 里更新插件、
//   重启隧道；再用已登录的 Safari 打开一次 https://edge.v2ex.com/mission/daily
//   保存 Cookie。Cookie 存在本地持久化里（key 见 COOKIE_KEY），不写在脚本里。
// 与模板（curtinp118 v2ex.lpx）的区别：
//   - 模板只认 www.v2ex.com，抓包证明实际走的是 edge.v2ex.com，这里两个都认，
//     定时签到也走 edge；
//   - 模板用旧版 http-request / script-path 写法，这里用 Loon 3.5.1 新语法，
//     与已验证触发的 Simkl 插件同款；
//   - 定时从模板的 09:10 改成 00:10（与原有远程任务同一时间）；
//   - redeem 后多一次 GET /mission/daily 验证，不依赖客户端是否自动跟随 302。

var COOKIE_KEY = "V2EX_Cookie"; // 与常见写法一致，已保存的 Cookie 可直接复用
var HOST = "edge.v2ex.com";
var UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1";

var isQX = typeof $task !== "undefined";
var $store = {
  read: function (key) { return isQX ? $prefs.valueForKey(key) : $persistentStore.read(key); },
  write: function (val, key) { return isQX ? $prefs.setValueForKey(val, key) : $persistentStore.write(val, key); }
};

function notify(title, sub, body) {
  if (isQX) $notify(title, sub, body || "");
  else $notification.post(title, sub, body || "");
}

function getHeader(headers, name) {
  if (!headers) return "";
  if (headers[name] !== undefined) return headers[name];
  var target = name.toLowerCase();
  var keys = Object.keys(headers);
  for (var i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === target) return headers[keys[i]];
  }
  return "";
}

function httpGet(url, cookie, referer) {
  var headers = {
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-Hans",
    "User-Agent": UA,
    "Referer": referer
  };
  headers["Cookie"] = cookie;
  var req = { url: url, headers: headers };
  if (isQX && $task.fetch) {
    return $task.fetch(req).then(function (resp) {
      return { status: resp.statusCode, body: resp.body || "" };
    });
  }
  return new Promise(function (resolve, reject) {
    $httpClient.get(req, function (err, resp, body) {
      if (err) return reject(err);
      resolve({ status: resp.status, body: body || "" });
    });
  });
}

// ---------- 重写模式：抓 Cookie ----------
function captureCookie() {
  var url = ($request && $request.url) || "";
  var cookie = getHeader($request.headers || {}, "Cookie");
  // A2 是 V2EX 的登录会话 Cookie，没有它说明这次请求没带登录态
  if (cookie && cookie.indexOf("A2=") !== -1) {
    var old = $store.read(COOKIE_KEY) || "";
    if (old !== cookie) {
      $store.write(cookie, COOKIE_KEY);
      notify("V2EX", "Cookie 已保存", "定时签到可直接用");
    }
  } else {
    notify("V2EX", "未抓到 Cookie", "请确认已登录 V2EX 且 MITM 已开");
  }
  $done({});
}

// ---------- 定时模式：签到（按抓包三步走） ----------
async function main() {
  var cookie = ($store.read(COOKIE_KEY) || "").trim();
  if (!cookie) {
    notify("V2EX", "没有 Cookie", "先打开一次 V2EX 日常任务页保存 Cookie");
    return $done();
  }

  var dailyUrl = "https://" + HOST + "/mission/daily";

  // 第 1 步：取 daily 页，拿 once
  var r1 = await httpGet(dailyUrl, cookie, "https://" + HOST + "/");
  var html = r1.body || "";

  // 未登录：页面会跳登录
  if (html.indexOf("/signin") !== -1 && html.indexOf("每日登录奖励") === -1) {
    notify("V2EX", "Cookie 已失效", "请重新登录 V2EX 后再打开一次日常任务页");
    return $done();
  }

  // 今天已领过：daily 页显示“每日登录奖励已领取”，且没有 redeem 链接
  if (html.indexOf("每日登录奖励已领取") !== -1) {
    notify("V2EX", "今日已领取", "不用再领了");
    return $done();
  }

  var m = html.match(/\/mission\/daily\/redeem\?once=(\d+)/);
  if (!m) {
    notify("V2EX", "签到失败", "未找到 once，页面结构可能变了");
    return $done();
  }

  // 第 2 步：领奖励（抓包里这步返回 302 回跳 daily）
  await httpGet(
    dailyUrl + "/redeem?once=" + m[1],
    cookie,
    dailyUrl
  );

  // 第 3 步：再取 daily 页验证，不依赖客户端是否自动跟随 302
  var r3 = await httpGet(dailyUrl, cookie, dailyUrl);
  var html3 = r3.body || "";

  var ok = html3.match(/已成功领取每日登录奖励\s*(\d+)\s*铜币/);
  if (ok) {
    notify("V2EX", "签到成功", "已领取每日登录奖励 " + ok[1] + " 铜币");
  } else if (html3.indexOf("每日登录奖励已领取") !== -1) {
    notify("V2EX", "签到成功", "每日登录奖励已领取");
  } else if (html3.indexOf("/signin") !== -1) {
    notify("V2EX", "Cookie 已失效", "请重新登录 V2EX 后再打开一次日常任务页");
  } else {
    notify("V2EX", "签到结果未知", "请打开 V2EX 日常任务页确认");
  }
  $done();
}

// 分发：有 $request 就是浏览器请求触发的捕获；没有就是定时任务
if (typeof $request !== "undefined" && $request) {
  captureCookie();
} else {
  main().catch(function (e) {
    notify("V2EX", "签到失败", String((e && e.message) || e));
    $done();
  });
}
