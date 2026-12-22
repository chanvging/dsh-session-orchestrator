import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'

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
    steps: [
      { childId: 'c1', name: 'agent-7', role: '实现', state: 'completed', startedAt: now - 80000, endedAt: now - 20000, summary: '**修复完成**\n补了超时重试，复现用例已通过。' },
      { childId: 'c2', name: 'agent-8', role: '评审', state: 'completed', startedAt: now - 19000, endedAt: now - 1000, summary: '复核通过，没有发现阻塞问题。证据：三条回归用例全部通过。' },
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
  tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) }, getAll() { return [] }, restrict() { return () => {} } },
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
assert.deepEqual([...tools.keys()].sort(), ['dispatch_task', 'list_tasks', 'mark_task_done', 'open_task', 'recall_sessions', 'remember_session'])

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
  ['R1', 'awaiting-user', ''], ['R2', 'open', ''], ['R3', 'interrupted', ''], ['R4', 'open', ''], ['R5', 'done', 'message'],
])
const snapshotR1 = initial.body.snapshot.tasks[0]
assert.equal(snapshotR1.steps.length, 2)
assert.deepEqual(Object.keys(snapshotR1.steps[0]).sort(), ['childId', 'endedAt', 'name', 'role', 'startedAt', 'state', 'summary'])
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

const completed = await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R1' }, headers: { origin: 'http://127.0.0.1:54203' } })
assert.equal(completed.status, 200)
assert.equal(completed.body.ok, true)
assert.equal(completed.body.changed, true)
const doneR1 = completed.body.snapshot.tasks.find((task) => task.id === 'R1')
assert.equal(doneR1.state, 'done')
assert.equal(doneR1.closedBy, 'panel')
assert.equal(typeof doneR1.closedAt, 'number')
assert.equal(doneR1.userSaid, '')
assert.equal(doneR1.steps.length, 2)
assert.equal(completed.body.undoUntil, doneR1.closedAt + 15000)
let onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[0].state, 'done')
assert.equal(onDisk.tasks[0].closedBy, 'panel')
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

const listedAfter = await tools.get('list_tasks').execute({}, { agent })
const row = listedAfter.tasks.find((task) => task.id === 'R1')
assert.equal(row.closedBy, 'panel')
assert.equal(row.userSaid, '')
assert.match(tools.get('list_tasks').output.render({}, listedAfter)[0].text, /用户已在任务面板点击「完成这件事」/)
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
assert.equal(undone.body.snapshot.tasks.find((task) => task.id === 'R1').state, 'awaiting-user')
assert.equal(undone.body.snapshot.tasks.find((task) => task.id === 'R1').closedBy, '')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
assert.equal(onDisk.tasks[0].state, 'open')
assert.equal('closedBy' in onDisk.tasks[0], false)
assert.equal('closedAt' in onDisk.tasks[0], false)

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

assert.equal((await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R99' } })).status, 404)
assert.equal((await call('POST', `${base}/complete`, { body: { sessionId: 'other', taskId: 'R1' } })).status, 404)
assert.equal((await call('POST', `${base}/complete`, { body: '{bad json' })).status, 400)
assert.equal((await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R2' }, headers: { origin: 'http://evil.example' } })).status, 403)
assert.equal((await call('POST', `${base}/complete`, { body: { sessionId: owner, taskId: 'R2' }, noHeader: true })).status, 403)
assert.equal(JSON.parse(readFileSync(ledger, 'utf8')).tasks[1].state, 'open')

const openedDuringComplete = await tools.get('open_task').execute({ title: '派发期间完成' }, { agent })
assert.equal(openedDuringComplete.id, 'R6')
onDisk = JSON.parse(readFileSync(ledger, 'utf8'))
onDisk.tasks.find((task) => task.id === 'R6').steps = [{ childId: 'c-ready-6', name: 'agent-ready', role: '准备', state: 'completed', startedAt: now - 2000, endedAt: now - 1000, summary: '可以先确认。' }]
writeFileSync(ledger, JSON.stringify(onDisk, null, 2))
const dispatchDuringComplete = tools.get('dispatch_task').execute({ request: '并发派发一', effort: 'low', task: 'R6', role: '实现' }, { agent })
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
const dispatchDuringUndo = tools.get('dispatch_task').execute({ request: '并发派发二', effort: 'low', task: 'R7', role: '验证' }, { agent })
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

resolveActivation = null
await assert.rejects(tools.get('dispatch_task').execute({ request: '不应启动', effort: 'low', task: 'R5' }, { agent }), /already done/)
assert.equal(resolveActivation, null)

rmSync(root, { recursive: true, force: true })
console.log('panel tests passed')
