import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import React from 'react'
import { JSDOM } from 'jsdom'

/*
 * Render the real client bundle with React and JSDOM. The snapshot fixtures
 * mirror what panelTask sends: worker reports stay in the snapshot, but the
 * default card must show the lead's outcome and keep those details out of the
 * DOM until the reader explicitly expands the process.
 */
const BASE = Date.now()
const sessionId = 'session-ui-delivery'
const step = (index, overrides = {}) => ({
  childId: `child-${index}`,
  name: `agent-${index}`,
  role: '实现',
  mode: 'implement',
  state: 'completed',
  scope: '',
  batchId: '',
  startedAt: BASE - 10000 + index * 100,
  endedAt: BASE - 5000 + index * 100,
  softMinutes: 20,
  hardMinutes: 35,
  watchdog: '',
  summary: '',
  ...overrides,
})
const delivery = (state, outcome = '', usage = '', caveats = '') => ({
  state,
  outcome,
  usage,
  caveats,
  recordedAt: state === 'none' ? 0 : BASE,
})
const task = (id, title, state, overrides = {}) => ({
  id,
  title,
  doneWhen: '',
  state,
  needsInputNote: '',
  needsInputAt: 0,
  createdAt: BASE - 20000,
  updatedAt: BASE,
  closedAt: 0,
  closedBy: '',
  closedFrom: '',
  userSaid: '',
  delivery: delivery('none'),
  reviewState: '',
  reviewApplies: false,
  reportMissing: false,
  batch: null,
  steps: [],
  ...overrides,
})
const first = task('R1', '交付周报导出脚本', 'awaiting-acceptance', {
  doneWhen: '脚本能导出指定周的周报',
  updatedAt: BASE + 10,
  delivery: delivery(
    'current',
    '已完成周报导出脚本，可按周生成 Markdown 报表。',
    'node scripts/weekly-report.mjs --week 2026-W52 > weekly.md',
    '只验证了样例数据，其他数据源尚未测试。',
  ),
  reviewState: 'passed',
  reviewApplies: true,
  steps: [
    step(1, { role: '实现', name: 'agent-impl', summary: 'RAW_R1_WORK 实现细节，不应默认展示。' }),
    step(2, { role: '测试', name: 'agent-test', summary: 'RAW_R1_TEST 测试细节，不应默认展示。' }),
  ],
})
const running = task('R2', '为导入功能补充兼容性', 'open', {
  updatedAt: BASE + 20,
  delivery: delivery('stale', '旧结论：批量导入已完成并通过回归。', '旧地址：http://127.0.0.1:4311/import', '旧限制：仅支持 CSV。'),
  reviewState: 'passed',
  steps: [
    step(3, { role: '实现', name: 'agent-old', summary: 'RAW_R2_OLD 旧实现过程，不应默认展示。' }),
    step(4, { role: '补充兼容性', name: 'agent-running', state: 'running', endedAt: 0, startedAt: BASE + 5, summary: '' }),
  ],
})
const reviewing = task('R10', '安装包签名复核', 'open', {
  updatedAt: BASE + 21,
  delivery: delivery('current', '自动更新已实现并通过前一轮检查，等待这次额外复核结束。', 'node scripts/update.mjs --dry-run'),
  reviewState: 'passed',
  reviewApplies: true,
  steps: [
    step(30, { role: '实现', name: 'agent-update', summary: 'RAW_R10_WORK 已完成工作的原始自述。' }),
    step(31, { role: '独立复核', name: 'agent-review', kind: 'verify', state: 'running', endedAt: 0, startedAt: BASE + 6, summary: '' }),
  ],
})
const fallback = task('R3', '运行脚本的说明', 'awaiting-acceptance', {
  updatedAt: BASE + 11,
  reportMissing: true,
  steps: [step(5, { summary: '工人原始自述：请使用 Node 22 运行 scripts/report.mjs。RAW_R3_SELF_REPORT' })],
})
const failed = task('R4', '管理员权限校验', 'awaiting-acceptance', {
  updatedAt: BASE + 12,
  delivery: delivery(
    'current',
    '越权请求已被拒绝，但管理员回归用例失败，这次交付尚未满足验收。',
    '',
    '独立复核不通过：管理员路径存在失败断言。',
  ),
  reviewState: 'failed',
  reviewApplies: true,
  steps: [step(6, { summary: 'RAW_R4_WORKER 管理员路径失败的原始自述。' })],
})
const unclear = task('R5', '批量导入功能', 'awaiting-acceptance', {
  updatedAt: BASE + 13,
  delivery: delivery('current', '导入主流程已实现，但复核证据不足，尚不能确认全部边界。', '测试地址：http://127.0.0.1:4311/import'),
  reviewState: 'inconclusive',
  reviewApplies: true,
  steps: [step(7, { summary: 'RAW_R5_WORKER 导入测试原始长报告。' })],
})
const blocked = task('R6', '部署环境确认', 'needs-input', {
  updatedAt: BASE + 14,
  needsInputNote: '请确认使用测试环境还是生产环境',
  needsInputAt: BASE + 14,
  steps: [step(8, { summary: 'RAW_R6_WORKER 等待环境确认的原始回报。' })],
})
const broken = task('R7', '补写迁移指南', 'interrupted', {
  updatedAt: BASE + 15,
  reportMissing: true,
  steps: [step(9, { role: '撰写', state: 'max-tokens', summary: 'RAW_R7_WORKER 被截断的部分输出。' })],
})
const ended = task('R8', '开发预览页', 'done', {
  updatedAt: BASE + 16,
  closedAt: BASE + 100,
  closedBy: 'message',
  userSaid: '可以交付了。',
  delivery: delivery('current', '预览页已完成，可以查看三种布局。', '测试地址：http://127.0.0.1:4311/preview', '仅验证本地测试环境。'),
  reviewState: 'passed',
  reviewApplies: true,
  steps: [
    step(10, { summary: 'RAW_R8_WORKER 不应该默认展示的实现过程。' }),
    step(11, { role: '验证', summary: 'RAW_R8_VERIFY 不应该默认展示的验收细节。' }),
  ],
})
const legacyEnded = task('R9', '旧版整理文档', 'done', {
  updatedAt: BASE + 17,
  closedAt: BASE + 50,
  closedBy: 'message',
  userSaid: '旧事项结束了。',
  steps: [step(12, { summary: 'RAW_R9_LEGACY 不应默认展示的旧回报。' })],
})
const state = {
  locale: 'zh',
  snapshot: { version: 1, sessionId, generatedAt: BASE, tasks: [first, running, reviewing, fallback, failed, unclear, blocked, broken, ended, legacyEnded] },
}

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://127.0.0.1:60472/',
  pretendToBeVisual: true,
  runScripts: 'outside-only',
})
const document = dom.window.document
// ReactDOM's Node build expects browser globals at render time. Install this
// isolated JSDOM window only for the duration of the test.
globalThis.window = dom.window
globalThis.document = document
globalThis.Node = dom.window.Node
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.Event = dom.window.Event
const { createRoot } = await import('react-dom/client')
const requests = []
dom.window.fetch = async (url, options = {}) => {
  requests.push({ url: String(url), method: options.method || 'GET' })
  if ((options.method || 'GET') !== 'GET') return { ok: false, status: 500, async json() { return { ok: false } } }
  return { ok: true, status: 200, async json() { return { ok: true, snapshot: JSON.parse(JSON.stringify(state.snapshot)) } } }
}
let localeListener = null
const ctx = {
  get(name) {
    if (name === 'locale') {
      return {
        getSnapshot: () => ({ active: state.locale }),
        subscribe(listener) { localeListener = listener; return () => { if (localeListener === listener) localeListener = null } },
        register: () => () => {},
      }
    }
    if (name === 'slots') {
      return {
        inject(_slot, register) { register() },
        register(_meta, render) { ctx.render = render; return () => {} },
      }
    }
    return undefined
  },
  effect(fn) { return fn() },
}
let loaded
dom.window.__ModuleLoader__ = { load(entry) { loaded = entry } }
dom.window.eval(readFileSync(join(process.cwd(), 'client.js'), 'utf8'))
assert.equal(loaded.id, '@chanvging/dsh-session-orchestrator')
const plugin = loaded.factory((name) => {
  if (name === 'react') return React
  throw new Error(`unexpected client dependency ${name}`)
})
assert.equal(plugin.name, loaded.id)
plugin.apply(ctx)
assert.equal(typeof ctx.render, 'function')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const root = createRoot(document.getElementById('root'))
const act = React.act
const settle = async (ms = 20) => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
}
// Add a boundary space between elements so assertions see separate labels even
// though textContent itself concatenates adjacent inline nodes.
const textOf = (node) => {
  if (!node) return ''
  const parts = []
  const visit = (current) => {
    if (current.nodeType === 3) {
      parts.push(current.nodeValue)
      return
    }
    if (current.nodeType !== 1 && current.nodeType !== 11) return
    if (current.nodeType === 1 && (current.tagName === 'STYLE' || current.tagName === 'SCRIPT')) return
    for (const child of current.childNodes) visit(child)
    if (current.nodeType === 1) parts.push(' ')
  }
  visit(node)
  return parts.join('').replace(/\s+/g, ' ').trim()
}
const card = (id) => [...document.querySelectorAll('article.dso-task')].find((node) => node.getAttribute('aria-label').startsWith(`${id} `)) || null
const buttonWithText = (container, fragment) => [...container.querySelectorAll('button')].find((node) => textOf(node).includes(fragment)) || null

