# 会话编排器（Session orchestrator）

新增一个 **Orchestrator（编排器）** 智能体预设和十三个工具，以及输入框上方的任务面板。这个预设是一个只把工作交给子智能体、自己不干活的会话，因此始终空得出手来接你的下一个需求。v0.7.0 起，每次 activation 还由 Host 施加软/硬时间预算；v0.9.0 起，独立切片可以用 `dispatch_parallel` 真正并行启动；v0.10.0 起事项只放用户关心的扁平结果，休眠工人接管与唤醒全部经过台账，原生 `send_message` 被禁用；v0.11.0 加入可选的版本化共享简报、追加式共享笔记、工单与自述自动留档，以及按需启动的全新只读独立复核；v0.12.0 加入由主智能体写给用户的总体交付说明，并把任务面板改为结论首要、worker 过程默认折叠。

## 一个包，两个角色

bundle 的 patch 把这个模块加载两次：

| 行 | 角色 | 做什么 |
|---|---|---|
| `session-orchestrator` | Host，未设 `role` | 为所有会话注册 `dispatch_task`、`dispatch_parallel`、`continue_task`、`remember_session`、`recall_sessions`、`open_task`、`list_tasks`、`mark_task_done`、`mark_task_needs_input`、`update_brief`、`record_task_note`、`record_delivery`、`verify_step`；在 Web Host 上注册本会话的任务面板读取与操作路由 |
| `preset-orchestrator` → `orchestrator-scope` | 预设内部，`role: scope` | 只调用 `ctx.tools.restrict({deny})` 收窄那一个预设 |

两行都注册工具会冲突；从 Host 行去限制会收窄所有会话，而不是只收窄一个预设。由 patch 里的 `role` 决定走哪条路。

## 预设的工具面

没有 shell、写入、读取、搜索。Host 目录当前注册 13 个工具；预设里另有平台自带的管理工具：

| 保留的工具 | 为什么 |
|---|---|
| `dispatch_task` | 新的有界派发入口；总是创建 `standard` 工人，并要求模式、验收和思考力度 |
| `dispatch_parallel` | 一个批次启动 2–4 个独立切片；要求同一事情、写入范围不重叠，并明确部分启动失败不是回滚 |
| `continue_task` | 给本会话已有的休眠工人下一片工作，可以把它从其他事项或未登记状态纳入指定事项；要求新的验收和预算，拒绝运行中或已结束的事情 |
| `open_task` / `list_tasks` | 开立用户事项；查看分组、给用户的交付说明及其是否过时、共享简报与有效笔记、步骤绑定、留档位置和最近独立复核结论 |
| `update_brief` / `record_task_note` | 可选地维护稳定方向的小型版本化简报，追加有后果的决定、事实、假设或疑问；普通笔记不升版本 |
| `record_delivery`（0.12.0） | 交付就绪后写下用户看的短总体结论，可选附用法/查看方式与注意事项；不注入工单，不替代复核，不结束事项 |
| `verify_step` | 按需另派全新只读复核者，复核某个已完成步骤的归档工单与证据；结论是咨询性的审查者判断，不是自动验收 |
| `mark_task_needs_input` | 最后一步已完成、且命中重大阻塞例外（只有用户能提供的事实、重大方向决定或授权，无法靠已确认方向或安全、可逆默认解决）时，把未结束的事情标成「待你补充」 |
| `interrupt_agent` | 让运行中的工人停下 |
| `list_agents` | 进度视图 |
| `remember_session`、`recall_sessions` | 对本会话自己子智能体的持久备注 |
| `ask_user_question` | 只用于开局方向对齐，或执行中真正重大、无法安全默认的阻塞例外；不用于普通取舍和进度确认 |
| `todo_write` | 跨多次派发的计划 |

v0.5.0 加入了三个事情台账工具 `open_task`、`list_tasks`、`mark_task_done`；v0.7.0 又加入 `continue_task`；v0.8.0 加入 `mark_task_needs_input`；v0.9.0 加入 `dispatch_parallel`；v0.11.0 加入 `update_brief`、`record_task_note`、`verify_step`；v0.12.0 加入 `record_delivery`。它们都不命中 `deny`，因此进入预设；Host 目录与 `npm test` 的工具清单均覆盖这 13 个名字。`update_brief`、`record_task_note`、`record_delivery` 和 `verify_step` 执行时还会检查调用方是编排树的根会话；工人可以报告新发现，不能直接改共享方向、写用户交付说明或记录复核 verdict。

`deny` 也堵住了不经过 shell 就能碰到这台机器的通道：connector agents（它们会启动自带 shell 的本地外部 agent）、`wincu` 的 MCP 工具，以及通用 MCP 资源工具（GUI 自动化可以点按并保存文件），还有 `wait_agent`（在一轮里阻塞等待，和去读文件是同一类错误）。v0.10.0 起 `send_message` 也被拒绝：它可以直接唤醒任何 worker，却不携带事项、角色、验收和预算，平台事件事后只能猜它属于哪件事，无法可靠补记。插件内部仍通过平台 `subagents.sendMessage` 投递 watchdog 提醒和 `continue_task` 工单，所以禁用模型工具不影响它们。

这个列表不只有静态部分。按名字精确拒绝总会落后于变化中的工具集，而且这不是假设：`wincu` 服务改过好几个工具名，还加过 `batch`，它的 `steps` 可以执行 click、keypress、set_value、type_text——每一个都是被禁的动作，却全都能通过一个名单上从未出现过的名字触达。所以激活时还会读取实时目录，把找到的每个 `mcp__wincu__*` 和 `connector_*` 都加进拒绝名单。静态名单里仍保留着已经没有任何工具提供的旧名字；这没问题，反而让名单领先于目录。

## 有界工单、时间盒与检查点

工单包含任务、背景、约束、可核对验收或粗略成功信号、工作方式、检查点和回报结构。`mode` 与 `acceptance` 在 schema 和执行时都必填；执行时重复校验，是为了覆盖仍按旧 schema 校验的会话。v0.11.0 的字段说明和校验信息已改为“结果或可信成功信号”，不再要求每步写成机械检查清单，探索性工作可描述可信答案会建立什么。五种模式仍然固定各自的权限与目的边界，但边界内的方法、顺序与节奏由工人自主：

- `investigate`：只读调查，只回答问题；不改文件、不启动服务、不跑全量测试，回报压到三段。
- `implement`：只做本片改动，不执行 git 写操作；验证以支撑结论为度，通常先跑定向测试，若交界风险确需更广回归可说明理由后运行，不无目的扩到全量或无关模块。
- `review`：只读评审；结论必须来自实际命令或实际复现并贴出输出；聚焦本轮，但会改变结论的关联问题也报告。
- `verify`：只验证不修源码；可自主选择能支持结论的检查并报告真实结果，阅读代码不能冒充实际运行；普通验证工人的报告不被当作独立复核 verdict。
- `commit`：实现与验证已完成才允许 git 写操作，并在证据里给出提交哈希与信息。

停止条件在 v0.11.0 调整为保留自主性的版本：

- **结论已有足够证据，或边际收益明显下降 → 收口。** 写清已确认、仍未知与建议下一步；不为了清空所有可做项拖住可用结果，也不能拿它逃避难而关键的一步。剩余工作由派发方决定是否另开一片。
- **连续两次尝试没有产生新的可验证信息 → 停。** 报告已经排除了什么、卡在哪里、建议换什么角度，而不是换措辞重试。
- **只有真正需要交回时才按检查点停。** 发现第二个独立问题可以先记下；若它阻塞本轮、需要新的产品/权限决定，或范围/预算将明显超出，才按检查点结束。普通歧义靠代码、证据或安全可逆的小实验自行解决，不逐项请示。

