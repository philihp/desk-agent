// Renews the Claude Code token the normal way: when the usage endpoint says
// that the token has expired (Q2), desk-agent runs Claude Code one time with
// a very short prompt. Claude Code renews its own token in the Keychain, as
// it does for each use. desk-agent still never reads the refresh token and
// never writes the Keychain item.
//
// Safeguard: at most one attempt each renew.minHours (default 6), also over
// restarts. The time of the attempt is written to renew.stateFile BEFORE the
// run, so a crash or a hang still counts as an attempt.

import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, join, delimiter } from 'node:path'
import { tmpdir } from 'node:os'
import { includes, find, reject, isNil, uniq, pipe, split, head, trim, defaultTo } from 'ramda'

// ---------- pure ----------

// Only an expired token. Q1 (no token) and Q3 (token refused) need a new
// sign-in, which a run of Claude Code cannot do without you.
export const RENEW_CODES = Object.freeze(['Q2'])

export const HOUR_MS = 3600000

export const shouldRenew = ({ code, nowMs, lastAttemptMs, running }, { enabled, minHours }) =>
  Boolean(enabled) &&
  !running &&
  includes(code, RENEW_CODES) &&
  (!Number.isFinite(lastAttemptMs) || nowMs - lastAttemptMs >= minHours * HOUR_MS)

// When the next attempt is possible (ms), or undefined if no attempt was made.
export const nextAttemptMs = (lastAttemptMs, minHours) =>
  Number.isFinite(lastAttemptMs) ? lastAttemptMs + minHours * HOUR_MS : undefined

// Places where the claude command usually is. launchd gives desk-agent only
// a short PATH, so it does not find `claude` by name.
export const claudeCandidates = (home, configured) =>
  reject(isNil, [
    configured,
    join(home, '.local', 'bin', 'claude'),
    join(home, '.claude', 'local', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
  ])

export const findClaude = (exists) => find(exists)

// PATH for the run: the folder of claude and of node first (an npm install of
// claude starts with `#!/usr/bin/env node`), then the PATH that we have.
export const runPath = (command, nodePath, path) =>
  uniq(reject(isNil, [dirname(command), dirname(nodePath), ...(path ?? '').split(delimiter)]))
    .filter((part) => part !== '')
    .join(delimiter)

// The first line of an error text, for the log. Never the whole output.
export const firstLine = pipe(defaultTo(''), String, split('\n'), head, trim)

// ---------- I/O ----------

export const readLastAttempt = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')).lastAttemptMs
  } catch {
    return undefined
  }
}

export const writeLastAttempt = (file, nowMs) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify({ lastAttemptMs: nowMs, at: new Date(nowMs).toISOString() })}\n`)
}

export const locateClaude = (home, configured) => findClaude(existsSync)(claudeCandidates(home, configured))

// -> { ok: true } or { ok: false, error }. The prompt output is not kept.
// The run is in the temporary folder, so no project CLAUDE.md or hooks load.
export const runClaude = ({ command, args, timeoutSeconds }) =>
  new Promise((resolve) =>
    execFile(
      command,
      args,
      {
        cwd: tmpdir(),
        timeout: timeoutSeconds * 1000,
        env: { ...process.env, PATH: runPath(command, process.execPath, process.env.PATH) },
      },
      (error, _stdout, stderr) =>
        resolve(
          error
            ? { ok: false, error: error.killed ? `stopped after ${timeoutSeconds} s` : firstLine(stderr) || firstLine(error.message) }
            : { ok: true },
        ),
    ),
  )
