# 研序 · 让每次改动都能验收

研序是 DeepSeek Harness 的本地研发交付插件，支持普通目录和 Git 仓库。写下这次要改什么、哪些行为要保留，研序会整理需求、准备方案和开发计划。你确认后才启动开发。开发结束后，独立会话逐条验收，保留每轮测试结果与证据。

[安装与升级](#安装与升级) · [新建需求还是创建新版本](#新建需求还是创建新版本) · [四阶段工作流](#四阶段工作流) · [订单导出示例](examples/order-export)

![研序工作台顶部为 Logo 和工作区，下方依次为 PRD 版本、状态和四阶段导航](docs/images/workflow/workbench-overview.png)

## 0.5 系列更新

- **增量迭代**。只写本次变化，预览合并后的 PRD。沿用的条件会重新验收，本版新增条件与回归条件分别统计。
- **验收证据**。开工前核对测试用例，结项后查看每轮命令结果、人工核对记录和变更文件，导出 Markdown 报告。
- **阶段导航**。当前查看的阶段用反色底突出，已完成的阶段用薄荷色圆底对勾标识。切换阶段不会改变执行进度。

## 安装与升级

研序 `0.5.5-rc.1` 是面向单目录项目的预发布版。单目录 Web 验收范围为 Harness `0.2.2-rc.5`、`0.3.0-rc.1` 至 `0.3.0-rc.5` 五个候选版和 `0.4.0-rc.1`。Desktop 原生窗口仅验收 macOS Apple Silicon 上的 `0.4.0-rc.1`。其他版本与平台未验证。详见 [变更记录](CHANGELOG.md)。

**升级宿主前先退出 Harness，备份完整的 `DSH_HOME` 和项目的 `.yansu`。** 0.4 会升级工作区和计划任务存储，会话也可能写入新事件。回退宿主时需恢复升级前的一致备份，卸载研序无法回退宿主数据。[官方迁移指南](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/docs/upgrade-guide/v0.4.0-alpha.1/workspace-environment/guide.zh.md)

0.4 请使用独立的单目录工作区。多目录、多个工作区共用同一主目录、会话归属或环境不一致时，研序会拒绝相关操作。更换目录或环境后刷新工作台，核对项目后用新会话继续。更改工作区前先结束正在执行的任务。

以下命令指定预发布版本。若要安装稳定版，可改用 `dsh-yansu@latest`。从源码安装时，在仓库根目录执行 `npm pack`，再把命令中的 `dsh-yansu@0.5.5-rc.1` 换为 `"$PWD/dsh-yansu-0.5.5-rc.1.tgz"`。

### macOS Desktop

首次使用请先打开一次 DeepSeek Harness。完全退出应用后，用对应版本的内置 CLI 安装。

```sh
'/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh' \
  plugin --profile desktop add dsh-yansu@0.5.5-rc.1
```

重新打开应用，从侧栏选择「研序」。通过工作区下拉框的「添加工作区…」登记本机目录。卸载时退出应用，把上述命令中的 `add` 及其后的包名换为 `remove dsh-yansu`。

### Web profile

首次使用时，创建一个独立的 Web 配置。**已有 `yansu-dev` 时跳过此步，避免重置配置。**

```sh
dsh --profile yansu-dev --from-default-profile web --dump-config
```

停止正在运行的 `yansu-dev` 实例，再安装并启动。卸载时停止实例后执行 `dsh plugin --profile yansu-dev remove dsh-yansu`。

```sh
dsh plugin --profile yansu-dev add dsh-yansu@0.5.5-rc.1
dsh --profile yansu-dev
```

## 新建需求还是创建新版本

| 你的目标 | 选择 | 示例 |
| --- | --- | --- |
| 单独做一件事，从空白记录开始 | 新建需求 | 第一次实现订单 CSV 导出 |
| 在已有 PRD 上迭代，保留上一版的决定和验收条件 | 创建新版本 | 导出时给含逗号的订单号加引号，原有权限限制仍须通过 |
| 代码变了，只想重新检查已交付的版本 | 只读复验 | 修改导出逻辑后，重新跑原来的验收条件 |

## 四阶段工作流

深青色实心编号表示正在执行，灰色编号表示未开始。琥珀色提示等待确认，红色提示异常。

### 1. 需求确认

「新建需求」开启独立记录，可以粘贴目标和预期结果，或上传 Markdown、纯文本。已有版本时，选择「创建新版本」可以只写变化、预览合成的完整正文，或直接编辑全文。增量说明追加到原文，出现冲突时以最新变化为准。新版本仍然需要重新验收。

![新建需求](docs/images/workflow/prd-import.png)

逐项核对待决问题，采纳建议或排除本版不做的条目。上版明确的决定和排除原因会交给分析会话。工作台显示沿用、修改、新增、排除与疑似遗漏。开工前可以纠正 AI 判断、恢复已排除项、补充漏项。验收条件每行一项。变更范围会清除尚未确认的方案与计划。

![处理需求和批量采纳](docs/images/workflow/requirements-intake.png)

### 2. 实现方案

需求就绪后，点「准备方案与计划」连续生成两份草稿。也可切换到「实现方案」单独生成，填写修改意见后重新生成。检查关键决定、依赖和兼容性。重新生成方案后，需要按新方案编排任务。

![查看和调整方案](docs/images/workflow/architecture-design.png)

### 3. 开发计划

检查预计文件、任务顺序和验收条件关联的测试用例。沿用的条件默认带入同名旧用例，开工前可编辑用例名。若用例无法证明条件，请点「重新编排」说明要求。点击「确认方案并开始开发」时，研序会检查工作区能否生成验收快照。单任务最多 50 个路径，整版合并后最多 200 个路径。快照另限 200 个文件，单文件 4 MiB，总计 32 MiB。普通目录会遍历非隐藏的工作区入口。较大项目建议使用 Git 并清理无关的生成物。

![任务、文件和计划用例](docs/images/workflow/task-planning.png)

### 4. 开发与验收

按依赖顺序实施，开发结束后由独立会话重新验证每项条件。自动通过要求本轮 Harness 前台 Bash 命令成功，并在输出中找到预先约定的通过用例。支持 TAP 的 `ok N - 名称`、`✔ 名称`、`✓ 名称` 和 `PASS 名称` 等行。跳过的用例、单纯成功退出或只有文字说明均不足以自动通过。用例名称命中无法保证断言本身正确，请审阅测试与业务要求的对应关系。

有失败且验证条件齐备时，默认自动修复一次再复验。缺少信息或授权时，在验收清单里回复。工具权限依然由 Harness 控制。

![首轮失败和修复记录](docs/images/workflow/development-review.png)

未验证项可补齐环境后继续执行。需人工判断的结果，请实际核对当前实现，再用「人工核对」记录过程。工作区变化后需重新验证。人工通过与自动通过分别标注。结项后可导出 Markdown 报告，包含登记的文件、条件、会话和历轮证据。分享前请检查是否有敏感内容。

「只读复验」会在当前工作区重新验收，不会调度修复。研序提示会话只读运行，测试本身可能写文件，平台权限仍需按实际需要设置。已交付版本的候选指纹变化时显示「待复验」。浏览历史不会切换代码。

![自动结项与报告入口](docs/images/workflow/automatic-acceptance.png)

![第二版将新增与回归条件分开统计](docs/images/workflow/regression.png)

![缺少命令证据时等待核对](docs/images/workflow/manual-review.png)

## 版本记录与旧项目

- PRD 原文、需求、技术设计、任务状态和验收轮次记录在工作区的 `.yansu/delivery.json`。当前版本尚未开发或已经结项时，可以在历史版本选择「继续此版本」，按其原有基线接着做。可通过「更多 → 删除版本」移除研序中的该版本记录，工作区文件和 Harness 会话会保留。
- 已有 Markdown PRD（如 `docs/PRD.md`）及其 `.versions/` 归档可直接读取。旧稿只有可确认的需求资料时，界面保留其原文和需求状态。已有归档清单仍可在页脚的「旧版工具与记录」中查看和下载。
- 零散的小改动可从页脚使用「快速实现」。以前的快速实现和一键交付记录、会话及归档文件继续可用。按版本自动验收适用于上面的新版 PRD 流程。
- 权限由 Harness 管理。执行中的工具权限请求可在对应会话处理。环境、权限或必要证据缺失时，研序会停在未验证或需要处理的状态。

[0.5 需求与设计](design/0.5-release.md) · [交互原型](design/workbench-0.5.html) · [订单导出示例](examples/order-export)

## 开发与验证

`npm test` 运行后端和示例项目测试，`npm run check:release` 校验安装版本和 README 截图，`npm pack` 生成安装包。

旧版历史仍按原有粒度展示。旧计划缺少测试映射时，可在开工前重新编排，已开工的旧版可能需要人工核对。

安装 Harness 和 Playwright 后，可以运行 `node scripts/capture-workflow.mjs`。脚本使用隔离的本地 Harness 和离线模型夹具，验证需求接入、真实测试失败与复验、用户配合和版本操作。设置 `YANSU_VERIFY_ONLY=1` 可只验证流程。可用 `YANSU_DSH_BIN` 和 `YANSU_PLAYWRIGHT_MODULE` 指定本地 CLI 与 Playwright 的位置。设置 `YANSU_PACKAGE` 可实装指定的候选包。macOS 原生验证请将 `YANSU_DESKTOP_APP` 指向单独解包的应用副本。脚本创建临时 HOME、DSH_HOME 和独立的 Electron 用户目录，验证后卸载临时插件。

欢迎在 [Issues](https://github.com/farmertzc-star/dsh-yansu/issues) 分享使用体验，或在 [Pull Requests](https://github.com/farmertzc-star/dsh-yansu/pulls) 提交改进。
