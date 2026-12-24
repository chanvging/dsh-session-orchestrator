# 会话编排器（Session orchestrator）

新增一个 **Orchestrator（编排器）** 智能体预设和九个工具，以及输入框上方的任务面板。这个预设是一个只把工作交给子智能体、自己不干活的会话，因此始终空得出手来接你的下一个需求。v0.7.0 起，每次 activation 还由 Host 施加软/硬时间预算；v0.9.0 起，独立切片可以用 `dispatch_parallel` 真正并行启动。

## 一个包，两个角色

bundle 的 patch 把这个模块加载两次：

| 行 | 角色 | 做什么 |
|---|---|---|
| `session-orchestrator` | Host，未设 `role` | 为所有会话注册 `dispatch_task`、`dispatch_parallel`、`continue_task`、`remember_session`、`recall_sessions`、`open_task`、`list_tasks`、`mark_task_done`、`mark_task_needs_input`；在 Web Host 上注册本会话的任务面板读取与操作路由 |
| `preset-orchestrator` → `orchestrator-scope` | 预设内部，`role: scope` | 只调用 `ctx.tools.restrict({deny})` 收窄那一个预设 |

两行都注册工具会冲突；从 Host 行去限制会收窄所有会话，而不是只收窄一个预设。由 patch 里的 `role` 决定走哪条路。

## 预设的工具面

没有 shell、写入、读取、搜索。Host 目录当前注册 9 个工具；预设里另有平台自带的管理工具：

| 保留的工具 | 为什么 |
|---|---|
| `dispatch_task` | 新的有界派发入口；总是创建 `standard` 工人，并要求模式、验收和思考力度 |
| `dispatch_parallel` | 一个批次启动 2–4 个独立切片；要求同一事情、写入范围不重叠，并明确部分启动失败不是回滚 |
| `continue_task` | 给同一件事的同一个工人下一片工作；要求新的验收和预算，拒绝运行中或已结束的事情 |
| `mark_task_needs_input` | 最后一步已完成、但下一片必须等用户提供事实、决定或权限时，把未结束的事情标成「待你补充」 |
| `send_message`、`interrupt_agent` | 给运行中的工人追加指令，或让它停下 |
| `list_agents` | 进度视图 |
| `remember_session`、`recall_sessions` | 对本会话自己子智能体的持久备注 |
| `ask_user_question` | 唯一不能靠派发解决的事——问你 |
| `todo_write` | 跨多次派发的计划 |

v0.5.0 加入了三个事情台账工具 `open_task`、`list_tasks`、`mark_task_done`；v0.7.0 又加入 `continue_task`；v0.8.0 加入 `mark_task_needs_input`；v0.9.0 加入 `dispatch_parallel`。它们都不命中 `deny`，因此进入预设；Host 目录与 `npm test` 的工具清单均覆盖这 9 个名字。

`deny` 也堵住了不经过 shell 就能碰到这台机器的通道：connector agents（它们会启动自带 shell 的本地外部 agent）、`wincu` 的 MCP 工具，以及通用 MCP 资源工具（GUI 自动化可以点按并保存文件），还有 `wait_agent`（在一轮里阻塞等待，和去读文件是同一类错误）。

这个列表不只有静态部分。按名字精确拒绝总会落后于变化中的工具集，而且这不是假设：`wincu` 服务改过好几个工具名，还加过 `batch`，它的 `steps` 可以执行 click、keypress、set_value、type_text——每一个都是被禁的动作，却全都能通过一个名单上从未出现过的名字触达。所以激活时还会读取实时目录，把找到的每个 `mcp__wincu__*` 和 `connector_*` 都加进拒绝名单。静态名单里仍保留着已经没有任何工具提供的旧名字；这没问题，反而让名单领先于目录。

## 有界工单、时间盒与检查点

工单包含任务、背景、约束、可判定验收、工作方式、检查点和回报结构。`mode` 与 `acceptance` 在 schema 和执行时都必填；执行时重复校验，是为了覆盖仍按旧 schema 校验的会话。五种模式：

- `investigate`：只读调查，只回答问题；不改文件、不启动服务、不跑全量测试，回报压到三段。
- `implement`：只做本片改动，不执行 git 写操作；除非验收要求，不跑全量测试。
- `review`：只读评审；结论必须来自实际命令或实际复现并贴出输出。
- `verify`：只验证不修源码；执行验收指定的检查，报告真实通过/失败/跳过数。
- `commit`：实现与验证已完成才允许 git 写操作，并在证据里给出提交哈希与信息。

停止条件：“它一直在查”是工人跑偏最常见的方式，因此工单要求：

- **验收满足 → 停。** 剩余工作写进“遗留与风险”，由派发方决定是否另开一片。
- **连续两次尝试没有产生新的可验证信息 → 停。** 报告已经排除了什么，而不是换措辞重试。
- **检查点 → 停并交回。** 范围要越界、出现第二个独立问题、需要新的产品或权限决定，或预算到点时，不再扩展，按检查点格式结束本轮。

