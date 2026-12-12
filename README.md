# dsh-stale-session-sweeper

<p align="center">
  <img src="https://img.shields.io/badge/English-4C8DFF?style=for-the-badge" alt="English">
  <a href="README.zh-CN.md"><img src="https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-FF6B6B?style=for-the-badge" alt="简体中文"></a>
</p>

An unofficial [Cordis](https://github.com/cordiverse/cordis) plugin for **DeepSeek Harness (DSH)** that archives stale Sessions once per startup. It is useful when old, ungrouped Sessions keep cluttering the sidebar and you would rather sweep them up automatically.

Not affiliated with DeepSeek.

- Startup-only: one scan per DSH process, no recurring timer.
- Scope: ungrouped Sessions by default, optionally selected workspaces or every workspace.
- Safe by default: pinned, running, archived and subagent Sessions are skipped.
- Archiving hides a Session from normal grouping surfaces; the Session log and workspace accounting are never deleted.
- No network access, no dependencies.

## Why this name

The plugin began as a local `auto-archive` helper. It was renamed because a community plugin already uses the `auto-archive` name. "Sweeper" describes the action: it archives stale Sessions, it does not delete them.

## Behavior

After DSH starts, the plugin waits `initialDelaySeconds` and scans the local Session store once. A Session qualifies when all of these are true:

- It is in scope. By default that means ungrouped Sessions. With `onlyUngrouped: false`, it also covers the workspace paths in `includeWorkspacePaths`; an empty list in that mode means every workspace.
- Its last activity is older than `days`. The plugin uses the newest of the Session header creation time, the cached last-prompt time, and the Session artifact's modification time.
- It is not pinned, running or already archived.
- It has a working directory (`cwd`).
- It is not a subagent, unless `includeSubagents` is enabled.

Only that one scan runs. To scan again, restart DSH.

Archiving calls `workspaceRegistry.archiveSession`. The Session disappears from the normal grouping surfaces, but its log and workspace accounting stay intact. Restore it from the archived filter in the sidebar.

## Quick start

Requires Node.js 22 or newer. The plugin has no dependencies.

### 1. Get the code

```sh
git clone https://github.com/SDCS-Zyx/dsh-stale-session-sweeper.git
```

Anywhere on disk is fine. Do not copy it into the DSH application directory; this is a userland profile plugin.

### 2. Find your profile patch

`cordis.patch.yml` lives in the profile directory:

| setup | path |
| --- | --- |
| default `DSH_HOME` | `~/.dsh/profiles/desktop/cordis.patch.yml` |
| custom `DSH_HOME` | `<DSH_HOME>/profiles/<profile>/cordis.patch.yml` |

`<profile>` is the profile you actually launch (`desktop`, `web`, `headless`, ...). On Windows the default is `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml`.

### 3. Add one row

Inside the existing `insert` list (or as a new `- insert:` entry) add:

```yaml
- insert:
    - id: stale-session-sweeper
      name: '/absolute/path/to/dsh-stale-session-sweeper/startup.js'
      config:
        enabled: true
        days: 3
        initialDelaySeconds: 20
        onlyUngrouped: true
        includeWorkspacePaths: []
        includeSubagents: false
        dryRun: false
        logFile: ''
```

Use an absolute path to `startup.js`; forward slashes work on Windows. The same snippet is in [`cordis.patch.example.yml`](cordis.patch.example.yml).

### 4. Restart DSH

The profile patch is read at startup. The plugin logs a line such as:

```text
stale-session-sweeper: armed: 3 day(s), once after 20s, scope=Ungrouped, dryRun=false
```

## Configuration

| field | default | meaning |
| --- | --- | --- |
| `enabled` | `true` | Set to `false` to skip the scan. |
| `days` | `3` | A Session is stale when its last activity is older than this many days. |
| `initialDelaySeconds` | `20` | Wait this long after startup before scanning. |
| `onlyUngrouped` | `true` | `true` handles only ungrouped Sessions; `false` also covers `includeWorkspacePaths`. |
| `includeWorkspacePaths` | `[]` | Workspace paths to include when `onlyUngrouped` is `false`. An empty list means every workspace in that mode. |
| `includeSubagents` | `false` | Also consider subagent Sessions. |
| `dryRun` | `false` | Report candidates in the log without archiving them. |
| `logFile` | `''` | Optional log file. Empty means DSH's logger only. |

Paths are matched after normalizing trailing slashes; matching is case-insensitive on Windows.

## Manual checks

Try a dry run first by setting:

```yaml
        dryRun: true
```

Then look at the log. With a `logFile`, read the file; otherwise use the DSH log. Useful lines:

```text
stale-session-sweeper: dry-run: 2 stale Session(s) qualify (Ungrouped): id-1, id-2
stale-session-sweeper: archived 2 stale Session(s) (Ungrouped)
stale-session-sweeper: no stale Session in scope (Ungrouped, older than 3 day(s))
```

The plugin also reports archive failures per Session id.

## Rollback

- Remove the plugin row from `cordis.patch.yml`, or set `enabled: false`.
- Restart DSH (or let HMR unload the row).
- Sessions that were already archived stay archived. Restore them from the archived filter in the sidebar; the plugin does not unarchive anything automatically.

If you edit `startup.js` in place and the profile does not watch that directory, restart DSH or change the row's `id`/`name` to force a reload.

## Tests

```sh
npm test
# or
node test.mjs
```

The offline test drives the real startup timer with a fake host surface: dry run, scoped workspaces, all workspaces, ungrouped-only, and the log output. CI runs it on Node 22 and 24.

## Compatibility

The plugin targets the DSH desktop host surface around DSH 0.2.x: `workspaceRegistry`, `sessionPersistence`, `sessions`, and the projection cache. If those APIs change, the plugin may need adaptation.

## License

MIT. See [LICENSE](LICENSE).
