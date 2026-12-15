/**
 * Stale session sweeper: archive stale Sessions once per startup.
 *
 * The default scope is Ungrouped Sessions. Set `onlyUngrouped: false` to also
 * cover the workspaces named by `includeWorkspacePaths`; an empty path list in
 * that mode means every workspace. A Session qualifies when its last activity
 * is older than `days`, it is neither pinned nor running, and it is not a
 * subagent (unless `includeSubagents` is enabled).
 *
 * Loaded from a profile patch by path; it never changes the DSH source
 * checkout. Archiving hides a Session from the normal grouping surfaces; the
 * Session log and its workspace accounting are untouched, and the archived
 * filter can restore it.
 */

import { appendFileSync, mkdirSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname, normalize } from 'node:path'

export const name = 'stale-session-sweeper'
export const inject = ['workspaceRegistry', 'sessionPersistence']

const DAY_MS = 86_400_000

function numberField(value, fallback, field, { min = 0 } = {}) {
  if (value === undefined) return fallback
  const number = Number(value)
  if (!Number.isFinite(number) || number < min) {
    throw new TypeError(`stale-session-sweeper: config "${field}" must be a number >= ${min}`)
  }
  return number
}

function pathKey(value) {
  const normalized = normalize(String(value)).replace(/[\\/]+$/u, '')
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function pathSet(values) {
  return new Set(values.map(pathKey))
}

function localStamp() {
  const date = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  const hours = pad(Math.floor(Math.abs(offset) / 60))
  const minutes = pad(Math.abs(offset) % 60)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + ` ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${sign}${hours}:${minutes}`
}

function appendLog(file, message) {
  if (file === '') return
  try {
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `${localStamp()} ${message}\n`, 'utf8')
  } catch {
    // Logging is diagnostic only; a failed write must never stop cleanup.
  }
}

/**
 * Last activity available without opening the Session log: the header's
 * creation time, the cached list projection's last user prompt, and the
 * materialized artifact's modification time. Callers use the returned value
 * only to decide whether the Session is stale enough to inspect further.
 * @param header - stored Session header.
 * @param cache - optional projection cache service.
 * @returns epoch milliseconds.
 */
function cachedActivity(header, cache) {
  let last = Number(header.createdAt) || 0
  try {
    const snapshot = cache?.cachedSnapshot?.(header, ['sessionListMetadata'])
    const lastPromptAt = snapshot?.values?.sessionListMetadata?.lastPromptAt
    if (typeof lastPromptAt === 'number' && lastPromptAt > last) last = lastPromptAt
  } catch {
    // A missing or stale projection falls back to the header; the artifact
    // modification time below still catches a recently used Session.
  }
  return last
}

/**
 * Apply the one-shot startup cleanup. Configuration is passed from the
 * profile patch, so this module has no hardcoded home path and no dependency
 * on the DSH source tree.
 * @param ctx - DSH host context.
 * @param rawConfig - loader config for this plugin row.
 * @returns nothing; the delayed scan and logging are registered through `ctx.effect`.
 */
export function apply(ctx, rawConfig) {
  const raw = rawConfig ?? {}
  const rawPaths = raw.includeWorkspacePaths
  const includeWorkspacePaths = rawPaths === undefined
    ? []
    : (Array.isArray(rawPaths) ? rawPaths.map(String) : [String(rawPaths)])
  const config = {
    enabled: raw.enabled !== false,
    days: numberField(raw.days, 3, 'days', { min: 0.001 }),
    initialDelaySeconds: numberField(raw.initialDelaySeconds, 20, 'initialDelaySeconds', { min: 0 }),
    onlyUngrouped: raw.onlyUngrouped !== false,
    includeWorkspacePaths,
    includeSubagents: raw.includeSubagents === true,
    dryRun: raw.dryRun === true,
    logFile: typeof raw.logFile === 'string' ? raw.logFile : '',
  }

  if (!config.enabled) {
    appendLog(config.logFile, 'disabled')
    return
  }

  const includedPaths = pathSet(config.includeWorkspacePaths)
  const scope = config.onlyUngrouped
    ? 'Ungrouped'
    : includedPaths.size === 0
      ? 'Ungrouped + all workspaces'
      : `Ungrouped + ${config.includeWorkspacePaths.join(', ')}`

  let stopped = false
  let scanning = false

  const log = (message) => {
    const line = `stale-session-sweeper: ${message}`
    try {
      ctx.logger.info(line)
    } catch {
      // The logger is optional in embedders and tests.
    }
    appendLog(config.logFile, line)
  }

  const stale = (header, snapshot, cutoff) => {
    if (cachedActivity(header, ctx.get('sessionProjectionCache')) > cutoff) return false
    const path = snapshot.location?.path
    if (typeof path !== 'string') return true
    return stat(path).then(
      (info) => info.mtimeMs <= cutoff,
      () => true,
    )
  }

  const scan = async () => {
    if (scanning || stopped) return
    scanning = true
    try {
      const cutoff = Date.now() - config.days * DAY_MS
      const registry = ctx.workspaceRegistry
      const inScope = new Set()
      const outOfScope = new Set()
      for (const workspace of registry.list()) {
        const target = !config.onlyUngrouped
          && (includedPaths.size === 0 || includedPaths.has(pathKey(workspace.path)))
          ? inScope
          : outOfScope
        for (const id of workspace.sessionIds) target.add(String(id))
      }
      const archived = new Set([...registry.archivedSessionIds].map(String))
      const pinned = new Set([...registry.pinnedSessionIds].map(String))
      const live = new Set((ctx.get('sessions')?.list() ?? []).map((session) => String(session.id)))
      const snapshots = await ctx.sessionPersistence.list()
      const candidates = []
      for (const snapshot of snapshots) {
        if (stopped) return
        const header = snapshot.header
        if (header.cwd === undefined) continue
        if (!config.includeSubagents && header.origin === 'subagent') continue
        const id = String(header.id)
        if (live.has(id) || archived.has(id) || pinned.has(id) || outOfScope.has(id)) continue
        if (!await stale(header, snapshot, cutoff)) continue
        candidates.push(id)
      }

      if (candidates.length === 0) {
        log(`no stale Session in scope (${scope}, older than ${config.days} day(s))`)
        return
      }
      const preview = candidates.slice(0, 5).join(', ')
      const suffix = candidates.length > 5 ? `, ... (${candidates.length} total)` : ''
      if (config.dryRun) {
        log(`dry-run: ${candidates.length} stale Session(s) qualify (${scope}): ${preview}${suffix}`)
        return
      }

      let archivedCount = 0
      let failedCount = 0
      for (const id of candidates) {
        if (stopped) break
        try {
          await registry.archiveSession(id)
          archivedCount++
        } catch (error) {
          failedCount++
          log(`archive failed for ${id}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      log(`archived ${archivedCount} stale Session(s)${failedCount > 0 ? `, ${failedCount} failed` : ''} (${scope})`)
    } catch (error) {
      log(`scan failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      scanning = false
    }
  }

  ctx.effect(() => {
    const timer = setTimeout(() => { void scan() }, config.initialDelaySeconds * 1000)
    timer.unref?.()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, 'stale-session-sweeper.startup')

  log(`armed: ${config.days} day(s), once after ${config.initialDelaySeconds}s, scope=${scope}, dryRun=${config.dryRun}`)
}
