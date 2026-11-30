[English](README.md) | 简体中文

# AI 用量

在一个紧凑的面板、菜单栏、刘海屏与桌面小组件中统一查看 **Claude Code、Codex、Gemini、Grok** 的订阅配额，以及自定义 **AI 中转站（sub2api、new-api / one-api、OpenRouter、通用接口）** 的额度与余额。所有凭据仅留在本机。

|                                                                                                                          看板                                                                                                                          |                        刘海                        |                                                                                                                         大号小组件                                                                                                                         |                                                                                                               菜单栏                                                                                                                |
| :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :------------------------------------------------: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/overview-zh-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/overview-zh-light.webp" /><img alt="AI 用量看板" src="docs/overview-zh-light.webp" /></picture> | <img alt="AI 用量刘海" src="docs/notch-zh.webp" /> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/widget-zh-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/widget-zh-light.webp" /><img alt="AI 用量大号桌面小组件" src="docs/widget-zh-light.webp" /></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/tray-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/tray-light.webp" /><img alt="AI 用量菜单栏" src="docs/tray-light.webp" /></picture> |

## 展示内容

- **Claude Code**：5 小时与每周限额、分模型窗口（`Opus`、`Sonnet`、`OAuth 应用`）、订阅等级，以及额外用量（`$已用 / $上限`）。
- **Codex**：5 小时与每周限额、代码审查限额、附加限额、订阅等级与积分余额。
- **Gemini**：Code Assist 配额桶，按 `1 - remainingFraction` 计算已用百分比。
- **Grok**：来自 `grok` billing 接口的周期额度。
- **自定义中转站**：在面板中随时添加、编辑与删除自己的中转站：
  - **sub2api**（`GET /v1/usage`）：支持订阅模式（日/周/月限额）、API Key 配额、带重置时间的速率限制窗口与钱包余额。
  - **new-api / one-api**（默认 `GET /api/user/self`，失败自动回退 `/dashboard/billing/subscription` + `/dashboard/billing/usage`，同时兼容 `/api/usage/token`）：自动适配系统令牌（填用户 ID）与订阅/普通 API Key。
  - **OpenRouter**（`GET /api/v1/key`，无限额 Key 自动尝试 `/api/v1/credits`）：默认开箱支持 `https://openrouter.ai`，也可自定义代理地址。
  - **通用**（`GET /v1/usage`）：解析 `remaining` / `quota` / `balance` 字段，支持自定义查询路径。
- **趋势、刘海屏与提醒**：每个窗口按小时记录 7 天本地趋势并展示迷你折线，带已过时间刻度、“偏快”标记、悬停预计用完时间、可选刘海屏预警（Metrix.Bar Plus）与每周期一次阈值提醒（默认 90%，0 为关闭）。

含百分比窗口的服务按最高已用比例排序，纯余额中转站紧随其后。点击服务标题可打开对应配额页或中转站主页，点击通知直接跳转对应页面。

## 配置

1. **Claude Code**：在 macOS 上会自动读取 Claude Code 的系统钥匙串项目（`Claude Code-credentials`），或读取 `~/.claude/.credentials.json`（可在设置中修改路径）；也可在设置中手动粘贴 access token 或 credentials JSON 覆盖，含 refresh token 时过期自动刷新。
2. **Codex**：运行 `codex login`，看板读取 `~/.codex/auth.json`（可在设置中自定义路径），过期自动刷新。
3. **Gemini**：运行一次 `gemini` 并完成 Google 登录，看板读取 `~/.gemini/oauth_creds.json`。
4. **Grok**：运行一次 `grok` 登录，看板读取 `~/.grok/auth.json`。
5. **自定义中转站**：点击面板右上角 **＋**（快捷键 `Cmd/Ctrl+N`），选择类型并填写地址与 API Key，保存时按需确认 Metrix.Bar 的域名网络授权弹窗即可。删除中转站时会自动回收不再使用的域名权限。

刷新周期 5 分钟；展开面板距上次刷新超过 5 分钟会自动补拉。

## 权限与隐私

| 资源                                                                                                   | 用途                                      |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `api.anthropic.com`、`platform.claude.com`                                                             | Claude Code 用量与 token 刷新             |
| `chatgpt.com`、`auth.openai.com`                                                                       | Codex 用量与 token 刷新                   |
| `cloudcode-pa.googleapis.com`                                                                          | Gemini Code Assist 配额                   |
| `cli-chat-proxy.grok.com`                                                                              | Grok 额度                                 |
| `openrouter.ai`                                                                                        | OpenRouter 默认接口                       |
| 自定义中转站域名                                                                                       | 通过 Metrix.Bar 0.4.0+ 按域名弹窗动态授权 |
| `Claude Code-credentials`（macOS 钥匙串）                                                              | 自动读取 Claude Code CLI 登录凭据         |
| `~/.claude/.credentials.json`、`~/.codex/auth.json`、`~/.gemini/oauth_creds.json`、`~/.grok/auth.json` | 本地 CLI 凭据文件                         |

手动覆盖的 Claude 凭据与自定义中转站 API Key 均通过 Metrix.Bar 受管 secret 存入系统钥匙串，不以明文写入 `localStorage`。

## 安装

需要 **Metrix.Bar 0.4.0+**。下载 [aiusage.bar](dist/aiusage.bar?raw=1)，然后导入 [Metrix.Bar](https://metrix.bar/)。

## 开发

在当前目录运行以下命令：

```sh
pnpm install
pnpm check
pnpm test
pnpm build
```

构建产物为 `dist/aiusage.bar`。

## 许可证

[Apache-2.0](LICENSE)。
