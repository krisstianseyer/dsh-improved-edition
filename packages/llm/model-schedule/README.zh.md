---
description: "按本地时间切换会话模型，并附有 Web 客户端编辑的 pin 文件与设置命名空间。"
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-model-schedule

[English](README.md) | 中文

## 概述

`dsh-llm-model-schedule` 按本地时间切换会话模型：当某个时间窗口覆盖指定 IANA 时区的当前时间时，下一个回合会为该会话记录该窗口的提供方、模型与推理强度。pin 可以让单个会话不再被切换，`enabled` 字段是部署级的全局开关。窗口列表、时区和开关都是即时设置，因此 Web 客户端无需重启 Host 即可编辑。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发者备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在需要让会话跟随时间表的地方挂载一行配置。`enabled` 为 false 时插件不做任何事，也不会改动任何已 pin 的会话。

```yaml
- id: model-schedule
  name: '@deepseek-ai/dsh-llm-model-schedule'
  config:
    enabled: true
    timeZone: Asia/Shanghai
    windows:
      - days: weekdays
        start: '09:00'
        end: '18:00'
        provider: deepseek-official
        model: deepseek-chat
      - days: all
        start: '22:00'
        end: '06:00'
        provider: deepseek-official
        model: deepseek-reasoner
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `false` | 全局开关；为 false 时不改动任何会话的选择 |
| `timeZone` | `Asia/Shanghai` | 用于判定时间窗口的 IANA 时区 |
| `windows` | `[]` | 按优先级排列的窗口；第一个覆盖当前时间的生效 |
| `pinsFile` | `$DSH_HOME/model-schedule.json` | 服务在加载时读取并以原子方式重写的 pin 文件 |

每个窗口包含 `days`（`all`、`weekdays`、`weekends`）、`start` 与 `end`（格式 `HH:MM`）、`provider`、`model`，以及可选的 `reasoningEffort`。`start` 晚于 `end` 的窗口跨越午夜：`start` 之后的时间属于当天开始的窗口，`end` 之前的时间属于前一天开始的窗口，因此日期过滤以开始日为准。开始与结束时间相同、时间格式不合法，或提供方与模型为空的窗口会被忽略。

### 服务

`ctx.modelSchedule` 拥有开关与 pin。

| 方法 | 契约 |
|---|---|
| `snapshot()` | 返回脱离的 `enabled`、`timeZone`、`windows` 与 `pins`（会话 id 到路由键） |
| `pin(sessionId, selection)` | 把该路由记录为会话的 pin，并停止切换该会话 |
| `unpin(sessionId)` | 删除 pin；该会话下一个回合起重新跟随时间表 |
| `setEnabled(enabled)` | 把 `enabled` 写入本插件的设置条目 |

pin 文件是 JSON：`{"version": 1, "pins": {"<会话 id>": "<provider>/<model>"}}`。第一个 `/` 分隔路由的两部分。除此之外没有地方记录 pin，因此删除条目或整个文件后，这些会话会在下次加载时解除 pin。

### 可编辑设置

所有配置字段都是 volatile 的。Web 客户端的设置页通过共享的配置表单服务写入本插件的 `model-schedule` 设置条目，插件在下一个回合采样新值。窗口行提供来自实时模型目录的提供方与模型选项，因此保存的窗口命名的是 Host 正在提供的路由。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

### 钩子选择

插件监听 `agent/inbox/claimed`。AgentLoop 先认领回合的第一批输入、发出该事件，然后才读取 `agent.model.current()`，因此同步监听器可以调用同步的 `agent.model.select(selection)`，该步骤随即以窗口的路由准备请求。`agent/pre-step` 太晚，因为循环在派发它之前已经固定了步骤的模型选择；`agent/turn-stopping` 只能影响到下一个回合。

同一回合的后续步骤也会触发认领事件，因此插件按会话记录已服务的回合号，每个回合最多切换一次。所选路由是持久的：`select()` 追加一条 `model/selection` 会话事件，因此日志记录了哪些回合由哪个模型产生，切换也能在恢复后保留。

<a id="validation-limit"></a>
### 校验限制

从认领事件到循环读取 `agent.model.current()` 之间没有校验点：`ctx.llm.resolveCallConfig` 是异步的，排队微任务不可能在循环的同步读取之前运行。因此插件直接选择窗口的路由，不向适配器确认它能否解析，并依赖设置编辑器只保存实时模型目录提供的路由。在组合配置里手写的 `windows` 条目会被原样选中；未知路由表现为该回合失败的模型请求。

### 源码导览

| 文件 | 作用 |
|---|---|
| [`src/schedule.ts`](src/schedule.ts) | 纯函数的窗口判定、边界计算与 pin 语义 |
| [`src/pins.ts`](src/pins.ts) | pin 文档解码与原子替换 |
| [`src/index.ts`](src/index.ts) | 插件入口、服务、认领监听器与每回合一次切换 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [LLM 分组说明](../README.zh.md) —— 同组的模型提供方与模型路由包。
- [设置](../../settings/settings/README.zh.md) —— 可编辑字段背后的持久用户设置接缝。
- [生成的配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-llm-model-schedule) —— 全部可接受字段及其源码声明。

-----

<a id="model-experience"></a>
## 开发备注

非权威的工作笔记，不构成契约。

- pin 文件直接位于 `$DSH_HOME` 下；home 路径分类会把新状态放进 `state/`，日后迁移需要配套迁移逻辑。
- 人工 pin 有服务方法但没有设置控件；卡片只编辑开关、时区与窗口。

## 模型体验

### 按时间表选择路由

#### 模型看到什么

不注入任何新内容。切换追加的是一条与人工选择相同的持久 `model/selection` 事件，既有的模型变更提示会在历史中标记路由移动的位置。

#### Token 影响

与等价的人工选择相同；请求首次使用新路由时会追加那条提示。

#### KV Cache 影响

路由变更与其他模型切换一样会断开前缀：下一次请求为新模型开启新的 KV Cache 序列。

## 已知限制与待办

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了时间表能覆盖的范围，属于当前包的约束。

- **选择时不经过适配器校验** —— 窗口路由未经 `ctx.llm.resolveCallConfig` 解析即被记录；见[校验限制](#validation-limit)。
- **人工选择不会自动 pin** —— 会话控制器通过 `agent.model.select()` 记录人工选择，也不会发出可区分的事件，因此插件无法区分人工选择与自身的选择。`pin(sessionId, selection)` 是唯一的 pin 途径，目前没有客户端界面调用它。
- **每回合只切换一次** —— 跨越两个窗口的回合会保持开启时的路由，直到下一个回合。
- **pin 以会话 id 为单位** —— fork 出的会话带有父会话的记录但不带 pin，它会在首个回合跟随时间表。
- **夏令时空档** —— 时区跳过的开始或结束时间会按转换前生效的偏移计算，因此边界落在被跳过的小时内；重复出现的墙钟时间取较早的瞬间。
- **`setEnabled` 需要设置服务** —— 没有该服务的部署需要在组合配置里编辑 `enabled` 字段。

<a id="dev-note"></a>
### 开发者备注

<details>
<summary>面向维护者的工作上下文 — 点击展开</summary>

无。

</details>
