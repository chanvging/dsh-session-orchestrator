window.__ModuleLoader__.load({
  id: '@chanvging/dsh-session-orchestrator',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const Fragment = React.Fragment
    const { useState, useEffect, useRef, useCallback } = React

    const NS = 'dshSessionOrchestrator.panel'
    const API_BASE = 'dsh-session-orchestrator/api'
    const POLL_INTERVAL = 1000
    const UNDO_WINDOW_MS = 15000

    const STRINGS = {
      zh: {
        title: '交办事项',
        awaiting: '待验收',
        needsInput: '待补充',
        parallel: '并行',
        batchFailed: '并行批次失败：{failed}/{count}',
        batchIncomplete: '并行批次未完整：{completed}/{count}',
        running: '进行中',
        interrupted: '中断',
        ended: '已结束',
        sectionAwaiting: '待验收',
        sectionNeedsInput: '待你补充',
        sectionRunning: '进行中',
        sectionInterrupted: '中断',
        sectionDone: '已结束',
        awaitingHint: '最后一步已完成，事情仍未结束；确认可以结束，或继续补充。',
        needsInputHint: '最后一步已完成，但还需要你提供：{note}。补充后会继续执行。',
        checkpointHint: '最后一步按软预算收口，只是检查点；事情未必结束，需要继续请在会话里说明。',
        hardCheckpointHint: '最后一步触发了硬预算中断，结果可能不完整；先核对证据，再决定是否继续。',
        complete: '验收并结束',
        endInterrupted: '结束这件事',
        interruptedHint: '最后一步或最近并行批次没有正常完成，仍算未结束。',
        completing: '正在记录…',
        undo: '撤销',
        undoing: '撤销中…',
        doneToast: '已结束 {id} · {title}',
        undoneToast: '已撤销，{id} 仍待验收',
        undoneInterruptedToast: '已撤销，{id} 仍为中断',
        undoneOpenToast: '已撤销，{id} 仍算未结束',
        undoExpired: '撤销已过期，{id} 仍为已结束',
        completeFailed: '没能记录下来，请再试一次。',
        undoFailed: '撤销没有成功，请稍后再试。',
        offline: '更新暂时断开，正在重试…',
        offlineShort: '离线',
        onlineAgain: '',
        uncertain: '提交结果暂未确认，正在核对最新状态…',
        notAwaiting: '这件事现在不是待验收状态，请以最新状态为准。',
        notInterrupted: '这件事现在不是中断状态，请以最新状态为准。',
        untitled: '未命名事项',
        closedFromPanel: '你在任务面板点击了「验收并结束」',
        closedAfterInterruption: '中断后，你在任务面板点击了「结束这件事」',
        closedByUser: '你确认：“{quote}”',
        closedByMessage: '已通过会话确认结束',
        doneGroupLabel: '已结束 {n} 件',
        openGroupLabel: '展开已结束 {n} 件',
        closeGroupLabel: '收起已结束 {n} 件',
        expand: '展开交办事项',
        collapse: '收起交办事项',
        noSteps: '还没有派发步骤',
        stepFallback: '子任务',
        stepToggle: '展开或收起这一步的回报',
        stepRunning: '运行中',
        stepCompleted: '已完成',
        stepMaxTokens: '输出截断',
        stepError: '出错',
        stepAborted: '已中止',
        stepRefusal: '被拒绝',
        stepUnknown: '未完成',
        noOutput: '无输出，需要重新询问',
        runningFor: '已运行 {dur}',
        runningBudget: '已运行 {dur} · 软 {soft} / 硬 {hard} 分',
        took: '用时 {dur}',
        tookBudget: '用时 {dur} · 软 {soft} / 硬 {hard} 分',
        softCheckpoint: '软预算后收口',
        softWarned: '已提醒收口',
        softFailed: '软预算提醒未送达',
        hardInterrupted: '预算到点中断',
        hardFailed: '预算到点，中断失败',
        durUnderMin: '不足1分钟',
        durMin: '{n} 分钟',
        durHour: '{n} 小时',
        durHourMin: '{n} 小时 {m} 分钟',
        durDay: '{n} 天',
        condition: '完成条件：{text}',
      },
      en: {
        title: 'Delegated work',
        awaiting: 'to accept',
        needsInput: 'need input',
        parallel: 'parallel',
        batchFailed: 'Parallel batch failed: {failed}/{count}',
        batchIncomplete: 'Parallel batch incomplete: {completed}/{count}',
        running: 'active',
        interrupted: 'interrupted',
        ended: 'ended',
        sectionAwaiting: 'Awaiting acceptance',
        sectionNeedsInput: 'Needs your input',
        sectionRunning: 'In progress',
        sectionInterrupted: 'Interrupted',
        sectionDone: 'Ended',
        awaitingHint: 'The last step finished. The matter is still open; accept and end it, or add what is missing.',
        needsInputHint: 'The last step finished, but this matter needs your input: {note}. Work will continue after you answer.',
        checkpointHint: 'The last step closed at its soft limit as a checkpoint, not necessarily the end. Ask in the conversation if more work is needed.',
        hardCheckpointHint: 'The last step ended at its hard limit. Its result may be incomplete; check the evidence before continuing.',
        complete: 'Accept and end',
        endInterrupted: 'End this matter',
        interruptedHint: 'The last step or the latest parallel batch did not finish normally. This matter is still unfinished.',
        completing: 'Recording…',
        undo: 'Undo',
        undoing: 'Undoing…',
        doneToast: 'Ended {id} · {title}',
        undoneToast: 'Undone. {id} is awaiting acceptance again.',
        undoneInterruptedToast: 'Undone. {id} is interrupted again.',
        undoneOpenToast: 'Undone. {id} is still open.',
        undoExpired: 'The undo window has passed. {id} stays ended.',
        completeFailed: 'That was not recorded. Please try again.',
        undoFailed: 'Undo did not work. Please try again shortly.',
        offline: 'Updates paused. Reconnecting…',
        offlineShort: 'Offline',
        onlineAgain: '',
        uncertain: 'The result is not confirmed yet. Checking the latest state…',
        notAwaiting: 'This matter is not awaiting acceptance. Check the latest status before trying again.',
        notInterrupted: 'This matter is no longer interrupted. Check the latest status before trying again.',
        untitled: 'Untitled matter',
        closedFromPanel: 'You clicked “Accept and end” in the task panel',
        closedAfterInterruption: 'After the interruption, you clicked “End this matter” in the task panel',
        closedByUser: 'You confirmed: “{quote}”',
        closedByMessage: 'Ended through the conversation',
        doneGroupLabel: '{n} ended',
        openGroupLabel: 'Show {n} ended',
        closeGroupLabel: 'Hide {n} ended',
        expand: 'Expand delegated work',
        collapse: 'Collapse delegated work',
        noSteps: 'No steps dispatched yet',
        stepFallback: 'Subtask',
        stepToggle: 'Show or hide this step’s report',
        stepRunning: 'Running',
        stepCompleted: 'Done',
        stepMaxTokens: 'Output cut off',
        stepError: 'Failed',
        stepAborted: 'Stopped',
        stepRefusal: 'Declined',
        stepUnknown: 'Unfinished',
        noOutput: 'No output. Ask the agent again before continuing.',
        runningFor: 'Running for {dur}',
        runningBudget: 'Running for {dur} · soft {soft} / hard {hard} min',
        took: 'Took {dur}',
        tookBudget: 'Took {dur} · soft {soft} / hard {hard} min',
        softCheckpoint: 'checkpoint after soft limit',
        softWarned: 'wrap-up requested',
        softFailed: 'soft reminder not delivered',
        hardInterrupted: 'stopped at hard limit',
        hardFailed: 'hard stop failed',
        durUnderMin: 'under a minute',
        durMin: '{n} min',
        durHour: '{n} hr',
        durHourMin: '{n} hr {m} min',
        durDay: '{n} d',
        condition: 'Done when: {text}',
      },
    }

    function format(template, values) {
      if (!values) return template
      return template.replace(/\{(\w+)\}/g, (match, key) => (Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match))
    }

    function activeLanguage(ctx) {
      let active = ''
      try {
        const locale = ctx.get('locale')
        const snapshot = locale && typeof locale.getSnapshot === 'function' ? locale.getSnapshot() : undefined
        active = String(snapshot && (snapshot.active || snapshot.id) || '')
      } catch {}
      if (active === '') {
        try {
          active = String((typeof navigator !== 'undefined' && navigator.language) || '')
        } catch {}
      }
      return /^zh(?:[-_]|$)/i.test(active) ? 'zh' : 'en'
    }

    function translator(ctx) {
      const table = STRINGS[activeLanguage(ctx)] || STRINGS.en
      return (key, values) => format(table[key] || STRINGS.en[key] || key, values)
    }

    function duration(ms, t) {
      if (!Number.isFinite(ms) || ms < 0) return ''
      const seconds = Math.floor(ms / 1000)
      if (seconds < 60) return t('durUnderMin')
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return t('durMin', { n: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) {
        const rest = minutes % 60
        return rest === 0 ? t('durHour', { n: hours }) : t('durHourMin', { n: hours, m: rest })
      }
      return t('durDay', { n: Math.floor(hours / 24) })
    }

    function stateLabel(stepState, t) {
      switch (stepState) {
        case 'running':
          return t('stepRunning')
        case 'completed':
          return t('stepCompleted')
        case 'max-tokens':
          return t('stepMaxTokens')
        case 'error':
          return t('stepError')
        case 'aborted':
          return t('stepAborted')
        case 'refusal':
          return t('stepRefusal')
        default:
          return stepState ? t('stepUnknown') : ''
      }
    }

    function stepTiming(step, now, t) {
      const soft = Number(step.softMinutes)
      const hard = Number(step.hardMinutes)
      let text = ''
      if (step.state === 'running') {
        if (!step.startedAt) return ''
        const dur = duration(Math.max(0, now - step.startedAt), t)
        text = soft > 0 && hard > 0 ? t('runningBudget', { dur, soft, hard }) : t('runningFor', { dur })
      } else {
        if (!step.startedAt || !step.endedAt || step.endedAt < step.startedAt) return ''
        const dur = duration(step.endedAt - step.startedAt, t)
        text = soft > 0 && hard > 0 ? t('tookBudget', { dur, soft, hard }) : t('took', { dur })
      }
      const watchdog = String(step.watchdog || '')
      if (watchdog === 'soft-sent') text += ' · ' + t(step.state === 'running' ? 'softWarned' : 'softCheckpoint')
      else if (watchdog === 'soft-failed') text += ' · ' + t('softFailed')
      else if (watchdog === 'hard-interrupted') text += ' · ' + t('hardInterrupted')
      else if (watchdog === 'hard-failed') text += ' · ' + t('hardFailed')
      return text
    }

    function plainSummary(text) {
      return String(text || '')
        .replace(/\r\n/g, '\n')
        .replace(/\*\*([^*\n]+)\*\*/g, '$1')
        .replace(/^#{1,6}[ \t]+/gm, '')
        .trim()
    }

    function snapshotKey(snapshot) {
      if (!snapshot || typeof snapshot !== 'object') return ''
      const comparable = Object.assign({}, snapshot)
      delete comparable.generatedAt
      return JSON.stringify(comparable)
    }

    function Svg(props) {
      const extra = Object.assign({}, props)
      delete extra.size
      delete extra.children
      return h('svg', Object.assign({
        width: props.size || 14,
        height: props.size || 14,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
      }, extra), props.children)
    }

    function ListIcon(props) {
      return h(Svg, props,
        h('rect', { key: 'frame', x: 2.8, y: 2.1, width: 10.4, height: 11.8, rx: 2.2 }),
        h('path', { key: 'l1', d: 'M5.4 5.9h5.2M5.4 8.5h5.2M5.4 11h3.2' }),
      )
    }

    function ChevronUpIcon(props) {
      return h(Svg, props, h('path', { d: 'M3.4 10L8 5.4 12.6 10' }))
    }

    function CheckIcon(props) {
      return h(Svg, props, h('path', { d: 'M3.1 8.3l3.1 3.1 6.7-7.1' }))
    }

    function WarnIcon(props) {
      return h(Svg, props,
        h('path', { key: 'tri', d: 'M8 2.4l6.1 10.4H1.9L8 2.4z' }),
        h('path', { key: 'bang', d: 'M8 6.1v3.3' }),
        h('circle', { key: 'dot', cx: 8, cy: 11.35, r: 0.65, fill: 'currentColor', stroke: 'none' }),
      )
    }

    function CrossIcon(props) {
      return h(Svg, props,
        h('circle', { key: 'c', cx: 8, cy: 8, r: 5.9 }),
        h('path', { key: 'x', d: 'M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4' }),
      )
    }

    function HollowIcon(props) {
      return h(Svg, props, h('circle', { cx: 8, cy: 8, r: 4.6, strokeDasharray: '2.2 2.4' }))
    }

    function Spinner(props) {
      return h('span', { className: 'dso-spin' + (props && props.className ? ' ' + props.className : ''), 'aria-hidden': true })
    }

    function StepIcon(props) {
      const state = props.state
      if (state === 'completed') return h(CheckIcon, { size: 14, className: 'dso-step-icon dso-tone-ok' })
      if (state === 'running') return h('span', { className: 'dso-step-icon dso-tone-run' }, h(Spinner))
      if (state === 'max-tokens') return h(WarnIcon, { size: 14, className: 'dso-step-icon dso-tone-error' })
      if (state === 'error' || state === 'aborted' || state === 'refusal') return h(CrossIcon, { size: 14, className: 'dso-step-icon dso-tone-error' })
      return h(HollowIcon, { size: 14, className: 'dso-step-icon dso-tone-muted' })
    }

    const CSS = `
.dso-shell{box-sizing:border-box;width:calc(100% - var(--dsh-composer-side-clearance, 0px) - var(--dsh-composer-side-clearance, 0px));max-width:var(--dsh-composer-card-max-width, 100%);margin:0 auto;display:flex;flex-direction:column-reverse;overflow:hidden;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;line-height:20px;text-align:left;-webkit-font-smoothing:antialiased}
.dso-shell *,.dso-shell *::before,.dso-shell *::after{box-sizing:border-box}
.dso-header{display:flex;align-items:center;flex-wrap:wrap;gap:3px 10px;width:100%;min-height:38px;margin:0;padding:8px 13px;border:0;border-radius:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;appearance:none;-webkit-appearance:none}
.dso-shell[data-attention="true"] .dso-header{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 7%,var(--dsw-alias-bg-layer-1))}
.dso-header:hover{background:var(--dsw-alias-bg-layer-2)}
.dso-shell[data-open="true"] .dso-header{border-top:1px solid var(--dsw-alias-border-l1)}
.dso-header:focus-visible,.dso-done-toggle:focus-visible,.dso-step-head.is-clickable:focus-visible,.dso-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dso-heading{display:inline-flex;align-items:center;gap:7px;min-width:0;color:var(--dsw-alias-label-primary);font-weight:600;font-size:13px;line-height:20px;letter-spacing:.01em;white-space:nowrap}
.dso-heading-icon{flex:none;color:var(--dsw-alias-label-secondary)}
.dso-stats{display:inline-flex;align-items:center;flex-wrap:wrap;gap:2px 8px;flex:1 1 auto;min-width:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dso-stat{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.dso-stat.is-awaiting{color:var(--dsw-alias-label-primary);font-weight:600}
.dso-stat.is-needs-input{color:var(--dsw-alias-brand-primary);font-weight:600}
.dso-stat.is-running{color:var(--dsw-alias-label-primary)}
.dso-dot{display:inline-block;width:6px;height:6px;border-radius:50%;flex:none;background:currentColor}
.dso-sep{color:var(--dsw-alias-border-l2);user-select:none}
.dso-head-right{display:inline-flex;align-items:center;gap:7px;margin-left:auto;flex:none;color:var(--dsw-alias-label-secondary)}
.dso-offline-badge{display:inline-flex;align-items:center;justify-content:center;gap:3px;color:var(--dsw-alias-state-warn-primary);font-size:12px;line-height:18px;font-weight:600;white-space:nowrap}
.dso-chevron{flex:none;color:var(--dsw-alias-label-secondary);transition:transform 160ms ease}
.dso-chevron.is-open{transform:rotate(180deg)}
.dso-tone-awaiting{color:var(--dsw-alias-state-warn-primary)}
.dso-tone-input{color:var(--dsw-alias-brand-primary)}
.dso-tone-run{color:var(--dsw-alias-brand-primary)}
.dso-tone-error{color:var(--dsw-alias-state-error-primary)}
.dso-tone-ok{color:var(--dsw-alias-state-success-primary)}
.dso-tone-muted{color:var(--dsw-alias-label-secondary)}
.dso-panel{display:flex;flex-direction:column;gap:15px;max-height:min(48vh,480px);overflow-y:auto;overscroll-behavior:contain;padding:12px 13px 14px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}
.dso-section{display:flex;flex-direction:column;gap:7px;min-width:0}
.dso-section-head{display:flex;align-items:center;gap:7px;min-height:20px;padding:0 2px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;font-weight:600;letter-spacing:.02em}
.dso-section-count{font-weight:500;font-variant-numeric:tabular-nums}
.dso-task{display:flex;flex-direction:column;gap:0;min-width:0;padding:10px 12px 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:11px;background:var(--dsw-alias-bg-layer-1)}
.dso-task.is-awaiting{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 38%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 4%,var(--dsw-alias-bg-layer-1))}
.dso-task.is-needs-input{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 34%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,var(--dsw-alias-bg-layer-1))}
.dso-task.is-interrupted{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 30%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 3.5%,var(--dsw-alias-bg-layer-1))}
.dso-task-head{display:flex;align-items:flex-start;gap:8px;min-width:0}
.dso-id{flex:none;margin-top:1px;padding:0 5px;border-radius:5px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:18px;font-weight:600;letter-spacing:0}
.dso-task-title{margin:0;min-width:0;color:var(--dsw-alias-label-primary);font-size:14px;line-height:20px;font-weight:600;letter-spacing:.005em;overflow-wrap:anywhere}
.dso-condition{margin:4px 0 0 0;padding-left:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.dso-steps{display:flex;flex-direction:column;gap:1px;margin-top:7px;min-width:0}
.dso-step{min-width:0}
.dso-step-head{display:flex;align-items:center;flex-wrap:wrap;gap:2px 6px;width:100%;min-height:24px;margin:0;padding:2px 4px 2px 1px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left}
.dso-step-head.is-clickable{cursor:pointer}
.dso-step-head.is-clickable:hover{background:var(--dsw-alias-bg-layer-2)}
.dso-step-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px}
.dso-step-role{flex:none;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;font-weight:500;white-space:nowrap}
.dso-step-dot{flex:none;color:var(--dsw-alias-label-secondary);opacity:.7}
.dso-step-agent{min-width:0;flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:20px}
.dso-step-batch{flex:none;padding:0 5px;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,var(--dsw-alias-border-l1));border-radius:5px;color:var(--dsw-alias-brand-primary);font-size:11px;line-height:17px;white-space:nowrap}
.dso-batch-failure{margin-top:6px;padding:5px 8px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 7%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px}
.dso-step-status{flex:0 1 auto;min-width:0;display:inline-flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:2px 4px;margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:20px;white-space:normal;font-variant-numeric:tabular-nums}
.dso-step.is-running .dso-step-status{color:var(--dsw-alias-brand-primary)}
.dso-step.is-interrupted .dso-step-status{color:var(--dsw-alias-state-error-primary)}
.dso-step-time{color:var(--dsw-alias-label-secondary)}
.dso-step.is-interrupted .dso-step-time{color:var(--dsw-alias-state-error-primary)}
.dso-step-caret{flex:none;display:inline-flex;color:var(--dsw-alias-label-secondary);opacity:.75;transition:transform 140ms ease}
.dso-step-caret{transform:rotate(180deg)}
.dso-step-caret.is-open{transform:rotate(0deg)}
.dso-summary{margin:2px 4px 5px 22px;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.6;overflow-wrap:anywhere}
.dso-summary.is-clamped{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;white-space:pre-wrap}
.dso-summary.is-full{white-space:pre-wrap}
.dso-summary.is-partial{color:var(--dsw-alias-label-primary)}
.dso-summary.is-empty{color:var(--dsw-alias-state-error-primary)}
.dso-empty-steps{margin-top:7px;padding-left:1px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dso-provenance{display:flex;align-items:flex-start;gap:6px;margin-top:8px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.dso-provenance svg{flex:none;margin-top:2px}
.dso-actions{display:flex;align-items:center;flex-wrap:wrap;justify-content:flex-end;gap:8px 12px;margin-top:10px}
.dso-await-hint{flex:1 1 180px;min-width:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dso-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:30px;margin:0;padding:5px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:18px;font-weight:600;white-space:nowrap;cursor:pointer;appearance:none;-webkit-appearance:none;transition:background-color 120ms ease,opacity 120ms ease}
.dso-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.dso-btn:active:not(:disabled){transform:translateY(.5px)}
.dso-btn:disabled{cursor:default}
.dso-btn-primary{flex:none;border-color:var(--dsw-alias-label-primary);background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base)}
.dso-btn-primary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 86%,var(--dsw-alias-bg-base))}
.dso-btn-primary .dso-spin{border-color:var(--dsw-alias-bg-base);border-right-color:transparent}
.dso-btn-undo{min-height:26px;padding:2px 9px;border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);font-size:12px;line-height:18px;flex:none}
.dso-btn-undo:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.dso-done-toggle{display:flex;align-items:center;gap:7px;width:100%;min-height:26px;margin:0;padding:2px 2px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;font-weight:600;letter-spacing:.02em;text-align:left;cursor:pointer}
.dso-done-toggle:hover{color:var(--dsw-alias-label-primary)}
.dso-done-toggle .dso-done-caret{display:inline-flex;margin-left:auto;transition:transform 140ms ease}
.dso-done-toggle .dso-done-caret{transform:rotate(180deg)}
.dso-done-toggle .dso-done-caret.is-open{transform:rotate(0deg)}
.dso-done-list{display:flex;flex-direction:column;gap:7px;margin-top:0}
.dso-feedback{flex:none;padding:8px 10px 0}
.dso-shell[data-open="false"] .dso-feedback{padding-bottom:8px}
.dso-toast{display:flex;align-items:center;gap:8px;min-height:36px;padding:6px 8px 6px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;font-size:13px;line-height:19px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.dso-toast.is-done{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 34%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,var(--dsw-alias-bg-layer-1))}
.dso-toast.is-info{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 30%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 6%,var(--dsw-alias-bg-layer-1))}
.dso-toast.is-error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 38%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 7%,var(--dsw-alias-bg-layer-1))}
.dso-toast-icon{display:inline-flex;flex:none;margin-top:1px}
.dso-toast-text{flex:1 1 auto;min-width:0}
.dso-toast.is-error .dso-toast-text{color:var(--dsw-alias-state-error-primary)}
.dso-offline{display:flex;align-items:center;gap:6px;padding:5px 9px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 9%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dso-offline svg{flex:none;color:var(--dsw-alias-state-warn-primary)}
.dso-spin{display:inline-block;width:11px;height:11px;flex:none;border:1.6px solid currentColor;border-right-color:transparent;border-radius:50%;animation:dso-rotate 900ms linear infinite}
@keyframes dso-rotate{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.dso-spin{animation:none;border-right-color:currentColor;opacity:.65}.dso-chevron,.dso-step-caret,.dso-done-caret,.dso-btn{transition:none}}
`

    function StepRow(props) {
      const step = props.step
      const t = props.t
      const state = String(step.state || '')
      const summary = plainSummary(step.summary)
      const hasSummary = summary.length > 0
      const interruptedStep = state === 'max-tokens' || state === 'error' || state === 'aborted' || state === 'refusal'
      const isOpen = hasSummary && props.isOpen
      const timing = stepTiming(step, props.now, t)
      const status = stateLabel(state, t)
      const role = step.role || t('stepFallback')
      const agentName = step.name || t('stepFallback')
      const content = [
        h(StepIcon, { key: 'icon', state }),
        h('span', { key: 'role', className: 'dso-step-role' }, role),
        h('span', { key: 'sep', className: 'dso-step-dot', 'aria-hidden': true }, '·'),
        h('span', { key: 'agent', className: 'dso-step-agent', title: agentName }, agentName),
        step.batchId
          ? h('span', { key: 'batch', className: 'dso-step-batch', title: step.scope || '' }, t('parallel'))
          : null,
        h('span', { key: 'status', className: 'dso-step-status' },
          status ? h('span', { className: 'dso-step-state' }, status) : null,
          timing ? h('span', { className: 'dso-step-time' }, (status ? ' · ' : '') + timing) : null,
        ),
      ]
      if (hasSummary) content.push(h('span', { key: 'caret', className: 'dso-step-caret' + (isOpen ? ' is-open' : ''), 'aria-hidden': true }, h(ChevronUpIcon, { size: 12 })))
      const stepClass = 'dso-step' + (state === 'running' ? ' is-running' : '') + (interruptedStep ? ' is-interrupted' : '')
      const summaryClass = 'dso-summary' + (interruptedStep ? ' is-partial' : '') + (isOpen ? ' is-full' : ' is-clamped')
      return h('div', { className: stepClass },
        hasSummary
          ? h('button', {
              type: 'button',
              className: 'dso-step-head is-clickable',
              'aria-expanded': isOpen,
              title: t('stepToggle'),
              onClick: () => props.onToggle(props.stepKey, !isOpen),
            }, content)
          : h('div', { className: 'dso-step-head' }, content),
        hasSummary ? h('div', { className: summaryClass }, summary) : null,
        interruptedStep && !hasSummary ? h('div', { className: 'dso-summary is-empty' }, t('noOutput')) : null,
      )
    }

    function TaskCard(props) {
      const task = props.task
      const t = props.t
      const steps = Array.isArray(task.steps) ? task.steps : []
      let lastWithSummary = -1
      for (let index = steps.length - 1; index >= 0; index -= 1) {
        if (plainSummary(steps[index].summary).length > 0) {
          lastWithSummary = index
          break
        }
      }
      const awaiting = task.state === 'awaiting-acceptance' || task.state === 'awaiting-user'
      const needsInput = task.state === 'needs-input'
      const done = task.state === 'done'
      const interrupted = task.state === 'interrupted'
      const busy = props.pending !== null
      const closing = props.pending && (props.pending.kind === 'complete' || props.pending.kind === 'end-interrupted') && props.pending.id === task.id
      const endedAfterInterruption = done && task.closedBy === 'panel' && task.closedFrom === 'interrupted'
      const softCheckpoint = awaiting && steps.length > 0 && steps[steps.length - 1].watchdog === 'soft-sent'
      const hardCheckpoint = awaiting && steps.length > 0 && steps[steps.length - 1].watchdog === 'hard-interrupted'
      let provenance = ''
      if (done) {
        if (task.closedBy === 'panel') provenance = t(endedAfterInterruption ? 'closedAfterInterruption' : 'closedFromPanel')
        else if (task.userSaid) provenance = t('closedByUser', { quote: task.userSaid })
        else provenance = t('closedByMessage')
      }
      return h('article', {
        className: 'dso-task' + (awaiting ? ' is-awaiting' : '') + (needsInput ? ' is-needs-input' : '') + (interrupted ? ' is-interrupted' : ''),
        'aria-label': task.id + ' ' + task.title,
      },
        h('div', { className: 'dso-task-head' },
          h('span', { className: 'dso-id' }, task.id),
          h('h4', { className: 'dso-task-title' }, task.title || t('untitled')),
        ),
        task.doneWhen ? h('p', { className: 'dso-condition' }, t('condition', { text: task.doneWhen })) : null,
        steps.length > 0
          ? h('div', { className: 'dso-steps' }, steps.map((step, index) => {
              const stepKey = task.id + ':' + String(index) + ':' + (step.childId || '')
              const override = props.stepOverrides[stepKey]
              const open = override === undefined ? (index === lastWithSummary && steps[index].state === 'completed') : override === true
              return h(StepRow, {
                key: stepKey,
                step,
                t,
                now: props.now,
                isOpen: open,
                stepKey,
                onToggle: props.onToggleStep,
              })
            }))
          : h('div', { className: 'dso-empty-steps' }, t('noSteps')),
        task.batch && (task.batch.failed > 0 || task.batch.state === 'incomplete')
          ? h('div', { className: 'dso-batch-failure' }, t(task.batch.failed > 0 ? 'batchFailed' : 'batchIncomplete', {
              failed: task.batch.failed,
              completed: task.batch.completed,
              count: task.batch.count,
            }))
          : null,
        provenance
          ? h('div', { className: 'dso-provenance' },
              endedAfterInterruption ? h(CrossIcon, { size: 13, className: 'dso-tone-muted' }) : h(CheckIcon, { size: 13, className: 'dso-tone-ok' }),
              h('span', null, provenance),
            )
          : null,
        awaiting
          ? h('div', { className: 'dso-actions' },
              h('span', { className: 'dso-await-hint' }, t(hardCheckpoint ? 'hardCheckpointHint' : softCheckpoint ? 'checkpointHint' : 'awaitingHint')),
              h('button', {
                type: 'button',
                className: 'dso-btn dso-btn-primary',
                disabled: busy,
                'aria-busy': closing ? true : undefined,
                onClick: () => props.onComplete(task),
              }, closing ? h(Fragment, null, h(Spinner), t('completing')) : t('complete')),
            )
          : needsInput
            ? h('div', { className: 'dso-actions' },
                h('span', { className: 'dso-await-hint' }, t('needsInputHint', { note: task.needsInputNote || '…' })),
              )
          : interrupted
            ? h('div', { className: 'dso-actions' },
                h('span', { className: 'dso-await-hint' }, t('interruptedHint')),
                h('button', {
                  type: 'button',
                  className: 'dso-btn',
                  disabled: busy,
                  'aria-busy': closing ? true : undefined,
                  onClick: () => props.onEndInterrupted(task),
                }, closing ? h(Fragment, null, h(Spinner), t('completing')) : t('endInterrupted')),
              )
          : null,
      )
    }

    function TaskDock(props) {
      const ctx = props.ctx
      const sessionId = props.sessionId
      const [snapshot, setSnapshot] = useState(null)
      const [expanded, setExpanded] = useState(false)
      const [doneOpen, setDoneOpen] = useState(false)
      const [stepOverrides, setStepOverrides] = useState({})
      const [pending, setPending] = useState(null)
      const [toast, setToast] = useState(null)
      const [offline, setOffline] = useState(false)
      const [now, setNow] = useState(() => Date.now())
      const [, setLocaleTick] = useState(0)
      const lastRawRef = useRef('')
      const toastTimerRef = useRef(null)
      const toastSeqRef = useRef(0)
      const busyRef = useRef(null)
      const sessionRef = useRef(sessionId)
      const headerRef = useRef(null)
      const undoRef = useRef(null)
      const focusRequestRef = useRef('')
      sessionRef.current = sessionId
      const t = translator(ctx)

      useEffect(() => {
        try {
          const locale = ctx.get('locale')
          if (!locale || typeof locale.subscribe !== 'function') return undefined
          return locale.subscribe(() => setLocaleTick((value) => value + 1))
        } catch {
          return undefined
        }
      }, [ctx])

      useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 20000)
        return () => clearInterval(timer)
      }, [])

      useEffect(() => {
        return () => {
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
          toastTimerRef.current = null
        }
      }, [])

      const applySnapshot = useCallback((next) => {
        if (!next || !Array.isArray(next.tasks)) return
        const raw = snapshotKey(next)
        if (raw !== lastRawRef.current) {
          lastRawRef.current = raw
          setSnapshot(next)
          setNow(Date.now())
        }
      }, [])

      useEffect(() => {
        let stopped = false
        let timer = null
        let controller = null
        let failures = 0
        lastRawRef.current = ''
        setSnapshot(null)
        setOffline(false)
        setExpanded(false)
        setDoneOpen(false)
        setStepOverrides({})
        setPending(null)
        busyRef.current = null
        focusRequestRef.current = ''
        setToast(null)
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        toastTimerRef.current = null

        const schedule = (ms) => {
          if (stopped) return
          timer = setTimeout(poll, ms)
        }

        async function poll() {
          if (stopped) return
          timer = null
          try {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
              schedule(1500)
              return
            }
          } catch {}
          let ok = false
          controller = typeof AbortController === 'function' ? new AbortController() : null
          try {
            const query = API_BASE + '/state?session=' + encodeURIComponent(sessionId)
            const response = await fetch(query, {
              method: 'GET',
              headers: { accept: 'application/json', 'x-dsh-orchestrator-panel': '1' },
              credentials: 'same-origin',
              cache: 'no-store',
              signal: controller ? controller.signal : undefined,
            })
            if (!response.ok) throw new Error('http ' + response.status)
            const body = await response.json()
            if (stopped) return
            if (!body || body.ok !== true || !body.snapshot || body.snapshot.sessionId !== sessionId) throw new Error('bad snapshot')
            const raw = snapshotKey(body.snapshot)
            if (raw !== lastRawRef.current) {
              lastRawRef.current = raw
              setSnapshot(body.snapshot)
              setNow(Date.now())
            }
            failures = 0
            ok = true
            setOffline(false)
          } catch (error) {
            if (stopped || (error && error.name === 'AbortError')) return
            failures += 1
            if (failures >= 2) setOffline(true)
          }
          schedule(ok ? POLL_INTERVAL : failures >= 3 ? 3000 : 1500)
        }

        const onVisibility = () => {
          try {
            if (document.visibilityState !== 'visible') return
          } catch {
            return
          }
          if (stopped) return
          if (timer) clearTimeout(timer)
          timer = null
          if (controller) controller.abort()
          poll()
        }

        try {
          document.addEventListener('visibilitychange', onVisibility)
        } catch {}
        poll()
        return () => {
          stopped = true
          if (timer) clearTimeout(timer)
          if (controller) controller.abort()
          try {
            document.removeEventListener('visibilitychange', onVisibility)
          } catch {}
        }
      }, [sessionId])

      const showToast = useCallback((next, ms) => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        toastTimerRef.current = null
        let undoHadFocus = false
        try {
          undoHadFocus = undoRef.current !== null && typeof document !== 'undefined' && document.activeElement === undoRef.current
        } catch {}
        if (!next) {
          setToast(null)
          return
        }
        if (undoHadFocus) focusRequestRef.current = next.undoId ? 'undo' : 'header'
        toastSeqRef.current += 1
        const stamped = Object.assign({ seq: toastSeqRef.current }, next)
        setToast(stamped)
        if (ms > 0) {
          toastTimerRef.current = setTimeout(() => {
            toastTimerRef.current = null
            try {
              if (undoRef.current !== null && typeof document !== 'undefined' && document.activeElement === undoRef.current) focusRequestRef.current = 'header'
            } catch {}
            setToast((current) => (current && current.seq === stamped.seq ? null : current))
          }, ms)
        }
      }, [])

      const act = useCallback(async (kind, task) => {
        if (busyRef.current !== null) return
        const token = { kind, id: task.id }
        busyRef.current = token
        const targetSession = sessionId
        setPending({ kind, id: task.id })
        let response = null
        let body = null
        try {
          response = await fetch(API_BASE + '/' + kind, {
            method: 'POST',
            headers: { accept: 'application/json', 'content-type': 'application/json', 'x-dsh-orchestrator-panel': '1' },
            credentials: 'same-origin',
            cache: 'no-store',
            body: JSON.stringify({ sessionId: targetSession, taskId: task.id }),
          })
          try {
            body = await response.json()
          } catch {
            body = null
          }
        } catch {
          response = null
        }
        if (busyRef.current === token) busyRef.current = null
        if (sessionRef.current !== targetSession) return
        if (body && body.snapshot) applySnapshot(body.snapshot)
        const ok = response !== null && response.ok && body && body.ok === true
        const tr = translator(ctx)
        const closingKind = kind === 'complete' || kind === 'end-interrupted'
        if (ok) {
          if (closingKind) {
            const undoUntil = Number.isFinite(body.undoUntil) ? body.undoUntil : 0
            const remaining = undoUntil - Date.now()
            const undoId = remaining > 0 ? task.id : null
            focusRequestRef.current = undoId ? 'undo' : 'header'
            showToast({ kind: 'done', text: tr('doneToast', { id: task.id, title: task.title }), undoId, undoUntil }, undoId ? remaining : 6000)
          } else {
            focusRequestRef.current = 'header'
            const restored = body.snapshot && Array.isArray(body.snapshot.tasks) ? body.snapshot.tasks.find((row) => row.id === task.id) : undefined
            const restoredState = restored ? restored.state : task.closedFrom === 'interrupted' ? 'interrupted' : 'awaiting-acceptance'
            const undoneKey = restoredState === 'interrupted' ? 'undoneInterruptedToast' : restoredState === 'awaiting-acceptance' ? 'undoneToast' : 'undoneOpenToast'
            showToast({ kind: 'info', text: tr(undoneKey, { id: task.id }) }, 5000)
          }
        } else if (response === null || body === null) {
          showToast({ kind: 'info', text: tr('uncertain') }, 6000)
        } else if (kind === 'undo' && body && body.error && body.error.code === 'expired') {
          showToast({ kind: 'error', text: tr('undoExpired', { id: task.id }) }, 6000)
        } else if (kind === 'complete' && body && body.error && body.error.code === 'not-awaiting') {
          focusRequestRef.current = 'header'
          showToast({ kind: 'error', text: tr('notAwaiting') }, 6000)
        } else if (kind === 'end-interrupted' && body && body.error && body.error.code === 'not-interrupted') {
          focusRequestRef.current = 'header'
          showToast({ kind: 'error', text: tr('notInterrupted') }, 6000)
        } else {
          if (closingKind) focusRequestRef.current = 'header'
          showToast({ kind: 'error', text: tr(kind === 'undo' ? 'undoFailed' : 'completeFailed') }, 6000)
        }
        if (busyRef.current === null) setPending(null)
      }, [sessionId, ctx, applySnapshot, showToast])

      useEffect(() => {
        if (!snapshot || !Array.isArray(snapshot.tasks)) return
        const clock = Date.now()
        let latest = null
        let until = 0
        for (const task of snapshot.tasks) {
          if (task.state !== 'done' || task.closedBy !== 'panel' || !Number.isFinite(task.closedAt)) continue
          const end = task.closedAt + UNDO_WINDOW_MS
          if (end > clock && end > until) {
            latest = task
            until = end
          }
        }
        if (latest === null) return
        if (toast && toast.undoId === latest.id && toast.undoUntil === until) return
        if (pending && pending.kind === 'undo' && pending.id === latest.id) return
        focusRequestRef.current = 'undo'
        showToast({
          kind: 'done',
          text: t('doneToast', { id: latest.id, title: latest.title || t('untitled') }),
          undoId: latest.id,
          undoUntil: until,
        }, until - clock)
      }, [snapshot, sessionId])

      useEffect(() => {
        const target = focusRequestRef.current
        if (target === 'undo') {
          if (undoRef.current === null) return
          focusRequestRef.current = ''
          try {
            undoRef.current.focus()
          } catch {}
          return
        }
        if (target === 'header') {
          focusRequestRef.current = ''
          try {
            if (headerRef.current !== null) headerRef.current.focus()
          } catch {}
        }
      }, [toast, pending, expanded])

      const toggleStep = useCallback((key, open) => {
        setStepOverrides((current) => {
          const next = Object.assign({}, current)
          next[key] = open === true
          return next
        })
      }, [])

      const snapshotTasks = snapshot && Array.isArray(snapshot.tasks) ? snapshot.tasks : []
      const hasTasks = snapshotTasks.length > 0
      if (!hasTasks && !offline) return null

      const groups = { 'awaiting-acceptance': [], 'needs-input': [], open: [], interrupted: [], done: [] }
      for (const task of snapshotTasks) {
        if (task.state === 'awaiting-acceptance' || task.state === 'awaiting-user') groups['awaiting-acceptance'].push(task)
        else if (task.state === 'needs-input') groups['needs-input'].push(task)
        else if (task.state === 'done') groups.done.push(task)
        else if (task.state === 'interrupted') groups.interrupted.push(task)
        else groups.open.push(task)
      }
      groups['awaiting-acceptance'].sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0))
      groups['needs-input'].sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0))
      groups.open.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      groups.interrupted.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      groups.done.sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0))

      const counts = {
        awaiting: groups['awaiting-acceptance'].length,
        needsInput: groups['needs-input'].length,
        open: groups.open.length,
        interrupted: groups.interrupted.length,
        done: groups.done.length,
      }
      const hasAttention = counts.awaiting > 0 || counts.needsInput > 0
      const hasRunning = groups.open.some((task) => (task.steps || []).some((step) => step.state === 'running'))

      const statNodes = []
      if (counts.awaiting > 0) statNodes.push(h('span', { key: 'await', className: 'dso-stat is-awaiting' }, h('i', { className: 'dso-dot dso-tone-awaiting', 'aria-hidden': true }), counts.awaiting + ' ' + t('awaiting')))
      if (counts.needsInput > 0) statNodes.push(h('span', { key: 'input', className: 'dso-stat is-needs-input' }, h('i', { className: 'dso-dot dso-tone-input', 'aria-hidden': true }), counts.needsInput + ' ' + t('needsInput')))
      if (counts.open > 0) statNodes.push(h('span', { key: 'open', className: 'dso-stat is-running' }, hasRunning ? h('i', { className: 'dso-dot dso-tone-run', 'aria-hidden': true }) : null, counts.open + ' ' + t('running')))
      if (counts.interrupted > 0) statNodes.push(h('span', { key: 'interrupted', className: 'dso-stat' }, h('i', { className: 'dso-dot dso-tone-error', 'aria-hidden': true }), counts.interrupted + ' ' + t('interrupted')))
      if (hasTasks && statNodes.length === 0) statNodes.push(h('span', { key: 'done', className: 'dso-stat' }, h('i', { className: 'dso-dot dso-tone-ok', 'aria-hidden': true }), counts.done + ' ' + t('ended')))
      const statsChildren = []
      statNodes.forEach((node, index) => {
        if (index > 0) statsChildren.push(h('span', { key: 'sep' + index, className: 'dso-sep', 'aria-hidden': true }, '·'))
        statsChildren.push(node)
      })

      const renderGroup = (key, state, titleKey, tone, extraClass) => {
        const rows = groups[key]
        if (rows.length === 0) return null
        return h('section', { key, className: 'dso-section' + (extraClass ? ' ' + extraClass : ''), 'aria-label': t(titleKey) },
          h('div', { className: 'dso-section-head' },
            h('i', { className: 'dso-dot dso-tone-' + tone, 'aria-hidden': true }),
            h('span', null, t(titleKey)),
            h('span', { className: 'dso-section-count' }, String(rows.length)),
          ),
          h('div', { className: 'dso-done-list' }, rows.map((task) => h(TaskCard, {
            key: task.id,
            task,
            t,
            now,
            pending,
            stepOverrides,
            onToggleStep: toggleStep,
            onComplete: (target) => {
              if (pending === null) act('complete', target)
            },
            onEndInterrupted: (target) => {
              if (pending === null) act('end-interrupted', target)
            },
          }))),
        )
      }

      const toastNode = toast
        ? h('div', {
            key: 'toast',
            className: 'dso-toast is-' + toast.kind,
            role: toast.kind === 'error' ? 'alert' : 'status',
            'aria-live': toast.kind === 'error' ? 'assertive' : 'polite',
          },
            h('span', { className: 'dso-toast-icon ' + (toast.kind === 'error' ? 'dso-tone-error' : toast.kind === 'done' ? 'dso-tone-ok' : 'dso-tone-run'), 'aria-hidden': true },
              toast.kind === 'error' ? h(WarnIcon, { size: 15 }) : h(CheckIcon, { size: 15 }),
            ),
            h('span', { className: 'dso-toast-text' }, toast.text),
            toast.undoId
              ? h('button', {
                  type: 'button',
                  ref: undoRef,
                  className: 'dso-btn dso-btn-undo',
                  disabled: pending !== null,
                  onClick: () => {
                    const target = groups.done.find((row) => row.id === toast.undoId) || snapshotTasks.find((row) => row.id === toast.undoId) || { id: toast.undoId, title: '' }
                    if (pending === null) act('undo', target)
                  },
                }, pending && pending.kind === 'undo' ? h(Fragment, null, h(Spinner), t('undoing')) : t('undo'))
              : null,
          )
        : null

      const panel = expanded
        ? h('div', { key: 'panel', id: 'dso-task-panel', className: 'dso-panel', role: 'region', 'aria-label': t('title') },
            offline ? h('div', { className: 'dso-offline', role: 'status' }, h(WarnIcon, { size: 14 }), h('span', null, t('offline'))) : null,
            renderGroup('awaiting-acceptance', 'awaiting-acceptance', 'sectionAwaiting', 'awaiting'),
            renderGroup('needs-input', 'needs-input', 'sectionNeedsInput', 'input'),
            renderGroup('open', 'open', 'sectionRunning', 'run'),
            renderGroup('interrupted', 'interrupted', 'sectionInterrupted', 'error'),
            groups.done.length > 0
              ? h('section', { key: 'done-section', className: 'dso-section', 'aria-label': t('sectionDone') },
                  h('button', {
                    type: 'button',
                    className: 'dso-done-toggle',
                    'aria-expanded': doneOpen,
                    'aria-controls': 'dso-done-list',
                    onClick: () => setDoneOpen((value) => !value),
                  },
                    h('i', { className: 'dso-dot dso-tone-ok', 'aria-hidden': true }),
                    h('span', null, doneOpen ? t('closeGroupLabel', { n: counts.done }) : t('openGroupLabel', { n: counts.done })),
                    h('span', { className: 'dso-done-caret' + (doneOpen ? ' is-open' : ''), 'aria-hidden': true }, h(ChevronUpIcon, { size: 14 })),
                  ),
                  doneOpen
                    ? h('div', { id: 'dso-done-list', className: 'dso-done-list' }, groups.done.map((task) => h(TaskCard, {
                        key: task.id,
                        task,
                        t,
                        now,
                        pending,
                        stepOverrides,
                        onToggleStep: toggleStep,
                        onComplete: () => {},
                        onEndInterrupted: () => {},
                      })))
                    : null,
                )
              : null,
          )
        : null

      const feedback = toastNode ? h('div', { key: 'feedback', className: 'dso-feedback' }, toastNode) : null
      const spokenStats = statNodes.map((node) => node.props.children[1] || node.props.children[0]).join(' · ')
      const labelParts = [t(expanded ? 'collapse' : 'expand')]
      if (spokenStats) labelParts.push(spokenStats)
      if (offline) labelParts.push(t('offlineShort'))
      const header = h('button', {
        key: 'header',
        type: 'button',
        ref: headerRef,
        className: 'dso-header',
        'aria-expanded': expanded,
        'aria-controls': 'dso-task-panel',
        'aria-label': labelParts.join(' · '),
        onClick: () => setExpanded((value) => !value),
      },
        h('span', { className: 'dso-heading' }, h(ListIcon, { size: 15, className: 'dso-heading-icon' }), h('span', null, t('title'))),
        h('span', { className: 'dso-stats', 'aria-hidden': true }, statsChildren),
        h('span', { className: 'dso-head-right', 'aria-hidden': true },
          offline ? h('span', { className: 'dso-offline-badge', title: t('offline') }, h(WarnIcon, { size: 13 }), h('span', null, t('offlineShort'))) : null,
          h(ChevronUpIcon, { size: 15, className: 'dso-chevron' + (expanded ? ' is-open' : '') }),
        ),
      )

      const shell = h('div', {
        key: 'shell',
        className: 'dso-shell',
        'data-attention': hasAttention ? 'true' : 'false',
        'data-open': expanded ? 'true' : 'false',
        onKeyDown: (event) => {
          if (event.key === 'Escape' && expanded) {
            event.stopPropagation()
            focusRequestRef.current = 'header'
            setExpanded(false)
          }
        },
      }, header, panel, feedback)

      return h(Fragment, null, h('style', { key: 'style', 'data-orchestrator-tasks': 'true' }, CSS), shell)
    }

    return {
      name: '@chanvging/dsh-session-orchestrator',
      inject: [],
      apply(ctx) {
        let locale = null
        try {
          locale = ctx.get('locale')
        } catch {}
        if (locale && typeof locale.register === 'function' && typeof ctx.effect === 'function') {
          ctx.effect(() => locale.register(NS, { zh: STRINGS.zh, en: STRINGS.en }), 'session-orchestrator: panel locale')
        }
        const slots = ctx.get('slots')
        if (!slots || typeof slots.inject !== 'function') return
        slots.inject('conversation.input.dock', () => slots.register({
          name: 'conversation.input.dock',
          id: 'orchestrator-tasks',
          order: 30,
          label: '交办事项',
        }, (slotProps) => h(TaskDock, { ctx, sessionId: slotProps.sessionId })))
      },
    }
  },
})
