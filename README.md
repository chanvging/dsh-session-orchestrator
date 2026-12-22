# dsh-session-orchestrator

A DeepSeek Harness plugin that adds an **Orchestrator** agent preset: a session that delegates work to subagents instead of doing it, keeps a ledger of the *matters* you asked for, and never decides on its own that something is finished.

Pick **Orchestrator** when you start a session. Nothing becomes the default — all other presets are untouched.

## What you get

| piece | what it is |
|---|---|
| `orchestrator` preset | a session with no shell, no file reader, no writer, no search — it can only hand work out, judge what comes back, and talk to you |
| `dispatch_task` | starts a `standard` subagent with a fixed work order and a required reasoning effort |
| `open_task` / `list_tasks` / `mark_task_done` | the matter ledger: what you asked for, which steps it took, and whether *you* said it is done |
| `remember_session` / `recall_sessions` | notes on what each of this session's subagents is for |

The tools are registered for every session; the preset is what makes a session a manager.

## Why the preset has almost no tools

The point is responsiveness: you can interrupt with a new request at any moment and get an answer in one turn. A session that starts reading files to answer a question stops being that. So the preset removes every tool that lets it investigate — shell, reader, writer, search, MCP resources, GUI automation, connector agents — and leaves only handoff, the ledger, memory, and asking you.

A manager that does the work is just a worker that took longer to reply.

## Matters are not subagents

This is the part worth understanding before you install.

One thing you ask for (`R2 修复登录超时`) can take three dispatches — review, implement, verify — and still not be finished after the third. So the plugin tracks two levels separately:

| level | written by | what it says |
|---|---|---|
| **step** (a subagent run) | the platform, from `subagent/start` / `subagent/end` | running, `completed` / `error` / …, the worker's closing text |
| **matter** (`R1`, `R2`, …) | **the user only**, through `mark_task_done` | finished |

`list_tasks` groups matters by where they stand:

- **进行中** — a step is still running, or none was started
- **中断** — a step ended without completing (`max-tokens`, `error`, `aborted`, …). A `max-tokens` worker was cut off by the shared output budget: it may have left a partial answer, which the platform keeps in its conversation, or nothing at all when the budget went to hidden reasoning. The manager is told to wake the same worker — `继续` if partial output exists, one minimal reply if not — or split the remainder if it happens twice
- **等你确认** — every step ended `completed` but you have not said the matter is over. Derived, never stored: steps finishing is not work finishing
- **已结束** — only after you said so, recorded together with your words

A matter never becomes done by itself. When its steps have ended it stays in 等你确认 and the manager is told to ask you.

## The work order

`dispatch_task` wraps the request in a fixed template — task, background, constraints, acceptance, working rules, report shape:

| `mode` | what the worker is told |
|---|---|
| `implement` | no git writes; leave the change in the working tree |
| `review` | the conclusion must come from a constructed reproduction, with commands and real output |
| `commit` | git writes allowed after verification, with the commit hash as evidence |

Two stop conditions ride in every order: stop as soon as the acceptance line is met (the remainder goes into leftovers), and stop after three attempts that produced no new verifiable information. The report is fixed to four parts, and a worker saying it is done is explicitly not evidence.

### `effort` is required on every dispatch

`off` / `low` / `medium` / `high` / `xhigh` / `max`. Nothing inherits: a manager runs at the effort its judgement needs, which is not the effort a worker executing a known command needs. A low-effort worker states confident shallow conclusions and the manager has no reader to check them against, so judgement work deserves `high` or more.

These are ids, not wire values. What each sends to the model endpoint is set by the provider's `reasoningEfforts` mapping in your DSH profile. If your gateway rejects a name, fix the mapping there — the plugin offers the six ids as written.

A deployment that wants a different set overrides it:

```yaml
- id: session-orchestrator
  name: dsh-session-orchestrator
  config:
    efforts: [low, high, xhigh, max]
```

## Reuse a worker; compaction is automatic

A subagent that finished a step is idle, not retired — and a subagent whose history is long is not exhausted. DeepSeek Harness compacts a session's older history into a summary when it approaches the model window and lets the same session continue; this applies to subagents exactly as it does to the orchestrator. With the default policy and a 300 000-token window with a 16 000-token output cap, that threshold works out to about 218 000 tokens. Observed in real logs: one child was compacted six times and then ran 142 more steps; others were compacted six and nine times and kept working.

The orchestrator has no compaction tool and needs none. The persona therefore forbids replacing a worker because its context is long, because it just finished, or because a step was cut off. `dispatch_task` is for new kinds of work or for deliberately splitting an oversized job; continuation goes to the same worker through `send_message`, carrying its built-up context and its compaction summaries forward.

## State on disk

One directory per orchestrating session:

```
<workspace>/.dsh-orchestrator/<session>/
    sessions.json   # subagent notes (remember_session / recall_sessions)
    tasks.json      # matters, their steps and outcomes
```

Nothing is shared between sessions: agents are addressable only inside their own tree, and a matter belongs to the conversation that opened it.

## What it does not do

- **No cleanup.** Every dispatch creates a session and sessions cannot be deleted. One long-lived subagent per kind of work is the intended pattern.
- **No cross-session reuse or messaging.**
- **No preset choice for workers.** The child is always `standard`.
- **No watcher.** Progress comes from the platform's completion notice plus `list_tasks`.
- **It cannot verify that a `userSaid` quote is real.** `mark_task_done` trusts the manager to transcribe your words; a false claim would be visible in the recorded quote and the ledger would be wrong. The instruction not to do that is enforced by prompt, not by code.

## Install

From npm, once published:

```sh
dsh plugin add dsh-session-orchestrator
```

Or install from a local checkout:

```sh
dsh plugin add C:\path\to\dsh-session-orchestrator
```

Then restart DSH once so the preset's composition is rebuilt, start a new session, and pick **Orchestrator**.

Requires DeepSeek Harness `^0.3.0-rc.2`.

## Verified

- The preset appears in the roster next to the shipped presets; the plugin summary reported `failed: 0` after a clean restart.
- Before the merge into this single package, the same preset content was measured at 8 tools — no `read`, `grep`, `glob`, shell, `connector_*`, `mcp__wincu__*` or MCP resource tools. The three matter tools were added afterwards; the count has not been re-measured on this preset.
- `dispatch_task` gave a child `standard` even when the calling session had no tools of its own, and required `effort` was measured landing on the child (`medium` mapped to `high` by the profile).
- The ledger lifecycle was measured end to end: `open_task` → dispatch filed under `R1` → `list_tasks` showed 进行中 while the child ran → after `subagent/end`, 等你确认 with the worker's closing text, the matter itself still unfinished.
- Truncation is not completion: six child sessions were observed hitting the model's 16 000-token output cap with `max-tokens`; five ended with a reasoning-only message and no tool call or text. The 中断 state was added so such a step can never be shown as 等你确认.
- Truncation can also cut a visible answer in half: a later child ended at `max-tokens` with 47 481 characters of reasoning plus 7 950 characters of visible report already written. The platform keeps that partial output and offers `继续`. The recovery wording therefore covers both cases: continue partial work, or ask for one minimal reply when nothing came back.
- Compaction reaches subagents: child sessions in the logs show 1, 2, 6 and 9 automatic compactions, each followed by more steps in the same session. One orchestrator report of a worker "running out of context" was traced to `max-tokens` output truncation instead.

Not verified: `mark_task_done` on a real user declaration, and the preset's tool count after the matter tools were added.

## License

MIT
