# Harness 0.4 单目录兼容性验收

2026-12-27 · 分支 `codex/yansu-harness-compat` · 基线 `f141ffd` · 预发布版 `0.5.5-rc.1`

**单目录验收通过。** 同一份本地包在下面八组环境完成安装、完整交付、报告下载与卸载。验收使用隔离环境，本机正式 Desktop 保持原版本。多目录仍被明确拒绝。[多仓库设计](../design/multi-repository-delivery.md) 仅供后续评审。

## 本次矩阵

macOS arm64，运行脚本使用 Node 24.22.3、Playwright 1.66.1。Web 使用本机 Chrome 无头窗口。Desktop 直接启动官方签名应用副本和内置 Host，通过 Playwright 操作 Electron 的 `dsh-app://app/` 窗口。模型使用本机固定应答，Harness 实际执行工具、文件写入及 Bash 测试。

| 宿主版本 | Web 完整交付 | macOS Desktop 原生窗口 | CLI 或应用来源 |
| --- | --- | --- | --- |
| 0.2.2-rc.5 | 通过 | 未测 | 官方 npm CLI |
| 0.3.0-rc.1 | 通过 | 未测 | 官方 npm CLI |
| 0.3.0-rc.2 | 通过 | 未测 | 官方 npm CLI |
| 0.3.0-rc.3 | 通过 | 未测 | 官方 npm CLI |
| 0.3.0-rc.4 | 通过 | 未测 | 官方 npm CLI |
| 0.3.0-rc.5 | 通过 | 未测 | 已安装应用的内置 CLI，独立 Web profile |
| 0.4.0-rc.1 | 通过 | 通过 | 官方 npm CLI 和独立解包的 [mac-arm64 应用](https://download.deepseek.com/dsh-desk/bin/mac-arm64/stable/deepseek-harness-0.4.0-rc.1-mac-arm64.zip) |

- [逐组记录](evidence/0.5.5-rc.1/matrix.json) 含测试工作区及环境 ID、会话数、命令目录核对数、验收计数及交付文件 SHA-256。每组安装后核对版本并完成流程，退出后用 `plugin remove` 卸载，复核 profile 的依赖、bundle 和模块目录。
- [Desktop 日志摘录](evidence/0.5.5-rc.1/desktop.txt) · [原生工作台截图](evidence/0.5.5-rc.1/desktop-acceptance.png) · [实际下载的首版报告](evidence/0.5.5-rc.1/desktop-v1.md)。应用 ZIP 与官方更新清单的 SHA-512 一致，`codesign --verify --deep --strict` 通过，独立初始化 HOME、DSH_HOME、Electron userData 和测试项目。登录页选择稍后配置，未使用正式账号。
- 逐组从测试宿主的 Session 日志复核订单项目 17 个会话头、9 次 Bash 结果的 cwd 和 21 次进度工具调用。0.4 Web 和 Desktop 分别检查 17 个会话最后一次 `environment/change` 均指向各自默认环境。默认示例工作区另有一个会话，未计入订单项目。
- 最低版本实际走 0.2 请求鉴权，0.3/0.4 使用 owner 身份。七组 Web 未登录请求均被拒绝。Web 导入 PRD 后模拟轮询断网一次，断言弹窗仍保留原文，随后继续交付。每组还用错误的工作区绑定提交一次编辑，均返回 409。

### 交付验证

1. 从空白项目导入订单 PRD，采纳权限规则、排除筛选器，准备 Design 与 Tasks，编辑计划用例，确认后启动开发。审核由独立验收会话执行，记录开发会话与每轮验收会话，检查所需协作信息。
2. 开发夹具故意把 31 天改成 30 天。第一轮真实测试退出 1，3/4 通过。修复后不同的验收会话得到 4/4、退出 0 和四条匹配证据。导出并读取报告，外部改动触发待复验，第三轮只读复验 4/4。
3. 第二版仅新增订单号转义，继承并重跑四项回归，合计 5/5。再复验时故意省略一项命令绑定，结项被拦截，核对说明录入后标为含人工核对。验证历史切换、删除、新独立需求、条件编辑、排除与恢复，并检查 390、820、1472 三种宽度。
4. 旧版独立审核记录、任务封存与交付清单走自动化测试。新版浏览器流程中的审核是独立逐条件验收，未额外插入代码评审阶段。离线应答和演示人工说明不衡量线上模型质量或实际业务判断。

## 官方约束与改造

对照 [0.4.0-rc.1 变更日志](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.1)、[工作区迁移指南](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/docs/upgrade-guide/v0.4.0-alpha.1/workspace-environment/guide.zh.md)、[计划任务迁移指南](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/docs/upgrade-guide/v0.4.0-alpha.1/workspace-identity-by-id/guide.md) 与同一标签的源码。

| 文件 | 交付内容 |
| --- | --- |
| [lib/host-workspace.js](../lib/host-workspace.js) | 延用已有兼容层。旧宿主读取 path，仅无归属时按最深目录回退。0.4 按 [Registry](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/packages/workspace/workspace/src/index.ts) 和 [EnvironmentStore](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/packages/workspace/workspace/src/environments.ts) 核对两个 ID、唯一目录资源及主目录。拒绝歧义、目录缺失、替换软链接及文件冒充目录。 |
| [index.js](../index.js)、[client.js](../client.js) | 用工作区 ID、环境 ID 和物理根目录的摘要绑定请求，重查提交和派发时的归属。工作台区分临时断网与工作区失效，保留断网前的编辑草稿。新版本任务记录派发绑定，跨环境的旧提交不能推进。按 [会话环境源码](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/packages/session/session-environment/src/index.ts) 区分 turn/start 和首次 pre-step，报告与结项均核对已记录环境。0.4 初始目录须等于主目录，有效 cwd 可在其子目录。直接调用内部写接口的脚本也须从 workspaces 取回 binding 随请求提交。 |
| [lib/runs.js](../lib/runs.js)、[lib/delivery.js](../lib/delivery.js) | 新快速运行保留绑定。迁移后的旧会话不能被原工作区恢复或取消。前台证据的工作目录须为项目内真实绝对目录。 |
| [测试](../test/host-workspace.test.js)、[命令回归](../test/runs.test.js) | 保留上一轮七项，新增七项，覆盖身份、迁移、事件、损坏状态、旧目录回退和证据路径。 |
| [端到端脚本](../scripts/capture-workflow.mjs)、[迁移脚本](../scripts/verify-migration.mjs) | 隔离默认目录、原生窗口、报告下载和卸载，使用停机副本验证迁移与异常状态。 |
| [package.json](../package.json)、[README](../README.md)、[CHANGELOG](../CHANGELOG.md)、[工作流截图](images/workflow) | 同步候选版本、宿主与可选 peer 精确清单、安装卸载和回退说明。用本轮 0.4 Web 实跑刷新 README 引用的九张图。 |

## 数据与回退

[迁移及旧宿主日志摘录](evidence/0.5.5-rc.1/migration.txt)

- 用基线 0.5.4 在 0.3.0-rc.5 Web 完成两版交付，复制临时 workspace.json 和 Session 日志，另建未来日期的 v2 schedule.json 样本。在新 DSH_HOME 启动 0.4.0-rc.1 和候选包。两个存储升级到 v3，工作区全局配置、顺序、ID、标题及 18 个会话归属保留，每个旧路径对应一个环境资源。任务目标从 cwd 变为准确的 workspaceId。重启后两个 JSON 内容稳定。
- 通过新宿主 API 读取旧版第三轮报告和计划用例。原始 workspace.json 与 .yansu/delivery.json 前后字节一致。另用本地 0.4.2 包的存储与交付代码生成一轮带历史结论的记录，候选包加载后指纹一致，创建 v2 后 v1 深度相等。没有批量重写旧项目或为缺失的旧用例补造证明。
- 在停止的临时 v3 副本中分别构造多目录、换根、移动会话、共用主目录。真实 0.4 宿主分别拒绝读写与导出、旧绑定提交及旧会话、原工作区和新工作区的错配会话、两个冲突项目的访问，返回 409。换根后的空目录仍为空。该测试覆盖重启后的宿主状态，运行中的变化另由回归测试覆盖。
- 将两份 v3 文件分别复制给独立的旧宿主。0.3.0-rc.5 的对应服务均记录 StorageError，拒绝版本 3。进程退出码本身不足以判断服务可用性。升级前停止宿主并备份整个 DSH_HOME 与 .yansu。回退时恢复同一时间点的完整备份，新产生的事件和任务可能无法保留。未做生产数据、SQLite 路由、跨版本热切换或完整灾备还原演练。

## 构建与发布

- 研序仓库及上级目录未找到 AGENTS.md。开工时已有 index.js、package.json 改动及未跟踪的兼容层、测试和本说明。沿用这些工作，保留 .idea 和 articles。此前 48 项测试及两个 Web 的结果仅作背景。本轮修改前重跑 48/48，修改后 Node 20.20.2 和 24.22.3 分别 55/55。
- `npm run prepublishOnly`、`npm run check:release -- f141ffd`、`git diff --check` 通过。npm 10 与 11 本地重打包 SHA-256 一致。46 个文件，压缩 1,575,975 字节，展开 1,889,487 字节。逐文件与源码比对，包含入口、兼容层、文档图片及订单示例，没有工作区数据、IDE 文件、开发脚本、根测试或嵌套安装包。独立目录 npm 离线安装及卸载通过。
- 八组实跑所用的原始验收包 SHA-256 为 `8d9713328d1f5196c156516e3eb871b6c65d58a02231cf4dfa2a4be179228384`。脚本、矩阵、验收证据及设计留在源码仓库。本地打包产物受已有 .gitignore 规则忽略。
- npm 预发布包 `dsh-yansu-0.5.5-rc.1.tgz` 使用 `next` 标签，SHA-256 为 `13fabba0386bf12e1f9250fa595b77f299ff58c5c51dd458804600df32090c1c`。与原始验收包逐文件比对，只有 README 和 CHANGELOG 更新了安装说明及预发布标记，其余 44 个文件内容与权限完全一致。
- 不要将范围外推到其他 0.3、0.4 版本或平台。未测试 Windows、Linux、Intel Mac、真实在线模型、市场安装或应用自动更新。会话校验只控制研序的读写和派发，不能撤销已由宿主执行的外部命令。升级和调整目录前请结束在途任务。

## 复现

准备对应宿主、pnpm、Chrome、Playwright 和适用的 Node。分别设置 CLI 路径运行 Web，Desktop 使用另行解包的官方副本。脚本只给临时 profile 安装插件。保留测试数据时，日志和会话可能含本机路径。

```sh
npm run prepublishOnly
npm run check:release -- f141ffd
npm pack --ignore-scripts
export YANSU_PACKAGE="$PWD/dsh-yansu-0.5.5-rc.1.tgz"
export YANSU_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs
export YANSU_VERIFY_ONLY=1 YANSU_KEEP_TEST_DATA=1
YANSU_DSH_BIN=/path/to/dsh node scripts/capture-workflow.mjs
YANSU_DESKTOP_APP="/path/to/isolated/DeepSeek Harness.app" node scripts/capture-workflow.mjs
```

要复现存储迁移，先保留 0.3.0-rc.5 Web 脚本打印的临时目录，再使用 0.4 CLI。脚本仅接受含临时默认项目和订单示例的 v2 测试目录。使用当前候选包生成样本可重复宿主迁移检查。本次旧插件样本来自 `git archive f141ffd` 的独立展开目录，使用该版脚本，仅将默认工作区和 HOME 指向测试目录，未改旧插件源码。

```sh
YANSU_DSH_BIN=/path/to/0.4/dsh node scripts/verify-migration.mjs /path/to/yansu-capture-XXXXXX
```