Host 不等工人自己报告：每次 activation 都登记开始时间，并按模式默认值设软、硬两个计时器（`investigate` 6/10、`implement` 20/35、`review`/`verify` 12/20、`commit` 5/10 分钟）。软预算通过 `sendMessage` 发 `[TIMEBOX]`，要求工人停止开新方向、只用已有证据收口；硬预算优先用 `interruptByParent`，缺失时回退到精确 live parent 的 `interrupt`。步骤通常以 `aborted` 结束，其事项落到**中断**；最终状态以平台回报为准，若它恰在此前完成，`hard-interrupted` 标记仍提示结果可能不完整，必须核对证据。软硬预算均可通过 `softMinutes` / `hardMinutes` 覆盖，校验为 1–240 的整数分钟且软小于硬。主智能体不轮询、不持表；它收到完成通知后只做语义判断：继续、收窄、结束这一片或停止。

计时器是插件进程内的，不是持久调度器。插件重载、进程崩溃或 Host 重启会丢失仍在运行的 watchdog；这不能被解释成子智能体已经安全停止。之后必须从 `list_tasks` 的最新步骤判断真实状态，必要时重新派发或手动中断。较早启动、尚无新预算字段的步骤在普通 `send_message` 唤醒时按模式默认值重新计时。

v0.5.1 起【工作方式】还带两条纪律：

- **输出纪律**：每一步只做一个决定，想清楚下一步就直接调工具，不在思考里反复推演同一分支；思考与回答共用输出上限，思考过长会让这一步被截断、回答不完整。最终回报只写结论与关键证据，不整段粘贴文件内容或日志。收到“继续”时，接着已有输出往下写，不从头重写。
- **上下文纪律**：不要因为对话变长、自估接近上下文上限就提前收尾、跳过验收或要求换新会话；平台会在接近上限时自动压缩较早历史，本会话可以继续把验收做完。

检查点不是平台事件，也不是新状态：它就是一次 activation 的结束。提前收口时工人最多写 8 行——当前结论、已完成、证据、未确认或越界、建议下一步（最多 2 项）。每个步骤在台账里记录 `mode`、`softMinutes`、`hardMinutes`、`runKey` 和 `watchdog`（`soft-sent` / `soft-failed` / `hard-interrupted` / `hard-failed`），供列表与面板区分“正常完成”“软预算后收口”“被硬预算中断”。

## 思考力度

`effort`（`off` / `low` / `medium` / `high` / `xhigh` / `max`）只选择子会话的思考力度，不选别的：provider 和 model 保持继承，所以路由不会漂移。它**必填**——没有默认值，也不继承。

这些是 id，不是线上字段值。profile 里 provider 的 `reasoningEfforts` 映射决定每个 id 实际发送什么，所以同一个名字在不同网关可以是不同含义。这层分离很关键：某个网关曾用一个 400 回答 `medium` 子会话——`reasoning_effort must be low, high, xhigh, max, or an integer within [1, 100]`——修复该在映射里（`medium: high`），不在这个工具里；在这里删掉这个名字，会把所有读同一份目录的入口一起删掉。

运行时发现帮不上忙，这点值得说明，因为它看起来应该有用：`llm.resolveModelInfo()` 返回的是映射后的 id，所以它报告的是 profile 声明了什么，哪怕这个名字对应的线上值会被端点拒绝。部署想换一组可选值，直接覆盖：

```yaml
- id: session-orchestrator
  name: '@chanvging/dsh-session-orchestrator'
  config:
    efforts: [low, medium, high]
```

这份列表同时驱动 schema 枚举和执行时校验，所以较早启动的会话也会在工具执行时被按名字拒绝，而不是在端点那里失败。

继承是第一版的做法，但实测失败：管理会话在 `max` 时，没写力度的子会话也继承成了 `max`。管理者的力度和工人的力度回答的是不同问题——一个负责判断，一个负责执行——一个值不能同时服务两边，而省略字段也不是一个决定。把字段设为必填，就是把选择放在有判断力的那一方，并由工具的渲染结果报告该值，方便审计。

它做成参数而不是自动映射，是因为合适的档位取决于工作是判断还是机械操作，而这从请求里看得出来。`low` 的工人会给出自信而浅薄的结论，编排器又没有阅读工具去核对——所以评审或根因追查值得 `high`，执行一条已知命令则不需要。

已实测：`effort: high` 的派发生成的子会话，其投影状态记录了所要求的思考力度，而 provider 与 model 仍然来自父会话的路由。

schema 层的 `required` 后来被证明不够。在改动之前启动的会话仍按旧工具 schema 校验，结果没写 effort 的派发照样通过，子会话又落到本会话的 `max`——正是这次改动要堵住的泄漏。现在工具在执行时也拒绝，代价是一次重试，而不是一个用错力度的工人。修复后实测：不带 effort 的调用被拒绝；`effort: low` 的调用产生的子会话记录为 `low`，而会话本身仍是 `max`。

## 登记表与会话隔离

状态按会话分目录。每个编排会话一个目录，里面一份 `sessions.json`：

```
<workspace>/.dsh-orchestrator/<session>/sessions.json
```

