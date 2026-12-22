# Session orchestrator

Adds an Orchestrator agent preset plus three tools. The preset is a session that hands work to subagents instead of doing it, and stays free to take your next request.

## One package, two roles

The bundle patch loads this module twice:

| row | role | what it does |
|---|---|---|
| `session-orchestrator` | Host, `role` unset | registers `dispatch_task`, `remember_session`, `recall_sessions` for every session |
| `preset-orchestrator` → `orchestrator-scope` | inside the preset, `role: scope` | only calls `ctx.tools.restrict({deny})` to narrow that one preset |

Registering the tools from both rows would collide; restricting from the Host row would narrow every session instead of one preset. The `role` in the patch decides which.

## The preset's tool set

No shell, no writer, no reader, no search. Measured at 8 tools.

| kept | why |
|---|---|
| `dispatch_task` | the only handoff; always creates a `standard` worker |
| `send_message`, `interrupt_agent` | steer or stop a worker already running |
| `list_agents` | the only progress view |
| `remember_session`, `recall_sessions` | durable notes on this session's own subagents |
| `ask_user_question` | the one thing that cannot be decided by dispatching |
| `todo_write` | plan across several handoffs |

`deny` also removes channels that reach the machine without a shell: connector agents (they start a local external agent with its own shell), the `wincu` MCP tools and the generic MCP resource tools (GUI automation can click-and-save a file), and `wait_agent` (blocking inside a turn is the same mistake as reading a file).

The list is not only static. Denial by exact name always lags a changing tool set, and that is not hypothetical here: the `wincu` server renamed several tools and added `batch`, whose `steps` can run click, keypress, set_value and type_text — every blocked action, reachable through one name the list had never heard of. So activation also reads the live catalog and adds every `mcp__wincu__*` and `connector_*` name it finds. The static list still carries names nothing offers, which is allowed and keeps it ahead of the catalog.

## The work order template

Six sections, plus phase rules: `implement` forbids git writes, `review` demands a constructed reproduction with real output, `commit` allows git writes after verification and requires the hash as evidence. The report is fixed to four parts, and a worker saying it is done is explicitly not evidence.

Two stop conditions are part of every order, because "it kept looking" is the most common way a worker drifts:

- **acceptance met → stop.** The acceptance line already defines when enough is enough. Continuing past it is scope growth, and the remainder belongs in the leftovers section for the dispatcher to decide on.
- **three attempts with no new verifiable information → stop.** Report what was ruled out rather than retrying with different wording.

Neither is left to the worker to invent, and neither is time-based: a manager has no clock, a worker has no reliable step counter, and a long task can legitimately be long.

## Reasoning effort

`effort` (`off` / `low` / `medium` / `high` / `xhigh` / `max`) selects the child's reasoning effort and nothing else: provider and model stay inherited, so the route cannot drift. It is **required** — no default, no inheritance.

These are ids, not wire values. The provider's `reasoningEfforts` mapping in the profile decides what each one sends, so the same name can mean different things on different gateways. That separation matters: one gateway answered a `medium` child with `400 DeepSeek V4.1 reasoning_effort must be low, high, xhigh, max, or an integer within [1, 100]`, and the fix belongs in the mapping (`medium: high`), not in this tool — dropping the name here would have also removed it from every other surface that reads the same catalog.

Runtime discovery does not help, which is worth stating because it looks like it should: `llm.resolveModelInfo()` returns the mapped ids, so it reports whatever the profile declares, including a name whose wire value the endpoint rejects. A deployment that wants a different set overrides it directly:

```yaml
- id: session-orchestrator
  name: dsh-session-orchestrator
  config:
    efforts: [low, medium, high]
```

The list drives both the schema enum and the execution-time check, so a session that started earlier is refused by name instead of failing at the endpoint.

Inheritance was the first version and it failed measurement: with the managing session on `max`, a child that named no effort came out `max` too. A manager's effort and a worker's effort answer different questions — one decides, the other executes — so one value cannot serve both, and an omitted field is not a decision. Making the field required puts the choice where the judgement is, and the tool's rendering reports the value so it can be audited.

It is a parameter rather than an automatic mapping because the right level depends on whether the work is judgement or mechanics, and that is visible in the request. A worker on `low` produces confident shallow conclusions, and this session has no reader with which to check them — so a review or a root-cause hunt deserves `high`, while running a known command does not.

Verified: a dispatch with `effort: high` produced a child whose projected state recorded the requested reasoning effort with the provider and model still coming from the parent route.

The schema-level `required` turned out not to be enough. A session that started before the change still validates against its old tool schema, so a dispatch with no effort went through and the child came out at the session's `max` — the exact leak the change was meant to stop. The tool now refuses at execution time, which costs one retry instead of one wrongly-powered worker. Measured after the fix: an effort-less call returned the refusal, and a call with `effort: low` produced a child recorded as `low` while the session itself stayed `max`.

## The registry is per session

One file per workspace, one bucket per orchestrating session, and `recall_sessions` returns only the caller's bucket.

The first version kept one flat list and described it as a pool of reusable sessions. That was wrong, and a single attempt disproved it: `send_message` on an id from another session's entry answers `agent "…" is not a member of this subagent tree`. Agents are addressable only inside their own tree, so a workspace-wide pool advertises something the reader can never use. Buckets make every visible entry addressable, and the file still carries the workspace's history.

Two consequences worth stating: a session you did not start is not yours to reuse, and `recall_sessions` complements `list_agents` — one says which subagents exist, the other says what each was for.

