#!/usr/bin/env node
// Serves the presets page on 127.0.0.1: the page reads everything known, saves the presets (create, edit, delete are one save of the whole file),
// asks what an apply would do, and applies. Node standard library only.
//   node presets-server.mjs --page <index.html> [--home <folder>]
import { randomBytes } from 'node:crypto'
import { statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'

import { apply, homeOf, load, parseData, preview, save, scan } from '../lib/core.mjs'

const IDLE_MS = 30 * 60 * 1000
const MAX_BODY = 256 * 1024

export function start({ page, home = homeOf(), log = line => process.stdout.write(line + '\n'), idleMs = IDLE_MS, exec } = {}) {
  const token = randomBytes(18).toString('base64url')
  let idle
  let busy = false
  // The code this server loaded stays in memory: once a file of it changes, it answers "stale" and leaves, so the next /presets page starts a fresh one.
  const files = [fileURLToPath(import.meta.url), fileURLToPath(new URL('../lib/core.mjs', import.meta.url))]
  const stamp = () => files.map(f => statSync(f).mtimeMs).join()
  const loaded = stamp()
  const touch = () => {
    clearTimeout(idle)
    idle = setTimeout(() => server.close(() => process.exit(0)), idleMs)
    idle.unref?.()
  }

  const server = createServer(async (req, res) => {
    const port = server.address().port
    const origin = `http://127.0.0.1:${port}`
    const send = (code, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' })
      res.end(body)
    }
    // Another site in the browser, or a DNS-rebinding name, never gets in: exact host, secret path, same origin for writes.
    if (req.headers.host !== `127.0.0.1:${port}`) return send(403, '{"error":"host"}')
    const url = new URL(req.url ?? '/', origin)
    const prefix = `/${token}/`
    if (!url.pathname.startsWith(prefix)) return send(404, '{"error":"not found"}')
    const route = url.pathname.slice(prefix.length)
    touch()
    if (stamp() !== loaded) {
      send(503, '{"error":"stale"}')
      return server.close(() => process.exit(0))
    }
    try {
      if (req.method === 'GET' && route === '') {
        res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
        return send(200, await readFile(page, 'utf8'), 'text/html; charset=utf-8')
      }
      if (req.method === 'GET' && route === 'api/state') {
        const { data, problems } = load(home)
        return send(200, JSON.stringify({ data, problems, catalog: scan(home), platform: process.platform }))
      }
      if (req.method === 'POST' && route.startsWith('api/')) {
        // Writes: this page only (the Origin of a form on another site is another one), and a header a form cannot send.
        if (req.headers.origin !== origin || req.headers['x-plugin-presets'] !== '1') return send(403, '{"error":"origin"}')
        let body = ''
        for await (const chunk of req) {
          body += chunk
          if (body.length > MAX_BODY) return send(413, '{"error":"too large"}')
        }
        let data
        try {
          data = JSON.parse(body)
        } catch {
          return send(400, '{"error":"not json"}')
        }
        if (route === 'api/save') {
          // Whatever the page sends is read as a file would be: invalid items and names are dropped, and said.
          if (!data?.data || typeof data.data !== 'object') return send(400, '{"error":"not presets"}')
          const { data: clean, problems } = parseData(JSON.stringify(data.data))
          save(home, { ...clean, applied: load(home).data.applied })
          log('SAVED')
          return send(200, JSON.stringify({ ok: true, problems, data: load(home).data }))
        }
        if (route === 'api/preview') {
          if (!Array.isArray(data?.names) || !data.names.every(n => typeof n === 'string')) return send(400, '{"error":"not names"}')
          const p = preview(home, data.names)
          return send(200, JSON.stringify({ unknown: p.unknown, text: p.text, flips: p.flips, skills: p.skills, mcp: p.mcp }))
        }
        if (route === 'api/apply') {
          if (!Array.isArray(data?.names) || !data.names.every(n => typeof n === 'string')) return send(400, '{"error":"not names"}')
          if (busy) return send(409, '{"error":"another change is running"}')
          busy = true
          try {
            const result = await apply(home, data.names, exec)
            log(`APPLIED ${result.ok ? 'ok' : 'failed'}`)
            return send(200, JSON.stringify(result))
          } finally {
            busy = false
          }
        }
      }
      return send(404, '{"error":"not found"}')
    } catch (error) {
      return send(500, JSON.stringify({ error: String(error?.message ?? error) }))
    }
  })

  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${server.address().port}/${token}/`
      log(`READY ${url}`)
      touch()
      resolve({ server, url })
    })
  })
}

const arg = name => {
  const i = process.argv.indexOf(name)
  return i > 0 ? process.argv[i + 1] : undefined
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const page = arg('--page')
  if (!page) {
    console.error('usage: presets-server.mjs --page <index.html> [--home <folder>]')
    process.exit(2)
  }
  start({ page, home: arg('--home') ?? homeOf() })
}
