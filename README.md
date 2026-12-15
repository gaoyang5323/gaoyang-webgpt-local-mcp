# WebGPT to Local MCP by Gaoyang

**Created by [Gaoyang](https://github.com/gaoyang5323)** · Windows x64 / macOS Apple Silicon / macOS Intel

通过网页版 ChatGPT 调用本地 MCP 工具。桌面端统一管理隧道、工具权限、审批和调用记录。

[下载最新版本](https://github.com/gaoyang5323/gaoyang-webgpt-local-mcp/releases/latest) · [跨平台使用说明](跨平台说明.txt)

## 快速使用

1. 从 Releases 下载对应系统的 ZIP 并解压。Windows 运行 `GaoyangMCP.exe`，macOS 打开 `GaoyangMCP.app`。发布包未签名，Mac 版本尚未经过真机测试。
2. 在桌面窗口的「MCP 服务」添加程序或回环 URL，保存后选择允许调用的工具。内置「文件权限」默认关闭，可选一个具体目录，选择只读或审批后新建。
3. 根据[官方指南](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)下载 tunnel-client，在「隧道连接」选择程序并填写 Tunnel ID、运行密钥，校验后连接。ChatGPT 插件中选择该隧道，刷新工具后调用 `gateway_status` 验证。
4. 也可以单独开启自建穿透，使用支持 Bearer 认证的 MCP 客户端访问 HTTPS 反向代理。

## 桌面功能

- 登录自启可选。关闭窗口后托盘保持运行，60 秒后释放渲染窗口。退出应用请使用托盘菜单。
- 「Codex 任务」选择已登录的 Codex CLI 和工作目录，按顺序执行只读任务，最长 15 分钟。远程工具需单独启用。提交、查询和取消均需审批。任务仅保存在内存中。
- 「偏好设置」默认每天检查 GitHub 最新版本。私有仓库需要授权，可选择本机 Git 登录或加密保存只读令牌。只提示新版本，不自动下载安装。
- 通过官方隧道时，tunnel-client 主动向 OpenAI 发起 HTTPS 连接。中继通过 stdio 接收请求，再携带仅限本机使用的令牌调用网关。管理功能只在桌面窗口提供。独立运行的外部隧道不会被窗口接管。
- 关闭自建穿透会吊销其令牌。暂停接入会拒绝等待中的审批，重启仍保持暂停。已开始的任务需单独取消。

## 服务与权限

桌面端首次读取 `services.json`，编辑后的配置保存在个人数据目录内的 `servers.json`。支持 stdio、SSE 或 Streamable HTTP 服务。只添加可信的本机服务。`read` 中的工具会直接执行，`approve` 中的工具每次调用均需要本机审批。不要把命令执行或文件修改工具加入只读列表。项目不包含任何个人隧道凭据。

| 端口 | 用途 |
| --- | --- |
| 18743 | 官方隧道健康检查 |
| 18744 | 本地控制台 |
| 18745 | 内部转发 |
| 18746 | 自建穿透源站，默认关闭 |

只允许对外代理 18746 的 `/mcp`，保留 HTTPS 和 Authorization 请求头。请勿公开管理端口。关闭自建入口会吊销令牌。

## 从源码运行

使用 Node.js 24 和 Python 3，运行以下命令。请先关闭占用同一端口的网关实例。

```sh
npm ci --ignore-scripts
npm test
npm start
```

在本机打开 http://127.0.0.1:18744/ 查看状态或审批。完整的本机配置需要桌面应用。通过环境变量 `XT_CONFIG` 指定个人服务配置路径，避免将私人设置提交到 Git。使用 `python pack.py` 下载并校验 Electron 运行时，生成 Windows 和 Mac 桌面包至 `release/`。
