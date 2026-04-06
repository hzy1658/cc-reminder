const pet        = document.getElementById('pet')
const root       = document.getElementById('root')
const bubble     = document.getElementById('bubble')
const bubbleIcon = document.getElementById('bubble-icon')
const bubbleText = document.getElementById('bubble-text')

// ── Drag ──────────────────────────────────────────────────────────────────────
let dragState = null
let clickStart = { x: 0, y: 0 }

pet.addEventListener('mousedown', async (e) => {
  if (e.button !== 0) return
  clickStart = { x: e.screenX, y: e.screenY }
  const [wx, wy] = await window.ccAPI.getWindowPos()
  dragState = { startX: e.screenX - wx, startY: e.screenY - wy }
  document.body.classList.add('dragging')
})

document.addEventListener('mousemove', (e) => {
  if (!dragState) return
  window.ccAPI.moveWindow(e.screenX - dragState.startX, e.screenY - dragState.startY)
})

document.addEventListener('mouseup', (e) => {
  if (!dragState) return
  const dx = Math.abs(e.screenX - clickStart.x)
  const dy = Math.abs(e.screenY - clickStart.y)
  dragState = null
  document.body.classList.remove('dragging')
  if (dx < 5 && dy < 5) {
    window.ccAPI.openDashboard()
    showBubble('info', '正在打开看板…')
  }
})

// ── Bubble ────────────────────────────────────────────────────────────────────
let bubbleTimer = null

function showBubble(kind, text) {
  const icons  = { success: '🎉', warning: '⚠️', info: 'ℹ️' }
  const colors = { success: '#34d399', warning: '#fbbf24', info: '#60a5fa' }
  bubbleText.textContent = text
  bubbleIcon.textContent = icons[kind] || '✦'
  bubbleIcon.style.color = colors[kind] || '#a78bfa'
  bubble.classList.remove('hidden')
  if (bubbleTimer) clearTimeout(bubbleTimer)
  bubbleTimer = setTimeout(() => bubble.classList.add('hidden'), 5000)
}

// ── Pet state ─────────────────────────────────────────────────────────────────
const STATES = ['idle', 'working', 'waiting', 'celebrating']

function applyState(state) {
  if (!STATES.includes(state)) return
  STATES.forEach(s => root.classList.remove(`state-${s}`))
  root.classList.add(`state-${state}`)
}

// ── Celebrate burst ───────────────────────────────────────────────────────────
function celebrate() {
  root.classList.add('celebrating')
  setTimeout(() => root.classList.remove('celebrating'), 2000)
}

// ── IPC from main process ─────────────────────────────────────────────────────
window.ccAPI.onNotification((data) => {
  showBubble(data.kind, data.message)
  if (data.kind === 'success') celebrate()
})

window.ccAPI.onPetState((state) => {
  applyState(state)
  if (state === 'waiting') {
    showBubble('warning', '需要授权，请查看终端')
  }
})

// ── Init ──────────────────────────────────────────────────────────────────────
applyState('idle')
setTimeout(() => showBubble('info', '点我查看任务看板 👆'), 1200)
