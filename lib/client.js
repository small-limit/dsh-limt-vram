window.__ModuleLoader__.load({
  id: 'dsh-limt-vram',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    const NS = 'dsh-limt-vram'
    const API = '/api/dsh-limt-vram'
    const TAB_KIND = 'limt-vram'
    const TAB_ID = 'dsh-limt-vram'
    const STRINGS = {
      zh: {
        open: '显存守护',
        title: 'Limt VRAM 守护',
        subtitle: '安全监控 ComfyUI 的显存与内存占用，在空闲时原生释放显存；忙碌时绝不打断。',
        refresh: '刷新快照',
        daemonOn: '守护运行中 · PID {pid}',
        daemonStopping: '守护正在停止 · PID {pid}',
        daemonOff: '守护未运行',
        daemonIntroOff: '守护未运行：仍可查看只读快照，点击“启动守护”即可持续保护。',
        comfyIdle: 'ComfyUI 空闲',
        comfyBusy: 'ComfyUI 正在生成',
        comfyDown: 'ComfyUI 不可达',
        comfyUnknown: 'ComfyUI 状态未知',
        online: '在线',
        offline: '离线',
        updated: '采样 {time}',
        queue: '队列',
        queueValue: '运行 {running} · 等待 {pending}',
        pids: 'ComfyUI 进程',
        none: '无',
        attribution: '资源归属',
        comfyVram: 'ComfyUI 专用显存',
        otherGpu: '其他进程显存',
        comfyRss: 'ComfyUI 工作集',
        vram: '显存 VRAM',
        ram: '内存 RAM',
        thresholdShort: '阈值 {value}%',
        usedOf: '{used} / {total} MiB',
        below: '低于告警阈值',
        atOrAbove: '已达到或超过阈值',
        probeFailed: '本次只读采样失败，界面保留最近一次结果。',
        noSnapshot: '还拿不到显存快照。请检查 Python 与 ComfyUI 配置。',
        showProbe: '查看探针原始输出',
        controlTitle: '守护控制',
        controlDesc: '守护是独立 Python 进程；关闭或重启 DSH 不会主动结束它。',
        start: '启动守护',
        stop: '停止守护',
        cleanTitle: '手动安全清理',
        cleanDesc: '只调用 ComfyUI 原生 /free。发送前后都会确认空闲；不杀进程，不打断生成。',
        clean: '安全清理一次',
        cleanConfirm: '确认现在清理？只有 ComfyUI 空闲，且确由它占用的显存或内存足够时才会放行。',
        confirm: '确认清理',
        cancel: '取消',
        cleanHintBusy: 'ComfyUI 正在忙碌或状态不明，此时手动清理会被安全策略拒绝。',
        thresholdTitle: '告警阈值',
        thresholdDesc: '超过阈值的连续空闲观察会触发清理；守护运行中修改后需停止再启动才生效。',
        thresholdRunning: '守护正在运行：保存后请先停止，再重新启动守护以应用新阈值。',
        vramLabel: '显存 %',
        ramLabel: '内存 %',
        saveThreshold: '保存阈值',
        badThreshold: '阈值必须大于 0 且不超过 100。',
        logsTitle: '最近日志',
        logsDesc: '显示末 {count} 行 · {path}',
        noLogs: '暂无守护日志。',
        live: '每 5 秒刷新 · 只读采样不会触发清理',
        actionDone: '操作完成',
        actionFailed: '操作未完成',
        netError: '无法连接 DSH 服务：{message}',
        output: '查看操作原始输出',
        working: '处理中…',
        workingClean: '正在检查并清理…',
        workingSave: '正在保存…',
      },
      en: {
        open: 'VRAM Guard',
        title: 'Limt VRAM Guard',
        subtitle: 'Watch ComfyUI VRAM and RAM. Reclaim memory natively while idle; never interrupt active work.',
        refresh: 'Refresh',
        daemonOn: 'Guard running · PID {pid}',
        daemonStopping: 'Guard stopping · PID {pid}',
        daemonOff: 'Guard stopped',
        daemonIntroOff: 'The guard is stopped. Read-only snapshots still work; start the guard for continuous protection.',
        comfyIdle: 'ComfyUI idle',
        comfyBusy: 'ComfyUI generating',
        comfyDown: 'ComfyUI unreachable',
        comfyUnknown: 'ComfyUI state unknown',
        online: 'Online',
        offline: 'Offline',
        updated: 'Sampled {time}',
        queue: 'Queue',
        queueValue: '{running} running · {pending} pending',
        pids: 'ComfyUI process',
        none: 'None',
        attribution: 'Resource attribution',
        comfyVram: 'ComfyUI dedicated VRAM',
        otherGpu: 'Other processes VRAM',
        comfyRss: 'ComfyUI working set',
        vram: 'VRAM',
        ram: 'System RAM',
        thresholdShort: 'Limit {value}%',
        usedOf: '{used} / {total} MiB',
        below: 'Below the alert threshold',
        atOrAbove: 'At or above the threshold',
        probeFailed: 'The read-only probe failed; the last successful result is still shown.',
        noSnapshot: 'No memory snapshot yet. Check the Python installation and ComfyUI settings.',
        showProbe: 'Show raw probe output',
        controlTitle: 'Guard control',
        controlDesc: 'The guard is a separate Python process. Closing or restarting DSH does not stop it.',
        start: 'Start guard',
        stop: 'Stop guard',
        cleanTitle: 'Manual safe cleanup',
        cleanDesc: 'Calls only ComfyUI native /free. Idle state is checked before sending; no process is killed.',
        clean: 'Safe cleanup once',
        cleanConfirm: 'Clean now? This proceeds only when ComfyUI is idle and its own VRAM or RAM usage is material.',
        confirm: 'Confirm cleanup',
        cancel: 'Cancel',
        cleanHintBusy: 'ComfyUI is busy or its state is unknown. The safety policy will reject manual cleanup.',
        thresholdTitle: 'Alert thresholds',
        thresholdDesc: 'Sustained pressure while idle triggers cleanup. If the guard is running, stop and start it to apply saved changes.',
        thresholdRunning: 'The guard is running. Stop it, then start it again to apply saved thresholds.',
        vramLabel: 'VRAM %',
        ramLabel: 'RAM %',
        saveThreshold: 'Save thresholds',
        badThreshold: 'Thresholds must be greater than 0 and at most 100.',
        logsTitle: 'Recent log',
        logsDesc: 'Last {count} lines · {path}',
        noLogs: 'No guard log yet.',
        live: 'Refreshes every 5s · read-only probes never trigger cleanup',
        actionDone: 'Done',
        actionFailed: 'Not completed',
        netError: 'Cannot reach the DSH service: {message}',
        output: 'Show raw action output',
        working: 'Working…',
        workingClean: 'Checking and cleaning…',
        workingSave: 'Saving…',
      },
    }
    // The registry is not available until apply(). Keep a neutral fallback for
    // that short window; once bound, DSH's translate function follows its own
    // active locale at every call, including live language switches.
    let translate = (key, vars = {}) =>
      String(STRINGS.en[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ''))

    function t(key, vars = {}) {
      return String(translate(key, vars))
    }

    function fmtMiB(value) {
      return value === null || value === undefined ? '—' : Number(value).toLocaleString('en-US')
    }

    function fmtTime(iso) {
      if (!iso) return '—'
      const date = new Date(iso)
      return Number.isNaN(date.getTime()) ? '—' : date.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
    }

    async function readJson(path, init) {
      let response
      try {
        response = await fetch(API + path, { credentials: 'same-origin', ...init })
      } catch (error) {
        throw new Error(error?.message || 'network error')
      }
      let payload
      try { payload = await response.json() } catch { throw new Error(`HTTP ${response.status}`) }
      if (!response.ok) throw new Error(payload?.text || `HTTP ${response.status}`)
      return payload
    }

    function Svg({ children, size = 18, className }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        className, 'aria-hidden': true,
      }, children)
    }

    function VramIcon({ size = 24, className } = {}) {
      return h(Svg, { size, className }, [
        h('path', { key: 'a', d: 'M12 3 4.5 6v5.5c0 4.6 3 8.1 7.5 10 4.5-1.9 7.5-5.4 7.5-10V6L12 3Z' }),
        h('path', { key: 'b', d: 'M8.4 14.4a4.5 4.5 0 0 1 7.2 0M12 13.5l1.9-3.3' }),
        h('circle', { key: 'c', cx: 12, cy: 14, r: 1, fill: 'currentColor', stroke: 'none' }),
      ])
    }

    function RefreshIcon() {
      return h(Svg, { size: 16 }, [
        h('path', { key: 'a', d: 'M20 7v5h-5' }),
        h('path', { key: 'b', d: 'M4 17v-5h5M6.1 8a7 7 0 0 1 11.5-1L20 12M4 12l2.4 5A7 7 0 0 0 18 16' }),
      ])
    }

    function PlayIcon() {
      return h(Svg, { size: 16 }, h('path', { d: 'M8 5.5v13l10-6.5-10-6.5Z' }))
    }

    function StopIcon() {
      return h(Svg, { size: 16 }, h('rect', { x: 6.5, y: 6.5, width: 11, height: 11, rx: 2 }))
    }

    function CleanIcon() {
      return h(Svg, { size: 16 }, [
        h('path', { key: 'a', d: 'm14 4 6 6M17 7 8.5 15.5 5 19l-1.5-1.5L7 14l8.5-9' }),
        h('path', { key: 'b', d: 'M5 5v3M3.5 6.5h3M18 15v4M16 17h4' }),
      ])
    }

    function SaveIcon() {
      return h(Svg, { size: 16 }, [
        h('path', { key: 'a', d: 'M5 4h11l3 3v13H5V4Z' }),
        h('path', { key: 'b', d: 'M8 4v5h7V4M8 20v-6h8v6' }),
      ])
    }

    function InfoIcon() {
      return h(Svg, { size: 18 }, [
        h('circle', { key: 'a', cx: 12, cy: 12, r: 9 }),
        h('path', { key: 'b', d: 'M12 11v5M12 7.7h.01' }),
      ])
    }

    function CheckIcon() {
      return h(Svg, { size: 16 }, h('path', { d: 'm5 12.5 4.2 4.2L19 7' }))
    }

    function MetricCard({ kind, label, pct, used, total, threshold }) {
      const known = Number.isFinite(pct)
      const over = known && pct >= threshold
      const width = known ? Math.max(0, Math.min(100, pct)) : 0
      const style = { width: `${width}%` }
      const tick = { left: `${Math.max(0, Math.min(100, threshold))}%` }
      return h('article', { className: `lv-card lv-metric ${kind}${over ? ' is-over' : ''}` },
        h('div', { className: 'lv-metric-top' },
          h('span', { className: 'lv-metric-label' }, label),
          h('span', { className: 'lv-limit' }, t('thresholdShort', { value: threshold })),
        ),
        h('div', { className: 'lv-metric-value' }, known ? pct.toFixed(1) : '—', h('small', null, '%')),
        h('div', { className: 'lv-gauge', role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': known ? Math.round(pct) : undefined },
          h('div', { className: 'lv-gauge-fill', style }),
          h('i', { className: 'lv-gauge-tick', style: tick }),
        ),
        h('div', { className: 'lv-metric-foot' },
          h('span', null, t('usedOf', { used: fmtMiB(used), total: fmtMiB(total) })),
          h('span', { className: over ? 'lv-over-text' : undefined }, over ? t('atOrAbove') : t('below')),
        ),
      )
    }

    function StatusPill({ tone, children }) {
      return h('span', { className: `lv-pill ${tone}` }, h('i', { 'aria-hidden': true }), children)
    }

    function Notice({ notice, onClose }) {
      if (!notice) return null
      return h('div', { className: `lv-notice ${notice.kind}`, role: notice.kind === 'error' ? 'alert' : 'status' },
        h('div', { className: 'lv-notice-icon' }, h(notice.kind === 'success' ? CheckIcon : InfoIcon)),
        h('div', { className: 'lv-notice-body' },
          h('strong', null, notice.kind === 'success' ? t('actionDone') : t('actionFailed')),
          h('div', { className: 'lv-notice-text' }, notice.text),
          notice.raw ? h('details', { className: 'lv-details' }, h('summary', null, t('output')), h('pre', null, notice.raw)) : null,
        ),
        h('button', { type: 'button', className: 'lv-icon-btn', onClick: onClose, 'aria-label': t('cancel') }, '×'),
      )
    }

    function Panel() {
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [refreshing, setRefreshing] = useState(false)
      const [fetchError, setFetchError] = useState('')
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState(null)
      const [vramInput, setVramInput] = useState('')
      const [ramInput, setRamInput] = useState('')
      const [confirmClean, setConfirmClean] = useState(false)
      const acting = useRef(false)
      const alive = useRef(true)

      const refresh = useCallback(async ({ silent = false } = {}) => {
        if (acting.current) return
        if (!silent) setRefreshing(true)
        try {
          const next = await readJson('/status')
          if (!alive.current) return
          setData(next)
          setFetchError(next.ok === false && !next.snapshot ? (next.text || 'probe failed') : '')
        } catch (error) {
          if (alive.current) setFetchError(t('netError', { message: error?.message || String(error) }))
        } finally {
          if (!alive.current) return
          setLoading(false)
          if (!silent) setRefreshing(false)
        }
      }, [])

      useEffect(() => {
        alive.current = true
        refresh()
        const timer = setInterval(() => {
          if (!document.hidden && !acting.current) refresh({ silent: true })
        }, 5000)
        return () => { alive.current = false; clearInterval(timer) }
      }, [refresh])

      const savedVram = data?.settings?.vramThresholdPct
      const savedRam = data?.settings?.ramThresholdPct
      useEffect(() => { if (savedVram !== undefined) setVramInput(String(savedVram)) }, [savedVram])
      useEffect(() => { if (savedRam !== undefined) setRamInput(String(savedRam)) }, [savedRam])

      const runAction = useCallback(async (action, payload = {}) => {
        if (acting.current) return
        acting.current = true
        setBusy(action)
        setConfirmClean(false)
        try {
          const result = await readJson('/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, ...payload }),
          })
          if (!alive.current) return
          const ok = result.ok === true
          setNotice({
            kind: ok ? 'success' : 'error',
            text: t(ok ? 'actionDone' : 'actionFailed'),
            raw: typeof result.text === 'string' ? result.text : '',
          })
          acting.current = false
          setBusy('')
          await refresh({ silent: true })
          if (!alive.current) return
          if (ok && action === 'stop') setTimeout(() => { if (alive.current) refresh({ silent: true }) }, 700)
        } catch (error) {
          if (!alive.current) return
          setNotice({ kind: 'error', text: t('netError', { message: error?.message || String(error) }) })
        } finally {
          if (alive.current) { acting.current = false; setBusy('') }
        }
      }, [refresh])

      const saveThresholds = event => {
        event.preventDefault()
        const vram = Number(vramInput)
        const ram = Number(ramInput)
        if (!Number.isFinite(vram) || !Number.isFinite(ram) || vram <= 0 || vram > 100 || ram <= 0 || ram > 100) {
          setNotice({ kind: 'error', text: t('badThreshold') })
          return
        }
        runAction('threshold', { vram, ram })
      }

      const daemon = data?.daemon || { alive: false, pid: null, stopRequested: false }
      const snapshot = data?.snapshot || null
      const settings = data?.settings || {}
      const comfy = snapshot?.comfy || 'unknown'
      const idle = comfy === 'idle' && snapshot?.running === 0 && snapshot?.pending === 0
      const stopBusy = busy === 'stop'
      const anyBusy = Boolean(busy)
      const busyText = busy === 'clean' ? t('workingClean') : busy === 'threshold' ? t('workingSave') : t('working')
      const daemonPill = !daemon.alive ? { tone: 'neutral', text: t('daemonOff') } : daemon.stopRequested ? { tone: 'warning', text: t('daemonStopping', { pid: daemon.pid }) } : { tone: 'success', text: t('daemonOn', { pid: daemon.pid }) }
      const comfyPill = comfy === 'idle' ? { tone: 'success', text: t('comfyIdle') } : comfy === 'busy' ? { tone: 'warning', text: t('comfyBusy') } : comfy === 'unreachable' ? { tone: 'error', text: t('comfyDown') } : { tone: 'neutral', text: t('comfyUnknown') }
      const logLines = data?.logTail ? data.logTail.split(/\r?\n/).filter(Boolean).length : 0

      if (loading && !data) {
        return h('section', { className: 'lv-panel lv-loading', 'aria-busy': 'true' },
          h('div', { className: 'lv-loading-mark' }, h(VramIcon, { size: 28 })),
          h('div', null, h('strong', null, t('title')), h('p', null, t('working'))),
        )
      }

      return h('section', { className: 'lv-panel', 'aria-label': t('title') },
        h('header', { className: 'lv-hero' },
          h('div', { className: 'lv-hero-main' },
            h('div', { className: 'lv-hero-icon' }, h(VramIcon, { size: 26 })),
            h('div', { className: 'lv-hero-copy' },
              h('h3', null, t('title')),
              h('p', null, t('subtitle')),
            ),
          ),
          h('button', { type: 'button', className: 'lv-btn lv-refresh', onClick: () => refresh(), disabled: refreshing || anyBusy, title: t('refresh') },
            h(RefreshIcon), refreshing ? t('working') : t('refresh')),
        ),
        h('div', { className: 'lv-pills' },
          h(StatusPill, { tone: daemonPill.tone }, daemonPill.text),
          h(StatusPill, { tone: comfyPill.tone }, comfyPill.text),
          snapshot ? h(StatusPill, { tone: 'neutral' }, t('updated', { time: fmtTime(data?.checkedAt) })) : null,
        ),
        !daemon.alive ? h('div', { className: 'lv-banner' }, h(InfoIcon), h('span', null, t('daemonIntroOff'))) : null,
        fetchError ? h('div', { className: 'lv-banner error', role: 'alert' }, h(InfoIcon), h('span', null, t('probeFailed') + ' ' + fetchError)) : null,
        h(Notice, { notice, onClose: () => setNotice(null) }),

        snapshot ? h('div', { className: 'lv-metrics' },
          h(MetricCard, { kind: 'vram', label: t('vram'), pct: snapshot.vramPct, used: snapshot.vramUsedMiB, total: snapshot.vramTotalMiB, threshold: settings.vramThresholdPct }),
          h(MetricCard, { kind: 'ram', label: t('ram'), pct: snapshot.ramPct, used: snapshot.ramUsedMiB, total: snapshot.ramTotalMiB, threshold: settings.ramThresholdPct }),
        ) : h('div', { className: 'lv-empty' },
          h('strong', null, t('noSnapshot')),
          data?.text ? h('details', { className: 'lv-details' }, h('summary', null, t('showProbe')), h('pre', null, data.text)) : null,
        ),

        h('article', { className: 'lv-card lv-attribution' },
          h('div', { className: 'lv-card-head' },
            h('h4', null, t('attribution')),
            h('span', { className: 'lv-muted' }, snapshot ? `${settings.comfyUrl || 'ComfyUI'} · GPU ${settings.gpuIndex ?? 0}` : 'ComfyUI'),
          ),
          h('div', { className: 'lv-facts' },
            h('div', { className: 'lv-fact' }, h('span', null, t('queue')), h('strong', null, snapshot ? t('queueValue', { running: snapshot.running, pending: snapshot.pending }) : '—')),
            h('div', { className: 'lv-fact' }, h('span', null, t('pids')), h('strong', null, snapshot?.pids?.length ? snapshot.pids.join(', ') : '—')),
            h('div', { className: 'lv-fact' }, h('span', null, t('comfyVram')), h('strong', null, snapshot ? `${fmtMiB(snapshot.comfyVramMiB)} MiB` : '—')),
            h('div', { className: 'lv-fact' }, h('span', null, t('otherGpu')), h('strong', null, snapshot ? `${fmtMiB(snapshot.otherGpuMiB)} MiB` : '—')),
            h('div', { className: 'lv-fact' }, h('span', null, t('comfyRss')), h('strong', null, snapshot ? `${fmtMiB(snapshot.comfyRssMiB)} MiB` : '—')),
          ),
        ),

        h('div', { className: 'lv-grid' },
          h('article', { className: 'lv-card lv-controls' },
            h('div', { className: 'lv-card-head' }, h('h4', null, t('controlTitle')), anyBusy ? h('span', { className: 'lv-working' }, busyText) : null),
            h('p', { className: 'lv-desc' }, t('controlDesc')),
            h('div', { className: 'lv-actions' },
              h('button', { type: 'button', className: 'lv-btn primary', disabled: anyBusy || daemon.alive, onClick: () => runAction('start') }, h(PlayIcon), t('start')),
              h('button', { type: 'button', className: 'lv-btn', disabled: anyBusy || !daemon.alive || daemon.stopRequested, onClick: () => runAction('stop') }, h(StopIcon), stopBusy ? t('working') : t('stop')),
            ),
            h('div', { className: 'lv-divider' }),
            h('div', { className: 'lv-clean-head' },
              h('div', null, h('h5', null, t('cleanTitle')), h('p', { className: 'lv-desc' }, t('cleanDesc'))),
            ),
            h('div', { className: 'lv-actions' },
              h('button', {
                type: 'button', className: 'lv-btn warm', disabled: anyBusy || !idle,
                title: idle ? t('cleanDesc') : t('cleanHintBusy'),
                onClick: () => setConfirmClean(true),
              }, h(CleanIcon), busy === 'clean' ? t('workingClean') : t('clean')),
            ),
            !idle && snapshot ? h('p', { className: 'lv-hint' }, t('cleanHintBusy')) : null,
            confirmClean ? h('div', { className: 'lv-confirm', role: 'alertdialog', 'aria-label': t('cleanTitle') },
              h('p', null, t('cleanConfirm')),
              h('div', { className: 'lv-actions' },
                h('button', { type: 'button', className: 'lv-btn danger', disabled: anyBusy || !idle, onClick: () => runAction('clean') }, h(CleanIcon), t('confirm')),
                h('button', { type: 'button', className: 'lv-btn', disabled: anyBusy, onClick: () => setConfirmClean(false) }, t('cancel')),
              ),
            ) : null,
          ),

          h('article', { className: 'lv-card lv-thresholds' },
            h('div', { className: 'lv-card-head' }, h('h4', null, t('thresholdTitle'))),
            h('p', { className: 'lv-desc' }, t('thresholdDesc')),
            h('form', { className: 'lv-form', onSubmit: saveThresholds },
              h('label', { className: 'lv-field' }, h('span', null, t('vramLabel')),
                h('span', { className: 'lv-input-wrap' }, h('input', { type: 'number', min: 0.1, max: 100, step: 'any', value: vramInput, onChange: event => setVramInput(event.target.value), disabled: anyBusy || !data?.settings, 'aria-label': t('vramLabel') }), h('b', null, '%'))),
              h('label', { className: 'lv-field' }, h('span', null, t('ramLabel')),
                h('span', { className: 'lv-input-wrap' }, h('input', { type: 'number', min: 0.1, max: 100, step: 'any', value: ramInput, onChange: event => setRamInput(event.target.value), disabled: anyBusy || !data?.settings, 'aria-label': t('ramLabel') }), h('b', null, '%'))),
              h('button', { type: 'submit', className: 'lv-btn primary lv-save', disabled: anyBusy || !data?.settings }, h(SaveIcon), busy === 'threshold' ? t('workingSave') : t('saveThreshold')),
            ),
            daemon.alive ? h('p', { className: 'lv-hint' }, t('thresholdRunning')) : null,
          ),
        ),

        h('article', { className: 'lv-card lv-logs' },
          h('div', { className: 'lv-card-head' }, h('h4', null, t('logsTitle')), h('span', { className: 'lv-muted lv-log-path', title: data?.logPath || '' }, t('logsDesc', { count: logLines, path: data?.logPath || '—' }))),
          data?.logTail ? h('pre', { className: 'lv-log', tabIndex: 0 }, data.logTail) : h('div', { className: 'lv-empty small' }, t('noLogs')),
        ),
        h('footer', { className: 'lv-footer' }, h('span', null, t('live')), h('span', null, 'dsh-limt-vram 1.2.1')),
      )
    }

    function OpenButton() {
      const open = () => {
        const service = ctxRef.get('sidebarRight')
        if (service && typeof service.openTab === 'function') service.openTab(TAB_KIND)
      }
      return h('button', { type: 'button', className: 'lv-headbtn', onClick: open, title: t('title'), 'aria-label': t('title') },
        h(VramIcon, { size: 16 }), h('span', null, t('open')))
    }

    const ctxRef = { get: () => undefined }

    const CSS = `
.lv-panel{--lv-accent:var(--dsw-alias-state-business-primary);--lv-ok:var(--dsw-alias-state-success-primary);--lv-warn:var(--dsw-alias-state-warning-primary);--lv-err:var(--dsw-alias-state-error-primary);box-sizing:border-box;width:100%;max-width:980px;margin:0 auto;padding:24px 24px 36px;display:flex;flex-direction:column;gap:14px;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;line-height:1.5;text-align:left}
.lv-panel *,.lv-panel *::before,.lv-panel *::after{box-sizing:border-box}
.lv-panel h3,.lv-panel h4,.lv-panel h5,.lv-panel p{margin:0}
.lv-panel button,.lv-panel input{font:inherit}
.lv-hero{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:20px;border:1px solid color-mix(in srgb,var(--lv-accent) 24%,transparent);border-radius:16px;background:color-mix(in srgb,var(--lv-accent) 8%,var(--dsw-alias-bg-layer-2))}
.lv-hero-main{display:flex;gap:14px;align-items:center;min-width:0;flex:1 1 220px}
.lv-hero-icon{width:48px;height:48px;flex:0 0 48px;border-radius:14px;display:grid;place-items:center;background:color-mix(in srgb,var(--lv-accent) 16%,transparent);color:var(--lv-accent)}
.lv-hero-copy{display:flex;flex-direction:column;gap:4px;min-width:0}
.lv-hero h3{font-size:20px;line-height:1.3;font-weight:650;letter-spacing:-.01em;color:var(--dsw-alias-label-primary)}
.lv-hero p{font-size:13px;line-height:1.6;color:var(--dsw-alias-label-secondary);max-width:62ch;overflow-wrap:anywhere}
.lv-pills{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.lv-pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:12px;line-height:1.5;font-weight:550;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}
.lv-pill i{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}
.lv-pill.success{color:var(--lv-ok);border-color:color-mix(in srgb,var(--lv-ok) 28%,transparent);background:color-mix(in srgb,var(--lv-ok) 9%,transparent)}
.lv-pill.warning{color:var(--lv-warn);border-color:color-mix(in srgb,var(--lv-warn) 28%,transparent);background:color-mix(in srgb,var(--lv-warn) 9%,transparent)}
.lv-pill.error{color:var(--lv-err);border-color:color-mix(in srgb,var(--lv-err) 28%,transparent);background:color-mix(in srgb,var(--lv-err) 9%,transparent)}
.lv-banner,.lv-notice{display:flex;align-items:flex-start;gap:10px;padding:11px 14px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.6}
.lv-banner>svg,.lv-notice-icon{flex:none;margin-top:1px;color:var(--lv-accent)}
.lv-banner.error,.lv-notice.error{border-color:color-mix(in srgb,var(--lv-err) 35%,transparent);background:color-mix(in srgb,var(--lv-err) 8%,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}
.lv-banner.error>svg,.lv-notice.error .lv-notice-icon{color:var(--lv-err)}
.lv-notice.success{border-color:color-mix(in srgb,var(--lv-ok) 32%,transparent);background:color-mix(in srgb,var(--lv-ok) 8%,var(--dsw-alias-bg-layer-2))}
.lv-notice.success .lv-notice-icon{color:var(--lv-ok)}
.lv-notice-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.lv-notice-body strong{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
.lv-notice-text{white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary)}
.lv-icon-btn{flex:none;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);font-size:20px;line-height:1;width:26px;height:26px;border-radius:7px;cursor:pointer}
.lv-icon-btn:hover{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary)}
.lv-card{border:1px solid var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-layer-2);padding:16px 18px;min-width:0}
.lv-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:14px}
.lv-metric{display:flex;flex-direction:column;gap:8px;padding:18px}
.lv-metric.ram{--lv-accent:var(--lv-ok)}
.lv-metric.is-over{--lv-accent:var(--lv-warn)}
.lv-metric-top,.lv-card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.lv-metric-label{font-size:13px;font-weight:600;color:var(--dsw-alias-label-secondary);letter-spacing:.01em}
.lv-limit{font-size:11px;font-weight:550;color:var(--dsw-alias-label-tertiary);border:1px solid var(--dsw-alias-border-l2);border-radius:999px;padding:2px 8px;background:var(--dsw-alias-bg-layer-1)}
.lv-metric-value{font-size:34px;line-height:1.15;font-weight:650;letter-spacing:-.03em;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.lv-metric.is-over .lv-metric-value{color:var(--lv-warn)}
.lv-metric-value small{font-size:15px;font-weight:550;color:var(--dsw-alias-label-tertiary);margin-left:3px;letter-spacing:0}
.lv-gauge{position:relative;height:8px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-tertiary) 16%,transparent);margin:3px 0 2px}
.lv-gauge-fill{height:100%;border-radius:inherit;background:var(--lv-accent);transition:width .35s ease}
.lv-gauge-tick{position:absolute;top:-3px;width:2px;height:14px;margin-left:-1px;border-radius:2px;background:var(--dsw-alias-label-tertiary);opacity:.75}
.lv-metric-foot{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.lv-over-text{color:var(--lv-warn);font-weight:550}
.lv-card-head h4{font-size:14px;font-weight:620;color:var(--dsw-alias-label-primary)}
.lv-muted{font-size:12px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.lv-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:12px 18px;margin-top:13px}
.lv-fact{display:flex;flex-direction:column;gap:3px;min-width:0}
.lv-fact span{font-size:11px;color:var(--dsw-alias-label-tertiary);letter-spacing:.02em}
.lv-fact strong{font-size:13px;font-weight:550;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.lv-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:14px;align-items:stretch}
.lv-desc{font-size:12.5px;line-height:1.65;color:var(--dsw-alias-label-secondary);margin-top:7px}
.lv-card h5{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
.lv-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px}
.lv-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:34px;padding:0 13px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font-size:12.5px;font-weight:550;line-height:1.2;cursor:pointer;transition:background .15s,border-color .15s,opacity .15s;white-space:nowrap}
.lv-btn>svg{flex:none}
.lv-btn:hover:not(:disabled){border-color:color-mix(in srgb,var(--dsw-alias-label-tertiary) 40%,var(--dsw-alias-border-l2))}
.lv-btn:focus-visible,.lv-icon-btn:focus-visible,.lv-headbtn:focus-visible,.lv-log:focus-visible{outline:2px solid var(--lv-accent);outline-offset:2px}
.lv-btn:disabled{opacity:.42;cursor:not-allowed}
.lv-btn.primary{color:var(--lv-accent);border-color:color-mix(in srgb,var(--lv-accent) 38%,transparent);background:color-mix(in srgb,var(--lv-accent) 11%,transparent)}
.lv-btn.primary:hover:not(:disabled){background:color-mix(in srgb,var(--lv-accent) 18%,transparent)}
.lv-btn.warm{color:var(--lv-warn);border-color:color-mix(in srgb,var(--lv-warn) 36%,transparent);background:color-mix(in srgb,var(--lv-warn) 10%,transparent)}
.lv-btn.danger{color:var(--lv-err);border-color:color-mix(in srgb,var(--lv-err) 38%,transparent);background:color-mix(in srgb,var(--lv-err) 12%,transparent)}
.lv-refresh{flex:none}
.lv-divider{height:1px;background:var(--dsw-alias-border-l2);margin:15px 0 13px}
.lv-hint{font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-tertiary);margin-top:8px}
.lv-working{font-size:11.5px;color:var(--lv-accent)}
.lv-confirm{margin-top:11px;padding:11px 12px;border-radius:10px;border:1px solid color-mix(in srgb,var(--lv-warn) 36%,transparent);background:color-mix(in srgb,var(--lv-warn) 8%,var(--dsw-alias-bg-layer-2));font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-primary)}
.lv-confirm .lv-actions{margin-top:9px}
.lv-form{display:flex;align-items:flex-end;gap:10px;flex-wrap:wrap;margin-top:13px}
.lv-field{display:flex;flex-direction:column;gap:5px;font-size:11.5px;color:var(--dsw-alias-label-secondary);min-width:104px;flex:1}
.lv-input-wrap{display:flex;align-items:center;height:34px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);padding:0 9px;gap:4px}
.lv-input-wrap:focus-within{border-color:var(--lv-accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--lv-accent) 16%,transparent)}
.lv-input-wrap input{width:100%;min-width:0;border:0;outline:0;background:transparent;color:var(--dsw-alias-label-primary);font-size:13px;font-variant-numeric:tabular-nums;padding:0}
.lv-input-wrap b{font-size:12px;font-weight:500;color:var(--dsw-alias-label-tertiary)}
.lv-save{flex:none}
.lv-logs{padding-bottom:13px}
.lv-log-path{max-width:62%;text-align:right}
.lv-log{margin:11px 0 0;padding:11px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:11px/1.65 Consolas,"Cascadia Mono",ui-monospace,monospace;max-height:250px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;tab-size:2}
.lv-empty{display:flex;flex-direction:column;gap:9px;align-items:flex-start;padding:16px 18px;border-radius:14px;border:1px dashed color-mix(in srgb,var(--lv-warn) 45%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--lv-warn) 5%,var(--dsw-alias-bg-layer-2));font-size:13px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.lv-empty.small{padding:10px 0 0;border:0;background:transparent;border-radius:0}
.lv-empty strong{font-weight:550;color:var(--dsw-alias-label-primary)}
.lv-details{margin-top:6px;width:100%;font-size:12px}
.lv-details summary{cursor:pointer;color:var(--lv-accent);font-weight:500;user-select:none}
.lv-details pre,.lv-notice pre{margin:8px 0 0;padding:10px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font:11px/1.6 Consolas,"Cascadia Mono",ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto}
.lv-footer{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:2px 3px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.lv-loading{min-height:240px;align-items:center;justify-content:center;text-align:center;color:var(--dsw-alias-label-secondary)}
.lv-loading-mark{width:54px;height:54px;border-radius:16px;display:grid;place-items:center;color:var(--lv-accent);background:color-mix(in srgb,var(--lv-accent) 12%,transparent)}
.lv-loading strong{display:block;color:var(--dsw-alias-label-primary);font-size:15px;margin-bottom:4px}
.lv-headbtn{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 7px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:11.5px;line-height:1;cursor:pointer}
.lv-headbtn:hover{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary)}
@media(max-width:560px){.lv-panel{padding:16px 12px 28px}.lv-hero{padding:16px}.lv-hero h3{font-size:18px}.lv-log-path{max-width:100%;text-align:left}}
@media(prefers-reduced-motion:reduce){.lv-gauge-fill,.lv-btn{transition:none}}
`

    function apply(ctx) {
      ctxRef.get = name => (typeof ctx.get === 'function' ? ctx.get(name) : undefined)
      const boundT = ctx.locale.bind(NS)
      const previousT = translate
      ctx.effect(() => {
        const dispose = ctx.locale.register(NS, STRINGS)
        translate = boundT
        return () => {
          if (translate === boundT) translate = previousT
          dispose()
        }
      }, 'dsh-limt-vram: locale dictionaries')
      ctx.effect(() => {
        const style = document.createElement('style')
        style.setAttribute('data-plugin', 'dsh-limt-vram')
        style.textContent = CSS
        document.head.appendChild(style)
        return () => style.remove()
      }, 'dsh-limt-vram: panel styles')

      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section', id: 'limt-vram', order: 44, label: () => t('title'), locale: NS,
      }, Panel))

      if (typeof ctx.inject === 'function') {
        ctx.effect(() => ctx.inject(['sidebarRightTabs'], scoped => {
          const tabs = scoped.get ? scoped.get('sidebarRightTabs') : scoped.sidebarRightTabs
          if (!tabs || typeof tabs.register !== 'function') return
          return tabs.register({
            id: TAB_ID, kind: TAB_KIND, title: () => t('title'),
            guide: [{ id: `${TAB_ID}:guide`, order: 41, title: () => t('title'), description: () => t('subtitle'), icon: VramIcon }],
          })
        }), 'dsh-limt-vram: sidebar tab')
      }

      ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab', key: TAB_ID,
      }, Panel))

      ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities', id: 'dsh-limt-vram:open', order: 21, registrant: 'dsh-limt-vram',
      }, OpenButton))
    }

    return { inject: ['slots', 'locale'], apply }
  },
})
