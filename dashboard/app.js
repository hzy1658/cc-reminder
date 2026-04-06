// ── State ─────────────────────────────────────────────────────────────────────
const state = {
  sessions: {},
  activeId: null,
  ws: null,
  stats: null,
  activeTab: 'chat',
}

// ── DOM ───────────────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id)
const projectList  = $('project-list')
const viewHome     = $('view-home')
const viewSession  = $('view-session')
const wsDot        = $('ws-dot')

// ── Tab switching ─────────────────────────────────────────────────────────────
document.addEventListener('click', e => {
  const btn = e.target.closest('.tab-btn')
  if (!btn) return
  const tab = btn.dataset.tab
  state.activeTab = tab
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab))
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('hidden', p.id !== `tab-${tab}`))
  if (tab === 'chat' && state.activeId) loadChat(state.activeId)
})

// ── View routing ──────────────────────────────────────────────────────────────
function showHome() {
  viewHome.classList.remove('hidden')
  viewSession.classList.add('hidden')
  state.activeId = null
  $('btn-home').classList.add('active')
  document.querySelectorAll('.session-item').forEach(el => el.classList.remove('active'))
  renderStats()
}

function showSession(id) {
  viewHome.classList.add('hidden')
  viewSession.classList.remove('hidden')
  state.activeId = id
  $('btn-home').classList.remove('active')
  document.querySelectorAll('.session-item').forEach(el =>
    el.classList.toggle('active', el.dataset.id === id)
  )
  state.activeTab = 'chat'
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === 'chat'))
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('hidden', p.id !== 'tab-chat'))
  renderDetail(state.sessions[id])
  loadChat(id)
}

// ── WebSocket ─────────────────────────────────────────────────────────────────
function connect() {
  const ws = new WebSocket(`ws://${location.host}`)
  state.ws = ws

  ws.addEventListener('open', () => { wsDot.className = 'ws-dot connected' })
  ws.addEventListener('close', () => { wsDot.className = 'ws-dot disconnected'; setTimeout(connect, 2000) })
  ws.addEventListener('error', () => { wsDot.className = 'ws-dot disconnected' })

  ws.addEventListener('message', e => {
    const msg = JSON.parse(e.data)

    if (msg.type === 'snapshot') {
      msg.sessions.forEach(s => { state.sessions[s.id] = s })
      renderProjectList()
      if (!state.activeId) renderStats()
      return
    }
    if (msg.type === 'session_update') {
      state.sessions[msg.session.id] = msg.session
      renderProjectList()
      if (state.activeId === msg.session.id) renderDetail(msg.session)
      if (!state.activeId) refreshStatCards()
      return
    }
    if (msg.type === 'task_complete') {
      showToast(`✓ 任务完成！共 ${msg.toolCount ?? '?'} 步`)
      fetchStats()
    }
    if (msg.type === 'notification') showToast(msg.message)
  })
}

// ── Stats ─────────────────────────────────────────────────────────────────────
function fetchStats() {
  fetch('/api/stats').then(r => r.json()).then(data => {
    state.stats = data
    if (!state.activeId) renderStats()
  }).catch(() => {})
}

function renderStats() {
  if (!state.stats) { fetchStats(); return }
  const { daily, totals } = state.stats
  refreshStatCards()
  renderHeatmap(daily)
  renderTokenChart(daily)
  renderCacheRing(totals.cacheHit)
}

function refreshStatCards() {
  const all = Object.values(state.sessions)
  $('s-sessions').textContent = all.length
  const tok = all.reduce((n, s) => n + ((s.tokens?.input||0)+(s.tokens?.output||0)), 0)
  $('s-tokens').textContent = fmtK(tok)
  if (state.stats) $('s-cache').textContent = pct(state.stats.totals.cacheHit)
}