try {
  await act(async () => { root.render(ctx.render({ sessionId })) })
  await settle()
  assert.equal(requests[0].url, 'dsh-session-orchestrator/api/state?session=' + sessionId)
  assert.equal(document.querySelector('.dso-shell').getAttribute('data-open'), 'false')
  assert.match(textOf(document.querySelector('.dso-header')), /^交办事项 4 待验收 · 1 待补充 · 2 进行中 · 1 中断/)
  assert.equal(document.querySelectorAll('article.dso-task').length, 0, 'the whole dock, including all worker details, starts collapsed')

  // Open the dock. Awaiting cards surface their outcome first and keep process hidden.
  await act(async () => { document.querySelector('.dso-header').click() })
  assert.equal(document.querySelector('.dso-shell').getAttribute('data-open'), 'true')
  const r1 = card('R1')
  assert.ok(r1)
  assert.equal(r1.querySelector('.dso-delivery-outcome').textContent, '已完成周报导出脚本，可按周生成 Markdown 报表。')
  assert.match(textOf(r1.querySelector('.dso-delivery')), /交付说明 主智能体整理/)
  assert.match(textOf(r1.querySelector('.dso-delivery')), /用法 \/ 查看 node scripts\/weekly-report\.mjs --week 2026-W52 > weekly\.md/)
  assert.match(textOf(r1.querySelector('.dso-delivery')), /注意 只验证了样例数据，其他数据源尚未测试。/)
  assert.match(textOf(r1.querySelector('.dso-review')), /独立复核：通过 审查者的参考判断，不是宿主验证或用户验收。/)
  assert.ok(buttonWithText(r1, '验收并结束'))
  assert.equal(r1.querySelector('.dso-steps'), null)
  assert.equal(r1.querySelector('.dso-details-panel'), null)
  let toggle = r1.querySelector('.dso-details-toggle')
  assert.equal(textOf(toggle), '查看 2 个执行步骤与证据')
  assert.equal(toggle.getAttribute('aria-expanded'), 'false')
  assert.equal(toggle.getAttribute('aria-controls'), 'dso-details-R1')
  assert.doesNotMatch(textOf(document.body), /RAW_R1_(WORK|TEST)/)
  assert.doesNotMatch(textOf(document.body), /agent-impl|agent-test/)

  // Explicit expansion reveals the original worker rows and reports.
  await act(async () => { toggle.click() })
  toggle = card('R1').querySelector('.dso-details-toggle')
  assert.equal(toggle.getAttribute('aria-expanded'), 'true')
  assert.equal(textOf(toggle), '收起执行过程与证据')
  const panel = card('R1').querySelector('#dso-details-R1')
  assert.ok(panel)
  assert.equal(panel.classList.contains('dso-details-panel'), true)
  assert.equal(panel.querySelectorAll('.dso-step').length, 2)
  assert.match(textOf(panel), /实现 · agent-impl/)
  assert.match(textOf(panel), /RAW_R1_WORK 实现细节/)
  assert.match(textOf(panel), /RAW_R1_TEST 测试细节/)
  assert.equal(panel.querySelectorAll('.dso-summary.is-full').length, 1)
  assert.equal(panel.querySelectorAll('.dso-summary.is-clamped').length, 1)
  // The optional step toggle still works inside the expanded process.
  const firstStepHead = panel.querySelector('.dso-step-head.is-clickable')
  const firstSummary = panel.querySelector('.dso-summary.is-clamped')
  assert.equal(firstStepHead.getAttribute('aria-expanded'), 'false')
  await act(async () => { firstStepHead.click() })
  assert.equal(card('R1').querySelector('.dso-step-head.is-clickable').getAttribute('aria-expanded'), 'true')
  assert.equal(card('R1').querySelectorAll('.dso-summary.is-full').length, 2)
  assert.equal(firstSummary.textContent.includes('RAW_R1_WORK'), true)
  await act(async () => { card('R1').querySelector('.dso-details-toggle').click() })
  assert.equal(card('R1').querySelector('.dso-details-panel'), null, 'collapsing the process removes its node from the DOM again')
  assert.doesNotMatch(textOf(document.body), /RAW_R1_(WORK|TEST)/)

  // A stale delivery stays attributed to the previous run; later work never inherits it silently.
  const r2 = card('R2')
  assert.ok(r2.querySelector('.dso-delivery.is-stale'))
  assert.match(textOf(r2.querySelector('.dso-delivery')), /已过时的交付说明 之后又有新的工作；以下内容只针对上一次交付，不代表最新结果。 旧结论：批量导入已完成并通过回归。/)
  assert.match(textOf(r2.querySelector('.dso-delivery')), /用法 \/ 查看 旧地址：http:\/\/127\.0\.0\.1:4311\/import/)
  assert.match(textOf(r2.querySelector('.dso-progress')), /正在执行 1 项 · 1\/2 步已结束/)
  assert.equal(r2.querySelector('.dso-review'), null, 'an earlier passed review is not presented as covering the new run')
  assert.equal(r2.querySelector('.dso-details-panel'), null)
  assert.doesNotMatch(textOf(r2), /RAW_R2_OLD/)
  assert.doesNotMatch(textOf(document.body), /RAW_R2_OLD/)
  assert.equal(textOf(r2.querySelector('.dso-details-toggle')), '查看 2 个执行步骤与证据')

  // A summary recorded before an additional review stays current in storage,
  // but while the matter is open it does not look like a finished delivery.
  const r10 = card('R10')
  assert.ok(r10)
  assert.equal(r10.closest('.dso-section').getAttribute('aria-label'), '进行中')
  assert.match(textOf(r10.querySelector('.dso-progress')), /正在执行 1 项 · 1\/2 步已结束/)
  assert.equal(r10.querySelector('.dso-delivery'), null)
  assert.equal(r10.querySelector('.dso-review'), null)
  assert.equal(r10.querySelector('.dso-fallback'), null)
  assert.equal(r10.querySelector('.dso-details-panel'), null)
  assert.equal(textOf(r10.querySelector('.dso-details-toggle')), '查看 2 个执行步骤与证据')
  assert.doesNotMatch(textOf(r10), /自动更新已实现|RAW_R10_WORK|agent-update|agent-review/)

  // Legacy awaiting tasks without a lead summary show an honestly labelled, clamped fallback.
  const r3 = card('R3')
  assert.match(textOf(r3.querySelector('.dso-fallback')), /^尚未整理总体交付说明 最后一步自述（原文，不是总体结论） 工人原始自述：请使用 Node 22 运行 scripts\/report\.mjs。RAW_R3_SELF_REPORT$/)
  assert.equal(r3.querySelector('.dso-delivery'), null)
  assert.match(textOf(r3.querySelector('.dso-alert.is-warning')), /最近一步缺少报告留档，不能当作已验证。/)
  assert.equal(r3.querySelector('.dso-details-panel'), null)
  assert.doesNotMatch(textOf(r3), /agent-5/, 'the worker row itself stays collapsed even when its raw report is the fallback')

  // Unresolved independent review is visible without opening the process.
  const r4 = card('R4')
  assert.ok(r4.querySelector('.dso-alert.is-error'))
  assert.match(textOf(r4.querySelector('.dso-alert.is-error')), /独立复核：不通过 请先核对复核意见，再决定是否验收。/)
  assert.match(textOf(r4.querySelector('.dso-delivery')), /越权请求已被拒绝，但管理员回归用例失败/)
  assert.doesNotMatch(textOf(r4), /RAW_R4_WORKER/)
  assert.equal(r4.querySelector('.dso-details-panel'), null)
  const r5 = card('R5')
  assert.ok(r5.querySelector('.dso-alert.is-warning'))
  assert.match(textOf(r5.querySelector('.dso-alert.is-warning')), /独立复核：证据不足 没有形成确定结论，请核对证据后再决定是否验收。/)
  assert.match(textOf(r5.querySelector('.dso-delivery')), /测试地址：http:\/\/127\.0\.0\.1:4311\/import/)
  assert.doesNotMatch(textOf(r5), /RAW_R5_WORKER|agent-7/)
  assert.equal(r5.querySelector('.dso-details-panel'), null)

  // A blocking question is surfaced as the primary content, not behind a disclosure.
  const r6 = card('R6')
  assert.equal(r6.querySelector('.dso-blocker-note').textContent, '请确认使用测试环境还是生产环境')
  assert.match(textOf(r6.querySelector('.dso-blocker')), /需要你补充 请确认使用测试环境还是生产环境 补充后才会继续推进；这件事目前还没有待验收。/)
  assert.equal(r6.querySelector('.dso-fallback'), null, 'an unfinished blocked task must not display a worker report as a delivery')
  assert.equal(r6.querySelector('.dso-details-panel'), null)
  assert.doesNotMatch(textOf(r6), /RAW_R6_WORKER|agent-8|验收并结束/)
  assert.equal(textOf(r6.querySelector('.dso-details-toggle')), '查看 1 个执行步骤与证据')

  // Interrupted work keeps its warning and end action visible while the fragments stay folded.
  const r7 = card('R7')
  assert.match(textOf(r7.querySelector('.dso-await-hint')), /最后一步或最近并行批次没有正常完成，仍算未结束。/)
  assert.ok(buttonWithText(r7, '结束这件事'))
  assert.match(textOf(r7.querySelector('.dso-alert.is-warning')), /最近一步缺少报告留档/)
  assert.equal(r7.querySelector('.dso-delivery'), null)
  assert.equal(r7.querySelector('.dso-details-panel'), null)
  assert.doesNotMatch(textOf(r7), /RAW_R7_WORKER|agent-9/)

  // Ended matters were already behind their own collapsed group; expanding it shows summaries, not dumps.
  assert.equal(card('R8'), null)
  assert.equal(card('R9'), null)
  assert.equal(textOf(document.querySelector('.dso-done-toggle')), '展开已结束 2 件')
  await act(async () => { document.querySelector('.dso-done-toggle').click() })
  const r8 = card('R8')
  assert.ok(r8.querySelector('.dso-delivery-outcome'))
  assert.equal(r8.querySelector('.dso-delivery-outcome').textContent, '预览页已完成，可以查看三种布局。')
  assert.match(textOf(r8.querySelector('.dso-delivery')), /测试地址：http:\/\/127\.0\.0\.1:4311\/preview/)
  assert.match(textOf(r8.querySelector('.dso-provenance')), /你确认：“可以交付了。”/)
  assert.equal(r8.querySelector('.dso-details-panel'), null)
  assert.equal(textOf(r8.querySelector('.dso-details-toggle')), '查看 2 个执行步骤与证据')
  assert.doesNotMatch(textOf(r8), /RAW_R8_(WORKER|VERIFY)|agent-10|agent-11/)
  const r9 = card('R9')
  assert.equal(textOf(r9.querySelector('.dso-fallback.is-quiet')), '这件事没有记录交付说明；可展开执行过程查看原始回报。')
  assert.equal(r9.querySelector('.dso-steps'), null)
  assert.doesNotMatch(textOf(r9), /RAW_R9_LEGACY|agent-12/)
  await act(async () => { r8.querySelector('.dso-details-toggle').click() })
  assert.match(textOf(card('R8')), /RAW_R8_WORKER 不应该默认展示的实现过程。/)
  assert.match(textOf(card('R8')), /RAW_R8_VERIFY 不应该默认展示的验收细节。/)
  await act(async () => { card('R8').querySelector('.dso-details-toggle').click() })
  assert.doesNotMatch(textOf(card('R8')), /RAW_R8_(WORKER|VERIFY)/)

  // Live polling: later work turns R1's current summary stale and hides its earlier review.
  state.snapshot = {
    version: 1,
    sessionId,
    generatedAt: BASE + 500,
    tasks: state.snapshot.tasks.map((row) => row.id !== 'R1' ? row : {
      ...row,
      state: 'open',
      updatedAt: BASE + 500,
      delivery: { ...row.delivery, state: 'stale' },
      reviewApplies: false,
      steps: [...row.steps, step(20, { role: '补充兼容性', name: 'agent-20', state: 'running', endedAt: 0, startedAt: BASE + 450, summary: '' })],
    }),
  }
  await settle(1100)
  const moved = card('R1')
  assert.ok(moved)
  assert.equal(moved.closest('.dso-section').getAttribute('aria-label'), '进行中')
  assert.ok(moved.querySelector('.dso-delivery.is-stale'))
  assert.match(textOf(moved.querySelector('.dso-delivery')), /旧?之后又有新的工作；以下内容只针对上一次交付，不代表最新结果。 已完成周报导出脚本，可按周生成 Markdown 报表。/)
  assert.equal(moved.querySelector('.dso-review'), null)
  assert.match(textOf(moved.querySelector('.dso-progress')), /正在执行 1 项 · 2\/3 步已结束/)
  assert.equal(textOf(moved.querySelector('.dso-details-toggle')), '查看 3 个执行步骤与证据')
  assert.equal(moved.querySelector('.dso-details-panel'), null)
  assert.doesNotMatch(textOf(moved), /RAW_R1_(WORK|TEST)|agent-impl|agent-test|agent-20/)

  // A later, freshly recorded delivery becomes current again and replaces the stale wording.
  state.snapshot = {
    version: 1,
    sessionId,
    generatedAt: BASE + 1200,
    tasks: state.snapshot.tasks.map((row) => row.id !== 'R1' ? row : {
      ...row,
      state: 'awaiting-acceptance',
      updatedAt: BASE + 1200,
      delivery: delivery('current', '新版周报脚本已支持按周筛选，并补充了空数据提示。', 'node scripts/weekly-report.mjs --week 2026-W53 --output weekly.md', '仍只验证了本地样例。'),
      reportMissing: false,
      steps: row.steps.map((entry) => entry.state === 'running' ? { ...entry, state: 'completed', endedAt: BASE + 1150, summary: 'RAW_R1_NEW_WORKER 新工作的原始过程，仍应折叠。' } : entry),
    }),
  }
  await settle(1100)
  const refreshed = card('R1')
  assert.ok(refreshed)
  assert.equal(refreshed.closest('.dso-section').getAttribute('aria-label'), '待验收')
  assert.equal(refreshed.querySelector('.dso-delivery.is-stale'), null)
  assert.equal(refreshed.querySelector('.dso-delivery-outcome').textContent, '新版周报脚本已支持按周筛选，并补充了空数据提示。')
  assert.match(textOf(refreshed.querySelector('.dso-delivery')), /--week 2026-W53 --output weekly\.md/)
  assert.match(textOf(refreshed.querySelector('.dso-delivery')), /仍只验证了本地样例。/)
  assert.doesNotMatch(textOf(refreshed), /已完成周报导出脚本，可按周生成 Markdown 报表。|RAW_R1_NEW_WORKER|agent-20/)
  assert.equal(textOf(refreshed.querySelector('.dso-details-toggle')), '查看 3 个执行步骤与证据')
  assert.ok(buttonWithText(refreshed, '验收并结束'))

  // The same structure is translated for the English UI.
  await act(async () => {
    state.locale = 'en'
    localeListener()
  })
  assert.equal(document.querySelector('.dso-heading').textContent, 'Delegated work')
  assert.match(textOf(card('R1').querySelector('.dso-delivery')), /^Delivery summary Synthesized by the lead agent 新版周报脚本/)
  assert.match(textOf(card('R1').querySelector('.dso-delivery')), /How to use \/ view node scripts\/weekly-report\.mjs/)
  assert.match(textOf(card('R1').querySelector('.dso-delivery')), /Keep in mind 仍只验证了本地样例。/)
  assert.equal(textOf(card('R1').querySelector('.dso-details-toggle')), 'View 3 execution steps and evidence')
  assert.match(textOf(card('R2').querySelector('.dso-delivery.is-stale')), /^Outdated delivery summary More work happened afterwards\./)
  assert.match(textOf(card('R4').querySelector('.dso-alert.is-error')), /Independent review: failed Read the reviewer’s findings/)
  assert.match(textOf(card('R5').querySelector('.dso-alert.is-warning')), /Independent review: inconclusive/)
  assert.match(textOf(card('R6').querySelector('.dso-blocker')), /Your input is needed 请确认使用测试环境还是生产环境 Work can continue after you answer\./)
  assert.equal(textOf(card('R3').querySelector('.dso-fallback-title')), 'No overall delivery summary yet')
  // Full English delivery strings may wrap; the important part is that none of the labels fell back to raw key names.
  assert.doesNotMatch(textOf(document.body), /\b(?:deliveryTitle|detailsOpen|reviewFailed|needsInputTitle)\b/)

  console.log('client delivery and progressive disclosure tests passed')
} finally {
  await act(async () => { root.unmount() })
  dom.window.close()
  delete globalThis.IS_REACT_ACT_ENVIRONMENT
  delete globalThis.window
  delete globalThis.document
  delete globalThis.Node
  delete globalThis.HTMLElement
  delete globalThis.Event
}