Host 不等工人自己报告：每次 activation 都登记开始时间，并按模式默认值设软、硬两个计时器（`investigate` 6/10、`implement` 20/35、`review`/`verify` 12/20、`commit` 5/10 分钟）。软预算通过 `sendMessage` 发 `[TIMEBOX]`，要求工人停止开新方向、只用已有证据收口；硬预算优先用 `interruptByParent`，缺失时回退到精确 live parent 的 `interrupt`。步骤通常以 `aborted` 结束，其事项落到**中断**；最终状态以平台回报为准，若它恰在此前完成，`hard-interrupted` 标记仍提示结果可能不完整，必须核对证据。软硬预算均可通过 `softMinutes` / `hardMinutes` 覆盖，校验为 1–240 的整数分钟且软小于硬。主智能体不轮询、不持表；它收到完成通知后只做语义判断：继续、收窄、结束这一片或停止。

计时器是插件进程内的，不是持久调度器。插件重载、进程崩溃或 Host 重启会丢失仍在运行的 watchdog；这不能被解释成子智能体已经安全停止。之后必须从 `list_tasks` 的最新步骤判断真实状态，必要时重新派发或手动中断。较早启动、尚无新预算字段的步骤在兼容的普通唤醒路径里按模式默认值重新计时；v0.10.0 起编排器已不再暴露原生 `send_message`。

v0.5.1 起【工作方式】还带两条纪律，v0.11.0 继续保留并补充“方向和自主”“诚实与证据”：

- **输出纪律**：每一步只做一个决定，想清楚下一步就直接调工具，不在思考里反复推演同一分支；思考与回答共用输出上限，思考过长会让这一步被截断、回答不完整。最终回报只写结论与关键证据，不整段粘贴文件内容或日志。收到“继续”时，接着已有输出往下写，不从头重写。
- **上下文纪律**：不要因为对话变长、自估接近上下文上限就提前收尾、跳过验收或要求换新会话；平台会在接近上限时自动压缩较早历史，本会话可以继续把验收做完。
- **方向和自主（v0.11.0）**：方法、顺序、工具和局部取舍由执行者决定，可以挑战错误前提、提出有证据支持的更优路线；不能擅自改变用户可见目标、越过硬边界或扩到无关模块。偏离与发现要写进回报。
- **诚实与证据（v0.11.0）**：实际运行结果、从代码推断的结论和未验证猜测分开写；没跑过的测试不得写成通过。最终报告由宿主自动归档为“工人自述”，它不是独立验证。

检查点不是平台事件，也不是新状态：它就是一次 activation 的结束。提前收口时工人最多写 8 行——当前结论、已完成、证据、未确认或越界、建议下一步（最多 2 项）。每个步骤在台账里记录 `mode`、`softMinutes`、`hardMinutes`、`runKey` 和 `watchdog`（`soft-sent` / `soft-failed` / `hard-interrupted` / `hard-failed`），供列表与面板区分“正常完成”“软预算后收口”“被硬预算中断”。v0.11.0 的新步骤还可带简报版本、笔记快照 id、工单留档与哈希、自述报告位置/哈希；独立复核步骤另有 kind/verdict 等，见后文。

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

事项表保持**扁平**，没有父子关系，也不做汇总。`open_task` 的语义只开用户会独立关心、会独立验收的交付物；模型自己的调研、实现、验证、整理和临时分组都是内部步骤。如果模型已经把工作拆成几个面向用户的事项，就不再为同一批工作另开伞形事项；如果只有一个面向用户的结果，就只开那一个，需求条目和执行阶段都作为步骤。怎样划分留给大模型判断，插件只记录用户真正需要看到的验收单位。现有编号、面板和工具签名都不引入 `parentId` 或派生汇总字段。

- **进行中** — 有步骤还在运行，或一步都还没开始
- **中断** — 最后一步以 `completed` 之外的任何状态结束（`max-tokens`、`error`、`aborted`、`refusal`），或者**最近一个并行批次仍是最后活动且批内有成员失败**。更早失败、但被后续步骤接续的串行事情不因旧步骤停在中断
- **待验收** — 所有步骤都已结束，最后一步是 `completed`，且最近并行批次没有未接续的失败，主智能体认为这一片可以交付，而用户还没说这件事结束。这个状态是派生的，永不存储，因为“步骤都做完”不是“事情做完”；软预算后的检查点也落在这里
- **待你补充** — 最后一步同样 `completed`，但主智能体显式调用 `mark_task_needs_input`，记录只有用户才能提供的重大事实、方向决定或授权。普通的命名、风格、实现方式和可逆权衡不应该进入这里。它与待验收共用“最后一步完成”，区别是下一步被重大例外阻塞；旧客户端不会猜出这个状态，必须由主智能体主动标记
- **已结束** — 只在用户说了之后才成立

并行批次的多个步骤同时处于 `running` 时，`displayState` 的“任一步骤未结束就是进行中”规则让事情保持**进行中**；全部进入终态后，如果最近批次仍是最后活动且有成员失败，整件事判为**中断**，不会被数组最后一个 `completed` 掩盖。若批次之后还有独立的串行步骤，仍按最后一步判断，但批次摘要继续保留失败信息。批次成员不是原子事务：启动成功的步骤照常计时和归档，启动失败的切片写入批次记录的 `failed`，不会伪造成步骤；即使全部启动失败，也会留下可展示的失败摘要。Host 的一次性写入避免同批步骤在并发启动时互相覆盖；跨两个批次或派发的并发写入仍按“后读后写”处理，这正是要求把共享写入放在串行地基阶段的另一个原因。

`mark_task_needs_input({ task, note })` 只接受派生状态为 `awaiting-acceptance` 或已经是 `needs-input` 的未结束事情；它把结构化说明写进 `task.needsInput`，并让 `displayState` 返回 `needs-input`。进行中、中断、没有步骤或已经结束的事情都会被拒绝，不会把一次运行中的等待伪装成“需要用户补充”。工具描述与 persona 都把它收窄到重大阻塞例外：普通产品取舍、风格、实现细节、可逆默认和进度确认由编排器自行决定并记录假设，不调用它打断用户。新步骤启动时（`dispatch_task`、`continue_task`、兼容的普通唤醒或平台 `subagent/start`）清除这个标记，因此旧标记不会压住后续“进行中”的显示；面板读取派生状态与批次摘要，不根据工人收尾文字猜测。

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

面板 API 不是公开的模型工具：请求必须带自定义头 `x-dsh-orchestrator-panel: 1`，有 `Origin` 时必须与 `Host` 同源，并由 DSH Web 服务器原有的会话认证把关；状态响应 `no-store`。写入只发生在当前 `sessionId` 对应的台账里。模型仍只有 Host 注册的十三个工具，不能调用面板端点。

`/complete` 对进行中、已中断、待你补充、待验收但还没有步骤的事，以及任何派生状态不是 `awaiting-acceptance` 的开放记录，一律返回 409 `not-awaiting` 和最新快照，不写盘。这样轮询稍有延迟也不会把仍在跑的步骤标成已结束，也不会把“等用户补充”误当成验收。`/end-interrupted` 的校验与撤销语义见下一节。客户端只在请求成功且服务端给出的截止时间尚未过去时显示撤销；计时用响应对应的剩余窗口，不用可能过期的渲染时间。若请求已经落盘但响应丢失或无法解析，界面提示正在核对而不是谎报失败；下一次快照若出现窗口内的面板结束，也会恢复撤销入口，并按快照区分正常完成与中断后结束。撤销条在面板折叠时仍留在任务摘要上方，结束、撤销、过期或按 Esc 收起后有明确的键盘焦点去处：可撤销时到「撤销」，否则到摘要按钮。