// ── Heatmap — GitHub contribution calendar style ──────────────────────────────
function renderHeatmap(daily) {
  const wrap = $('heatmap-wrap')
  wrap.innerHTML = ''

  const today = new Date(); today.setHours(0,0,0,0)

  // Start on Sunday of the week 51 weeks ago = 52 full weeks shown
  const thisSunday = new Date(today)
  thisSunday.setDate(today.getDate() - today.getDay())
  const start = new Date(thisSunday)
  start.setDate(start.getDate() - 51 * 7)

  // Build weeks
  const weeks = []
  const cursor = new Date(start)
  while (cursor <= today) {
    const week = []
    for (let d = 0; d < 7; d++) {
      week.push(cursor <= today ? new Date(cursor) : null)
      cursor.setDate(cursor.getDate() + 1)
    }
    weeks.push(week)
  }

  const lvl = n => n === 0 ? 0 : n <= 1 ? 1 : n <= 3 ? 2 : n <= 6 ? 3 : 4
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  const CELL_W = 13 // 11px cell + 2px gap
  const tooltip = $('hm-tooltip')

  // Outer container
  const container = document.createElement('div')
  container.className = 'hm-container'

  // Day-of-week labels
  const dayLabels = document.createElement('div')
  dayLabels.className = 'hm-day-labels'
  ;['', 'Mon', '', 'Wed', '', 'Fri', ''].forEach(name => {
    const el = document.createElement('div')
    el.className = 'hm-day-label'
    el.textContent = name
    dayLabels.appendChild(el)
  })
  container.appendChild(dayLabels)

  // Weeks area (month row + grid)
  const weeksArea = document.createElement('div')
  weeksArea.className = 'hm-weeks-area'

  // Month labels
  const monthRow = document.createElement('div')
  monthRow.className = 'hm-month-row'
  let lastMonth = -1
  weeks.forEach((week, wi) => {
    const firstReal = week.find(Boolean)
    if (!firstReal) return
    const m = firstReal.getMonth()
    if (m !== lastMonth) {
      lastMonth = m
      const label = document.createElement('span')
      label.className = 'hm-month-label'
      label.style.left = `${wi * CELL_W}px`
      label.textContent = MONTHS[m]
      monthRow.appendChild(label)
    }
  })
  weeksArea.appendChild(monthRow)

  // Cell grid
  const grid = document.createElement('div')
  grid.className = 'hm-grid'

  weeks.forEach(week => {
    const col = document.createElement('div')
    col.className = 'hm-week-col'
    week.forEach(day => {
      const cell = document.createElement('div')
      cell.className = 'hm-cell'
      if (day) {
        const key = fmtDate(day)
        const count = daily[key]?.sessions || 0
        cell.classList.add(`l${lvl(count)}`)

        const dateLabel = day.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
        const tipText = count === 0
          ? `${dateLabel}  ·  无会话`
          : `${dateLabel}  ·  ${count} 个会话`

        cell.addEventListener('mouseenter', () => {
          tooltip.textContent = tipText
          tooltip.classList.remove('hidden')
        })
        cell.addEventListener('mousemove', e => {
          tooltip.style.left = `${e.clientX}px`
          tooltip.style.top = `${e.clientY - 10}px`
        })
        cell.addEventListener('mouseleave', () => tooltip.classList.add('hidden'))
      } else {
        cell.classList.add('future')
      }
      col.appendChild(cell)
    })
    grid.appendChild(col)
  })

  weeksArea.appendChild(grid)
  container.appendChild(weeksArea)
  wrap.appendChild(container)

  // Legend
  const legend = document.createElement('div')
  legend.className = 'heatmap-legend'
  legend.innerHTML = `<span>少</span>${[0,1,2,3,4].map(l => `<div class="leg-cell l${l}"></div>`).join('')}<span>多</span>`
  wrap.appendChild(legend)
}

