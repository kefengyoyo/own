/******************************
 * NodeSeek Loon Script
 * Egern NodeSeek v1.1.2 -> Loon Script v2.6
 * v2.1 修复风控 403：
 *  - 不再发送 refract-key / refract-sign（抓包得到的签名是单次/短时效的，
 *    次日复用会被服务端判定为异常；实测不带这两个头也能正常签到）
 *  - 默认 User-Agent 改为完整 iPhone Safari UA（原来只有 "Mozilla/5.0"，
 *    会被 Cloudflare 认作机器人）
 *  - 补齐 Sec-Fetch-Site / Sec-Fetch-Dest，Referer 改为 /board
 *  - 403 时区分 Cloudflare 挑战页与站点风控，并提示刷新 Cookie
 *  - 签到前校验 Cookie 含 pjwt=，缺失时提示重新抓取
 * v2.2（2026-12-24）：
 *  - nodeseek.com 本来就无法直连（直连超时），必须走代理；不要加 DIRECT 规则
 *  - 超时改 30 秒（走代理节点握手更慢，10 秒不够）
 *  - 403 拦截时在通知里注明存的 Cookie 有无 cf_clearance，便于定位是
 *    Cookie 没抓到还是出口 IP 变了导致 cf_clearance 失效
 *  - 配套规则：把 nodeseek.com 固定到一个出口稳定的策略组，避免
 *    国外代理（url-test）每次换节点导致 cf_clearance 因出口 IP 变化而失效，
 *    例如：DOMAIN-SUFFIX,nodeseek.com,美国手动
 * v2.3（2026-12-24）：
 *  - 只复用抓到的 Cookie / User-Agent / Accept-Language，其余请求头按
 *    签到 POST 固定生成（原来会把页面导航请求的 Sec-Fetch、Accept 等带进来）
 *  - 不再手动设置 Host / Connection / Accept-Encoding / Priority
 *  - 使用 HTTP/2（alpn: h2，需 Loon build 715+）
 *  - 新增可选参数 NODE：指定签到请求使用的节点 / 策略组
 *  - 抓取时忽略非 200 页面（如 Cloudflare 挑战页），避免覆盖好的 Cookie
 * v2.4（2027-01-01）：
 *  - 修 QX 定时任务每天 09:01 报错：$argument 在 QX 无参数任务里未定义，
 *    裸引用直接抛 "Can't find variable: $argument"；改成 typeof 守卫，
 *    与文件里 $notification / $done / $request 的写法一致
 *  - 注意：QX 与 Loon 的存储各存各的，QX 任务即使修好，读到的也是 QX
 *    自己的存储；若没在 QX 里抓过 Cookie，会报"缺少请求头"
 * v2.5（2027-01-02）：
 *  - 修 QX 定时任务 09:01 报错：$persistentStore 是 Loon/Surge 的存储接口，
 *    QX 没有，改成存储兼容层——有 $persistentStore 用它，没有就映射到 QX
 *    的 $prefs（valueForKey / setValueForKey），Loon 行为不变
 *  - 同类问题一并修：$httpClient 在 QX 也不存在，改成请求兼容层——有
 *    $httpClient 用它，没有就用 QX 的 $task.fetch（Promise 转回调，补
 *    method: POST）；只修存储的话，下一步会在 $httpClient 处崩
 *  - 通知兼容：QX 没有 $notification.post，有全局 $notify，补一个 fallback
 * v2.6（2027-01-02）：
 *  - 修 QX 仍报“缺少请求头”：QX 里的抓包规则用的是另一份脚本
 *    （ZenmoFeiShi Nodeseek_NsCheckin.js），它把请求头存在 $prefs 的
 *    NS_NodeseekHeaders，而本脚本只读 nodeseek_headers——两边 key
 *    对不上，抓到的 Cookie 永远读不到。存储兼容层在 QX 下读不到
 *    自家 key 时，fallback 读 NS_NodeseekHeaders；写仍走自家 key，
 *    Loon 行为不变
 ******************************/

const SCRIPT_NAME = "NodeSeek🎉";
const STORE_KEY = "nodeseek_headers";
const ATTEND_BASE = "https://www.nodeseek.com/api/attendance";

const DEFAULT_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

// 只有这几个字段取自抓包；cf_clearance 与 User-Agent 绑定，必须原样复用
const CAPTURE_KEYS = ["Cookie", "User-Agent", "Accept-Language"];

function log(msg) {
  console.log("[" + SCRIPT_NAME + "] " + msg);
}