快照只暴露界面需要的字段：事情的 `id/title/doneWhen/state/needsInputNote/needsInputAt/createdAt/updatedAt/closedAt/closedBy/closedFrom/userSaid`；v0.12.0 另加派生的 `delivery: { state, outcome, usage, caveats, recordedAt }`（`state` 为 `none/current/stale`）、`reviewState`、`reviewApplies`、`reportMissing`，只供结论卡和警示，不带原始复核记录或台账路径。步骤字段仍是 `childId/name/role/mode/state/startedAt/endedAt/softMinutes/hardMinutes/watchdog/summary`，不向浏览器快照增加 `reportPath`、`verification`、`delivery` 等原始结构。`state` 是派生的 `awaiting-acceptance/needs-input/open/interrupted/done`；原始 `done` 才算已结束。`needsInputNote` 是 `mark_task_needs_input` 记录的具体缺口，`needsInputAt` 是标记时间；待验收卡片没有这两个字段的内容。步骤时间后显示预算与 watchdog 标记；软预算后的待验收卡片会把提示改成“只是检查点”，不把它说成全部交付；待你补充卡片显示缺口，不显示验收按钮。`closedFrom` 只在原始 `state: 'done'` 且 `closedBy: 'panel'`、记录值为 `'interrupted'` 时返回 `'interrupted'`，其余情况返回空串，因此聊天完成或普通面板完成不会因残留字段被误标成中断后结束。已结束的来源分别显示：普通面板完成显示「你在任务面板点击了『验收并结束』」，中断后由面板结束显示「中断后，你在任务面板点击了『结束这件事』」并用中性的叉号标记；聊天完成且有 `userSaid` 时显示你的原话；旧记录缺少 `closedBy` 时按 `message` 处理。若模型对已经由面板结束的事情再次调用 `mark_task_done`，返回原记录且 `userSaid` 仍为空，不会把面板结束改写成聊天完成，也不会改写 `closedFrom`。

派发子智能体与面板并发时，`dispatch_task` 在等待启动前已结束的事情上拒绝继续派发；启动返回后先重读台账，再只追加自己的步骤。等待期间面板若已经结束了这件事，结束来源、`closedFrom` 和 `closedAt` 保持不动；若结束又被撤销，新步骤仍会写上，但不会让旧的结束记录复活。模型调用 `mark_task_done` 也只转录明确的聊天宣告，不覆盖面板留下的来源或时间。

### 用户结束中断的事（v0.6.1）

中断表示当前最后一步没有正常完成，并不表示用户已经放弃。v0.6.1 之前面板只有一种结束入口，中断的事情即使没人想再处理，也只能一直占着摘要计数；现在把“正常完成”和“用户决定收工”分开记录。中断不会自动隐藏、自动变成待验收或自动结束；它需要用户在中断卡片上明确点「结束这件事」。

界面上，**待验收**只显示主按钮「验收并结束」，**待你补充**只显示缺口说明、没有结束按钮，**中断**只显示次按钮「结束这件事」和说明「最后一步没有正常完成，仍算未结束。」；进行中和已结束的卡片没有操作按钮。中断卡上的按钮不是“强制完成”或“继续”：点击后请求 `/end-interrupted`，按钮禁用并显示「正在记录…」，成功后提示「已结束」并提供与正常完成相同的 15 秒撤销入口。结束的中断卡离开**中断**与摘要中的未结束计数，收进默认折叠的**已结束**组，来源行写明「中断后，你在任务面板点击了『结束这件事』」，图标用中性叉号而不是完成勾。撤销成功按恢复后的实际状态提示：原样回到中断时说「已撤销，…仍为中断」，普通待验收仍说「仍待验收」，若并发步骤让事情实际仍在进行则只说「仍算未结束」。

台账里，这次操作只把原始记录改为 `state: 'done'`、`closedBy: 'panel'`、`closedFrom: 'interrupted'`、`closedAt` 与 `updatedAt`，并确保没有 `userSaid`。它不追加一个虚假的 `completed` 步骤，不修改任何步骤的终态、摘要或时间，也不删除历史、部分输出或子智能体会话。`list_tasks` 仍列出原步骤数与最后一步的名称、状态和摘要，步骤汇总写「没有全部正常完成」；已结束行的来源说明是用户决定不再处理，明确告诉编排器不要重试或重新打开。这是产品中唯一的“中断后结束”语义，模型看到的不是正常交付。

`/end-interrupted` 与另外两个面板操作走同一套鉴权、来源检查、无缓存响应和会话隔离。它只接受当前确实派生为 `interrupted` 的开放记录：进行中（包括还有步骤在运行）、待验收、未开始的事情都返回 409 `not-interrupted` 和最新快照，不写盘；不存在返回 404。已经 `done` 的记录不改写，返回 `changed: false` 和原有 `closedBy`、`closedFrom`、`closedAt`，只有原来确实是面板结束且截止时间未过才返回有效的 `undoUntil`。模型没有新增“结束中断”的工具，也不能调用面板端点把用户未点过的事情写成这种来源；聊天里由用户明确宣告的结束仍经 `mark_task_done` 记为 `closedBy: 'message'` 并保存引文。

撤销继续用 `/undo`，按原始面板结束时间和同一个 15 秒窗口判断，不区分结束前是待验收还是中断。成功时原始状态改回 `open` 并删除 `closedBy`、`closedFrom`、`closedAt`、`userSaid`；面板不另存结束前的步骤副本，撤销也不回放快照。因为步骤一直原样保留，派生态重新得到 `interrupted`（或原本的 `awaiting-acceptance`），不会制造完成步骤。若这 15 秒内有并发的步骤更新被记入，撤销看到的是最新步骤：有运行中的步骤就回到进行中，不能把它谎报成原来的中断。过期撤销保持已结束和中断后结束的来源；聊天或旧式消息结束从未有面板撤销权。无论结束还是过期，原步骤与子会话都还在，区别只在事情是否仍占着未结束的位置。

### Host 时间盒与有界执行（v0.7.0）

这一版把“执行过久”从提示词劝告变成 Host 的计时控制，同时不降低验收标准。`dispatch_task` 与 `continue_task` 都要求 `mode` 和 `acceptance`，并接受可选的 `softMinutes` / `hardMinutes`；默认值见上节表格，校验为 1–240 的整数分钟且软小于硬。`dispatch_parallel` 对每个切片复用同一套校验和预算。执行时重复校验，覆盖仍使用旧 schema 的会话。

每次 activation 在台账里都有独立步骤和 `runKey`。`dispatch_task` 启动成功后写入步骤并调用 `watchdog.track`；`dispatch_parallel` 并发启动所有切片，成功后一次性写入步骤，再逐个登记 watchdog；`continue_task` 在发送消息前追加步骤、登记 active 状态并计时。平台 `subagent/start` / `subagent/end` 事件只带持久化的 `info.parentSessionId`（durable direct creator）；插件以它定位直接父会话，需要 live Agent 时再通过 `ctx.agents.get` 取得，用于软提醒或回退中断。在没有 active watchdog 时，兼容事件监听仍会找一个未结束事项里这个 `childId` 的终态步骤，追加一个沿用上次模式和预算的旧式步骤并计时；v0.10.0 起编排器不能调用原生 `send_message`，这条路径只作为兼容兜底，不再承担排期。`subagent/end` 先 `settle` 计时器，再按 `runKey` 写入终态、收尾文字和已有 watchdog 标记；没有 `runKey` 的兼容路径只匹配非终态步骤，不会把旧事项里已完成的步骤重新写一遍。

