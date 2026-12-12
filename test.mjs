/**
 * Offline test for the startup-only stale session sweeper. The test drives the
 * real plugin timer with a fake DSH host surface and asserts which Session ids
 * reach the archive API.
 */
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from './startup.js'

const DAY = 86_400_000
const now = Date.now()
const old = now - 10 * DAY
const recent = now - DAY

const dir = mkdtempSync(join(tmpdir(), 'stale-session-sweeper-test-'))
const workspaceA = join(dir, 'workspace-a')
const workspaceB = join(dir, 'workspace-b')
mkdirSync(workspaceA, { recursive: true })
mkdirSync(workspaceB, { recursive: true })

const oldArtifact = join(dir, 'old.v4.jsonl.zstd')
const recentArtifact = join(dir, 'recent.v4.jsonl.zstd')
writeFileSync(oldArtifact, '')
writeFileSync(recentArtifact, '')
utimesSync(oldArtifact, new Date(old), new Date(old))
utimesSync(recentArtifact, new Date(recent), new Date(recent))

const snapshots = [
  { header: { id: 'old-ungrouped', createdAt: old, cwd: workspaceA }, location: { path: oldArtifact } },
  { header: { id: 'old-included-workspace', createdAt: old, cwd: workspaceA }, location: { path: oldArtifact } },
  { header: { id: 'old-other-workspace', createdAt: old, cwd: workspaceB }, location: { path: oldArtifact } },
  { header: { id: 'old-pinned', createdAt: old, cwd: workspaceA }, location: { path: oldArtifact } },
  { header: { id: 'old-live', createdAt: old, cwd: workspaceA }, location: { path: oldArtifact } },
  { header: { id: 'old-archived', createdAt: old, cwd: workspaceA }, location: { path: oldArtifact } },
  { header: { id: 'old-subagent', createdAt: old, cwd: workspaceA, origin: 'subagent' }, location: { path: oldArtifact } },
  { header: { id: 'old-no-cwd', createdAt: old }, location: { path: oldArtifact } },
  { header: { id: 'old-recent-artifact', createdAt: old, cwd: workspaceA }, location: { path: recentArtifact } },
  { header: { id: 'recent-header', createdAt: recent, cwd: workspaceA }, location: { path: oldArtifact } },
]

const cached = {
  'old-ungrouped': old,
  'old-included-workspace': old,
  'old-other-workspace': old,
  'recent-cache': recent,
}

let archives = []
let disposers = []
const logPath = join(dir, 'stale-session-sweeper.log')
const ctx = {
  logger: { info() {}, warn() {} },
  effect(fn) {
    const dispose = fn()
    disposers.push(dispose)
    return () => dispose()
  },
  get(name) {
    if (name === 'sessions') return { list: () => [{ id: 'old-live' }] }
    if (name === 'sessionProjectionCache') {
      return {
        cachedSnapshot(header) {
          const lastPromptAt = cached[header.id]
          return typeof lastPromptAt === 'number'
            ? { asOfSeq: 1, values: { sessionListMetadata: { blank: false, lastPromptAt } } }
            : undefined
        },
      }
    }
    return undefined
  },
  workspaceRegistry: {
    list: () => [
      { path: workspaceA, sessionIds: ['old-included-workspace', 'recent-header'] },
      { path: workspaceB, sessionIds: ['old-other-workspace'] },
    ],
    archivedSessionIds: ['old-archived'],
    pinnedSessionIds: ['old-pinned'],
    async archiveSession(id) { archives.push(id) },
  },
  sessionPersistence: { list: async () => snapshots },
}

async function run(config) {
  archives = []
  disposers = []
  apply(ctx, {
    days: 3,
    initialDelaySeconds: 0.05,
    logFile: logPath,
    ...config,
  })
  await new Promise(resolve => setTimeout(resolve, 250))
  const first = [...archives]
  await new Promise(resolve => setTimeout(resolve, 300))
  const second = [...archives]
  for (const dispose of disposers) dispose()
  return { first, second }
}

const dry = await run({
  dryRun: true,
  onlyUngrouped: false,
  includeWorkspacePaths: [workspaceA + '/'],
})
if (dry.first.length !== 0 || dry.second.length !== 0) throw new Error('dry-run archived a Session')
console.log('dry-run OK')

const scoped = await run({
  dryRun: false,
  onlyUngrouped: false,
  includeWorkspacePaths: [workspaceA.replaceAll('\\', '/') + '/'],
})
const expected = ['old-ungrouped', 'old-included-workspace']
if (JSON.stringify(scoped.first) !== JSON.stringify(expected)) {
  throw new Error(`expected ${expected.join(',')} archived, got ${scoped.first.join(',')}`)
}
if (scoped.second.length !== scoped.first.length) {
  throw new Error(`startup scan repeated: ${scoped.first.length} then ${scoped.second.length}`)
}
console.log('startup scope OK:', scoped.first.join(','))

const allWorkspaces = await run({ dryRun: false, onlyUngrouped: false })
const allExpected = ['old-ungrouped', 'old-included-workspace', 'old-other-workspace']
if (JSON.stringify(allWorkspaces.first) !== JSON.stringify(allExpected)) {
  throw new Error(`all-workspaces archived ${allWorkspaces.first.join(',')}`)
}
console.log('all-workspaces OK')

const ungroupedOnly = await run({ dryRun: false, onlyUngrouped: true })
if (JSON.stringify(ungroupedOnly.first) !== JSON.stringify(['old-ungrouped'])) {
  throw new Error(`ungrouped-only archived ${ungroupedOnly.first.join(',')}`)
}
console.log('ungrouped-only OK')

const log = readFileSync(logPath, 'utf8')
if (!log.includes('stale-session-sweeper:')
  || !log.includes('once after')
  || !log.includes('archived 2 stale Session(s)')) {
  throw new Error(`unexpected log contents:\n${log}`)
}
console.log('log OK')