function notify(subtitle, body) {
  log(subtitle + ": " + body);
  if (typeof $notification !== "undefined" && $notification.post) {
    $notification.post(SCRIPT_NAME, subtitle, body);
  } else if (typeof $notify === "function") {
    $notify(SCRIPT_NAME, subtitle, body);
  }
}

function argObject() {
  if (typeof $argument !== "undefined" && $argument && typeof $argument === "object") return $argument;
  return {};
}

// 存储兼容：Loon/Surge 用 $persistentStore，QX 用 $prefs；
// 都没有时读返回 null、写返回 false（走“缺少请求头”分支，不崩）
const store = (function () {
  if (typeof $persistentStore !== "undefined" && $persistentStore) {
    return {
      read: function (key) { return $persistentStore.read(key); },
      write: function (value, key) { return $persistentStore.write(value, key); }
    };
  }
  if (typeof $prefs !== "undefined" && $prefs) {
    return {
      read: function (key) {
        try {
          var v = $prefs.valueForKey(key);
          if (v) return v;
          // QX 里的抓包规则是另一份脚本（ZenmoFeiShi Nodeseek_NsCheckin.js），
          // 它把请求头存在 NS_NodeseekHeaders；自家 key 为空时 fallback 读它
          if (key === STORE_KEY) return $prefs.valueForKey("NS_NodeseekHeaders") || null;
          return null;
        } catch (e) { return null; }
      },
      write: function (value, key) { try { $prefs.setValueForKey(value, key); return true; } catch (e) { return false; } }
    };
  }
  return { read: function () { return null; }, write: function () { return false; } };
})();

// 请求兼容：Loon/Surge 用 $httpClient.post(req, cb)，QX 用 $task.fetch(req)（Promise）
// QX 的 fetch 需要显式 method，且不认 Loon 的 timeout / alpn / node 字段
function httpPost(request, callback) {
  if (typeof $httpClient !== "undefined" && $httpClient && $httpClient.post) {
    $httpClient.post(request, callback);
    return;
  }
  if (typeof $task !== "undefined" && $task && $task.fetch) {
    $task.fetch({ url: request.url, method: "POST", headers: request.headers, body: request.body }).then(
      function (resp) {
        callback(null, { status: resp.statusCode || resp.status, headers: resp.headers || {} }, resp.body);
      },
      function (err) { callback(err, null, null); }
    );
    return;
  }
  callback(new Error("no http client"), null, null);
}

function trueValue(value) {
  if (value === true || value === 1 || value === "1") return true;
  if (typeof value === "string") {
    return ["true", "yes", "on"].indexOf(value.trim().toLowerCase()) !== -1;
  }
  return false;
}

function headerValue(src, key) {
  const want = key.toLowerCase();
  const names = Object.keys(src || {});
  for (let i = 0; i < names.length; i++) {
    if (names[i].toLowerCase() === want) return src[names[i]] || "";
  }
  return "";
}

function pickHeaders(src) {
  const saved = {};
  for (let i = 0; i < CAPTURE_KEYS.length; i++) {
    const value = headerValue(src, CAPTURE_KEYS[i]);
    if (value) saved[CAPTURE_KEYS[i]] = value;
  }
  return saved;
}

function buildAttendHeaders(saved) {
  return {
    Accept: "*/*",
    "Accept-Language": headerValue(saved, "Accept-Language") || "zh-CN,zh-Hans;q=0.9",
    "Content-Type": "text/plain;charset=UTF-8",
    Origin: "https://www.nodeseek.com",
    Referer: "https://www.nodeseek.com/board",
    "User-Agent": headerValue(saved, "User-Agent") || DEFAULT_UA,
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Dest": "empty",
    Cookie: headerValue(saved, "Cookie")
  };
}

function finish() {
  if (typeof $done === "function") $done();
}

function captureHeaders() {
  if (!trueValue(argObject().ENABLE_CAPTURE)) {
    log("Cookie 开关已关闭，跳过");
    finish();
    return;
  }

  const pageStatus = Number($response.status || $response.statusCode || 200);
  if (pageStatus !== 200) {
    log("页面状态 " + pageStatus + "，不保存 Cookie");
    finish();
    return;
  }

  const saved = pickHeaders(($request && $request.headers) || {});

  if (Object.keys(saved).length === 0) {
    notify("Cookie 失败", "未获取到 NodeSeek 请求头");
    finish();
    return;
  }

  // 抓到的 Cookie 里必须有 pjwt=，否则不是有效登录态
  const cookie = saved["Cookie"] || "";
  if (cookie.indexOf("pjwt=") === -1) {
    notify("Cookie 失败", "抓到的 Cookie 里没有 pjwt=，请确认已登录后再访问个人页面");
    finish();
    return;
  }
  log("Cookie 已保存，含 cf_clearance=" + (cookie.indexOf("cf_clearance=") !== -1 ? "是" : "否"));

  const ok = store.write(JSON.stringify(saved), STORE_KEY);

  if (!ok) {
    notify("保存失败", "无法保存 NodeSeek 请求头");
    finish();
    return;
  }

  log("请求头已保存，共 " + Object.keys(saved).length + " 个字段");
  notify("Cookie 成功", "请求头已保存，请关闭 Cookie 捕获");
  finish();
}