软预算回调通过 live parent 的 `sendMessage` 发送一段 `[TIMEBOX]`，要求工人停止开新方向、只用已有证据按检查点收口并结束本轮。发送被接受时步骤标记 `soft-sent`，失败则标记 `soft-failed`；这不会取消硬预算。硬预算回调先尝试 `interruptByParent(childId, parentSessionId, 'continuable')`（组合提供时），缺失或抛错时回退到精确 live parent 的 `interrupt(childId, { kind: 'ancestor', agent: parent })`；两种路径都成功才标记 `hard-interrupted`，都失败标记 `hard-failed`。标记只表示请求被接受或失败，不伪造子智能体已停止；最终状态仍来自 `subagent/end`。`hard-failed` 时硬计时器已经消耗，列表明确要求主智能体立即确认并手动处理。

计时器使用 `setTimeout` 并 `unref`，不阻止 Host 进程退出；插件 dispose 时清理。它们不持久化：插件重载、进程崩溃或 Host 重启会丢失仍在运行的 activation 计时。这是已记录的限制，不是完成信号；`list_tasks` 里的 `running` 步骤仍可能需要人工中断。

`continue_task` 从 v0.10.0 起接管所有已有休眠工人的续做，不再限于同一件事或已归档在当前事项下的工人；具体规则见下节。它要求上一片已经结束、当前没有 live watchdog，并要求新的 `mode` 和验收。运行中调用会拒绝；完成后调用会追加步骤而不是覆盖旧回报。主智能体仍可在证据不足时用 `review` 或 `verify` 单独派发，验证者不修改源码。

### 扁平事项、休眠接管与未登记兜底（v0.10.0）

这一版修复的现场是：模型用原生 `send_message` 唤醒了从未归档在 R5/R6 下的 agent-11/agent-12，R5/R6 的步骤停在之前的只读调研或实现，面板却把“最后一条已登记步骤完成”显示成待验收；同时模型把大需求 R4 既建成总事项又把 2.2/2.3/3.1 建成独立事项，而插件原本没有层级可汇总。修复不引入父子关系，而是把事项收敛为扁平的、用户会独立验收的结果；R4 这种伞形分组不该再建成事项，内部实现和验证只作为对应需求事项的步骤。

`continue_task` 是唯一的休眠唤醒入口。它先在指定未结束事项下写入 `running` 步骤并登记 watchdog，再调用平台 `subagents.sendMessage` 投递工单；投递失败会把刚记的步骤标为 `error` 并结算计时。查找目标工人的历史时扫描台账里所有事项的所有步骤：只要还有任一非终态步骤，或存在 live watchdog，或在进程内未登记表里有同一 `childId` 仍在运行的活动，就拒绝。目标没有历史时 `role` 必填，显示名退回 `childId`；有历史时沿用最近记录的名字并允许显式 `role` 覆盖。`list_tasks` 返回 `lastChildId` 并渲染「子会话ID」，让模型可以直接把名单和工人对上。

在写台账之前还会调用平台 `subagents.listDescendants(rootSessionId)` 核对 `childId`：目标必须作为 `kind: 'child'`、`mode: 'continuable'` 的真实后代出现在目录里。若模型记错一位（例如把 `…35ac3` 写成 `…35ac5`）、把显示名当 ID 或传入 root id，工具直接拒绝：不写步骤、不启动计时、不发送，错误说明没有记录任何步骤，并给出编辑距离最近的真实 ID 及名字（如 `…35ac3 (agent-46)`）；若只是误传显示名也能按台账记录的名字找回对应 ID。目录里是 `one-shot`/`external` 或无法读取的诊断项也拒绝，并提示换一个休眠工人或用 `dispatch_task` 新派。平台目录查询本身不可用或抛错时保守跳过预检，仍由 `sendMessage` 的授权与恢复逻辑兜底；若目录里有该工人但恢复失败（会话损坏、存储丢失等），保留原有行为把这次投递记为 `error`，但错误文本附带“工单未被接受，换工人或新派”的行动提示。编排器 persona 与 `continue_task.childId` 描述也明确要求逐字复制 ID、绝不凭记忆重打；被拒绝后应重读 `list_tasks` 重试，而不是丢掉可复用的工人。这里的错误是给编排器模型自我纠正的工具返回值，不是让用户处理的技术故障。

Orchestrator 的 scope 拒绝名单加入 `send_message`，这消灭了「短澄清或 `continue_task` 表达不了」这个口子；`continue_task` 已能接收任何休眠工人，不再有跨事项复用的例外。插件内部不使用模型可见的 `send_message` 工具，所以禁用不影响 watchdog 提醒、`continue_task` 投递或任何台账工具。

兜底记录在插件进程内按 `parentSessionId + childId` 维护。`subagent/start` 没有 active watchdog、也不能按旧规则追加到某个未结束事项时，记为 `running`；对应 `subagent/end` 若找不到可安全写入的步骤，就把同一条记为 `ended` 并带上平台的 `stopReason`。`tasks.json` 不被写入假步骤，事项派生状态也不改变。`list_tasks` 返回顶层 `unfiled` 数组并在渲染末尾列出每个 childId，供编排器模型决定等待或 `continue_task` 接管。它**不进入面板快照，也不在用户界面显示**：原始 childId 和运行状态不能让用户归档或补回步骤，用户看到“可能不准”的提示也无事可做；这只是模型侧的异常诊断，不是把提示当修复，真正的保证来自上两节的入口封锁与接管覆盖。此表不持久化，插件重载后清空；这是与 watchdog 同类的运行时兜底，不是第二个台账。

### 并行批次（v0.9.0）

并行不是把 `dispatch_task` 放进循环。`dispatch_parallel` 一次接收 2–4 个完整工单，先用同一个 `resolveMatter` 路径确认事情未结束，再对每一片独立执行 `prepareWorkSlice`；`scope` 必填，`commit` 切片在启动前拒绝（集成后单独提交），所有校验通过后才调用 `startActivation`，并用 `Promise.all` 让启动请求同时发出。单个切片启动失败不会回滚其他已启动的切片：成功者照常写入 `running` 步骤并计时，失败者只进入输出的 `failed`，序号从 1 开始，对应输入数组的位置。工具因此可能返回“部分成功”，persona 要求主智能体处理它，而不是把整个批次当成已交付。

每个成功步骤带 `batchId` 与 `scope`；同批中两个**写入模式**（`implement` / `commit`）声明相同非空 `scope` 会在启动前被拒绝，只读切片可以复用范围。字符串相等只能挡住最明显的争抢，不能证明 `src/auth` 与 `src/auth/session.ts` 不相交，所以真正的范围纪律仍由调查后的依赖规划负责。并行工单还会在 prompt 里写明“同批第几片、批次 id、只处理自己的范围，发现共享状态或隐藏依赖就停止交回”，避免工人靠猜。

批次没有 barrier 工具，也不需要在 Host 常驻一个批次状态：完成通知仍逐个到达，`list_tasks` 里 `running` 的步数就是未收口切片数；只有所有步骤都终态，`displayState` 才允许事情进入待验收。为了不在压缩后丢失整批信息，台账另存一条轻量批次记录：`id`、`count`、`createdAt`、启动失败 `failed`；成员状态不复制，仍由步骤的 `batchId` 派生。`list_tasks` 的 `lastBatchState`、`lastBatchCompleted`、`lastBatchRunning`、`lastBatchFailed`、`lastBatchMembers`、`lastBatchFailures` 就是这份派生摘要。主智能体负责等齐、对账并另派集成/验证，批次本身不合并结果。

