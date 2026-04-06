#!/usr/bin/env node
/**
 * Claude Code hook script.
 * Reads the hook payload from stdin and POSTs it to the local CC Reminder server.
 * Add this to ~/.claude/settings.json hooks for PreToolUse, PostToolUse, Stop, Notification.
 */

const http = require('http')

let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => { raw += chunk })
process.stdin.on('end', () => {
  let payload = {}
  try { payload = JSON.parse(raw) } catch (_) {}

  const body = Buffer.from(JSON.stringify(payload))

  const req = http.request({
    hostname: '127.0.0.1',
    port: 3142,
    path: '/api/hook',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': body.length,
    },
  }, () => process.exit(0))

  req.on('error', () => process.exit(0))  // fail silently — never block Claude Code
  req.setTimeout(2000, () => { req.destroy(); process.exit(0) })
  req.write(body)
  req.end()
})
