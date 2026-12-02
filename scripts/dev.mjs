import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * `npm run dev` starts the Vite frontend and the Fastify API together, because
 * the server-backed tools (unlock, protect, sign, repair, redact, PDF to
 * PowerPoint/Excel) proxy through Vite. Without the API the proxy answers 502
 * and every one of those tools looks broken.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const API = 'http://127.0.0.1:3001/api/health'
const children = []
let stopping = false

function shutdown(code = 0) {
  if (stopping) return
  stopping = true
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM')
  }
  process.exitCode = code
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

function start(name, args) {
  const child = spawn(process.execPath, args, {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
  })
  children.push(child)
  child.on('exit', (code, signal) => {
    if (stopping) return
    console.error(`\n${name} stopped (${signal ?? code}). Shutting down.`)
    shutdown(code ?? 1)
  })
  return child
}

async function apiIsUp() {
  try {
    const response = await fetch(API, { signal: AbortSignal.timeout(800) })
    return response.ok
  } catch {
    return false
  }
}

async function waitForApi(timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await apiIsUp()) return true
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  return false
}

if (await apiIsUp()) {
  console.log('PDF API already running at http://127.0.0.1:3001')
} else {
  start('PDF API', ['server/index.ts'])
  if (!(await waitForApi())) {
    console.warn('PDF API did not answer in time; server-backed tools may fail.')
  }
}

start('Vite', ['node_modules/vite/bin/vite.js'])
