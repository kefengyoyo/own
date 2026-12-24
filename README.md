# own

个人代理与脚本仓库：Loon / Quantumult X / Egern / Surge / Clash / Scriptable / JSBox 的配置、脚本与规则。

> ⚠️ 注意：仓库里的很多文件正被手机上的 Loon / QX / Egern / Clash 配置通过 `raw.githubusercontent.com/kefengyoyo/own/main/...` 直接引用。**不要随意改名或移动文件**，改路径会让正在使用的配置失效。移动文件前，先改引用它的配置里的 URL。

## 目录结构

| 目录 | 内容 |
|---|---|
| `Loon/` | Loon 配置（`loon.conf`）、插件（`.plugin` / `.lpx`）与 Loon 脚本 |
| `QuantumultX/` | Quantumult X 配置、脚本与片段（`.conf` / `.snippet`） |
| `egern/` | Egern 模块（`.yaml` / `.module`）与 Egern 脚本（ES module，`ctx` 版） |
| `clash/` | Clash / OpenClash 配置与规则（`clash.yaml`、`emby.yaml`、`embyd.yaml`、`OpenClash.yaml`） |
| `Surge/` | Surge 模块（`.sgmodule`） |
| `Scriptable/` | Scriptable 小组件脚本（`.scriptable` / `.box`） |
| `JSBox/` | JSBox 脚本 |
| `Scripts/` | 通用脚本（Loon / QX 通用的经典脚本，多为第三方收集，按原名存放） |
| `Images/` | 图标与图片资源（约 11 MB） |
| 根目录 | 被线上配置直接引用的文件（见下），以及共享配置 `boxjs.json` |

## 各端入口

- **Loon**：`Loon/loon.conf`；插件见 `Loon/*.plugin`、`Loon/*.lpx`；签到脚本 `Loon/NodeSeek.js`（NodeSeek）、`Loon/V2EX-签到.lpx`（V2EX）
- **Quantumult X**：`QuantumultX/quantumult.conf`（主配置）、`QuantumultX/QuantumultX.conf`；`QuantumultX/Telegram.snippet`（t.me 跳转）
- **Egern**：`egern/Task.yaml`（定时任务）、`egern/GetCookies.yaml`（抓 Cookie）；`egern/OilPrice.yaml`（油价组件）、`egern/NodeSeek-egern.js`、`egern/v2ex.js`
- **Clash / OpenClash**：`clash/clash.yaml`；Emby 分流 `clash/emby.yaml`（走代理）、`clash/embyd.yaml`（走直连）
- **Surge**：`Surge/*.sgmodule`
- **通用脚本**：`Scripts/`（跨端经典脚本）；`boxjs.json`（BoxJs 配置）

## 根目录文件（被线上配置引用，勿动）

以下文件留在根目录是因为手机上的配置正通过 `main/<文件名>` 引用它们，移动会断链。如需移动，先改配置里的 URL：

| 文件 | 被谁引用 |
|---|---|
| `60s.js` | Loon 定时任务（每天 60 秒读懂世界） |
| `CamScanner(1).js` | `Loon/Script.plugin` |
| `CamScanner2026.js` | `QuantumultX/quantumult.conf` |
| `Emby.list`、`Emby-P.list` | `QuantumultX/quantumult.conf` |
| `V2EX-签到.js` | `Loon/V2EX-签到.lpx` |
| `global.list` | `QuantumultX/quantumult.conf` |
| `sfsy.js` | 自身头注释里的引用（顺丰速运） |
| `simkl_visit.js` | `Loon/Simkl_visit.plugin` |
| `simkl_visit_qx.js` | `QuantumultX/simkl.conf` |
| `wloc.js`、`wloc-settings.js` | `Loon/wloc.lpx`、`Surge/wloc.sgmodule` |

## 备注

- 三端脚本约定：Loon 与 QX 共用一个经典脚本文件，Egern 单独一个 ES module（`ctx`）版，Cookie 各端独立存储。
- `egern/v2ex.ymal` 已修正为 `egern/v2ex.yaml`（原文件名为拼写错误）。
- `Loon/Talkatone.plugin`（走代理）与 `Loon/Talkatone-direct.plugin`（走直连）是两个不同版本，不要合并。

---

✰ ✰ ✰ 致谢来源及其他未注仓库 ✰ ✰ ✰

* [NobyDa](https://github.com/NobyDa)
* [chavyleung](https://github.com/chavyleung)
* [yichahucha](https://github.com/yichahucha)
* [langkhach270389](https://github.com/langkhach270389)
* [Neurogram-R](https://github.com/Neurogram-R)
* [Peng-YM](https://github.com/Peng-YM/QuanX)
* [KOP-XIAO](https://github.com/KOP-XIAO/QuantumultX)
* [dompling-2Y](https://github.com/dompling?tab=repositories)
* [app2smile](https://github.com/app2smile/rules)
* [VirgilClyne](https://github.com/VirgilClyne)
* [blackmatrix7](https://github.com/blackmatrix7/ios_rule_script)
* [DivineEngine](https://github.com/DivineEngine/Profiles/tree/master)