// ── Token trend chart ─────────────────────────────────────────────────────────
function renderTokenChart(daily) {
  const svg = $('token-chart')
  svg.innerHTML = ''
  const W = svg.parentElement.clientWidth - 40 || 400
  const H = 120
  const PAD = { top: 10, right: 10, bottom: 24, left: 38 }

  const days = []
  const today = new Date(); today.setHours(0,0,0,0)
  for (let i = 29; i >= 0; i--) {
    const d = new Date(today); d.setDate(d.getDate() - i)
    days.push(d)
  }

  const vals = days.map(d => daily[fmtDate(d)]?.tokens || 0)
  const maxV = Math.max(1, ...vals)

  const iW = W - PAD.left - PAD.right
  const iH = H - PAD.top - PAD.bottom

  const xOf = i => PAD.left + (i / (days.length - 1)) * iW
  const yOf = v => PAD.top + iH - (v / maxV) * iH

  const pts = vals.map((v, i) => `${xOf(i)},${yOf(v)}`).join(' ')
  const areaPath = `M${xOf(0)},${yOf(0)} ` +
    vals.map((v, i) => `L${xOf(i)},${yOf(v)}`).join(' ') +
    ` L${xOf(days.length-1)},${PAD.top+iH} L${xOf(0)},${PAD.top+iH} Z`

  const defs = `<defs><linearGradient id="tg" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#0071e3" stop-opacity="0.16"/>
    <stop offset="100%" stop-color="#0071e3" stop-opacity="0.01"/>
  </linearGradient></defs>`

  const area = `<path d="${areaPath}" fill="url(#tg)"/>`
  const line = `<polyline points="${pts}" fill="none" stroke="#0071e3" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`

  let xLabels = ''
  days.forEach((d, i) => {
    if (i % 7 === 0 || i === days.length - 1) {
      xLabels += `<text x="${xOf(i)}" y="${H - 4}" text-anchor="middle" font-size="9" fill="#aeaeb2">${d.getMonth()+1}/${d.getDate()}</text>`
    }
  })

  const yMax = `<text x="${PAD.left - 4}" y="${PAD.top + 4}" text-anchor="end" font-size="9" fill="#aeaeb2">${fmtK(maxV)}</text>`
  const yMid = `<text x="${PAD.left - 4}" y="${PAD.top + iH/2 + 3}" text-anchor="end" font-size="9" fill="#aeaeb2">${fmtK(maxV/2)}</text>`

  const gridLines = [0, 0.5, 1].map(f =>
    `<line x1="${PAD.left}" y1="${PAD.top + iH*(1-f)}" x2="${PAD.left+iW}" y2="${PAD.top + iH*(1-f)}" stroke="#f0f0f0" stroke-width="1"/>`
  ).join('')

  svg.setAttribute('viewBox', `0 0 ${W} ${H}`)
  svg.innerHTML = defs + gridLines + area + line + xLabels + yMax + yMid
}

// ── Cache ring ────────────────────────────────────────────────────────────────
function renderCacheRing(hitRate) {
  const ring = $('cache-ring')
  const p = Math.round(hitRate * 100)
  ring.style.background = `conic-gradient(#0071e3 0% ${p}%, #e5e7eb ${p}% 100%)`
  $('cache-pct').textContent = `${p}%`
  $('s-cache').textContent = `${p}%`
}

// ── Project list ──────────────────────────────────────────────────────────────
function renderProjectList() {
  const groups = {}
  for (const s of Object.values(state.sessions)) {
    const key = s.projectName || s.workDir || '未知项目'
    if (!groups[key]) groups[key] = []
    groups[key].push(s)
  }

  const sorted = Object.entries(groups).sort(([, a], [, b]) => {
    const la = Math.max(...a.map(s => new Date(s.startTime).getTime()))
    const lb = Math.max(...b.map(s => new Date(s.startTime).getTime()))
    return lb - la
  })

  const openGroups = new Set()
  document.querySelectorAll('.project-group.open').forEach(el => openGroups.add(el.dataset.key))
  if (openGroups.size === 0 && sorted.length > 0) openGroups.add(sorted[0][0])

  projectList.innerHTML = ''

  for (const [name, sessions] of sorted) {
    const isOpen = openGroups.has(name)
    const recentSessions = sessions.sort((a, b) =>
      new Date(b.startTime) - new Date(a.startTime)
    ).slice(0, 20)

    const activeCount = sessions.filter(s => s.status === 'active' || s.status === 'working').length

    const group = document.createElement('div')
    group.className = `project-group${isOpen ? ' open' : ''}`
    group.dataset.key = name
    group.innerHTML = `
      <div class="project-header">
        <span>📁</span>
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(name)}">${esc(shortName(name))}</span>
        ${activeCount ? `<span class="live-dot" style="margin-right:0"></span>` : ''}
        <span class="arrow">›</span>
      </div>
      <div class="project-sessions">
        ${recentSessions.map(s => `
          <div class="session-item${s.id === state.activeId ? ' active' : ''}" data-id="${s.id}">
            <div class="si-id">${s.id.slice(0,8)}…</div>
            <div class="si-meta">
              <span>${statusDot(s.status)}</span>
              <span>${relTime(s.startTime)}</span>
            </div>
          </div>`).join('')}
      </div>
    `

    group.querySelector('.project-header').addEventListener('click', () => {
      group.classList.toggle('open')
    })
    group.querySelectorAll('.session-item').forEach(el => {
      el.addEventListener('click', () => showSession(el.dataset.id))
    })

    projectList.appendChild(group)
  }
}

