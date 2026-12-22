/**
 * One tool, one job: start a platform subagent with a hardened work order.
 *
 * The platform already creates the child, gives it a catalog row and a capacity
 * slot, delivers its completion notice, and exposes the whole tree through
 * `list_agents`. Re-stating any of that here only adds ways to be wrong — an
 * earlier version of this plugin rebuilt watching, a ledger and restart
 * recovery, and every one of those mechanisms existed only because it had
 * chosen ordinary sessions over subagents.
 *
 * What the platform's own `subagent` tool does NOT offer is `agentPreset`, so a
 * child cannot get its own tool set, and the work order has no fixed shape. This
 * plugin supplies exactly those two things and nothing else.
 */

/** Wrap one string in the tool's content-block shape. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const TEXT = (text) => [{ type: 'text', text }]

export const name = 'dsh-session-orchestrator'

export const inject = ['tools', 'subagents', 'sessions']

/**
 * Indirect execution channels the orchestrator preset refuses.
 *
 * The preset's plugin list already omits the shell and the file writer, so those
 * tools never exist there. Two Host-registered families still reach every session
 * regardless of preset, and both can act on the machine by other means:
 *
 *   - connector agents (`connector_subagent` and friends) start a local external
 *     agent — pi, claude, codex, opencode — which brings its own shell and write
 *     access;
 *   - the `wincu` MCP server drives Windows applications through the GUI, so a
 *     click-and-save sequence can change a file without any write tool.
 *
 * The generic MCP resource tools are denied with them: they are not wincu-specific,
 * but the binding is, and denying them is the only way to close that data path
 * without editing Host configuration.
 *
 * `wait_agent` is denied for a different reason — not a capability leak but a
 * responsiveness leak. Blocking inside a turn is the same mistake as reading a
 * file: the completion notice arrives on its own, so nothing needs to wait.
 */
const DENIED = [
  'connector_subagent',
  'list_connector_agents',
  'list_connector_sessions',
  'read_connector_session',
  'mcp__wincu__windows_computer_use_tools',
  'mcp__wincu__windows_computer_use_accessibility_tree',
  'mcp__wincu__windows_computer_use_batch',
  'mcp__wincu__windows_computer_use_activate_window',
  'mcp__wincu__windows_computer_use_click',
  'mcp__wincu__windows_computer_use_close_window',
  'mcp__wincu__windows_computer_use_element_info',
  'mcp__wincu__windows_computer_use_find',
  'mcp__wincu__windows_computer_use_focus',
  'mcp__wincu__windows_computer_use_health',
  'mcp__wincu__windows_computer_use_keypress',
  'mcp__wincu__windows_computer_use_list_windows',
  'mcp__wincu__windows_computer_use_screenshot',
  'mcp__wincu__windows_computer_use_scroll',
  'mcp__wincu__windows_computer_use_set_value',
  'mcp__wincu__windows_computer_use_snapshot',
  'mcp__wincu__windows_computer_use_type_text',
  'mcp__wincu__windows_computer_use_wait',
  'mcp__wincu__windows_computer_use_wait_for',
  'list_mcp_resources',
  'list_mcp_resource_templates',
  'read_mcp_resource',
  'wait_agent',
  'load_workspace_dependencies',
]

/**
 * Names to deny, with the live tool catalog folded in.
 *
 * The static list alone is not enough, and that is not hypothetical: the `wincu`
 * server later renamed its tools, and a new `batch` tool was added whose `steps`
 * can run click, keypress, set_value and type_text — every action the list above
 * was trying to block, reachable through one name the list had never heard of.
 * Denial by exact name always lags a changing tool set, so the catalog is read at
 * activation and every matching name is added. Denying a name nothing offers is
 * allowed, which is why the static list can stay ahead of the catalog.
 */
function denyListFor(ctx) {
  const names = new Set(DENIED)
  try {
    const all = typeof ctx.tools.getAll === 'function' ? ctx.tools.getAll() : undefined
    if (Array.isArray(all) || all instanceof Map) {
      for (const entry of all instanceof Map ? all.values() : all) {
        const name = typeof entry === 'string' ? entry : entry !== null && typeof entry === 'object' ? entry.name : undefined
        if (typeof name !== 'string') continue
        if (name.startsWith('mcp__wincu__') || name.startsWith('connector_')) names.add(name)
      }
    }
  } catch {
    /* a catalog that cannot be read leaves the static list in charge */
  }
  return [...names]
}

const DISPATCH = 'dispatch_task'
const REMEMBER = 'remember_session'
const RECALL = 'recall_sessions'
const OPEN_TASK = 'open_task'
const LIST_TASKS = 'list_tasks'
const MARK_DONE = 'mark_task_done'

const STATE_DIR = '.dsh-orchestrator'
const SESSIONS_FILE = 'sessions.json'
const TASKS_FILE = 'tasks.json'
const SESSIONS_VERSION = 3
const TASKS_VERSION = 1
const PANEL_ROUTE = '/dsh-session-orchestrator/api'
const PANEL_HEADER = 'x-dsh-orchestrator-panel'
const PANEL_UNDO_MS = 15000

/**
 * The reasoning-effort ids the tool offers.
 *
 * These are names, not wire values. What each one sends to the endpoint is
 * decided by the provider's `reasoningEfforts` mapping in the profile, so a
 * gateway that rejects a name is fixed by mapping it there, not by dropping the
 * name here. A deployment that wants a different set overrides it through the
 * plugin's `efforts` config.
 */