function checkIn() {
  const fixed = trueValue(argObject().FIXED_LEGS);
  const url = ATTEND_BASE + "?random=" + (fixed ? "false" : "true");

  log("开始执行签到任务（" + (fixed ? "固定鸡腿" : "随机鸡腿") + "）");

  const raw = store.read(STORE_KEY);

  if (!raw) {
    notify("缺少请求头", "请先打开 Cookie 捕获并访问 NodeSeek 个人页面");
    finish();
    return;
  }

  let saved;
  try {
    saved = JSON.parse(raw);
  } catch (e) {
    notify("数据异常", "请重新打开 Cookie 捕获并访问个人页面");
    finish();
    return;
  }

  const cookie = (saved && saved["Cookie"]) || "";
  if (cookie.indexOf("pjwt=") === -1) {
    notify("Cookie 失效", "存的 Cookie 里没有 pjwt=，请重新打开 Cookie 捕获并访问个人页面");
    finish();
    return;
  }

  const request = {
    url: url,
    headers: buildAttendHeaders(saved),
    body: "",
    timeout: 30000,
    alpn: "h2"
  };
  const node = String(argObject().NODE || "").trim();
  if (node) request.node = node;
  log("出口: " + (node || "按分流规则") + "，cf_clearance=" + (cookie.indexOf("cf_clearance=") !== -1 ? "有" : "无"));

  httpPost(request, function(error, response, data) {

    if (error) {
      const hasCf = cookie.indexOf("cf_clearance=") !== -1;
      notify("网络错误", "请检查网络连接（Cookie 含 cf_clearance=" + (hasCf ? "是" : "否") + "）");
      log(error && error.message ? error.message : String(error));
      finish();
      return;
    }

    const status = response ? response.status : 0;
    const bodyText = data || "";
    let message = "";

    try {
      message = (JSON.parse(bodyText) || {}).message || "";
    } catch (e) {}

    const modeTag = fixed ? "固定" : "随机";
    const respHeaders = (response && response.headers) || {};
    const isChallenge = headerValue(respHeaders, "cf-mitigated") === "challenge" ||
      /Just a moment|challenge-platform|cf-challenge/i.test(bodyText);
    const hasCf = cookie.indexOf("cf_clearance=") !== -1;

    if (status === 403) {
      if (isChallenge) {
        notify("被 Cloudflare 拦截", "Cookie 含 cf_clearance=" + (hasCf ? "是" : "否") + "。请在 Safari 打开 nodeseek.com 过验证并重抓 Cookie，然后立刻手动运行一次；仍失败请检查抓取与签到是否同一出口 IP");
      } else {
        notify("被风控", "403" + (message ? "：" + message : "，稍后重试或刷新 Cookie"));
      }
    } else if (status === 500) {
      // 重复签到等业务提示也可能以 500 返回，先看 message
      if (/已.*签到|重复/.test(message)) {
        notify("今日已签到", message);
      } else {
        notify("服务器错误", "500：" + (message || bodyText.slice(0, 120) || "响应为空"));
      }
    } else if (status >= 200 && status < 300) {
      if (/已.*签到|重复/.test(message)) {
        notify("今日已签到", message);
      } else {
        notify("签到成功（" + modeTag + "）", message || "签到完成");
      }
    } else {
      notify("请求异常", "HTTP " + status + (message ? "：" + message : ""));
    }

    finish();
  });
}

function main() {
  /*
   * Response Script 使用 ENABLE_CAPTURE；
   * Cron Script 使用 FIXED_LEGS。
   * Loon 插件对象参数会按配置传入对应字段。
   */
  const arg = argObject();

  if (typeof $response !== "undefined") {
    captureHeaders();
    return;
  }

  if (typeof $request === "undefined" || !$request) {
    checkIn();
    return;
  }

  checkIn();
}

main();
