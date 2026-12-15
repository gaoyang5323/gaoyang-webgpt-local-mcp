# WebGPT to Local MCP by Gaoyang

**Created by [Gaoyang](https://github.com/gaoyang5323)** · Windows x64 / macOS Apple Silicon / macOS Intel

通过网页版 ChatGPT 调用本地 MCP 工具。桌面端统一管理隧道、工具权限、审批和调用记录。

[下载 v2.0.0](https://github.com/gaoyang5323/gaoyang-webgpt-local-mcp/releases/tag/v2.0.0) · [跨平台使用说明](跨平台说明.txt)

## 快速使用

1. 从 Releases 下载对应系统的 ZIP 并解压。Windows 运行 `GaoyangMCP.exe`，macOS 打开 `GaoyangMCP.app`。发布包未签名，Mac 版本尚未经过真机测试。
2. 把允许访问的普通文本文件放入用户主目录下的 `XiaotongFiles`。默认允许读取，创建文件需要在窗口中批准，45 秒超时自动拒绝。
3. 根据[官方指南](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)配置 tunnel-client，使用随包的 relay 作为 stdio 命令。ChatGPT 插件中选择该隧道，刷新工具后调用 `gateway_status` 验证。
4. 也可以单独开启自建穿透，使用支持 Bearer 认证的 MCP 客户端访问 HTTPS 反向代理。

## 服务与权限

使用 `services.json` 配置 stdio、SSE 或 Streamable HTTP 服务。只添加可信的本机服务。`read` 中的工具会直接执行，`approve` 中的工具每次调用均需要本机审批。不要把命令执行或文件修改工具加入只读列表。项目不包含任何个人隧道凭据。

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

在本机打开 http://127.0.0.1:18744/ 。通过环境变量 `XT_CONFIG` 指定个人服务配置路径，避免将私人设置提交到 Git。使用 `python pack.py` 下载并校验 Electron 运行时，生成 Windows 和 Mac 桌面包至 `release/`。
