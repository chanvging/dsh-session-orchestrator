/**
 * One bounded handoff: start a platform subagent with a hardened work order.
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
 * plugin adds the fixed worker preset, a bounded work order with a checkable
 * acceptance and checkpoints, Host-enforced timeboxes, an optional parallel
 * batch for independent slices, and a small matter ledger that survives context
 * compression.
 */

/** Wrap one string in the tool's content-block shape. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const TEXT = (text) => [{ type: 'text', text }]

export const name = 'dsh-session-orchestrator'

export const inject = ['tools', 'subagents', 'sessions', 'agents']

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
const CONTINUE = 'continue_task'
const PARALLEL = 'dispatch_parallel'
const PARALLEL_MIN = 2
const PARALLEL_MAX = 4
const PARALLEL_WRITE_MODES = new Set(['implement', 'commit'])
const REMEMBER = 'remember_session'
const RECALL = 'recall_sessions'
const OPEN_TASK = 'open_task'
const LIST_TASKS = 'list_tasks'
const MARK_DONE = 'mark_task_done'
const NEEDS_INPUT = 'mark_task_needs_input'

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

const TASK_MODES = ['investigate', 'implement', 'review', 'verify', 'commit']
const MODE_BUDGETS = {
  investigate: { soft: 6, hard: 10 },
  implement: { soft: 20, hard: 35 },
  review: { soft: 12, hard: 20 },
  verify: { soft: 12, hard: 20 },
  commit: { soft: 5, hard: 10 },
}
const MODE_LABELS = {
  investigate: '调查',
  implement: '实现',
  review: '评审',
  verify: '验证',
  commit: '提交',
}
const MINUTES_MAX = 240

let runSerial = 0

function newRunKey() {
  runSerial += 1
  return `${Date.now().toString(36)}-${runSerial.toString(36)}`
}

function normalizeMode(value) {
  if (TASK_MODES.includes(value)) return value
  throw new Error(`\`mode\` must be one of ${TASK_MODES.join(' / ')}; got ${JSON.stringify(value)}.`)
}

function parseMinutes(value, field) {
  if (value === undefined) return undefined
  if (!Number.isInteger(value) || value < 1 || value > MINUTES_MAX) {
    throw new Error(`\`${field}\` must be a whole number of minutes from 1 to ${MINUTES_MAX}.`)
  }
  return value
}

function resolveBudget(mode, softValue, hardValue) {
  const defaults = MODE_BUDGETS[mode] ?? MODE_BUDGETS.implement
  const softGiven = parseMinutes(softValue, 'softMinutes')
  const hardGiven = parseMinutes(hardValue, 'hardMinutes')
  const softMinutes = softGiven ?? (hardGiven === undefined ? defaults.soft : Math.max(1, Math.floor(hardGiven * 0.6)))
  const hardMinutes = hardGiven ?? Math.max(defaults.hard, softMinutes + 1)
  if (softMinutes > MINUTES_MAX || hardMinutes > MINUTES_MAX) {
    throw new Error(`both timeboxes must be at most ${MINUTES_MAX} minutes.`)
  }
  if (softMinutes >= hardMinutes) {
    throw new Error('`softMinutes` must be less than `hardMinutes`.')
  }
  return { softMinutes, hardMinutes }
}

function requireAcceptance(value) {
  const acceptance = typeof value === 'string' ? value.trim() : ''
  if (acceptance.length < 2) throw new Error('`acceptance` is required: state one to three checkable completion conditions.')
  return acceptance
}

export function createWatchdog(options = {}) {
  const setTimer = typeof options.setTimer === 'function' ? options.setTimer : setTimeout
  const clearTimer = typeof options.clearTimer === 'function' ? options.clearTimer : clearTimeout
  const entries = new Map()

  function clearEntry(entry) {
    if (entry.softTimer !== null) clearTimer(entry.softTimer)
    if (entry.hardTimer !== null) clearTimer(entry.hardTimer)
    entry.softTimer = null
    entry.hardTimer = null
  }

  function settle(childId) {
    const entry = entries.get(String(childId))
    if (entry === undefined) return false
    clearEntry(entry)
    entries.delete(String(childId))
    return true
  }

  function track(run) {
    const childId = String(run.childId)
    settle(childId)
    const now = Date.now()
    const startedAt = Number.isFinite(run.startedAt) ? run.startedAt : now
    const entry = {
      ...run,
      childId,
      startedAt,
      softTimer: null,
      hardTimer: null,
    }
    entries.set(childId, entry)
    const softDelay = Math.max(0, startedAt + entry.softMinutes * 60000 - now)
    const hardDelay = Math.max(0, startedAt + entry.hardMinutes * 60000 - now)
    entry.softTimer = setTimer(() => {
      if (entries.get(childId) !== entry) return
      Promise.resolve()
        .then(() => (typeof entry.onSoft === 'function' ? entry.onSoft(entry) : undefined))
        .catch(() => {})
    }, softDelay)
    entry.hardTimer = setTimer(() => {
      if (entries.get(childId) !== entry) return
      Promise.resolve()
        .then(() => (typeof entry.onHard === 'function' ? entry.onHard(entry) : undefined))
        .catch(() => {})
    }, hardDelay)
    return entry
  }

  function get(childId) {
    return entries.get(String(childId))
  }

  function dispose() {
    for (const entry of entries.values()) clearEntry(entry)
    entries.clear()
  }

  return { track, settle, get, dispose }
}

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

/** Legacy display rule: an R-number belongs to the badge, not the title. */
function displayTaskTitle(value) {
  const raw = String(value ?? '').trim()
  const stripped = raw.replace(/^R\d+\s*[:：]\s*/i, '').trim()
  return stripped.length > 0 ? stripped : raw
}

/** The explicit note that says this matter cannot advance without the user. */
function needsInputOf(task) {
  const value = task?.needsInput
  if (value === null || typeof value !== 'object') return ''
  return typeof value.note === 'string' ? value.note.trim() : ''
}

/** Derived view of one parallel batch; no second copy of member state is stored. */
function batchSummaryOf(task, batch) {
  const id = String(batch.id ?? '')
  const steps = Array.isArray(task.steps) ? task.steps : []
  const members = steps
    .filter((step) => String(step.batchId ?? '') === id)
    .map((step) => ({
      childId: String(step.childId ?? ''),
      name: String(step.name ?? ''),
      role: String(step.role ?? ''),
      mode: String(step.mode ?? ''),
      scope: String(step.scope ?? ''),
      state: String(step.state ?? ''),
    }))
  const failures = (Array.isArray(batch.failed) ? batch.failed : [])
    .filter((failure) => failure !== null && typeof failure === 'object')
    .map((failure) => ({
      index: Number.isInteger(failure.index) ? failure.index : 0,
      error: String(failure.error ?? '').slice(0, 500),
    }))
  const running = members.filter((member) => !TERMINAL_STEPS.has(member.state)).length
  const completed = members.filter((member) => member.state === 'completed').length
  const failedMembers = members.filter((member) => TERMINAL_STEPS.has(member.state) && member.state !== 'completed').length
  const failed = failures.length + failedMembers
  const count = Number.isInteger(batch.count) && batch.count > 0 ? batch.count : members.length + failures.length
  const state = running > 0
    ? 'running'
    : failed > 0
      ? completed > 0 ? 'partial' : 'failed'
      : completed >= count ? 'completed' : 'incomplete'
  return {
    id,
    count,
    state,
    createdAt: Number.isFinite(batch.createdAt) ? batch.createdAt : 0,
    completed,
    running,
    failed,
    members,
    failures,
  }
}

