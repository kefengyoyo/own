/**
 * Quantumult X: t.me → 第三方 Telegram 客户端重定向
 *
 * 由 Egern 版 TgRedirect.js 转换（原模块 IBL3ND/module Telegram.yaml）
 * 用法：QX 重写引用 Telegram-qx.conf；客户端在重写规则的 argument=CLIENT=xxx 里改
 * 可选：Telegram（默认，不跳转）/ Nagram / Swiftgram / Turrit / iMe / Nicegram / Lingogram / Regram
 */

const SCHEME = {
  Telegram: "tg",
  Nagram: "na",
  Swiftgram: "sg",
  Turrit: "turrit",
  iMe: "ime",
  Nicegram: "ng",
  Lingogram: "lingo",
  Regram: "regram",
};

function qval(qs, key) {
  if (!qs) return "";
  const re = new RegExp(
    "(?:^|&)" + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "=([^&]*)",
  );
  const m = qs.match(re);
  return m ? decodeURIComponent(m[1]) : "";
}

function deeplink(s, path, qs) {
  const p = path.split("/").filter(Boolean);
  if (!p[0]) return "";

  if (p[0][0] === "+") {
    return `${s}://join?invite=${encodeURIComponent(p[0].slice(1))}`;
  }
  if (p[0] === "joinchat" && p[1]) {
    return `${s}://join?invite=${encodeURIComponent(p[1])}`;
  }
  if (p[0] === "addstickers" && p[1]) {
    return `${s}://addstickers?set=${encodeURIComponent(p[1])}`;
  }
  if (p[0] === "share" && p[1] === "url") {
    return `${s}://msg_url?url=${encodeURIComponent(qval(qs, "url"))}&text=${encodeURIComponent(qval(qs, "text"))}`;
  }
  if (p[1] && /^\d+$/.test(p[1])) {
    return `${s}://resolve?domain=${encodeURIComponent(p[0])}&post=${encodeURIComponent(p[1])}`;
  }
  return `${s}://resolve?domain=${encodeURIComponent(p[0])}`;
}

const url = $request.url;
const m = url.match(/^https?:\/\/(?:t\.me|telegram\.me)\/(.+)$/i);
if (!m) {
  $done({});
} else {
  let client = "Telegram";
  if (typeof $argument !== "undefined" && $argument) {
    const a = $argument;
    const mm = a.match(/(?:^|&)CLIENT=([^&]*)/);
    client = (mm ? decodeURIComponent(mm[1]) : a).trim() || "Telegram";
  }

  if (client === "Telegram") {
    $done({});
  } else {
    const scheme = SCHEME[client] || "tg";

    let tail = m[1];
    if (tail.startsWith("s/")) tail = tail.slice(2);

    const qi = tail.indexOf("?");
    const path = qi < 0 ? tail : tail.slice(0, qi);
    const qs = qi < 0 ? "" : tail.slice(qi + 1);

    const loc = deeplink(scheme, path, qs);
    if (!loc) {
      $done({});
    } else {
      $done({
        status: 302,
        headers: {
          Location: loc,
          "Cache-Control": "no-store, no-cache",
        },
        body: "",
      });
    }
  }
}
