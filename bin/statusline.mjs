#!/usr/bin/env node
// Claude Code status line command.
// Claude Code runs it with a JSON object on stdin. It saves the usage limits
// (rate_limits.five_hour and rate_limits.seven_day) for desk-agent, then
// prints one status line.
//
// To keep your own status line, set DESK_AGENT_STATUSLINE_NEXT to its
// command. This program then prints that command's output instead.
//
// ~/.claude/settings.json:
//   "statusLine": { "type": "command", "command": "/path/to/desk-agent/bin/statusline.mjs" }

import { homedir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { loadConfig } from '../src/config.mjs'
import { limitsFromStatusline, mergeLimits, statusText } from '../src/quota/limits.mjs'
import { readLimits, writeLimits } from '../src/quota/store.mjs'

const readStdin = () =>
  new Promise((resolve) => {
    const chunks = []
    process.stdin.on('data', (chunk) => chunks.push(chunk))
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
  })

const raw = await readStdin()
const input = (() => {
  try {
    return JSON.parse(raw)
  } catch {
    return {}
  }
})()

const { quota } = loadConfig(process.env, homedir())
const fresh = limitsFromStatusline(input)
const limits = Object.keys(fresh).length ? mergeLimits(readLimits(quota.file), fresh) : readLimits(quota.file)
if (Object.keys(fresh).length) {
  try {
    writeLimits(quota.file, limits)
  } catch {
    // The status line must not fail because of the file.
  }
}

const next = process.env.DESK_AGENT_STATUSLINE_NEXT
process.stdout.write(
  next
    ? execFileSync('/bin/sh', ['-c', next], { input: raw, encoding: 'utf8', timeout: 5000 })
    : `${input?.model?.display_name ?? 'Claude'} | ${statusText(limits, Date.now()) || 'no limits yet'}\n`,
)
