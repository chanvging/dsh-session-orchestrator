import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { withOutputValidation } from './output-schema.mjs'

const plugin = await import(pathToFileURL(join(process.cwd(), 'index.js')).href)
const root = mkdtempSync(join(tmpdir(), 'dsh-orchestrator-panel-'))
const cwd = join(root, 'workspace')
const owner = 'session-panel-test'
const ledger = join(cwd, '.dsh-orchestrator', owner, 'tasks.json')
mkdirSync(join(cwd, '.dsh-orchestrator', owner), { recursive: true })

const now = Date.now()
const tasks = [
  {
    id: 'R1', title: '修复登录超时', doneWhen: '回归通过', state: 'open', createdAt: now - 90000, updatedAt: now - 1000,
    batches: [{ id: 'P1', count: 2, createdAt: now - 85000, failed: [] }],
    steps: [
      { childId: 'c1', name: 'agent-7', role: '实现', state: 'completed', batchId: 'P1', scope: 'src/auth', startedAt: now - 80000, endedAt: now - 20000, summary: '**修复完成**\n补了超时重试，复现用例已通过。' },
      { childId: 'c2', name: 'agent-8', role: '评审', state: 'completed', batchId: 'P1', scope: 'review:auth', startedAt: now - 19000, endedAt: now - 1000, summary: '复核通过，没有发现阻塞问题。证据：三条回归用例全部通过。' },
    ],
  },
  {
    id: 'R2', title: '整理发布说明', doneWhen: '', state: 'open', createdAt: now - 60000, updatedAt: now - 2000,
    steps: [
      { childId: 'c3', name: 'agent-9', role: '起草', state: 'completed', startedAt: now - 50000, endedAt: now - 10000, summary: '初稿已放入文档目录。' },
      { childId: 'c4', name: 'agent-10', role: '校对', state: 'running', startedAt: now - 5000, endedAt: 0, summary: '' },
    ],
  },
  {
    id: 'R3', title: '补写迁移指南', doneWhen: '', state: 'open', createdAt: now - 30000, updatedAt: now - 3000,
    steps: [{ childId: 'c5', name: 'agent-11', role: '撰写', state: 'max-tokens', startedAt: now - 20000, endedAt: now - 3000, summary: '已写到第三步：迁移前请先备份旧配置，然后停掉旧服务……' }],
  },
  {
    id: 'R4', title: '确认桌面端图标', doneWhen: '', state: 'open', createdAt: now - 2000, updatedAt: now - 2000, steps: [],
  },
  {
    id: 'R5', title: '补充安装截图', doneWhen: '', state: 'done', createdAt: now - 500000, updatedAt: now - 200000, closedAt: now - 200000, closedBy: 'message', userSaid: '截图可以了，这件事结束。',
    steps: [{ childId: 'c6', name: 'agent-12', role: '截图', state: 'completed', startedAt: now - 250000, endedAt: now - 200000, summary: '已补三张安装步骤截图。' }],
  },
]
writeFileSync(ledger, JSON.stringify({ version: 1, nextId: 6, tasks }, null, 2))

const tools = new Map()
const routes = []
const session = { id: owner, header: { cwd } }
let resolveActivation = null
const subagentService = {
  rootOf(agent) { return agent },
  getProvider(name) { return name === 'spawn' ? { name: 'spawn' } : undefined },
  resolveMaxDepth() { return 3 },
  startActivation() {
    return new Promise((resolve) => {
      resolveActivation = resolve
    })
  },
}
const ctx = {
  tools: { register(def) { tools.set(def.name, withOutputValidation(def)); return () => tools.delete(def.name) }, getAll() { return [] }, restrict() { return () => {} } },
  subagents: { rootOf(agent) { return agent } },
  get(name) { return name === 'subagents' ? subagentService : undefined },
  sessions: { get(id) { return id === owner ? session : undefined } },
  effect(fn) { fn() },
  on() {},
  inject(names, fn) { fn({ get(name) { return name === 'webServer' ? { register(route) { routes.push(route); return () => {} } } : undefined }, effect(f) { f() } }) },
}
plugin.apply(ctx, {})
assert.equal(routes.length, 1)
assert.equal(routes[0].path, '/dsh-session-orchestrator/api')
assert.equal(routes[0].auth, 'required')
assert.deepEqual([...tools.keys()].sort(), ['continue_task', 'dispatch_parallel', 'dispatch_task', 'list_tasks', 'mark_task_done', 'mark_task_needs_input', 'open_task', 'recall_sessions', 'record_delivery', 'record_task_note', 'remember_session', 'update_brief', 'verify_step'])

async function call(method, endpoint, options = {}) {
  const headers = Object.assign({ host: '127.0.0.1:54203' }, options.noHeader ? {} : { 'x-dsh-orchestrator-panel': '1' }, options.headers || {})
  const bodyText = options.body === undefined ? undefined : typeof options.body === 'string' ? options.body : JSON.stringify(options.body)
  let req
  if (bodyText === undefined) {
    req = { method, url: endpoint, headers }
  } else {
    req = Readable.from([Buffer.from(bodyText, 'utf8')])
    req.method = method
    req.url = endpoint
    req.headers = Object.assign(headers, { 'content-type': 'application/json' }, options.rawHeaders || {})
  }
  let status = 0
  let responseBody = ''
  const res = { writeHead(code) { status = code }, end(text) { responseBody = text || '' } }
  await routes[0].handler(req, res)
  return { status, body: responseBody ? JSON.parse(responseBody) : null }
}

const base = '/dsh-session-orchestrator/api'
assert.equal((await call('GET', `${base}/state?session=${owner}`, { noHeader: true })).status, 403)
assert.equal((await call('GET', `${base}/state?session=${owner}`, { headers: { origin: 'http://evil.example' } })).status, 403)
assert.equal((await call('POST', `${base}/state?session=${owner}`, { body: {} })).status, 405)
assert.equal((await call('GET', `${base}/unknown`)).status, 404)