function latestBatchSummary(task) {
  const batches = Array.isArray(task?.batches) ? task.batches.filter((batch) => batch !== null && typeof batch === 'object') : []
  if (batches.length > 0) return batchSummaryOf(task, batches[batches.length - 1])
  const steps = Array.isArray(task?.steps) ? task.steps : []
  const legacyBatchId = steps.length > 0 ? String(steps[steps.length - 1].batchId ?? '') : ''
  if (legacyBatchId === '') return undefined
  return batchSummaryOf(task, {
    id: legacyBatchId,
    count: steps.filter((step) => String(step.batchId ?? '') === legacyBatchId).length,
    failed: [],
  })
}

/**
 * A batch that is still the last activity must not hide a failed member behind
 * a later completed member. A later serial step may be the deliberate retry or
 * integration, so once the failed batch is no longer trailing, the usual
 * last-step rule applies; the batch summary remains visible for audit.
 */
function trailingBatchFailed(task, batch) {
  if (batch === undefined || (batch.failed === 0 && batch.state !== 'incomplete')) return false
  const steps = Array.isArray(task.steps) ? task.steps : []
  let lastBatchStep = -1
  for (let index = 0; index < steps.length; index += 1) {
    if (String(steps[index].batchId ?? '') === batch.id) lastBatchStep = index
  }
  if (lastBatchStep === -1) {
    const lastStep = steps.length > 0 ? steps[steps.length - 1] : undefined
    return lastStep === undefined || !(Number.isFinite(lastStep.startedAt) && lastStep.startedAt > batch.createdAt)
  }
  return lastBatchStep === steps.length - 1
}

/**
 * What the list shows: a matter is `done` only after the user said so.
 *
 * A completed last step is either `awaiting-acceptance` (the main agent is
 * proposing closure) or `needs-input` (it stopped because only the user can
 * provide the next piece). The second state is an explicit marker, never guessed
 * from the worker's free-form closing text. An older interrupted attempt is
 * superseded by the retry that follows it; a latest step that ended any other
 * way makes the matter `interrupted`.
 */