`entries` 是一个扁平列表，只属于这个会话；`recall_sessions` 也只返回调用方自己的条目。

第一版在一个 workspace 文件里维护扁平列表，还把它描述成可复用会话的共享池。那是错的，一次尝试就推翻了它：对另一个会话条目里的 id 调用 `send_message`，回答是 `agent "…" is not a member of this subagent tree`。智能体只能在自己的树内寻址，所以工作区级的共享池在宣传一种读者永远用不到的东西。后来改成每个会话一个桶；v0.5.0 又进一步——既然根本没有跨会话操作的需求，一个会话直接一个目录、一个文件，连桶的键都不再需要。

旧的工作区级文档保留在原处，旧会话第一次读取时，它的桶会被迁移进各自的新目录。有两件事值得写下来：不是你启动的会话不归你复用；`recall_sessions` 与 `list_agents` 互补——一个说有哪些现存子智能体，一个说每个是干什么用的。

最初 v1 的条目在写入时不知道属于哪个会话，无法归属，因此不会显示给任何人；从原会话重新登记才能让它回到视野里。

## 事情，不是工人

用户跟踪的是事情，不是子智能体。一件事（`R2 修复登录超时`）可能要三次派发——评审、实现、验证——三次做完也未必结束。所以这里有两层记录、两个层级：

| 层级 | 谁写的 | 表达什么 |
|---|---|---|
| 步骤（一次子智能体运行） | 平台：`subagent/start`、`subagent/end` | running、`completed` / `error` / …，以及工人交回的收尾文字 |
| 事情（`R1`、`R2`…） | 用户：聊天里宣告后经 `mark_task_done` 转录，或在任务面板点击「验收并结束」「结束这件事」 | 已结束——没有别的途径能让它结束；中断后的结束只表示用户决定不再处理，不改写步骤结果 |

`open_task` 开立事情并返回编号；编号来自台账里的 `nextId` 计数器，和标题无关。标题只写人读的内容；以 `R33：` / `R33:` 开头的标题会被直接拒绝，且拒绝时不消耗 `nextId`，避免模型先猜编号再让插件猜回来。读取旧记录时，显示层仍会忽略这种前缀，避免小号编号与旧标题编号互相矛盾。带 `task` 的 `dispatch_task`、`dispatch_parallel` 和 `continue_task` 把该次 activation 作为步骤归档到事下，`role` 写明它做什么；步骤另存模式、软/硬预算、内部 `runKey`、`watchdog`，并行批次还存 `batchId` 与 `scope`。`list_tasks` 派生出分组：

- **进行中** — 有步骤还在运行，或一步都还没开始
- **中断** — 最后一步以 `completed` 之外的任何状态结束（`max-tokens`、`error`、`aborted`、`refusal`），或者**最近一个并行批次仍是最后活动且批内有成员失败**。更早失败、但被后续步骤接续的串行事情不因旧步骤停在中断
- **待验收** — 所有步骤都已结束，最后一步是 `completed`，且最近并行批次没有未接续的失败，主智能体认为这一片可以交付，而用户还没说这件事结束。这个状态是派生的，永不存储，因为“步骤都做完”不是“事情做完”；软预算后的检查点也落在这里
- **待你补充** — 最后一步同样 `completed`，但主智能体显式调用 `mark_task_needs_input`，记录它需要用户提供的事实、决定或权限。它与待验收共用“最后一步完成”，区别是下一步被用户阻塞；旧客户端不会猜出这个状态，必须由主智能体主动标记
- **已结束** — 只在用户说了之后才成立

并行批次的多个步骤同时处于 `running` 时，`displayState` 的“任一步骤未结束就是进行中”规则让事情保持**进行中**；全部进入终态后，如果最近批次仍是最后活动且有成员失败，整件事判为**中断**，不会被数组最后一个 `completed` 掩盖。若批次之后还有独立的串行步骤，仍按最后一步判断，但批次摘要继续保留失败信息。批次成员不是原子事务：启动成功的步骤照常计时和归档，启动失败的切片写入批次记录的 `failed`，不会伪造成步骤；即使全部启动失败，也会留下可展示的失败摘要。Host 的一次性写入避免同批步骤在并发启动时互相覆盖；跨两个批次或派发的并发写入仍按“后读后写”处理，这正是要求把共享写入放在串行地基阶段的另一个原因。

`mark_task_needs_input({ task, note })` 只接受派生状态为 `awaiting-acceptance` 或已经是 `needs-input` 的未结束事情；它把结构化说明写进 `task.needsInput`，并让 `displayState` 返回 `needs-input`。进行中、中断、没有步骤或已经结束的事情都会被拒绝，不会把一次运行中的等待伪装成“需要用户补充”。新步骤启动时（`dispatch_task`、`continue_task`、普通 `send_message` 唤醒或平台 `subagent/start`）清除这个标记，因此旧标记不会压住后续“进行中”的显示；面板读取派生状态与批次摘要，不根据工人收尾文字猜测。

