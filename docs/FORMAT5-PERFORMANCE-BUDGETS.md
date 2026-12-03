# 格式 5 K1 性能基准的预算口径（Linux CI / macOS）

四个 K1 基准直接测共享事务的同步调用，不做预览、不做 UI 往返：

| 测试 | 规模 | 测什么 |
| --- | --- | --- |
| `tests/project-format5-performance.test.ts` | 100 / 500 / 1,500 段 | 已持久化项目的连接重开、首次行编辑、稳态 K5a 行编辑事务 |
| `tests/format5-timeline-sync-performance.test.ts` | 500 主轨 + 1,000 锚定段 + 500 字幕 | `runSequenceSync` 一次主轨/画板同步（读投影、SA plan、写实体、基线、一条历史） |
| `tests/format5-timeline-sync-b-performance.test.ts` | 499 主轨 + 1,000 锚定段 + 500 字幕 | TSb track 命令 split/trim/remove/add 各一次同步 + undo |
| `tests/sequence-edit-performance.test.ts` | 500 主轨 + 1,000 锚定段 + 500 字幕 | `sequence.edit` 一次板版本选择（投影、SA plan、写实体、基线、一条历史） |
| `tests/format5-format-scenes-performance.test.ts` | 500 主轨 + 600 辅助段 + 100 段场景切开 + 500 字幕 | 画幅切换 15 次交替预设；按场景切开一次切 100 段（批量操作，预算单列为两倍） |

## 为什么把 COMMIT 拆出预算

1,500 段基准长期在 Linux CI 分片 4 失败，曾怀疑有约 50 ms 未计时（组装 `TimelineRecord`、
JSON 序列化、GC）。补上 `attributedMs = begin+read+validate+write+terminalFence+commit` 和
`unattributedMs = total−attributed` 后实测（PR #311）：

- 未归属时间 p50/p95/max 均 ≤0.002 ms，分步完美覆盖 total，没有隐藏代码路径或 GC 停段；
- 失败尖峰的 p50/p95 全部落在 `exec('COMMIT')`：Linux 共享 runner 上 single commit p50 47.4/18.7 ms、
  batch p95 272 ms / max 825 ms；同代码 macOS commit p50 0.48/1.77 ms；
- 项目基准用 journal=`delete`、synchronous=`FULL`，每次提交都要 fsync。这是共享 runner 的磁盘
  延迟，不是代码回归。

因此：

- **画幅切换**沿用统一预算；**按场景切开一次切 100 段，是批量操作，预算单列为两倍**（Linux 代码路径 p95 ≤400ms/单次 ≤800ms，macOS 含 COMMIT total p95 ≤200ms/单次 ≤400ms）。
- **Linux CI** 断言「代码路径」= total − native COMMIT，含 BEGIN、事务预检、业务 body、terminal
  fence 与返回；沿用原预算，不放宽：p95 ≤200 ms、单次 ≤400 ms（各测试沿用自己原有的数字）。
- **COMMIT** 单独统计 p50/p95/max，只进 diagnostic，不在 Linux CI 卡门槛。
- **Linux CI 的两项打开预算**在已验证是 tmpfs 的 `/dev/shm` 中测量。测试复制已关闭的项目及附属库，
  保留产品锁、日志和同步设置。对同一份持久化夹具连续建五次新连接，取重开墙钟中位数。独立首开用三份
  已各自准备好的夹具，在独立进程模块加载完成后各执行一次打开，取三次墙钟中位数。两个中位数的上限各为
  400 ms。计时只覆盖 `openProjectStore`。磁盘（Linux runner 的 ext4）仍记录相同样本，macOS 也记录两项打开耗时。
- **Linux CI 的同步写次数**在单独子进程对原磁盘夹具打开一次，调用真实的 SQLite。测试用 runner 自带的 C 编译器
  构建一个小型 `LD_PRELOAD` 探针，通过私有管道记录该调用内的 `fsync` 与 `fdatasync`。开测前验证能捕获两个
  函数的已知调用，并要求读到至少一次打开中的同步调用。两者合计超过基线 8 次直接报错。探针不参与任何计时样本，
  不依赖 strace 或磁盘耗时。
- **重开后首笔行编辑**单独记录。Linux 校验代码路径 ≤400 ms，原生 COMMIT 独立诊断；macOS 校验含 COMMIT 的总耗时 ≤200 ms。
- **macOS 本机**继续断言含 COMMIT 的 total（p95 ≤100 ms、单次 ≤200 ms，沿用原数字）；APFS 上
  commit 本来很小，这是用户真实感受到的延迟。
- 不选 `synchronous=NORMAL`：那会让基准测的东西和生产不一致。WAL / 合并提交等生产耐久性策略
  另行评审，不在这条基准线上改。

## Diagnostic 字段

- 项目基准：`coldOpenMs` 是连接重开的中位数，`coldOpenSamplesMs` 按顺序记录五次耗时；
  `firstOpenMs` 和 `firstOpenSamplesMs` 记录独立进程首次打开中位数和三个样本。
  `tmpfsOpen` 记录用于 Linux CI 判定的同名字段，`openSyncs` 记录独立子进程的两个同步写计数及合计。
  `firstEdit` 记录最后一次磁盘重开后首笔行编辑的分步耗时。事务字段包括
  `totalMs`、`codePathMs`、`beginMs/readMs/validateMs/writeMs/terminalFenceMs`、
  `commitMs`、`attributedMs`、`unattributedMs`，以及 `journal/synchronous`。
- 三个服务级基准：`p50/p95/max`（total，兼容旧日志）、`codePath`、`commit` 三段同类分布。
- `unattributedMs.p50` 守卫 5 ms：以后若新的未计时工作混入项目基准，会先报未归属时间，而不是
  只表现为 total 抖动（服务级基准的 body 无法再分步，total−COMMIT 即全部事务体）。
