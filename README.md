# 研序 · 按 PRD 版本交付

研序是 DeepSeek Harness 的研发交付插件。选定工作区和 PRD 版本后，可以依次整理需求、确认技术方案、编排任务和开发。实现完成后，研序在独立会话中按本版 PRD 逐条验收，记录预期、实际结果与证据。普通目录和 Git 仓库均可使用。

![研序工作台顶部为 Logo 和工作区，下方依次为 PRD 版本、状态和四阶段导航](docs/images/workflow/workbench-overview.png)

## 安装

[研序 0.4.2](https://www.npmjs.com/package/dsh-yansu/v/0.4.2) 支持 DeepSeek Harness `0.3.0-rc.1` 和 `0.2.2-rc.5`。本版适配了新版 Harness 的请求认证机制，保留旧版认证流程。

如果 Harness 提示研序 `0.4.1` 不兼容，请在插件页选择 `0.4.2` 安装，或按下方命令升级。升级无需重新导入 PRD，已有交付记录仍保存在工作区的 `.yansu/delivery.json`。

### macOS Desktop

首次使用请先打开一次 DeepSeek Harness。完全退出应用后，在终端运行以下命令安装或升级。

```sh
'/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh' \
  plugin --profile desktop add dsh-yansu@0.4.2
```

重新打开应用，从侧栏选择「研序」。通过工作区下拉框的「添加工作区…」登记本机目录。可以在 Harness 的插件页面禁用或卸载研序。

### Web profile

新建独立的 Web 配置时，运行以下命令。**第一条命令会重置同名配置**。如果已经有 `yansu-dev`，请先停止该实例，直接从第二条命令开始。

```sh
dsh --profile yansu-dev --from-default-profile web --dump-config
dsh plugin --profile yansu-dev add dsh-yansu@0.4.2
dsh --profile yansu-dev
```

## 使用

### 1. 需求接入

选定工作区，从 PRD 栏使用「新增 PRD」。上传 Markdown 或纯文本，也可以直接粘贴内容。修改现有 PRD 时，使用「更新 PRD」提交完整修订稿。上一版保留原来的进度，版本下拉框可以切换浏览。

![新增 PRD 对话框，支持填写版本名、上传文件和编辑正文](docs/images/workflow/prd-import.png)

保存后，研序会分析 PRD 并提取可交付需求。只有范围、具体行为或验收条件存在待决事项时，才需要用户确认。可以编辑后确认、勾选后批量采纳建议，或选择「不确认此项」并记录原因。有效需求均已明确时显示「就绪」，可进入架构设计。

![需求接入集中显示待确认项，支持批量采纳建议和排除条目](docs/images/workflow/requirements-intake.png)

### 2. 架构设计

点击「生成技术方案」，研序在工作区读取相关代码并按需求生成方案。核对范围、兼容性和验证方式后点击「确认技术方案」。也可以重新生成方案。只有已确认的方案才能进入任务编排。

![架构设计页面展示需求与技术设计的关联，以及确认技术方案操作](docs/images/workflow/architecture-design.png)

### 3. 任务编排

点击「生成任务清单」。检查任务覆盖、验收标准和前置依赖，然后进入「开发与验收」。各阶段导航显示完成、处理中、待确认或未开始等状态。切换导航只显示当前阶段的内容。

![任务编排页面展示任务对应的需求、验收标准和依赖](docs/images/workflow/task-planning.png)

### 4. 开发与验收

点击「开始开发」后，研序按依赖安排任务和记录会话。开发结束会自动启动独立验收会话，在同一版 PRD 的验收清单中记录每项结果。命令型证据可绑定到 Harness 里实际执行的前台 Bash 调用及退出码。

首轮存在失败且具备验证条件时，研序尝试修复并自动复验。无法验证或复验仍失败时，页面保留证据并显示「需要处理」。补齐条件或说明后，可以继续执行。

需要提供信息或决定是否授权时，打开对应的验收项即可回复。授权决定会交给该阶段的执行会话。工具权限仍在 Harness 会话中处理。

![验收未通过时保留失败证据，并进入修复阶段](docs/images/workflow/development-review.png)

本版所有必验项通过后自动结项。用户可展开每轮证据，或打开对应验收会话检查细节。无需填写执行者、复制候选摘要或手动验收结项。

![独立复验通过后自动结项，保留首轮及复验记录](docs/images/workflow/automatic-acceptance.png)

## 版本记录与旧项目

- PRD 原文、需求、技术设计、任务状态和验收轮次记录在工作区的 `.yansu/delivery.json`。当前版本尚未开发或已经结项时，可以在历史版本选择「继续此版本」，按其原有基线接着做。可通过「删除版本」移除研序中的该版本记录，工作区文件和 Harness 会话会保留。
- 已有 Markdown PRD（如 `docs/PRD.md`）及其 `.versions/` 归档可直接读取。旧稿只有可确认的需求资料时，界面保留其原文和需求状态。已有归档清单仍可在页脚的「快速实现与旧版记录」中查看和下载。
- 零散的小改动可从页脚使用「快速实现」。以前的快速实现和一键交付记录、会话及归档文件继续可用。按版本自动验收适用于上面的新版 PRD 流程。
- 权限由 Harness 管理。执行中的工具权限请求可在对应会话处理。环境、权限或必要证据缺失时，研序会停在未验证或需要处理的状态。

[交互原型与产品说明](design/yansu-delivery-flow.md) · [订单导出示例](examples/order-export)

## 开发与验证

`npm test` 运行后端和示例项目测试，`npm run check:release` 校验安装版本和 README 截图，`npm pack` 生成安装包。

要在 macOS 上验证本地改动，请完全退出桌面端，在项目根目录执行以下命令。桌面端配置会引用安装包路径，请保留生成的文件。

```sh
npm pack
'/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh' \
  plugin --profile desktop add "$PWD/dsh-yansu-0.4.2.tgz"
```

安装 Harness 和 Playwright 后，可以运行 `node scripts/capture-workflow.mjs`。脚本使用隔离的本地 Harness 和离线模型夹具，验证需求接入、真实测试失败与复验、用户配合和版本操作。设置 `YANSU_VERIFY_ONLY=1` 可只验证流程。可用 `YANSU_DSH_BIN` 和 `YANSU_PLAYWRIGHT_MODULE` 指定本地 CLI 与 Playwright 的位置。

欢迎在 [Issues](https://github.com/farmertzc-star/dsh-yansu/issues) 分享使用体验，或在 [Pull Requests](https://github.com/farmertzc-star/dsh-yansu/pulls) 提交改进。
