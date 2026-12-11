# Agent Note: 按本地时间切换模型 —— 认领时刻的选择与它无法拥有的校验

Status: implemented

[English](2026-12-10-model-schedule.md) | 中文

## Problem

希望在上班时段使用更便宜的模型、夜间使用更强模型的人，只能在每个回合手工修改会话模型，因为模型选择属于会话，而回合边界正是 AgentLoop 固定该选择的位置。因此自动切换需要一个既在循环读取选择之前、又是同步的扩展点，还需要一份关于使用者自身选择的持久声明，让时间表永远不会与之冲突。

## Decision

一个包 `@deepseek-ai/dsh-llm-model-schedule`（`packages/llm/model-schedule`）承载纯函数的墙钟判定、pin 文件与 `ctx.modelSchedule` 服务。随附的 Web 组合以主机行 `model-schedule` 挂载它，通用设置页通过共享的配置表单服务编辑它的 volatile 设置。

### 认领事件是唯一安全的钩子

`agent/inbox/claimed` 由 `ReactLoopInbox.claim` 发出，而 `ReactLoopAgent.preStep` 的第一条语句就是调用它；下一条语句是 `agent.model.current()`，`select()` 是同步的。因此该事件的监听器可以在步骤固定模型选择之前记录窗口的路由。备选方案各有具体缺陷：`agent/pre-step` 收到的是已经固定的 `modelSelection`，`agent/request` 按文档不能更改提供方或模型，`agent/turn-stopping` 只能影响下一个回合。

同一回合的后续步骤会再次触发认领，因此插件按会话保存已服务的回合号，每个回合最多切换一次。监听器中追加的 `model/selection` 是持久的，这让"模型可见即已记录"规则保持成立：日志记录了每个请求使用的路由。

### 选择不经过适配器校验

`ctx.llm.resolveCallConfig` 返回 Promise，而在同步发出事件与循环的同步读取之间不可能运行任何异步操作，因此窗口路由被直接记录，不会请求适配器解析它。另一个方案 —— 提前一个回合在 `agent/turn-stopping` 校验 —— 会让每次切换延迟一个回合，且首个回合仍然没有校验。

补偿方式是写作层面的约定：设置编辑器提供来自实时模型目录的提供方与模型选项，因此通过 Web 客户端保存的窗口命名的是正在提供的路由。直接写入组合配置的 `windows` 条目会被原样选中；未知路由会使该回合的模型请求失败，这正是循环已经具备的显式失败。

### pin 是显式的，人工检测被有意省略

会话控制器记录人工模型选择时使用与时间表相同的 `agent.model.select()` 调用，也不会发出能区分两者的事件。因此监听持久 `model/selection` 事件也会把 AgentLoop 在创建时配置的会话一并 pin，从而悄悄地在所有地方禁用时间表。插件改为拥有 `$DSH_HOME/model-schedule.json` 这个 pin 文件，并在 `ctx.modelSchedule` 上暴露 `pin`/`unpin`；没有任何路径会自动 pin 会话，通用设置卡片目前也不调用这两个方法。这是已记录在案的缺口，而非疏忽：将来出现用户选择事件，或卡片中增加 pin 控件，都能补上它。

全局开关保存在设置文档而不是进程状态里，`setEnabled` 写入该文档，因此一个字段就是唯一权威。按要求 `model-schedule.json` 直接位于 `$DSH_HOME` 下；home 路径分类指南会把新文件放在 `state/` 下。

## Alternatives considered

- **在 `agent/turn-stopping` 做异步校验** —— 合法，但每个窗口都会晚一个回合生效，窗口开启后的首个回合永远不会切换。
- **把任何记录选择的会话都 pin 住** —— 最简单的人工覆盖检测，但也是错的：它会在创建时 pin 住新会话并禁用整个功能。
- **通过 `agent/request` 选择** —— 该钩子必须保持已固定的提供方、模型与推理强度，因此无法切换。

## Consequences

切换从不拖延回合：认领监听器同步选择，窗口路由无法解析时该回合的模型请求直接失败，而不是占住队列。插件不会自动 pin 任何会话，因此日志中的 `model/selection` 是某回合由窗口路由执行的唯一记录。pin 文件在 `$DSH_HOME` 下直接放入一个持久状态文件，位于 home 路径指南分配的 `state/` 分类之外；在设置卡片获得控件之前，人工 pin 只能通过 API 使用。

## Verification

- `packages/llm/model-schedule/tests/schedule.spec.ts` 固定墙钟规则：普通时区、America/New_York 的两次转换、跨午夜窗口、日期过滤、未排序的窗口列表、无效窗口与边界瞬间。
- `packages/llm/model-schedule/tests/plugin.spec.ts` 在手工构建的上下文上挂载插件，断言关闭时不做任何事、覆盖窗口每回合切换一次、已 pin 的会话永不被切换、未匹配的时间不改动选择，以及 `pin`/`unpin` 经由 pin 文件往返。
- `tsc -b` 针对插件与设置页两个解决方案，加上两个包的 vitest 套件，即为验收命令。