const initial = await call('GET', `${base}/state?session=${owner}`, { headers: { origin: 'http://127.0.0.1:54203' } })
assert.equal(initial.status, 200)
assert.equal(initial.body.ok, true)
assert.deepEqual(initial.body.snapshot.tasks.map((task) => [task.id, task.state, task.closedBy]), [
  ['R1', 'awaiting-acceptance', ''], ['R2', 'open', ''], ['R3', 'interrupted', ''], ['R4', 'open', ''], ['R5', 'done', 'message'],
])
const snapshotR1 = initial.body.snapshot.tasks[0]
assert.equal(snapshotR1.closedFrom, '')
assert.equal(snapshotR1.batch.id, 'P1')
assert.equal(snapshotR1.batch.completed, 2)
assert.equal(snapshotR1.batch.failed, 0)
assert.equal(snapshotR1.steps.length, 2)
assert.deepEqual(Object.keys(snapshotR1.steps[0]).sort(), ['batchId', 'childId', 'endedAt', 'hardMinutes', 'mode', 'name', 'role', 'scope', 'softMinutes', 'startedAt', 'state', 'summary', 'watchdog'])
assert.equal(snapshotR1.steps[1].summary, tasks[0].steps[1].summary)
const unknownSession = await call('GET', `${base}/state?session=session-does-not-exist`)
assert.equal(unknownSession.status, 200)
assert.deepEqual(unknownSession.body.snapshot.tasks, [])
const hostile = await call('GET', `${base}/state?session=../../Windows`)
assert.equal(hostile.status, 200)
assert.deepEqual(hostile.body.snapshot.tasks, [])

const agent = { id: owner }
const listBefore = await tools.get('list_tasks').execute({}, { agent })
assert.equal(listBefore.tasks.find((task) => task.id === 'R1').closedBy, '')
assert.equal(listBefore.tasks.find((task) => task.id === 'R5').userSaid, '截图可以了，这件事结束。')
assert.match(tools.get('list_tasks').output.render({}, listBefore)[0].text, /用户确认：「截图可以了，这件事结束。」/)

const refusedAwaiting = await call('POST', `${base}/end-interrupted`, { body: { sessionId: owner, taskId: 'R1' } })
assert.equal(refusedAwaiting.status, 409)
assert.equal(refusedAwaiting.body.error.code, 'not-interrupted')
assert.equal(refusedAwaiting.body.snapshot.tasks.find((task) => task.id === 'R1').state, 'awaiting-acceptance')
assert.equal(JSON.parse(readFileSync(ledger, 'utf8')).tasks[0].state, 'open')

const completed = await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R1' }, headers: { origin: 'http://127.0.0.1:54203' } })
assert.equal(completed.status, 200)
assert.equal(completed.body.ok, true)
assert.equal(completed.body.changed, true)
const doneR1 = completed.body.snapshot.tasks.find((task) => task.id === 'R1')
assert.equal(doneR1.state, 'done')
assert.equal(doneR1.closedBy, 'panel')
assert.equal(doneR1.closedFrom, '')
assert.equal(typeof doneR1.closedAt, 'number')
assert.equal(doneR1.userSaid, '')
assert.equal(doneR1.steps.length, 2)
assert.equal(completed.body.undoUntil, doneR1.closedAt + 15000)
let onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[0].state, 'done')
assert.equal(onDisk.tasks[0].closedBy, 'panel')
assert.equal('closedFrom' in onDisk.tasks[0], false)
assert.equal('userSaid' in onDisk.tasks[0], false)
assert.equal(onDisk.tasks[1].state, 'open')
assert.equal(onDisk.tasks[2].state, 'open')
assert.equal(onDisk.tasks[3].state, 'open')

for (const [taskId, expectedState] of [['R2', 'open'], ['R3', 'interrupted'], ['R4', 'open']]) {
  const refused = await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId } })
  assert.equal(refused.status, 409)
  assert.equal(refused.body.ok, false)
  assert.equal(refused.body.error.code, 'not-awaiting')
  assert.equal(refused.body.snapshot.tasks.find((task) => task.id === taskId).state, expectedState)
  onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
  const untouched = onDisk.tasks.find((task) => task.id === taskId)
  assert.equal(untouched.state, 'open')
  assert.equal('closedBy' in untouched, false)
  assert.equal('closedAt' in untouched, false)
}

assert.equal((await call('GET', `${base}/end-interrupted`)).status, 405)
const unfinished = await call('POST', `${base}/end-interrupted`, { body: { sessionId: owner, taskId: 'R2' } })
assert.equal(unfinished.status, 409)
assert.equal(unfinished.body.error.code, 'not-interrupted')
assert.equal(unfinished.body.snapshot.tasks.find((task) => task.id === 'R2').state, 'open')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[1].state, 'open')
assert.equal('closedBy' in onDisk.tasks[1], false)
assert.equal('closedFrom' in onDisk.tasks[1], false)
const endedViaMessage = await call('POST', `${base}/end-interrupted`, { body: { sessionId: owner, taskId: 'R5' } })
assert.equal(endedViaMessage.status, 200)
assert.equal(endedViaMessage.body.changed, false)
assert.equal(endedViaMessage.body.undoUntil, 0)
assert.equal(endedViaMessage.body.snapshot.tasks.find((task) => task.id === 'R5').closedFrom, '')
assert.equal('closedFrom' in JSON.parse(readFileSync(ledger, 'utf8')).tasks[4], false)