// ── Session detail ────────────────────────────────────────────────────────────
function renderDetail(session) {
  $('d-id').textContent = session.id.slice(0, 16) + '…'
  $('d-meta').innerHTML = `${session.projectName || session.workDir || ''}  ·  ${fmtDateTime(session.startTime)}`

  const os = overallStatus(session)
  const badge = $('d-badge')
  badge.className = `badge ${os}`
  badge.textContent = { active:'运行中', working:'执行中', completed:'已完成' }[os] || os

  const t = session.tokens || {}
  const dur = session.endTime
    ? fmtDur(new Date(session.endTime) - new Date(session.startTime))
    : session.startTime ? fmtDur(Date.now() - new Date(session.startTime)) : '—'
  $('d-duration').textContent = dur
  $('d-input').textContent = fmtK(t.input || 0)
  $('d-output').textContent = fmtK(t.output || 0)
  const denom = (t.input||0) + (t.cacheRead||0) + (t.cacheCreate||0)
  $('d-cache-hit').textContent = `缓存 ${denom > 0 ? pct(t.cacheRead / denom) : '—'}`

  renderAgentCards(session)
  renderTimeline(session)
}

// ── Chat ──────────────────────────────────────────────────────────────────────
function loadChat(id) {
  const el = $('chat-messages')
  el.innerHTML = '<div class="chat-loading">加载对话中…</div>'

  fetch(`/api/sessions/${id}/messages`)
    .then(r => r.json())
    .then(msgs => renderChat(msgs))
    .catch(() => { el.innerHTML = '<div class="chat-loading">加载失败</div>' })
}

function renderChat(messages) {
  const el = $('chat-messages')
  if (!messages.length) {
    el.innerHTML = '<div class="chat-loading">暂无对话内容</div>'
    return
  }

  el.innerHTML = messages.map(msg => {
    const isUser = msg.role === 'user'
    const avatar = isUser ? '👤' : '🐙'

    const textHtml = msg.text ? mdToHtml(msg.text) : ''

    const toolsHtml = msg.tools?.length
      ? `<div class="chat-tools">${msg.tools.map(t => `
          <div class="tool-chip">
            <span class="tool-chip-name">${esc(t.name)}</span>
            <span class="tool-chip-input">${esc(t.input)}</span>
          </div>`).join('')}</div>`
      : ''

    const bubbleContent = [textHtml, toolsHtml].filter(Boolean).join('')
    const timeStr = msg.time ? fmtTime(msg.time) : ''

    return `
      <div class="chat-msg ${msg.role}">
        <div class="chat-avatar">${avatar}</div>
        <div>
          <div class="chat-bubble">${bubbleContent}</div>
          ${timeStr ? `<div class="chat-time">${timeStr}</div>` : ''}
        </div>
      </div>`
  }).join('')

  el.scrollTop = el.scrollHeight
}

function mdToHtml(text) {
  let h = esc(text)
  h = h.replace(/```([^`]*?)```/gs, (_, code) =>
    `<pre style="background:rgba(0,0,0,0.04);border-radius:6px;padding:8px 10px;font-size:11px;margin:6px 0;overflow-x:auto;font-family:monospace">${code.trim()}</pre>`)
  h = h.replace(/`([^`]+)`/g, '<code style="background:rgba(0,0,0,0.06);padding:1px 4px;border-radius:4px;font-size:12px;font-family:monospace">$1</code>')
  h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  h = h.replace(/\n/g, '<br>')
  return h
}

