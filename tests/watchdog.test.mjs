import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withOutputValidation } from './output-schema.mjs'

const plugin = await import(pathToFileURL(join(process.cwd(), 'index.js')).href)
const root = mkdtempSync(join(tmpdir(), 'dsh-orchestrator-watchdog-'))
const cwd = join(root, 'workspace')
const owner = 'session-watchdog-test'
const agent = { id: owner }
const session = { id: owner, header: { cwd } }
const tools = new Map()
const cleanups = []
const listeners = {}
const messages = []
const interrupts = []
let lastActivation = null
let activationSerial = 0
let failActivations = 0
const seeds = [
  ['dormant-worker', 'agent-dormant'],
  ['orphan-worker', 'agent-orphan'],
  ['17987e02-32ad-416f-b284-dfd5cdf35ac3', 'agent-46'],
]
const catalog = new Map(seeds.map(([id, name]) => [id, { kind: 'child', id, mode: 'continuable', name, activity: 'inactive' }]))

const service = {
  rootOf(value) { return value },
  getProvider(name) { return name === 'spawn' ? { name: 'spawn' } : undefined },
  resolveMaxDepth() { return 3 },
  async listDescendants() { return [...catalog.values()].map((row) => ({ ...row })) },
  async startActivation(request) {
    if (failActivations > 0) {
      failActivations -= 1
      throw new Error('capacity full')
    }
    lastActivation = request
    activationSerial += 1
    const childId = `child-${activationSerial}`
    const name = `agent-${activationSerial}`
    catalog.set(childId, { kind: 'child', id: childId, mode: 'continuable', name, activity: 'running' })
    return { childId, name }
  },
  async sendMessage(sender, targetId, content) {
    messages.push({ sender, targetId, text: content.map((block) => block.text).join('\n') })
  },
  interrupt(targetId, authority) {
    interrupts.push({ targetId, kind: authority.kind, parent: authority.agent?.id })
  },
}
const deliverMessage = service.sendMessage

const ctx = {
  tools: {
    register(definition) {
      tools.set(definition.name, withOutputValidation(definition))
      return () => tools.delete(definition.name)
    },
    getAll() { return [] },
    restrict() { return () => {} },
  },
  get(name) {
    if (name === 'subagents') return service
    if (name === 'agents') return { get: (id) => (id === owner ? agent : undefined) }
    return undefined
  },
  sessions: { get: (id) => (id === owner ? session : undefined) },
  effect(fn) {
    const cleanup = fn()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  },
  on(name, handler) { listeners[name] = handler },
  inject(_names, fn) {
    fn({ get() { return undefined }, effect(f) { const cleanup = f(); if (typeof cleanup === 'function') cleanups.push(cleanup) } })
  },
}

const realSetTimeout = globalThis.setTimeout
const realClearTimeout = globalThis.clearTimeout
let timerSerial = 0
let timers = new Map()
globalThis.setTimeout = (fn, delay) => {
  timerSerial += 1
  const id = timerSerial
  timers.set(id, { fn, delay })
  return id
}
globalThis.clearTimeout = (id) => { timers.delete(id) }
const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}
const fire = async (id) => {
  const timer = timers.get(id)
  if (timer === undefined) throw new Error(`timer ${id} is not pending`)
  timers.delete(id)
  timer.fn()
  await flush()
}
const pendingDelays = () => [...timers.values()].map((timer) => timer.delay).sort((a, b) => a - b)