const interruptedEnd = await call('POST', `${base}/end-interrupted`, { body: { sessionId: owner, taskId: 'R3' } })
assert.equal(interruptedEnd.status, 200)
assert.equal(interruptedEnd.body.ok, true)
assert.equal(interruptedEnd.body.changed, true)
const endedR3 = interruptedEnd.body.snapshot.tasks.find((task) => task.id === 'R3')
assert.equal(endedR3.state, 'done')
assert.equal(endedR3.closedBy, 'panel')
assert.equal(endedR3.closedFrom, 'interrupted')
assert.equal(typeof endedR3.closedAt, 'number')
assert.equal(endedR3.userSaid, '')
assert.equal(endedR3.steps[0].state, 'max-tokens')
assert.equal(endedR3.steps[0].summary, tasks[2].steps[0].summary)
assert.equal(interruptedEnd.body.undoUntil, endedR3.closedAt + 15000)
assert.ok(interruptedEnd.body.undoUntil > Date.now())
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[2].state, 'done')
assert.equal(onDisk.tasks[2].closedBy, 'panel')
assert.equal(onDisk.tasks[2].closedFrom, 'interrupted')
assert.equal(onDisk.tasks[2].closedAt, endedR3.closedAt)
assert.equal(onDisk.tasks[2].updatedAt, endedR3.closedAt)
assert.equal('userSaid' in onDisk.tasks[2], false)

const listedAfterInterruptedEnd = await tools.get('list_tasks').execute({}, { agent })
const endedRow = listedAfterInterruptedEnd.tasks.find((task) => task.id === 'R3')
assert.equal(endedRow.state, 'done')
assert.equal(endedRow.closedBy, 'panel')
assert.equal(endedRow.closedFrom, 'interrupted')
assert.equal(endedRow.userSaid, '')
assert.equal(listedAfterInterruptedEnd.tasks.some((task) => task.state === 'interrupted'), false)
const interruptedEndReport = tools.get('list_tasks').output.render({}, listedAfterInterruptedEnd)[0].text
assert.match(interruptedEndReport, /用户已在任务面板点击「结束这件事」：这件事中断后，用户决定不再处理，不要重试或重新打开/)
assert.doesNotMatch(interruptedEndReport, /^中断（/m)
assert.doesNotMatch(interruptedEndReport, /R3[^\n]*\n\s+步骤 1 个，全部完成/)

const relabelInterruptedEnd = await tools.get('mark_task_done').execute({ task: 'R3', userSaid: '模型代写的结束语' }, { agent })
assert.equal(relabelInterruptedEnd.userSaid, '')
assert.match(tools.get('mark_task_done').output.render({}, relabelInterruptedEnd)[0].text, /已由用户在任务面板确认结束，无需重复标记/)
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[2].closedBy, 'panel')
assert.equal(onDisk.tasks[2].closedFrom, 'interrupted')
assert.equal('userSaid' in onDisk.tasks[2], false)
const repeatedInterruptedEnd = await call('POST', `${base}/end-interrupted`, { body: { sessionId: owner, taskId: 'R3' } })
assert.equal(repeatedInterruptedEnd.status, 200)
assert.equal(repeatedInterruptedEnd.body.changed, false)
assert.equal(repeatedInterruptedEnd.body.undoUntil, endedR3.closedAt + 15000)
assert.equal(repeatedInterruptedEnd.body.snapshot.tasks.find((task) => task.id === 'R3').closedFrom, 'interrupted')
assert.equal(repeatedInterruptedEnd.body.snapshot.tasks.find((task) => task.id === 'R3').closedAt, endedR3.closedAt)
const completeDoesNotRewriteInterruptedEnd = await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R3' } })
assert.equal(completeDoesNotRewriteInterruptedEnd.status, 200)
assert.equal(completeDoesNotRewriteInterruptedEnd.body.changed, false)
const stillEndedAfterComplete = completeDoesNotRewriteInterruptedEnd.body.snapshot.tasks.find((task) => task.id === 'R3')
assert.equal(stillEndedAfterComplete.state, 'done')
assert.equal(stillEndedAfterComplete.closedBy, 'panel')
assert.equal(stillEndedAfterComplete.closedFrom, 'interrupted')
assert.equal(stillEndedAfterComplete.closedAt, endedR3.closedAt)
assert.equal(stillEndedAfterComplete.userSaid, '')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[2].closedBy, 'panel')
assert.equal(onDisk.tasks[2].closedFrom, 'interrupted')
assert.equal(onDisk.tasks[2].closedAt, endedR3.closedAt)
assert.equal('userSaid' in onDisk.tasks[2], false)

const undoInterruptedEnd = await call('POST', `${base}/undo`, { body: { sessionId: owner, taskId: 'R3' } })
assert.equal(undoInterruptedEnd.status, 200)
const restoredR3 = undoInterruptedEnd.body.snapshot.tasks.find((task) => task.id === 'R3')
assert.equal(restoredR3.state, 'interrupted')
assert.equal(restoredR3.closedBy, '')
assert.equal(restoredR3.closedFrom, '')
assert.equal(restoredR3.userSaid, '')
assert.equal(restoredR3.steps[0].state, 'max-tokens')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[2].state, 'open')
for (const field of ['closedBy', 'closedAt', 'closedFrom', 'userSaid']) assert.equal(field in onDisk.tasks[2], false)

const endedAfterInterruptionInChat = await tools.get('mark_task_done').execute({ task: 'R3', userSaid: '这件事不做了，结束吧' }, { agent })
assert.equal(endedAfterInterruptionInChat.userSaid, '这件事不做了，结束吧')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[2].state, 'done')
assert.equal(onDisk.tasks[2].closedBy, 'message')
assert.equal('closedFrom' in onDisk.tasks[2], false)
assert.match(tools.get('list_tasks').output.render({}, await tools.get('list_tasks').execute({}, { agent }))[0].text, /用户确认：「这件事不做了，结束吧」/)

const listedAfter = await tools.get('list_tasks').execute({}, { agent })
const row = listedAfter.tasks.find((task) => task.id === 'R1')
assert.equal(row.closedBy, 'panel')
assert.equal(row.userSaid, '')
assert.match(tools.get('list_tasks').output.render({}, listedAfter)[0].text, /用户已在任务面板点击「验收并结束」/)
const relabelAttempt = await tools.get('mark_task_done').execute({ task: 'R1', userSaid: '模型代写的结束语' }, { agent })
assert.equal(relabelAttempt.userSaid, '')
assert.match(tools.get('mark_task_done').output.render({}, relabelAttempt)[0].text, /已由用户在任务面板确认结束，无需重复标记/)
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[0].closedBy, 'panel')
assert.equal('userSaid' in onDisk.tasks[0], false)
const repeated = await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R1' } })
assert.equal(repeated.status, 200)
assert.equal(repeated.body.changed, false)
assert.equal(repeated.body.snapshot.tasks.find((task) => task.id === 'R1').closedAt, doneR1.closedAt)
assert.equal(repeated.body.undoUntil, doneR1.closedAt + 15000)
assert.ok(repeated.body.undoUntil > Date.now())