const EFFORTS = ['off', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * The preset every dispatched child gets, with no way to change it.
 *
 * The platform default would be "inherit the parent's preset", and that default
 * is a trap: a session composed from the orchestrator preset has no shell, no
 * file reader and no writer, so its child inherits an empty tool set and cannot
 * do the work it was handed — observed live, twice.
 *
 * Naming the preset fixed that, but leaving it as a parameter kept two failure
 * modes alive: proving which preset the parent was actually using (its recorded
 * header disagrees with its live composition), and asking the model to pick a
 * preset by task when the roster's semantics live only in prose. Neither is
 * needed. `standard` is the general-purpose coding worker, and a dispatch that
 * needs something else has not been designed yet.
 */
const WORKER_PRESET = 'standard'

/**
 * Registered provider names, tried in order: `spawn` is the one-shot in-process
 * child (the `subagent` tool), `fork` is the continuable child seeded with this
 * conversation (`subagent_fork`). One-shot first, because a dispatch should not
 * silently drag the whole parent transcript into the child.
 */
const PROVIDER_CANDIDATES = ['spawn', 'fork']

function subagents(ctx) {
  const service = ctx.get('subagents')
  if (service === undefined || service === null) {
    throw new Error('session orchestrator: the subagents service is unavailable in this composition')
  }
  return service
}

function resolveProvider(service) {
  for (const candidate of PROVIDER_CANDIDATES) {
    const provider = service.getProvider(candidate)
    if (provider !== undefined) return provider
  }
  const seen = PROVIDER_CANDIDATES.join(', ')
  throw new Error(`session orchestrator: none of the subagent providers [${seen}] is registered`)
}

/**
 * State lives in one directory per orchestrating session:
 * `<workspace>/.dsh-orchestrator/<session>/sessions.json` plus `tasks.json`.
 *
 * A workspace-wide file was the first shape and it was wrong twice. Agents are
 * addressable only inside their own tree — `send_message` answers "not a member
 * of this subagent tree" for anything else — so another session's entries named
 * something this one could never reach. And a matter belongs to the conversation
 * that opened it: "R2" means the second thing this conversation was asked to do.
 * Nothing here is shared, so nothing here needs disambiguating.
 */
function workspaceOf(session) {
  if (session !== undefined && session.header !== undefined && typeof session.header.cwd === 'string') {
    return session.header.cwd
  }
  return process.cwd()
}

function stateDir(cwd, owner) {
  return join(cwd, STATE_DIR, owner)
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function sessionsFile(cwd, owner) {
  return join(stateDir(cwd, owner), SESSIONS_FILE)
}

function tasksFile(cwd, owner) {
  return join(stateDir(cwd, owner), TASKS_FILE)
}

function readSessionEntries(cwd, owner) {
  const file = sessionsFile(cwd, owner)
  const direct = readJson(file)
  if (direct !== undefined && direct !== null && Array.isArray(direct.entries)) {
    return direct.entries.filter((entry) => entry !== null && typeof entry === 'object')
  }
  /* Migrate the workspace-wide document written before this layout existed. */
  const legacy = readJson(join(cwd, STATE_DIR, SESSIONS_FILE))
  if (legacy !== undefined && legacy !== null && typeof legacy === 'object') {
    const bucket = legacy.sessions !== null && typeof legacy.sessions === 'object' ? legacy.sessions[owner] : undefined
    if (Array.isArray(bucket) && bucket.length > 0) {
      writeJson(file, { version: SESSIONS_VERSION, entries: bucket })
      return bucket
    }
  }
  return []
}

function writeSessionEntries(cwd, owner, entries) {
  writeJson(sessionsFile(cwd, owner), { version: SESSIONS_VERSION, entries })
}

/**
 * Tasks are the unit the user actually tracks.
 *
 * A dispatch is a step, not a matter: one matter can take three dispatches and
 * still not be finished. So steps carry what the platform knows — running,
 * completed, the closing summary — and the matter's own state carries only what
 * the user said. Steps ending never finish a matter.
 */
function readTasks(cwd, owner) {
  const doc = readJson(tasksFile(cwd, owner))
  if (doc !== undefined && doc !== null && typeof doc === 'object' && Array.isArray(doc.tasks)) {
    const tasks = doc.tasks.filter((task) => task !== null && typeof task === 'object')
    const nextId = Number.isInteger(doc.nextId) && doc.nextId > 0 ? doc.nextId : tasks.length + 1
    return { nextId, tasks }
  }
  return { nextId: 1, tasks: [] }
}

function writeTasks(cwd, owner, doc) {
  writeJson(tasksFile(cwd, owner), { version: TASKS_VERSION, nextId: doc.nextId, tasks: doc.tasks })
}

/** Terminal step states; anything else is still work in flight. */
const TERMINAL_STEPS = new Set(['completed', 'aborted', 'error', 'max-tokens', 'refusal'])

function findTask(doc, id) {
  const wanted = String(id ?? '').trim().toUpperCase()
  return doc.tasks.find((task) => String(task.id).trim().toUpperCase() === wanted)
}

/**
 * What the list shows: a matter is `done` only after the user said so.
 * `awaiting-user` is derived and means every step ended `completed`; a step
 * that ended any other way (`max-tokens`, `error`, `aborted`…) made `interrupted`
 * instead. Those two must not be folded together: a worker cut off by the output
 * limit spent its whole budget thinking and produced nothing, so its matter is
 * waiting for a new step, not for the user's confirmation.
 */
function displayState(task) {
  if (task.state === 'done') return 'done'
  const steps = Array.isArray(task.steps) ? task.steps : []
  if (steps.length === 0) return 'open'
  if (steps.some((step) => !TERMINAL_STEPS.has(String(step.state)))) return 'open'
  if (steps.every((step) => String(step.state) === 'completed')) return 'awaiting-user'
  return 'interrupted'
}

/** The text a worker closed with, trimmed to something a list can show. */
function summarize(blocks) {
  if (!Array.isArray(blocks)) return ''
  const text = blocks
    .filter((block) => block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim()
  return text.length > 600 ? `${text.slice(0, 600)}…` : text
}

/**
 * Fold one platform event into the task that owns this child.
 *
 * The platform knows when a run starts and how it ended; the matter's state is
 * not touched here, because finishing a step is not finishing the work.
 */
function recordStep(ctx, parentSessionId, childId, patch) {
  try {
    const owner = String(parentSessionId)
    const cwd = workspaceOf(ctx.sessions.get(owner))
    const doc = readTasks(cwd, owner)
    let touched = false
    for (const task of doc.tasks) {
      for (const step of Array.isArray(task.steps) ? task.steps : []) {
        if (String(step.childId) === String(childId)) {
          Object.assign(step, patch)
          task.updatedAt = Date.now()
          touched = true
        }
      }
    }
    if (touched) writeTasks(cwd, owner, doc)
  } catch {
    /* a listener that throws must never disturb the run it observes */
  }
}

function closedByOf(task) {
  if (task.state !== 'done') return ''
  if (typeof task.closedBy === 'string' && task.closedBy.length > 0) return task.closedBy
  return 'message'
}

function closedFromOf(task) {
  if (task.state !== 'done' || closedByOf(task) !== 'panel') return ''
  return task.closedFrom === 'interrupted' ? 'interrupted' : ''
}

function panelTask(task) {
  const steps = Array.isArray(task.steps) ? task.steps : []
  return {
    id: String(task.id ?? ''),
    title: String(task.title ?? ''),
    doneWhen: String(task.doneWhen ?? ''),
    state: displayState(task),
    createdAt: Number.isFinite(task.createdAt) ? task.createdAt : 0,
    updatedAt: Number.isFinite(task.updatedAt) ? task.updatedAt : 0,
    closedAt: Number.isFinite(task.closedAt) ? task.closedAt : 0,
    closedBy: closedByOf(task),
    closedFrom: closedFromOf(task),
    userSaid: String(task.userSaid ?? ''),
    steps: steps.map((step) => ({
      childId: String(step.childId ?? ''),
      name: String(step.name || step.childId || ''),
      role: String(step.role ?? ''),
      state: String(step.state ?? ''),
      startedAt: Number.isFinite(step.startedAt) ? step.startedAt : 0,
      endedAt: Number.isFinite(step.endedAt) ? step.endedAt : 0,
      summary: String(step.summary ?? ''),
    })),
  }
}

function panelSnapshot(ctx, sessionId) {
  let cwd
  try {
    const session = ctx.sessions.get(sessionId)
    if (session === undefined || session === null) cwd = undefined
    else cwd = workspaceOf(session)
  } catch {
    cwd = undefined
  }
  const tasks = cwd === undefined ? [] : readTasks(cwd, sessionId).tasks.map(panelTask)
  return { version: 1, sessionId: String(sessionId), generatedAt: Date.now(), tasks }
}

function completeTaskFromPanel(cwd, owner, id, now = Date.now()) {
  const doc = readTasks(cwd, owner)
  const task = findTask(doc, id)
  if (task === undefined) return { changed: false, found: false }
  if (task.state === 'done') {
    return {
      changed: false,
      found: true,
      id: String(task.id),
      closedBy: closedByOf(task),
      closedFrom: closedFromOf(task),
      closedAt: Number.isFinite(task.closedAt) ? task.closedAt : 0,
    }
  }
  if (displayState(task) !== 'awaiting-user') {
    return { changed: false, found: true, id: String(task.id), conflict: displayState(task) }
  }
  task.state = 'done'
  task.closedAt = now
  task.closedBy = 'panel'
  task.updatedAt = now
  delete task.closedFrom
  delete task.userSaid
  writeTasks(cwd, owner, doc)
  return { changed: true, found: true, id: String(task.id), closedBy: 'panel', closedFrom: '', closedAt: now }
}

function endInterruptedTaskFromPanel(cwd, owner, id, now = Date.now()) {
  const doc = readTasks(cwd, owner)
  const task = findTask(doc, id)
  if (task === undefined) return { changed: false, found: false }
  if (task.state === 'done') {
    return {
      changed: false,
      found: true,
      id: String(task.id),
      closedBy: closedByOf(task),
      closedFrom: closedFromOf(task),
      closedAt: Number.isFinite(task.closedAt) ? task.closedAt : 0,
    }
  }
  if (displayState(task) !== 'interrupted') {
    return { changed: false, found: true, id: String(task.id), conflict: displayState(task) }
  }
  task.state = 'done'
  task.closedAt = now
  task.closedBy = 'panel'
  task.closedFrom = 'interrupted'
  task.updatedAt = now
  delete task.userSaid
  writeTasks(cwd, owner, doc)
  return { changed: true, found: true, id: String(task.id), closedBy: 'panel', closedFrom: 'interrupted', closedAt: now }
}

function undoPanelCompletion(cwd, owner, id, now = Date.now()) {
  const doc = readTasks(cwd, owner)
  const task = findTask(doc, id)
  if (task === undefined) return 'not-found'
  if (task.state !== 'done' || task.closedBy !== 'panel') return 'not-panel'
  if (!Number.isFinite(task.closedAt) || now - task.closedAt > PANEL_UNDO_MS || now < task.closedAt) return 'expired'
  task.state = 'open'
  task.updatedAt = now
  delete task.closedAt
  delete task.closedBy
  delete task.closedFrom
  delete task.userSaid
  writeTasks(cwd, owner, doc)
  return 'ok'
}

function panelHeader(req, name) {
  const value = req.headers[name]
  if (Array.isArray(value)) return String(value[0] ?? '')
  return typeof value === 'string' ? value : ''
}

function sendPanelJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

function readPanelBody(req, limit = 8192) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('too-large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        const parsed = raw.trim() === '' ? {} : JSON.parse(raw)
        resolve(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {})
      } catch {
        reject(new Error('bad-json'))
      }
    })
    req.on('error', reject)
  })
}