台账的派生状态随之调整：**中断**通常看最后一步，但最近一个并行批次仍是最后活动且批内有成员失败时会覆盖最后一步的 `completed`。较早一次 `aborted` 后，`continue_task` 成功 `completed`，这件事回到**待验收**；否则一次超时会让事情永久停在中断，后续成功也无法通过面板完成。面板会在软预算后的待验收卡片上提示“只是检查点”，仍然由用户决定是否结束。

### `max-tokens`：两种截断形态

`max-tokens` 是思考型模型最容易撞上的问题。日志观察：输出 token 由隐藏思考与所有可见输出共用，在 16 000 token 上限下，子会话被截断成两种不同形态。

- **闷在思考里**：六个子会话在思考途中被截断，其中五个最后一条消息只有 `reasoning` 块，没有任何工具调用或文字——这一步真的什么都没产出。六个里有两次还是 `low` 力度，所以降低思考力度不是解药。
- **可见回答写了一半**：后来的子会话 `5791f522`（turn 1 / step 119）结束时已有 47 481 字符的思考，**并且**已经写出了 7 950 字符的可见报告——一份写到一半被掐断的回答。平台把已输出部分保留在工人的对话里，并提示可以发送“继续”。

不管哪种，这一步都不是已交付的结果，`list_tasks` 都显示为**中断**，绝不会显示成**待验收**。恢复动作按交回了什么区分：用 `continue_task` 给同一个休眠工人一个最小续做，沿用上下文、追加步骤并重新计时；若它尚未归入任何事项，先为对应用户交付物开立事项，再用 `continue_task` 把它纳入该事项。若 `last` 显示已有部分输出，要求它从断点接着写而不是重写；若什么都没交回，就只要求一行最小回复（当前结论或唯一的下一个动作）。同一个工人连续两次被截断，就别再唤醒它，把剩余工作拆小重派。

这个后果是有意设计的：事情永远不会自己变成已结束。`list_tasks` 让它停在**待验收**、**待你补充**或**中断**；编排器只在命中重大阻塞例外时进入待你补充，其余检查点自主继续或停在待验收。它被明确告知该继续、该在真正重大且无法安全默认时问你，还是该恢复，而不是推断一个它无权宣布的完成。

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

编排器的 persona 在九条之前先规定“开工前一次对齐意图，之后默认自主推进”：第一次派发前用一条简短消息复述理解到的结果与边界，并一次性问清所有会改变交付物、范围、硬约束、验收或不可逆选择的方向性问题，每题带推荐默认项和选错后果；需求本身已清楚时不问。方向明确或确认后，普通命名、风格、实现方式、可逆权衡和非阻塞疑问都由编排器按安全、可逆默认自行决定并写明假设，留到交付时统一说明，不打断也不等待确认。只有同时满足“已确认方向、证据和安全默认均无法解决”“继续猜会改变约定的用户可见结果、范围、硬约束或验收，或造成大量返工、不可逆/破坏性变更、超出授权的重大损失”才是重大阻塞例外：用 `ask_user_question` 一次给出选项、推荐与后果，并在对应检查点 `mark_task_needs_input`；独立事项继续推进。九条的顺序是：先开立事情；创建或复用前先 `recall_sessions` 与 `list_tasks`；把工单写成有模式、验收、预算的一片；范围不清时先做只读侦察；让 Host 计时而不是自己轮询；把每次完成当检查点并做语义决策（普通取舍自主决定，只有重大阻塞例外用 `mark_task_needs_input`，否则留在待验收）；按形态恢复 `max-tokens`；只依据步骤终态诊断、不因上下文长或空闲换人；只有用户能结束事情。

## 轻量共享上下文与按需独立复核（v0.11.0）

这一版的设计取向是**固定方向、边界和事实诚实，放开路径与方法，验证按风险和证据强弱使用**。它不是要每步填合同或强制审查；简单事项可以只 `open_task` 然后派工，和旧版一样轻。以下机制都是可选的放大器或安全网。

### 共享简报：小而稳定，核心才升版

`task.brief` 保存 `{ version, hash, previousHash, path, updatedAt, reason, core: { goal, boundaries, successSignals } }`。`update_brief` 只接受这三个核心字段的显式修改：省略保留，`boundaries`/`successSignals` 可以显式清空，`goal` 创建或修改后不能为空。内容与当前完全相同则不升版。核心改变时，先在 `briefs/<taskId>/vN.md` 以 `wx` 创建不可变文件（若崩溃留下未引用的旧编号则跳过，不覆盖），再用新哈希更新台账。`open_task` 的可选 `goal/boundaries/successSignals` 会直接创建 v1，避免多一次调用，但不要求任何事项都提供。

简报文本只写稳定目的、硬边界、粗粒度成功信号，并明确“不是逐步作业指令”。版本文件不包含共享笔记，因此笔记变化不会制造新版本，也不会改写旧简报。

### 共享笔记：追加、可取代，不要求审批

`task.notes` 是小型追加式记录：`{ id: 'N1', kind: 'decision'|'fact'|'assumption'|'question', text, evidence, status: 'active'|'superseded', createdAt, by: 'lead', supersedes?, supersededBy?, supersededAt? }`。`record_task_note` 只追加；`supersedes` 将旧条目标为作废并记下新 id，不删除旧文本。`activeNotes` 只把未作废条目编译进新工单，旧决定不会借尸还魂。没有单独的正式审批状态：主智能体判断什么值得共享，工人只能在回报里提议，由主智能体决定记不记。`update_brief`、`record_task_note` 和 `verify_step` 会用 `subagents.rootOf(agent)` 校验调用者是编排根会话：工人不能直接改共享方向、记录已采纳事实或改 verdict。

**0.11.1 的输出边界修复。** `list_tasks` 对每条有效笔记返回 `{ id, kind, text, evidence, supersedes }`，其中 `supersedes` 对普通笔记为空字符串，对被取代后的新笔记为旧 id。0.11.0 的工具输出 schema 漏声明了该字段，宿主的严格校验因此拒绝整个 `list_tasks` 结果；这是展示 schema 与返回值不一致，台账本身没有损坏。0.11.1 在声明中补上该字符串字段。测试侧新增 `tests/output-schema.mjs`，在三个原有套件的工具注册处包装 `execute`，按宿主同样的 `additionalProperties: false`、必填项、类型及数组元素约束检查序列化后的返回值；0.11.1 当时覆盖全部 12 个工具的实际返回路径，v0.12.0 增加第十三个工具后三个套件继续统一校验，避免只靠模拟注册表“来者不拒”而漏检。

### 派发快照：让工人能重读它真正收到的东西

`dispatch_task`、`dispatch_parallel`、`continue_task` 和 `verify_step` 在启动前先生成本次 `runKey`，读取当时简报与有效笔记，构造完整工单文本，并在 `runs/<runKey>/work-order.md` 尽力归档原文。普通工单在末尾附上【共享简报】【工单留档】，简洁渲染目标、边界、成功信号、有效笔记，以及冲突处理：“与本轮切片冲突时先完成明确范围并报告；有更强证据可提出修订”。笔记即使没有简报版本也会被渲染。

