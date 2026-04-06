const { app, BrowserWindow, ipcMain, shell, screen, Tray, Menu, nativeImage } = require('electron')
const path = require('path')
const os = require('os')
const http = require('http')
const express = require('express')
const { WebSocketServer } = require('ws')
const fs = require('fs')

const PORT = 3142
const DATA_DIR = path.join(__dirname, 'data')
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json')
const CLAUDE_PROJECTS = path.join(os.homedir(), '.claude', 'projects')
const CLAUDE_SETTINGS = path.join(os.homedir(), '.claude', 'settings.json')
const HOOK_SCRIPT = path.join(__dirname, 'hooks', 'notify.js')

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })

// ── Session storage ──────────────────────────────────────────────────────────
let sessions = {}
try {
  if (fs.existsSync(SESSIONS_FILE)) {
    sessions = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'))
    // All persisted sessions are historical — mark completed
    for (const s of Object.values(sessions)) {
      s.status = 'completed'
      for (const a of Object.values(s.agents || {})) {
        a.status = 'completed'
        a.currentTask = null
      }
    }
  }
} catch (e) { sessions = {} }

function saveSessions() {
  try { fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2)) } catch (e) {}
}

function sanitize(s) {
  const { _filePath, ...rest } = s
  return rest
}

// ── Express + WebSocket server ───────────────────────────────────────────────
const expressApp = express()
expressApp.use(express.json())
expressApp.use(express.static(path.join(__dirname, 'dashboard')))

const server = http.createServer(expressApp)
const wss = new WebSocketServer({ server })

function broadcast(data) {
  const msg = JSON.stringify(data)
  wss.clients.forEach(c => { if (c.readyState === 1) c.send(msg) })
}

wss.on('connection', ws => {
  ws.send(JSON.stringify({ type: 'snapshot', sessions: Object.values(sessions).map(sanitize) }))
})

// ── REST API ─────────────────────────────────────────────────────────────────
expressApp.get('/api/sessions', (req, res) => {
  res.json(Object.values(sessions).map(sanitize).sort((a, b) =>
    new Date(b.startTime) - new Date(a.startTime)
  ))
})

expressApp.get('/api/sessions/:id', (req, res) => {
  const s = sessions[req.params.id]
  if (!s) return res.status(404).json({ error: 'not found' })
  res.json(sanitize(s))
})

expressApp.get('/api/sessions/:id/messages', (req, res) => {
  const s = sessions[req.params.id]
  if (!s) return res.status(404).json({ error: 'not found' })
  const filePath = s._filePath || resolveJSONLPath(req.params.id)
  if (!filePath || !fs.existsSync(filePath)) return res.json([])

  const messages = []
  try {
    for (const line of fs.readFileSync(filePath, 'utf8').split('\n')) {
      if (!line.trim()) continue
      let entry
      try { entry = JSON.parse(line) } catch (_) { continue }
      if (entry.type !== 'user' && entry.type !== 'assistant') continue

      const rawContent = entry.message?.content
      const items = Array.isArray(rawContent)
        ? rawContent
        : typeof rawContent === 'string' ? [{ type: 'text', text: rawContent }] : []

      const textBlocks  = items.filter(c => c.type === 'text' && c.text?.trim())
      const toolUses    = items.filter(c => c.type === 'tool_use')
      const toolResults = items.filter(c => c.type === 'tool_result')

      if (toolResults.length > 0 && textBlocks.length === 0 && toolUses.length === 0) continue
      if (textBlocks.length === 0 && toolUses.length === 0) continue

      messages.push({
        role: entry.type === 'assistant' ? 'assistant' : 'user',
        time: entry.timestamp || null,
        text: textBlocks.map(t => t.text).join('\n\n'),
        tools: toolUses.map(t => ({
          name: t.name,
          input: JSON.stringify(t.input || {}).slice(0, 300),
        })),
      })
    }
  } catch (e) {
    return res.status(500).json({ error: e.message })
  }
  res.json(messages)
})

