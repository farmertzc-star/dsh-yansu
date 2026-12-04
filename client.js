window.__ModuleLoader__.load({
  id: 'dsh-yansu',
  factory(require) {
    const { createElement: h, Fragment, useEffect, useRef, useState } = require('react');
    const states = { TODO: '待开始', IN_PROGRESS: '进行中', BLOCKED: '受阻', REVIEW: '待验收', DONE: '已完成' };
    const documents = {
      prd: { name: '产品需求', unit: '条需求', format: '## REQ-001 需求名称' },
      design: { name: '技术设计', unit: '项设计', format: '## DES-001 技术契约' },
      tasks: { name: '任务清单', unit: '项任务', format: '## TASK-001 任务名称' },
      agents: { name: '协作规则' },
    };
    const preparations = {
      requirements: {
        title: '接入已确认需求', button: '开始整理需求',
        summary: '从已确认的 PRD 中提取需求条目，保留原文、来源和验收口径。',
      },
      design: {
        title: '准备架构设计', button: '开始设计对话',
        summary: '结合仓库现状为下列需求提出设计方案，由负责人确认。',
      },
      plan: {
        title: '编排任务', button: '开始编排对话',
        summary: '按已确认设计为下列需求拆分任务，补全依赖、写入范围和验收标准。',
      },
    };
    const chatTitles = { requirements: '需求整理', revisePrd: '需求变更', importPrd: 'PRD 导入', design: '技术设计',
      plan: '任务编排', review: '任务验收', initialize: '初始化', start: '任务开发', diff: '任务差分', rules: '协作规则' };
    const runModes = { quick: '快速实现', prd: 'PRD 一键交付' };
    const runStages = { design: '技术设计', plan: '任务拆分', implement: '实施', verify: '验证', review: '验收' };
    const runStates = { dispatching: '正在启动', waiting: '等待继续', running: '执行中', blocked: '需要处理',
      review: '等待负责人验收', pausing: '正在暂停', paused: '已暂停', done: '已交付', stopped: '已结束' };
    const addWorkspaceOption = '__yansu_add_workspace__';
    const prdModes = [
      { value: 'supplement', label: '补充', description: '新增需求或补齐细节，保留现有规则。' },
      { value: 'replace', label: '替换', description: '替换指定需求，保留其余条目。请注明 REQ ID 或需求名称。' },
      { value: 'newVersion', label: '新版本', description: '以完整 PRD 建立下一版基线，确认后切换。' },
    ];

    function stageSessionKey(workspace, action, data) {
      if (action === 'review') return JSON.stringify([workspace, action, data.task.id, data.candidate]);
      if (action === 'start') return JSON.stringify([workspace, action, data.task.id]);
      return workspace + ':' + action;
    }

    const button = (label, options = {}) => h('button', { type: 'button', ...options }, label);
    const primary = (label, options) => button(label, { className: 'ys-primary', ...options });

    function BrandMark({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: 'false',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('circle', { cx: 5.5, cy: 5.25, r: 2.25 }),
        h('circle', { cx: 18.5, cy: 5.25, r: 2.25 }),
        h('path', { d: 'M5.5 7.5v2.75L12 14l6.5-3.75V7.5M12 14v2.5' }),
        h('rect', { x: 9.5, y: 16.5, width: 5, height: 5, rx: 0.9 }));
    }

    function BrandWordmark() {
      return h('svg', { width: 48, height: 22, viewBox: '80 10 103 46', 'aria-hidden': true, focusable: 'false',
        fill: 'none', stroke: 'currentColor', strokeWidth: 3.7, strokeLinejoin: 'round' },
        h('g', { transform: 'translate(80 10)' },
          h('path', { d: 'M2 6h18M11 6C10.2 14.2 7.1 20.1 1.4 25.5M7.6 39.8V22.4h10.1v14.2H7.6' }),
          h('path', { d: 'M23 6h21M21 21h25M29 6v13.5c0 10.9-2.1 17.5-8.4 22.7M39 6v36.4' })),
        h('g', { transform: 'translate(135 10)' },
          h('path', { d: 'm23.2 1.6 4.2 6.1M45.6 10.2H8.9v14.6c0 7.7-2 13.1-6.6 18.2' }),
          h('path', { d: 'M15.8 17.7h24.6l-12 9.1M21.8 22.8l7.8 6M12.5 29h32l-5.6 6.7M28.7 29v10.2c0 2.4-1.3 3.8-3.6 3.8h-6' })));
    }

    async function api(params, signal, body) {
      const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== null));
      const response = await fetch(`/yansu/api?${query}`, {
        signal, credentials: 'same-origin', headers: { accept: 'application/json', ...(body && { 'content-type': 'application/json' }) },
        ...(body && { method: 'POST', body: JSON.stringify(body) }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error ?? `研序接口不可用（${response.status}）`);
      return data;
    }

    async function openStageConversation(ctx, workspace, { sessionId, prompt, files = [], whenDraftExists = 'append' }, signal) {
      const conversation = ctx.get('conversation');
      const sessions = ctx.get('sessions');
      if (!sessions?.create || !sessions?.retain || !conversation?.input) {
        throw new Error('当前 Harness 组合缺少会话组件。');
      }
      if (!sessionId) {
        sessionId = await sessions.create({ workspaceId: workspace });
      }
      signal.throwIfAborted();
      const reference = sessions.retain(sessionId, { source: 'yansu', signal });
      try {
        const binding = await reference.ready;
        signal.throwIfAborted();
        if (binding.session.getSnapshot().openState === 'error') throw new Error('无法打开会话，请重试。');
        if (prompt && prepareConversationDraft(conversation, binding, prompt, files, whenDraftExists) === 'preserved') {
          reference.release();
          return openStageConversation(ctx, workspace, { prompt, files }, signal);
        }
        return reference;
      } catch (error) {
        reference.release();
        throw error;
      }
    }

    function prepareConversationDraft(conversation, binding, prompt, files, whenDraftExists) {
      const input = conversation.input.for(binding.ctx);
      const drafts = files.length ? conversation.createDrafts(binding.sessionId, files, true) : [];
      const ids = drafts.map(draft => draft.id);
      let attached = false;
      try {
        attached = ids.length > 0 && input.addAttachments(ids);
        if (ids.length && !attached) throw new Error('无法添加本次选择的附件。');
        const status = conversation.input.requestDraftInitialization(binding, { prompt, whenDraftExists });
        if (status === 'blocked') throw new Error('当前会话正在发送，请稍后重试。');
        return status;
      } catch (error) {
        if (attached) for (const id of ids) input.removeAttachment(id);
        if (drafts.length) conversation.releaseDraftAttachments(drafts);
        throw error;
      }
    }

    function issueList(issues) {
      return issues?.length ? h('ul', { className: 'ys-issues' }, issues.map((issue, index) => h('li', { key: index }, issue))) : null;
    }

    function taskState(task) {
      return task.status === 'DONE' && task.seal === null ? 'REVIEW' : task.status;
    }

    function taskStatus(task) {
      if (taskState(task) !== task.status) return h('span', { className: 'ys-status ys-REVIEW' }, '待确认结项');
      if (typeof task.id === 'number' && task.status === 'DONE') return h('span', { className: 'ys-status ys-REVIEW' }, '实现完成');
      return h('span', { className: 'ys-status ys-' + (task.status ?? 'unknown') }, states[task.status] ?? '状态待确认');
    }

    function PrdVersion({ version }) {
      return h('span', { className: 'ys-prd-version' }, '当前 PRD ', h('strong', null, version));
    }

    function Overview({ report, currentVersion, delivery, selectedStage, setSelectedStage, busy, request, selectTask, openDiff, openTaskBoard }) {
      const { steps, recommended } = delivery;
      const selected = selectedStage ?? recommended;
      const step = steps[selected];
      function proceed(action) {
        if (action.task) selectTask(action.task);
        if (action.action) request(action.action, action.params ?? {});
        if (action.stage !== undefined) setSelectedStage(action.stage);
        if (action.diff) openDiff();
        if (action.taskBoard) openTaskBoard();
      }
      return h('section', { className: 'ys-hero', 'aria-labelledby': 'ys-focus' },
        h('div', { className: 'ys-hero-body' },
          h('div', { className: 'ys-focus' },
            h('div', { className: 'ys-focus-heading' }, h('h2', { id: 'ys-focus' }, step.name),
              selected === 0 && currentVersion && h(PrdVersion, { version: currentVersion })),
            h('p', { className: 'ys-focus-copy' }, step.text),
            issueList(step.problems),
            step.actions.length > 0 && h('div', { className: 'ys-actions' }, step.actions.map((action, index) =>
              (index === 0 ? primary : button)(action.label, { key: action.label, disabled: busy, onClick: () => proceed(action) })))),
          h('dl', { className: 'ys-git' },
            h('dt', null, '工作区类型'),
            h('dd', null, report.git.available ? 'Git 仓库' : '普通目录'),
            report.git.available && h(Fragment, null,
              h('dt', null, '当前提交'),
              h('dd', null, h('code', null, report.git.head?.slice(0, 8) ?? '尚无提交')),
              h('dt', null, '工作区状态'),
              h('dd', null, report.git.dirty ? `${report.git.changeCount} 项变更` : '工作区干净')))),
        h('ol', { className: 'ys-steps', 'aria-label': '交付流程' }, steps.map(({ name, summary, done }, index) => {
          const suggested = index === recommended && !done;
          return h('li', { key: name, className: done ? 'ys-step-done' : '' },
            button(h(Fragment, null, h('span', { className: 'ys-step-dot', 'aria-hidden': true }, done ? '✓' : null),
              h('span', null, h('strong', null, name), h('small', null, summary),
                suggested && h('small', { className: 'ys-step-suggestion' }, '建议处理'))), {
              className: 'ys-step', disabled: busy, 'aria-pressed': index === selected,
              'aria-label': `${name} · ${summary}${done ? ' · 阶段已完成' : suggested ? ' · 建议处理' : ''}`,
              onClick: () => setSelectedStage(index === recommended ? null : index),
            }));
        })));
    }

    function DocumentShelf({ report, currentVersion, request, busy }) {
      const history = report.prdVersions ?? [];
      const hasDesign = report.documents.design.entries > 0;
      const actions = {
        prd: [report.readiness.importPrd.ready && button(report.documents.prd.found ? '导入 / 更新' : '导入 PRD', {
          key: 'import', disabled: busy, onClick: () => request('importPrd', {}),
        }),
          history.length > (currentVersion ? 1 : 0) && button('历史版本', {
            key: 'history', disabled: busy, onClick: () => request('document', { kind: 'prd', version: currentVersion ?? history[0].version }),
          })],
        design: report.readiness.design.ready && button(hasDesign ? '复核设计' : '讨论设计', {
          disabled: busy, onClick: () => request('design', hasDesign ? { revise: '1' } : {}),
        }),
        tasks: report.readiness.plan.ready && button('编排任务', { disabled: busy, onClick: () => request('plan', {}) }),
        agents: button('自定义规则', { disabled: busy, onClick: () => request('rules', {}) }),
      };
      return h('section', { className: 'ys-card ys-docs', 'aria-labelledby': 'ys-docs' },
        h('div', { className: 'ys-card-header' }, h('h2', { id: 'ys-docs' }, '工程文档')),
        h('ul', { className: 'ys-doc-list' }, Object.entries(documents).map(([kind, { name, unit, format }]) => {
          const doc = report.documents[kind];
          const issues = report.issues.filter(issue => issue.kind === kind && !['missing', 'unindexed'].includes(issue.code));
          const status = !doc.found ? doc.path ? '缺失' : '路径待确认'
            : doc.entries === null ? '已读取' : doc.entries ? `${doc.entries} ${unit}` : '已读取 · 待整理';
          const content = h(Fragment, null,
            h('span', { className: 'ys-doc-name' }, name,
              kind === 'prd' && currentVersion && h(PrdVersion, { version: currentVersion })),
            h('code', { className: 'ys-doc-path' }, doc.path ?? '在 AGENTS.md 指定路径'),
            h('span', { className: 'ys-doc-state', 'data-ready': doc.found && doc.entries !== 0 }, status));
          return h('li', { key: kind },
            h('div', { className: 'ys-doc-row' },
              doc.found ? h('button', { className: 'ys-doc', type: 'button', disabled: busy,
                onClick: () => request('document', { kind }) }, content) : h('div', { className: 'ys-doc' }, content),
              h('div', { className: 'ys-doc-tools' }, actions[kind])),
            doc.found && doc.entries === 0 && h('p', { className: 'ys-doc-hint' }, '条目格式 ', h('code', null, format)),
            issueList(issues.map(issue => issue.message)));
        })),
        issueList(report.issues.filter(issue => issue.kind === 'reviews').map(issue => issue.message)),
        h('div', { className: 'ys-doc-actions' },
          report.documents.prd.found &&
            button('整理现有 PRD', { disabled: busy, onClick: () => request('requirements', {}) }),
          button('初始化工程文档', { disabled: busy, onClick: () => request('initialize', {}) })));
    }

    function TaskTable({ tasks, selected, select }) {
      return h('ul', { className: 'ys-task-list', 'aria-label': '任务列表' }, tasks.map(task =>
        h('li', { key: task.id }, h('button', {
          type: 'button', className: 'ys-task', 'aria-pressed': selected === task.id, onClick: () => select(task.id),
        }, h('span', { className: 'ys-task-id' }, h('code', null, task.id), task.priority && h('small', null, task.priority)),
        h('strong', null, task.title), h('span', { className: 'ys-task-owner' }, task.owner || '未分派'), taskStatus(task)))));
    }

    function TaskDetail({ task, owner, setOwner, request, busy, detailRef }) {
      if (!task) return null;
      return h('section', { className: 'ys-task-detail', 'aria-label': '任务详情', tabIndex: -1, ref: detailRef },
        h('header', { className: 'ys-row' }, h('code', null, task.id), taskStatus(task)),
        h('h3', null, task.title),
        h('dl', { className: 'ys-fields' },
          h('dt', null, '需求与设计'), h('dd', null, [...task.reqs, ...task.designs].join(' · ') || '待补齐'),
          h('dt', null, '前置任务'), h('dd', null, task.deps.join(' · ') || '无'),
          h('dt', null, '写入范围'), h('dd', null, task.files.join('、') || '待补齐'),
          h('dt', null, '验收标准'), h('dd', null, task.acceptance || '待补齐')),
        issueList([...new Set([task.reason, ...task.problems.map(problem => problem.text)].filter(Boolean))]),
        ['TODO', 'IN_PROGRESS'].includes(task.status) && h('form', { className: 'ys-task-actions', onSubmit: event => {
          event.preventDefault();
          request('start', { taskId: task.id, owner });
        } }, h('label', { className: 'ys-field' }, h('span', null, '执行者'), h('input', {
          value: owner, placeholder: '姓名或 Agent 标识', maxLength: 80, onChange: event => setOwner(event.target.value),
        })), h('button', { type: 'submit', className: 'ys-primary', disabled: busy }, '检查执行条件')),
        task.seal ? button('查看交付清单', { disabled: busy, onClick: () => request('delivery', { key: task.seal.key }) })
          : ['REVIEW', 'DONE'].includes(task.status) && button('检查验收', { disabled: busy, onClick: () => request('review', { taskId: task.id }) }));
    }

    function Tasks({ report, filter, setFilter, tasks, focused, selectTask, owner, setOwner, request, busy, detailRef, boardRef }) {
      const hasTasks = report.tasks.length > 0;
      return h('section', { className: 'ys-card ys-tasks', 'aria-labelledby': 'ys-tasks', tabIndex: -1, ref: boardRef },
        h('div', { className: 'ys-card-header' }, h('h2', { id: 'ys-tasks' }, '任务工作台'),
          hasTasks && h('span', { className: 'ys-muted' }, `${report.tasks.length} 项 · ${report.counts.DONE} 已完成`)),
        hasTasks ? h(Fragment, null,
          h('div', { className: 'ys-filters', 'aria-label': '按任务状态筛选' },
            [['', '全部'], ...Object.entries(states)].map(([key, label]) => button(
              h(Fragment, null, label, h('span', null, key ? report.counts[key] : report.tasks.length)),
              { key, 'aria-pressed': filter === key, onClick: () => setFilter(key) }))),
          tasks.length ? h('div', { className: 'ys-task-layout', 'data-focused': Boolean(focused) },
            h(TaskTable, { tasks, selected: focused?.id, select: selectTask }),
            h(TaskDetail, { task: focused, owner, setOwner, request, busy, detailRef }))
            : h('p', { className: 'ys-empty' }, `没有${states[filter]}的任务。`))
          : h('div', { className: 'ys-empty' },
            h('h3', null, report.documents.tasks.found ? '清单中还没有可识别的任务' : '尚未建立任务清单'),
            h('p', null, report.documents.tasks.found
              ? '检查任务是否使用了 TASK ID，或继续按已确认设计编排任务。'
              : '需求和设计确认后，编排的任务会在这里显示。')));
    }

    function DiffControls({ diffRef, git, baseline, setBaseline, busy, request }) {
      return h('details', { className: 'ys-card ys-diff-controls', ref: diffRef },
        h('summary', null, '任务差分', h('span', { className: 'ys-muted' }, '需求或设计变更时使用')),
        h('form', { className: 'ys-diff-form', onSubmit: event => { event.preventDefault(); request('diff', { ref: baseline.trim() }); } },
          h('label', { className: 'ys-field' }, h('span', null, 'Git 基线'), h('input', {
            value: baseline, maxLength: 160, placeholder: 'HEAD、提交、分支或标签', onChange: event => setBaseline(event.target.value),
          })),
          h('button', { type: 'submit', className: 'ys-primary', disabled: busy || !baseline.trim() || !git.head && baseline.trim() === 'HEAD' }, '生成任务差分'),
          h('p', { className: 'ys-muted' }, git.head ? '将基线中的需求、设计与任务同当前工作区比较。' : '仓库尚无 HEAD 提交，请选择已有提交，或在设计确认后编排首批任务。')));
    }

    function DiffPreview({ data, selected, setSelected }) {
      function toggle(index) {
        setSelected(checked => checked.includes(index) ? checked.filter(value => value !== index) : [...checked, index]);
      }
      return h(Fragment, null,
        h('p', { className: 'ys-muted' }, 'Git 基线 ', h('code', null, data.baseline)),
        issueList(data.issues),
        h('h3', null, '任务影响'),
        data.suggestions.length ? h('ul', { className: 'ys-diffs' }, data.suggestions.map((diff, index) => h('li', { key: index },
          h('label', null, h('input', { type: 'checkbox', checked: selected.includes(index), onChange: () => toggle(index) }),
            h('span', null, h('strong', null, diff.action), ' ', diff.task?.id ?? diff.reasons[0],
              diff.newId && ` → ${diff.newId}`,
              h('small', null, diff.task?.title, diff.task?.title ? ' · ' : '', diff.reasons.join(' · ')))),
          diff.edit && h('div', { className: 'ys-line-diff' }, h('code', null, `− ${diff.edit.before}`), h('code', null, `+ ${diff.edit.after}`)))))
          : h('p', null, '比对结果没有需要调整的任务。'),
        Object.entries(data.changes).flatMap(([kind, changes]) => changes.map(change => h('details', {
          className: 'ys-change', key: `${kind}-${change.id}`,
        }, h('summary', null, `${change.id} · ${change.type}`),
        h('div', { className: 'ys-compare' },
          h('div', null, h('small', null, `基线 · ${data.oldPaths[kind] ?? '—'} ${change.before?.line ?? ''}`), h('pre', null, change.before?.text || '—')),
          h('div', null, h('small', null, `当前 · ${data.paths[kind] ?? '—'} ${change.after?.line ?? ''}`), h('pre', null, change.after?.text || '—')))))));
    }

    const sourceFileKey = file => JSON.stringify([file.name, file.size, file.lastModified]);

    function PrdSourceFiles({ files, setFiles, busy }) {
      const picker = useRef(null);
      const dragDepth = useRef(0);
      const [dragging, setDragging] = useState(false);
      const [folderIgnored, setFolderIgnored] = useState(false);
      function addFiles(newFiles) {
        setFiles(current => {
          const unique = new Map(current.map(file => [sourceFileKey(file), file]));
          for (const file of newFiles) {
            const key = sourceFileKey(file);
            if (!unique.has(key)) unique.set(key, file);
          }
          return [...unique.values()];
        });
      }
      function dragEnter(event) {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDragging(true);
      }
      function dragLeave() {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }
      function drop(event) {
        const { files: dropped, items, types } = event.dataTransfer;
        if (!dropped.length && !types.includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        dragDepth.current = 0;
        setDragging(false);
        if (busy) return;
        const fileItems = Array.from(items).filter(item => item.kind === 'file');
        const regularFiles = fileItems.filter(item => !item.webkitGetAsEntry?.()?.isDirectory);
        const hasFolder = regularFiles.length !== fileItems.length;
        setFolderIgnored(hasFolder);
        addFiles(hasFolder ? regularFiles.map(item => item.getAsFile()).filter(Boolean) : Array.from(dropped));
      }
      return h('section', { className: 'ys-prd-sources', 'aria-labelledby': 'ys-prd-sources' },
        h('h3', { id: 'ys-prd-sources' }, '需求文件'),
        h('div', { className: 'ys-prd-drop', 'data-dragging': dragging && !busy,
          onDragEnter: dragEnter, onDragLeave: dragLeave, onDrop: drop,
          onDragOver: event => {
            if (!event.dataTransfer.types.includes('Files')) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
          },
        }, h('span', null, '拖动文件到此处'), button('选择文件', { disabled: busy, onClick: () => picker.current.click() }),
        h('input', { ref: picker, type: 'file', multiple: true, hidden: true, disabled: busy,
          onChange: event => {
            if (event.target.files.length) {
              setFolderIgnored(false);
              addFiles(Array.from(event.target.files));
            }
            event.target.value = '';
          },
        })),
        h('p', { className: 'ys-muted', role: 'status' }, folderIgnored ? `目录已跳过。已选 ${files.length} 个文件。`
          : files.length ? `已选 ${files.length} 个文件` : '支持一次选择或拖入多个文件。'),
        files.length > 0 && h('ul', { className: 'ys-source-files' }, files.map(file => h('li', { key: sourceFileKey(file) },
          h('span', null, file.name), button('移除', { disabled: busy, 'aria-label': `移除 ${file.name}`,
            onClick: () => setFiles(current => current.filter(item => item !== file)),
          })))));
    }

    function PrdImportForm({ data, form, busy }) {
      return h('div', { className: 'ys-prd-import' },
        h('div', { className: 'ys-prd-version-summary' },
          data.current ? h(PrdVersion, { version: data.current }) : h('strong', null, '尚无当前 PRD'),
          data.ready && h('p', { className: 'ys-muted' }, data.current
            ? `确认变更后归档 ${data.current}，生效版本为 ${data.update.version}。`
            : `确认后建立 ${data.update.version}。`)),
        data.ready ? h(Fragment, null,
          data.current && h('fieldset', { className: 'ys-prd-modes' }, h('legend', null, '更新方式'),
            h('div', { className: 'ys-prd-mode-options' }, prdModes.map(({ value, label, description }) =>
              h('label', { className: 'ys-prd-mode', key: value, 'data-selected': form.mode === value },
                h('input', { type: 'radio', name: 'ys-prd-mode', value, checked: form.mode === value, disabled: busy,
                  'aria-labelledby': `ys-prd-mode-${value}`, 'aria-describedby': `ys-prd-mode-${value}-help`,
                  onChange: () => form.setMode(value),
                }), h('span', null, h('strong', { id: `ys-prd-mode-${value}` }, label),
                  h('small', { id: `ys-prd-mode-${value}-help` }, description)))))),
          h(PrdSourceFiles, { files: form.files, setFiles: form.setFiles, busy }),
          h('label', { className: 'ys-prd-intake' }, h('span', null, '粘贴需求说明'),
            h('textarea', { value: form.intake, rows: 4, disabled: busy, onChange: event => form.setIntake(event.target.value) })),
          h('p', { className: 'ys-muted' }, '在会话中发送草稿，审阅变更补丁后再确认应用。')) : issueList(data.problems));
    }

    function ActorField({ actor, setActor, busy, label = '确认人' }) {
      return h('label', { className: 'ys-field ys-actor' }, h('span', null, label),
        h('input', { value: actor, maxLength: 80, placeholder: '姓名或团队身份', disabled: busy,
          onChange: event => setActor(event.target.value) }));
    }

    function ApprovalDetails({ data, form, busy }) {
      const baseline = data.baseline;
      const designs = data.designs ?? [];
      if (!baseline && !designs.length) return null;
      const pending = designs.filter(row => row.eligible && !row.approval);
      const confirmable = baseline && !baseline.approval && baseline.requirements.some(row => row.state === 'confirmed');
      return h('section', { className: 'ys-approval', 'aria-label': '版本确认' },
        baseline && h('div', null,
          h('strong', null, baseline.approval ? 'PRD 已确认' : 'PRD 等待确认'),
          h('p', { className: 'ys-muted' }, baseline.approval
            ? baseline.version + ' · ' + baseline.approval.actor
            : '核对文档里的需求来源与验收标准，再确认当前版本。'),
          h('ul', { className: 'ys-scope' }, baseline.requirements.map(row =>
            h('li', { key: row.id }, h('code', null, row.id), h('strong', null, row.title),
              h('small', null, row.state === 'confirmed' ? row.acceptance : row.state === 'retired' ? '已废弃' : '待处理'))))),
        (confirmable || pending.length > 0) && h(ActorField, { ...form, busy }),
        confirmable && primary('确认当前 PRD', { disabled: busy || !form.actor.trim(), onClick: () =>
          form.confirm({ kind: 'prd', key: baseline.key, actor: form.actor.trim() }) }),
        designs.length > 0 && h('ul', { className: 'ys-scope' }, designs.map(row => h('li', { key: row.id },
          h('code', null, row.id), h('strong', null, row.title),
          row.approval ? h('small', null, '已确认 · ' + row.approval.actor) :
            row.eligible ? button('确认此设计', { disabled: busy || !form.actor.trim(), onClick: () =>
              form.confirm({ kind: 'design', key: row.key, designId: row.id, actor: form.actor.trim() }) })
              : h('small', null, '设计待完善')))));
    }

    function previewContent(panel, selected, setSelected, form, viewVersion, busy) {
      const { data, action, params } = panel;
      if (action === 'document') {
        const currentVersion = data.versions?.find(row => row.current)?.version;
        return { title: documents[params.kind].name, subtitle: data.path,
          content: h(Fragment, null,
            data.versions?.length > 0 && h('div', { className: 'ys-version-picker' },
              currentVersion && h(PrdVersion, { version: currentVersion }),
              !currentVersion && data.versions.length === 1 && h('span', { className: 'ys-muted' }, `历史版本 ${data.version}`),
              data.versions.length > 1 && h('label', { className: 'ys-field' }, h('span', null, '查看版本'),
                h('select', { value: data.version, disabled: busy, onChange: event => viewVersion(event.target.value) },
                  data.versions.map(row => h('option', { key: row.version, value: row.version }, row.version + (row.current ? ' · 当前' : ' · 历史')))))),
            h('pre', { className: 'ys-document' }, data.text || '文档为空。'),
            h(ApprovalDetails, { data, form, busy })),
        };
      }
      if (action === 'deliveryHistory') return {
        title: '历史交付清单',
        content: data.length ? h('ul', { className: 'ys-scope' }, data.map(row => h('li', { key: row.key },
          h('strong', null, row.title), h('small', null, [row.prd, row.actor, row.at?.slice(0, 10)].filter(Boolean).join(' · ')),
          button('查看交付清单', { disabled: busy, onClick: () => form.showManifest(row.key) }))))
          : h('p', null, '本工作区暂无已归档的交付。'),
      };
      if (action === 'delivery') return {
        title: '交付清单', subtitle: data.title,
        content: h(Fragment, null,
          h('dl', { className: 'ys-fields' },
            h('dt', null, '验收人'), h('dd', null, data.actor),
            data.contract && h(Fragment, null, h('dt', null, 'PRD 版本'), h('dd', null, data.contract.version)),
            h('dt', null, '候选版本'), h('dd', null, h('code', null, data.candidate.digest)),
            h('dt', null, '验证证据'), h('dd', null, data.evidence.evidence)),
          button('下载交付清单', { disabled: busy, onClick: () => form.saveManifest(data) }),
          data.contract?.approval?.snapshot && button('下载已确认 PRD', { disabled: busy, onClick: () =>
            form.getArtifact(params.key, data.contract.approval.snapshot.path) }),
          data.artifacts.length > 0 && h('ul', { className: 'ys-run-files' }, data.artifacts.map(file => h('li', { key: file.path },
            button(file.path, { disabled: busy, onClick: () => form.getArtifact(params.key, file.path) }))))),
      };
      if (action === 'importPrd') return {
        title: data.current ? '导入 / 更新 PRD' : '导入 PRD', subtitle: data.path,
        label: data.ready ? '准备导入会话' : null, disabled: !form.files.length && !form.intake.trim(),
        content: h(PrdImportForm, { data, form, busy }),
      };
      if (action === 'revisePrd') return {
        title: '修改需求', subtitle: data.path, label: data.ready ? '开始需求变更对话' : null,
        content: data.ready ? h(Fragment, null,
          h('p', null, '在对话中说明变更内容，审阅 PRD 补丁和受影响的设计。'),
          data.current && h('p', { className: 'ys-muted' }, `当前 ${data.current} · 确认更新后保存为 ${data.update.version}`))
          : issueList(data.problems),
      };
      if (action === 'rules') return {
        title: '自定义协作规则', subtitle: data.paths.agents, label: '打开规则编辑会话', disabled: !form.rules.trim(),
        content: h('label', { className: 'ys-field ys-doc-form' }, h('span', null, '要新增或修改的规则'),
          h('textarea', { value: form.rules, rows: 8, disabled: busy,
            onChange: event => form.setRules(event.target.value) })),
      };
      if (Object.hasOwn(preparations, action)) {
        const { title, button: label, summary } = preparations[action];
        return { title, subtitle: data.path, label: data.ready ? label : null,
          content: h(Fragment, null, h('p', null, summary), issueList(data.problems),
            action !== 'requirements' && data.items.length > 0 && h('ul', { className: 'ys-scope' }, data.items.map(row =>
              h('li', { key: row.id }, h('code', null, row.id), h('strong', null, row.title),
                row.designs.length > 0 && h('small', null, row.designs.join(' · ')))))) };
      }
      if (action === 'initialize') return {
        title: '初始化工程文档', label: '打开初始化会话',
        content: h(Fragment, null, h('p', null, '在会话中盘点已有文档，预览需要补齐的内容。'),
          data.create.length > 0 && h('ul', null, data.create.map(row => h('li', { key: row.kind }, h('code', null, row.path)))),
          issueList(data.issues.filter(issue => issue.code !== 'missing').map(issue => issue.message))),
      };
      if (action === 'start') return {
        title: '执行预检', subtitle: `${data.task.id} · ${data.task.title}`, label: data.ready ? '打开开发会话' : null,
        content: h(Fragment, null, h('p', null, `执行者 ${data.assignee || '待分派'}`),
          data.ready ? h('p', null, '依赖、设计与写入范围已通过预检。请在开发会话发送草稿。') : issueList(data.problems)),
      };
      if (action === 'review') {
        const canClose = data.ready && !data.delivery;
        const round = data.round;
        const heading = data.delivery ? '交付清单已归档。' : '验收通过，等待负责人确认结项。';
        return { title: '验收检查', subtitle: `${data.task.id} · ${data.task.title}`,
          label: canClose ? '确认结项并归档' : !data.ready && data.canReview ? '打开独立审核会话' : null,
          disabled: canClose && !form.actor.trim(),
          content: h(Fragment, null,
            h('p', { role: 'status' }, data.ready ? heading : !round && data.canReview ? '等待独立审核' : '验收待处理'),
            h('dl', { className: 'ys-fields' },
              h('dt', null, '开发负责人'), h('dd', null, data.task.owner || '待分配'),
              h('dt', null, '审核记录'), h('dd', null, data.path ?? '待确认'),
              h('dt', null, '候选摘要'), h('dd', null, h('code', null, data.candidate)),
              round && h(Fragment, null,
                h('dt', null, '审核者'), h('dd', null, round.reviewer || '待填写'),
                h('dt', null, '测试结果'), h('dd', null, round.test || '待填写'),
                h('dt', null, '结论'), h('dd', null, round.verdict || '待填写'),
                h('dt', null, '未关闭 P0/P1'), h('dd', null, round.issues || '待填写'),
                h('dt', null, '测试证据'), h('dd', null, round.evidence || '待填写'),
                round.release && h(Fragment, null, h('dt', null, '发布交接'), h('dd', null, round.release)))),
            issueList(data.problems),
            canClose && h('div', { className: 'ys-change' },
              h(ActorField, { ...form, busy, label: '结项负责人' }),
              data.taskEdit && h('div', { className: 'ys-line-diff' },
                h('code', null, data.taskEdit.before), h('code', null, data.taskEdit.after)))) };

      }
      return { title: '任务差分', label: data.suggestions.length ? '打开差分处理会话' : null,
        disabled: !selected.length, content: h(DiffPreview, { data, selected, setSelected }) };
    }

    function Preview({ panel, close, apply, resume, refresh, viewVersion, selected, setSelected, busy, error, prompt, confirm, getArtifact, saveManifest, showManifest }) {
      const dialog = useRef(null);
      const [copyStatus, setCopyStatus] = useState('');
      const [files, setFiles] = useState([]);
      const [intake, setIntake] = useState('');
      const [mode, setMode] = useState('supplement');
      const [rules, setRules] = useState('');
      const [actor, setActor] = useState('');
      const form = { files, setFiles, intake, setIntake, mode, setMode, rules, setRules, actor, setActor, confirm, getArtifact, saveManifest, showManifest };
      const { title, subtitle, label, content, disabled } = previewContent(panel, selected, setSelected, form, viewVersion, busy);
      useEffect(() => {
        const node = dialog.current;
        node.showModal();
        return () => node.close();
      }, []);
      useEffect(() => setCopyStatus(''), [prompt]);
      async function copy() {
        try {
          await navigator.clipboard.writeText(prompt);
          setCopyStatus('已复制');
        } catch {
          setCopyStatus('请从文本框复制草稿。');
        }
      }
      return h('dialog', { className: 'ys-drawer', ref: dialog, 'aria-labelledby': 'ys-drawer-title',
        onCancel: event => { event.preventDefault(); close(); },
      }, h('div', { className: 'ys-drawer-layout' },
        h('header', { className: 'ys-drawer-header' },
          h('div', null, h('h2', { id: 'ys-drawer-title' }, title), subtitle && h('p', { className: 'ys-muted' }, subtitle)),
          button('关闭', { onClick: close, autoFocus: true })),
        h('div', { className: 'ys-drawer-body' }, content,
          prompt && h('details', { className: 'ys-prompt', open: true }, h('summary', null, '会话草稿'),
            h('textarea', { readOnly: true, value: prompt, rows: 8, 'aria-label': '会话草稿' }),
            navigator.clipboard && button('复制草稿', { onClick: copy }),
            copyStatus && h('span', { className: 'ys-muted', role: 'status' }, copyStatus))),
        (label || resume || refresh || error) && h('footer', { className: 'ys-drawer-footer' },
          error && h('p', { className: 'ys-error', role: 'alert' }, error),
          label && primary(busy ? '正在准备会话…' : label, { disabled: busy || disabled,
          onClick: () => apply({ files, intake, mode: panel.data.current ? mode : undefined, rules, actor }) }),
          resume && button(panel.action === 'review' ? '返回审核会话' : '继续上次对话', { disabled: busy, onClick: resume }),
          refresh && button('刷新验收', { disabled: busy, onClick: refresh }),
          panel.action === 'diff' && h('span', { className: 'ys-muted' }, `已选 ${selected.length} 项`))));
    }

    function ConversationContent({ renderFactorySlot }) {
      return renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false });
    }

    function WorkspaceForm({ modal, path, setPath, busy, adding, error, add, close }) {
      const dialog = useRef(null);
      useEffect(() => {
        if (!modal) return;
        const node = dialog.current;
        node.showModal();
        return () => node.close();
      }, [modal]);

      const form = h('form', { className: `ys-intake${modal ? '' : ' ys-card'}`, 'aria-labelledby': 'ys-add-workspace-title',
        onSubmit: event => { event.preventDefault(); if (!busy && !adding && path.trim()) add(false); } },
        h('h2', { id: 'ys-add-workspace-title' }, '添加工作区'),
        h('label', { className: 'ys-intake-field' }, h('strong', null, '本机目录'),
          h('input', { value: path, autoFocus: modal, placeholder: '输入绝对路径', disabled: busy || adding,
            onChange: event => setPath(event.target.value) })),
        error && h('p', { className: 'ys-error', role: 'alert' }, error),
        h('div', { className: 'ys-intake-actions' },
          button('选择文件夹', { disabled: busy || adding, onClick: () => add(true) }),
          modal && button('取消', { disabled: adding, onClick: close }),
          h('button', { type: 'submit', className: 'ys-primary', disabled: busy || adding || !path.trim() }, '添加目录')));
      return modal ? h('dialog', { className: 'ys-workspace-dialog', ref: dialog, 'aria-labelledby': 'ys-add-workspace-title',
        onCancel: event => { event.preventDefault(); if (!adding) close(); },
      }, form) : form;
    }

    function Intake({ busy, start, baseline, hasPrd, hasDesign, request }) {
      const [mode, setMode] = useState('prd');
      const [intake, setIntake] = useState('');
      const isPrd = mode === 'prd';
      const pendingDesign = baseline?.approval && baseline.riskMissing?.length > 0;
      const ready = baseline?.approval && !pendingDesign &&
        baseline.requirements.every(row => row.state === 'confirmed' || row.state === 'retired');
      const valid = isPrd ? ready : intake.trim();
      return h('form', { className: 'ys-card ys-intake', 'aria-labelledby': 'ys-intake-title',
        onSubmit: event => {
          event.preventDefault();
          if (valid && !busy) start(mode, isPrd ? '' : intake.trim(), isPrd ? baseline : null);
        } },
        h('h2', { id: 'ys-intake-title' }, '启动交付'),
        h('div', { className: 'ys-mode-picker', role: 'group', 'aria-label': '交付方式' },
          Object.entries(runModes).map(([value, label]) => button(label, { key: value, disabled: busy,
            'aria-pressed': mode === value, onClick: () => setMode(value) }))),
        isPrd ? h(Fragment, null,
          h('p', { className: 'ys-muted' }, ready
            ? '本次交付使用已确认的 PRD ' + baseline.version + '，共 ' + baseline.requirements.filter(row => row.state === 'confirmed').length + ' 条需求。'
            : pendingDesign ? '先确认这些需求的技术设计：' + baseline.riskMissing.join('、')
              : '导入完整需求资料，整理并确认 PRD，即可一键交付或按阶段交接。'),
          h('div', { className: 'ys-intake-actions' },
            button(ready ? '查看已确认 PRD' : hasPrd ? '审阅 PRD' : '导入需求资料', { disabled: busy, onClick: () =>
              hasPrd ? request('document', { kind: 'prd' }) : request('importPrd', {}) }),
            pendingDesign && button(hasDesign ? '查看架构设计' : '讨论技术设计', { disabled: busy, onClick: () =>
              hasDesign ? request('document', { kind: 'design' }) : request('design', {}) }),
            hasPrd && !ready && button('更新需求资料', { disabled: busy, onClick: () => request('importPrd', {}) })))
          : h('label', { className: 'ys-intake-field' }, h('strong', null, '要实现什么'),
            h('textarea', { rows: 3, maxLength: 8000, value: intake, disabled: busy,
              placeholder: '描述小改动的目标、期望结果和验收条件', onChange: event => setIntake(event.target.value) })),
        h('div', { className: 'ys-intake-actions' },
          h('button', { type: 'submit', className: 'ys-primary', disabled: busy || !valid },
            busy ? '正在处理…' : isPrd ? '按此 PRD 一键交付' : '开始实现')));
    }

    function RunCard({ run, busy, embedded, open, control, download, approve, showManifest }) {
      const [actor, setActor] = useState('');
      const [accepted, setAccepted] = useState(false);
      const state = runStates[run.status] ?? run.status;
      const awaiting = run.status === 'review' ? run.proposal : null;
      useEffect(() => setAccepted(false), [awaiting?.candidate.digest]);
      const canResume = ['waiting', 'paused', 'review'].includes(run.status);
      const canPause = ['dispatching', 'running', 'blocked'].includes(run.status);
      const canStop = ['waiting', 'paused', 'blocked', 'review'].includes(run.status);
      const finished = run.tasks.filter(task => task.status === 'DONE').length;
      return h('section', { className: 'ys-card ys-run', 'aria-label': run.title },
        h('div', { className: 'ys-run-heading' },
          h('div', null, h('p', { className: 'ys-muted' }, runModes[run.mode]),
            h('h2', null, run.title)),
          h('span', { className: 'ys-run-state', role: 'status' }, state)),
        h('ol', { className: 'ys-run-stages', 'aria-label': '执行阶段' }, [...run.stages, 'delivery'].map(stage =>
          h('li', { key: stage, 'aria-current': stage === (run.status === 'done' ? 'delivery' : run.stage) ? 'step' : undefined },
            stage === 'delivery' ? '交付' : runStages[stage]))),
        run.baseline && h('p', { className: 'ys-muted' }, 'PRD ' + run.baseline.version + ' · ' + run.baseline.path),
        run.reason && h('p', { className: 'ys-run-copy' }, run.reason),
        run.status === 'blocked' && h('p', { className: 'ys-muted' }, '在执行对话中补充信息或说明如何处理。'),
        run.design && h('details', null, h('summary', null, '技术设计'), h('p', { className: 'ys-run-copy' }, run.design)),
        run.tasks.length > 0 && h('details', { open: true },
          h('summary', null, `任务进度 · ${finished}/${run.tasks.length} 已完成`),
          h('ul', { className: 'ys-run-tasks' }, run.tasks.map(task => h('li', { key: task.id },
            h('div', null, h('strong', null, task.title), h('p', { className: 'ys-muted' }, task.acceptance),
              task.reqs?.length && h('small', null, task.reqs.join(' · '))), taskStatus(task))))),
        awaiting && h('section', { key: awaiting.candidate.digest, className: 'ys-approval', 'aria-label': '验收候选' },
          h('h3', null, '候选等待验收'),
          h('p', { className: 'ys-run-copy' }, awaiting.summary),
          awaiting.commands?.length ? h('ul', null, awaiting.commands.map(row =>
            h('li', { key: row.callId }, row.command + ' · 退出码 ' + row.exitCode)))
            : h('p', { className: 'ys-run-copy' }, '人工验收 · ' + awaiting.evidence),
          h('p', { className: 'ys-muted' }, '候选 ' + awaiting.candidate.digest.slice(0, 12)),
          h(ActorField, { actor, setActor, busy, label: '验收负责人' }),
          h('label', { className: 'ys-check' }, h('input', { type: 'checkbox', checked: accepted, disabled: busy,
            onChange: event => setAccepted(event.target.checked) }), '我已核对验证证据和交付范围，未关闭的 P0/P1 为 0'),
          primary('确认验收并交付', { disabled: busy || !actor.trim() || !accepted, onClick: () =>
            approve(run, actor.trim()) })),
        run.result && h('div', { className: 'ys-result' },
          h('h3', null, '交付成果'), h('p', { className: 'ys-run-copy' }, run.result.summary),
          run.result.manifest && button('查看交付清单', { disabled: busy, onClick: () => showManifest(run.result.manifest) }),
          h('details', null, h('summary', null, '验证证据'), h('p', { className: 'ys-run-copy' }, run.result.evidence)),
          run.result.files.length > 0 && h('ul', { className: 'ys-run-files' }, run.result.files.map(file => h('li', { key: file.path },
            button(file.path, { disabled: busy, title: `下载 ${file.path}`, onClick: () => download(run.id, file.path) }))))),
        h('div', { className: 'ys-intake-actions' },
          !embedded && button(run.status === 'done' ? '查看交付对话' : '查看执行对话', { disabled: busy, onClick: () => open(run) }),
          canResume && primary(awaiting ? '重新验证' : '继续执行', { disabled: busy, onClick: () => control(run, 'resume') }),
          canPause && button('暂停', { disabled: busy, onClick: () => control(run, 'pause') }),
          canStop && button('结束运行', { disabled: busy, onClick: () => control(run, 'stop') })));
    }

    function Panel({ ctx, stageSessions, SessionProvider, renderSlot }) {
      const [catalog, setCatalog] = useState(null);
      const [workspace, setWorkspace] = useState('');
      const [report, setReport] = useState(null);
      const [snapshot, setSnapshot] = useState(0);
      const [filter, setFilter] = useState('');
      const [task, setTask] = useState('');
      const [owner, setOwner] = useState('');
      const [baseline, setBaseline] = useState('HEAD');
      const [selectedStage, setSelectedStage] = useState(null);
      const [preview, setPreview] = useState(null);
      const [chat, setChat] = useState(null);
      const [runs, setRuns] = useState(null);
      const [runError, setRunError] = useState('');
      const [workspaceFormOpen, setWorkspaceFormOpen] = useState(false);
      const [intakeOpen, setIntakeOpen] = useState(false);
      const [workspacePath, setWorkspacePath] = useState('');
      const [workspaceError, setWorkspaceError] = useState('');
      const [addingWorkspace, setAddingWorkspace] = useState(false);
      const [checked, setChecked] = useState([]);
      const [prompt, setPrompt] = useState('');
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const active = useRef(null);
      const detailRef = useRef(null);
      const boardRef = useRef(null);
      const revealDetails = useRef(false);
      const diffRef = useRef(null);
      const runAction = useRef(null);
      const runRefresh = useRef(0);

      useEffect(() => {
        const ctrl = new AbortController();
        api({ action: 'workspaces' }, ctrl.signal).then(rows => {
          if (ctrl.signal.aborted) return;
          setCatalog(rows);
          const current = ctx.get('uiWorkspace')?.mainReference?.sessionId;
          const same = current && rows.find(row => row.sessionIds.includes(current));
          setWorkspace(same?.id ?? rows[0]?.id ?? '');
        }).catch(failure => { if (!ctrl.signal.aborted) setError(failure.message); });
        return () => ctrl.abort();
      }, [ctx]);

      useEffect(() => {
        active.current?.abort();
        if (!workspace) { setBusy(false); return undefined; }
        const ctrl = new AbortController();
        active.current = ctrl;
        setBusy(true);
        setError('');
        api({ action: 'overview', workspace }, ctrl.signal).then(data => {
          if (ctrl.signal.aborted) return;
          setReport(data);
        }).catch(failure => {
          if (ctrl.signal.aborted) return;
          setReport(null);
          setError(failure.message);
        }).finally(() => { if (!ctrl.signal.aborted) setBusy(false); });
        return () => ctrl.abort();
      }, [workspace, snapshot]);

      useEffect(() => {
        if (!workspace) return;
        const ctrl = new AbortController();
        let timer;
        async function refresh() {
          const sequence = ++runRefresh.current;
          try {
            const rows = await api({ action: 'runs', workspace }, ctrl.signal);
            if (!ctrl.signal.aborted && sequence === runRefresh.current) setRuns(rows);
          } catch (failure) {
            if (!ctrl.signal.aborted && sequence === runRefresh.current) setRunError(failure.message);
          } finally {
            if (!ctrl.signal.aborted) timer = setTimeout(refresh, 2000);
          }
        }
        refresh();
        return () => { ctrl.abort(); clearTimeout(timer); runRefresh.current++; };
      }, [workspace]);

      const delivery = report?.delivery;
      const tasks = report?.tasks.filter(row => !filter || taskState(row) === filter) ?? [];
      const preferred = task || delivery?.task;
      const focused = tasks.find(row => row.id === preferred) ?? tasks[0];
      useEffect(() => setOwner(focused?.owner ?? ''), [focused?.id, focused?.owner]);
      useEffect(() => {
        if (revealDetails.current && detailRef.current) {
          revealDetails.current = false;
          detailRef.current.focus({ preventScroll: true });
          detailRef.current.scrollIntoView({ block: 'nearest' });
        }
      });
      useEffect(() => () => active.current?.abort(), []);
      useEffect(() => () => runAction.current?.abort(), []);
      useEffect(() => () => chat?.reference.release(), [chat?.reference]);
      const chatRun = chat?.runId ? runs?.find(run => run.id === chat.runId) : null;
      const composerBlocked = ['dispatching', 'pausing', 'paused', 'stopped'].includes(chatRun?.status);
      useEffect(() => {
        if (!chatRun || !composerBlocked) return;
        const blocks = ctx.get('conversation')?.blocks;
        const id = chatRun.sessionId;
        blocks?.set(id, { reason: `研序交付${runStates[chatRun.status]}` });
        return () => blocks?.set(id, undefined);
      }, [ctx, chatRun?.sessionId, composerBlocked, chatRun?.status]);
      function selectTask(id, clearFilter = true) {
        revealDetails.current = true;
        if (clearFilter) setFilter('');
        setTask(id);
        if (focused?.id === id && detailRef.current) {
          revealDetails.current = false;
          detailRef.current.focus({ preventScroll: true });
          detailRef.current.scrollIntoView({ block: 'nearest' });
        }
      }

      function closePreview() {
        active.current?.abort();
        setBusy(false);
        setPreview(null);
        setPrompt('');
        setError('');
      }

      async function showChat(action, sessionKey, options, signal) {
        const reference = await openStageConversation(ctx, workspace, options, signal);
        if (signal.aborted) {
          reference.release();
          return;
        }
        try {
          await api({ action: 'saveHandoff', workspace }, signal, { key: sessionKey, sessionId: reference.sessionId });
          signal.throwIfAborted();
        } catch (failure) {
          reference.release();
          throw failure;
        }
        stageSessions.set(sessionKey, reference.sessionId);
        setChat({ reference, action });
      }

      function changeRun(operation) {
        if (runAction.current) return;
        const ctrl = new AbortController();
        runAction.current = ctrl;
        setBusy(true);
        setRunError('');
        void operation(ctrl.signal).catch(failure => {
          if (!ctrl.signal.aborted) setRunError(failure.message);
        }).finally(() => {
          runAction.current = null;
          if (!ctrl.signal.aborted) setBusy(false);
        });
      }

      function updateRun(run) {
        if (!run) return;
        runRefresh.current++;
        setRuns(rows => [run, ...(rows ?? []).filter(row => row.id !== run.id)]);
      }

      function startRun(mode, intake, baseline) {
        changeRun(async signal => {
          const conversation = ctx.get('conversation');
          if (!conversation?.sendSession) throw new Error('当前 Harness 组合缺少会话发送组件。');
          const reference = await openStageConversation(ctx, workspace, {}, signal);
          let registered;
          let shown = false;
          let sent = false;
          try {
            const title = baseline ? 'PRD ' + baseline.version : intake.trim().split(/\r?\n/)[0].slice(0, 120);
            const result = await api({ action: 'runStart', workspace }, signal, {
              mode, title, intake, sessionId: reference.sessionId, baselineKey: baseline?.key,
            });
            registered = result.run;
            updateRun(registered);
            const submission = await conversation.sendSession(reference.binding.session, result.prompt, [], 'queue', signal);
            if (submission.kind !== 'success') throw new Error('执行消息未能发送，请重试。');
            sent = true;
            signal.throwIfAborted();
            setIntakeOpen(false);
            setChat({ reference, runId: registered.id });
            shown = true;
          } catch (failure) {
            if (registered && !sent && !signal.aborted) {
              try {
                const { run } = await api({ action: 'runControl', workspace }, signal, { id: registered.id, control: 'stop' });
                updateRun(run);
              } catch { /* The progress poll keeps the run visible if the Host accepted it. */ }
            }
            throw failure;
          } finally {
            if (!shown) reference.release();
          }
        });
      }

      function acceptRun(run, actor) {
        changeRun(async signal => {
          const result = await api({ action: 'runApprove', workspace }, signal, {
            id: run.id, actor, candidate: run.proposal.candidate.digest, verdict: 'PASS', openIssues: 0,
          });
          updateRun(result.run);
        });
      }

      function openRun(run) {
        changeRun(async signal => {
          const reference = await openStageConversation(ctx, workspace, { sessionId: run.sessionId }, signal);
          setChat({ reference, runId: run.id });
        });
      }

      function controlRun(run, control) {
        changeRun(async signal => {
          if (control !== 'resume') {
            const result = await api({ action: 'runControl', workspace }, signal, { id: run.id, control });
            updateRun(result.run);
            return;
          }
          const existing = chat?.runId === run.id ? chat.reference : null;
          const reference = existing ?? await openStageConversation(ctx, workspace, { sessionId: run.sessionId }, signal);
          let shown = false;
          let dispatch;
          try {
            const result = await api({ action: 'runControl', workspace }, signal, { id: run.id, control });
            dispatch = result.run;
            updateRun(dispatch);
            const text = `继续研序交付 ${run.id}。先核对上次进度和工作区已完成的改动，从记录的阶段或当前任务接续。若仍有待确认事项，报告阻塞并等待答复。`;
            const sent = await reference.binding.session.prompt([{ type: 'text', text }], 'queue', signal);
            if (!sent.ok) throw new Error(sent.error?.message || '继续消息未能发送。');
            if (!existing) setChat({ reference, runId: run.id });
            shown = true;
          } catch (failure) {
            if (dispatch) {
              const result = await api({ action: 'runControl', workspace }, signal, {
                id: run.id, control: 'sendFailed', expected: dispatch.updatedAt,
              }).catch(() => null);
              updateRun(result?.run);
            }
            throw failure;
          } finally {
            if (!existing && !shown) reference.release();
          }
        });
      }

      function downloadArtifact(id, file) {
        changeRun(async signal => {
          const query = new URLSearchParams({ action: 'artifact', workspace, id, file });
          const response = await fetch(`/yansu/api?${query}`, { signal, credentials: 'same-origin' });
          if (!response.ok) {
            const data = await response.json().catch(() => null);
            throw new Error(data?.error || '无法下载成果。');
          }
          const url = URL.createObjectURL(await response.blob());
          const link = document.createElement('a');
          link.href = url;
          link.download = file.split('/').at(-1);
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        });
      }

      function saveFile(blob, name) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      function getDeliveredFile(key, file) {
        changeRun(async signal => {
          const query = new URLSearchParams({ action: 'delivery', workspace, key, file });
          const response = await fetch('/yansu/api?' + query, { signal, credentials: 'same-origin' });
          if (!response.ok) throw new Error('无法读取交付文件。');
          saveFile(await response.blob(), file.split('/').at(-1));
        });
      }

      function saveManifest(manifest) {
        saveFile(new Blob([JSON.stringify(manifest, null, 2) + '\n'], { type: 'application/json' }), 'delivery.json');
      }

      function confirmProjectApproval(input) {
        changeRun(async signal => {
          await api({ action: 'confirmApproval', workspace }, signal, input);
          await request('document', { kind: input.kind }, { refreshBoard: true });
        });
      }

      async function request(action, params, { apply = false, resume, files = [], intake = '', mode, rules = '', actor = '', refreshBoard = false } = {}) {
        active.current?.abort();
        const ctrl = new AbortController();
        active.current = ctrl;
        setBusy(true);
        setError('');
        setPrompt('');
        try {
          if (resume) {
            await showChat(action, stageSessionKey(workspace, action, preview.data), { sessionId: resume }, ctrl.signal);
            return;
          }
          const query = { action, workspace, ...params };
          if (!apply) {
            const [data, updatedReport] = await Promise.all([
              api(query, ctrl.signal),
              refreshBoard ? api({ action: 'overview', workspace }, ctrl.signal) : null,
            ]);
            if (ctrl.signal.aborted) return;
            if (updatedReport) setReport(updatedReport);
            const stage = !['document', 'delivery', 'deliveryHistory'].includes(action);
            const key = stage ? stageSessionKey(workspace, action, data) : null;
            const handoff = key && (stageSessions.get(key) ??
              (await api({ action: 'handoff', workspace, key }, ctrl.signal)).sessionId);
            if (ctrl.signal.aborted) return;
            setChecked([]);
            setPreview({ action, params, data, handoff });
            return;
          }
          const data = preview.data;
          if (action === 'review' && data.ready && !data.delivery) {
            const { delivery } = await api({ action: 'sealTask', workspace }, ctrl.signal, {
              taskId: data.task.id, actor, expected: data.token, expectedReview: data.reviewToken,
            });
            await request('delivery', { key: delivery.key }, { refreshBoard: true });
            return;
          }
          const result = await api({ ...query, draft: '1', expected: data.token, expectedReview: data.reviewToken,
            ref: data.baseline ?? params.ref, selected: checked.join(','), mode }, ctrl.signal);
          if (ctrl.signal.aborted) return;
          let draft = result.prompt;
          if (action === 'importPrd') {
            if (intake.trim()) files = [...files, new File([intake.trim()], '粘贴的需求说明.md', { type: 'text/markdown' })];
            draft += `\n本次选定的附件 ${JSON.stringify(files.map(file => file.name))}。`;
          }
          if (action === 'rules') draft += `\n\n【规则调整要求】\n${rules.trim()}`;
          setPrompt(draft);
          const sessionKey = stageSessionKey(workspace, action, result);
          const closing = action === 'review' && result.ready;
          const sessionId = closing ? stageSessions.get(sessionKey) : undefined;
          await showChat(action, sessionKey, { sessionId, prompt: draft, files,
            whenDraftExists: closing ? 'keep' : 'append' }, ctrl.signal);
        } catch (failure) {
          if (!ctrl.signal.aborted) setError(failure.message);
        } finally {
          if (!ctrl.signal.aborted) setBusy(false);
        }
      }

      function changeWorkspace(id) {
        closeWorkspaceForm();
        setIntakeOpen(false);
        closePreview();
        setReport(null);
        setRuns(null);
        setRunError('');
        setWorkspace(id);
        setTask('');
        setFilter('');
        setBaseline('HEAD');
        setSelectedStage(null);
      }

      function selectWorkspace(event) {
        const id = event.target.value;
        if (id === addWorkspaceOption) {
          setWorkspaceFormOpen(true);
        } else {
          changeWorkspace(id);
        }
      }

      function closeWorkspaceForm() {
        setWorkspaceFormOpen(false);
        setWorkspacePath('');
        setWorkspaceError('');
      }

      async function addWorkspace(pick) {
        setAddingWorkspace(true);
        setWorkspaceError('');
        try {
          const path = pick ? await ctx.get('uiWorkspace').pickDirectory() : workspacePath.trim();
          if (!path) return;
          const { workspaceId: id, title, sessionIds } = await ctx.get('workspaces').create({ path });
          setCatalog(rows => [...(rows ?? []).filter(item => item.id !== id), { id, title, sessionIds }]);
          if (id !== workspace) changeWorkspace(id);
          else closeWorkspaceForm();
        } catch (failure) {
          setWorkspaceError(failure.message);
        } finally {
          setAddingWorkspace(false);
        }
      }

      function openDiff() {
        const node = diffRef.current;
        if (!node) return;
        node.open = true;
        node.querySelector('input')?.focus({ preventScroll: true });
        node.scrollIntoView({ block: 'nearest' });
      }

      function openTaskBoard() {
        const node = boardRef.current;
        node?.focus({ preventScroll: true });
        node?.scrollIntoView({ block: 'nearest' });
      }

      const runCardProps = { busy, open: openRun, control: controlRun, download: downloadArtifact, approve: acceptRun,
        showManifest: key => { setChat(null); request('delivery', { key }); } };
      if (chat) return h('section', { className: 'ys-stage-chat' + (chat.runId ? ' ys-run-chat' : ''), 'aria-labelledby': 'ys-stage-chat-title' },
        h('header', { className: 'ys-stage-chat-header' },
          button(chat.action === 'review' ? '返回验收面板' : '返回工作台', { disabled: busy, onClick: () => {
            setChat(null);
            if (chat.action === 'review') {
              request('review', preview.params, { refreshBoard: true });
            } else {
              closePreview();
              setSnapshot(value => value + 1);
            }
          } }),
          h('h2', { id: 'ys-stage-chat-title' }, chat.runId ? '执行对话' : chatTitles[chat.action]),
          h('span', null, catalog?.find(item => item.id === workspace)?.title)),
        chat.runId && h('div', { className: 'ys ys-chat-progress' },
          runError && h('p', { className: 'ys-error', role: 'alert' }, runError),
          chatRun && h(RunCard, { ...runCardProps, run: chatRun, embedded: true })),
        h(SessionProvider, { session: chat.reference }, renderSlot('yansu.conversation', {})));

      const taskBoard = report && h(Tasks, {
        key: 'tasks', report, filter, setFilter, tasks, focused, selectTask: id => selectTask(id, false), owner, setOwner, request, busy, detailRef, boardRef,
      });
      const currentVersion = report?.prdVersions?.find(row => row.current)?.version;
      const docShelf = report && h(DocumentShelf, { key: 'docs', report, currentVersion, request, busy });
      const previousChat = preview?.handoff;
      const currentRun = runs?.find(run => !['done', 'stopped'].includes(run.status));
      const latestResult = currentRun ? null : runs?.find(run => run.status === 'done');
      const recentRuns = (runs ?? []).filter(run => run.id !== currentRun?.id && run.id !== latestResult?.id);
      const deliveryStarted = Boolean(runs?.length || report?.documents.prd.found ||
        report?.documents.design.entries || report?.tasks.length);
      const canStartDelivery = Boolean(workspace && report && runs && !currentRun && !report.active.length);
      const showIntake = canStartDelivery && (!deliveryStarted || intakeOpen);
      const hasWorkspaces = Boolean(catalog?.length);
      return h('div', { className: 'ys' }, h('main', { className: 'ys-content' },
        h('header', { className: 'ys-top' },
          h('div', { className: 'ys-brand' }, h(BrandMark, { size: 42 }),
            h('div', null, h('h1', { 'aria-label': '研序' }, h(BrandWordmark)), h('p', null, '交付工作台'))),
          h('div', { className: 'ys-workspace' },
            hasWorkspaces && h('label', { className: 'ys-field' }, h('span', null, '工作区'), h('select', {
              value: workspace, onChange: selectWorkspace, disabled: busy || addingWorkspace,
            }, catalog.map(row => h('option', { key: row.id, value: row.id }, row.title)),
            h('option', { value: addWorkspaceOption }, '添加工作区…'))),
            canStartDelivery && deliveryStarted && button(intakeOpen ? '收起启动交付' : '启动交付', {
              disabled: busy, 'aria-expanded': showIntake, 'aria-controls': 'ys-delivery-intake', onClick: () => setIntakeOpen(open => !open),
            }),
            workspace && button('交付归档', { disabled: busy, onClick: () => request('deliveryHistory', {}) }),
            hasWorkspaces && button('刷新', { disabled: busy, onClick: () => setSnapshot(value => value + 1) }))),
        (workspaceFormOpen || catalog?.length === 0) && h(WorkspaceForm, {
          modal: hasWorkspaces, path: workspacePath, setPath: setWorkspacePath, busy, adding: addingWorkspace,
          error: workspaceError, add: addWorkspace, close: closeWorkspaceForm,
        }),
        error && !preview && h('p', { className: 'ys-error ys-notice', role: 'alert' }, error),
        runError && h('p', { className: 'ys-error ys-notice', role: 'alert' }, runError),
        !catalog && !error && h('p', { className: 'ys-notice', role: 'status' }, '正在读取工作区…'),
        busy && !report && h('p', { className: 'ys-notice', role: 'status' }, '正在读取交付进度…'),
        workspace && h(Fragment, null,
          report && runs && h('div', { id: 'ys-delivery-intake', key: workspace, hidden: !showIntake },
            h(Intake, { busy: busy || !canStartDelivery, start: startRun, baseline: report.approvals.baseline,
              hasPrd: report.documents.prd.found, hasDesign: report.documents.design.found, request })),
          currentRun && h(RunCard, { ...runCardProps, run: currentRun }),
          latestResult && h(RunCard, { ...runCardProps, run: latestResult }),
          recentRuns.length > 0 && h('details', { className: 'ys-card ys-run-history' }, h('summary', null, '交付记录'),
            h('div', { className: 'ys-history-list' }, recentRuns.map(run => h(RunCard, { key: run.id, ...runCardProps, run }))))),
        report && h(Fragment, null,
          h('h2', { className: 'ys-manual-title' }, '逐步交付'),
          h(Overview, { report, currentVersion, delivery, selectedStage, setSelectedStage, busy, request, selectTask, openDiff, openTaskBoard }),
          h('div', { className: 'ys-board' }, report.tasks.length ? [taskBoard, docShelf] : [docShelf, taskBoard]),
          report.git.available && h(DiffControls, { diffRef, git: report.git, baseline, setBaseline, busy, request })),
        preview && h(Preview, { key: preview.action, panel: preview, close: closePreview, selected: checked, setSelected: setChecked, busy, error, prompt,
          viewVersion: version => request('document', { kind: 'prd', version }), confirm: confirmProjectApproval,
          getArtifact: getDeliveredFile, saveManifest, showManifest: key => request('delivery', { key }),
          refresh: preview.action === 'review' ? () => request('review', preview.params, { refreshBoard: true }) : undefined,
          resume: previousChat ? () => request(preview.action, preview.params, { resume: previousChat }) : undefined,
          apply: form => request(preview.action, preview.params, { ...form, apply: true }) })));
    }

    const css = `
      .ys {
        --ys-base: var(--dsw-alias-bg-base, #fff);
        --ys-ink: var(--dsw-alias-label-primary, #1b263d);
        --ys-muted: var(--dsw-alias-label-secondary, #52617b);
        --ys-line: var(--dsw-alias-line-normal, #dbe5fa);
        --ys-focus: #4d6bfe;
        --ys-accent: #3459d1;
        --ys-accent-hover: #2547b9;
        --ys-accent-text: #2547b9;
        --ys-bg: color-mix(in srgb, var(--ys-focus) 5%, var(--ys-base));
        --ys-soft: color-mix(in srgb, var(--ys-focus) 6%, var(--ys-base));
        --ys-tint: color-mix(in srgb, var(--ys-focus) 12%, var(--ys-base));
        --ys-danger: var(--dsw-alias-label-danger, #a63d35);
        --ys-success: var(--dsw-alias-label-success, #196953);
        --ys-radius: 15px;
        container: ys-panel / inline-size;
        height: 100%;
        overflow: auto;
        color: var(--ys-ink);
        background: var(--ys-bg);
        font: inherit;
        font-size: 14px;
        line-height: 1.55;
      }
      @media (prefers-color-scheme: dark) {
        .ys {
          --ys-base: var(--dsw-alias-bg-base, #171e31);
          --ys-ink: var(--dsw-alias-label-primary, #e8eeff);
          --ys-muted: var(--dsw-alias-label-secondary, #a9b7d1);
          --ys-line: var(--dsw-alias-line-normal, #354465);
          --ys-accent-text: #b5c4ff;
          --ys-danger: var(--dsw-alias-label-danger, #ffb2a5);
          --ys-success: var(--dsw-alias-label-success, #a1e0c9);
        }
      }
      .ys *, .ys *::before, .ys *::after { box-sizing: border-box; }
      .ys h1, .ys h2, .ys h3, .ys p, .ys ol, .ys dl { margin: 0; }
      .ys h1, .ys h2, .ys h3 { line-height: 1.3; }
      .ys h2 { font-size: 17px; font-weight: 700; }
      .ys h3 { font-size: 15px; font-weight: 680; }
      .ys code, .ys pre { font-family: ui-monospace, 'SFMono-Regular', Consolas, monospace; }
      .ys code, .ys small { font-size: 12px; }
      .ys small, .ys .ys-muted { color: var(--ys-muted); }
      .ys button, .ys input:not([type=checkbox], [type=radio]), .ys select, .ys textarea {
        min-width: 0;
        font: inherit;
        color: inherit;
        border: 1px solid var(--ys-line);
        border-radius: 8px;
        background: var(--ys-base);
        padding: 7px 11px;
      }
      .ys button, .ys select, .ys input:not([type=checkbox], [type=radio]) { min-height: 38px; }
      .ys button { cursor: pointer; font-weight: 600; }
      .ys button:disabled { opacity: .6; cursor: default; }
      .ys button:hover:enabled { border-color: var(--ys-accent); }
      .ys :is(button, input, select, textarea, summary, [tabindex]):focus-visible {
        outline: 2px solid var(--ys-focus);
        outline-offset: 2px;
      }
      .ys .ys-primary { background: var(--ys-accent); border-color: var(--ys-accent); color: #fff; }
      .ys .ys-primary:hover:enabled { background: var(--ys-accent-hover); }
      .ys-content { width: min(1200px, 100%); margin: auto; padding: 26px clamp(16px, 4%, 44px) 42px; }
      .ys-top, .ys-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
      .ys-top { margin-bottom: 22px; }
      .ys-brand, .ys-workspace, .ys-actions { display: flex; align-items: center; gap: 10px; }
      .ys-brand > svg { flex-shrink: 0; }
      .ys-brand h1 svg { display: block; }
      .ys-brand p { font-size: 12px; color: var(--ys-muted); margin-top: 2px; }
      .ys-workspace { min-width: 0; }
      .ys-workspace select { width: clamp(145px, 28cqi, 280px); text-overflow: ellipsis; }
      .ys-field { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 9px; min-width: 0; }
      .ys-field > span { color: var(--ys-muted); font-size: 12px; font-weight: 600; }
      .ys-hero, .ys-card, .ys-notice { border: 1px solid var(--ys-line); border-radius: var(--ys-radius); background: var(--ys-base); }
      .ys-hero { overflow: hidden; }
      .ys-hero-body {
        display: grid; grid-template-columns: minmax(0, 1fr) minmax(128px, 190px); gap: 18px 26px;
        padding: clamp(19px, 3.8cqi, 32px);
        background: linear-gradient(108deg, var(--ys-tint), var(--ys-base) 81%);
      }
      .ys-focus-heading, .ys-doc-name, .ys-version-picker { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 10px; }
      .ys-prd-version {
        display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 6px;
        color: var(--ys-accent-text); background: var(--ys-tint); font-size: 12px; font-weight: 600; white-space: nowrap;
      }
      .ys-prd-version strong { font-size: 14px; font-variant-numeric: tabular-nums; }
      .ys-focus h2 { font-size: clamp(22px, 4cqi, 32px); letter-spacing: -.025em; }
      .ys-focus-copy { max-width: 52ch; color: var(--ys-muted); margin-top: 8px !important; overflow-wrap: anywhere; }
      .ys-actions { flex-wrap: wrap; margin-top: 17px; }
      .ys .ys-git {
        align-self: center; padding: 6px 0 6px 18px; border-left: 1px solid var(--ys-line);
      }
      .ys-git dt { color: var(--ys-muted); font-size: 12px; }
      .ys-git dd { font-size: 14px; font-weight: 650; margin: 1px 0 9px; overflow-wrap: anywhere; }
      .ys-git dd:last-child { margin-bottom: 0; }
      .ys-steps {
        list-style: none; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
        padding: 0; border-top: 1px solid var(--ys-line);
      }
      .ys-steps li {
        min-width: 0; border-right: 1px solid var(--ys-line);
      }
      .ys-steps li:last-child { border-right: 0; }
      .ys button.ys-step {
        display: flex; align-items: flex-start; gap: 8px; width: 100%; height: 100%;
        padding: 13px clamp(10px, 2cqi, 22px); border: 0; border-radius: 0;
        text-align: left; background: transparent;
      }
      .ys button.ys-step:focus-visible { outline-offset: -2px; }
      .ys button.ys-step:hover:enabled { background: var(--ys-soft); }
      .ys button.ys-step[aria-pressed=true] { background: var(--ys-tint); box-shadow: inset 0 -2px var(--ys-accent); }
      .ys-steps strong, .ys-steps small { display: block; overflow-wrap: anywhere; }
      .ys-steps small { margin-top: 2px; }
      .ys-step-dot {
        display: grid; place-items: center; flex: 0 0 13px; height: 13px; border: 1px solid var(--ys-muted);
        border-radius: 50%; margin-top: 4px; font-size: 9px; line-height: 1;
      }
      .ys-step-done .ys-step-dot { color: var(--ys-success); border-color: var(--ys-success); }
      .ys-steps .ys-step-suggestion { color: var(--ys-accent-text); font-weight: 650; }
      .ys-board { display: grid; grid-template-columns: minmax(0, 1.75fr) minmax(255px, 1fr); gap: 16px; align-items: start; margin-top: 16px; }
      .ys-card { min-width: 0; }
      .ys-card-header { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 17px 16px 12px; }
      .ys-card-header > span { font-size: 12px; }
      .ys-doc-list, .ys-task-list, .ys-diffs, .ys-scope { list-style: none; padding: 0; margin: 0; }
      .ys-doc-list > li { border-top: 1px solid var(--ys-line); }
      .ys-doc-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
      .ys .ys-doc {
        border: 0; border-radius: 0; display: grid; width: 100%; grid-template-columns: minmax(0, 1fr);
        gap: 3px; text-align: left; align-items: center; padding: 11px 8px 11px 16px; background: transparent;
      }
      .ys button.ys-doc:hover:enabled { background: var(--ys-soft); }
      .ys .ys-doc:focus-visible { outline-offset: -3px; }
      .ys-doc-name { font-weight: 650; }
      .ys-doc-path { grid-column: 1 / -1; grid-row: 2; color: var(--ys-muted); font-weight: 400; overflow-wrap: anywhere; }
      .ys-doc-state { justify-self: start; color: var(--ys-muted); font-size: 11px; padding: 2px 6px; border-radius: 5px; background: var(--ys-soft); }
      .ys-doc-state[data-ready=true] { color: var(--ys-accent-text); background: var(--ys-tint); }
      .ys-doc-tools { display: flex; flex-wrap: wrap; gap: 5px; justify-content: flex-end; max-width: 165px; padding-right: 12px; }
      .ys .ys-doc-tools button { min-height: 33px; padding: 4px 7px; font-size: 12px; color: var(--ys-accent-text); }
      .ys .ys-doc-hint { padding: 0 16px 10px; color: var(--ys-muted); font-size: 12px; overflow-wrap: anywhere; }
      .ys-doc-list .ys-issues, .ys-docs > .ys-issues { margin: 0 16px 10px; }
      .ys-doc-actions { border-top: 1px solid var(--ys-line); display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 12px; }
      .ys-doc-actions button { font-size: 12px; min-height: 33px; padding: 5px 8px; }
      .ys-tasks { container: ys-tasks / inline-size; }
      .ys-filters { display: flex; flex-wrap: wrap; gap: 5px; padding: 0 12px 12px; }
      .ys .ys-filters button { min-height: 33px; padding: 4px 8px; font-size: 12px; }
      .ys-filters button > span { margin-left: 5px; font-variant-numeric: tabular-nums; color: var(--ys-muted); }
      .ys button[aria-pressed=true] { border-color: var(--ys-accent); background: var(--ys-tint); }
      .ys-task-layout { display: grid; min-width: 0; padding: 0 12px 12px; gap: 10px; }
      .ys-task-list { display: grid; gap: 5px; align-content: start; min-width: 0; max-height: min(480px, 58vh); overflow: auto; padding: 3px; }
      .ys .ys-task {
        width: 100%; text-align: left; display: grid; grid-template-columns: minmax(0, 1fr) auto;
        gap: 4px 8px; align-items: center; padding: 8px 10px;
      }
      .ys-task strong, .ys-task-owner { overflow-wrap: anywhere; }
      .ys-task-owner { color: var(--ys-muted); font-weight: 400; font-size: 12px; }
      .ys-task-id { display: flex; gap: 7px; align-items: baseline; min-width: 0; grid-column: 1 / -1; overflow-wrap: anywhere; }
      .ys-task-id code { color: var(--ys-muted); }
      .ys-task .ys-status { grid-column: 2; grid-row: 2 / span 2; white-space: nowrap; }
      .ys-status { justify-self: end; border-radius: 5px; padding: 2px 6px; background: var(--ys-soft); font-size: 11px; font-weight: 650; }
      .ys-IN_PROGRESS, .ys-DONE { color: var(--ys-success); background: var(--ys-tint); }
      .ys-REVIEW { color: var(--ys-ink); background: color-mix(in srgb, #dfac54 20%, var(--ys-base)); }
      .ys-BLOCKED { color: var(--ys-danger); background: color-mix(in srgb, var(--ys-danger) 10%, var(--ys-base)); }
      .ys-task-detail { min-width: 0; padding: 11px; border: 1px solid var(--ys-line); border-radius: 9px; }
      .ys-task-detail > h3 { margin-top: 7px; overflow-wrap: anywhere; }
      .ys-task-detail > button { margin-top: 10px; }
      .ys .ys-fields { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 7px 10px; margin: 11px 0; font-size: 12px; }
      .ys-fields dt { color: var(--ys-muted); }
      .ys-fields dd { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
      .ys-task-actions { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
      .ys-task-actions label { display: grid; flex: 1 1 120px; }
      .ys-task-actions input { width: 100%; }
      .ys .ys-empty { border-top: 1px solid var(--ys-line); padding: 21px 16px; color: var(--ys-muted); }
      .ys-empty h3 { color: var(--ys-ink); margin-bottom: 5px; }
      .ys-diff-controls { margin-top: 16px; }
      .ys summary { cursor: pointer; overflow-wrap: anywhere; }
      .ys-diff-controls > summary { padding: 13px 16px; font-weight: 680; }
      .ys-diff-controls > summary span { font-size: 12px; font-weight: 400; margin-left: 9px; }
      .ys-diff-form {
        display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 12px 16px;
        border-top: 1px solid var(--ys-line);
      }
      .ys-diff-form input { width: 190px; max-width: 100%; }
      .ys-diff-form p { flex-basis: 100%; font-size: 12px; }
      .ys .ys-notice { padding: 14px 16px; margin-bottom: 12px; }
      .ys-error { color: var(--ys-danger); overflow-wrap: anywhere; }
      .ys-issues { padding-left: 18px; margin: 8px 0; color: var(--ys-danger); font-size: 12px; overflow-wrap: anywhere; }
      .ys-drawer {
        position: fixed; inset: 0 0 0 auto; margin: 0; padding: 0;
        width: min(650px, 100%); max-width: 100%; height: 100%; max-height: 100%;
        border: 0; border-left: 1px solid var(--ys-line);
        color: var(--ys-ink); background: var(--ys-base);
        box-shadow: -8px 0 40px #101e2c28;
      }
      .ys-drawer::backdrop, .ys-workspace-dialog::backdrop { background: #14234170; }
      .ys-workspace-dialog {
        width: min(460px, calc(100% - 32px)); max-height: calc(100% - 32px); padding: 0;
        border: 1px solid var(--ys-line); border-radius: var(--ys-radius);
        color: var(--ys-ink); background: var(--ys-base); box-shadow: 0 14px 42px #101e2c30;
      }
      .ys-workspace-dialog .ys-intake { padding: 20px; gap: 16px; }
      .ys-workspace-dialog .ys-intake-actions { justify-content: flex-end; }
      .ys-workspace-dialog .ys-intake-actions > :first-child { margin-inline-end: auto; }
      .ys-drawer-layout { height: 100%; display: grid; grid-template-rows: auto minmax(0, 1fr) auto; }
      .ys-drawer-header, .ys-drawer-footer { display: flex; align-items: center; gap: 10px; padding: 14px clamp(12px, 3cqi, 24px); }
      .ys-drawer-header { justify-content: space-between; border-bottom: 1px solid var(--ys-line); }
      .ys-drawer-header p { overflow-wrap: anywhere; font-size: 12px; margin-top: 4px; }
      .ys-drawer-header button { flex: none; }
      .ys-drawer-body { overflow: auto; padding: 14px clamp(12px, 3cqi, 24px); overflow-wrap: anywhere; }
      .ys-drawer-body > :is(p, ul, h3, details) + :is(p, ul, h3, details) { margin-top: 12px; }
      .ys-drawer-footer { flex-wrap: wrap; border-top: 1px solid var(--ys-line); }
      .ys-drawer-footer p { flex-basis: 100%; }
      .ys-doc-form { display: grid; gap: 12px; justify-items: start; }
      .ys-doc-form input, .ys-doc-form textarea { max-width: 100%; }
      .ys-doc-form textarea { width: 100%; }
      .ys-prd-import, .ys-prd-sources, .ys-prd-intake { display: grid; min-width: 0; }
      .ys-prd-import { gap: 18px; }
      .ys-prd-import p { font-size: 12px; }
      .ys-prd-version-summary { display: grid; justify-items: start; gap: 6px; padding: 12px; border-radius: 8px; background: var(--ys-soft); }
      .ys-prd-modes { min-width: 0; border: 0; margin: 0; padding: 0; }
      .ys-prd-modes legend { padding: 0; margin-bottom: 8px; font-size: 15px; font-weight: 680; }
      .ys-prd-mode-options { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
      .ys-prd-mode {
        display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 8px;
        padding: 9px; border: 1px solid var(--ys-line); border-radius: 8px; cursor: pointer;
      }
      .ys-prd-mode[data-selected=true] { background: var(--ys-soft); border-color: var(--ys-accent); }
      .ys-prd-mode input { margin: 4px 0 0; accent-color: var(--ys-accent); }
      .ys-prd-mode small { display: block; margin-top: 3px; }
      .ys-prd-sources, .ys-prd-intake { gap: 8px; }
      .ys-prd-drop {
        display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px 12px;
        min-height: 88px; padding: 12px; border: 1px dashed var(--ys-accent); border-radius: 8px; background: var(--ys-soft);
      }
      .ys-prd-drop[data-dragging=true] { background: var(--ys-tint); border-style: solid; }
      .ys-source-files { display: grid; gap: 6px; list-style: none; margin: 0; padding: 0; }
      .ys-source-files li { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 4px 8px; background: var(--ys-soft); border-radius: 8px; }
      .ys .ys-source-files button { flex: none; min-height: 32px; padding: 4px 8px; font-size: 12px; }
      .ys-prd-intake > span { font-size: 14px; font-weight: 650; }
      .ys-prd-intake textarea { width: 100%; resize: vertical; }
      .ys-version-picker { margin-bottom: 12px; }
      .ys-scope li { display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; align-items: baseline; padding: 9px 0; border-top: 1px solid var(--ys-line); }
      .ys-scope small { grid-column: 2; }
      .ys-document, .ys-compare pre {
        min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 2;
        padding: 12px; background: var(--ys-soft); border-radius: 8px; margin: 0; font-size: 12px;
      }
      .ys-diffs { display: grid; gap: 6px; }
      .ys-diffs li, .ys-change { border: 1px solid var(--ys-line); border-radius: 8px; padding: 8px 10px; }
      .ys-diffs label { display: flex; align-items: flex-start; gap: 8px; cursor: pointer; }
      .ys-diffs small { display: block; }
      .ys-line-diff { display: grid; gap: 4px; margin: 6px 0 0 22px; }
      .ys-line-diff code:first-child { color: var(--ys-danger); }
      .ys-line-diff code:last-child { color: var(--ys-success); }
      .ys-compare { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
      .ys-prompt textarea { width: 100%; margin: 8px 0; }
      .ys-prompt span { margin-left: 8px; }
      .ys-stage-chat {
        height: 100%; min-height: 0; min-width: 0; display: grid; grid-template-rows: auto minmax(0, 1fr);
        background: var(--dsw-alias-bg-base, #fff); color: var(--dsw-alias-label-primary, #1b263d);
      }
      .ys-stage-chat-header {
        display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px;
        padding: max(12px, var(--dsh-frame-top-clearance, 0px)) 20px 12px;
        border-bottom: 1px solid var(--dsw-alias-line-normal, #dbe5fa);
      }
      .ys-stage-chat-header h2 { margin: 0; font-size: 16px; font-weight: 680; }
      .ys-stage-chat-header span { font-size: 12px; color: var(--dsw-alias-label-secondary, #52617b); overflow-wrap: anywhere; }
      .ys-stage-chat-header button {
        padding: 5px 10px; border: 1px solid var(--dsw-alias-line-normal, #dbe5fa); border-radius: 8px;
        background: transparent; color: inherit; font: inherit; cursor: pointer;
      }
      .ys-stage-chat-header button:hover { background: var(--dsw-alias-bg-hover, #7a89aa1a); }
      .ys-intake, .ys-run { padding: 16px; display: grid; gap: 10px; }
      .ys-content > :is(#ys-delivery-intake, .ys-run, .ys-intake, .ys-run-history) { margin-bottom: 12px; }
      .ys .ys-manual-title { margin: 22px 0 10px; }
      .ys-intake-field { display: grid; gap: 4px; min-width: 0; }
      .ys-intake-field textarea { width: 100%; resize: vertical; }
      .ys-run-history > summary { padding: 11px 16px; }
      .ys-mode-picker, .ys-intake-actions, .ys-run-heading { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
      .ys-mode-picker button[aria-pressed="true"] { color: var(--ys-accent-text); border-color: var(--ys-focus); background: var(--ys-tint); }
      .ys-run-heading { justify-content: space-between; }
      .ys-run-heading h2, .ys-run-copy { overflow-wrap: anywhere; }
      .ys-run-state { color: var(--ys-accent-text); background: var(--ys-tint); border-radius: 6px; padding: 3px 8px; }
      .ys .ys-run-stages, .ys-run-tasks, .ys-run-files { list-style: none; padding: 0; margin: 0; }
      .ys .ys-run-stages { display: flex; flex-wrap: wrap; gap: 6px; }
      .ys-run-stages li { color: var(--ys-muted); background: var(--ys-soft); padding: 3px 8px; border-radius: 5px; font-size: 13px; }
      .ys-run-stages li[aria-current="step"] { color: var(--ys-accent-text); background: var(--ys-tint); font-weight: 700; }
      .ys-run-tasks li { display: flex; align-items: start; justify-content: space-between; gap: 8px; padding: 7px 0; border-bottom: 1px solid var(--ys-line); }
      .ys-run-files { display: flex; flex-wrap: wrap; gap: 6px; }
      .ys-run-files li { min-width: 0; max-width: 100%; }
      .ys-run-files button { overflow-wrap: anywhere; text-align: left; }
      .ys-run-copy { white-space: pre-wrap; }
      .ys-result, .ys-history-list { display: grid; gap: 8px; }
      .ys-result { padding: 12px; background: var(--ys-soft); border-radius: 10px; }
      .ys-history-list { padding: 0 12px 12px; }
      .ys-run-chat { grid-template-rows: auto auto minmax(0, 1fr); }
      .ys-chat-progress { height: auto; max-height: 33vh; padding: 8px 16px; }
      .ys-chat-progress .ys-run { padding: 10px; }
      @media (max-width: 500px) {
        .ys-prd-mode-options { grid-template-columns: minmax(0, 1fr); }
      }
      @container ys-tasks (min-width: 520px) {
        .ys-task-layout[data-focused=true] { grid-template-columns: minmax(190px, .9fr) minmax(0, 1.1fr); align-items: start; }
      }
      @container ys-tasks (max-width: 519px) {
        .ys-task-list { max-height: 290px; }
      }
      @container ys-panel (max-width: 740px) {
        .ys-board { grid-template-columns: minmax(0, 1fr); }
      }
      @container ys-panel (max-width: 560px) {
        .ys-top { align-items: flex-start; gap: 10px; flex-direction: column; }
        .ys-workspace { width: 100%; }
        .ys-workspace label { flex: 1; }
        .ys-workspace select { flex: 1; width: 0; }
        .ys-hero-body { grid-template-columns: minmax(0, 1fr); }
        .ys .ys-git {
          display: grid; grid-template-columns: auto 1fr; align-items: baseline; column-gap: 10px;
          border-left: 0; border-top: 1px solid var(--ys-line); padding: 7px 0 0;
        }
        .ys-git dd { margin-bottom: 0; }
        .ys-steps { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .ys-steps li:nth-child(2) { border-right: 0; }
        .ys-steps li:nth-child(-n+2) { border-bottom: 1px solid var(--ys-line); }
        .ys-compare { grid-template-columns: minmax(0, 1fr); }
      }
    `;

    function apply(ctx) {
      const stageSessions = new Map();
      ctx.effect(() => {
        const style = document.createElement('style');
        style.textContent = css;
        document.head.append(style);
        return () => style.remove();
      }, 'yansu: styles');
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'yansu', order: 26, label: () => '研序' },
        () => h(BrandMark, { size: 20 })));
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'yansu',
        children: { 'yansu.conversation': { kind: 'single', scope: 'session' } },
      }, props => h(Panel, { ...props, ctx, stageSessions })));
      ctx.slots.inject('yansu.conversation', () => ctx.slots.register({ name: 'yansu.conversation' }, ConversationContent));
    }
    return { inject: ['slots', 'uiWorkspace', 'workspaces', 'sessions', 'conversation'], apply };
  },
});