步骤新增可选的 `briefVersion`、`briefHash`、`sharedNoteIds`、`workOrderPath`、`workOrderHash`。`run.json` 另外记录子会话、事项、模式、角色、力度、开始时间、简报版本/哈希、笔记 id 列表和工单 SHA-256。`list_tasks` 派生 `runningOnOldBrief` 与 `runningUnawareNotes`：前者数运行中步骤绑定的简报版本不是当前版，后者数它们的 `sharedNoteIds` 没覆盖当前全部有效笔记。笔记不升版，但快照不会自动改变；这两个警告让主智能体知道在途工人还没看到新信息，应该等它结束后在 `continue_task` 里明确告知差异，而不是假设它自动读到。已经完成的旧步骤保持它当时绑定的版本，不用新要求倒查。

归档是旁路，不是派发成功的前提：目录或磁盘写入失败时去掉留档路径并继续启动；正常路径下先写工单再调用 `startActivation`，启动抛错时尽力在 `run.json` 留下 `start-failed`。未归档的旧步骤没有这些字段，不会补造。

### 自动留档：工人的信息，宿主保管，仍只是自述

`subagent/end` 命中活动的已登记运行时，宿主取 `info.lastAssistantMessage` 的完整文本块，写到 `runs/<runKey>/report.md`。最多保留 65 536 个字符；被截断时追加明确标记。`report.json` 记录 `kind`（普通工人 `worker-self-report`，独立复核 `reviewer-report`）、停止原因、记录时间、原字符数、是否截断与留档文本的 SHA-256；步骤得到 `reportPath/reportHash/reportChars/reportTruncated/reportedAt`。原来的 600 字 `summary` 和列表的短摘要继续用于扫读，不替代全文。普通工人的报告即使写了【复核结论】也不会被解析成审查结论——解析只对宿主自己启动的 `kind: 'verify'` 复核步骤启用。归档失败只返回空字段，不让监听器抛错影响平台完成通知。

### `verify_step`：全新的审查者，咨询性的 verdict

这是按需资源，不是自动阶段。调用指定事项，可指定目标 `childId`（取其最近的已完成工作步骤）或默认取该事项最近一个已完成且不是复核的步骤。事项还有运行中步骤时拒绝，避免审查一个还在变的结果。目标必须有 `workOrderPath` 及其可读原文；旧步骤没有归档工单则拒绝并说明，不凭空编造义务。`effort` 默认 `high`（若配置可选值没有 `high` 则取列表最后一个），软硬预算默认验证模式 12/20 分钟，可覆盖。复核总是通过平台启动一个**新的** `standard` 子会话，创建者仍是编排根；它不用 `continue_task` 唤醒实施者，也不继承实施者上下文。

复核提示词内嵌目标当时的工单原文，给出实施者自述的留档位置与摘要并明确“只是待核查主张”，列出被检角色/模式/运行标识，可带 `focus` 但不限制其它发现。它要求只读、不修源码或测试、不执行 git 写、不改共享台账；允许读取和必要的只读检查/定向测试/复现，按当时工单验收判断，不用后来要求倒查。输出首行必须是三个标记之一，后面跟结论、实际证据、未确认与风险。它本身是普通的 `mode: 'verify'` 步骤，带 `kind: 'verify'`、`verifiesRunKey`、`targetChildId`；走同一套 watchdog 和完成事件。

复核者结束时，只有 `stopReason === 'completed'` 且**第一个非空行**恰好是指定标记（允许整行 Markdown 强调包裹）才解析：`通过` → `passed`，`不通过` → `failed`，`证据不足` → `inconclusive`；标记前有别的正文、标记后还有标点/解释、没写标记或复核本身被截断/中止都一律 `inconclusive`，并给出原因，不把半份“通过”或正文里顺带提到标记当通过。复核步骤记录 `verdict` 和 `verdictLabel`，完整报告同样归档为独立的复核者报告。目标步骤维护 `verifications` 数组追加历次 `{ state, label, method: 'fresh-read-only-reviewer', at, byRunKey, byChildId, byName, reportPath, reportHash }`，`verification` 指向最新一条。各版本记录不覆盖旧失败。

`list_tasks` 派生 `lastKind`、`lastVerificationState/Label/By/ReportPath/At` 和 `lastVerificationApplies`（最近一次复核是否针对最近一个工作步骤）。通过时明确提示“这是审查者依据证据的判断，不是宿主亲自执行全部测试的证明”；失败时提示不要把该步当已验证或直接交付，可把失败项和报告路径交回原工人定点修复，或判断口径是否本身有误；不确定时补证或复查。若之后又做了新工作，旧复核仍保留但 `applies=false`，不得替新改动背书。标记、状态和检查都不会调用 `mark_task_done`；复核失败/不确定也不会自动改步骤、自动续做或制造循环。`displayState` 与面板快照保持原规则：最后一步 `completed` 仍可能被归入“待验收”，但 `list_tasks` 会在复核未通过时用显式警告说明这只是最后运行的复核者结束了，不代表交付已验证。真正的自动测试 runner、文件系统强制只读隔离与签名信任根不在这一版内；这里的可信度来自隔离上下文、可核对原文、清晰标注“咨询判断”和不把通过当作用户接受。

## 结论优先的交付卡（v0.12.0）

### `record_delivery`：主智能体写给用户的综合，不是新一份合同

共享简报与笔记解决“后续工人该知道什么”，`record_delivery` 解决“用户现在需要知道什么”。它是第十三个 Host 工具：输入 `{ task, outcome, usage?, caveats? }`，其中 `outcome` 必填，三者都是纯文本，去首尾空白后每个最多 1 200 字符；`usage` 与 `caveats` 省略或空串都合法。它不是按领域拆分的模板：脚本的运行命令、功能的测试地址、文档位置都自然落在同一个可选的 `usage` 里，没有就省略，不编造地址或命令。参数 schema、工具描述和编排器 persona 都要求主智能体综合证据后用自己的话写，不能把原始日志或某个工人的汇报当总体结论；有失败或证据不足的复核时必须先解决，或在结论/注意事项里如实写明。

执行时和 `record_task_note` 一样先经 `requireOrchestratorRoot`：非编排根、归属查询失败或平台不支持 `rootOf` 时关闭失败放行前就拒绝。随后只接受 `displayState(task) === 'awaiting-acceptance'` 的事项，且最近一个非复核工作步骤必须为 `completed`，最后一步 watchdog 不能是 `soft-sent`。因此空事项、进行中、待补充、中断、已结束、软预算检查点都写不进去，错误明确说没有写入；必填/长度/类型校验也在写盘前完成，拒绝不碰台账或更新时间。待验收即使独立复核为 failed 或 inconclusive 仍可记录，因为主智能体需要如实描述一个有问题的交付；提示卡会并行显示复核警告，记录动作本身永远不修改 verdict、步骤或 `task.state`。

成功时只更新 `task.delivery` 与 `task.updatedAt`：

```json
{
  "outcome": "面向用户的总体结论",
  "usage": "可选：怎么用、去哪看",
  "caveats": "可选：限制、未验证项、前提",
  "by": "lead",
  "recordedAt": 1782800000000,
  "targetRunKey": "运行标识",
  "targetChildId": "子会话 id",
  "targetStartedAt": 1782799900000,
  "targetRole": "实现"
}
```

只保存最新一份说明，不追加版本，也不删除旧步骤或旧报告；在最新交付就绪后再次调用是更新结论。已结束的事项拒绝重写。工具返回 `{ task, outcomeLength, hasUsage, hasCaveats, targetChildId, recordedAt, path }`，严格符合声明的输出 schema，不把全文回显给模型。工具不写工单，不向任何 worker 发送消息，因此不会改变在途步骤的简报绑定或运行记录。