const undone = await call('POST', `${base}/undo`, { body: { sessionId: owner, taskId: 'R1' } })
assert.equal(undone.status, 200)
assert.equal(undone.body.snapshot.tasks.find((task) => task.id === 'R1').state, 'awaiting-acceptance')
assert.equal(undone.body.snapshot.tasks.find((task) => task.id === 'R1').closedBy, '')
assert.equal(undone.body.snapshot.tasks.find((task) => task.id === 'R1').closedFrom, '')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[0].state, 'open')
assert.equal('closedBy' in onDisk.tasks[0], false)
assert.equal('closedAt' in onDisk.tasks[0], false)
assert.equal('closedFrom' in onDisk.tasks[0], false)

const doneThroughMessage = await tools.get('mark_task_done').execute({ task: 'R1', userSaid: '这件事结束了' }, { agent })
assert.equal(doneThroughMessage.userSaid, '这件事结束了')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[0].closedBy, 'message')
assert.equal(onDisk.tasks[0].userSaid, '这件事结束了')
const messageUndo = await call('POST', `${base}/undo`, { body: { sessionId: owner, taskId: 'R1' } })
assert.equal(messageUndo.status, 409)
assert.equal(messageUndo.body.error.code, 'not-panel')
assert.equal(messageUndo.body.snapshot.tasks.find((task) => task.id === 'R1').state, 'done')

const redo = await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R1' } })
assert.equal(redo.status, 200)
assert.equal(redo.body.changed, false)
assert.equal(redo.body.undoUntil, 0)
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[0].userSaid, '这件事结束了')

onDisk.tasks[3].state = 'done'
onDisk.tasks[3].closedAt = Date.now() - 20000
onDisk.tasks[3].closedBy = 'panel'
writeFileSync(ledger, JSON.stringify(onDisk, null, 2))
const expired = await call('POST', `${base}/undo`, { body: { sessionId: owner, taskId: 'R4' } })
assert.equal(expired.status, 409)
assert.equal(expired.body.error.code, 'expired')
assert.equal(expired.body.snapshot.tasks.find((task) => task.id === 'R4').state, 'done')
const relabelNormalPanelEnd = await call('POST', `${base}/end-interrupted`, { body: { sessionId: owner, taskId: 'R4' } })
assert.equal(relabelNormalPanelEnd.status, 200)
assert.equal(relabelNormalPanelEnd.body.changed, false)
const normalPanelEnd = relabelNormalPanelEnd.body.snapshot.tasks.find((task) => task.id === 'R4')
assert.equal(normalPanelEnd.state, 'done')
assert.equal(normalPanelEnd.closedBy, 'panel')
assert.equal(normalPanelEnd.closedFrom, '')
assert.equal(normalPanelEnd.closedAt, onDisk.tasks[3].closedAt)
assert.equal(relabelNormalPanelEnd.body.undoUntil, normalPanelEnd.closedAt + 15000)
assert.equal('closedFrom' in JSON.parse(readFileSync(ledger, 'utf8')).tasks[3], false)