expressApp.get('/api/stats', (req, res) => {
  const daily = {}
  let totalSessions = 0, totalTokens = 0, totalCacheRead = 0, totalInput = 0, totalCacheCreate = 0

  for (const s of Object.values(sessions)) {
    const day = (s.startTime || '').slice(0, 10)
    if (!day) continue
    if (!daily[day]) daily[day] = { sessions: 0, tokens: 0, cacheRead: 0, input: 0 }
    daily[day].sessions++
    totalSessions++
    const t = s.tokens
    if (t) {
      const tok = (t.input || 0) + (t.output || 0)
      daily[day].tokens    += tok
      daily[day].cacheRead += t.cacheRead || 0
      daily[day].input     += t.input || 0
      totalTokens      += tok
      totalCacheRead   += t.cacheRead || 0
      totalInput       += t.input || 0
      totalCacheCreate += t.cacheCreate || 0
    }
  }

  const denom = totalCacheRead + totalInput + totalCacheCreate
  res.json({ daily, totals: { sessions: totalSessions, tokens: totalTokens, cacheHit: denom > 0 ? totalCacheRead / denom : 0 } })
})

// ── Pet state ────────────────────────────────────────────────────────────────
let petCelebrateTimer = null

function sendPetState(state) {
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send('pet_state', state)
  }
}

function computePetState() {
  for (const s of Object.values(sessions)) {
    if (s.status !== 'active') continue
    for (const a of Object.values(s.agents)) {
      if (a.status === 'working') return 'working'
    }
    return 'working'
  }
  return 'idle'
}

// ── Hook endpoint (called by hooks/notify.js) ────────────────────────────────
expressApp.post('/api/hook', (req, res) => {
  handleHookEvent(req.body)
  res.json({ ok: true })
})

function handleHookEvent(payload) {
  const { session_id, hook_event_name, tool_name, message, cwd, transcript_path } = payload
  if (!session_id) return

  // Ensure session exists
  if (!sessions[session_id]) {
    sessions[session_id] = {
      id: session_id,
      startTime: new Date().toISOString(),
      endTime: null,
      status: 'active',
      workDir: cwd || '',
      projectName: projectNameFromCwd(cwd || ''),
      agents: {},
      events: [],
      tokens: null,
    }
  }

  const session = sessions[session_id]
  // Keep workDir updated
  if (cwd && !session.workDir) { session.workDir = cwd; session.projectName = projectNameFromCwd(cwd) }

  const agentId = payload.agent_id || session_id
  if (!session.agents[agentId]) {
    const subCount = Object.keys(session.agents).filter(k => k.includes(':sub')).length
    const isSub = agentId !== session_id
    session.agents[agentId] = {
      id: agentId,
      type: isSub ? 'subagent' : 'main',
      label: isSub ? `Sub-agent ${subCount + 1}` : 'Main Agent',
      status: 'active',
      currentTask: null,
      tasks: [],
      startTime: new Date().toISOString(),
    }
  }

  const agent = session.agents[agentId]

  switch (hook_event_name) {
    case 'PreToolUse':
      session.status = 'active'
      agent.status = 'working'
      agent.currentTask = tool_name || 'working…'
      session.events.push({ time: new Date().toISOString(), type: 'tool_use', tool: tool_name, agentId })
      sendPetState('working')
      break

    case 'PostToolUse':
      agent.tasks.push({ tool: tool_name, time: new Date().toISOString(), success: !payload.tool_response?.error })
      agent.currentTask = null
      agent.status = 'active'
      session.events.push({ time: new Date().toISOString(), type: 'tool_result', tool: tool_name, success: true, agentId })
      sendPetState('working')
      break

    case 'Stop':
    case 'SubagentStop': {
      agent.status = 'completed'
      agent.currentTask = null
      agent.endTime = new Date().toISOString()

      if (hook_event_name === 'Stop') {
        session.status = 'completed'
        session.endTime = new Date().toISOString()

        // Read final token counts from the JSONL transcript
        const tpPath = transcript_path || resolveJSONLPath(session_id)
        if (tpPath) {
          enrichTokensFromJSONL(session, tpPath)
          session._filePath = tpPath
        }

        saveSessions()
        broadcast({ type: 'session_update', session: sanitize(session) })
        const toolCount = Object.values(session.agents).reduce((n, a) => n + a.tasks.length, 0)
        broadcast({ type: 'task_complete', session_id, toolCount })

        sendPetState('celebrating')
        if (petCelebrateTimer) clearTimeout(petCelebrateTimer)
        petCelebrateTimer = setTimeout(() => sendPetState(computePetState()), 4000)

        if (petWindow && !petWindow.isDestroyed()) {
          petWindow.webContents.send('notification', {
            kind: 'success',
            message: `任务完成！共执行 ${toolCount} 步操作`,
          })
        }
        return
      }
      break
    }

    case 'Notification':
      if (message) {
        session.events.push({ time: new Date().toISOString(), type: 'notification', message, agentId })
        broadcast({ type: 'notification', session_id, message })
        sendPetState('waiting')
        if (petWindow && !petWindow.isDestroyed()) {
          petWindow.webContents.send('notification', { kind: 'info', message })
        }
      }
      break
  }

  saveSessions()
  broadcast({ type: 'session_update', session: sanitize(session) })
}