function renderAgentCards(session) {
  const agents = Object.values(session.agents || {})
  const el = $('agent-cards')
  if (!agents.length) { el.innerHTML = '<div style="color:var(--text-xdim);font-size:12px">等待 agent…</div>'; return }

  el.innerHTML = agents.map(a => {
    const pct_ = a.status === 'completed' ? 100 : Math.min(95, a.tasks.length * 5)
    const taskEl = a.currentTask
      ? `<div class="agent-task"><div class="spinner"></div>${esc(a.currentTask)}</div>`
      : `<div class="agent-task" style="color:var(--text-xdim)">${a.status === 'completed' ? '已完成' : '待命'}</div>`
    return `
      <div class="agent-card ${a.status}">
        <div class="agent-header">
          <div>
            <div class="agent-label">${esc(a.label || a.id.slice(0,8))}</div>
            <div class="agent-type">${a.type === 'main' ? '主 Agent' : '子 Agent'}</div>
          </div>
          <span class="badge ${a.status}">${{active:'就绪',working:'执行中',completed:'完成'}[a.status]||a.status}</span>
        </div>
        ${taskEl}
        <div class="agent-progress">${a.tasks.length} 步操作</div>
        <div class="progress-bar"><div class="progress-fill" style="width:${pct_}%"></div></div>
      </div>`
  }).join('')
}

function renderTimeline(session) {
  const events = (session.events || []).slice().reverse().slice(0, 200)
  const el = $('timeline')
  if (!events.length) { el.innerHTML = '<div style="padding:12px;color:var(--text-xdim);font-size:12px">暂无事件</div>'; return }

  el.innerHTML = events.map(ev => {
    const dotClass = { tool_use:'dot-use', tool_result:'dot-result', stop:'dot-stop' }[ev.type] || 'dot-default'
    let body = `<span class="tl-tool">${ev.type}</span>`
    if (ev.tool) body += ` — ${esc(ev.tool)}`
    if (!ev.success && ev.type === 'tool_result') body += ' <span style="color:var(--red)">✗</span>'
    return `
      <div class="tl-event">
        <span class="tl-time">${fmtTime(ev.time)}</span>
        <div class="tl-dot ${dotClass}"></div>
        <div class="tl-body">${body}</div>
      </div>`
  }).join('')
}

// ── Toast ─────────────────────────────────────────────────────────────────────
function showToast(text) {
  const t = document.createElement('div')
  t.className = 'toast'
  t.textContent = text
  document.body.appendChild(t)
  requestAnimationFrame(() => t.classList.add('show'))
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300) }, 3500)
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function overallStatus(s) {
  const agents = Object.values(s.agents || {})
  if (!agents.length) return s.status || 'active'
  if (agents.every(a => a.status === 'completed')) return 'completed'
  if (agents.some(a => a.status === 'working'))    return 'working'
  return 'active'
}

function statusDot(status) {
  return { active:'🔵', working:'🟡', completed:'🟢' }[status] || '⚪'
}

function fmtK(n) {
  if (n >= 1e6) return (n/1e6).toFixed(1) + 'M'
  if (n >= 1e3) return (n/1e3).toFixed(1) + 'k'
  return String(n)
}

function pct(v) { return `${Math.round((v||0)*100)}%` }

function fmtDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}

function fmtTime(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('zh-CN', { hour:'2-digit', minute:'2-digit', second:'2-digit' })
}

function fmtDateTime(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('zh-CN', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' })
}

function fmtDur(ms) {
  if (!ms || ms < 0) return '—'
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  const rem = s % 60
  if (m < 60) return `${m}m ${rem}s`
  return `${Math.floor(m/60)}h ${m%60}m`
}

function relTime(iso) {
  if (!iso) return ''
  const diff = Date.now() - new Date(iso)
  const m = Math.floor(diff / 60000)
  if (m < 1)  return '刚刚'
  if (m < 60) return `${m}m 前`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h 前`
  return `${Math.floor(h/24)}d 前`
}

function shortName(name) {
  const parts = name.split('/')
  return parts[parts.length - 1] || name
}

function esc(s) {
  return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
}

// ── Init ──────────────────────────────────────────────────────────────────────
connect()
wsDot.className = 'ws-dot connecting'

fetch('/api/sessions').then(r => r.json()).then(list => {
  list.forEach(s => { state.sessions[s.id] = s })
  renderProjectList()
  renderStats()
}).catch(() => {})

fetchStats()