function panelCwd(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > 256) return undefined
  try {
    const session = ctx.sessions.get(sessionId)
    if (session === undefined || session === null) return undefined
    return workspaceOf(session)
  } catch {
    return undefined
  }
}

function panelHandler(ctx) {
  return async (req, res) => {
    if (panelHeader(req, PANEL_HEADER) !== '1') {
      sendPanelJson(res, 403, { ok: false, error: { code: 'forbidden', message: 'panel request required' } })
      return
    }
    const origin = panelHeader(req, 'origin')
    if (origin !== '') {
      try {
        if (new URL(origin).host !== panelHeader(req, 'host')) {
          sendPanelJson(res, 403, { ok: false, error: { code: 'forbidden', message: 'cross-origin request refused' } })
          return
        }
      } catch {
        sendPanelJson(res, 403, { ok: false, error: { code: 'forbidden', message: 'invalid origin' } })
        return
      }
    }
    let url
    try {
      url = new URL(req.url === undefined ? '/' : req.url, 'http://dsh.internal')
    } catch {
      sendPanelJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'bad URL' } })
      return
    }
    const pathname = url.pathname
    if (pathname === `${PANEL_ROUTE}/state`) {
      if (req.method !== 'GET') {
        sendPanelJson(res, 405, { ok: false, error: { code: 'method', message: 'GET required' } })
        return
      }
      const sessionId = url.searchParams.get('session') ?? ''
      sendPanelJson(res, 200, { ok: true, snapshot: panelSnapshot(ctx, sessionId) })
      return
    }
    if (pathname === `${PANEL_ROUTE}/complete` || pathname === `${PANEL_ROUTE}/end-interrupted` || pathname === `${PANEL_ROUTE}/undo`) {
      if (req.method !== 'POST') {
        sendPanelJson(res, 405, { ok: false, error: { code: 'method', message: 'POST required' } })
        return
      }
      let body
      try {
        body = await readPanelBody(req)
      } catch (error) {
        sendPanelJson(res, 400, { ok: false, error: { code: 'bad-request', message: error.message } })
        return
      }
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
      const taskId = typeof body.taskId === 'string' ? body.taskId : ''
      const cwd = panelCwd(ctx, sessionId)
      if (cwd === undefined || taskId.length === 0) {
        sendPanelJson(res, 404, { ok: false, error: { code: 'not-found', message: 'session or task not found' } })
        return
      }
      if (pathname.endsWith('/complete')) {
        const outcome = completeTaskFromPanel(cwd, sessionId, taskId)
        if (!outcome.found) {
          sendPanelJson(res, 404, { ok: false, error: { code: 'not-found', message: 'task not found' } })
          return
        }
        if (outcome.conflict !== undefined) {
          sendPanelJson(res, 409, { ok: false, error: { code: 'not-awaiting', message: 'task is not awaiting confirmation' }, snapshot: panelSnapshot(ctx, sessionId) })
          return
        }
        const undoUntil = outcome.closedBy === 'panel' && Number.isFinite(outcome.closedAt) && outcome.closedAt > 0 ? outcome.closedAt + PANEL_UNDO_MS : 0
        sendPanelJson(res, 200, { ok: true, changed: outcome.changed, undoUntil, snapshot: panelSnapshot(ctx, sessionId) })
        return
      }
      if (pathname.endsWith('/end-interrupted')) {
        const outcome = endInterruptedTaskFromPanel(cwd, sessionId, taskId)
        if (!outcome.found) {
          sendPanelJson(res, 404, { ok: false, error: { code: 'not-found', message: 'task not found' } })
          return
        }
        if (outcome.conflict !== undefined) {
          sendPanelJson(res, 409, { ok: false, error: { code: 'not-interrupted', message: 'task is not interrupted' }, snapshot: panelSnapshot(ctx, sessionId) })
          return
        }
        const undoUntil = outcome.closedBy === 'panel' && Number.isFinite(outcome.closedAt) && outcome.closedAt > 0 ? outcome.closedAt + PANEL_UNDO_MS : 0
        sendPanelJson(res, 200, { ok: true, changed: outcome.changed, undoUntil, snapshot: panelSnapshot(ctx, sessionId) })
        return
      }
      const outcome = undoPanelCompletion(cwd, sessionId, taskId)
      if (outcome === 'not-found') {
        sendPanelJson(res, 404, { ok: false, error: { code: 'not-found', message: 'task not found' } })
        return
      }
      if (outcome === 'not-panel' || outcome === 'expired') {
        sendPanelJson(res, 409, { ok: false, error: { code: outcome, message: outcome === 'expired' ? 'undo window has passed' : 'task was not ended from this panel' }, snapshot: panelSnapshot(ctx, sessionId) })
        return
      }
      sendPanelJson(res, 200, { ok: true, snapshot: panelSnapshot(ctx, sessionId) })
      return
    }
    sendPanelJson(res, 404, { ok: false, error: { code: 'not-found', message: 'unknown method' } })
  }
}