聊天里的 `mark_task_done` 只做一件事：转录用户的宣告。`userSaid` 必须逐字引用用户原话，且不能为空。代码无法核实这段引文真的出现在用户消息里——这道防线是 persona 加可审计的记录：编造的引文会留在台账里，一眼可见，但台账已经错了。面板按钮是另一条真人入口：它记录自己的来源，不需要也不允许模型代写引文。

### 面板与完成来源（v0.6.0）

浏览器端由 `client.js` 注册到 `conversation.input.dock` 插槽，只负责展示与发请求；事实仍以磁盘上的 `tasks.json` 为准。客户端每秒读取一次当前会话的快照，页面隐藏时暂停，恢复可见时立即刷新；`generatedAt` 不参与变更比较，实质字段没变就不重渲染整棵树。连续失败两次后摘要条上直接显示「离线」并退避重试，旧快照保留为最近一次结果，不伪装成实时状态；如果还没拿到第一份快照，此时也只显示摘要条和离线状态，不编造零计数。

Host 只在 `webServer` 可用时，以 `auth: 'required'` 注册 `/dsh-session-orchestrator/api`：

| 方法与路径 | 请求 | 结果 |
|---|---|---|
| `GET /state?session=…` | 查询当前会话；会话 id 必须能解析到已有会话及其工作区 | `{ ok: true, snapshot }`；未知、非法或路径穿越的 id 只得到空任务列表，不泄露其他目录 |
| `POST /complete` | `{ sessionId, taskId }` | 仅把派生状态为 `awaiting-acceptance` 的事情写为 `state: 'done'`、`closedBy: 'panel'`、`closedAt`、`updatedAt`，删除 `closedFrom` 和既有的 `userSaid`；成功返回 `{ ok: true, changed: true, undoUntil, snapshot }`。`undoUntil` 是本次 `closedAt + 15000`；已经 `done` 的重复提交不改写，返回 `changed: false`，面板结束时仍给出原截止时间，否则为 `0`。`needs-input` 一律 409，不能把还需要用户输入的事情验收掉 |
| `POST /end-interrupted` | `{ sessionId, taskId }` | v0.6.1：仅把派生状态为 `interrupted` 的事情写为 `state: 'done'`、`closedBy: 'panel'`、`closedFrom: 'interrupted'`、`closedAt`、`updatedAt`，删除 `userSaid`，不改任何步骤；成功返回 `{ ok: true, changed: true, undoUntil, snapshot }`，截止时间规则与幂等规则同 `/complete` |
| `POST /undo` | `{ sessionId, taskId }` | 仅当事情因面板而结束且 `0 ≤ now - closedAt ≤ 15000`，恢复 `state: 'open'` 并删除 `closedBy`、`closedFrom`、`closedAt`、`userSaid`，返回 `{ ok: true, snapshot }`；过期返回 409 `expired`，来源不是 `panel` 或已经撤销返回 409 `not-panel` |

面板 API 不是公开的模型工具：请求必须带自定义头 `x-dsh-orchestrator-panel: 1`，有 `Origin` 时必须与 `Host` 同源，并由 DSH Web 服务器原有的会话认证把关；状态响应 `no-store`。写入只发生在当前 `sessionId` 对应的台账里。模型仍只有 Host 注册的九个工具，不能调用面板端点。

`/complete` 对进行中、已中断、待你补充、待验收但还没有步骤的事，以及任何派生状态不是 `awaiting-acceptance` 的开放记录，一律返回 409 `not-awaiting` 和最新快照，不写盘。这样轮询稍有延迟也不会把仍在跑的步骤标成已结束，也不会把“等用户补充”误当成验收。`/end-interrupted` 的校验与撤销语义见下一节。客户端只在请求成功且服务端给出的截止时间尚未过去时显示撤销；计时用响应对应的剩余窗口，不用可能过期的渲染时间。若请求已经落盘但响应丢失或无法解析，界面提示正在核对而不是谎报失败；下一次快照若出现窗口内的面板结束，也会恢复撤销入口，并按快照区分正常完成与中断后结束。撤销条在面板折叠时仍留在任务摘要上方，结束、撤销、过期或按 Esc 收起后有明确的键盘焦点去处：可撤销时到「撤销」，否则到摘要按钮。

快照只暴露界面需要的字段：事情的 `id/title/doneWhen/state/needsInputNote/needsInputAt/createdAt/updatedAt/closedAt/closedBy/closedFrom/userSaid`，步骤的 `childId/name/role/mode/state/startedAt/endedAt/softMinutes/hardMinutes/watchdog/summary`。`state` 是派生的 `awaiting-acceptance/needs-input/open/interrupted/done`；原始 `done` 才算已结束。`needsInputNote` 是 `mark_task_needs_input` 记录的具体缺口，`needsInputAt` 是标记时间；待验收卡片没有这两个字段的内容。步骤时间后显示预算与 watchdog 标记；软预算后的待验收卡片会把提示改成“只是检查点”，不把它说成全部交付；待你补充卡片显示缺口，不显示验收按钮。`closedFrom` 只在原始 `state: 'done'` 且 `closedBy: 'panel'`、记录值为 `'interrupted'` 时返回 `'interrupted'`，其余情况返回空串，因此聊天完成或普通面板完成不会因残留字段被误标成中断后结束。已结束的来源分别显示：普通面板完成显示「你在任务面板点击了『验收并结束』」，中断后由面板结束显示「中断后，你在任务面板点击了『结束这件事』」并用中性的叉号标记；聊天完成且有 `userSaid` 时显示你的原话；旧记录缺少 `closedBy` 时按 `message` 处理。若模型对已经由面板结束的事情再次调用 `mark_task_done`，返回原记录且 `userSaid` 仍为空，不会把面板结束改写成聊天完成，也不会改写 `closedFrom`。