assert.equal((await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R99' } })).status, 404)
assert.equal((await call('POST', `${base}/complete`, { body: { sessionId: 'other', taskId: 'R1' } })).status, 404)
assert.equal((await call('POST', `${base}/complete`, { body: '{bad json' })).status, 400)
assert.equal((await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R2' }, headers: { origin: 'http://evil.example' } })).status, 403)
assert.equal((await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R2' }, noHeader: true })).status, 403)
assert.equal((await call('POST', `${base}/end-interrupted`, { body: { sessionId: owner, taskId: 'R99' } })).status, 404)
assert.equal((await call('POST', `${base}/end-interrupted`, { body: { sessionId: 'other', taskId: 'R3' } })).status, 404)
assert.equal((await call('POST', `${base}/end-interrupted`, { body: '{bad json' })).status, 400)
assert.equal((await call('POST', `${base}/end-interrupted`, { body: { sessionId: owner, taskId: 'R2' }, headers: { origin: 'http://evil.example' } })).status, 403)
assert.equal((await call('POST', `${base}/end-interrupted`, { body: { sessionId: owner, taskId: 'R2' }, noHeader: true })).status, 403)
assert.equal(JSON.parse(readFileSync(ledger, 'utf8')).tasks[1].state, 'open')

const openedDuringComplete = await tools.get('open_task').execute({ title: '派发期间完成' }, { agent })
assert.equal(openedDuringComplete.id, 'R6')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
onDisk.tasks.find((task) => task.id === 'R6').steps = [{ childId: 'c-ready-6', name: 'agent-ready', role: '准备', state: 'completed', startedAt: now - 2000, endedAt: now - 1000, summary: '可以先确认。' }]
writeFileSync(ledger, JSON.stringify(onDisk, null, 2))
const dispatchDuringComplete = tools.get('dispatch_task').execute({ request: '并发派发一', effort: 'low', task: 'R6', role: '实现', mode: 'implement', acceptance: '完成并发派发一' }, { agent })
assert.equal(typeof resolveActivation, 'function')
const completedDuringDispatch = await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R6' } })
assert.equal(completedDuringDispatch.status, 200)
assert.equal(completedDuringDispatch.body.changed, true)
const completedAtDuringDispatch = completedDuringDispatch.body.snapshot.tasks.find((task) => task.id === 'R6').closedAt
resolveActivation({ childId: 'child-during-complete', name: 'agent-during-complete' })
const firstDispatch = await dispatchDuringComplete
assert.equal(firstDispatch.task, 'R6')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
let concurrentTask = onDisk.tasks.find((task) => task.id === 'R6')
assert.equal(concurrentTask.state, 'done')
assert.equal(concurrentTask.closedBy, 'panel')
assert.equal(concurrentTask.closedAt, completedAtDuringDispatch)
assert.equal(concurrentTask.steps.length, 2)
assert.equal(concurrentTask.steps[0].childId, 'c-ready-6')
assert.equal(concurrentTask.steps[1].childId, 'child-during-complete')
assert.equal(concurrentTask.steps[1].state, 'running')
const snapshotAfterConcurrent = await call('GET', `${base}/state?session=${owner}`)
const snapshotR6 = snapshotAfterConcurrent.body.snapshot.tasks.find((task) => task.id === 'R6')
assert.equal(snapshotR6.state, 'done')
assert.equal(snapshotR6.closedBy, 'panel')
assert.equal(snapshotR6.steps.length, 2)
assert.equal(snapshotR6.steps[1].state, 'running')
const undoAfterConcurrent = await call('POST', `${base}/undo`, { body: { sessionId: owner, taskId: 'R6' } })
assert.equal(undoAfterConcurrent.status, 200)
const reopenedR6 = undoAfterConcurrent.body.snapshot.tasks.find((task) => task.id === 'R6')
assert.equal(reopenedR6.state, 'open')
assert.equal(reopenedR6.closedBy, '')
assert.equal(reopenedR6.steps.length, 2)
assert.equal(reopenedR6.steps[1].state, 'running')
assert.equal((await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R6' } })).status, 409)

const openedDuringUndo = await tools.get('open_task').execute({ title: '派发期间撤销' }, { agent })
assert.equal(openedDuringUndo.id, 'R7')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
onDisk.tasks.find((task) => task.id === 'R7').steps = [{ childId: 'c-ready-7', name: 'agent-ready', role: '准备', state: 'completed', startedAt: now - 2000, endedAt: now - 1000, summary: '可以先确认。' }]
writeFileSync(ledger, JSON.stringify(onDisk, null, 2))
resolveActivation = null
const dispatchDuringUndo = tools.get('dispatch_task').execute({ request: '并发派发二', effort: 'low', task: 'R7', role: '验证', mode: 'verify', acceptance: '完成并发派发二' }, { agent })
assert.equal(typeof resolveActivation, 'function')
assert.equal((await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R7' } })).status, 200)
assert.equal((await call('POST', `${base}/undo`, { body: { sessionId: owner, taskId: 'R7' } })).status, 200)
resolveActivation({ childId: 'child-during-undo', name: 'agent-during-undo' })
const secondDispatch = await dispatchDuringUndo
assert.equal(secondDispatch.task, 'R7')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
concurrentTask = onDisk.tasks.find((task) => task.id === 'R7')
assert.equal(concurrentTask.state, 'open')
assert.equal('closedBy' in concurrentTask, false)
assert.equal('closedAt' in concurrentTask, false)
assert.equal(concurrentTask.steps.length, 2)
assert.equal(concurrentTask.steps[1].childId, 'child-during-undo')
assert.equal(concurrentTask.steps[1].state, 'running')

const openedWhileInterrupted = await tools.get('open_task').execute({ title: '中断收尾时仍在启动的步骤' }, { agent })
assert.equal(openedWhileInterrupted.id, 'R8')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
onDisk.tasks.find((task) => task.id === 'R8').steps = [{ childId: 'c-truncated-8', name: 'agent-cut-off', role: '初稿', state: 'max-tokens', startedAt: now - 4000, endedAt: now - 2000, summary: '只写了一个开头。' }]
writeFileSync(ledger, JSON.stringify(onDisk, null, 2))
resolveActivation = null
const dispatchWhileEndingInterrupted = tools.get('dispatch_task').execute({ request: '收尾时启动的并发派发', effort: 'low', task: 'R8', role: '补全', mode: 'implement', acceptance: '完成收尾时启动的并发派发' }, { agent })
assert.equal(typeof resolveActivation, 'function')
const endedDuringActivation = await call('POST', `${base}/end-interrupted`, { body: { sessionId: owner, taskId: 'R8' } })
assert.equal(endedDuringActivation.status, 200)
assert.equal(endedDuringActivation.body.changed, true)
const endedR8At = endedDuringActivation.body.snapshot.tasks.find((task) => task.id === 'R8').closedAt
assert.equal(endedDuringActivation.body.snapshot.tasks.find((task) => task.id === 'R8').closedFrom, 'interrupted')
resolveActivation({ childId: 'child-during-interrupted-end', name: 'agent-during-interrupted-end' })
const lateDispatch = await dispatchWhileEndingInterrupted
assert.equal(lateDispatch.task, 'R8')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
concurrentTask = onDisk.tasks.find((task) => task.id === 'R8')
assert.equal(concurrentTask.state, 'done')
assert.equal(concurrentTask.closedBy, 'panel')
assert.equal(concurrentTask.closedFrom, 'interrupted')
assert.equal(concurrentTask.closedAt, endedR8At)
assert.ok(concurrentTask.updatedAt >= endedR8At)
assert.equal(concurrentTask.steps.length, 2)
assert.equal(concurrentTask.steps[0].state, 'max-tokens')
assert.equal(concurrentTask.steps[0].summary, '只写了一个开头。')
assert.equal(concurrentTask.steps[1].childId, 'child-during-interrupted-end')
assert.equal(concurrentTask.steps[1].state, 'running')
const snapshotAfterLateStep = (await call('GET', `${base}/state?session=${owner}`)).body.snapshot.tasks.find((task) => task.id === 'R8')
assert.equal(snapshotAfterLateStep.state, 'done')
assert.equal(snapshotAfterLateStep.closedFrom, 'interrupted')
assert.equal(snapshotAfterLateStep.closedAt, endedR8At)
assert.equal(snapshotAfterLateStep.steps.length, 2)
assert.equal(snapshotAfterLateStep.steps[1].state, 'running')
const reportWithLateStep = tools.get('list_tasks').output.render({}, await tools.get('list_tasks').execute({}, { agent }))[0].text
assert.match(reportWithLateStep, /用户已在任务面板点击「结束这件事」：这件事中断后，用户决定不再处理，不要重试或重新打开/)
assert.doesNotMatch(reportWithLateStep, /R8[^\n]*\n\s+步骤 2 个，全部完成/)
const undoAfterLateStep = await call('POST', `${base}/undo`, { body: { sessionId: owner, taskId: 'R8' } })
assert.equal(undoAfterLateStep.status, 200)
const reopenedR8 = undoAfterLateStep.body.snapshot.tasks.find((task) => task.id === 'R8')
assert.equal(reopenedR8.state, 'open')
assert.equal(reopenedR8.closedBy, '')
assert.equal(reopenedR8.closedFrom, '')
assert.equal(reopenedR8.steps.length, 2)
assert.equal(reopenedR8.steps[0].state, 'max-tokens')
assert.equal(reopenedR8.steps[1].state, 'running')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
concurrentTask = onDisk.tasks.find((task) => task.id === 'R8')
assert.equal(concurrentTask.state, 'open')
for (const field of ['closedBy', 'closedAt', 'closedFrom', 'userSaid']) assert.equal(field in concurrentTask, false)

const openedForInterruptedExpiry = await tools.get('open_task').execute({ title: '中断收尾撤销过期' }, { agent })
assert.equal(openedForInterruptedExpiry.id, 'R9')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
onDisk.tasks.find((task) => task.id === 'R9').steps = [{ childId: 'c-error-9', name: 'agent-failed', role: '验证', state: 'error', startedAt: now - 5000, endedAt: now - 3000, summary: '' }]
writeFileSync(ledger, JSON.stringify(onDisk, null, 2))
const endedR9 = await call('POST', `${base}/end-interrupted`, { body: { sessionId: owner, taskId: 'R9' } })
assert.equal(endedR9.status, 200)
assert.equal(endedR9.body.changed, true)
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
const expiredInterruptedAt = Date.now() - 15001
onDisk.tasks.find((task) => task.id === 'R9').closedAt = expiredInterruptedAt
writeFileSync(ledger, JSON.stringify(onDisk, null, 2))
const undoExpiredInterrupted = await call('POST', `${base}/undo`, { body: { sessionId: owner, taskId: 'R9' } })
assert.equal(undoExpiredInterrupted.status, 409)
assert.equal(undoExpiredInterrupted.body.error.code, 'expired')
const expiredInterrupted = undoExpiredInterrupted.body.snapshot.tasks.find((task) => task.id === 'R9')
assert.equal(expiredInterrupted.state, 'done')
assert.equal(expiredInterrupted.closedBy, 'panel')
assert.equal(expiredInterrupted.closedFrom, 'interrupted')
assert.equal(expiredInterrupted.closedAt, expiredInterruptedAt)
assert.equal(expiredInterrupted.userSaid, '')
assert.equal(expiredInterrupted.steps[0].state, 'error')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks.find((task) => task.id === 'R9').closedFrom, 'interrupted')
const repeatedExpiredInterrupted = await call('POST', `${base}/end-interrupted`, { body: { sessionId: owner, taskId: 'R9' } })
assert.equal(repeatedExpiredInterrupted.status, 200)
assert.equal(repeatedExpiredInterrupted.body.changed, false)
assert.equal(repeatedExpiredInterrupted.body.undoUntil, expiredInterruptedAt + 15000)
assert.ok(repeatedExpiredInterrupted.body.undoUntil < Date.now())
assert.equal(repeatedExpiredInterrupted.body.snapshot.tasks.find((task) => task.id === 'R9').closedFrom, 'interrupted')
const markExpiredInterrupted = await tools.get('mark_task_done').execute({ task: 'R9', userSaid: '模型不能代替用户重写来源' }, { agent })
assert.equal(markExpiredInterrupted.userSaid, '')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks.find((task) => task.id === 'R9').closedBy, 'panel')
assert.equal(onDisk.tasks.find((task) => task.id === 'R9').closedFrom, 'interrupted')
assert.equal(onDisk.tasks.find((task) => task.id === 'R9').closedAt, expiredInterruptedAt)
assert.equal('userSaid' in onDisk.tasks.find((task) => task.id === 'R9'), false)

const openedForInput = await tools.get('open_task').execute({ title: '等待用户补充信息' }, { agent })
assert.equal(openedForInput.id, 'R10')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
onDisk.tasks.find((task) => task.id === 'R10').steps = [{
  childId: 'c-input-10',
  name: 'agent-input',
  role: '确认',
  state: 'completed',
  startedAt: now - 2000,
  endedAt: now - 1000,
  summary: '需要确认使用哪个环境。',
}]
writeFileSync(ledger, JSON.stringify(onDisk, null, 2))
const markedInput = await tools.get('mark_task_needs_input').execute({ task: 'R10', note: '请确认使用测试环境还是生产环境' }, { agent })
assert.equal(markedInput.id, 'R10')
assert.equal(markedInput.note, '请确认使用测试环境还是生产环境')
const listedInput = await tools.get('list_tasks').execute({}, { agent })
const inputTask = listedInput.tasks.find((task) => task.id === 'R10')
assert.equal(inputTask.state, 'needs-input')
assert.equal(inputTask.needsInputNote, '请确认使用测试环境还是生产环境')
assert.match(tools.get('list_tasks').output.render({}, listedInput)[0].text, /待你补充/)
assert.match(tools.get('list_tasks').output.render({}, listedInput)[0].text, /请确认使用测试环境还是生产环境/)
const inputSnapshot = await call('GET', `${base}/state?session=${owner}`, { headers: { origin: 'http://127.0.0.1:54203' } })
const inputPanelTask = inputSnapshot.body.snapshot.tasks.find((task) => task.id === 'R10')
assert.equal(inputPanelTask.state, 'needs-input')
assert.equal(inputPanelTask.needsInputNote, '请确认使用测试环境还是生产环境')
const refusedInputCompletion = await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R10' } })
assert.equal(refusedInputCompletion.status, 409)
assert.equal(refusedInputCompletion.body.error.code, 'not-awaiting')
assert.equal(refusedInputCompletion.body.snapshot.tasks.find((task) => task.id === 'R10').state, 'needs-input')
const updatedInput = await tools.get('mark_task_needs_input').execute({ task: 'R10', note: '请确认目标环境，并给出部署窗口' }, { agent })
assert.equal(updatedInput.note, '请确认目标环境，并给出部署窗口')
await assert.rejects(tools.get('mark_task_needs_input').execute({ task: 'R2', note: '现在不该标记' }, { agent }), /wait until its last step ends/)
await assert.rejects(tools.get('mark_task_needs_input').execute({ task: 'R5', note: '已经结束' }, { agent }), /already done/)

await assert.rejects(
  tools.get('open_task').execute({ title: 'R99：标题里不应该有编号' }, { agent }),
  /must not start with an R-number/,
)
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks.some((task) => task.id === 'R11'), false)
assert.equal(onDisk.nextId, 11)
const openedCleanTitle = await tools.get('open_task').execute({ title: '标题里不应该有编号' }, { agent })
assert.equal(openedCleanTitle.id, 'R11')
assert.equal(openedCleanTitle.title, '标题里不应该有编号')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks.find((task) => task.id === 'R11').title, '标题里不应该有编号')
onDisk.tasks.find((task) => task.id === 'R11').title = 'R77：旧记录里的编号前缀'
writeFileSync(ledger, JSON.stringify(onDisk, null, 2))
const listedCleanTitle = await tools.get('list_tasks').execute({}, { agent })
assert.equal(listedCleanTitle.tasks.find((task) => task.id === 'R11').title, '旧记录里的编号前缀')
const snapshotCleanTitle = await call('GET', `${base}/state?session=${owner}`, { headers: { origin: 'http://127.0.0.1:54203' } })
assert.equal(snapshotCleanTitle.body.snapshot.tasks.find((task) => task.id === 'R11').title, '旧记录里的编号前缀')

/* Delivery snapshots: the browser gets a small view model, not the ledger.
   It must distinguish a current lead summary, later work that makes it stale,
   unresolved independent review, and an absent report archive. */
const deliveryClock = Date.now()
const deliveryReview = (state, label) => ({ state, label, method: 'fresh-read-only-reviewer', at: deliveryClock - 100, byRunKey: 'review-run', byChildId: 'review-child', byName: 'agent-review', reportPath: join(root, 'review-report.md'), reportHash: 'review-hash' })
const reviewedWorkStep = (id, runKey, state, label) => ({
  childId: `work-${id}`, name: `agent-${id}`, role: '实现功能', kind: 'work', mode: 'implement', state: 'completed', runKey,
  startedAt: deliveryClock - 5000, endedAt: deliveryClock - 2000, reportPath: join(root, `work-${id}-report.md`), reportHash: `hash-${id}`,
  summary: '【内部过程】详细技术自述不应出现在默认折叠的卡片上。',
  verification: deliveryReview(state, label), verifications: [deliveryReview(state, label)],
})
const deliveryFixtures = [
  {
    id: 'R20', title: '交付周报导出脚本', state: 'open', createdAt: deliveryClock - 8000, updatedAt: deliveryClock - 1000,
    steps: [
      reviewedWorkStep('20', 'work-run-20', 'passed', '通过'),
      { childId: 'review-20', name: 'agent-review-20', role: '独立复核', kind: 'verify', mode: 'verify', state: 'completed', runKey: 'review-run-20', startedAt: deliveryClock - 1900, endedAt: deliveryClock - 500, reportPath: join(root, 'review-20.md'), summary: '【复核结论】通过\n复核细节也不应默认展开。' },
    ],
  },
  {
    id: 'R21', title: '管理员路径仍有失败', state: 'open', createdAt: deliveryClock - 8000, updatedAt: deliveryClock - 1000,
    steps: [reviewedWorkStep('21', 'work-run-21', 'failed', '不通过')],
  },
  {
    id: 'R22', title: '复核证据不足', state: 'open', createdAt: deliveryClock - 8000, updatedAt: deliveryClock - 1000,
    steps: [reviewedWorkStep('22', 'work-run-22', 'inconclusive', '复核报告被截断')],
  },
  {
    id: 'R23', title: '缺少报告留档', state: 'open', createdAt: deliveryClock - 8000, updatedAt: deliveryClock - 1000,
    steps: [{ childId: 'work-23', name: 'agent-23', role: '实现', kind: 'work', mode: 'implement', state: 'completed', runKey: 'work-run-23', startedAt: deliveryClock - 5000, endedAt: deliveryClock - 2000, summary: '结论：功能可用。' }],
  },
  {
    id: 'R24', title: '只是软预算检查点', state: 'open', createdAt: deliveryClock - 8000, updatedAt: deliveryClock - 1000,
    steps: [{ childId: 'work-24', name: 'agent-24', role: '调查', kind: 'work', mode: 'investigate', state: 'completed', runKey: 'work-run-24', startedAt: deliveryClock - 5000, endedAt: deliveryClock - 2000, watchdog: 'soft-sent', reportPath: join(root, 'work-24-report.md'), summary: '检查点：已有部分发现，但还没整理完。' }],
  },
]
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
onDisk.tasks.push(...deliveryFixtures)
writeFileSync(ledger, JSON.stringify(onDisk, null, 2))
const emptyDeliverySnapshot = await call('GET', `${base}/state?session=${owner}`)
for (const id of ['R20', 'R21', 'R22', 'R23', 'R24']) {
  const row = emptyDeliverySnapshot.body.snapshot.tasks.find((task) => task.id === id)
  assert.deepEqual(row.delivery, { state: 'none', outcome: '', usage: '', caveats: '', recordedAt: 0 }, `${id} starts without inventing a lead summary`)
}
assert.equal(emptyDeliverySnapshot.body.snapshot.tasks.find((task) => task.id === 'R20').reviewState, 'passed')
assert.equal(emptyDeliverySnapshot.body.snapshot.tasks.find((task) => task.id === 'R20').reviewApplies, true)
assert.equal(emptyDeliverySnapshot.body.snapshot.tasks.find((task) => task.id === 'R20').reportMissing, false)
assert.equal(emptyDeliverySnapshot.body.snapshot.tasks.find((task) => task.id === 'R21').reviewState, 'failed')
assert.equal(emptyDeliverySnapshot.body.snapshot.tasks.find((task) => task.id === 'R22').reviewState, 'inconclusive')
assert.equal(emptyDeliverySnapshot.body.snapshot.tasks.find((task) => task.id === 'R23').reportMissing, true)
await assert.rejects(
  tools.get('record_delivery').execute({ task: 'R24', outcome: '检查点不应包装成交付' }, { agent }),
  /closed at its soft-budget checkpoint/,
)
assert.equal('delivery' in JSON.parse(readFileSync(ledger, 'utf8')).tasks.find((task) => task.id === 'R24'), false)

const scriptDelivery = await tools.get('record_delivery').execute(
  {
    task: 'R20',
    outcome: '周报导出脚本已完成；已通过独立复核的定向检查。',
    usage: 'node scripts/weekly-report.mjs --week 2026-W52 > weekly.md',
    caveats: '只验证了本次提供的样例数据，其他数据源尚未测试。',
  },
  { agent },
)
assert.equal(scriptDelivery.targetChildId, 'work-20')
const withDeliverySnapshot = await call('GET', `${base}/state?session=${owner}`)
const scriptCard = withDeliverySnapshot.body.snapshot.tasks.find((task) => task.id === 'R20')
assert.deepEqual(scriptCard.delivery, {
  state: 'current',
  outcome: '周报导出脚本已完成；已通过独立复核的定向检查。',
  usage: 'node scripts/weekly-report.mjs --week 2026-W52 > weekly.md',
  caveats: '只验证了本次提供的样例数据，其他数据源尚未测试。',
  recordedAt: scriptDelivery.recordedAt,
})
assert.equal(scriptCard.state, 'awaiting-acceptance', 'recording a user-facing summary does not accept the matter')
assert.equal(scriptCard.reviewState, 'passed')
assert.equal(scriptCard.reviewApplies, true)
assert.equal(scriptCard.reportMissing, false)
assert.deepEqual(Object.keys(scriptCard.steps[0]).sort(), ['batchId', 'childId', 'endedAt', 'hardMinutes', 'mode', 'name', 'role', 'scope', 'softMinutes', 'startedAt', 'state', 'summary', 'watchdog'], 'the panel snapshot still exposes only the original safe step fields')
assert.equal(JSON.parse(readFileSync(ledger, 'utf8')).tasks.find((task) => task.id === 'R20').state, 'open')

await tools.get('record_delivery').execute({ task: 'R21', outcome: '越权拒绝已实现，但管理员路径的回归仍失败。', caveats: '独立复核不通过，修复后才能验收。' }, { agent })
const failedReviewSnapshot = await call('GET', `${base}/state?session=${owner}`)
const failedCard = failedReviewSnapshot.body.snapshot.tasks.find((task) => task.id === 'R21')
assert.equal(failedCard.delivery.state, 'current')
assert.equal(failedCard.reviewState, 'failed')
assert.equal(failedCard.reviewApplies, true)
assert.equal(failedCard.state, 'awaiting-acceptance', 'a failed advisory review does not let the host close or reject automatically')

await tools.get('record_delivery').execute({ task: 'R23', outcome: '功能已经可以使用，但目前只有工人自述。', usage: '打开测试地址 http://127.0.0.1:4311/preview' }, { agent })
const missingReportSnapshot = await call('GET', `${base}/state?session=${owner}`)
const missingCard = missingReportSnapshot.body.snapshot.tasks.find((task) => task.id === 'R23')
assert.equal(missingCard.delivery.state, 'current')
assert.equal(missingCard.delivery.usage, '打开测试地址 http://127.0.0.1:4311/preview')
assert.equal(missingCard.reportMissing, true, 'a summary must not hide a missing self-report archive')

onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
onDisk.tasks.find((task) => task.id === 'R20').steps.push({ childId: 'work-20b', name: 'agent-20b', role: '补充兼容性', kind: 'work', mode: 'implement', state: 'running', runKey: 'work-run-20b', startedAt: deliveryClock + 1000, endedAt: 0, summary: '' })
writeFileSync(ledger, JSON.stringify(onDisk, null, 2))
const staleSnapshot = await call('GET', `${base}/state?session=${owner}`)
const staleCard = staleSnapshot.body.snapshot.tasks.find((task) => task.id === 'R20')
assert.equal(staleCard.state, 'open')
assert.equal(staleCard.delivery.state, 'stale', 'the old successful summary cannot speak for later work')
assert.match(staleCard.delivery.outcome, /周报导出脚本已完成/, 'the old text remains available for attribution')
assert.equal(staleCard.reviewState, 'passed')
assert.equal(staleCard.reviewApplies, false, 'the earlier passed review also applies only to the earlier run')
const staleHostList = await tools.get('list_tasks').execute({}, { agent })
const staleHostTask = staleHostList.tasks.find((task) => task.id === 'R20')
assert.equal(staleHostTask.deliveryState, 'stale')
assert.equal(staleHostTask.deliveryOutcome, scriptCard.delivery.outcome)
assert.match(tools.get('list_tasks').output.render({}, staleHostList)[0].text, /交付说明已过时：只针对上一次交付（实现功能 · work-20）/)

resolveActivation = null
await assert.rejects(tools.get('dispatch_task').execute({ request: '不应启动', effort: 'low', task: 'R5', mode: 'implement', acceptance: '不应启动' }, { agent }), /already done/)
assert.equal(resolveActivation, null)

rmSync(root, { recursive: true, force: true })
console.log('panel tests passed')