/** The orchestrating session this agent works for; the key of its bucket. */
function ownerId(ctx, agent) {
  if (agent === undefined || typeof agent.id !== 'string') return 'unknown'
  try {
    const root = ctx.subagents.rootOf(agent)
    if (root !== undefined && typeof root.id === 'string') return root.id
  } catch {
    /* an unwalkable tree still identifies its own agent */
  }
  return agent.id
}

/**
 * The dispatch template. Every line corresponds to a rule that cost real work to
 * learn in the P0 rounds: ambiguity resolved at the source rather than bounced
 * back as questions, a review that must actually run a reproduction, and a
 * report that cannot hide skipped cases.
 */
function buildPrompt(args) {
  const mode = args.mode === 'review' ? 'review' : args.mode === 'commit' ? 'commit' : 'implement'
  const lines = []
  lines.push(`【任务】${args.request}`)
  if (args.background) lines.push(`【背景】${args.background}`)
  if (args.constraints) lines.push(`【约束】${args.constraints}`)
  lines.push(`【验收】${args.acceptance || '按任务描述完成，并给出可核对的证据'}`)

  const rules = [
    '歧义处理：动工前先找出可预见的歧义，按最合理假设自行裁定并在【遗留与风险】里写明裁定理由；不要为了确认歧义而停下来等人。',
    '停止条件一：一旦【验收】可以被判定满足，立即停止，把还没做的事写进【遗留与风险】。继续追查验收之外的东西属于范围膨胀——那部分会由派发方决定是否另开一轮。',
    '停止条件二：连续 3 次尝试没有产生新的可验证信息（同样的报错、同样的猜测、同一个地方打转）时，停下来，报告你已经排除了什么。不要靠换措辞重试。',
    '输出纪律：每步只做一个决定，想清楚下一步就立即调用工具，不要在思考里反复推演同一分支——思考与回答共用输出上限，思考过长会让这一步被截断、回答不完整。最终回报只写结论与关键证据，不整段粘贴文件内容或日志。若收到“继续”，接着已有输出往下写，不要从头重写。',
    '上下文纪律：不要因为对话变长、自估接近上下文上限而提前收尾、跳过验收或要求换新会话。平台会在接近上限时自动把较早历史压缩成摘要，本会话可以继续完成验收；把关键中间结论及时落盘或写进回报即可。',
  ]
  if (mode === 'implement') {
    rules.push('本轮是实现期：不要执行任何 git 写操作（提交、分支、推送），把改动留在工作区即可。')
  }
  if (mode === 'review') {
    rules.push(
      '本轮是评审期：结论必须建立在**实际构造并运行复现**之上，贴出你执行的命令与真实输出；只读代码得出的“看起来有问题”不算发现。',
    )
  }
  if (mode === 'commit') {
    rules.push('本轮是提交期：先确认实现与验证都已完成，再执行 git 写操作，并在【证据】里贴出提交哈希与提交信息。')
  }
  lines.push(`【工作方式】\n${rules.map((rule) => `- ${rule}`).join('\n')}`)

  lines.push(
    [
      '【回报】严格按以下四段结构回复，不要添加额外章节：',
      '1) 结论',
      '2) 证据（文件、命令、实际输出）；若涉及测试，必须给出用例总数、跳过数、断言是否结构化——禁止只写“测试全部通过”',
      '3) 遗留与风险',
      '4) 需要人决策的点（没有就写“无”）',
    ].join('\n'),
  )
  return lines.join('\n\n')
}