派发子智能体与面板并发时，`dispatch_task` 在等待启动前已结束的事情上拒绝继续派发；启动返回后先重读台账，再只追加自己的步骤。等待期间面板若已经结束了这件事，结束来源、`closedFrom` 和 `closedAt` 保持不动；若结束又被撤销，新步骤仍会写上，但不会让旧的结束记录复活。模型调用 `mark_task_done` 也只转录明确的聊天宣告，不覆盖面板留下的来源或时间。

### 用户结束中断的事（v0.6.1）

中断表示当前最后一步没有正常完成，并不表示用户已经放弃。v0.6.1 之前面板只有一种结束入口，中断的事情即使没人想再处理，也只能一直占着摘要计数；现在把“正常完成”和“用户决定收工”分开记录。中断不会自动隐藏、自动变成待验收或自动结束；它需要用户在中断卡片上明确点「结束这件事」。

界面上，**待验收**只显示主按钮「验收并结束」，**待你补充**只显示缺口说明、没有结束按钮，**中断**只显示次按钮「结束这件事」和说明「最后一步没有正常完成，仍算未结束。」；进行中和已结束的卡片没有操作按钮。中断卡上的按钮不是“强制完成”或“继续”：点击后请求 `/end-interrupted`，按钮禁用并显示「正在记录…」，成功后提示「已结束」并提供与正常完成相同的 15 秒撤销入口。结束的中断卡离开**中断**与摘要中的未结束计数，收进默认折叠的**已结束**组，来源行写明「中断后，你在任务面板点击了『结束这件事』」，图标用中性叉号而不是完成勾。撤销成功按恢复后的实际状态提示：原样回到中断时说「已撤销，…仍为中断」，普通待验收仍说「仍待验收」，若并发步骤让事情实际仍在进行则只说「仍算未结束」。

台账里，这次操作只把原始记录改为 `state: 'done'`、`closedBy: 'panel'`、`closedFrom: 'interrupted'`、`closedAt` 与 `updatedAt`，并确保没有 `userSaid`。它不追加一个虚假的 `completed` 步骤，不修改任何步骤的终态、摘要或时间，也不删除历史、部分输出或子智能体会话。`list_tasks` 仍列出原步骤数与最后一步的名称、状态和摘要，步骤汇总写「没有全部正常完成」；已结束行的来源说明是用户决定不再处理，明确告诉编排器不要重试或重新打开。这是产品中唯一的“中断后结束”语义，模型看到的不是正常交付。

`/end-interrupted` 与另外两个面板操作走同一套鉴权、来源检查、无缓存响应和会话隔离。它只接受当前确实派生为 `interrupted` 的开放记录：进行中（包括还有步骤在运行）、待验收、未开始的事情都返回 409 `not-interrupted` 和最新快照，不写盘；不存在返回 404。已经 `done` 的记录不改写，返回 `changed: false` 和原有 `closedBy`、`closedFrom`、`closedAt`，只有原来确实是面板结束且截止时间未过才返回有效的 `undoUntil`。模型没有新增“结束中断”的工具，也不能调用面板端点把用户未点过的事情写成这种来源；聊天里由用户明确宣告的结束仍经 `mark_task_done` 记为 `closedBy: 'message'` 并保存引文。

撤销继续用 `/undo`，按原始面板结束时间和同一个 15 秒窗口判断，不区分结束前是待验收还是中断。成功时原始状态改回 `open` 并删除 `closedBy`、`closedFrom`、`closedAt`、`userSaid`；面板不另存结束前的步骤副本，撤销也不回放快照。因为步骤一直原样保留，派生态重新得到 `interrupted`（或原本的 `awaiting-acceptance`），不会制造完成步骤。若这 15 秒内有并发的步骤更新被记入，撤销看到的是最新步骤：有运行中的步骤就回到进行中，不能把它谎报成原来的中断。过期撤销保持已结束和中断后结束的来源；聊天或旧式消息结束从未有面板撤销权。无论结束还是过期，原步骤与子会话都还在，区别只在事情是否仍占着未结束的位置。

### Host 时间盒与有界执行（v0.7.0）

这一版把“执行过久”从提示词劝告变成 Host 的计时控制，同时不降低验收标准。`dispatch_task` 与 `continue_task` 都要求 `mode` 和 `acceptance`，并接受可选的 `softMinutes` / `hardMinutes`；默认值见上节表格，校验为 1–240 的整数分钟且软小于硬。`dispatch_parallel` 对每个切片复用同一套校验和预算。执行时重复校验，覆盖仍使用旧 schema 的会话。

