// Second quota source: the undocumented usage endpoint that Claude Code's own
// usage view uses. It works when you use Claude from the desktop app or the
// web, where no status line runs. It is NOT documented by Anthropic and can
// change or stop without warning; the status line stays the first source.
//
//   GET https://api.anthropic.com/api/oauth/usage
//   Authorization: Bearer <Claude Code OAuth access token>
//   anthropic-beta: oauth-2025-04-20
//   -> { "five_hour": { "utilization": 42, "resets_at": "2026-...Z" }, "seven_day": { ... } }
//
// The token comes from the Keychain item that Claude Code keeps
// ("Claude Code-credentials"). desk-agent only reads it: it never refreshes
// or writes it, because refresh tokens rotate and that could sign Claude Code out.

import { execFile } from 'node:child_process'
import { pipe, pick, map, reject, isNil, clamp, pathOr } from 'ramda'

export const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'

// ---------- pure ----------

// Error codes, shown on the clock as "QUOTA ERR Q1". README.md says what to do.
export const QUOTA_ERRORS = Object.freeze({
  Q1: 'no Claude Code token in the Keychain, or no access to it',
  Q2: 'the Claude Code token has expired',
  Q3: 'the usage endpoint refused the token',
  Q4: 'the usage endpoint changed or is gone',
  Q5: 'no network connection to the usage endpoint',
})

// HTTP status -> error code
export const codeForStatus = (status) => (status === 401 || status === 403 ? 'Q3' : 'Q4')

const toWindow = (raw) =>
  typeof raw?.utilization === 'number' && Number.isFinite(raw.utilization)
    ? reject(isNil, {
        used: clamp(0, 100, raw.utilization),
        resetsAt: Number.isFinite(Date.parse(raw.resets_at)) ? Math.floor(Date.parse(raw.resets_at) / 1000) : undefined,
      })
    : undefined

// API response -> the same shape as limits.json: { five_hour?: { used, resetsAt? }, seven_day?: ... }
export const limitsFromUsageApi = pipe(
  (body) => body ?? {},
  pick(['five_hour', 'seven_day']),
  map(toWindow),
  reject(isNil),
)

// Keychain JSON -> { token } or { error }. Never puts the token in an error.
export const accessTokenFrom = (keychainText, nowMs) => {
  try {
    const oauth = pathOr(undefined, ['claudeAiOauth'], JSON.parse(keychainText))
    if (!oauth?.accessToken) return { code: 'Q1', error: 'no claudeAiOauth.accessToken in the Keychain item' }
    if (Number.isFinite(oauth.expiresAt) && oauth.expiresAt <= nowMs) {
      return { code: 'Q2', error: 'the Claude Code token has expired; using Claude Code once refreshes it' }
    }
    return { token: oauth.accessToken }
  } catch {
    return { code: 'Q1', error: 'the Keychain item is not JSON' }
  }
}

// The limits file is old: the status line has not written it for a while.
export const limitsAreOld = (nowMs, limitsWrittenMs, olderThanSeconds) =>
  !Number.isFinite(limitsWrittenMs) || nowMs - limitsWrittenMs > olderThanSeconds * 1000

// Ask the endpoint only when the limits are old, and not too often.
export const shouldAskUsageApi = ({ nowMs, limitsWrittenMs, lastAskMs }, { olderThanSeconds, everySeconds }) =>
  limitsAreOld(nowMs, limitsWrittenMs, olderThanSeconds) &&
  (!Number.isFinite(lastAskMs) || nowMs - lastAskMs >= everySeconds * 1000)

// The error to show: only while the endpoint is the source (the limits are old).
export const quotaErrorToShow = (code, nowMs, limitsWrittenMs, olderThanSeconds) =>
  code && limitsAreOld(nowMs, limitsWrittenMs, olderThanSeconds) ? code : undefined

// ---------- I/O ----------

const keychainText = (service) =>
  new Promise((resolve, reject_) =>
    execFile('/usr/bin/security', ['find-generic-password', '-s', service, '-w'], { timeout: 15000 }, (error, stdout) =>
      error ? reject_(new Error(`no Keychain item "${service}" (or access denied)`)) : resolve(stdout.trim()),
    ),
  )

// -> { limits } or { code, error }
export const fetchUsageLimits = async ({ keychainService }, nowMs = Date.now()) => {
  const text = await keychainText(keychainService).catch((error) => ({ failed: error }))
  if (text.failed) return { code: 'Q1', error: text.failed.message }
  const { token, code, error } = accessTokenFrom(text, nowMs)
  if (error) return { code, error }
  const response = await fetch(USAGE_URL, {
    headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15000),
  }).catch((failure) => ({ failure }))
  if (response.failure) return { code: 'Q5', error: `usage endpoint: ${response.failure.message}` }
  if (!response.ok) return { code: codeForStatus(response.status), error: `usage endpoint answered HTTP ${response.status}` }
  const body = await response.json().catch(() => undefined)
  const limits = limitsFromUsageApi(body)
  return Object.keys(limits).length ? { limits } : { code: 'Q4', error: 'usage endpoint gave no five_hour or seven_day' }
}