Entries written before the change could not be attributed to a session, so they were moved to a `legacy` array instead of being shown to whoever reads next. Re-registering from the original session puts an entry back in view.

## Matters, not workers

The user tracks things, not subagents. One matter (`R2 修复登录超时`) can take three dispatches — review, implement, verify — and still not be finished after the third. So there are two records, at two levels:

| level | written by | what it says |
|---|---|---|
| step (a subagent run) | the platform: `subagent/start`, `subagent/end` | running, `completed`/`error`/…, the worker's closing text |
| matter (`R1`, `R2`, …) | the user, through `mark_task_done` | finished — and nothing else can finish it |

`open_task` creates the matter; `dispatch_task` files its step under it with a `role`; `list_tasks` derives the grouping:

- **进行中** — some step is still running, or none was started
- **中断** — a step ended in any state other than `completed` (`max-tokens`, `error`, `aborted`, `refusal`). It is not a finished step and its matter is not waiting for the user's confirmation
- **等你确认** — every step ended `completed` and the user has not said the matter is over. This state is derived, never stored, because "steps finished" is not "work finished"
- **已结束** — only after the user said so

The `max-tokens` case is the one that bites a thinking model. Observed in the logs: output tokens are shared between hidden reasoning and everything visible, and at a 16 000-token cap child sessions were cut off in two different shapes. Six were cut off mid-thought — five with a reasoning-only last message, zero tool calls or text, so the step produced nothing. A later child (`5791f522`, turn 1 step 119) ended with 47 481 characters of reasoning **and** 7 950 characters of visible report already written: a partial answer that stopped mid-way. The platform keeps that partial output in the worker's conversation and tells the user `继续` can let it finish.

Either way the step is not a delivered result and `list_tasks` renders it as 中断, never 等你确认. The recovery move differs by what came back: if `last` shows partial output, `send_message` the same dormant worker with `继续` so it continues from where it stopped rather than rewriting; if nothing visible came back, ask for one minimal reply (the current conclusion or the single next action). If the same worker is cut off twice, re-dispatch a smaller piece instead of waking it again. Lowering reasoning effort is not a cure — two of the six were `low` effort.

The consequence is deliberate: a matter never becomes done by itself. `list_tasks` keeps it in 等你确认 or 中断 and the manager is told to ask or recover, rather than inferring a completion it has no standing to declare.

## Reuse beats replacement

Subagents are full sessions and the platform's `dsh-compaction-basic` runs on them too. It compacts the oldest balanced history into a summary message when token pressure crosses the route's threshold, keeps the recent tail verbatim, and the same agent continues. Under the deployed model policy (`contextWindow` 300 000, `maxTokens` 16 000, headroom 65 536) the threshold is `min(300000 × 0.8, 300000 − 16000 − 65536) = 218 464` tokens and the retained tail budget is `(300000 − 16000) × 0.16 = 45 440`. A provider-confirmed overflow also triggers one maximal-head compaction and retry.

Measured in the session logs: child sessions compacted 1, 2, 6, 6 and 9 times; after the last compaction of each, the same child ran 28, 26, 142, 49 and 8 more steps. So a manager that starts a new subagent whenever the old one is long or idle throws away exactly the accumulated context the platform worked to keep.

The manager cannot invoke compaction: `/compact` is a user command and no model-facing compaction tool exists. It does not need to — it continues the same worker with `send_message` and the platform compacts when pressure requires it. The persona carries this as a rule, and the dispatch template tells workers not to stop early or ask for a new session merely because their context is growing.

Diagnosis must come from the recorded step state, not from a guess:

| step state | what it means | manager's move |
|---|---|---|
| `completed` | the worker delivered; it is idle | send the same worker the next piece |
| `max-tokens` | cut off by the output budget; partial visible output may be preserved, or nothing may have come back | wake the same worker: `继续` if partial output exists, one minimal reply if not; never call it context exhaustion |
| `error` persisting after automatic compaction and overflow retry | a real context failure | split the remainder and re-dispatch smaller |

## One directory per session

`<workspace>/.dsh-orchestrator/<session>/sessions.json` and `tasks.json`.

A workspace-wide file was the first shape and it failed twice over: agents are addressable only inside their own tree, so another session's entries named something unreachable; and a matter belongs to the conversation that opened it — "R2" means the second thing *this* conversation was asked to do. The old workspace-wide document is left in place and its per-session buckets are migrated on first read.

## Verified

- Host catalog lists the three tools after install; plugin summary reported 217 active, 0 failed.
- Preset row present in the roster beside the five shipped presets.
- The same preset content was measured at 8 tools before this merge, with no `read`/`grep`/`glob`/shell/`connector_*`/`mcp__wincu__*`/MCP-resource tools.
- `dispatch_task` gave a child `standard` when called from a session with no tools of its own.
- Registry round-trip and scoping: `remember_session` wrote the entry into a bucket keyed by the orchestrating session, `recall_sessions` returned it there, and a second session saw an empty list. Version-1 entries were preserved under `legacy` rather than being attributed to a session that may not have recorded them.
- Matter lifecycle: `open_task` returned `R1`; a dispatch carrying `task: R1` was listed as 进行中 with one running step; after the child settled, `list_tasks` showed 等你确认 with the worker's closing text taken from `subagent/end` — the matter itself stayed unfinished, which is the point.

Not yet checked: selecting the preset in a new UI session after this merge.