每次 activation 在台账里都有独立步骤和 `runKey`。`dispatch_task` 启动成功后写入步骤并调用 `watchdog.track`；`dispatch_parallel` 并发启动所有切片，成功后一次性写入步骤，再逐个登记 watchdog；`continue_task` 在发送消息前追加步骤、登记 active 状态并计时。平台 `subagent/start` / `subagent/end` 事件只带持久化的 `info.parentSessionId`（durable direct creator）；插件以它定位直接父会话，需要 live Agent 时再通过 `ctx.agents.get` 取得，用于软提醒或回退中断。普通 `send_message` 唤醒一个已结束的子智能体时，如果没有现成 active，插件会找到它所属的未结束事情、追加一个沿用上次模式和预算的步骤，然后开始计时。`subagent/end` 先 `settle` 计时器，再按 `runKey` 写入终态、收尾文字和已有 watchdog 标记；因此一个子智能体的多次 activation 不会互相覆盖步骤。

软预算回调通过 live parent 的 `sendMessage` 发送一段 `[TIMEBOX]`，要求工人停止开新方向、只用已有证据按检查点收口并结束本轮。发送被接受时步骤标记 `soft-sent`，失败则标记 `soft-failed`；这不会取消硬预算。硬预算回调先尝试 `interruptByParent(childId, parentSessionId, 'continuable')`（组合提供时），缺失或抛错时回退到精确 live parent 的 `interrupt(childId, { kind: 'ancestor', agent: parent })`；两种路径都成功才标记 `hard-interrupted`，都失败标记 `hard-failed`。标记只表示请求被接受或失败，不伪造子智能体已停止；最终状态仍来自 `subagent/end`。`hard-failed` 时硬计时器已经消耗，列表明确要求主智能体立即确认并手动处理。

计时器使用 `setTimeout` 并 `unref`，不阻止 Host 进程退出；插件 dispose 时清理。它们不持久化：插件重载、进程崩溃或 Host 重启会丢失仍在运行的 activation 计时。这是已记录的限制，不是完成信号；`list_tasks` 里的 `running` 步骤仍可能需要人工中断。

`continue_task` 不替代 `send_message`：它只处理台账内、同一件事、同一个已归档子智能体的下一片工作。它要求上一片已经结束、当前没有 live watchdog，并要求新的 `mode` 和验收。运行中调用会拒绝；完成后调用会追加步骤而不是覆盖旧回报。主智能体仍可在证据不足时用 `review` 或 `verify` 单独派发，验证者不修改源码。

### 并行批次（v0.9.0）

并行不是把 `dispatch_task` 放进循环。`dispatch_parallel` 一次接收 2–4 个完整工单，先用同一个 `resolveMatter` 路径确认事情未结束，再对每一片独立执行 `prepareWorkSlice`；`scope` 必填，`commit` 切片在启动前拒绝（集成后单独提交），所有校验通过后才调用 `startActivation`，并用 `Promise.all` 让启动请求同时发出。单个切片启动失败不会回滚其他已启动的切片：成功者照常写入 `running` 步骤并计时，失败者只进入输出的 `failed`，序号从 1 开始，对应输入数组的位置。工具因此可能返回“部分成功”，persona 要求主智能体处理它，而不是把整个批次当成已交付。

每个成功步骤带 `batchId` 与 `scope`；同批中两个**写入模式**（`implement` / `commit`）声明相同非空 `scope` 会在启动前被拒绝，只读切片可以复用范围。字符串相等只能挡住最明显的争抢，不能证明 `src/auth` 与 `src/auth/session.ts` 不相交，所以真正的范围纪律仍由调查后的依赖规划负责。并行工单还会在 prompt 里写明“同批第几片、批次 id、只处理自己的范围，发现共享状态或隐藏依赖就停止交回”，避免工人靠猜。

批次没有 barrier 工具，也不需要在 Host 常驻一个批次状态：完成通知仍逐个到达，`list_tasks` 里 `running` 的步数就是未收口切片数；只有所有步骤都终态，`displayState` 才允许事情进入待验收。为了不在压缩后丢失整批信息，台账另存一条轻量批次记录：`id`、`count`、`createdAt`、启动失败 `failed`；成员状态不复制，仍由步骤的 `batchId` 派生。`list_tasks` 的 `lastBatchState`、`lastBatchCompleted`、`lastBatchRunning`、`lastBatchFailed`、`lastBatchMembers`、`lastBatchFailures` 就是这份派生摘要。主智能体负责等齐、对账并另派集成/验证，批次本身不合并结果。

台账的派生状态随之调整：**中断**通常看最后一步，但最近一个并行批次仍是最后活动且批内有成员失败时会覆盖最后一步的 `completed`。较早一次 `aborted` 后，`continue_task` 成功 `completed`，这件事回到**待验收**；否则一次超时会让事情永久停在中断，后续成功也无法通过面板完成。面板会在软预算后的待验收卡片上提示“只是检查点”，仍然由用户决定是否结束。