### `deliveryView`：一条说明只对一次工作交付负责

`deliveryView(task)` 是列表与面板共用的只读派生。没有合法的非空 `task.delivery.outcome` 时为 `none`；否则用最近一个 `kind !== 'verify'` 的工作步骤的 `runKey/childId/startedAt` 三项对照记录的目标，全相等才是 `current`，否则为 `stale`。追加或继续任何新工作都会改变最近工作步骤，旧结论立即不再适用。只追加独立复核不会改变目标工作，所以记录后开始、结束或重新发起复核，结论仍描述同一份交付；但 `latestVerificationFor(task)` 会重新读取目标上的最新 verdict，卡片随之出现或消失相应警告。之后的复核通过不能复活已经过时的工作结论。旧台账没有 `task.delivery` 时按 `none` 读取，不补造、不迁移。

`list_tasks` 对每个事项派生 `deliveryState/Outcome/Usage/Caveats/RecordedAt/TargetChildId/TargetRole` 并在 schema 中全部声明、在输出中始终提供。文本渲染把当前说明放在事项标题之后、简报与步骤前，标为“主智能体写给用户的总体结论；不是宿主验证或用户验收”，并保留正文换行；`stale` 只显示针对哪个旧角色/子会话的过时警告，不再把旧正文排版成当前结论；待验收但 `none` 时提醒主智能体调用 `record_delivery`。编排器上下文压缩后重读列表也能区分“已交付的说明”“旧说明”和“还没整理”。

### 面板：折叠的是过程，不是结论

真实客户端 `client.js` 保留整个 dock 初始收起以及已结束分组独立默认收起。新增的 `DeliveryBlock` 在 `current/stale` 卡片渲染：当前说明用一张中性、非绿色的结果块，第一行小标签「交付说明 · 主智能体整理」，正文是较醒目的 `outcome`，可选行「用法 / 查看」「注意」用可换行的两列布局保留命令、地址与限制；过时说明改成虚线中性块，标题用警告色并紧接一句“之后又有新的工作；只针对上一次交付，不代表最新结果”，旧内容降为次要颜色，不能再被读成当前结论。主智能体写下的文字一律作为纯文本 React 子节点渲染，不解析成 HTML，也不自动打开链接或执行命令。若主智能体在待验收时记下说明、随后又启动一次追加复核，存储上的目标工作没变（`deliveryState` 仍为 `current`）但事项回到进行中，此时卡片不渲染这张完成态说明，也不展示旧的通过弱提示；只显示进度及仍适用的失败/不确定警告，等复核结束、事项重新落定再显示说明与新 verdict。过时说明即使出现在进行中卡片上也只以带警告的次要块出现，不阻塞进度。

每张 `TaskCard` 的 worker 行与回报整体由一个按钮控制：默认 `aria-expanded=false`，显示「查看 N 个执行步骤与证据」；展开后出现带唯一 `id` 的 `.dso-details-panel`，里面沿用原 `StepRow` 的状态图标、角色、agent 名、预算/watchdog、并行标记、单个回报的展开/收起，以及最近完成回报默认完整的旧行为。再收起整段节点从 DOM 移除。外层展开状态是 `TaskDock` 的 `taskOverrides[task.id]`，只在切换会话时重置；轮询带来新快照不会把读者手动打开的卡片关回去，任务移到别的分组时 id 仍保留选择。没有手动展开过的卡片无论待验收、已结束还是进行中都从折叠开始，不再自动展开最后一步工人回报。CSS 仍使用现有 DSH 语义主题变量，新增样式只负责结果块、警示、折叠按钮与进度行；`aria-controls`、`aria-expanded`、键盘焦点样式及 reduced-motion 规则保持完整。

摘要与警示的选择顺序固定：

1. 非进行中的 `current` 或 `stale` 只渲染主智能体交付说明，不重复显示工人原文；过时的说明即使事项正在运行也保留为带警告的次要块，说明新结论尚未整理；`none` 且待验收时显示「尚未整理总体交付说明」，并以三行截断的工人自述作诚实回退，注明“最后一步自述（原文，不是总体结论）”；`none` 且已结束时只提示没有记录说明；待补充和进行中不把自述伪装成交付。旧步骤没有摘要时回退文案明确说没有可见自述。
2. 若 `reviewApplies === true` 且不处于进行中的通过态，通过的复核只给一行带勾的弱提示并写明不是宿主验证或用户验收；`failed` 用错误色、`inconclusive` 或未知非通过状态用警告色，都把结论和“先核对再决定是否验收”直接放在折叠区外，包括追加复核仍在运行的情形。`reviewApplies=false` 的旧复核不显示，避免替新工作背书。
3. `reportMissing` 在最近一步已到终态却没有归档 `reportPath` 时为真，不管有没有交付说明都单独显示警告；摘要不能掩盖证据留档失败。最新并行批次的失败/不完整提示也从过程内移到折叠区外。
4. 进行中事项的交付位置只显示概况「正在执行 N 项 · 已完成/总步数」或上述降级旧说明，不展示完成态结论；待补充直接显示「需要你补充」卡片、原始 `needsInputNote` 与“补充后才会继续推进；目前还没有待验收”，不再把问题只放在底部小字里，也不提供验收按钮；中断保留错误提示和「结束这件事」。正常待验收仍保留「验收并结束」与软/硬检查点提示，用户手动结束的已结束卡仍显示来源和 15 秒撤销。

`panelTask` 仍对原始台账白名单投影，新增的 `delivery` 只有五个视图字段，复核只暴露状态与适用性，`reportMissing` 是布尔值；不向客户端发送原始 `verifications`、报告路径或任何新写入口。浏览器里的说明与警示只影响阅读顺序，不改变 API 的鉴权、状态机、验收或撤销规则。

## 每个会话一个目录

`<workspace>/.dsh-orchestrator/<session>/` 下的 `sessions.json`、`tasks.json`、`briefs/<taskId>/vN.md` 与 `runs/<runKey>/{work-order.md,run.json,report.md,report.json}`。`tasks.json` 用同目录临时文件加原子重命名写入，对 Windows 上刚写入/索引器占用造成的短暂 `EPERM/EACCES/EBUSY` 做有界退避重试；简报版本不可覆盖；运行留档是大文件旁路，不装入面板快照。旧台账缺少新字段时按缺省读取，不追溯补造。

工作区级单文件是第一版形态，它在两处都失败了：智能体只能在自己树内寻址，所以别的会话的条目命名的是不可达的东西；而一件事属于开启它的对话——“R2”意味着**这段**对话被交代做的第二件事。旧的工作区级文档保留在原处，它的按会话分桶在第一次读取时迁移。

## 已验证

