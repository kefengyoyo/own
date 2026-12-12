/**
 * Quantumult X: t.me / telegram.me → Telegram 客户端重定向
 *
 * 用法：
 * 1. 将本文件 TgRedirect-qx.js 放入「文件」App：
 *    On My iPhone/Quantumult X/Scripts/
 * 2. 在 QX 重写规则中引用本文件。
 * 3. 在 Telegram.snippet 中修改 argument=CLIENT= 后面的客户端名称。
 *
 * 支持客户端：
 * Telegram（原生客户端；请关闭本条重写规则）
 * Nagram / Swiftgram / Turrit / iMe / Nicegram / Lingogram / Regram
 */

(function () {
  "use strict";

  var SCHEME = {
    Telegram: "tg",
    Nagram: "na",
    Swiftgram: "sg",
    Turrit: "turrit",
    iMe: "ime",
    Nicegram: "ng",
    Lingogram: "lingo",
    Regram: "regram"
  };

  function log(message) {
    try { console.log("[TG跳转] " + message); } catch (e) {}
  }

  function getClient(argument) {
    var value = String(argument || "").trim();
    // QX 的 argument 通常为 CLIENT=Nagram；同时兼容直接传入 Nagram。
    var match = value.match(/(?:^|&)CLIENT=([^&]*)/i);
    if (match) {
      try { value = decodeURIComponent(match[1].replace(/\+/g, "%20")); }
      catch (e) { value = match[1]; }
    }
    return String(value || "Nagram").trim();
  }

  function getQueryValue(query, key) {
    if (!query) return "";
    var parts = query.split("&");
    for (var i = 0; i < parts.length; i++) {
      var pos = parts[i].indexOf("=");
      var rawKey = pos < 0 ? parts[i] : parts[i].slice(0, pos);
      var rawValue = pos < 0 ? "" : parts[i].slice(pos + 1);
      try {
        if (decodeURIComponent(rawKey.replace(/\+/g, " ")) === key) {
          return decodeURIComponent(rawValue.replace(/\+/g, " "));
        }
      } catch (e) {
        // 跳过格式错误的查询参数
      }
    }
    return "";
  }

  function deeplink(scheme, path, query) {
    var parts = path.split("/").filter(function (item) { return item.length > 0; });
    if (!parts.length) return "";

    // t.me/+invite 或 t.me/joinchat/invite
    if (parts[0].charAt(0) === "+" && parts[0].length > 1) {
      return scheme + "://join?invite=" + encodeURIComponent(parts[0].slice(1));
    }
    if (parts[0] === "joinchat" && parts[1]) {
      return scheme + "://join?invite=" + encodeURIComponent(parts[1]);
    }

    // t.me/addstickers/xxx
    if (parts[0] === "addstickers" && parts[1]) {
      return scheme + "://addstickers?set=" + encodeURIComponent(parts[1]);
    }

    // t.me/share/url?url=...&text=...
    if (parts[0] === "share" && parts[1] === "url") {
      var sharedUrl = getQueryValue(query, "url");
      var sharedText = getQueryValue(query, "text");
      return scheme + "://msg_url?url=" + encodeURIComponent(sharedUrl) +
        "&text=" + encodeURIComponent(sharedText);
    }

    // t.me/username/123
    if (parts[1] && /^\d+$/.test(parts[1])) {
      return scheme + "://resolve?domain=" + encodeURIComponent(parts[0]) +
        "&post=" + encodeURIComponent(parts[1]);
    }

    // t.me/username
    return scheme + "://resolve?domain=" + encodeURIComponent(parts[0]);
  }

  function finish(status, headers, body) {
    $done({
      status: "HTTP/1.1 " + status,
      headers: headers || {},
      body: body || ""
    });
  }

  try {
    if (typeof $request === "undefined" || !$request.url) {
      finish("400 Bad Request", {"Content-Type": "text/plain; charset=utf-8"}, "Missing request URL");
      return;
    }

    var originalUrl = String($request.url);
    var match = originalUrl.match(/^https?:\/\/(?:t\.me|telegram\.me)\/(.+)$/i);
    if (!match) {
      // 此规则只应匹配 t.me / telegram.me；异常情况给出空响应并记录日志。
      log("URL 未匹配：" + originalUrl);
      finish("404 Not Found", {"Content-Type": "text/plain; charset=utf-8"}, "");
      return;
    }

    var client = getClient(typeof $argument === "undefined" ? "" : $argument);

    // 原生 Telegram 不需要转换 scheme。请在使用原生 Telegram 时关闭该重写规则，
    // 否则 script-echo-response 无法像普通浏览器一样透传原网站页面。
    if (client === "Telegram") {
      log("当前选择 Telegram 原生客户端；请关闭 TG跳转重写规则。");
      finish("200 OK", {"Content-Type": "text/plain; charset=utf-8"}, "请在 Quantumult X 中关闭 TG跳转重写规则，以使用原生 Telegram。");
      return;
    }

    var scheme = SCHEME[client];
    if (!scheme) {
      log("未知客户端：" + client);
      finish("400 Bad Request", {"Content-Type": "text/plain; charset=utf-8"}, "Unknown CLIENT: " + client);
      return;
    }

    var tail = match[1];
    if (tail.indexOf("s/") === 0) tail = tail.slice(2);

    var queryIndex = tail.indexOf("?");
    var path = queryIndex < 0 ? tail : tail.slice(0, queryIndex);
    var query = queryIndex < 0 ? "" : tail.slice(queryIndex + 1);

    var target = deeplink(scheme, path, query);
    if (!target) {
      log("无法解析 Telegram URL：" + originalUrl);
      finish("400 Bad Request", {"Content-Type": "text/plain; charset=utf-8"}, "Unsupported Telegram URL");
      return;
    }

    log(client + " → " + target);
    finish("302 Found", {
      "Location": target,
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Pragma": "no-cache"
    }, "");
  } catch (error) {
    log("脚本异常：" + String(error));
    finish("500 Internal Server Error", {"Content-Type": "text/plain; charset=utf-8"}, "TG redirect script error");
  }
})();