// ── JSONL helpers ────────────────────────────────────────────────────────────
function resolveJSONLPath(sessionId) {
  // Search all project dirs for <sessionId>.jsonl
  try {
    for (const proj of fs.readdirSync(CLAUDE_PROJECTS)) {
      const candidate = path.join(CLAUDE_PROJECTS, proj, `${sessionId}.jsonl`)
      if (fs.existsSync(candidate)) return candidate
    }
  } catch (_) {}
  return null
}

function enrichTokensFromJSONL(session, filePath) {
  try {
    const tokens = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0 }
    for (const line of fs.readFileSync(filePath, 'utf8').split('\n')) {
      if (!line.trim()) continue
      let entry
      try { entry = JSON.parse(line) } catch (_) { continue }
      if (entry.type === 'assistant' && entry.message?.usage) {
        const u = entry.message.usage
        tokens.input      += u.input_tokens || 0
        tokens.output     += u.output_tokens || 0
        tokens.cacheRead  += u.cache_read_input_tokens || 0
        tokens.cacheCreate+= u.cache_creation_input_tokens || 0
      }
    }
    session.tokens = tokens
  } catch (_) {}
}

function projectNameFromCwd(cwd) {
  if (!cwd) return '未知项目'
  return path.basename(cwd)
}

// ── Load historical sessions from JSONL (ALL marked completed) ───────────────
function loadHistoricalSessions() {
  if (!fs.existsSync(CLAUDE_PROJECTS)) return
  const STALE_MS = 2 * 60 * 1000 // 2 minutes
  const files = []
  try {
    for (const proj of fs.readdirSync(CLAUDE_PROJECTS)) {
      const dir = path.join(CLAUDE_PROJECTS, proj)
      try {
        if (!fs.statSync(dir).isDirectory()) continue
        for (const f of fs.readdirSync(dir)) {
          if (!f.endsWith('.jsonl')) continue
          const fp = path.join(dir, f)
          files.push({ fp, mtime: fs.statSync(fp).mtimeMs })
        }
      } catch (_) {}
    }
  } catch (_) {}

  files.sort((a, b) => b.mtime - a.mtime)

  for (const { fp, mtime } of files.slice(0, 50)) {
    const isStale = Date.now() - mtime > STALE_MS
    loadJSONLFile(fp, isStale)
  }

  saveSessions()
  broadcast({ type: 'snapshot', sessions: Object.values(sessions).map(sanitize) })
  console.log(`[history] Loaded ${Object.keys(sessions).length} sessions`)
}

function loadJSONLFile(filePath, forceCompleted) {
  try {
    for (const line of fs.readFileSync(filePath, 'utf8').split('\n')) {
      if (!line.trim()) continue
      let entry
      try { entry = JSON.parse(line) } catch (_) { continue }

      const sessionId = entry.sessionId
      if (!sessionId) continue

      if (!sessions[sessionId]) {
        const projectDir = path.dirname(filePath)
        const rawName = path.basename(projectDir)
        // Strip leading C--Users-<user>- prefix
        const projectName = rawName.replace(/^[A-Z]--Users-[^-]+-/, '').replace(/-/g, '/') || rawName

        sessions[sessionId] = {
          id: sessionId,
          startTime: entry.timestamp || null,
          endTime: null,
          status: forceCompleted ? 'completed' : 'active',
          workDir: entry.cwd || '',
          projectName,
          agents: { [sessionId]: { id: sessionId, type: 'main', label: 'Main Agent', status: forceCompleted ? 'completed' : 'active', currentTask: null, tasks: [], startTime: entry.timestamp || null } },
          events: [],
          tokens: null,
          _filePath: filePath,
        }
      }

      const session = sessions[sessionId]
      session._filePath = filePath

      // Always force old files to completed
      if (forceCompleted) {
        session.status = 'completed'
        for (const a of Object.values(session.agents)) { a.status = 'completed'; a.currentTask = null }
      }

      // Track token data
      if (entry.type === 'assistant' && entry.message?.usage) {
        const u = entry.message.usage
        session.tokens = session.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheCreate: 0 }
        session.tokens.input      += u.input_tokens || 0
        session.tokens.output     += u.output_tokens || 0
        session.tokens.cacheRead  += u.cache_read_input_tokens || 0
        session.tokens.cacheCreate+= u.cache_creation_input_tokens || 0
      }

      // Set endTime from last entry's timestamp
      if (entry.timestamp) session.endTime = entry.timestamp
    }
  } catch (e) {
    console.error('[history] Failed to load', filePath, e.message)
  }
}