try {
  const deniedForScope = []
  plugin.apply({
    tools: {
      getAll() {
        return [{ name: 'send_message' }, { name: 'continue_task' }, { name: 'mcp__wincu__future_tool' }, { name: 'connector_future' }]
      },
      restrict(options) {
        deniedForScope.push(options.deny)
        return () => {}
      },
    },
    effect(fn) { fn() },
  }, { role: 'scope' })
  assert.equal(deniedForScope.length, 1)
  for (const denied of ['send_message', 'wait_agent', 'mcp__wincu__future_tool', 'connector_future']) {
    assert.ok(deniedForScope[0].includes(denied), `scope must deny ${denied}`)
  }
  assert.equal(deniedForScope[0].includes('continue_task'), false)

  plugin.apply(ctx, {})
  assert.deepEqual([...tools.keys()].sort(), ['continue_task', 'dispatch_parallel', 'dispatch_task', 'list_tasks', 'mark_task_done', 'mark_task_needs_input', 'open_task', 'recall_sessions', 'record_delivery', 'record_task_note', 'remember_session', 'update_brief', 'verify_step'])

  const opened = await tools.get('open_task').execute({ title: '有界调查' }, { agent })
  assert.equal(opened.id, 'R1')

  await assert.rejects(
    tools.get('dispatch_task').execute({ request: '缺模式', effort: 'low', acceptance: '完成' }, { agent }),
    /mode.*must be one of/,
  )
  await assert.rejects(
    tools.get('dispatch_task').execute({ request: '缺验收', effort: 'low', mode: 'implement' }, { agent }),
    /acceptance.*required/,
  )
  await assert.rejects(
    tools.get('dispatch_task').execute({ request: '预算倒置', effort: 'low', mode: 'implement', acceptance: '完成', softMinutes: 10, hardMinutes: 5 }, { agent }),
    /softMinutes.*less than/,
  )
  assert.equal(lastActivation, null)

  const dispatched = await tools.get('dispatch_task').execute(
    {
      task: 'R1',
      role: '调查',
      mode: 'investigate',
      effort: 'medium',
      request: '查清楚配置从哪里来',
      acceptance: '指出读取配置的函数与优先级，并给出 file:line 证据',
      constraints: '只读；不要改文件，不要启动服务',
    },
    { agent },
  )
  assert.equal(dispatched.task, 'R1')
  assert.equal(dispatched.childId, 'child-1')
  assert.equal(dispatched.mode, 'investigate')
  assert.equal(dispatched.softMinutes, 6)
  assert.equal(dispatched.hardMinutes, 10)
  const prompt = lastActivation.prompt.map((block) => block.text).join('\n')
  assert.match(prompt, /【验收】指出读取配置的函数与优先级/)
  assert.match(prompt, /时间预算：软预算 6 分钟，硬预算 10 分钟/)
  assert.match(prompt, /本轮是调查期：只读/)
  assert.match(prompt, /【检查点】若提前收口/)
  assert.doesNotMatch(prompt, /按任务描述完成，并给出可核对的证据/)

  const initialDoc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  const initialStep = initialDoc.tasks[0].steps[0]
  assert.equal(initialStep.state, 'running')
  assert.equal(initialStep.mode, 'investigate')
  assert.equal(initialStep.softMinutes, 6)
  assert.equal(initialStep.hardMinutes, 10)
  const initialDelays = pendingDelays()
  assert.equal(initialDelays.length, 2)
  assert.ok(initialDelays[0] > 350000 && initialDelays[0] <= 360000, `soft delay ${initialDelays[0]}`)
  assert.ok(initialDelays[1] > 590000 && initialDelays[1] <= 600000, `hard delay ${initialDelays[1]}`)
  const softTimer = [...timers.entries()].find(([, timer]) => timer.delay === initialDelays[0])[0]
  const hardTimer = [...timers.entries()].find(([, timer]) => timer.delay === initialDelays[1])[0]

  await fire(softTimer)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].targetId, 'child-1')
  assert.match(messages[0].text, /^\[TIMEBOX\] 软预算 6 分钟已到/)
  assert.match(messages[0].text, /【检查点】/)
  let doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks[0].steps[0].watchdog, 'soft-sent')

  await fire(hardTimer)
  assert.deepEqual(interrupts, [{ targetId: 'child-1', kind: 'ancestor', parent: owner }])
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks[0].steps[0].watchdog, 'hard-interrupted')
  assert.equal(timers.size, 0)

  listeners['subagent/end'](
    { id: 'child-1', parentSessionId: owner, stopReason: 'aborted', lastAssistantMessage: [{ type: 'text', text: '只确认了默认值。' }] },
  )
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  const endedStep = doc.tasks[0].steps[0]
  assert.equal(endedStep.state, 'aborted')
  assert.equal(endedStep.summary, '只确认了默认值。')
  assert.equal(endedStep.watchdog, 'hard-interrupted')
  const listed = await tools.get('list_tasks').execute({}, { agent })
  const report = tools.get('list_tasks').output.render({}, listed)[0].text
  assert.match(report, /本步预算：调查 · 软 6 \/ 硬 10 分钟/)
  assert.match(report, /已到硬预算，宿主中断了这一步/)
  assert.match(report, /未结束的事共 1 件/)

  const continued = await tools.get('continue_task').execute(
    {
      task: 'R1',
      childId: 'child-1',
      role: '验证',
      mode: 'verify',
      request: '验证默认值来源，不再扩大检索范围',
      acceptance: '用一条可复现命令确认默认值来源，并报告结果',
    },
    { agent },
  )
  assert.equal(continued.task, 'R1')
  assert.equal(continued.softMinutes, 12)
  assert.equal(continued.hardMinutes, 20)
  assert.equal(messages.length, 2)
  assert.match(messages[1].text, /【续做】R1 有界调查/)
  assert.match(messages[1].text, /【本轮只做】验证默认值来源/)
  assert.match(messages[1].text, /本轮是验证期：只验证/)
  assert.match(messages[1].text, /这是同一子会话的续做/)
  assert.match(messages[1].text, /时间预算：软预算 12 分钟，硬预算 20 分钟/)
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks[0].steps.length, 2)
  assert.equal(doc.tasks[0].steps[1].state, 'running')
  assert.equal(doc.tasks[0].steps[1].mode, 'verify')
  assert.equal(doc.tasks[0].steps[1].role, '验证')
  const continuedDelays = pendingDelays()
  assert.equal(continuedDelays.length, 2)
  assert.ok(continuedDelays[0] > 700000 && continuedDelays[0] <= 720000, `continued soft delay ${continuedDelays[0]}`)
  assert.ok(continuedDelays[1] > 1180000 && continuedDelays[1] <= 1200000, `continued hard delay ${continuedDelays[1]}`)
  listeners['subagent/start']({ id: 'child-1', parentSessionId: owner })
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks[0].steps.length, 2)
  assert.equal(doc.tasks[0].steps[1].state, 'running')
  assert.equal(pendingDelays().length, 2)

  await assert.rejects(
    tools.get('continue_task').execute(
      {
        task: 'R1',
        childId: 'child-1',
        mode: 'implement',
        request: '不该开始',
        acceptance: '不该开始',
      },
      { agent },
    ),
    /still running/,
  )
  assert.equal(messages.length, 2)

  listeners['subagent/end']({ id: 'child-1', parentSessionId: owner, stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '验证通过。' }] })
  assert.equal(timers.size, 0)
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks[0].steps[1].state, 'completed')
  assert.equal(doc.tasks[0].steps[1].summary, '验证通过。')
  assert.equal(doc.tasks[0].state, 'open')
  const listedAfterContinue = await tools.get('list_tasks').execute({}, { agent })
  assert.equal(listedAfterContinue.tasks[0].state, 'awaiting-acceptance')

  const markedInput = await tools.get('mark_task_needs_input').execute(
    { task: 'R1', note: '需要用户确认默认值' },
    { agent },
  )
  assert.equal(markedInput.id, 'R1')
  assert.equal(markedInput.note, '需要用户确认默认值')
  const listedNeedsInput = await tools.get('list_tasks').execute({}, { agent })
  assert.equal(listedNeedsInput.tasks[0].state, 'needs-input')
  assert.equal(listedNeedsInput.tasks[0].needsInputNote, '需要用户确认默认值')
  const needsInputReport = tools.get('list_tasks').output.render({}, listedNeedsInput)[0].text
  assert.match(needsInputReport, /待你补充/)
  assert.match(needsInputReport, /需要用户确认默认值/)

  listeners['subagent/start']({ id: 'child-1', parentSessionId: owner })
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks[0].steps.length, 3)
  assert.equal(doc.tasks[0].steps[2].state, 'running')
  assert.equal(doc.tasks[0].steps[2].mode, 'verify')
  assert.equal(doc.tasks[0].steps[2].softMinutes, 12)
  assert.equal(doc.tasks[0].steps[2].hardMinutes, 20)
  assert.equal('needsInput' in doc.tasks[0], false)
  assert.equal(pendingDelays().length, 2)
  listeners['subagent/end']({ id: 'child-1', parentSessionId: owner, stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '继续写完。' }] })
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks[0].steps[2].state, 'completed')
  assert.equal(doc.tasks[0].steps[2].summary, '继续写完。')
  assert.equal(timers.size, 0)

  service.sendMessage = async () => { throw new Error('inbox offline') }
  await assert.rejects(
    tools.get('continue_task').execute(
      {
        task: 'R1',
        childId: 'child-1',
        mode: 'verify',
        request: '投递失败的验证',
        acceptance: '不应开始',
      },
      { agent },
    ),
    /could not deliver/,
  )
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks[0].steps.length, 4)
  assert.equal(doc.tasks[0].steps[3].state, 'error')
  assert.match(doc.tasks[0].steps[3].summary, /续做投递失败：inbox offline/)
  assert.equal(timers.size, 0)
  service.sendMessage = deliverMessage

  const preferred = []
  service.interruptByParent = (childId, parentSessionId, mode) => {
    preferred.push({ childId, parentSessionId, mode })
    return { accepted: true }
  }
  const opened2 = await tools.get('open_task').execute({ title: '提交路径' }, { agent })
  const dispatched2 = await tools.get('dispatch_task').execute(
    { task: opened2.id, mode: 'commit', effort: 'low', request: '提交改动', acceptance: '提交哈希可见' },
    { agent },
  )
  assert.equal(dispatched2.childId, 'child-2')
  const hard2 = [...timers.entries()].sort((a, b) => b[1].delay - a[1].delay)[0][0]
  await fire(hard2)
  assert.deepEqual(preferred, [{ childId: 'child-2', parentSessionId: owner, mode: 'continuable' }])
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks[1].steps[0].watchdog, 'hard-interrupted')
  listeners['subagent/end']({ id: 'child-2', parentSessionId: owner, stopReason: 'aborted', lastAssistantMessage: [] })
  assert.equal(timers.size, 0)

  const adoptedTask = await tools.get('open_task').execute({ title: '接管休眠工人' }, { agent })
  assert.equal(adoptedTask.id, 'R3')
  const messagesBeforeAdoption = messages.length
  const adopted = await tools.get('continue_task').execute(
    {
      task: adoptedTask.id,
      childId: 'child-1',
      role: '独立复核',
      mode: 'verify',
      request: '复核已经完成的两轮调查',
      acceptance: '给出可核对的复核结论',
    },
    { agent },
  )
  assert.equal(adopted.task, adoptedTask.id)
  assert.equal(adopted.displayName, 'agent-1')
  assert.equal(messages.length, messagesBeforeAdoption + 1)
  assert.equal(messages.at(-1).targetId, 'child-1')
  assert.match(messages.at(-1).text, /【续做】R3 接管休眠工人/)
  assert.match(messages.at(-1).text, /【角色】独立复核/)
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  const adoptedRow = doc.tasks.find((task) => task.id === adoptedTask.id)
  assert.equal(adoptedRow.steps.length, 1)
  assert.equal(adoptedRow.steps[0].childId, 'child-1')
  assert.equal(adoptedRow.steps[0].name, 'agent-1')
  assert.equal(adoptedRow.steps[0].role, '独立复核')
  assert.equal(adoptedRow.steps[0].mode, 'verify')
  assert.equal(adoptedRow.steps[0].state, 'running')
  assert.equal(doc.tasks.find((task) => task.id === 'R1').steps.length, 4)
  assert.equal(timers.size, 2)
  await assert.rejects(
    tools.get('continue_task').execute(
      {
        task: opened2.id,
        childId: 'child-1',
        role: '重复占用',
        mode: 'verify',
        request: '不应启动',
        acceptance: '不应启动',
      },
      { agent },
    ),
    /still running under task R3/,
  )
  assert.equal(messages.length, messagesBeforeAdoption + 1)
  listeners['subagent/start']({ id: 'child-1', parentSessionId: owner })
  listeners['subagent/end']({ id: 'child-1', parentSessionId: owner, stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '复核通过。' }] })
  assert.equal(timers.size, 0)
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks.find((task) => task.id === adoptedTask.id).steps[0].state, 'completed')
  assert.equal(doc.tasks.find((task) => task.id === adoptedTask.id).steps[0].summary, '复核通过。')
  const adoptedList = await tools.get('list_tasks').execute({}, { agent })
  assert.equal(adoptedList.tasks.find((task) => task.id === adoptedTask.id).state, 'awaiting-acceptance')
  assert.equal(adoptedList.tasks.find((task) => task.id === adoptedTask.id).lastChildId, 'child-1')
  assert.match(tools.get('list_tasks').output.render({}, adoptedList)[0].text, /子会话ID：child-1/)
  assert.equal(adoptedList.unfiled.length, 0)

  const typoId = '17987e02-32ad-416f-b284-dfd5cdf35ac5'
  const realId = '17987e02-32ad-416f-b284-dfd5cdf35ac3'
  await assert.rejects(
    tools.get('continue_task').execute(
      {
        task: adoptedTask.id,
        childId: typoId,
        role: '复核',
        mode: 'review',
        request: '用错一个字符的工人 ID 不应投递',
        acceptance: '不应启动',
      },
      { agent },
    ),
    (error) => {
      assert.match(error.message, /is not a worker in this session's subagent tree/)
      assert.match(error.message, /no step or timer was recorded/)
      assert.ok(error.message.includes(realId), 'error suggests the exact existing childId')
      assert.match(error.message, /agent-46/)
      return true
    },
  )
  assert.equal(messages.length, messagesBeforeAdoption + 1)
  assert.equal(timers.size, 0)
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks.find((task) => task.id === adoptedTask.id).steps.length, 1)
  assert.equal(doc.tasks.find((task) => task.id === adoptedTask.id).steps[0].state, 'completed')

  const freshTask = await tools.get('open_task').execute({ title: '把未归档工人纳入事项' }, { agent })
  assert.equal(freshTask.id, 'R4')
  const messagesBeforeFresh = messages.length
  await assert.rejects(
    tools.get('continue_task').execute(
      {
        task: freshTask.id,
        childId: 'dormant-worker',
        mode: 'implement',
        request: '没有角色时不应接管',
        acceptance: '不应启动',
      },
      { agent },
    ),
    /role.*required/,
  )
  assert.equal(messages.length, messagesBeforeFresh)
  assert.equal(timers.size, 0)
  const fresh = await tools.get('continue_task').execute(
    {
      task: freshTask.id,
      childId: 'dormant-worker',
      role: '实现',
      mode: 'implement',
      request: '完成一个从未登记过的小片',
      acceptance: '改动可验证',
    },
    { agent },
  )
  assert.equal(fresh.displayName, 'dormant-worker')
  assert.equal(fresh.role, '实现')
  assert.equal(messages.length, messagesBeforeFresh + 1)
  assert.equal(messages.at(-1).targetId, 'dormant-worker')
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  const freshRow = doc.tasks.find((task) => task.id === freshTask.id)
  assert.equal(freshRow.steps.length, 1)
  assert.equal(freshRow.steps[0].name, 'dormant-worker')
  assert.equal(freshRow.steps[0].role, '实现')
  assert.equal(freshRow.steps[0].state, 'running')
  assert.equal(timers.size, 2)

  listeners['subagent/start']({ id: 'orphan-worker', parentSessionId: owner })
  let orphanList = await tools.get('list_tasks').execute({}, { agent })
  assert.deepEqual(orphanList.unfiled.map((entry) => [entry.childId, entry.state]), [['orphan-worker', 'running']])
  assert.match(tools.get('list_tasks').output.render({}, orphanList)[0].text, /未登记的活动[\s\S]*orphan-worker[\s\S]*运行中/)
  await assert.rejects(
    tools.get('continue_task').execute(
      {
        task: freshTask.id,
        childId: 'orphan-worker',
        role: '接管',
        mode: 'verify',
        request: '运行中不能重复派发',
        acceptance: '不应启动',
      },
      { agent },
    ),
    /unrecorded run still in progress/,
  )
  listeners['subagent/end']({ id: 'orphan-worker', parentSessionId: owner, stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '完成了，但没有归入事项。' }] })
  orphanList = await tools.get('list_tasks').execute({}, { agent })
  assert.deepEqual(orphanList.unfiled.map((entry) => [entry.childId, entry.state, entry.stopReason]), [['orphan-worker', 'ended', 'completed']])
  assert.match(tools.get('list_tasks').output.render({}, orphanList)[0].text, /未登记的活动[\s\S]*orphan-worker[\s\S]*已结束（completed）/)
  listeners['subagent/end']({ id: 'dormant-worker', parentSessionId: owner, stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '新纳入的步骤已完成。' }] })
  assert.equal(timers.size, 0)
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks.find((task) => task.id === freshTask.id).steps[0].state, 'completed')

  const opened3 = await tools.get('open_task').execute({ title: '并行修复' }, { agent })
  await assert.rejects(
    tools.get('dispatch_parallel').execute({ task: opened3.id, slices: [{ request: '一个', mode: 'implement', effort: 'low', acceptance: '完成' }] }, { agent }),
    /requires 2–4 slices/,
  )
  await assert.rejects(
    tools.get('dispatch_parallel').execute(
      {
        task: opened3.id,
        slices: [
          { request: 'A', mode: 'implement', effort: 'low', acceptance: 'A 完成' },
          { request: 'B', mode: 'implement', effort: 'low', acceptance: 'B 完成', scope: 'src/b' },
        ],
      },
      { agent },
    ),
    /scope.*required for each parallel slice/,
  )
  await assert.rejects(
    tools.get('dispatch_parallel').execute(
      {
        task: opened3.id,
        slices: [
          { request: '提交 A', mode: 'commit', effort: 'low', acceptance: '提交可见', scope: 'git:a' },
          { request: '提交 B', mode: 'commit', effort: 'low', acceptance: '提交可见', scope: 'git:b' },
        ],
      },
      { agent },
    ),
    /commit.*cannot run in a parallel batch/,
  )
  await assert.rejects(
    tools.get('dispatch_parallel').execute(
      {
        task: opened3.id,
        slices: [
          { request: 'A', mode: 'implement', effort: 'low', acceptance: 'A 完成', scope: 'src/auth' },
          { request: 'B', mode: 'implement', effort: 'low', acceptance: 'B 完成', scope: 'src/auth' },
        ],
      },
      { agent },
    ),
    /share the same scope/,
  )
  const batch = await tools.get('dispatch_parallel').execute(
    {
      task: opened3.id,
      slices: [
        { request: '实现登录', mode: 'implement', effort: 'low', acceptance: '登录用例通过', role: '实现', scope: 'src/auth/**' },
        { request: '补登录文档', mode: 'implement', effort: 'low', acceptance: '文档包含回滚步骤', role: '文档', scope: 'docs/auth.md' },
      ],
    },
    { agent },
  )
  assert.equal(batch.task, opened3.id)
  assert.equal(batch.launched.length, 2)
  assert.deepEqual(batch.failed, [])
  assert.ok(batch.batchId.startsWith('P'))
  assert.equal(batch.launched[0].childId, 'child-3')
  assert.equal(batch.launched[1].childId, 'child-4')
  assert.equal(batch.launched[0].scope, 'src/auth/**')
  assert.equal(timers.size, 4)
  const batchPrompt = lastActivation.prompt.map((block) => block.text).join('\n')
  assert.match(batchPrompt, /【并行切片】/)
  assert.match(batchPrompt, /docs\/auth\.md/)
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  const batchTask = doc.tasks.find((task) => task.id === opened3.id)
  assert.equal(batchTask.steps.length, 2)
  assert.equal(batchTask.batches.length, 1)
  assert.equal(batchTask.batches[0].id, batch.batchId)
  assert.equal(batchTask.batches[0].count, 2)
  assert.deepEqual(batchTask.batches[0].failed, [])
  assert.equal(batchTask.steps[0].batchId, batch.batchId)
  assert.equal(batchTask.steps[1].batchId, batch.batchId)
  assert.equal(batchTask.steps[1].scope, 'docs/auth.md')
  listeners['subagent/end']({ id: 'child-3', parentSessionId: owner, stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '登录完成。' }] })
  listeners['subagent/end']({ id: 'child-4', parentSessionId: owner, stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '文档完成。' }] })
  assert.equal(timers.size, 0)
  doc = JSON.parse(readFileSync(join(cwd, '.dsh-orchestrator', owner, 'tasks.json'), 'utf8'))
  assert.equal(doc.tasks.find((task) => task.id === opened3.id).steps.every((step) => step.state === 'completed'), true)
  const batchDone = await tools.get('list_tasks').execute({}, { agent })
  const batchDoneTask = batchDone.tasks.find((task) => task.id === opened3.id)
  assert.equal(batchDoneTask.state, 'awaiting-acceptance')
  assert.equal(batchDoneTask.lastBatchState, 'completed')
  assert.equal(batchDoneTask.lastBatchCompleted, 2)
  assert.equal(batchDoneTask.lastBatchFailed, 0)
  assert.equal(batchDoneTask.lastBatchMembers.length, 2)

  failActivations = 1
  const partial = await tools.get('dispatch_parallel').execute(
    {
      task: opened3.id,
      slices: [
        { request: '会失败', mode: 'implement', effort: 'low', acceptance: '不应启动', scope: 'src/fail/**' },
        { request: '仍应启动', mode: 'implement', effort: 'low', acceptance: '能完成', scope: 'src/ok/**' },
      ],
    },
    { agent },
  )
  assert.equal(partial.failed.length, 1)
  assert.deepEqual(partial.failed, [{ index: 1, error: 'capacity full' }])
  assert.equal(partial.launched.length, 1)
  assert.equal(partial.launched[0].childId, 'child-5')
  assert.equal(timers.size, 2)
  listeners['subagent/end']({ id: 'child-5', parentSessionId: owner, stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '成功的一半。' }] })
  assert.equal(timers.size, 0)
  const partialDone = await tools.get('list_tasks').execute({}, { agent })
  const partialTask = partialDone.tasks.find((task) => task.id === opened3.id)
  assert.equal(partialTask.state, 'interrupted')
  assert.equal(partialTask.lastBatchState, 'partial')
  assert.equal(partialTask.lastBatchFailed, 1)
  assert.equal(partialTask.lastBatchCompleted, 1)

  const opened4 = await tools.get('open_task').execute({ title: '批内失败不应被掩盖' }, { agent })
  const masked = await tools.get('dispatch_parallel').execute(
    {
      task: opened4.id,
      slices: [
        { request: '先失败', mode: 'implement', effort: 'low', acceptance: '失败可见', role: '失败片', scope: 'src/fail-member/**' },
        { request: '后完成', mode: 'implement', effort: 'low', acceptance: '完成可见', role: '完成片', scope: 'src/complete-member/**' },
      ],
    },
    { agent },
  )
  assert.equal(masked.launched[0].childId, 'child-6')
  assert.equal(masked.launched[1].childId, 'child-7')
  listeners['subagent/end']({ id: 'child-6', parentSessionId: owner, stopReason: 'error', lastAssistantMessage: [{ type: 'text', text: '这一片失败了。' }] })
  listeners['subagent/end']({ id: 'child-7', parentSessionId: owner, stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '这一片完成了。' }] })
  assert.equal(timers.size, 0)
  const maskedDone = await tools.get('list_tasks').execute({}, { agent })
  const maskedTask = maskedDone.tasks.find((task) => task.id === opened4.id)
  assert.equal(maskedTask.state, 'interrupted')
  assert.equal(maskedTask.lastBatchState, 'partial')
  assert.equal(maskedTask.lastBatchCompleted, 1)
  assert.equal(maskedTask.lastBatchFailed, 1)
  assert.match(tools.get('list_tasks').output.render({}, maskedDone)[0].text, /并行批次.*partial.*失败/)

  const opened5 = await tools.get('open_task').execute({ title: '全部启动失败' }, { agent })
  const seed = await tools.get('dispatch_task').execute(
    { task: opened5.id, mode: 'implement', effort: 'low', request: '先完成一片', acceptance: '完成可见', scope: 'src/seed/**' },
    { agent },
  )
  assert.equal(seed.childId, 'child-8')
  listeners['subagent/end']({ id: 'child-8', parentSessionId: owner, stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '地基完成。' }] })
  assert.equal(timers.size, 0)
  failActivations = 2
  const allFailed = await tools.get('dispatch_parallel').execute(
    {
      task: opened5.id,
      slices: [
        { request: '失败一', mode: 'implement', effort: 'low', acceptance: '不应启动', scope: 'src/none-a/**' },
        { request: '失败二', mode: 'implement', effort: 'low', acceptance: '不应启动', scope: 'src/none-b/**' },
      ],
    },
    { agent },
  )
  assert.equal(allFailed.launched.length, 0)
  assert.equal(allFailed.failed.length, 2)
  const allFailedDone = await tools.get('list_tasks').execute({}, { agent })
  const allFailedTask = allFailedDone.tasks.find((task) => task.id === opened5.id)
  assert.equal(allFailedTask.state, 'interrupted')
  assert.equal(allFailedTask.lastBatchState, 'failed')
  assert.equal(allFailedTask.lastBatchFailed, 2)
  assert.equal(allFailedTask.lastBatchMembers.length, 0)
  assert.match(tools.get('list_tasks').output.render({}, allFailedDone)[0].text, /并行批次.*failed.*失败/)

  console.log('watchdog tests passed')
} finally {
  for (const cleanup of cleanups.reverse()) {
    try { cleanup() } catch {}
  }
  globalThis.setTimeout = realSetTimeout
  globalThis.clearTimeout = realClearTimeout
  timers = new Map()
  rmSync(root, { recursive: true, force: true })
}
