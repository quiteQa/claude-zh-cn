# LiteLoaderCC 汉化插件（claude-zh-cn）设计

日期：2026-12-31
路线：B —— 主进程拦截自定义协议响应，接管前端词库加载（用户已选）

## 意图与目标

给 LiteLoaderCC 写一个插件，让 Claude Desktop **3P 模式**的界面显示简体中文。
现状：前端 `ion-dist.asar` 只带 10 种语言词库（en-US、de-DE、fr-FR、ko-KR、ja-JP、
es-419、es-ES、it-IT、hi-IN、pt-BR、id-ID），没有中文；语言白名单里也没有中文，
于是中文系统也回落到 en-US。桌面壳层 `app.asar` 自带官方 zh-Hans 词库（不用管）。

目标：
- 3P 模式的页面（`app://localhost/...` 下的 `ion-dist` 前端）界面变中文；
- 不改 `WindowsApps` 下任何文件（全部在内存中改响应）；
- 插件可停用、可随 LiteLoaderCC 重启加载；官方更新后词库资产可重建。

非目标：
- 不改 1P（官方账号）在线页面；不翻译 Claude Code CLI 输出；
- 不做语言切换 UI（先固定 zh-Hans）；不汉化 JS 里硬编码、不在词库里的文本（后续可补）。

## 机制（已核实的事实）

1. `ion-dist.asar` 的 `index.html` 内联引导脚本从 `localStorage["spa:locale"]` 取 locale，
   对不在词库清单里的值会回退；允许列表是内联数组 `["en-US",…,"id-ID"]`（无中文）。
   该引导会用 `document.documentElement.lang = <locale>` 并请求
   `/i18n/<locale>.json` 和 `/i18n/dynamic/<locale>.json`（en-US 走内嵌默认文案，不请求）。
2. 词库清单来自 `<meta name="i18n-catalogs" data-i18n-catalogs="…">`；没有 zh-Hans 条目时
   引导退回白名单数组做匹配（`n([e])`），所以只要白名单数组里有 zh-Hans 就能被接受。
3. 前端 3 处 JS chunk 里还有同样的白名单数组字面量：
   `assets/v1/shared-160-*.js`、`assets/v1/c6fce776d-*.js`、`assets/v1/c6e269b25-*.js`
   （字面量完全相同：`["en-US","de-DE","fr-FR","ko-KR","ja-JP","es-419","es-ES","it-IT","hi-IN","pt-BR","id-ID"]`）。
4. 3P 模式下这些页面由 `app` 协议处理器提供（`app.asar` 里的 custom-3p handler）：
   路由 `pathname.startsWith("/i18n/")` 从 ion-dist 解析文件，不存在时返回 `{}`。
   Electron 的协议处理器注册走 `protocol.handle(scheme, handler)`。

## 做法（用户已选路线 B）

### 插件文件（部署位置 `%APPDATA%\LiteLoaderCC\plugins\claude-zh-cn\`）

```
plugin.json            id=claude-zh-cn, name, version, main=main.cjs, renderer=renderer.js
main.cjs               主进程：包 protocol.handle，改写响应
renderer.js            可选：注册设置页（显示状态/词库统计）
assets/i18n-zh-Hans.json            base 词库（≈4.2 MB）
assets/i18n-dynamic-zh-Hans.json   动态词库（≈2.5 KB）
assets/i18n-frame-shell-zh-Hans.json  frame-shell 词库（由现有数据生成，≈6 万？看覆盖）
```

### 词库来源（构建期一次性生成，写进 assets/）

- `i18n-zh-Hans.json` ← `ClaudeDesktopZhCnInstaller\resources\frontend-zh-CN.json`（55,811 条 id→中文）
- `i18n-dynamic-zh-Hans.json` ← 同目录 `dynamic-zh-CN.json`
- `i18n-frame-shell-zh-Hans.json` ← 取 `ion-dist.asar` 的 `i18n/frame-shell/ja-JP.json` 的 key 集，
  与中文词典（zh-CN 两份合并）求交集生成
- 词典是 12-10 版；缺失的 key 会回落到代码里的 defaultMessage（英文），不报错。

### main.cjs（协议拦截）

1. 插件加载时（`plugin-host` 在 `app ready` 之前加载 main）注册
   `app.whenReady().then(patchProtocol)`，确保排在应用自己的 whenReady 回调之前。
2. `patchProtocol()`：拿 `session.defaultSession.protocol` 的原型，包装 `handle`：
   新 handler 先 `await 原 handler(request)`，再按 URL 改写：
   - `pathname === "/i18n/zh-Hans.json"` → 返回 base 词库（`application/json`）
   - `pathname === "/i18n/dynamic/zh-Hans.json"` → dynamic 词库
   - `pathname === "/i18n/frame-shell/zh-Hans.json"` → frame-shell 词库
   - `content-type` 含 `text/html` 且文本含 `["en-US","de-DE","fr-FR","ko-KR","ja-JP"` →
     把该数组字面量替换为加上 `"zh-Hans"` 的版本，并在 `<meta charset…>` 后插入
     一小段 `<script>`：若 `spa:locale` 为空/是其它中文值/不是 zh-Hans，就写入
     `localStorage["spa:locale"]="zh-Hans"`（沿用中文补丁的写法，带幂等标记）。
   - `content-type` 含 `javascript` 且文本含该锚点 → 同样替换白名单数组字面量。
   - 其余响应原样返回。
3. 只对 `app:` / `claude-ui:`（非 http/https）方案的响应做改写；每一步 try/catch，
   出错就返回原响应（宁可英文也不能弄坏页面）。
4. 日志：`ctx.log` 记录安装/改写次数；RPC `status` 返回词库 key 数、命中统计。
   不写任何用户数据、不联网。

### renderer.js（可选）

用 `claudePlugins.registerSettingsPage("claude-zh-cn", …)` 显示状态页：词库条数、
是否已生效、说明。不做开关（启用/停用走 LiteLoaderCC 主页的插件开关）。

## 验证

1. 重启 Claude（插件/清单改动需要重启）；看 `plugin-host.log`：
   有 `[claude-zh-cn] protocol handler patched` 及请求命中日志。
2. 界面应显示中文；`document.documentElement.lang` 应为 `zh-Hans`。
3. 出问题：停用插件重启即恢复英文；查看 `plugin-host.log` 的 `[claude-zh-cn]` 错误行。

## 风险 / 未知

- SPA 自己的 locale 归一化（`CJ`/`xO` 等）可能把 locale 再写回 en-US——旧中文补丁提过
  “约 1 秒后会把 locale 写回 en-US”。若实测回落，再补对应锚点/脚本（迭代）。
- 前端更新后白名单字面量格式/路径可能变化 → 需更新插件并重建词库；这本来就是
  “接管词库”路线的已知代价。
- `data-i18n-words`、statsig 等次要词库未处理；少数区域可能仍是英文。