### `max-tokens`：两种截断形态

`max-tokens` 是思考型模型最容易撞上的问题。日志观察：输出 token 由隐藏思考与所有可见输出共用，在 16 000 token 上限下，子会话被截断成两种不同形态。

- **闷在思考里**：六个子会话在思考途中被截断，其中五个最后一条消息只有 `reasoning` 块，没有任何工具调用或文字——这一步真的什么都没产出。六个里有两次还是 `low` 力度，所以降低思考力度不是解药。
- **可见回答写了一半**：后来的子会话 `5791f522`（turn 1 / step 119）结束时已有 47 481 字符的思考，**并且**已经写出了 7 950 字符的可见报告——一份写到一半被掐断的回答。平台把已输出部分保留在工人的对话里，并提示可以发送“继续”。

不管哪种，这一步都不是已交付的结果，`list_tasks` 都显示为**中断**，绝不会显示成**待验收**。恢复动作按交回了什么区分：优先用 `continue_task` 给同一个休眠工人一个最小续做，沿用上下文、追加步骤并重新计时；若这件事没有台账或只需短澄清，才用 `send_message`。若 `last` 显示已有部分输出，要求它从断点接着写而不是重写；若什么都没交回，就只要求一行最小回复（当前结论或唯一的下一个动作）。同一个工人连续两次被截断，就别再唤醒它，把剩余工作拆小重派。

这个后果是有意设计的：事情永远不会自己变成已结束。`list_tasks` 让它停在**待验收**、**待你补充**或**中断**，编排器被明确告知该问你要信息、该验收，还是该恢复，而不是推断一个它无权宣布的完成。

## 复用优于替换

子智能体是完整会话，平台的 `dsh-compaction-basic` 同样作用在它们身上。token 压力越过路由阈值时，它把最旧的平衡历史压缩成一条摘要消息，近期尾部原样保留，同一个 agent 继续。按部署的模型策略（`contextWindow` 300 000、`maxTokens` 16 000、余量 65 536），阈值是 `min(300000 × 0.8, 300000 − 16000 − 65536) = 218 464` tokens，逐字保留的尾部预算是 `(300000 − 16000) × 0.16 = 45 440` tokens。提供方确认的上下文溢出还会额外触发一次最大头部压缩并重试。

会话日志实测：几个子会话分别被压缩 1、2、6、6、9 次；每次最后一次压缩之后，同一个子会话又继续跑了 28、26、142、49、8 步。所以一个看到旧工人历史长或刚空闲就新开子智能体的管理者，扔掉的正是平台费力保留下来的积累上下文。

管理者无法触发压缩：`/compact` 是用户命令，也不存在面向模型的压缩工具。它不需要——用 `continue_task` 继续同一个工人，平台会在压力需要时压缩。persona 把这一点写成规则，派单模板也告诉工人不要仅仅因为上下文在变长就提前停止或要求换新会话。

诊断必须来自记录的步骤终态，而不是猜测：

| 步骤终态 | 含义 | 管理者的动作 |
|---|---|---|
| `completed` | 工人交付了结果，现在空闲；如果 `watchdog` 是 `soft-sent`，这是检查点而不是整件事完成 | 判断是否用 `continue_task` 派下一片；用户确认后才结束事情 |
| `aborted` | 硬时间盒到点，Host 中断了 activation；输出可能不完整 | 先读已有证据，再决定是否用更窄的 `continue_task`；绝不能当作完成 |
| `max-tokens` | 被输出预算截断；可能有保留的部分可见输出，也可能什么都没交回 | 用 `continue_task` 要最小续做：有部分输出就接着写，没有就要求一行最小回复；绝不称之为上下文耗尽 |
| 自动压缩与溢出重试之后仍为 `error` | 真正的上下文失败 | 把剩余工作拆小重派 |

编排器的 persona 共九条，顺序是：先开立事情；创建或复用前先 `recall_sessions` 与 `list_tasks`；把工单写成有模式、验收、预算的一片；范围不清时先做只读侦察；让 Host 计时而不是自己轮询；把每次完成当检查点并做语义决策（缺用户输入时用 `mark_task_needs_input`，否则留在待验收）；按形态恢复 `max-tokens`；只依据步骤终态诊断、不因上下文长或空闲换人；只有用户能结束事情。

## 每个会话一个目录

`<workspace>/.dsh-orchestrator/<session>/sessions.json` 与 `tasks.json`。

工作区级单文件是第一版形态，它在两处都失败了：智能体只能在自己树内寻址，所以别的会话的条目命名的是不可达的东西；而一件事属于开启它的对话——“R2”意味着**这段**对话被交代做的第二件事。旧的工作区级文档保留在原处，它的按会话分桶在第一次读取时迁移。

## 已验证

