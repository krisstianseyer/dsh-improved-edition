---
description: "通过 scrypt 摘要、签名浏览器 Cookie 与自带匿名表单实现共享服务器密码登录。"
kind: "package-reference"
---

# @deepseek-ai/dsh-host-authentication-password

[English](README.md) | 中文

## 概述

面向浏览器与 API 调用方的服务器密码认证 Provider。激活时读取一个环境变量，用 scrypt 计算摘要并丢弃明文；此后名为 `dsh-server-password` 的签名 Cookie 承载每次成功登录。匿名路由提供自包含的登录表单、接收提交，并在退出时清除 Cookie。既无该 Cookie、也无 token 或扫码参数的入口导航会被重定向到表单，而不是显示 401 页面。该 Provider 通过现有 ConnectionAuthentication 注册表加入，因此启动 Token 与扫码配对可与其并存。

## 目录

- [使用方式](#use-this-package)
- [登录流程与失败处理](#sign-in-flow-and-failures)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用方式

将此函数插件与 Connection、Credentials 和 WebServer 一同挂载。它注入 `connection`、`connection.authentication` 和 `credentials`，其 Web 部分等待 `webServer`，因此即使组合中没有 HTTP 监听器，Provider 仍可校验 Cookie。包运行入口导出 `name`、`inject`、`Config` 和 `apply`。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `passwordVariable` | `'DSH_SERVER_PASSWORD'` | 存放明文密码的环境变量；缺失或为空时本 Provider 保持禁用 |
| `cookieMaxAgeDays` | `30` | 浏览器 Cookie 的绝对有效期，单位为天 |
| `realmLabel` | `'DeepSeek Harness'` | 登录文档中显示的应用名称 |

```yaml
- name: '@deepseek-ai/dsh-host-authentication-password'
  config:
    passwordVariable: DSH_SERVER_PASSWORD
    cookieMaxAgeDays: 30
```

激活只读取该变量一次。缺失或为空时记录一行日志且不注册任何内容，Token、扫码配对以及其他 Provider 照旧决定访问权限。否则插件以随机 16 字节盐、N=16384、r=8、p=1 派生 64 字节 scrypt 密钥，内存中只保留该摘要，绝不记录或再次读取密码。修改环境变量需要重新加载插件；已签发的 Cookie 因签名密钥持久化而在过期前继续有效。

Cookie 签名密钥是 Credentials 中的 `host-authentication-password/browser-session` grant 记录，首次激活时创建、之后复用。Cookie 值为 `v1.<payload>.<signature>`：payload 携带请求 `Host`、签发时间与过期时间，签名为对 `dsh-server-password|host|issued|expires` 计算的 HMAC-SHA256。校验以常量时间比对签名，再校验 Host，再校验签发与过期区间，因此为某个 authority 签发的 Cookie 在同一浏览器的其他 port 上被拒绝，且不会续期。

每个已登录浏览器都认证为插件拥有、激活时以 owner principal 创建的同一个 Peer。该 Peer 同时服务页面与 API 请求，并与插件同寿，因此卸载插件会连同其路由、中间件和失败记录一起结束现存连接。

<a id="sign-in-flow-and-failures"></a>
## 登录流程与失败处理

`GET /login` 返回自包含的 HTML 文档：内联 CSS 使用中性系统字体栈，一个带 `autocomplete="current-password"` 的密码字段、一个提交按钮，文案依据 `Accept-Language` 在英文与中文之间选择。文档不加载客户端 bundle，也不请求第三方资源，其表单以 `application/x-www-form-urlencoded` 提交回 `./login`。

`POST /login` 最多读取 4 KiB 请求体，以常量时间与已存摘要比对。密码正确时按配置写入 `HttpOnly`、`SameSite=Lax`、`Path=/` 与 `Max-Age`，在受理 socket 提供 TLS 时追加 `Secure`，并返回 `303` 到 `./`。密码错误时重新渲染表单，附带错误行与状态 401。请求体超过上限返回 413，地址预算用尽后的拒绝返回 429。

失败次数按远端地址保存在内存中：十分钟内十次失败即耗尽该地址的预算，登录成功会清除它。每次失败还会在返回拒绝之前加入一小段延迟：每连续失败一次 25 毫秒，最多 100 毫秒。密码与任何 Cookie 值都不会被记录。

`GET /logout` 清除 Cookie 并返回 `303` 到 `./login`。

一个 `webserver/request` 监听器用表单替代入口页的拒绝响应：不带有效密码 Cookie、不带 `token` 或 `login` query 参数、且没有任何已注册 Provider 准入的 `GET` 或 `HEAD` 请求 `/` 或 `/index.html` 时，返回 `303` 且 `Location: ./login`。委托前会执行页面本身会遇到的那次准入，因此已通过启动 Token 或扫码配对登录的浏览器仍留在应用中，被拒绝的来源或校验失败也保留各自的响应。API 路径、静态资源、其他路径与其他方法照常交给各自的路由 owner，Provider 被禁用时根本不会安装该监听器。

Cookie 相关实现有意保持自包含。Token 插件的浏览器会话实现属于其包内部，且绑定不同的 Cookie 格式与记录 scope，因此本包自行持久化签名密钥记录并实现相同的 HMAC 模式，而不是导入该实现。

<a id="further-exploration"></a>
## 延伸阅读

- [Connection](../../client/connection/README.zh.md) — ConnectionAuthentication 注册、Peer 与请求来源策略。
- [WebServer](../webserver/README.zh.md) — 命名路由、请求中间件与监听器协议。
- [Credentials](../../credentials/credentials/README.zh.md) — 持久化签名密钥记录。
- [Token 认证](../authentication-token/README.zh.md) — 与本 Provider 并存的默认启动 Token 交换。

<a id="model-experience"></a>
## 开发备注

非权威的工作笔记，不构成契约。

- 限流器的失败次数、窗口与退避时长是 `login-limiter.ts` 中的常量；需要不同阈值的部署必须修改代码。
- Cookie 签名对每条凭据记录使用一个密钥；更换该记录会一次性让所有浏览器失效，而不是逐个失效。

## 模型体验

无，本插件认证 HTTP 调用方，不贡献任何模型输入。

#### KV Cache effect

无；认证不修改模型请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- **共享单一身份** — 所有已登录浏览器都认证为同一个插件拥有的 owner Peer。没有按用户的身份、没有按设备的撤销列表，也无法在日志或审计中区分两个已登录浏览器。
- **明文存放在 Host 环境变量中** — 插件内存中只保留 scrypt 摘要，但任何能读取 Host 环境的进程都能读取 `passwordVariable`，且修改后的值只有在重新加载后才生效。
- **已签发的 Cookie 会跨过密码变更** — 签名密钥持久化，校验也不再读取密码，因此环境变量改变后 Cookie 仍在其配置有效期内存活。轮换时需同时替换凭据记录。
- **失败计数是进程内、按地址的** — 重启即清空；位于反向代理之后时所有客户端共享代理地址，一个客户端的十次失败会挡住全部客户端。
- **重定向只覆盖入口文档** — 把应用挂载在路径前缀下、或提供其他入口文档的部署仍由该路由 owner 处理，并显示 owner 自己的拒绝响应。
- **明文 HTTP 不加密传输密码与 Cookie** — Cookie 的 `Secure` 属性由监听器的 TLS 决定；在明文监听器前终止 TLS 的代理不算。
- **登录文档只提供英文与中文文案** — 其他任何 `Accept-Language` 偏好都读取英文文案。
