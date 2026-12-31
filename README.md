# claude-zh-cn — Claude 桌面端简体中文（LiteLoaderCC 插件）

让 **Claude Desktop（3P 模式）** 的前端界面显示简体中文。

[LiteLoaderCC](https://github.com/LiteLoaderCC/LiteloaderCC) 插件，非官方项目，与 Anthropic 无关。

## 原理

Claude 前端（`ion-dist.asar`）只带 10 种语言词库、没有中文，语言白名单里也没有中文，所以中文系统
也会回落到 en-US。本插件在主进程包装 Electron 的 `protocol.handle`，在内存里改写
`app:` / `claude-ui:` 协议的响应（不改应用目录里的任何文件）：

1. 请求 `/i18n/zh-Hans.json`、`/i18n/dynamic/zh-Hans.json`、`/i18n/frame-shell/zh-Hans.json`
   时返回 `assets/` 里的中文词库（原本 ion-dist 没有 zh-Hans 词库，会返回 `{}`）。
2. 对 `index.html`：语言白名单数组里加 `"zh-Hans"`，并在 `<meta charset>` 后注入一小段脚本，
   把 `localStorage["spa:locale"]` 设为 `zh-Hans`（不覆盖用户手动选的其它语言）。
3. 对含同样白名单数组的前端 JS chunk（`assets/v1/shared-160-*.js` 等）：数组里加 `"zh-Hans"`。

任何一步出错都返回原响应，不影响页面加载；`https`（在线页面）等其它协议不碰。

## 安装

需要已经用 [LiteLoaderCC](https://github.com/LiteLoaderCC/LiteloaderCC) 注入过 Claude Desktop。

1. 把本仓库放到 LiteLoaderCC 的插件目录（Windows：`%APPDATA%\LiteLoaderCC\plugins\claude-zh-cn\`；
   macOS：`~/Library/Application Support/LiteLoaderCC/plugins/`；Linux：`~/.config/LiteLoaderCC/plugins/`）。
   目录里要有 `plugin.json`、`main.cjs`、`renderer.js`、`assets/`。
2. **完全退出并重新打开 Claude**（插件和 `main.cjs` 只在启动时加载）。
3. 设置 → LiteLoaderCC → **Claude 简体中文** 页可看到词库条数与拦截计数。

停用：在 LiteLoaderCC 主页关掉这个插件的开关并重启 Claude，即恢复英文。

## 目录

```
plugin.json           插件清单（id=claude-zh-cn, main, renderer, repository）
main.cjs              主进程：包装 protocol.handle，改写响应；RPC status
renderer.js           设置页：运行状态 / 词库条数 / 拦截计数
assets/
  i18n-zh-Hans.json           基础词库（~71k 条 id → 中文）
  i18n-dynamic-zh-Hans.json   动态词库
  i18n-frame-shell-zh-Hans.json
build-assets.mjs      词库重建脚本
test/test-main.mjs    单元测试（node test/test-main.mjs）
docs/design.md        设计文档
```

## 词库

`assets/` 由 `build-assets.mjs` 从本机的中文补丁数据生成：

- 基础词库：`ClaudeDesktopZhCnInstaller\resources\frontend-zh-CN.json` 为主，
  `Claude-Chinese-Patch\zh-CN.json` 补齐缺的 id；`Artifact/Artifacts` 统一为「制品」。
- 动态词库：`ClaudeDesktopZhCnInstaller\resources\dynamic-zh-CN.json`。
- frame-shell 词库：`ion-dist.asar` 的 `i18n/frame-shell/ja-JP.json` 的 key 集 ∩ 中文词典。

```sh
node build-assets.mjs            # 可用 --resources / --patch / --ion 指定路径
```

词库缺的 key 会回落到代码里的英文 defaultMessage，不会报错。

## 测试

```sh
node test/test-main.mjs
```

用本机已安装的 Claude Desktop（`ion-dist.asar`）里的真实 `index.html` 和 JS chunk 做夹具；
没有安装时这些用例会跳过（可用 `CLAUDE_ION_DIST` 指定 asar 路径）。

## 发布

`plugin.json` 的 `repository` 为 `quiteQa/claude-zh-cn`，LiteLoaderCC 主页会据此检查更新。
发布新版本：改 `plugin.json` 的 `version` 并提交，推送同名标签（如 `v0.1.1`），
`.github/workflows/release.yml` 会打包并创建 Release。

## 日志

`%APPDATA%\LiteLoaderCC\plugins\plugin-host.log` 里的 `[claude-zh-cn]` 行。

## 已知限制

- 仅针对 3P（第三方）模式前端；1P 官方账号的在线页面与壳层菜单由 Claude 自带中文。
- 词库来自本地中文补丁数据（2026-12 版），Claude 新版本新增的字符串会先显示英文。
- Claude 更新后白名单数组字面量/路径若有变化，需要更新插件并重建词库。
- 非官方插件，使用风险自负。