function displayState(task) {
  if (task.state === 'done') return 'done'
  const steps = Array.isArray(task.steps) ? task.steps : []
  const batch = latestBatchSummary(task)
  if (steps.length === 0) {
    return batch !== undefined && (batch.failed > 0 || batch.state === 'incomplete') ? 'interrupted' : 'open'
  }
  if (steps.some((step) => !TERMINAL_STEPS.has(String(step.state)))) return 'open'
  if (trailingBatchFailed(task, batch)) return 'interrupted'
  if (String(steps[steps.length - 1].state) === 'completed') {
    return needsInputOf(task).length > 0 ? 'needs-input' : 'awaiting-acceptance'
  }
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
function recordStep(ctx, parentSessionId, childId, patch, runKey) {
  try {
    const owner = String(parentSessionId)
    const cwd = workspaceOf(ctx.sessions.get(owner))
    const doc = readTasks(cwd, owner)
    let target
    for (const task of doc.tasks) {
      for (const step of Array.isArray(task.steps) ? task.steps : []) {
        if (String(step.childId) !== String(childId)) continue
        if (typeof runKey === 'string' && runKey.length > 0 && String(step.runKey ?? '') !== runKey) continue
        target = { task, step }
      }
    }
    if (target === undefined) return false
    if (patch.state === 'running') delete target.task.needsInput
    Object.assign(target.step, patch)
    target.task.updatedAt = Date.now()
    writeTasks(cwd, owner, doc)
    return true
  } catch {
    /* a listener that throws must never disturb the run it observes */
    return false
  }
}

function appendResumeStep(ctx, parentSessionId, childId) {
  try {
    const owner = String(parentSessionId)
    const cwd = workspaceOf(ctx.sessions.get(owner))
    const doc = readTasks(cwd, owner)
    let previous
    for (const task of doc.tasks) {
      if (displayState(task) === 'done') continue
      for (const step of Array.isArray(task.steps) ? task.steps : []) {
        if (String(step.childId) === String(childId)) previous = { task, step }
      }
    }
    if (previous === undefined || !TERMINAL_STEPS.has(String(previous.step.state))) return undefined
    const mode = TASK_MODES.includes(previous.step.mode) ? previous.step.mode : 'implement'
    let budget
    try {
      budget = resolveBudget(mode, previous.step.softMinutes, previous.step.hardMinutes)
    } catch {
      budget = resolveBudget(mode)
    }
    const startedAt = Date.now()
    const runKey = newRunKey()
    delete previous.task.needsInput
    previous.task.steps.push({
      childId: String(childId),
      name: String(previous.step.name || childId),
      role: String(previous.step.role ?? ''),
      mode,
      softMinutes: budget.softMinutes,
      hardMinutes: budget.hardMinutes,
      state: 'running',
      startedAt,
      runKey,
      watchdog: '',
    })
    previous.task.updatedAt = startedAt
    writeTasks(cwd, owner, doc)
    return {
      taskId: String(previous.task.id),
      runKey,
      owner,
      cwd,
      mode,
      softMinutes: budget.softMinutes,
      hardMinutes: budget.hardMinutes,
      startedAt,
    }
  } catch {
    return undefined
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
  const batch = latestBatchSummary(task)
  return {
    id: String(task.id ?? ''),
    title: displayTaskTitle(task.title),
    doneWhen: String(task.doneWhen ?? ''),
    state: displayState(task),
    needsInputNote: needsInputOf(task),
    needsInputAt: task?.needsInput && Number.isFinite(task.needsInput.at) ? task.needsInput.at : 0,
    createdAt: Number.isFinite(task.createdAt) ? task.createdAt : 0,
    updatedAt: Number.isFinite(task.updatedAt) ? task.updatedAt : 0,
    closedAt: Number.isFinite(task.closedAt) ? task.closedAt : 0,
    closedBy: closedByOf(task),
    closedFrom: closedFromOf(task),
    userSaid: String(task.userSaid ?? ''),
    batch: batch === undefined ? null : {
      id: batch.id,
      count: batch.count,
      state: batch.state,
      completed: batch.completed,
      running: batch.running,
      failed: batch.failed,
    },
    steps: steps.map((step) => ({
      childId: String(step.childId ?? ''),
      name: String(step.name || step.childId || ''),
      role: String(step.role ?? ''),
      mode: String(step.mode ?? ''),
      state: String(step.state ?? ''),
      scope: String(step.scope ?? ''),
      batchId: String(step.batchId ?? ''),
      startedAt: Number.isFinite(step.startedAt) ? step.startedAt : 0,
      endedAt: Number.isFinite(step.endedAt) ? step.endedAt : 0,
      softMinutes: Number.isFinite(step.softMinutes) ? step.softMinutes : 0,
      hardMinutes: Number.isFinite(step.hardMinutes) ? step.hardMinutes : 0,
      watchdog: String(step.watchdog ?? ''),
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
  if (displayState(task) !== 'awaiting-acceptance') {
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

function buildPrompt(args, budget, mode, parallel) {
  const lines = []
  lines.push(`【任务】${args.request}`)
  if (args.background) lines.push(`【背景】${args.background}`)
  if (args.constraints) lines.push(`【约束】${args.constraints}`)
  if (args.scope) lines.push(`【范围】${args.scope}`)
  if (parallel) {
    lines.push(
      `【并行切片】本片是同一批 ${parallel.count} 个独立切片中的第 ${parallel.index} 个（批次 ${parallel.batchId}）。只处理【范围】声明的部分，不要碰同批其他切片的文件或模块；发现范围冲突、共享状态或隐藏依赖时立即停止并交回，不要抢写或自行合并。`,
    )
  }
  lines.push(`【验收】${requireAcceptance(args.acceptance)}`)
  lines.push(`【工作方式】\n${workRules(mode, budget, false).map((rule) => `- ${rule}`).join('\n')}`)
  lines.push(reportShape(mode))
  lines.push(checkpointShape())
  return lines.join('\n\n')
}

function modeRules(mode) {
  if (mode === 'investigate') {
    return '本轮是调查期：只读。不得修改文件，不启动或停止服务，不写数据库，不跑全量测试；只做回答问题所需的定向检索和只读命令。'
  }
  if (mode === 'implement') {
    return '本轮是实现期：只做本片改动，不执行 git 写操作；除非【验收】明确要求，不跑全量测试，只跑与改动直接相关的定向测试。'
  }
  if (mode === 'review') {
    return '本轮是评审期：只读，不改源码或测试；结论必须建立在真实命令或实际复现上，贴出命令与输出；不扩大评审范围。'
  }
  if (mode === 'verify') {
    return '本轮是验证期：只验证，不修源码；执行【验收】指定的测试或复现，报告真实结果；不要用阅读代码替代验证，也不跑无关测试。'
  }
  return '本轮是提交期：只有实现与验证都已完成才执行 git 写操作；提交前确认改动属于本片，提交后在证据里给出哈希与提交信息。'
}

function workRules(mode, budget, continuation) {
  const rules = [
    '范围纪律：本步只完成【验收】中的条件，不把调查、修改、验证和整理合成一轮；不顺手重构，不扩展到相邻模块。',
    '歧义处理：动工前找出会影响结论的歧义，按最小合理假设自行裁定并写入【遗留与风险】；若歧义会改变验收或需要新的产品决定，停止扩展，按检查点交回。',
    '停止条件一：一旦【验收】可以被判定满足，立即停止，把还没做的事写进【遗留与风险】；继续追查验收之外的东西属于范围膨胀。',
    '停止条件二：连续 2 次尝试没有产生新的可验证信息时停下来，报告已经排除了什么，不要靠换措辞重试。',
    `时间预算：软预算 ${budget.softMinutes} 分钟，硬预算 ${budget.hardMinutes} 分钟。软预算到时你会收到 [TIMEBOX]：立即停止开新方向并收口，不能再开始新的检索、修改或测试；硬预算由宿主中断。`,
    '检查点：范围即将越界、出现第二个独立问题、需要新的产品或权限决定，或预算到时，立即按检查点格式结束本轮，等主智能体决定；不要自行扩大范围。',
    '输出纪律：每步只做一个决定，想清楚下一步就立即调用工具，不要在思考里反复推演同一分支；最终回报只写结论与关键证据，不整段粘贴文件内容或日志。若收到“继续”，接着已有输出往下写，不要从头重写。',
    '上下文纪律：不要因为对话变长、自估接近上下文上限就提前收尾、跳过验收或要求换新会话；平台会在接近上限时压缩较早历史，本会话可以继续完成验收。',
    modeRules(mode),
  ]
  if (continuation) {
    rules.push('这是同一子会话的续做：复用已有上下文，不重做已确认的部分；上一轮结论只是本轮输入，不能代替本轮验收。')
  }
  return rules
}

function reportShape(mode) {
  if (mode === 'investigate') {
    return [
      '【回报】严格控制篇幅，按以下三段回复：',
      '1) 结论',
      '2) 证据（最多 5 条 file:line 或真实命令输出）',
      '3) 未确认与越界（没有就写“无”）',
    ].join('\n')
  }
  if (mode === 'verify') {
    return [
      '【回报】严格控制篇幅，按以下三段回复：',
      '1) 结论（通过 / 不通过）',
      '2) 证据（命令、用例总数、失败与跳过数）',
      '3) 未确认与风险（没有就写“无”）',
    ].join('\n')
  }
  return [
    '【回报】严格按以下四段结构回复，结论先行，不写无关长报告：',
    '1) 结论',
    '2) 证据（文件、命令、实际输出）；若涉及测试，必须给出用例总数、跳过数、断言是否结构化——禁止只写“测试全部通过”',
    '3) 遗留与风险',
    '4) 需要人决策的点（没有就写“无”）',
  ].join('\n')
}

function checkpointShape() {
  return [
    '【检查点】若提前收口，不套完整报告，最多 8 行：',
    '当前结论 / 已完成 / 证据 / 未确认或越界 / 建议下一步（最多 2 项）',
  ].join('\n')
}

function buildContinuationPrompt(args, budget, mode, task) {
  const lines = []
  lines.push(`【续做】${task.id} ${displayTaskTitle(task.title)}`)
  if (args.role) lines.push(`【角色】${args.role}`)
  lines.push(`【本轮只做】${args.request}`)
  if (args.background) lines.push(`【背景】${args.background}`)
  if (args.constraints) lines.push(`【约束】${args.constraints}`)
  lines.push(`【验收】${requireAcceptance(args.acceptance)}`)
  lines.push(`【工作方式】\n${workRules(mode, budget, true).map((rule) => `- ${rule}`).join('\n')}`)
  lines.push(reportShape(mode))
  lines.push(checkpointShape())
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

  const watchdog = createWatchdog({
    setTimer: (fn, delay) => {
      const handle = setTimeout(fn, delay)
      if (handle !== null && typeof handle === 'object' && typeof handle.unref === 'function') handle.unref()
      return handle
    },
  })
  ctx.effect(() => () => watchdog.dispose(), 'session-orchestrator: clear timeboxes')

  function liveParent(parentSessionId, fallback) {
    try {
      const agents = ctx.get('agents')
      const agent = agents !== undefined && agents !== null && typeof agents.get === 'function' ? agents.get(parentSessionId) : undefined
      return agent ?? fallback
    } catch {
      return fallback
    }
  }

  function patchTrackedStep(entry, patch) {
    if (entry === undefined || typeof entry.runKey !== 'string' || entry.runKey.length === 0) return false
    try {
      const doc = readTasks(entry.cwd, entry.owner)
      let target
      for (const task of doc.tasks) {
        for (const step of Array.isArray(task.steps) ? task.steps : []) {
          if (String(step.runKey ?? '') === entry.runKey) {
            target = { task, step }
            break
          }
        }
        if (target !== undefined) break
      }
      if (target === undefined) return false
      if (patch.state === 'running') delete target.task.needsInput
      Object.assign(target.step, patch)
      target.task.updatedAt = Date.now()
      writeTasks(entry.cwd, entry.owner, doc)
      return true
    } catch {
      return false
    }
  }

  async function softTimebox(entry) {
    const parent = liveParent(entry.parentSessionId, entry.parent)
    try {
      const service = subagents(ctx)
      if (parent === undefined || parent === null || typeof service.sendMessage !== 'function') {
        throw new Error('parent is unavailable for a soft timebox reminder')
      }
      await service.sendMessage(
        parent,
        entry.childId,
        TEXT(
          `[TIMEBOX] 软预算 ${entry.softMinutes} 分钟已到。现在停止开新方向，不再开始新的检索、修改或测试。若已有可交付结论，直接按最终回报提交；否则只用已有证据按【检查点】格式收口并结束本轮。不要声称未验证的事已完成。`,
        ),
        { signal: new AbortController().signal },
      )
      patchTrackedStep(entry, { watchdog: 'soft-sent', watchdogAt: Date.now() })
    } catch {
      patchTrackedStep(entry, { watchdog: 'soft-failed', watchdogAt: Date.now() })
    }
  }

  async function hardTimebox(entry) {
    try {
      const service = subagents(ctx)
      let accepted = false
      if (typeof service.interruptByParent === 'function') {
        try {
          const receipt = service.interruptByParent(entry.childId, entry.parentSessionId, 'continuable')
          accepted = receipt !== null && typeof receipt === 'object' && receipt.accepted === true
        } catch {
          accepted = false
        }
      }
      if (!accepted) {
        try {
          const parent = liveParent(entry.parentSessionId, entry.parent)
          if (parent !== undefined && parent !== null && typeof service.interrupt === 'function') {
            service.interrupt(entry.childId, { kind: 'ancestor', agent: parent })
            accepted = true
          }
        } catch {
          accepted = false
        }
      }
      if (!accepted) throw new Error('no accepted interrupt authority')
      patchTrackedStep(entry, { watchdog: 'hard-interrupted', watchdogAt: Date.now() })
    } catch {
      patchTrackedStep(entry, { watchdog: 'hard-failed', watchdogAt: Date.now() })
    }
  }

  function trackChild(values) {
    return watchdog.track({ ...values, onSoft: softTimebox, onHard: hardTimebox })
  }

  function prepareWorkSlice(args) {
    const mode = normalizeMode(args.mode)
    const budget = resolveBudget(mode, args.softMinutes, args.hardMinutes)
    requireAcceptance(args.acceptance)
    const label = args.label || String(args.request ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
    if (typeof args.effort !== 'string' || args.effort.length === 0) {
      throw new Error(
        `dispatch requires \`effort\` (${effectiveEfforts.join(' / ')}). Nothing is inherited: name the reasoning effort this work deserves and call again.`,
      )
    }
    if (!effectiveEfforts.includes(args.effort)) {
      throw new Error(
        `\`effort\` must be one of ${effectiveEfforts.join(', ')}; "${args.effort}" is rejected by the provider, which kills the child instead of the call.`,
      )
    }
    return { mode, budget, label, effort: args.effort }
  }

  function resolveMatter(exec, rawTask) {
    const owner = ownerId(ctx, exec.agent)
    const cwd = workspaceOf(ctx.sessions.get(exec.agent.id))
    let taskId = ''
    if (typeof rawTask === 'string' && rawTask.trim().length > 0) {
      const doc = readTasks(cwd, owner)
      const found = findTask(doc, rawTask)
      if (found === undefined) {
        const open = doc.tasks.filter((task) => displayState(task) !== 'done').map((task) => task.id)
        throw new Error(
          `no task "${rawTask}" in this session${open.length > 0 ? `; open matters: ${open.join(', ')}` : '; call open_task first'}.`,
        )
      }
      if (displayState(found) === 'done') {
        throw new Error(`task ${found.id} is already done; open a new matter instead of dispatching more work under it.`)
      }
      taskId = String(found.id)
    }
    return { owner, cwd, taskId }
  }

  async function startBoundedSlice({ service, provider, parent, slice, prepared, parallel }) {
    const activation = await service.startActivation({
      provider: provider.name,
      label: prepared.label,
      prompt: TEXT(buildPrompt(slice, prepared.budget, prepared.mode, parallel)),
      parent,
      /* The child outlives this call, so it must not inherit a turn-scoped signal. */
      signal: new AbortController().signal,
      delivery: 'parent',
      agentPreset: WORKER_PRESET,
      agentOptions: { reasoningEffort: prepared.effort },
      cwd: slice.cwd,
      maxDepth: service.resolveMaxDepth(),
    })
    return {
      childId: String(activation.childId),
      displayName: String(activation.name ?? prepared.label),
      startedAt: Date.now(),
      runKey: newRunKey(),
      slice,
      prepared,
      parallel,
    }
  }

  function recordStartedSlices(target, started, batch) {
    if (target.taskId === '') return
    if (started.length === 0 && batch === undefined) return
    const fresh = readTasks(target.cwd, target.owner)
    const task = findTask(fresh, target.taskId)
    if (task === undefined) return
    if (batch !== undefined) {
      task.batches = Array.isArray(task.batches) ? task.batches : []
      task.batches.push(batch)
    }
    delete task.needsInput
    task.steps = Array.isArray(task.steps) ? task.steps : []
    for (const bound of started) {
      task.steps.push({
        childId: bound.childId,
        name: bound.displayName,
        role: String(bound.slice.role ?? ''),
        mode: bound.prepared.mode,
        softMinutes: bound.prepared.budget.softMinutes,
        hardMinutes: bound.prepared.budget.hardMinutes,
        scope: String(bound.slice.scope ?? ''),
        batchId: bound.parallel?.batchId ?? '',
        state: 'running',
        startedAt: bound.startedAt,
        runKey: bound.runKey,
        watchdog: '',
      })
    }
    task.updatedAt = Date.now()
    writeTasks(target.cwd, target.owner, fresh)
  }

  function trackStartedSlice(exec, target, bound) {
    trackChild({
      childId: bound.childId,
      parentSessionId: exec.agent.id,
      parent: exec.agent,
      taskId: target.taskId,
      runKey: target.taskId === '' ? '' : bound.runKey,
      owner: target.owner,
      cwd: target.cwd,
      mode: bound.prepared.mode,
      softMinutes: bound.prepared.budget.softMinutes,
      hardMinutes: bound.prepared.budget.hardMinutes,
      startedAt: bound.startedAt,
    })
  }

  ctx.effect(
    () =>
      ctx.tools.register({
        name: DISPATCH,
        description:
          'Start a subagent with a bounded work order and return immediately. The platform owns the child process, its catalog row, its capacity slot, and the completion notice delivered back to this session. This tool fixes the child to `standard`, gives the order a phase, a checkable acceptance condition, a timebox and a checkpoint contract, and the Host enforces the soft and hard deadlines. Use it for every new handoff; use `continue_task` to hand the same child its next bounded slice.',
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
              description:
                'Required. One to three checkable completion conditions, including the evidence that proves them. Do not use "investigate thoroughly" or "make it work": the worker must be able to decide when the slice is done.',
            },
            mode: {
              type: 'string',
              enum: [...TASK_MODES],
              description:
                'Required phase. investigate is read-only and limited to the question; implement is one bounded code slice with no git writes; review is read-only evidence-based review; verify independently runs the stated checks without editing; commit authorizes git writes after verification.',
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
            scope: {
              type: 'string',
              description:
                'Optional owned write scope for this step, e.g. "src/auth/**". Parallel batches use it to keep writers apart; include read-only for investigators.',
            },
            softMinutes: {
              type: 'integer',
              minimum: 1,
              maximum: MINUTES_MAX,
              description:
                'Soft timebox in whole minutes. At this point the Host tells the child to stop expanding and close with a checkpoint. Defaults by mode: investigate 6, implement 20, review/verify 12, commit 5.',
            },
            hardMinutes: {
              type: 'integer',
              minimum: 1,
              maximum: MINUTES_MAX,
              description:
                'Hard timebox in whole minutes. At this point the Host interrupts the child; an interrupted step is never a completed step. Must be greater than softMinutes. Defaults by mode: investigate 10, implement 35, review/verify 20, commit 10.',
            },
            cwd: {
              type: 'string',
              description: 'Working directory for the child. Defaults to this session’s directory.',
            },
          },
          required: ['request', 'mode', 'acceptance', 'effort'],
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
              softMinutes: { type: 'integer' },
              hardMinutes: { type: 'integer' },
            },
            required: ['childId', 'displayName', 'mode', 'agentPreset', 'softMinutes', 'hardMinutes'],
          },
          render: (_args, value) =>
            TEXT(
              `已启动子智能体 ${value.displayName}（${value.childId}）· ${value.mode} · 软/硬预算 ${value.softMinutes}/${value.hardMinutes} 分钟 · preset ${value.agentPreset} · 力度 ${value.effort}${value.task ? ` · 归入 ${value.task}` : ''} · 完成后会收到检查点通知`,
            ),
        },
        async execute(args, exec) {
          const service = subagents(ctx)
          const provider = resolveProvider(service)
          const prepared = prepareWorkSlice(args)
          const target = resolveMatter(exec, args.task)
          const bound = await startBoundedSlice({ service, provider, parent: exec.agent, slice: args, prepared })
          recordStartedSlices(target, [bound])
          trackStartedSlice(exec, target, bound)
          return {
            childId: bound.childId,
            displayName: bound.displayName,
            mode: prepared.mode,
            agentPreset: WORKER_PRESET,
            effort: prepared.effort,
            task: target.taskId,
            softMinutes: prepared.budget.softMinutes,
            hardMinutes: prepared.budget.hardMinutes,
          }
        },
      }),
    'session-orchestrator: dispatch_task',
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: PARALLEL,
        description:
          'Start 2–4 independent slices in one parallel batch. Use it only after a dependency plan: shared contracts and foundation work must already be done, each slice must have a disjoint write scope (or be read-only), and none may depend on another slice’s output. Do not batch integration or verification with writers, and never batch a `commit`: commit once after the integration check. This returns after all children are launched; reconcile every completion notice before integrating, and run the integration check after the batch.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            task: {
              type: 'string',
              description: 'The matter this batch advances, as returned by `open_task` (R1, R2, …). Required: parallel slices must stay visible under one matter.',
            },
            slices: {
              type: 'array',
              minItems: PARALLEL_MIN,
              maxItems: PARALLEL_MAX,
              description: 'Independent slices. Each is a complete work order; keep write scopes disjoint and do not include a slice that needs another slice’s result.',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['request', 'mode', 'acceptance', 'effort', 'scope'],
                properties: {
                  request: { type: 'string', description: 'The requirement, one or two sentences, self-contained.' },
                  background: { type: 'string', description: 'Why this is needed, and which files or data are involved.' },
                  constraints: { type: 'string', description: 'What must not be touched, and which operations need approval before acting.' },
                  acceptance: {
                    type: 'string',
                    description: 'One to three checkable completion conditions for this slice, including the evidence that proves them.',
                  },
                  mode: {
                    type: 'string',
                    enum: [...TASK_MODES],
                    description: 'Phase for this slice. Read-only modes can share a scope; writers must be disjoint.',
                  },
                  effort: {
                    type: 'string',
                    enum: [...effectiveEfforts],
                    description: 'Reasoning effort for this slice, judged independently.',
                  },
                  role: {
                    type: 'string',
                    description: 'What this slice contributes to the matter, e.g. "实现 A", "验证 B". Shown in the step list.',
                  },
                  scope: {
                    type: 'string',
                    description: 'Required owned write scope (files/directories). Keep it disjoint from every other writer in the batch; use "read-only" for investigators.',
                  },
                  label: { type: 'string', description: 'Short display label for this child. Defaults to the request head.' },
                  softMinutes: { type: 'integer', minimum: 1, maximum: MINUTES_MAX, description: 'Soft budget for this slice; defaults by mode.' },
                  hardMinutes: { type: 'integer', minimum: 1, maximum: MINUTES_MAX, description: 'Hard budget for this slice; must exceed softMinutes.' },
                  cwd: { type: 'string', description: 'Working directory for this child. Defaults to this session’s directory.' },
                },
              },
            },
          },
          required: ['task', 'slices'],
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              batchId: { type: 'string' },
              task: { type: 'string' },
              launched: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    childId: { type: 'string' },
                    displayName: { type: 'string' },
                    role: { type: 'string' },
                    mode: { type: 'string' },
                    effort: { type: 'string' },
                    scope: { type: 'string' },
                    softMinutes: { type: 'integer' },
                    hardMinutes: { type: 'integer' },
                  },
                  required: ['childId', 'displayName', 'role', 'mode', 'effort', 'scope', 'softMinutes', 'hardMinutes'],
                },
              },
              failed: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: { index: { type: 'integer' }, error: { type: 'string' } },
                  required: ['index', 'error'],
                },
              },
            },
            required: ['batchId', 'task', 'launched', 'failed'],
          },
          render: (_args, value) => {
            const started = value.launched.length
            const failed = value.failed.length
            const names = value.launched.map((item) => `${item.role || item.displayName}（${item.childId}）`).join('、')
            const errors = value.failed.map((item) => `切片 ${item.index}：${item.error}`).join('；')
            return TEXT(
              failed === 0
                ? `已并行启动 ${started} 个切片（批次 ${value.batchId}，归入 ${value.task}）：${names}。全部完成后再做集成检查。`
                : `并行批次 ${value.batchId}（归入 ${value.task}）启动了 ${started} 个，${failed} 个失败。已启动：${names || '无'}。失败：${errors}。`,
            )
          },
        },
        async execute(args, exec) {
          if (typeof args.task !== 'string' || args.task.trim().length === 0) {
            throw new Error('dispatch_parallel requires `task`: parallel slices must stay filed under one matter.')
          }
          if (!Array.isArray(args.slices) || args.slices.length < PARALLEL_MIN || args.slices.length > PARALLEL_MAX) {
            throw new Error(`dispatch_parallel requires ${PARALLEL_MIN}–${PARALLEL_MAX} slices; split or batch them deliberately.`)
          }
          const service = subagents(ctx)
          const provider = resolveProvider(service)
          const target = resolveMatter(exec, args.task)
          const prepared = args.slices.map((slice, index) => {
            try {
              if (typeof slice.scope !== 'string' || slice.scope.trim().length === 0) {
                throw new Error('`scope` is required for each parallel slice; name what it owns or write "read-only".')
              }
              if (slice.mode === 'commit') {
                throw new Error('`commit` cannot run in a parallel batch; commit once after the integration check.')
              }
              return { index, slice, prepared: prepareWorkSlice(slice) }
            } catch (error) {
              throw new Error(`slice ${index + 1}: ${error instanceof Error ? error.message : String(error)}`)
            }
          })
          const writerScopes = prepared
            .filter((item) => PARALLEL_WRITE_MODES.has(item.prepared.mode))
            .map((item) => String(item.slice.scope ?? '').trim())
            .filter((scope) => scope.length > 0)
          const duplicateScope = writerScopes.find((scope, index, all) => all.indexOf(scope) !== index)
          if (duplicateScope !== undefined) {
            throw new Error(`dispatch_parallel slices share the same scope "${duplicateScope}"; split the ownership instead of racing on one range.`)
          }
          const batchId = `P${newRunKey()}`
          const batchStartedAt = Date.now()
          const settled = await Promise.all(prepared.map(async (item) => {
            try {
              const bound = await startBoundedSlice({
                service,
                provider,
                parent: exec.agent,
                slice: item.slice,
                prepared: item.prepared,
                parallel: { batchId, count: prepared.length, index: item.index + 1 },
              })
              return { ok: true, index: item.index, bound }
            } catch (error) {
              return { ok: false, index: item.index, error }
            }
          }))
          const launched = []
          const failed = []
          for (const result of settled) {
            if (result.ok) launched.push(result.bound)
            else failed.push({ index: result.index + 1, error: result.error instanceof Error ? result.error.message : String(result.error) })
          }
          recordStartedSlices(target, launched, {
            id: batchId,
            createdAt: batchStartedAt,
            count: prepared.length,
            failed: failed.map((failure) => ({ index: failure.index, error: failure.error.slice(0, 500) })),
          })
          for (const bound of launched) trackStartedSlice(exec, target, bound)
          return {
            batchId,
            task: target.taskId,
            launched: launched.map((item) => ({
              childId: item.childId,
              displayName: item.displayName,
              role: String(item.slice.role ?? ''),
              mode: item.prepared.mode,
              effort: item.prepared.effort,
              scope: String(item.slice.scope ?? ''),
              softMinutes: item.prepared.budget.softMinutes,
              hardMinutes: item.prepared.budget.hardMinutes,
            })),
            failed,
          }
        },
      }),
    'session-orchestrator: dispatch_parallel',
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: CONTINUE,
        description:
          'Hand an existing child its next bounded slice of the same matter. This wraps `send_message` with the same phase, acceptance, timebox and checkpoint contract as `dispatch_task`, records a new step, and starts a fresh Host watchdog. It refuses while the child is still running, after the matter is done, or for a child not filed under that matter. A checkpoint that asks for continuation should use this tool, not a vague "continue".',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            task: {
              type: 'string',
              description: 'The open matter this continuation advances (R1, R2, …).',
            },
            childId: {
              type: 'string',
              description: 'The continuable child already filed under this matter. It must not be running.',
            },
            request: {
              type: 'string',
              description: 'The one bounded slice to do next, self-contained for this turn.',
            },
            background: {
              type: 'string',
              description: 'Only the context needed for this slice; the child keeps its own earlier context.',
            },
            constraints: {
              type: 'string',
              description: 'What must not be touched, and the operations that need approval first.',
            },
            acceptance: {
              type: 'string',
              description:
                'Required. One to three checkable conditions for this slice, including the evidence that proves them.',
            },
            mode: {
              type: 'string',
              enum: [...TASK_MODES],
              description: 'Required phase for this slice, with the same rules as `dispatch_task`.',
            },
            role: {
              type: 'string',
              description: 'What this slice does for the matter. Defaults to the previous step role.',
            },
            softMinutes: {
              type: 'integer',
              minimum: 1,
              maximum: MINUTES_MAX,
              description:
                'Soft timebox in whole minutes. Defaults by mode: investigate 6, implement 20, review/verify 12, commit 5.',
            },
            hardMinutes: {
              type: 'integer',
              minimum: 1,
              maximum: MINUTES_MAX,
              description:
                'Hard timebox in whole minutes; must exceed softMinutes. Defaults by mode: investigate 10, implement 35, review/verify 20, commit 10.',
            },
          },
          required: ['task', 'childId', 'request', 'mode', 'acceptance'],
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              task: { type: 'string' },
              childId: { type: 'string' },
              displayName: { type: 'string' },
              mode: { type: 'string' },
              role: { type: 'string' },
              softMinutes: { type: 'integer' },
              hardMinutes: { type: 'integer' },
            },
            required: ['task', 'childId', 'displayName', 'mode', 'role', 'softMinutes', 'hardMinutes'],
          },
          render: (_args, value) =>
            TEXT(
              `已续做 ${value.task} 的 ${value.displayName}（${value.childId}）· ${value.mode} · 软/硬预算 ${value.softMinutes}/${value.hardMinutes} 分钟 · 完成后会收到检查点通知`,
            ),
        },
        async execute(args, exec) {
          const service = subagents(ctx)
          if (typeof service.sendMessage !== 'function') {
            throw new Error('this composition cannot send messages to continuable children')
          }
          const mode = normalizeMode(args.mode)
          const budget = resolveBudget(mode, args.softMinutes, args.hardMinutes)
          requireAcceptance(args.acceptance)
          const owner = ownerId(ctx, exec.agent)
          const cwd = workspaceOf(ctx.sessions.get(exec.agent.id))
          const doc = readTasks(cwd, owner)
          const task = findTask(doc, args.task)
          if (task === undefined) {
            const open = doc.tasks.filter((entry) => displayState(entry) !== 'done').map((entry) => entry.id)
            throw new Error(
              `no task "${args.task}" in this session${open.length > 0 ? `; open matters: ${open.join(', ')}` : '; call open_task first'}.`,
            )
          }
          if (displayState(task) === 'done') {
            throw new Error(`task ${task.id} is already done; open a new matter instead of continuing work under it.`)
          }
          const childId = String(args.childId)
          const steps = Array.isArray(task.steps) ? task.steps : []
          const matching = steps.filter((step) => String(step.childId) === childId)
          if (matching.length === 0) {
            throw new Error(`child ${childId} is not filed under task ${task.id}; continue_task only resumes a worker this matter already used.`)
          }
          const latest = matching[matching.length - 1]
          if (!TERMINAL_STEPS.has(String(latest.state))) {
            throw new Error(`child ${childId} is still running; wait for its checkpoint before starting another slice.`)
          }
          if (watchdog.get(childId) !== undefined) {
            throw new Error(`child ${childId} still has a live timebox; wait for that activation to end.`)
          }
          const role = typeof args.role === 'string' && args.role.trim().length > 0 ? args.role : String(latest.role ?? '')
          const displayName = String(latest.name || childId)
          const startedAt = Date.now()
          const runKey = newRunKey()
          delete task.needsInput
          steps.push({
            childId,
            name: displayName,
            role,
            mode,
            softMinutes: budget.softMinutes,
            hardMinutes: budget.hardMinutes,
            state: 'running',
            startedAt,
            runKey,
            watchdog: '',
          })
          task.updatedAt = startedAt
          writeTasks(cwd, owner, doc)
          const tracked = trackChild({
            childId,
            parentSessionId: exec.agent.id,
            parent: exec.agent,
            taskId: task.id,
            runKey,
            owner,
            cwd,
            mode,
            softMinutes: budget.softMinutes,
            hardMinutes: budget.hardMinutes,
            startedAt,
          })
          try {
            await service.sendMessage(
              exec.agent,
              childId,
              TEXT(buildContinuationPrompt({ ...args, role }, budget, mode, task)),
              { signal: new AbortController().signal },
            )
          } catch (error) {
            if (tracked !== undefined) {
              patchTrackedStep(tracked, {
                state: 'error',
                endedAt: Date.now(),
                summary: `续做投递失败：${error instanceof Error ? error.message : String(error)}`,
              })
            }
            watchdog.settle(childId)
            throw new Error(`continue_task could not deliver to ${childId}: ${error instanceof Error ? error.message : String(error)}`)
          }
          return {
            task: String(task.id),
            childId,
            displayName,
            mode,
            role,
            softMinutes: budget.softMinutes,
            hardMinutes: budget.hardMinutes,
          }
        },
      }),
    'session-orchestrator: continue_task',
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
          'Open a matter the user asked for and return its id (R1, R2, …). Call it once per thing the user wants done, before dispatching any step for it. A matter is not a subagent run: one matter can take several dispatches and stays open until the user says it is finished. If one request mixes things with different completion conditions, open one matter per thing. The title is human-readable: do not put the R-number in it, because the id is assigned by this tool and is shown separately; a title beginning with `R33:` or `R33：` is rejected.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            title: { type: 'string', description: 'One line: what the user wants done, in the user’s terms. Do not prefix it with the R-number; the tool assigns that separately, and rejects a title beginning with `R33:` or `R33：`.' },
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
          const title = String(args.title ?? '').trim()
          if (title.length === 0) throw new Error('`title` must not be empty.')
          if (/^R\d+\s*[:：]/i.test(title)) {
            throw new Error('`title` must be human-readable and must not start with an R-number; the tool assigns and shows the id separately.')
          }
          doc.nextId += 1
          doc.tasks.push({
            id,
            title,
            doneWhen: typeof args.doneWhen === 'string' ? args.doneWhen : '',
            state: 'open',
            createdAt: now,
            updatedAt: now,
            steps: [],
          })
          writeTasks(cwd, owner, doc)
          return { id, title, open: doc.tasks.filter((task) => task.state !== 'done').length, path: tasksFile(cwd, owner) }
        },
      }),
    'session-orchestrator: open_task',
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: LIST_TASKS,
        description:
          'Show every matter of this session grouped by where it stands: 待验收 (the last step completed and the agent proposes closure), 待你补充 (the last step completed but the agent needs user input), 进行中, 中断, 已结束. Call it before answering any question about progress, and at the start of a turn that resumes earlier work — it is the record that survives context compression.',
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
                    needsInputNote: { type: 'string' },
                    needsInputAt: { type: 'integer' },
                    steps: { type: 'integer' },
                    running: { type: 'integer' },
                    last: { type: 'string' },
                    lastState: { type: 'string' },
                    lastMode: { type: 'string' },
                    lastSoftMinutes: { type: 'integer' },
                    lastHardMinutes: { type: 'integer' },
                    lastWatchdog: { type: 'string' },
                    lastScope: { type: 'string' },
                    lastBatchId: { type: 'string' },
                    lastBatchState: { type: 'string' },
                    lastBatchCount: { type: 'integer' },
                    lastBatchCompleted: { type: 'integer' },
                    lastBatchRunning: { type: 'integer' },
                    lastBatchFailed: { type: 'integer' },
                    lastBatchMembers: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                          childId: { type: 'string' },
                          name: { type: 'string' },
                          role: { type: 'string' },
                          mode: { type: 'string' },
                          scope: { type: 'string' },
                          state: { type: 'string' },
                        },
                        required: ['childId', 'name', 'role', 'mode', 'scope', 'state'],
                      },
                    },
                    lastBatchFailures: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                          index: { type: 'integer' },
                          error: { type: 'string' },
                        },
                        required: ['index', 'error'],
                      },
                    },
                    userSaid: { type: 'string' },
                    closedBy: { type: 'string' },
                    closedFrom: { type: 'string' },
                  },
                  required: ['id', 'title', 'doneWhen', 'state', 'needsInputNote', 'needsInputAt', 'steps', 'running', 'last', 'lastState', 'lastMode', 'lastSoftMinutes', 'lastHardMinutes', 'lastWatchdog', 'lastScope', 'lastBatchId', 'lastBatchState', 'lastBatchCount', 'lastBatchCompleted', 'lastBatchRunning', 'lastBatchFailed', 'lastBatchMembers', 'lastBatchFailures', 'userSaid', 'closedBy', 'closedFrom'],
                },
              },
            },
            required: ['path', 'open', 'tasks'],
          },
          render: (_args, value) => {
            if (value.tasks.length === 0) return TEXT('本会话还没有登记过事情。')
            const label = {
              open: '进行中',
              interrupted: '中断（最后一步或最近并行批次没有正常完成，事情仍未结束）',
              'awaiting-acceptance': '待验收（最后一步已完成，但事情仍未结束）',
              'needs-input': '待你补充（最后一步已完成，需要你提供信息后继续）',
              done: '已结束',
            }
            const groups = ['awaiting-acceptance', 'needs-input', 'open', 'interrupted', 'done']
            const lines = []
            for (const state of groups) {
              const rows = value.tasks.filter((task) => task.state === state)
              if (rows.length === 0) continue
              lines.push(`${label[state]}（${rows.length}）`)
              for (const task of rows) {
                lines.push(`  ${task.id} ${task.title}${task.doneWhen ? ` · 完成条件：${task.doneWhen}` : ''}`)
                if (task.steps > 0) {
                  lines.push(
                    `     步骤 ${task.steps} 个，${task.running > 0 ? `${task.running} 个进行中` : state === 'interrupted' ? '没有正在运行的' : task.closedFrom === 'interrupted' ? '没有全部正常完成' : '最后一步正常完成'}`,
                  )
                }
                if (task.last) lines.push(`     最后一步：${task.last}`)
                if (task.lastScope) lines.push(`     本步范围：${task.lastScope}`)
                if (task.lastBatchId) {
                  const failedMembers = task.lastBatchMembers.filter((member) => member.state !== 'completed' && TERMINAL_STEPS.has(member.state))
                  const failedStarts = task.lastBatchFailures.map((failure) => `切片 ${failure.index}`)
                  const failureText = failedMembers.length + failedStarts.length > 0
                    ? ` · 失败：${[...failedMembers.map((member) => member.role || member.name || member.childId), ...failedStarts].join('、')}`
                    : ''
                  lines.push(`     并行批次：${task.lastBatchId} · ${task.lastBatchState} · 完成 ${task.lastBatchCompleted}/${task.lastBatchCount}${failureText}`)
                }
                if (task.lastSoftMinutes > 0) {
                  const modeLabel = MODE_LABELS[task.lastMode] ?? task.lastMode
                  lines.push(`     本步预算：${modeLabel ? `${modeLabel} · ` : ''}软 ${task.lastSoftMinutes} / 硬 ${task.lastHardMinutes} 分钟`)
                }
                if (task.lastWatchdog === 'soft-sent') {
                  lines.push(
                    task.running > 0
                      ? '     ⚠ 已到软预算并提醒收口，等待当前轮结束；这一步仍未完成。'
                      : '     ⚠ 这是软预算后的检查点，不等于这件事完成；先判断是否需要继续或收窄，不要直接当作交付。',
                  )
                } else if (task.lastWatchdog === 'soft-failed') {
                  lines.push('     ⚠ 软预算提醒没有送达；硬预算仍会中断，但不要把这当作已经收口。')
                } else if (task.lastWatchdog === 'hard-interrupted') {
                  lines.push('     ⚠ 已到硬预算，宿主中断了这一步；结果可能不完整，禁止当作完成。')
                } else if (task.lastWatchdog === 'hard-failed') {
                  lines.push('     ⚠ 已到硬预算，但中断请求失败；立即确认子智能体是否仍在运行，不要等它自行结束。')
                }
                if (task.userSaid) lines.push(`     用户确认：「${task.userSaid}」`)
                else if (task.closedBy === 'panel') {
                  lines.push(
                    task.closedFrom === 'interrupted'
                      ? '     用户已在任务面板点击「结束这件事」：这件事中断后，用户决定不再处理，不要重试或重新打开'
                      : '     用户已在任务面板点击「验收并结束」',
                  )
                }
                if (state === 'awaiting-acceptance') {
                  lines.push(
                    task.lastWatchdog === 'soft-sent'
                      ? '     ⚠ 未结束——这一步只是检查点；先判断继续、收窄或停止，不要自己标为完成。'
                      : '     ⚠ 未结束——最后一步已完成，等用户验收；不要自己标为完成',
                  )
                }
                if (state === 'needs-input') {
                  lines.push(
                    `     ⚠ 未结束——主智能体需要用户补充信息：${task.needsInputNote}。用户补充后用 continue_task 继续，不要当作待验收或自行标为完成。`,
                  )
                }
                if (state === 'interrupted') {
                  lines.push(
                    task.lastBatchFailed > 0
                      ? `     ⚠ 最近并行批次 ${task.lastBatchId} 有 ${task.lastBatchFailed} 个失败成员；不要被最后一名的完成状态误导，先核对失败片并决定重试、收窄或结束。`
                      : task.lastBatchState === 'incomplete'
                        ? `     ⚠ 最近并行批次 ${task.lastBatchId} 成员不齐；先核对是否漏记步骤或仍有成员在跑，不要当作整批完成。`
                        : task.lastState === 'max-tokens'
                          ? '     ⚠ 输出被上限截断（max-tokens）：这一步没有正常结束，可能只留下一部分回答，不要当作已交付。若上面已有部分输出，用 continue_task 给同一子会话一个最小续做，让它接着写完；若什么都没输出，只要求它做最小的一步（一行结论或当前进度），不要再展开分析。没有对应事情时才用 send_message。同一子会话再断一次就拆小后重派。'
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
            const latestBatch = latestBatchSummary(task)
            const last = lastStep === undefined ? '' : `${lastStep.name || lastStep.childId}${lastStep.role ? `（${lastStep.role}）` : ''} · ${lastStep.state}${lastStep.summary ? ` · ${String(lastStep.summary).replace(/\s+/g, ' ').slice(0, 200)}` : ''}`
            return {
              id: String(task.id),
              title: displayTaskTitle(task.title),
              doneWhen: String(task.doneWhen ?? ''),
              state: displayState(task),
              needsInputNote: needsInputOf(task),
              needsInputAt: task?.needsInput && Number.isFinite(task.needsInput.at) ? task.needsInput.at : 0,
              steps: steps.length,
              running,
              last,
              lastState: lastStep === undefined ? '' : String(lastStep.state),
              lastMode: lastStep === undefined ? '' : String(lastStep.mode ?? ''),
              lastSoftMinutes: lastStep !== undefined && Number.isFinite(lastStep.softMinutes) ? lastStep.softMinutes : 0,
              lastHardMinutes: lastStep !== undefined && Number.isFinite(lastStep.hardMinutes) ? lastStep.hardMinutes : 0,
              lastWatchdog: lastStep === undefined ? '' : String(lastStep.watchdog ?? ''),
              lastScope: lastStep === undefined ? '' : String(lastStep.scope ?? ''),
              lastBatchId: latestBatch?.id ?? (lastStep === undefined ? '' : String(lastStep.batchId ?? '')),
              lastBatchState: latestBatch?.state ?? '',
              lastBatchCount: latestBatch?.count ?? 0,
              lastBatchCompleted: latestBatch?.completed ?? 0,
              lastBatchRunning: latestBatch?.running ?? 0,
              lastBatchFailed: latestBatch?.failed ?? 0,
              lastBatchMembers: latestBatch?.members ?? [],
              lastBatchFailures: latestBatch?.failures ?? [],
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
          return { id: String(task.id), title: displayTaskTitle(task.title), userSaid: String(task.userSaid ?? ''), open: doc.tasks.filter((row) => row.state !== 'done').length }
        },
      }),
    'session-orchestrator: mark_task_done',
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: NEEDS_INPUT,
        description:
          'Mark that the matter cannot advance without the user. Call this only after the last step ended `completed` and you need a fact, decision or permission from the user before the next slice. It moves the matter from 待验收 to 待你补充 and records exactly what you need; it never finishes the matter. If no user input is needed, leave the default 待验收 instead of calling this.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            task: { type: 'string', description: 'The matter id, e.g. R2.' },
            note: {
              type: 'string',
              description: 'Exactly what the user must provide or decide before work can continue. Not a vague “please confirm”.',
            },
          },
          required: ['task', 'note'],
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              note: { type: 'string' },
              open: { type: 'integer' },
            },
            required: ['id', 'title', 'note', 'open'],
          },
          render: (_args, value) =>
            TEXT(`${value.id} 已标记为待你补充：${value.note}。仍未结束的事 ${value.open} 件。`),
        },
        async execute(args, exec) {
          const agent = exec.agent
          const cwd = workspaceOf(ctx.sessions.get(agent.id))
          const owner = ownerId(ctx, agent)
          const doc = readTasks(cwd, owner)
          const task = findTask(doc, args.task)
          if (task === undefined) {
            const open = doc.tasks.filter((row) => displayState(row) !== 'done').map((row) => `${row.id} ${row.title}`)
            throw new Error(`no task "${args.task}" in this session${open.length > 0 ? `; unfinished: ${open.join('; ')}` : ''}.`)
          }
          if (displayState(task) === 'done') {
            throw new Error(`task ${task.id} is already done; do not ask for more input under a finished matter.`)
          }
          const state = displayState(task)
          if (state === 'interrupted') {
            throw new Error(`task ${task.id} is interrupted: handle the failed step before asking for input.`)
          }
          if (state !== 'awaiting-acceptance' && state !== 'needs-input') {
            throw new Error(`task ${task.id} is ${state}: wait until its last step ends before marking it as needing input.`)
          }
          const note = String(args.note ?? '').trim()
          if (note.length < 2) throw new Error('`note` is required: state exactly what the user must provide or decide.')
          task.needsInput = { note, at: Date.now() }
          task.updatedAt = Date.now()
          writeTasks(cwd, owner, doc)
          return {
            id: String(task.id),
            title: displayTaskTitle(task.title),
            note,
            open: doc.tasks.filter((row) => displayState(row) !== 'done').length,
          }
        },
      }),
    'session-orchestrator: mark_task_needs_input',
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
  ctx.on('subagent/start', (info, parentArg) => {
    if (info === null || typeof info !== 'object' || typeof info.id !== 'string') return
    const parentSessionId = String(info.parentSessionId ?? parentArg?.id ?? '')
    if (parentSessionId.length === 0) return
    const childId = String(info.id)
    const parent = liveParent(parentSessionId, parentArg)
    const active = watchdog.get(childId)
    if (active !== undefined) {
      patchTrackedStep(active, { state: 'running', endedAt: undefined, summary: '', watchdog: '' })
      return
    }
    const appended = appendResumeStep(ctx, parentSessionId, childId)
    if (appended === undefined) return
    recordStep(
      ctx,
      parentSessionId,
      childId,
      { state: 'running', startedAt: appended.startedAt, endedAt: undefined, summary: '', watchdog: '' },
      appended.runKey,
    )
    trackChild({
      childId,
      parentSessionId,
      parent,
      taskId: appended.taskId,
      runKey: appended.runKey,
      owner: appended.owner,
      cwd: appended.cwd,
      mode: appended.mode,
      softMinutes: appended.softMinutes,
      hardMinutes: appended.hardMinutes,
      startedAt: appended.startedAt,
    })
  })
  ctx.on('subagent/end', (info, parent) => {
    if (info === null || typeof info !== 'object' || typeof info.id !== 'string') return
    const parentSessionId = String(info.parentSessionId ?? parent?.id ?? '')
    if (parentSessionId.length === 0) return
    const childId = String(info.id)
    const active = watchdog.get(childId)
    watchdog.settle(childId)
    if (active !== undefined) {
      patchTrackedStep(active, {
        state: String(info.stopReason ?? 'completed'),
        endedAt: Date.now(),
        summary: summarize(info.lastAssistantMessage),
      })
      return
    }
    recordStep(
      ctx,
      parentSessionId,
      childId,
      {
        state: String(info.stopReason ?? 'completed'),
        endedAt: Date.now(),
        summary: summarize(info.lastAssistantMessage),
      },
      active?.runKey,
    )
  })
}