/**
 * One package, two roles.
 *
 * The bundle patch loads this module twice: once as a Host row, where it
 * registers the tools every session can call, and once inside the orchestrator
 * preset, where it only narrows that preset's tool set. Registering the tools in
 * both places would collide, and restricting from the Host row would narrow every
 * session instead of one preset, so the patch says which role to play.
 */
export function apply(ctx, config) {
  const scopeOnly = config !== null && typeof config === 'object' && config.role === 'scope'
  if (scopeOnly) {
    ctx.effect(
      () => ctx.tools.restrict({ deny: denyListFor(ctx) }),
      'dsh-session-orchestrator: deny indirect execution channels',
    )
    return
  }

  /*
   * The provider's real effort list, by configuration.
   *
   * It cannot be discovered reliably at runtime: `llm.resolveModelInfo()` returns
   * the adapter's declared efforts, which on this deployment include `medium` and
   * `off` while the endpoint rejects both. The adapter describes itself; only the
   * endpoint decides. So the default is the set the endpoint named in its own
   * error, and `efforts` in the plugin config overrides it for another model.
   */
  const effectiveEfforts =
    Array.isArray(config?.efforts) && config.efforts.every((value) => typeof value === 'string') && config.efforts.length > 0
      ? config.efforts
      : EFFORTS

  ctx.effect(
    () =>
      ctx.tools.register({
        name: DISPATCH,
        description:
          'Start a subagent with a fixed work order and return immediately. The platform owns the child process, its catalog row, its capacity slot, and the completion notice delivered back to this session. This tool adds the two things the bare subagent tool lacks: the child is always `standard` (full coding tools, never an inherited empty set) and the order follows a fixed template with phase rules and a fixed report shape. Use it for every handoff.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            request: {
              type: 'string',
              description: 'The requirement, one or two sentences, self-contained.',
            },
            background: {
              type: 'string',
              description: 'Why this is needed, and which files or data are involved.',
            },
            constraints: {
              type: 'string',
              description: 'What must not be touched, and which operations need approval before acting.',
            },
            acceptance: {
              type: 'string',
              description: 'One to three checkable completion conditions.',
            },
            mode: {
              type: 'string',
              enum: ['implement', 'review', 'commit'],
              description:
                'Phase of this dispatch. implement forbids git writes, review demands a constructed reproduction, commit authorizes git writes after verification. Defaults to implement.',
            },
            effort: {
              type: 'string',
              enum: [...effectiveEfforts],
              description:
                'Reasoning effort for the child. Required on every dispatch, with no default: inherited values leak this session’s own effort into work that does not need it. Judge it per dispatch — `off` for pure mechanics (formatting, a rename with no decision in it; nothing to reason about, so do not pay for reasoning), `low` for running a known command or applying an edit that is already specified, `medium` for ordinary implementation with a clear path, `high` for anything that needs a judgement you will have to trust (a review, a root-cause hunt, checking a conclusion), `xhigh` when the evidence chain is tangled, `max` only when being wrong is expensive. You cannot read anything yourself, so the worker’s judgement is the only judgement standing behind your answer: spend effort where the deciding happens.',
            },
            label: {
              type: 'string',
              description: 'Short display label for the subagent catalog row. Defaults to the request head.',
            },
            task: {
              type: 'string',
              description:
                'The matter this dispatch advances, as returned by `open_task` (R1, R2, …). The step is filed under it so `list_tasks` shows the matter’s progress rather than only the workers. Omit only for side errands that no open matter claims.',
            },
            role: {
              type: 'string',
              description:
                'What this step does for the matter: "评审", "实现", "验证". Shown next to the step so the list reads as progress, not as a worker roster.',
            },
            cwd: {
              type: 'string',
              description: 'Working directory for the child. Defaults to this session’s directory.',
            },
          },
          required: ['request', 'effort'],
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              childId: { type: 'string' },
              displayName: { type: 'string' },
              mode: { type: 'string' },
              agentPreset: { type: 'string' },
              effort: { type: 'string' },
              task: { type: 'string' },
            },
            required: ['childId', 'displayName', 'mode', 'agentPreset'],
          },
          render: (_args, value) =>
            TEXT(
              `已启动子智能体 ${value.displayName}（${value.childId}）· 阶段 ${value.mode} · preset ${value.agentPreset} · 力度 ${value.effort}${value.task ? ` · 归入 ${value.task}` : ''} · 完成时平台会通知本会话`,
            ),
        },
        async execute(args, exec) {
          const service = subagents(ctx)
          const provider = resolveProvider(service)
          const mode = args.mode === 'review' ? 'review' : args.mode === 'commit' ? 'commit' : 'implement'
          const label = args.label || args.request.replace(/\s+/g, ' ').trim().slice(0, 40)

          /*
           * The schema says `effort` is required, but a session that started
           * before that change still validates against its old tool schema —
           * measured: a dispatch with no effort got through and the child came
           * out with this session's `max`. Refusing here closes that gap and
           * costs one retry instead of one wrongly-powered worker.
           */
          if (typeof args.effort !== 'string' || args.effort.length === 0) {
            throw new Error(
              `dispatch_task requires \`effort\` (${effectiveEfforts.join(' / ')}). Nothing is inherited: name the reasoning effort this work deserves and call again.`,
            )
          }
          /*
           * The schema enforces this in a fresh session; a session that started
           * earlier still validates against its old one, so the check is
           * repeated here where it cannot be skipped.
           */
          if (!effectiveEfforts.includes(args.effort)) {
            throw new Error(
              `\`effort\` must be one of ${effectiveEfforts.join(', ')}; "${args.effort}" is rejected by the provider, which kills the child instead of the call.`,
            )
          }

          /*
           * Only `reasoningEffort` is selected here. Provider and model stay
           * unset on purpose: the child then keeps this session's route and the
           * effort is the only thing that changes. The activation spec resolves
           * the missing provider and model from the parent.
           *
           * The schema requires the effort, so a child never inherits this
           * session's own effort by omission — measured: a `max` session handed
           * every worker that did not name an effort its own `max`.
           */
          const agentOptions = { reasoningEffort: args.effort }

          /*
           * Resolve the matter before starting anything. A dispatch that fails
           * here costs nothing; one that files its step nowhere is invisible in
           * the list the user actually watches.
           */
          const owner = ownerId(ctx, exec.agent)
          const cwd = workspaceOf(ctx.sessions.get(exec.agent.id))
          let taskId = ''
          if (typeof args.task === 'string' && args.task.trim().length > 0) {
            const doc = readTasks(cwd, owner)
            const found = findTask(doc, args.task)
            if (found === undefined) {
              const open = doc.tasks.filter((task) => displayState(task) !== 'done').map((task) => task.id)
              throw new Error(
                `no task "${args.task}" in this session${open.length > 0 ? `; open matters: ${open.join(', ')}` : '; call open_task first'}.`,
              )
            }
            if (displayState(found) === 'done') {
              throw new Error(`task ${found.id} is already done; open a new matter instead of dispatching more work under it.`)
            }
            taskId = String(found.id)
          }

          const activation = await service.startActivation({
            provider: provider.name,
            label,
            prompt: TEXT(buildPrompt(args)),
            parent: exec.agent,
            /* The child outlives this call, so it must not inherit a turn-scoped signal. */
            signal: new AbortController().signal,
            delivery: 'parent',
            agentPreset: WORKER_PRESET,
            ...(agentOptions === undefined ? {} : { agentOptions }),
            cwd: args.cwd,
            maxDepth: service.resolveMaxDepth(),
          })

          if (taskId !== '') {
            const fresh = readTasks(cwd, owner)
            const target = findTask(fresh, taskId)
            if (target !== undefined) {
              target.steps = Array.isArray(target.steps) ? target.steps : []
              target.steps.push({
                childId: String(activation.childId),
                name: String(activation.name ?? label),
                role: typeof args.role === 'string' ? args.role : '',
                state: 'running',
                startedAt: Date.now(),
              })
              target.updatedAt = Date.now()
              writeTasks(cwd, owner, fresh)
            }
          }

          return {
            childId: String(activation.childId),
            displayName: String(activation.name ?? label),
            mode,
            agentPreset: WORKER_PRESET,
            effort: args.effort,
            task: taskId,
          }
        },
      }),
    'session-orchestrator: dispatch_task',
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: REMEMBER,
        description:
          'Record what one subagent is for, so a later turn of this session can route work to it instead of reading its history. Write the kind of work it performs ("reviews migrations"), not the entity it happens to be about. Entries belong to this session: they are stored per session and are not offered to other sessions, because an agent is addressable only inside its own tree. Registering the same session again replaces its entry.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            sessionId: { type: 'string', description: 'Session or subagent identity being described.' },
            topic: {
              type: 'string',
              description: 'The kind of work this session handles, in a few words.',
            },
            note: {
              type: 'string',
              description: 'Optional detail: what it has done, what it is waiting on, or a caveat.',
            },
          },
          required: ['sessionId', 'topic'],
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              sessionId: { type: 'string' },
              total: { type: 'integer' },
              path: { type: 'string' },
            },
            required: ['sessionId', 'total', 'path'],
          },
          render: (_args, value) =>
            TEXT(`已登记 ${value.sessionId}（共 ${value.total} 条）。登记表：${value.path}`),
        },
        async execute(args, exec) {
          const agent = exec && exec.agent ? exec.agent : undefined
          const cwd = workspaceOf(agent === undefined ? undefined : ctx.sessions.get(agent.id))
          const owner = ownerId(ctx, agent)
          const entries = readSessionEntries(cwd, owner).filter((entry) => entry.sessionId !== args.sessionId)
          entries.push({
            sessionId: args.sessionId,
            topic: args.topic,
            note: typeof args.note === 'string' ? args.note : '',
            updatedAt: Date.now(),
          })
          writeSessionEntries(cwd, owner, entries)
          return { sessionId: args.sessionId, total: entries.length, path: sessionsFile(cwd, owner) }
        },
      }),
    'session-orchestrator: remember_session',
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: RECALL,
        description:
          'List the subagents this session dispatched, newest first, with the topic each was recorded for. Only this session’s own children appear: agents are addressable inside one tree, so nothing recorded elsewhere could be messaged anyway. Use it before dispatching so work goes to an existing session instead of a redundant new one.',
        parameters: { type: 'object', additionalProperties: false, properties: {} },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              path: { type: 'string' },
              total: { type: 'integer' },
              entries: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    sessionId: { type: 'string' },
                    topic: { type: 'string' },
                    note: { type: 'string' },
                  },
                  required: ['sessionId', 'topic', 'note'],
                },
              },
            },
            required: ['path', 'total', 'entries'],
          },
          render: (_args, value) => {
            if (value.total === 0) return TEXT(`登记表为空：${value.path}`)
            const body = value.entries
              .map((entry) => `- ${entry.sessionId} · ${entry.topic}${entry.note ? ` · ${entry.note}` : ''}`)
              .join('\n')
            return TEXT(`登记 ${value.total} 条：\n${body}`)
          },
        },
        async execute(_args, exec) {
          const agent = exec && exec.agent ? exec.agent : undefined
          const cwd = workspaceOf(agent === undefined ? undefined : ctx.sessions.get(agent.id))
          const owner = ownerId(ctx, agent)
          const entries = readSessionEntries(cwd, owner)
            .filter((entry) => entry && typeof entry.sessionId === 'string')
            .sort((left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0))
            .map((entry) => ({
              sessionId: String(entry.sessionId),
              topic: String(entry.topic ?? ''),
              note: String(entry.note ?? ''),
            }))
          return { path: sessionsFile(cwd, owner), total: entries.length, entries }
        },
      }),
    'session-orchestrator: recall_sessions',
  )

  /* ------------------------------------------------------------------ *
   * Matters. The user tracks things, not workers: a dispatch is a step.
   * ------------------------------------------------------------------ */

  ctx.effect(
    () =>
      ctx.tools.register({
        name: OPEN_TASK,
        description:
          'Open a matter the user asked for and return its id (R1, R2, …). Call it once per thing the user wants done, before dispatching any step for it. A matter is not a subagent run: one matter can take several dispatches and stays open until the user says it is finished. If one request mixes things with different completion conditions, open one matter per thing.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            title: { type: 'string', description: 'One line: what the user wants done, in the user’s terms.' },
            doneWhen: {
              type: 'string',
              description:
                'Optional: what the user would accept as finished, taken from what the user said. Do not invent an acceptance standard; leave it out when the user did not give one.',
            },
          },
          required: ['title'],
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              open: { type: 'integer' },
              path: { type: 'string' },
            },
            required: ['id', 'title', 'open', 'path'],
          },
          render: (_args, value) => TEXT(`已开立 ${value.id}：${value.title}（未结束；本会话未结束的事共 ${value.open} 件）`),
        },
        async execute(args, exec) {
          const agent = exec.agent
          const cwd = workspaceOf(ctx.sessions.get(agent.id))
          const owner = ownerId(ctx, agent)
          const doc = readTasks(cwd, owner)
          const id = `R${doc.nextId}`
          const now = Date.now()
          doc.nextId += 1
          doc.tasks.push({
            id,
            title: String(args.title),
            doneWhen: typeof args.doneWhen === 'string' ? args.doneWhen : '',
            state: 'open',
            createdAt: now,
            updatedAt: now,
            steps: [],
          })
          writeTasks(cwd, owner, doc)
          return { id, title: String(args.title), open: doc.tasks.filter((task) => task.state !== 'done').length, path: tasksFile(cwd, owner) }
        },
      }),
    'session-orchestrator: open_task',
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: LIST_TASKS,
        description:
          'Show every matter of this session grouped by where it stands: 进行中, 等你确认 (steps ended but the user has not said the matter is finished), 已结束. Call it before answering any question about progress, and at the start of a turn that resumes earlier work — it is the record that survives context compression.',
        parameters: { type: 'object', additionalProperties: false, properties: {} },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              path: { type: 'string' },
              open: { type: 'integer' },
              tasks: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    id: { type: 'string' },
                    title: { type: 'string' },
                    doneWhen: { type: 'string' },
                    state: { type: 'string' },
                    steps: { type: 'integer' },
                    running: { type: 'integer' },
                    last: { type: 'string' },
                    lastState: { type: 'string' },
                    userSaid: { type: 'string' },
                    closedBy: { type: 'string' },
                    closedFrom: { type: 'string' },
                  },
                  required: ['id', 'title', 'doneWhen', 'state', 'steps', 'running', 'last', 'lastState', 'userSaid', 'closedBy', 'closedFrom'],
                },
              },
            },
            required: ['path', 'open', 'tasks'],
          },
          render: (_args, value) => {
            if (value.tasks.length === 0) return TEXT('本会话还没有登记过事情。')
            const label = {
              open: '进行中',
              interrupted: '中断（最后一步没有正常完成，事情仍未结束）',
              'awaiting-user': '等你确认（步骤都结束了，但事情仍未结束）',
              done: '已结束',
            }
            const groups = ['open', 'interrupted', 'awaiting-user', 'done']
            const lines = []
            for (const state of groups) {
              const rows = value.tasks.filter((task) => task.state === state)
              if (rows.length === 0) continue
              lines.push(`${label[state]}（${rows.length}）`)
              for (const task of rows) {
                lines.push(`  ${task.id} ${task.title}${task.doneWhen ? ` · 完成条件：${task.doneWhen}` : ''}`)
                if (task.steps > 0) {
                  lines.push(
                    `     步骤 ${task.steps} 个，${task.running > 0 ? `${task.running} 个进行中` : state === 'interrupted' ? '没有正在运行的' : task.closedFrom === 'interrupted' ? '没有全部正常完成' : '全部完成'}`,
                  )
                }
                if (task.last) lines.push(`     最后一步：${task.last}`)
                if (task.userSaid) lines.push(`     用户确认：「${task.userSaid}」`)
                else if (task.closedBy === 'panel') {
                  lines.push(
                    task.closedFrom === 'interrupted'
                      ? '     用户已在任务面板点击「结束这件事」：这件事中断后，用户决定不再处理，不要重试或重新打开'
                      : '     用户已在任务面板点击「完成这件事」',
                  )
                }
                if (state === 'awaiting-user') lines.push('     ⚠ 未结束——等用户确认，不要自己标为完成')
                if (state === 'interrupted') {
                  lines.push(
                    task.lastState === 'max-tokens'
                      ? '     ⚠ 输出被上限截断（max-tokens）：这一步没有正常结束，可能只留下一部分回答，不要当作已交付。若上面已有部分输出，用 send_message 对同一子会话说“继续”，让它接着写完；若什么都没输出，只要求它做最小的一步（一行结论或当前进度），不要再展开分析。同一子会话再断一次就拆小后重派。'
                      : `     ⚠ 最后一步以 ${task.lastState} 结束，没有正常完成。事情仍未结束：先处理中断，不要等用户确认。`,
                  )
                }
              }
            }
            lines.push(`未结束的事共 ${value.open} 件。`)
            return TEXT(lines.join('\n'))
          },
        },
        async execute(_args, exec) {
          const agent = exec.agent
          const cwd = workspaceOf(ctx.sessions.get(agent.id))
          const owner = ownerId(ctx, agent)
          const doc = readTasks(cwd, owner)
          const tasks = doc.tasks.map((task) => {
            const steps = Array.isArray(task.steps) ? task.steps : []
            const running = steps.filter((step) => !TERMINAL_STEPS.has(String(step.state))).length
            const lastStep = steps.length > 0 ? steps[steps.length - 1] : undefined
            const last = lastStep === undefined ? '' : `${lastStep.name || lastStep.childId}${lastStep.role ? `（${lastStep.role}）` : ''} · ${lastStep.state}${lastStep.summary ? ` · ${String(lastStep.summary).replace(/\s+/g, ' ').slice(0, 200)}` : ''}`
            return {
              id: String(task.id),
              title: String(task.title ?? ''),
              doneWhen: String(task.doneWhen ?? ''),
              state: displayState(task),
              steps: steps.length,
              running,
              last,
              lastState: lastStep === undefined ? '' : String(lastStep.state),
              userSaid: String(task.userSaid ?? ''),
              closedBy: closedByOf(task),
              closedFrom: closedFromOf(task),
            }
          })
          return { path: tasksFile(cwd, owner), open: tasks.filter((task) => task.state !== 'done').length, tasks }
        },
      }),
    'session-orchestrator: list_tasks',
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: MARK_DONE,
        description:
          'Record that the USER declared a matter finished. You cannot decide this yourself: every step ending, a satisfied acceptance line, a worker saying it is done — none of those finish a matter. Call this only when the user’s own words say the matter is over, and quote those words verbatim in `userSaid`. If the user has not said it, do not call it.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            task: { type: 'string', description: 'The matter id, e.g. R2.' },
            userSaid: {
              type: 'string',
              description: 'The user’s own words declaring the matter finished, quoted verbatim. Never paraphrase, never compose it yourself.',
            },
          },
          required: ['task', 'userSaid'],
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              userSaid: { type: 'string' },
              open: { type: 'integer' },
            },
            required: ['id', 'title', 'userSaid', 'open'],
          },
          render: (_args, value) => TEXT(value.userSaid
            ? `已按用户确认结束 ${value.id}：${value.title}（「${value.userSaid}」）。仍未结束的事 ${value.open} 件。`
            : `${value.id} 已由用户在任务面板确认结束，无需重复标记。仍未结束的事 ${value.open} 件。`),
        },
        async execute(args, exec) {
          const agent = exec.agent
          const cwd = workspaceOf(ctx.sessions.get(agent.id))
          const owner = ownerId(ctx, agent)
          const doc = readTasks(cwd, owner)
          const task = findTask(doc, args.task)
          if (task === undefined) {
            const open = doc.tasks.filter((row) => row.state !== 'done').map((row) => `${row.id} ${row.title}`)
            throw new Error(`no task "${args.task}" in this session${open.length > 0 ? `; unfinished: ${open.join('; ')}` : ''}.`)
          }
          const userSaid = String(args.userSaid ?? '').trim()
          if (userSaid.length < 2) throw new Error('`userSaid` must quote the user’s own words declaring the matter finished.')
          if (task.state !== 'done') {
            task.state = 'done'
            task.closedAt = Date.now()
            task.userSaid = userSaid
            task.closedBy = 'message'
            delete task.closedFrom
            task.updatedAt = Date.now()
            writeTasks(cwd, owner, doc)
          }
          return { id: String(task.id), title: String(task.title ?? ''), userSaid: String(task.userSaid ?? ''), open: doc.tasks.filter((row) => row.state !== 'done').length }
        },
      }),
    'session-orchestrator: mark_task_done',
  )

  ctx.inject(['webServer'], (webCtx) => {
    const webServer = webCtx.get('webServer')
    if (webServer === undefined || webServer === null || typeof webServer.register !== 'function') return
    const handler = panelHandler(ctx)
    webCtx.effect(
      () => webServer.register({ kind: 'prefix', path: PANEL_ROUTE, handler, auth: 'required' }),
      'dsh-session-orchestrator: panel routes',
    )
  })

  /*
   * The platform tells us when a step runs and how it ended; nothing here can
   * say a matter is finished, so nothing here writes a matter's state.
   */
  ctx.on('subagent/start', (info) => {
    if (info === null || typeof info !== 'object' || typeof info.id !== 'string' || typeof info.parentSessionId !== 'string') return
    recordStep(ctx, info.parentSessionId, info.id, { state: 'running', startedAt: Date.now(), endedAt: undefined })
  })
  ctx.on('subagent/end', (info) => {
    if (info === null || typeof info !== 'object' || typeof info.id !== 'string' || typeof info.parentSessionId !== 'string') return
    recordStep(ctx, info.parentSessionId, info.id, {
      state: String(info.stopReason ?? 'completed'),
      endedAt: Date.now(),
      summary: summarize(info.lastAssistantMessage),
    })
  })
}