// ── Auto-install hooks into ~/.claude/settings.json ──────────────────────────
function installHooks() {
  try {
    let settings = {}
    if (fs.existsSync(CLAUDE_SETTINGS)) {
      try { settings = JSON.parse(fs.readFileSync(CLAUDE_SETTINGS, 'utf8')) } catch (_) {}
    }

    if (!settings.hooks) settings.hooks = {}

    const cmd = `node "${HOOK_SCRIPT.replace(/\\/g, '\\\\')}"`
    const entry = { hooks: [{ type: 'command', command: cmd }] }

    const events = ['PreToolUse', 'PostToolUse', 'Stop', 'SubagentStop', 'Notification']
    let changed = false

    for (const ev of events) {
      if (!settings.hooks[ev]) {
        settings.hooks[ev] = [entry]
        changed = true
      } else {
        const already = settings.hooks[ev].some(e =>
          e.hooks?.some(h => h.command?.includes('cc-reminder'))
        )
        if (!already) {
          settings.hooks[ev].push(entry)
          changed = true
        }
      }
    }

    if (changed) {
      fs.writeFileSync(CLAUDE_SETTINGS, JSON.stringify(settings, null, 2))
      console.log('[hooks] Installed hooks into', CLAUDE_SETTINGS)
    } else {
      console.log('[hooks] Already installed')
    }
  } catch (e) {
    console.error('[hooks] Failed to install:', e.message)
  }
}

server.listen(PORT, '127.0.0.1', () => {
  console.log(`CC Reminder → http://localhost:${PORT}`)
})

// ── Electron ──────────────────────────────────────────────────────────────────
let petWindow, tray

function buildTrayIcon() {
  const size = 16
  const raw = Buffer.alloc(size * size * 4)
  const cx = size / 2, cy = size / 2, r = 6
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2)
      if (d < r) {
        const i = (y * size + x) * 4
        raw[i] = 124; raw[i+1] = 58; raw[i+2] = 237; raw[i+3] = 255
      }
    }
  }
  return nativeImage.createFromBuffer(raw, { width: size, height: size })
}

function createTray() {
  try {
    tray = new Tray(buildTrayIcon())
    tray.setToolTip('CC Reminder')
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '打开任务看板', click: () => shell.openExternal(`http://localhost:${PORT}`) },
      { type: 'separator' },
      { label: '退出', click: () => { app.isQuitting = true; app.quit() } },
    ]))
    tray.on('double-click', () => shell.openExternal(`http://localhost:${PORT}`))
  } catch (e) {
    console.error('[tray] Failed:', e.message)
  }
}

function createPetWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  petWindow = new BrowserWindow({
    width: 160, height: 260,
    x: width - 190, y: height - 290,
    transparent: true, frame: false,
    alwaysOnTop: true, skipTaskbar: true,
    resizable: false, hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false,
    },
  })
  petWindow.loadFile(path.join(__dirname, 'pet', 'index.html'))
  petWindow.setAlwaysOnTop(true, 'pop-up-menu')
  petWindow.on('close', e => { if (!app.isQuitting) e.preventDefault() })
  if (process.argv.includes('--dev')) petWindow.webContents.openDevTools({ mode: 'detach' })
}

ipcMain.on('move-window', (_e, { x, y }) => { if (petWindow) petWindow.setPosition(Math.round(x), Math.round(y)) })
ipcMain.on('open-dashboard', () => shell.openExternal(`http://localhost:${PORT}`))
ipcMain.handle('get-window-pos', () => petWindow ? petWindow.getPosition() : [0, 0])

app.whenReady().then(() => {
  installHooks()           // Auto-configure ~/.claude/settings.json
  loadHistoricalSessions() // Load history, all marked completed
  createPetWindow()
  createTray()
})

app.on('before-quit', () => { app.isQuitting = true })
app.on('window-all-closed', () => { /* keep running in tray */ })
