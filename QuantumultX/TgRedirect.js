/**
 * TG 跳转（Quantumult X script-echo-response）
 *
 * 用法：
 * [rewrite_local]
 * ^https?://(t\.me|telegram\.me)/.+ url script-echo-response https://raw.githubusercontent.com/<你的仓库路径>/TgRedirect.js, tag=TG跳转, argument=CLIENT=Telegram
 *
 * 支持客户端（CLIENT=）：
 * Telegram / Nagram / Swiftgram / Turrit / iMe / Nicegram / Lingogram / Regram
 *
 * 支持链接：用户名、频道帖子（含 comment/thread/single）、机器人参数（start/startgroup 等）、
 * 私有频道 t.me/c/...、邀请链接、贴纸/表情包、文件夹 addlist、语言包、主题、
 * 分享 share/url、代理 proxy/socks、boost、商务链接 m/、发票 $xxx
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
    value = String(value || "Nagram").trim();
    // 不区分大小写匹配客户端名
    var keys = Object.keys(SCHEME);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === value.toLowerCase()) return keys[i];
    }
    return value;
  }

  // 解析为 [[key, value], ...]，保留顺序和空值（如 ?startgroup）
  function parseQuery(query) {
    var list = [];
    if (!query) return list;
    var parts = query.split("&");
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      var pos = parts[i].indexOf("=");
      var rawKey = pos < 0 ? parts[i] : parts[i].slice(0, pos);
      var rawValue = pos < 0 ? "" : parts[i].slice(pos + 1);
      try {
        list.push([
          decodeURIComponent(rawKey.replace(/\+/g, " ")),
          decodeURIComponent(rawValue.replace(/\+/g, " "))
        ]);
      } catch (e) {
        // 跳过格式错误的查询参数
      }
    }
    return list;
  }

  function qGet(list, key) {
    for (var i = 0; i < list.length; i++) {
      if (list[i][0] === key) return list[i][1];
    }
    return "";
  }

  // 只取指定 key
  function qPick(list, keys) {
    return list.filter(function (p) { return keys.indexOf(p[0]) >= 0; });
  }

  // 排除指定 key
  function qOmit(list, keys) {
    return list.filter(function (p) { return keys.indexOf(p[0]) < 0; });
  }

  function build(scheme, host, pairs) {
    var qs = (pairs || []).map(function (p) {
      return encodeURIComponent(p[0]) + "=" + encodeURIComponent(p[1]);
    }).join("&");
    return scheme + "://" + host + (qs ? "?" + qs : "");
  }

  function deeplink(scheme, path, query) {
    var parts = path.split("/").filter(function (item) { return item.length > 0; });
    if (!parts.length) return "";

    var first = parts[0];
    var second = parts[1];
    var q = parseQuery(query);

    // t.me/+invite
    if (first.charAt(0) === "+" && first.length > 1) {
      return build(scheme, "join", [["invite", first.slice(1)]]);
    }

    // t.me/$slug（发票）
    if (first.charAt(0) === "$" && first.length > 1) {
      return build(scheme, "invoice", [["slug", first.slice(1)]]);
    }

    switch (first.toLowerCase()) {
      case "joinchat":
        if (second) return build(scheme, "join", [["invite", second]]);
        break;

      case "addstickers":
        if (second) return build(scheme, "addstickers", [["set", second]]);
        break;

      case "addemoji":
        if (second) return build(scheme, "addemoji", [["set", second]]);
        break;

      case "addlist":
        if (second) return build(scheme, "addlist", [["slug", second]]);
        break;

      case "addtheme":
        if (second) return build(scheme, "addtheme", [["slug", second]]);
        break;

      case "setlanguage":
        if (second) return build(scheme, "setlanguage", [["lang", second]]);
        break;

      case "m":
        if (second) return build(scheme, "message", [["slug", second]]);
        break;

      case "boost":
        if (second) return build(scheme, "boost", [["domain", second]]);
        if (qGet(q, "c")) return build(scheme, "boost", [["channel", qGet(q, "c")]]);
        break;

      case "proxy":
        return build(scheme, "proxy", qPick(q, ["server", "port", "secret"]));

      case "socks":
        return build(scheme, "socks", qPick(q, ["server", "port", "user", "pass"]));

      case "share":
        // t.me/share/url?url=...&text=... 或 t.me/share?url=...
        if (!second || second === "url") {
          return build(scheme, "msg_url", [
            ["url", qGet(q, "url")],
            ["text", qGet(q, "text")]
          ]);
        }
        break;

      case "c":
        // 私有频道：t.me/c/<channel>/<post> 或 t.me/c/<channel>/<thread>/<post>
        if (second && /^\d+$/.test(second)) {
          var pairs = [["channel", second]];
          if (parts[3]) {
            pairs.push(["post", parts[3]]);
            pairs.push(["thread", parts[2]]);
          } else if (parts[2]) {
            pairs.push(["post", parts[2]]);
          }
          return build(scheme, "privatepost", pairs.concat(qPick(q, ["comment", "single", "t"])));
        }
        break;
    }

    // t.me/username、t.me/username/123，并透传 start、startgroup、comment、thread 等参数
    var resolve = [["domain", first]];
    if (second && /^\d+$/.test(second)) resolve.push(["post", second]);
    return build(scheme, "resolve", resolve.concat(qOmit(q, ["domain", "post"])));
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
      log("URL 未匹配：" + originalUrl);
      finish("404 Not Found", {"Content-Type": "text/plain; charset=utf-8"}, "");
      return;
    }

    var client = getClient(typeof $argument === "undefined" ? "" : $argument);
    var scheme = SCHEME[client];
    if (!scheme) {
      log("未知客户端：" + client);
      finish("400 Bad Request", {"Content-Type": "text/plain; charset=utf-8"}, "Unknown CLIENT: " + client);
      return;
    }

    var tail = match[1];
    var hashIndex = tail.indexOf("#");
    if (hashIndex >= 0) tail = tail.slice(0, hashIndex);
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
