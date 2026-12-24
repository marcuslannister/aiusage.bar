[English](README.md) | 简体中文

# AI 用量看板（Metrix.Bar）

在 [Metrix.Bar](https://metrix.bar/) 的菜单栏、看板、刘海屏与桌面小组件中统一查看 **Claude Code、Codex、Gemini、Grok** 的订阅配额，以及自定义 **AI 中转站（sub2api、new-api / one-api、OpenRouter 与通用中转站）** 的额度与余额。所有凭据仅留在本机。

|                                                                                                                          看板                                                                                                                          |                        刘海                        |                                                                                                                         大号小组件                                                                                                                         |                                                                                                               菜单栏                                                                                                                |
| :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :------------------------------------------------: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/overview-zh-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/overview-zh-light.webp" /><img alt="AI 用量看板" src="docs/overview-zh-light.webp" /></picture> | <img alt="AI 用量刘海" src="docs/notch-zh.webp" /> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/widget-zh-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/widget-zh-light.webp" /><img alt="AI 用量大号桌面小组件" src="docs/widget-zh-light.webp" /></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/tray-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/tray-light.webp" /><img alt="AI 用量菜单栏" src="docs/tray-light.webp" /></picture> |

## 可以帮你做什么

- **一站查看主流 AI 订阅配额**：集中展示 **Claude Code**、**Codex**、**Gemini** 与 **Grok** 的 5 小时与每周限额、分模型窗口、订阅等级、额外消费及积分余额。各服务位置固定，顶部提示最需要关注的额度。
- **接入自定义 AI 中转站**：在看板内随时添加、编辑与删除 **sub2api**、**new-api / one-api**、**OpenRouter** 及自定义中转站（`Cmd/Ctrl+N`），查看日/周/月额度、速率限制、重置时间与钱包余额。
- **提前发现消耗偏快**：每个配额窗口都带有进度条、周期进度刻度与“偏快”标记；展开详情可查看预计用完时间、100%→0% 剩余趋势图与 35 天往期柱图。
- **多形态提醒与直达**：在菜单栏常驻主要用量，搭配刘海屏（Metrix.Bar Plus）与桌面小组件；支持每周期一次阈值提醒（默认 90%，设为 `0` 关闭）。悬停或点击服务可查看趋势与详情，右键或从详情页、托盘菜单及提醒通知均可直达对应配额页面。

## 安装与配置

1. 需要 **Metrix.Bar 0.6.0+**。下载 [aiusage.bar](dist/aiusage.bar?raw=1) 并导入 [Metrix.Bar](https://metrix.bar/)。
2. 直接复用本机已登录的 AI 工具，无需重复配置：
   - **Claude Code**：在 macOS 上自动读取 Claude Code 的系统钥匙串登录项，或读取 `~/.claude/.credentials.json`（路径可在设置中修改）；也可在设置中手动粘贴访问令牌或凭据 JSON，含刷新令牌时会自动续期。看板不会续期 Claude Code 自己的钥匙串令牌，使用一次 Claude Code 即可续期。
     - 如需避免 Claude 钥匙串弹窗，请启用「仅读取 Claude Code 状态栏用量」。需要先配置状态栏脚本，将 `rate_limits.five_hour` 和 `rate_limits.seven_day` 分别写入 `~/.cache/claude-code/rate-limits.json` 的顶层字段 `five_hour` 和 `seven_day`，并用 Unix 时间戳（秒）记录 `updated_at`。面板显示文件中的更新时间。用量仅在脚本写入新数据时更新，已重置的窗口会隐藏。此模式不会回退到 Claude 凭据或调用 Claude 接口。
   - **Codex**：运行 `codex login` 完成登录，自动读取 `~/.codex/auth.json` 并在过期时自动刷新。
   - **Gemini**：运行一次 `gemini` 完成 Google 登录，自动读取 `~/.gemini/oauth_creds.json`。
   - **Grok**：运行一次 `grok` 完成登录，自动读取 `~/.grok/auth.json`。
3. **添加自定义中转站**：点击看板右上角 **＋**（`Cmd/Ctrl+N`），选择中转站类型并填写地址与 API Key，保存时按提示确认域名网络授权即可。删除中转站后会自动回收不再使用的域名权限。

看板每 5 分钟自动刷新一次；展开看板距上次刷新超过 5 分钟时会自动补拉最新数据。

## 常用设置

| 设置项                         | 默认值                        | 说明                                                                            |
| ------------------------------ | ----------------------------- | ------------------------------------------------------------------------------- |
| **语言**                       | 跟随 Metrix.Bar               | 跟随应用语言、English 或简体中文                                                |
| **Claude 凭据文件**            | `~/.claude/.credentials.json` | 本地 Claude Code OAuth 凭据文件路径（macOS 同时自动读取钥匙串登录项）           |
| **Claude 凭据（手动覆盖）**    | _留空_                        | 可选，手动粘贴访问令牌或凭据 JSON，存入系统钥匙串且优先于文件与钥匙串           |
| **Codex 认证文件**             | `~/.codex/auth.json`          | Codex CLI 登录文件路径                                                          |
| **中转站密钥（自动管理）**     | _自动管理_                    | 在面板添加或编辑自定义中转站时自动存入系统钥匙串                                |
| **显示方式**                   | 用量（已用）                  | 在面板、菜单栏、刘海屏与小组件中显示已用用量（`used`）或剩余余额（`remaining`） |
| **菜单栏样式**                 | 富信息                        | 按服务横排图标与双周期数值（`rich`），或仅显示最紧迫数值（`compact`）           |
| **提醒阈值 %**                 | `90`                          | 任一窗口达到该百分比时每周期提醒一次，`0` 为关闭                                |
| **额度紧张时在刘海中短暂提醒** | 开启                          | 按当前速度会在重置前用完额度或达到提醒阈值时，在刘海中短暂优先展示              |

## 隐私与权限

- **凭据仅留在本机**：手动填写的令牌与中转站 API Key 均安全保存在操作系统钥匙串中；本地 CLI 凭据文件（`~/.claude/.credentials.json`、`~/.codex/auth.json`、`~/.gemini/oauth_creds.json`、`~/.grok/auth.json`）及 macOS 钥匙串项仅用于查询对应官方用量接口。
- **最小化网络访问**：仅连接 Claude Code、Codex、Gemini、Grok、OpenRouter 的官方用量接口，以及你主动添加并授权的自定义中转站域名。
- **通知与外部链接**：仅在超过阈值时发送可选提醒，仅在你从详情页、菜单或通知主动打开时通过系统浏览器访问对应页面。

## 许可证

[Apache-2.0](LICENSE)。
