# 研序 · 轻量研发交付

研序是 DeepSeek Harness 的工作区插件。普通目录和 Git 仓库都可以用来交付。研序内可以从一句需求开始快速实现，也可以上传 PRD 一键完成技术设计、任务拆分、实施和验证。需要负责人逐步确认时，可以使用基于 Markdown 的逐步交付。

## 反馈与贡献

你是怎么把研序用到团队里的？哪些环节用起来顺手，哪些地方还得绕一下？欢迎聊聊你的使用体验。遇到疑问，或者想到一种更顺手的做法，也可以开个 Issue 一起讨论。 [交流使用体验](https://github.com/farmertzc-star/dsh-yansu/issues)

如果你愿意动手，一段更清楚的说明、一个来自实际项目的示例、一次小修复，都是很好的起点。欢迎提交 PR，一起把研序做得更贴近日常研发。 [参与贡献](https://github.com/farmertzc-star/dsh-yansu/pulls)

## 安装

`0.2.0` 面向 DeepSeek Harness `0.2.2-rc.5`。首次使用时，可在工作台添加本机目录。已有工作区时，从工作区下拉菜单选择「添加工作区…」打开弹窗。

### macOS Desktop

完全退出 DeepSeek Harness，运行下面的命令从 GitHub 安装。安装完成后重新打开应用，在侧栏选择「研序」。

```sh
'/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh' \
  plugin --profile desktop add 'git+https://github.com/farmertzc-star/dsh-yansu.git'
```

可以在应用的「插件」页面禁用或卸载研序。使用命令卸载时，先退出应用，再运行相同的 CLI，参数改为 `plugin --profile desktop remove dsh-yansu`。

### Web profile

用兼容版本的 `dsh` 创建一个新 profile，再安装并启动。`--from-default-profile` 会重置同名 profile，请使用一个新名字。

```sh
dsh --profile yansu-dev --from-default-profile web --dump-config
dsh plugin --profile yansu-dev add 'git+https://github.com/farmertzc-star/dsh-yansu.git'
dsh --profile yansu-dev
```

## 使用

在侧栏打开「研序」，选择工作区。需要提交历史和任务差分时，选择 Git 仓库根目录。

新工作区会直接显示「启动交付」。已有需求、任务或运行记录的项目会优先显示进度，可通过右上角「快速交付」打开启动表单。

| 交付方式 | 适合的需求 | 操作 |
| --- | --- | --- |
| 快速实现 | 一个目标明确的小改动或文件成果 | 填写目标和验收条件，点「开始实现」。 |
| PRD 一键交付 | 范围、约束和验收条件已明确的需求 | 上传 PRD 或粘贴正文，点「开始一键交付」。研序会展示技术设计、任务拆分、实施进度和验证结果。 |
| 逐步交付 | 涉及共享契约、需要负责人确认设计或需要独立审核的改动 | 按需求、设计、任务、开发和验收依次交接，进度以 `TASKS` 为准。 |

### 自动交付

启动后会进入研序内的执行对话。进度取自实际记录的阶段与任务状态。遇到关键需求缺口时，运行会显示「需要处理」，在对话中补充即可。文件与命令操作遵循会话权限，授权请求在同一执行对话中处理。

「暂停」中断当前执行并保留已完成的修改、设计和任务状态。「继续执行」沿用同一会话，重新核对当前工作区后接续。会话结束但未提交成果时，可打开对话检查原因或继续运行。

完成后，工作台展示交付说明、验证证据和可下载文件。成果文件保存在工作区，单文件下载上限为 16 MiB。文件内容变化后，可从工作区查看当前版本。运行记录保存在工作区的 `.yansu/runs.json`，每个工作区同时跟踪一次自动交付，最多保留 12 次运行记录。

### 逐步交付

1. 在「需求接入」查看当前 PRD 版本、修改需求或导入更新。更新时先选「补充」「替换」或「新版本」，再选择或拖入一个或多个需求文件，也可粘贴说明。已有 PRD 缺少稳定 ID 时可点「整理现有 PRD」。确认需求调整时归档旧 PRD，并复核关联设计。
2. 在「架构设计」讨论或复核方案，由负责人确认。在「任务编排」预览本轮可编排的需求。只有已确认设计且尚未关联任务的需求进入范围。点「返回工作台」会刷新进度，同一次 Harness 运行中可从对应入口继续上次对话。Git 仓库可通过「任务差分」比较提交基线和当前工作区。
3. 选中一项任务，填写或确认执行者，点击「检查执行条件」。通过后在研序内打开开发会话并发送草稿。由独立会话或另一位参与者执行验收。
4. 对 `REVIEW` 状态的任务点击「检查验收」。在独立审核会话中运行测试，由 `yansu_review_record` 生成标准记录并确认写入。点「返回验收面板」即可查看审核者、测试证据、结论和状态变更预览。通过后点「确认结项」，在会话发送草稿，复检通过后更新 `TASKS`。涉及上线时，把制品、配置、迁移、验证、监控和回滚交给运维。

点「协作规则」旁的「自定义规则」可输入调整要求，预览对 `AGENTS.md` 的修改。所有交付对话都显示在研序内。文档补丁按当前会话权限确认和应用。点「刷新」重新读取文档和进度。

### 逐步交付截图

![DeepSeek Harness 中的研序交付工作台，展示流程阶段、任务和工程文档](docs/images/workflow/workbench-overview.png)

<details>
<summary>查看各阶段截图</summary>

**需求接入**

![需求接入页面，可修改需求、导入或查看 PRD](docs/images/workflow/requirements-intake.png)

**导入或更新 PRD**

![PRD 导入面板，支持补充、替换和新版本三种更新方式](docs/images/workflow/prd-import.png)

**架构设计**

![架构设计页面，可复核或查看技术设计](docs/images/workflow/architecture-design.png)

**任务编排**

![任务编排页面，可查看任务清单和需求关联进度](docs/images/workflow/task-planning.png)

**开发与验收**

![开发与验收页面，可查看任务工作台和任务差分](docs/images/workflow/development-review.png)

</details>

## 文档格式

优先复用现有文档。对于自定义位置，可以在根目录的 `AGENTS.md` 里标注路径。

```md
- PRD: `docs/PRD.md`
- DESIGN: `docs/DESIGN.md`
- TASKS: `docs/TASKS.md`
- Reviews: `docs/reviews`
```

需求使用 `## REQ-001 需求名称`。设计使用 `## DES-001 技术契约` 或明确的 `## §4.2 技术契约`，通过 `需求` 字段关联 `REQ`。可执行任务对应的设计应为 `APPROVED`。标题块和带字段名的 Markdown 表格都可使用。无法识别的旧格式可以通过初始化会话整理，保留原始条目及 ID。

PRD 导入有内容变化时使用同一个生效路径，并在首行记录 `<!-- yansu:prd-version v2 -->`。无版本标记的现有 PRD 视作 v1，更新前保存至相邻的 `PRD.md.versions/v1.md`。在「历史版本」中可切换预览。当前 PRD 参与需求统计和任务拆分。三种更新方式都在负责人确认补丁后生效，重复导入相同需求无需升版。

| 更新方式 | 适用范围 |
| --- | --- |
| 补充（默认） | 新增需求，或补齐已有条目的细节和验收标准。冲突单独待确认。 |
| 替换 | 按 REQ ID 或唯一的需求名称替换指定条目，沿用原 ID。 |
| 新版本 | 用完整资料编制下一版基线。对照当前 PRD 核对增删改，明确确认撤销后保留原 ID 并标为已废弃。 |

```md
## TASK-001 实现导出范围校验

- 需求：REQ-001
- 设计：DES-001
- 优先级：P1
- 状态：TODO
- 负责人：待分配
- 依赖：无
- 目标文件：`src/orders/export.js`、`test/orders/export.test.js`
- 验收标准：拒绝超过上限的日期区间，边界测试通过。
```

任务状态为 `TODO`、`IN_PROGRESS`、`BLOCKED`、`REVIEW`、`DONE`。使用 `阻塞原因` 记录阻塞。已完成任务如需后续修改，差分会建议新 ID。用 `来源任务` 和 `变更键` 保留关联，重复计算时可识别已采用的后续任务。

默认在 `docs/reviews/TASK-001-review.md` 追加审核轮次。`候选摘要` 由插件生成，绑定定义的任务文件与相关需求、设计。审核证据应引用真实命令、日志或 CI。项目负责人确认审核者身份和证据来源。

```md
## 第 1 轮

- 候选摘要：从「检查验收」复制 64 位摘要
- 审核者：QA 姓名或审核会话标识
- 测试结果：PASS
- 测试证据：实际运行的命令、结果和日志位置
- 结论：PASS
- 未关闭P0/P1：0
- 发布交接：涉及上线时填写制品、目标环境、验证、监控与回滚引用
```

## 开发与验证

`index.js` 是 Cordis Host，`client.js` 是 DSH 客户端入口，`lib/` 包含工作区读取、Markdown 解析、差分、预检和运行状态逻辑。逐步交付使用 `yansu_workflow` 复检版本，自动交付使用 `yansu_run_progress` 记录阶段、任务和成果。运行 `npm test` 验证 Git 仓库与普通目录中的工作流，运行 `npm pack` 生成安装包。