- Host 目录注册了九个工具；安装后插件摘要报告 `failed: 0`。`dispatch_parallel`、`continue_task`、预算参数与 v0.8.0 的待补充状态在 `npm test` 中覆盖。
- 预设行出现在预设列表中，与内置预设并列。
- 同一份预设内容实测为 9 个工具，没有 `read` / `grep` / `glob` / shell / `connector_*` / `mcp__wincu__*` / MCP 资源工具。
- `dispatch_task` 从一个自身没有任何工具的会话调用，也给了子会话 `standard`；必填的 `effort` 实测落到子会话（`low` 记录为 `low`，会话本身仍是 `max`；`medium` 被 profile 映射为 `high`）。
- 登记表往返与作用域：`remember_session` 把条目写进编排会话自己目录下的文件，`recall_sessions` 在那里读回；旧工作区级文件里的条目在首次读取时迁入了新目录。
- 事情生命周期：`open_task` 返回 `R1`；带 `task: R1` 的派发被列在“进行中”并带一个运行中的步骤；子会话结束后 `list_tasks` 显示“待验收”，并带上从 `subagent/end` 取得的收尾文字——事情本身仍未结束，这正是设计意图。
- 中断渲染用一条临时注入的 `max-tokens` 记录验证过（测完已恢复真实台账）；真实会话里也观察到 `max-tokens` 步骤停在“中断”一侧。
- `mark_task_done` 在真实会话中成功记录了用户宣告：4 件事标为 `done`，每件都有 `closedAt` 和用户原话 `userSaid`。
- 截断的两种形态均有日志实证：六个子会话在思考中被截断（五个零可见输出，两次为 `low` 力度）；`5791f522` 在 turn 1 / step 119 以 47 481 字符思考加 7 950 字符可见报告结束。
- 压缩同样作用于子智能体：子会话分别被自动压缩 1、2、6、6、9 次，之后同一会话继续跑 28、26、142、49、8 步。一次编排器报告“上下文耗尽”，追下去实际是 `max-tokens` 输出截断。
- v0.6.1 的 Host 回归（`npm test`）覆盖：正常完成、待验收、进行中、未开始和消息结束均不能被误记为中断后结束；带部分输出的 `max-tokens` 事情由面板结束后保留原步骤与摘要、不写引文，重复提交或换端点提交都不改写来源；撤销恢复原中断，过期则保留结束及来源；模型不能再改写；并发派发后追加的步骤不会抹掉 `closedFrom` 或旧的 `closedAt`，撤销时按最新步骤返回进行中。
- v0.6.1 还以隔离的 React/JSDOM 渲染和模拟面板响应验证了中英文界面：只有相应卡片出现操作按钮、提交期间的禁用与忙碌提示、成功后的折叠归档与来源、撤销恢复中断的提示、过期撤销、状态已变的 409 冲突、响应丢失后经轮询恢复撤销入口，以及原有正常完成流程。这些验证没有读取或修改桌面的真实任务台账。
- v0.8.0 Host 回归（`npm test`）新增：`mark_task_needs_input` 只接受最后一步 `completed` 的未结束事情，拒绝进行中、中断和已结束记录；待补充说明进入 `list_tasks` 与面板快照；`/complete` 对待补充返回 409；`subagent/start` 等新步骤入口清除标记。面板会在待补充卡片上显示缺口且不提供验收按钮。
- v0.8.2 Host 回归（`npm test`）新增：`open_task` 拒绝标题开头的 `R33：` / `R33:` 前缀且不消耗 `nextId`；旧标题前缀在 `list_tasks`、继续工单和面板快照中仍被隐藏，真实编号以 `task.id` 为准。
- v0.9.0 Host 回归（`npm test`）新增：`dispatch_parallel` 一次启动 2–4 个切片，成功者共享 `batchId` 并各自写 `scope`；少于 2 片、缺少 scope、`commit` 切片、两个写者声明同一 scope 时在启动前拒绝；并行 prompt 包含批次位置、范围纪律和冲突停止条件；两个子会话都结束后，事情才从进行中进入待验收；面板快照带出 `batchId` 与 `scope`。
- v0.9.1 Host 回归（`npm test`）新增：`task.batches` 持久化轻量批次记录（`count`、启动失败、`createdAt`）；批内先失败、最后完成时仍为**中断**；`list_tasks` 带出 `lastBatchState`、完成/运行/失败计数、成员和启动失败；全部启动失败也留有批次记录。隔离 UI harness 验证失败批次提示的渲染。
- v0.7.0 Host 回归（`npm test`）覆盖：模式/验收必填与预算倒置拒绝；调查工单的只读规则、检查点与 6/10 预算；软预算 `[TIMEBOX]` 与 `soft-sent`；硬预算在 `interruptByParent` 可用时使用它、否则回退 live parent 的 `interrupt`，并写 `hard-interrupted`；`continue_task` 追加步骤、使用 12/20 预算并拒绝运行中；普通 `send_message` 唤醒追加并计时；较早 `aborted` 后重试 `completed` 回到待验收。测试使用注入的假 timer 和临时台账，不接触真实记录。
- 面板的预算标签与软预算检查点提示使用隔离 React/JSDOM 渲染检查；没有点按真实桌面面板。

尚未验证：`config.efforts` 覆盖路径；把模型 `maxTokens` 提到 16 000 以上时网关是否接受；插件重载后仍在运行的 Host watchdog 恢复。
