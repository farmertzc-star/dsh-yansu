# 研序 · 轻量研发交付

研序是 DeepSeek Harness 的工作区插件。把完整需求资料整理为一份 PRD，确认版本后交给 Agent 实现，最后根据验证证据验收并归档成果。普通目录和 Git 仓库都可以作为工作区。

![研序交付工作台](docs/images/workflow/workbench-overview.png)

## 安装

研序 **0.3.0** 适配 DeepSeek Harness **0.2.2-rc.5**。在 Harness 的「插件 → 添加插件」中输入 dsh-yansu@0.3.0，完成安装并启用。侧栏打开「研序」，添加或选择本机工作区。

如果插件详情里的来源为 GitHub，可先卸载旧插件，再从 npm 安装。工程文档、审批和交付记录保存在工作区中。

### macOS 命令行

退出 Harness 后安装，随后重新打开应用。

~~~sh
'/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh' \
  plugin --profile desktop add dsh-yansu@0.3.0
~~~

### Web 配置

新建一个独立配置。--from-default-profile 会重置同名配置，请替换成一个新名称。

~~~sh
dsh --profile yansu-dev --from-default-profile web --dump-config
dsh plugin --profile yansu-dev add dsh-yansu@0.3.0
dsh --profile yansu-dev
~~~

## 从需求资料到交付

| 方式 | 适用范围 | 从哪里开始 |
| --- | --- | --- |
| PRD 一键交付 | 范围与验收条件已确认，适合连续推进 | 导入资料并确认当前 PRD，选择「按此 PRD 一键交付」。 |
| 逐步交付 | 共享契约、权限、数据或发布影响需要负责人分阶段确认 | 使用同一份 PRD，从「架构设计」开始，逐步确认设计、任务及验收。 |
| 快速实现 | 目标明确的小改动或独立文件 | 在「快速实现」输入目标和验收条件，完成后核对候选及验证证据。 |

### 整理并确认 PRD

1. 在「需求接入」导入文件或粘贴原始说明。Agent 在对话内整理需求来源、稳定 REQ ID 和验收条件，并预览文档变更。项目负责人在对话中确认补丁后，回到工作台打开 PRD。
2. 输入确认人并选择「确认当前 PRD」。研序记录版本、内容摘要和确认人。一键交付要求本轮需求都已明确，并且标为「风险：需设计确认」的条目已关联确认设计；逐步交付可以先处理已经明确的条目。
3. 更新资料时，可选择「补充」「替换」或「新版本」。相同内容无需升版。保存变更后重新确认 PRD，涉及的设计需重新确认。已有项目可直接审阅并确认现有 PRD。

<details>
<summary>需求接入和资料导入截图</summary>

![需求接入](docs/images/workflow/requirements-intake.png)
![导入需求资料](docs/images/workflow/prd-import.png)

</details>

### 实现、验证和验收

**一键交付**从已确认的 PRD 开始。工作台显示设计、关联需求的任务和验证候选。Agent 先登记候选及验证命令，再用 Harness 执行测试。实际命令失败时可修复并重新验证。适合人工检查的成果会明确标记为人工验收。负责人核对证据及未关闭问题后，选择「确认验收并交付」。暂停和继续会沿用原会话。PRD 变更后需要从新基线启动。

**逐步交付**先审阅设计文档并在工作台确认设计，然后编排带需求、设计、依赖、目标文件和验收标准的任务。选中任务并通过执行预检后打开开发会话。开发完成时将任务推进到 REVIEW，由独立会话运行必要验证，通过 yansu_review_record 生成审核记录。在「验收检查」核对结果并选择「确认结项并归档」，研序复检候选、生成清单，并更新任务状态。已写为 DONE 的旧任务可以重新检查验收并补充归档。

<details>
<summary>一键启动、技术设计、任务编排和验收截图</summary>

![从已确认的 PRD 启动一键交付](docs/images/workflow/one-click-delivery.png)
![技术设计确认](docs/images/workflow/architecture-design.png)
![任务编排](docs/images/workflow/task-planning.png)
![审核结果与结项](docs/images/workflow/development-review.png)

</details>

### 获取交付物

「交付归档」可以查看以往的验收清单。清单记录 PRD 版本与摘要，并提供当时确认的 PRD 副本。清单还包括关联需求、验证证据、候选文件和有校验值的制品。Git 工作区的清单还会记录基准提交和本地变更。归档的制品从工作区的 .yansu 中下载，工作区当前文件被修改后仍可以取回已验收制品。单个可下载成果上限为 16 MiB。

![交付清单与下载](docs/images/workflow/delivery-manifest.png)

## 工程文档

默认使用 AGENTS.md、docs/PRD.md、docs/DESIGN.md、docs/TASKS.md 和 docs/reviews/。已有文档可以沿用，在 AGENTS.md 里用 PRD、DESIGN、TASKS 和 Reviews 字段配置路径。需求、设计和任务支持带字段的 Markdown 标题块及表格。

- **PRD** 用 REQ-001 等稳定标识，并写出来源、业务约束和可核验的验收标准。历史版本位于 PRD.md.versions/。
- **DESIGN** 用 DES-001 等稳定标识，关联 REQ，并记录接口、数据约束、兼容性、验证和回滚。设计对其关联的需求版本作确认。
- **TASKS** 记录 TASK ID、REQ 与 DES、优先级、负责人、依赖、目标文件、验收标准和状态。前置任务需有交付归档。Git 工作区可用「任务差分」查看影响，已交付任务的后续变化可以建立关联任务。
- **Reviews** 记录每轮候选摘要、审核者、测试证据、PASS/FAIL、未关闭 P0/P1 和适用时的发布交接。涉及上线时，记下制品、目标环境、迁移、验证、监控和回滚。

试运行可使用 [订单 CSV 导出示例](examples/order-export/README.md)。样例包含两份原始资料、PRD、设计、任务和可运行测试。

## 开发与版本发布

运行 npm test 验证项目流程与示例。发布前用 npm run check:release -- <上一版 Git 提交> 核对版本、README 和每张截图，用 npm pack --dry-run 检查安装包中的 README、示例和截图。每次提升 package.json 的版本，都需要同步更新 README 的安装版本与工作流说明，并用该版本实际运行的 Harness 界面替换 README 的截图。测试与安装验证通过后，把同一版本发布到 npm，并核对 registry 的版本。

安装兼容的 Harness、Chrome 和 Playwright 后，可以运行 node scripts/capture-workflow.mjs 复现截图和界面检查。脚本使用临时配置和订单导出样例，实际核对 PRD 确认、设计确认、结项和下载，并离线复验一键交付的测试失败、修复和归档流程。Playwright 安装在外部时，可用 YANSU_PLAYWRIGHT_MODULE 指定该包的入口文件。

欢迎在 [Issues](https://github.com/farmertzc-star/dsh-yansu/issues) 记录实际团队使用时的交接卡点、返工原因和需求。修复和示例可以通过 [Pull Requests](https://github.com/farmertzc-star/dsh-yansu/pulls) 提交。
