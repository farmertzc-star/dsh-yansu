# 研序 · 按 PRD 版本交付

研序是 DeepSeek Harness 的研发交付插件。选定工作区和 PRD 版本后，可以依次整理需求、确认技术方案、编排任务和开发。实现完成后，研序在独立会话中按本版 PRD 逐条验收，记录预期、实际结果与证据。普通目录和 Git 仓库均可使用。

![研序工作台顶部为 Logo 和工作区，下方依次为 PRD 版本、状态和四阶段导航](docs/images/workflow/workbench-overview.png)

## 安装

本版 `0.4.0` 对应 DeepSeek Harness `0.2.2-rc.5`。先退出已运行的 Harness，再安装或升级。

### macOS Desktop

```sh
'/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh' \
  plugin --profile desktop add dsh-yansu@0.4.0
```

重新打开应用，从侧栏选择「研序」。通过工作区下拉框的「添加工作区…」登记本机目录。可以在 Harness 的插件页面禁用或卸载研序。

### Web profile

```sh
dsh --profile yansu-dev --from-default-profile web --dump-config
dsh plugin --profile yansu-dev add dsh-yansu@0.4.0
dsh --profile yansu-dev
```

`--from-default-profile` 会重置同名 profile。已有自定义 profile 时，沿用其名称安装插件，省略第一条命令。

## 使用

### 1. 需求接入

选定工作区，从 PRD 栏使用「新增 PRD」。上传 Markdown 或纯文本，也可以直接粘贴内容。修改现有 PRD 时，使用「更新 PRD」提交完整修订稿。研序建立新版本，上一版保留只读记录。版本下拉框可切换历史。

![新增 PRD 对话框，支持填写版本名、上传文件和编辑正文](docs/images/workflow/prd-import.png)

刚保存的版本显示红色「待整理」。点击「整理 PRD」可提取需求条目、沿用已有需求 ID，并标记缺少验收标准或明确待确认的需求。出现蓝紫色「待确认」时，只需处理有问题的条目。每条有效需求的验收标准明确后，状态变为绿色「就绪」，PRD 栏出现「架构设计」入口。

![新导入的 PRD 显示待整理，页面提示尚未提取需求](docs/images/workflow/requirements-intake.png)

### 2. 架构设计

点击「生成技术方案」，研序在工作区读取相关代码并按需求生成方案。核对范围、兼容性和验证方式后点击「确认技术方案」。也可以重新生成方案。只有已确认的方案才能进入任务编排。

![架构设计页面展示需求与技术设计的关联，以及确认技术方案操作](docs/images/workflow/architecture-design.png)

### 3. 任务编排

点击「生成任务清单」。检查任务覆盖、验收标准和前置依赖，然后进入「开发与验收」。各阶段导航显示完成、处理中、待确认或未开始等状态。切换导航只显示当前阶段的内容。

![任务编排页面展示任务对应的需求、验收标准和依赖](docs/images/workflow/task-planning.png)

### 4. 开发与验收

点击「开始开发」后，研序按依赖安排任务和记录会话。开发结束会自动启动独立验收会话，在同一版 PRD 的验收清单中记录每项结果。命令型证据可绑定到 Harness 里实际执行的前台 Bash 调用及退出码。

首轮存在失败且具备验证条件时，研序尝试修复并自动复验。无法验证或复验仍失败时，页面保留证据并显示「需要处理」。补齐条件或说明后，可以继续执行。

![验收未通过时保留失败证据，并进入修复阶段](docs/images/workflow/development-review.png)

本版所有必验项通过后自动结项。用户可展开每轮证据，或打开对应验收会话检查细节。无需填写执行者、复制候选摘要或手动验收结项。

![独立复验通过后自动结项，保留首轮及复验记录](docs/images/workflow/automatic-acceptance.png)

## 版本记录与旧项目

- 新版的 PRD 原文、需求、技术设计、任务状态和验收轮次记录在工作区的 `.yansu/delivery.json`。进入历史版本只读取该版本的记录。当前版本执行中会锁定升版入口。
- 已有 Markdown PRD（如 `docs/PRD.md`）及其 `.versions/` 归档可直接读取。旧稿只有可确认的需求资料时，界面保留其原文和需求状态。已有归档清单仍可在页脚的「快速实现与旧版记录」中查看和下载。
- 零散的小改动可从页脚使用「快速实现」。以前的快速实现和一键交付记录、会话及归档文件继续可用。按版本自动验收适用于上面的新版 PRD 流程。
- 权限由 Harness 管理。执行中的工具权限请求可在对应会话处理。环境、权限或必要证据缺失时，研序会停在未验证或需要处理的状态。

[交互原型与产品说明](design/yansu-delivery-flow.md) · [订单导出示例](examples/order-export)

## 开发与验证

`npm test` 运行后端和示例项目测试，`npm run check:release` 校验安装版本和 README 截图，`npm pack` 生成安装包。

安装 Harness 和 Playwright 后，可以运行 `node scripts/capture-workflow.mjs`。脚本使用隔离的本地 Harness 和离线模型夹具，运行真实的示例测试，验证首轮失败后的修复与复验，并生成本文截图。可用 `YANSU_DSH_BIN` 和 `YANSU_PLAYWRIGHT_MODULE` 指定本地 CLI 与 Playwright 的位置。

欢迎在 [Issues](https://github.com/farmertzc-star/dsh-yansu/issues) 分享使用体验，或在 [Pull Requests](https://github.com/farmertzc-star/dsh-yansu/pulls) 提交改进。