- 下列真实桌面会话、预设列表和工具面实测属于 v0.10.0 及以前。v0.11.0 未重启正在运行的桌面 Host；插件管理器读取本地符号链接新清单后报告 `version: 0.11.0`、`application: restart-required`（`restartReason: unmanaged-plugin`、`changed: false`）。v0.11.x 的部署证据、schema 修复与 v0.12.0 的改动来自模块语法、真实 Host API 的只读契约核对、YAML 解析、隔离 Node Host 回归与真实客户端 bundle 的 React/JSDOM 测试；本次没有重启桌面 DSH，也没有在真实桌面 UI 点击新版面板或读取、修改真实台账。要让现有桌面 App 加载新版本仍需重启或重新加载并新建 Orchestrator 会话。
- v0.10.0 时 Host 目录注册了九个工具；安装后插件摘要报告 `failed: 0`。`dispatch_parallel`、`continue_task`、预算参数与 v0.8.0 的待补充状态在 `npm test` 中覆盖。
- 预设行出现在预设列表中，与内置预设并列。
- v0.10.0 时同一份预设内容实测为 9 个工具，没有 `read` / `grep` / `glob` / shell / `connector_*` / `mcp__wincu__*` / MCP 资源工具；v0.11.0 的隔离回归核对 Host 注册 12 个名字，v0.12.0 核对 13 个并继续检查作用域拒绝名单排除原生 `send_message` 等；重启后的真实预设点数尚未重做。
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
- v0.10.0 Host 回归（`npm test`）新增：作用域预设拒绝 `send_message`，同时保留 `continue_task` 并继续按实时目录拒绝 `mcp__wincu__*`、`connector_*`；`continue_task` 可接管另一事项用过的休眠工人，也可在显式给出 `role` 时接管从未登记过的工人；先写 `running` 步骤再发送，发送失败仍记为 `error`；工人仍在其他事项运行、有未登记活动在运行、或没有历史且缺 `role` 时拒绝且不发送、不写步骤；`subagent/start` 无法归属时进入 `unfiled`，结束后更新为 `ended` 和 `stopReason`，`list_tasks` 带给编排器而面板快照不暴露。`continue_task` 的目录预检用错尾号 `…35ac5` 对真实登记工人 `…35ac3 (agent-46)` 验证：工具在写台账前拒绝，错误包含真实候选、未发送消息、未新增步骤、未创建计时器；真实的从未登记但存在于目录的工人仍可接管。原有预算、中断、待补充和中文/英文隔离 UI harness 保持通过。未做真实桌面点按或真实台账修改。
- v0.11.0 Host 回归（`npm test`，`tests/brief-evidence.test.mjs`）新增：可选简报 `open_task` / `update_brief`、核心修订生成 v2 且 v1 字节不变、同内容不升版、追加笔记不升版、`supersedes` 保留历史并排除旧条，也覆盖只有共享笔记尚未创建简报的首轮派发；步骤绑定简报版本与笔记 id 快照，在途运行在简报或笔记变化后由 `list_tasks` 提示未看到新信息，下一轮 `continue_task` 才带上新版与有效笔记；只读复核者不绑定会继续演变的工作简报/笔记，普通过程笔记不会把它误计为未同步工人；派发原文与完整自述（超过 600 字摘要上限）落盘、哈希与元数据一致，普通工人伪造结论标记不会成为 verdict，复核者报告单独标为 `reviewer-report`；归档路径被文件阻断时派发、完成事件仍工作且列表提示没有报告留档；`verify_step` 用全新子会话并携带目标工单原文与自述路径，通过 / 不通过 / 正文顺带提到标记 / 复核自身被截断分别得到 passed / failed / inconclusive / inconclusive，旧 verdict 保留，后续改动令 `lastVerificationApplies=false`，任何 verdict 都不改 `task.state`；复核任务仍在运行、缺少归档或旧台账步骤没有归档工单时拒绝且不启动子会话；三个新写入口拒绝非编排根调用，`rootOf` 抛错时 fail closed 且不改台账。原有面板、watchdog、并行、续做与预算测试保持通过，测试均在临时目录与假平台服务上运行。另用 `cordis_inspect` 只读核对真实安装的 `subagents.rootOf(caller): Agent` 为同步返回 live root、不可用时抛错，实现按该契约关闭失败放行；没有对真实台账调用新工具。
- v0.11.1 追加：三个 Host 测试套件统一经 `tests/output-schema.mjs` 在工具执行后校验成功返回值的类型、必填项、数组项及 `additionalProperties: false`，覆盖 13 个工具；`list_tasks` schema 声明共享笔记的 `supersedes`，真实报错定位见 README 与发布说明，未读取或修改报错台账。
- v0.12.0 Host 回归在 `brief-evidence.test.mjs` 扩展真实调度流程：R1 在步骤仍运行时调用 `record_delivery` 被拒且不改台账；完成后记录带结论、脚本用法、注意事项的说明，断言只写 `task.delivery`、`state` 仍开放、步骤没有 verdict、`list_tasks` 返回 `current` 及各字段并正确排版多行。空、非文本、超长 `outcome/usage/caveats`、不存在事项、工人调用、`rootOf` 失败都拒绝且台账字节完全不变；记录后复核运行/通过不改变所属工作，`continue_task` 产生新运行使说明 `stale`，列表只显示旧目标警告不回显旧结论为当前；新运行完成后仍过时，重新记录无用法/注意事项的新说明才恢复 `current`。失败复核仍可记录如实说明但保持待验收并输出失败警告；再次复核为不确定时同一说明仍 `current`；已由用户明确结束的事项拒绝改写。
- `tests/persona-delivery.test.mjs` 用 `yaml` 解析真实补丁，定位预设的 `prefix` 并断言新段落同时写明调用时机、必填总体结论、可选命令或测试地址、可选注意事项、禁止粘贴日志与编造、与共享简报的区别、不结束事项、旧说明过时后重新记录，以及不得用漂亮结论掩盖失败或证据不足的复核。测试只验证静态提示词，不声称真实模型执行过该流程。
- v0.12.0 面板快照与渲染回归：`panel.test.mjs` 通过 HTTP `/state` 核对 `delivery`、`reviewState/reviewApplies/reportMissing` 的投影和绑定，软检查点拒绝写入，追加新工作后变 `stale` 且旧通过复核不再适用，步骤对象仍只有原有安全字段。`client-delivery.test.mjs` 把真实 `client.js` 加载进隔离 React 18.3 + JSDOM，用模拟 `fetch` 返回十种事项：断言初始整组与已结束分组折叠；待验收卡默认只见交付结论、用法、注意、通过的弱提示及按钮，worker 名与原始自述不在 DOM；点击外层后出现步骤与回报、可再展开单步、收起后节点移除；过时说明降级并标旧、报告缺失与未通过/不确定复核在折叠状态可见、待补充直接显示阻塞且无验收按钮、中断保留提示与结束入口、旧待验收只有诚实标注的三行自述回退、已结束卡显示结论或静默提示；已记录说明但正在追加复核的进行中卡只显示进度，不显示完成态说明或通过弱提示。随后模拟两次轮询：旧说明先变过时并隐藏旧复核，随后新说明恢复当前且替换旧文；切换英文后断言所有新标签与提示。测试不访问网络、真实台账或桌面 DSH；CSS 像素布局与真实主题对比度未在 JSDOM 中验证。
- v0.7.0 Host 回归（`npm test`）覆盖：模式/验收必填与预算倒置拒绝；调查工单的只读规则、检查点与 6/10 预算；软预算 `[TIMEBOX]` 与 `soft-sent`；硬预算在 `interruptByParent` 可用时使用它、否则回退 live parent 的 `interrupt`，并写 `hard-interrupted`；`continue_task` 追加步骤、使用 12/20 预算并拒绝运行中；普通 `send_message` 唤醒追加并计时；较早 `aborted` 后重试 `completed` 回到待验收。测试使用注入的假 timer 和临时台账，不接触真实记录。
- 面板的预算标签与软预算检查点提示使用隔离 React/JSDOM 渲染检查；没有点按真实桌面面板。

尚未验证：`config.efforts` 覆盖路径；把模型 `maxTokens` 提到 16 000 以上时网关是否接受；插件重载后仍在运行的 Host watchdog 恢复。
