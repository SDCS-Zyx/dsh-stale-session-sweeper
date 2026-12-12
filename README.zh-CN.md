# dsh-stale-session-sweeper

<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/English-4C8DFF?style=for-the-badge" alt="English"></a>
  <img src="https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-FF6B6B?style=for-the-badge" alt="简体中文">
</p>

DeepSeek Harness（DSH）的非官方 [Cordis](https://github.com/cordiverse/cordis) 插件：每次启动时把太久没动的会话归档一次。侧栏里堆着很多旧会话、又懒得一个个收起来时，可以交给它。

与 DeepSeek 官方无关。

- 只在启动时扫一次，没有常驻定时器
- 默认只处理未分组会话，也可以指定工作区或所有工作区
- 默认跳过置顶、正在运行、已归档和子智能体会话
- 归档只是把会话从正常分组界面隐藏，不删除会话日志，也不动 workspace 记账
- 不联网、无第三方依赖

## 为什么叫这个名字

这个插件最早是本地的 `auto-archive` 小工具；社区里已经有同名插件，所以改名成 `stale-session-sweeper`。它做的是把旧会话归档（隐藏），不是删除。

## 行为

DSH 启动后等待 `initialDelaySeconds`，然后只扫一遍本地会话。同时满足下面条件的会话会被归档：

- 在范围内：默认是未分组会话；`onlyUngrouped: false` 时还会处理 `includeWorkspacePaths` 里的工作区，该列表为空则表示所有工作区
- 最后一次活动超过 `days` 天。最后活动取会话 header 创建时间、缓存里的最后一次提问时间、会话文件修改时间三者里最新的
- 没有置顶、没有在运行、没有已归档
- 有 `cwd`
- 不是子智能体会话（`includeSubagents: true` 时也处理子智能体）

只扫一次，想再扫就重启 DSH。

归档走 DSH 自己的 `workspaceRegistry.archiveSession`：会话从正常分组界面消失，但会话日志和 workspace 记账都不动，侧栏的归档过滤里可以恢复。

## 快速开始

要求 Node.js 22 或更高版本，插件没有第三方依赖。

### 1. 获取代码

```sh
git clone https://github.com/SDCS-Zyx/dsh-stale-session-sweeper.git
```

放在磁盘任意位置即可。不要把它拷进 DSH 应用目录；这是用户层的 profile 插件。

### 2. 找到 profile 的 patch 文件

`cordis.patch.yml` 在 profile 目录里：

| 情况 | 路径 |
| --- | --- |
| 默认 `DSH_HOME` | `~/.dsh/profiles/desktop/cordis.patch.yml` |
| 自定义 `DSH_HOME` | `<DSH_HOME>/profiles/<profile>/cordis.patch.yml` |

`<profile>` 是你实际启动的那个 profile（`desktop`、`web`、`headless`……）。Windows 默认在 `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml`。

### 3. 加一行

在已有的 `insert` 列表里（或新建一个 `- insert:` 条目）加上：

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

`name` 要写 `startup.js` 的绝对路径，Windows 上用正斜杠也可以。同样的片段在 [`cordis.patch.example.yml`](cordis.patch.example.yml) 里。

### 4. 重启 DSH

profile patch 在启动时读取。插件会写一行类似这样的日志：

```text
stale-session-sweeper: armed: 3 day(s), once after 20s, scope=Ungrouped, dryRun=false
```

## 配置

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 设为 `false` 就不扫描 |
| `days` | `3` | 最后活动超过几天算旧会话 |
| `initialDelaySeconds` | `20` | 启动后等多久开始扫 |
| `onlyUngrouped` | `true` | `true` 只处理未分组；`false` 时连带 `includeWorkspacePaths` 的工作区 |
| `includeWorkspacePaths` | `[]` | `onlyUngrouped: false` 时要一起处理的工作区路径；该模式下空列表表示所有工作区 |
| `includeSubagents` | `false` | 是否也处理子智能体会话 |
| `dryRun` | `false` | 只写日志、不实际归档 |
| `logFile` | `''` | 可选日志文件；空字符串表示只写 DSH 日志 |

路径匹配前会去掉末尾的斜杠；在 Windows 上大小写不敏感。

## 手动检查

建议先开 dry run：

```yaml
        dryRun: true
```

然后看日志。设了 `logFile` 就读文件，没设就看 DSH 日志。常见输出：

```text
stale-session-sweeper: dry-run: 2 stale Session(s) qualify (Ungrouped): id-1, id-2
stale-session-sweeper: archived 2 stale Session(s) (Ungrouped)
stale-session-sweeper: no stale Session in scope (Ungrouped, older than 3 day(s))
```

单个会话归档失败时也会按 id 写一行。

## 回退

- 删掉 `cordis.patch.yml` 里的插件行，或把 `enabled` 改成 `false`
- 重启 DSH（或让 HMR 卸掉这一行）
- 已经归档的会话不会自动恢复；需要的话在侧栏归档过滤里手动取消归档

如果直接改本目录的 `startup.js`、而 profile 没有监听这个目录，需要重启 DSH，或者改一下插件行的 `id`/`name` 让它重新加载。

## 测试

```sh
npm test
# 或者
node test.mjs
```

离线测试用假的 DSH host 驱动真实的启动定时器，覆盖 dry run、指定工作区、所有工作区、只处理未分组以及日志输出。CI 会在 Node 22 和 24 上跑。

## 兼容性

插件针对 DSH 0.2.x 前后的桌面 host 接口：`workspaceRegistry`、`sessionPersistence`、`sessions` 和 projection cache。接口变了可能需要跟着改。

## 许可证

MIT，见 [LICENSE](LICENSE)。
