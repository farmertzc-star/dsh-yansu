window.__ModuleLoader__.load({
  id: 'dsh-yansu',
  factory(require) {
    const { createElement: h, Fragment, useEffect, useRef, useState } = require('react');
    const states = { TODO: '待开始', IN_PROGRESS: '进行中', BLOCKED: '受阻', REVIEW: '待验收', DONE: '已完成' };
    const runModes = { quick: '快速实现', prd: 'PRD 一键交付' };
    const runStages = { design: '技术设计', plan: '任务拆分', implement: '实施', verify: '验证', review: '验收' };
    const runStates = { dispatching: '正在启动', waiting: '等待继续', running: '执行中', blocked: '需要处理',
      review: '等待负责人验收', pausing: '正在暂停', paused: '已暂停', done: '已交付', stopped: '已结束' };
    const addWorkspaceOption = '__yansu_add_workspace__';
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
      if (!response.ok || !data) {
        const error = new Error(data?.error ?? `研序接口不可用（${response.status}）`);
        error.status = response.status;
        throw error;
      }
      return data;
    }

    async function openStageConversation(ctx, workspace, { sessionId }, signal) {
      const sessions = ctx.get('sessions');
      if (!sessions?.create || !sessions?.retain) throw new Error('当前 Harness 组合缺少会话组件。');
      const id = sessionId ?? await sessions.create({ workspaceId: workspace });
      signal.throwIfAborted();
      const reference = sessions.retain(id, { source: 'yansu', signal });
      try {
        const binding = await reference.ready;
        signal.throwIfAborted();
        if (binding.session.getSnapshot().openState === 'error') throw new Error('无法打开会话，请重试。');
        return reference;
      } catch (error) {
        reference.release();
        throw error;
      }
    }

    function taskState(task) {
      return task.status === 'DONE' && task.seal === null ? 'REVIEW' : task.status;
    }

    function taskStatus(task) {
      if (taskState(task) !== task.status) return h('span', { className: 'ys-status ys-REVIEW' }, '待确认结项');
      if (typeof task.id === 'number' && task.status === 'DONE') return h('span', { className: 'ys-status ys-DONE' }, '实现完成');
      return h('span', { className: 'ys-status ys-' + (task.status ?? 'unknown') }, states[task.status] ?? '状态待确认');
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

    function Intake({ busy, start }) {
      const [intake, setIntake] = useState('');
      return h('form', { className: 'ys-card ys-intake', onSubmit: event => {
        event.preventDefault();
        if (intake.trim() && !busy) start('quick', intake.trim());
      } },
      h('h2', null, '快速实现'), h('p', { className: 'ys-muted' }, '使用旧版单次运行，需人工验收。需要回归和自动验证时，请新建需求。'),
      h('label', { className: 'ys-intake-field' }, '目标和验收条件', h('textarea', {
        rows: 3, maxLength: 8000, value: intake, disabled: busy, onChange: event => setIntake(event.target.value),
      })),
      h('button', { type: 'submit', className: 'ys-primary', disabled: busy || !intake.trim() }, '开始实现'));
    }

    function ActorField({ actor, setActor, busy, label = '确认人' }) {
      return h('label', { className: 'ys-field ys-actor' }, h('span', null, label),
        h('input', { value: actor, maxLength: 80, placeholder: '姓名或团队身份', disabled: busy,
          onChange: event => setActor(event.target.value) }));
    }

    function RunCard({ run, busy, embedded, open, control, download, approve, showManifest }) {
      const [actor, setActor] = useState('');
      const [accepted, setAccepted] = useState(false);
      const state = runStates[run.status] ?? run.status;
      const tone = { done: 'success', running: 'active', dispatching: 'active', blocked: 'danger',
        review: 'pending', waiting: 'pending', paused: 'pending' }[run.status] ?? 'neutral';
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
          h('span', { className: 'ys-run-state', 'data-tone': tone, role: 'status' }, state)),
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

    const stageNames = ['需求确认', '实现方案', '开发计划', '开发与验收'];
    const changeLabels = { added: '新增', retained: '沿用', modified: '修改', excluded: '排除', missing: '疑似遗漏' };
    const prdLabels = { raw: ['待分析', 'neutral'], analyzing: ['分析中', 'active'], empty: ['无可交付需求', 'neutral'],
      pending: ['待确认', 'pending'], ready: ['就绪', 'success'] };
    const stageDescriptions = [
      '核对本版范围和验收条件，确认后可一次准备方案与计划。',
      '检查实现方式、兼容性和风险，可带着修改意见重新生成。',
      '开工前请核对任务、文件范围和用例能否证明每条验收条件。',
      '实现完成后，研序逐条对照本版 PRD 验收。',
    ];
    const phaseStage = { intake: 0, design: 1, plan: 2, develop: 3, verify: 3, repair: 3 };
    const phaseLabels = { intake: '分析 PRD 中', design: '生成设计中', plan: '编排任务中', develop: '开发中', verify: '验收中', repair: '修复中' };
    const runningJob = job => ['dispatching', 'running', 'submitted'].includes(job?.status);
    const requirementRows = version => version.requirements ?? [];
    const openRequest = version => version.inputRequests?.find(request => !request.response);
    const exclusionLabels = { misparsed: '解析不准确', outOfScope: '本版不做', unreasonable: '需求不合理' };
    const taskLabel = id => `TASK-${String(id).padStart(3, '0')}`;
    const lastResult = version => version.rounds.at(-1);
    const delivered = version => Boolean(lastResult(version)?.checks.every(row => row.result === 'PASS') && !version.job);

    function overall(version) {
      if (version.job) return versionStages(version)[phaseStage[version.job.phase]];
      if (version.stale) return ['待复验', 'pending'];
      if (delivered(version)) return [version.readOnly ? '历史已通过' : '已交付', 'success'];
      if (version.tasks) return ['待开工', 'active'];
      if (version.design) return [version.design.state === 'draft' ? '待审阅方案' : '待编排', 'active'];
      return version.status === 'ready' ? ['需求就绪', 'active'] : prdLabels[version.status];
    }

    function recommendedStage(version) {
      if (version?.job) return phaseStage[version.job.phase];
      if (version?.tasks && !version.rounds.length) return 2;
      if (!version || version.status !== 'ready') return 0;
      if (version.design?.state !== 'approved') return 1;
      if (!version.tasks) return 2;
      return 3;
    }

    function versionStages(version) {
      const waiting = ['未开始', 'neutral'];
      if (!version) return stageNames.map(() => waiting);
      const job = version.job;
      const current = job && (openRequest(version) ? ['等待用户配合', 'pending']
        : job.status === 'blocked' ? ['需要处理', 'danger']
          : job.status === 'waiting' ? ['等待继续', 'pending'] : [phaseLabels[job.phase], 'active']);
      return [
        job?.phase === 'intake' ? current : version.status === 'ready' ? ['已完成', 'success'] : prdLabels[version.status],
        job?.phase === 'design' ? current : version.design?.state === 'approved' ? ['已完成', 'success']
          : version.design ? ['待确认', 'pending'] : version.status === 'ready' && !version.readOnly ? ['可开始', 'neutral'] : waiting,
        job?.phase === 'plan' ? current : version.tasks ? ['已完成', 'success']
          : version.design?.state === 'approved' && !version.readOnly ? ['可开始', 'neutral'] : waiting,
        version.stale ? ['待复验', 'pending'] : delivered(version) ? ['已完成', 'success'] : job && phaseStage[job.phase] === 3 ? current
          : version.tasks && !version.readOnly ? ['可开始', 'neutral'] : waiting,
      ];
    }

    function CheckMark({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true, focusable: 'false' },
        h('path', { d: 'M3.5 10.3 8 14.6 16.5 5.7', stroke: 'currentColor', strokeWidth: 2.5,
          strokeLinecap: 'round', strokeLinejoin: 'round' }));
    }

    function Badge({ status }) {
      return h('span', { className: 'ys-version-badge', 'data-tone': status[1] },
        status[1] === 'success' && h(CheckMark, { size: 14 }), status[0]);
    }

    function StageNav({ version, stage, choose }) {
      return h('nav', { className: 'ys-stage-nav', 'aria-label': '交付阶段' },
        versionStages(version).map(([status, tone], index) =>
          button(h(Fragment, null,
            h('span', { className: 'ys-stage-marker', 'aria-hidden': true },
              tone === 'success' ? h(CheckMark, { size: 16 }) : String(index + 1)),
            h('span', null, h('strong', null, stageNames[index]), h('small', null, status))),
          { className: 'ys-version-step', key: index, 'aria-current': stage === index ? 'step' : undefined,
            'data-tone': tone, onClick: () => choose(index) })));
    }

    function VersionList({ title, meta, actions, children }) {
      return h('section', { className: 'ys-card ys-version-list' },
        h('div', { className: 'ys-version-panel-head' }, h('h2', null, title), meta && h('p', { className: 'ys-muted' }, meta)),
        actions,
        h('ul', { className: 'ys-version-rows' }, children));
    }

    function VersionAside({ title, fields, children }) {
      return h('aside', { className: 'ys-card ys-version-aside' }, h('h2', null, title),
        h('dl', null, fields.map(([label, value]) => h('div', { key: label }, h('dt', null, label), h('dd', null, value)))), children);
    }

    function VersionNotice({ title, copy, children }) {
      return h('section', { className: 'ys-card ys-version-notice' }, h('h2', null, title),
        h('p', { className: 'ys-muted' }, copy), children);
    }

    function VersionRow({ id, title, status, children }) {
      return h('li', null,
        h('div', { className: 'ys-version-row-head' }, h('div', null, h('code', null, id), h('h3', null, title)),
          status && h(Badge, { status })), children);
    }

    function JobCard({ version, stage, busy, locked, show, openSession }) {
      const job = version.job;
      if (!job || phaseStage[job.phase] !== stage) return null;
      const status = versionStages(version)[stage];
      return h('div', { className: 'ys-card ys-version-job', role: 'status', 'data-tone': status[1] },
        h('div', null, h('strong', null, status[0]), job.reason && h('p', null, job.reason)),
        h('div', { className: 'ys-actions' },
          job.sessionId && button('查看执行会话', { disabled: busy, onClick: () => openSession(job.sessionId) }),
          !runningJob(job) && !version.readOnly && !openRequest(version) &&
            primary('继续执行', { disabled: busy || locked, onClick: () => show({ kind: 'retry' }) })));
    }

    function RequirementStage({ version, locked, show, busy, edit }) {
      const [selected, setSelected] = useState([]);
      const [showSettled, setShowSettled] = useState(false);
      const rows = requirementRows(version);
      const pending = rows.filter(row => row.status === 'pending');
      const settled = rows.filter(row => row.status !== 'pending');
      const confirmed = settled.filter(row => row.status === 'confirmed').length;
      const displayRows = pending.length && !showSettled ? pending : [...pending, ...settled];
      const canDecide = !version.readOnly && version.canAnalyze;
      const eligible = canDecide ? pending.filter(row => row.suggestion).map(row => row.id) : [];
      const checked = eligible.filter(id => selected.includes(id));
      const allChecked = eligible.length > 0 && checked.length === eligible.length;
      const disabled = busy || locked;
      const actions = (canDecide || pending.length > 0 && settled.length > 0) && h('div', { className: 'ys-actions ys-version-list-actions' },
        canDecide && button('＋ 补充需求', { disabled, onClick: () => show({ kind: 'add' }) }),
        eligible.length > 0 && button(allChecked ? '取消全选' : '全选有建议的需求', {
          disabled, onClick: () => setSelected(allChecked ? [] : eligible),
        }),
        eligible.length > 0 && primary(`采纳所选建议（${checked.length}）`, { disabled: disabled || !checked.length,
          onClick: () => edit('confirmBatch', { decisions: checked.map(requirement => ({ requirement, useSuggestion: true })) }) }),
        pending.length > 0 && settled.length > 0 && button(showSettled ? '收起已处理需求' : `查看已处理需求（${settled.length}）`, {
          'aria-expanded': showSettled, onClick: () => setShowSettled(value => !value),
        }));
      return h('div', { className: 'ys-version-columns' },
        version.requirements?.length
          ? h(VersionList, { title: '需求清单', meta: `已明确 ${confirmed} · 待确认 ${pending.length}`, actions },
            displayRows.map(row => h(VersionRow, { key: row.id, id: [row.id, version.basedOn && changeLabels[row.change], row.origin === 'user' ? '人工确认' : row.origin === 'ai' ? 'AI 提取' : ''].filter(Boolean).join(' · '), title: row.title,
              status: row.status === 'confirmed' ? ['已明确', 'success'] : row.status === 'retired' ? [row.exclusion ? '已排除' : '已撤回', 'neutral'] : ['待确认', 'pending'] },
            row.status === 'pending' && row.description && h('p', { className: 'ys-version-copy ys-muted' }, row.description.split('\n')
              .filter(line => !/^\s*[-*+]?\s*(?:\*\*)?(?:状态|验收标准|status|acceptance|criteria)\s*[:：]/i.test(line)).join('\n')),
            row.status === 'confirmed' && h('p', { className: 'ys-version-copy' }, row.criterion),
            row.previousCriterion && row.change !== 'retained' && h('p', { className: 'ys-version-copy ys-muted' }, '上版条件 · ' + row.previousCriterion),
            row.previousExclusion && h('p', null, '上版排除 · ' + (row.previousExclusion.note || exclusionLabels[row.previousExclusion.reason])),
            h('div', { className: 'ys-actions ys-row-actions' },
              (row.excerpt || row.description) && h('details', null, h('summary', null, '需求依据'),
                h('p', { className: 'ys-version-copy' }, [row.description, row.excerpt && '原文 · ' + row.excerpt].filter(Boolean).join('\n'))),
              canDecide && row.status !== 'pending' && (
              row.status === 'retired' ? button('恢复需求', { className: 'ys-quiet', disabled, onClick: () => show({ kind: 'restore', row }) })
                : h(Fragment, null, button('编辑条件', { className: 'ys-quiet', disabled, onClick: () => show({ kind: 'revise', row }) }),
                  button('排除', { className: 'ys-quiet', disabled, onClick: () => show({ kind: 'exclude', row }) })))),
            row.exclusion && h('p', { className: 'ys-version-copy ys-muted' }, [exclusionLabels[row.exclusion.reason], row.exclusion.note].filter(Boolean).join(' · ')),
            row.status === 'pending' && h('div', { className: 'ys-version-question', 'data-tone': 'pending' },
              h('strong', null, row.question),
              row.suggestion && h('p', { className: 'ys-version-copy' }, h('strong', null, '建议'), ' · ', row.suggestion),
              eligible.includes(row.id) && h('label', { className: 'ys-check' },
                h('input', { type: 'checkbox', checked: checked.includes(row.id), disabled,
                  onChange: event => setSelected(event.target.checked ? [...checked, row.id] : checked.filter(id => id !== row.id)),
                  'aria-label': `选择 ${row.title} 的建议` }), '选择此建议'),
              canDecide && h('div', { className: 'ys-actions' },
                button(row.suggestion ? '编辑并确认' : '确认需求', { disabled, onClick: () => show({ kind: 'confirm', row }) }),
                button('排除此项', { disabled, onClick: () => show({ kind: 'exclude', row }) }))))))
          : h(VersionNotice, { title: version.status === 'empty' ? '没有可交付需求' : '已接入 PRD',
            copy: version.status === 'empty' ? '可更新 PRD，补充本版需要实现的行为或验收条件。'
              : '分析结果就绪后，可在这里查看具体需求和待决问题。' }, canDecide && version.requirements && actions),
        h(VersionAside, { title: '版本资料', fields: [
          ['PRD', `${version.id} · ${version.title}`], ['来源', version.sourceName],
          ...(version.basedOn ? [['基于', version.basedOn], ['版本差异', Object.entries(changeLabels).map(([key, label]) => {
            const count = rows.filter(row => row.change === key).length;
            return count ? label + ' ' + count : '';
          }).filter(Boolean).join(' · ') || '分析中']] : []),
          ['版本范围', version.readOnly ? '历史版本 · 只读' : '当前版本'],
        ] }, version.delta && h('p', { className: 'ys-version-copy' }, version.delta), button('查看原始 PRD ↗', { className: 'ys-quiet', onClick: () => show({ kind: 'source' }) })));
    }

    function DesignStage({ version, busy, locked, edit, choose, show }) {
      if (version.status !== 'ready') return h(VersionNotice, { title: '等待需求就绪', copy: '整理并确认本版需求后即可开始设计。' },
        button('回到需求确认', { onClick: () => choose(0) }));
      if (!version.design) return h(VersionNotice, { title: '本版尚无技术方案',
        copy: version.readOnly ? '该版本没有可证实的技术方案记录。' : '生成方案后，核对涉及的模块、兼容性与验收方式。' },
        !version.readOnly && !version.job && primary('生成技术方案', { disabled: busy || locked, onClick: () => edit('design') }));
      return h('div', { className: 'ys-version-columns' },
        h(VersionList, { title: '技术方案', meta: `${version.design.entries.length} 项设计` },
          version.design.entries.map((item, index) => {
            const requirement = requirementRows(version).find(row => row.id === item.requirement);
            return h(VersionRow, { key: item.requirement, id: `DES-${String(index + 1).padStart(3, '0')} · ${item.requirement}`, title: requirement.title },
              h('p', { className: 'ys-version-copy' }, item.detail),
              h('details', null, h('summary', null, '关联验收标准'), h('p', { className: 'ys-version-copy' }, requirement.criterion)));
          })),
        h(VersionAside, { title: '设计确认', fields: [
          ['覆盖范围', `已关联 ${version.design.entries.length} 条需求`],
          ['状态', version.design.state === 'approved' ? '已确认' : '等待负责人确认'],
        ] }, version.design.state === 'draft' && !version.readOnly && !version.job && h('div', { className: 'ys-actions' },
          !version.tasks && primary('生成开发计划', { disabled: busy || locked, onClick: () => edit('plan') }),
          button('调整方案', { disabled: busy || locked, onClick: () => show({ kind: 'design' }) }))));
    }

    function PlanningStage({ version, busy, locked, edit, choose, show }) {
      if (!version.design) return h(VersionNotice, { title: '等待实现方案', copy: '生成方案后可以编排任务。' },
        button('回到实现方案', { onClick: () => choose(1) }));
      if (!version.tasks) return h(VersionNotice, { title: '本版尚无任务',
        copy: version.readOnly ? '该版本没有可证实的任务编排记录。' : '研序会把方案拆为任务，并将任务关联到验收标准。' },
        !version.readOnly && !version.job && primary('生成任务清单', { disabled: busy || locked, onClick: () => edit('plan') }));
      return h('div', { className: 'ys-version-columns' },
        h('div', { className: 'ys-plan' },
          h(VersionList, { title: '任务清单', meta: `${version.tasks.length} 项任务` },
          version.tasks.map(task => h(VersionRow, { key: task.id, id: `${taskLabel(task.id)} · ${task.requirements.join('、')}`, title: task.title },
            h('p', { className: 'ys-version-copy' }, task.acceptance),
            h('p', { className: 'ys-version-copy ys-muted' }, task.files?.join(' · ')),
            h('p', { className: 'ys-muted' }, task.dependencies.length ? `依赖 ${task.dependencies.map(taskLabel).join('、')}` : '无前置任务')))),
          h(VersionList, { title: '验收条件与用例', meta: '未关联测试的条件需人工核对' },
            (version.proofs ?? version.conditions).map(item =>
              h('li', { key: item.requirement + '/' + item.condition, className: 'ys-proof' },
                h('code', { className: 'ys-muted' }, item.requirement + ' / ' + item.condition),
                h('div', null, item.expected, h('p', { className: 'ys-muted' },
                  item.inherited && '沿用用例 · ', item.test || '需人工核对')),
                !version.job && !version.readOnly && !version.rounds.length && button('编辑', {
                  className: 'ys-quiet', 'aria-label': '编辑用例 ' + item.requirement + '/' + item.condition,
                  disabled: busy || locked, onClick: () => show({ kind: 'mapTest', check: item }) }))))),
        h(VersionAside, { title: '编排结果', fields: [
          ['需求覆盖', `${new Set(version.tasks.flatMap(task => task.requirements)).size} 条`],
          ['预计文件', new Set(version.tasks.flatMap(task => task.files)).size + ' 个路径'],
        ] },
          h('details', { open: true }, h('summary', null, '实现方案'), version.design.entries.map(item =>
            h('p', { key: item.requirement, className: 'ys-version-copy' }, item.requirement + ' · ' + item.detail))),
          button('查看方案', { className: 'ys-quiet', onClick: () => choose(1) }),
          !version.job && !version.readOnly && !version.rounds.length && button('重新编排', {
            disabled: busy || locked, onClick: () => show({ kind: 'plan' }) })));
    }

    function CooperationRequest({ request, disabled, readOnly, edit }) {
      const [note, setNote] = useState('');
      const approval = request.kind === 'approval';
      const reply = decision => edit('resolveInput', { request: request.id, decision, note });
      const caption = approval ? '需要授权' : '需要补充信息';
      if (request.response) {
        const labels = { approve: '已同意', reject: '已拒绝', provide: '已补充' };
        return h('details', null, h('summary', null, `${caption} · ${labels[request.response.decision]}`),
          h('p', { className: 'ys-version-copy' }, request.detail),
          request.response.note && h('p', { className: 'ys-version-copy' }, request.response.note));
      }
      return h('div', { className: 'ys-version-question ys-version-cooperation', 'data-tone': 'pending' },
        h('strong', null, caption),
        h('p', { className: 'ys-version-copy' }, request.detail),
        !readOnly && h(Fragment, null,
          approval && h('p', null, '此决定会传给执行会话。Harness 的工具和命令权限仍由 Harness 请求。'),
          h('label', null, approval ? '说明（选填）' : '补充信息',
            h('textarea', { value: note, maxLength: 2500, disabled,
              onChange: event => setNote(event.target.value) })),
          h('div', { className: 'ys-actions' },
            approval ? h(Fragment, null,
              button('拒绝授权', { disabled, onClick: () => reply('reject') }),
              primary('同意并继续', { disabled, onClick: () => reply('approve') }))
              : primary('提交并继续', { disabled: disabled || !note.trim(), onClick: () => reply('provide') }))));
    }

    function ExecutionStage({ version, busy, locked, edit, openSession, choose, show }) {
      if (!version.tasks) return h(VersionNotice, { title: '等待开发计划', copy: '查看方案与任务后即可开始开发。' },
        button('回到开发计划', { onClick: () => choose(2) }));
      const latest = lastResult(version);
      const requirements = requirementRows(version).filter(row => row.status === 'confirmed');
      const pending = openRequest(version);
      const unresolved = new Set(latest?.checks.filter(check => check.result !== 'PASS').map(check => check.requirement));
      const priority = row => row.id === pending?.requirement ? 0 : unresolved.has(row.id) ? 1 : row.change === 'retained' ? 3 : 2;
      requirements.sort((a, b) => priority(a) - priority(b));
      const labels = { PASS: ['已通过', 'success'], FAIL: ['未通过', 'danger'], UNVERIFIED: ['未验证', 'pending'] };
      const completed = version.tasks.filter(task => task.status === 'DONE').length;
      const list = latest?.checks ?? version.conditions;
      function count(rows) {
        return rows.filter(item => item.result === 'PASS').length + '/' + rows.length;
      }
      const ids = new Set(requirements.filter(row => row.change === 'retained').map(row => row.id));
      const regressions = list.filter(item => ids.has(item.requirement));
      const manual = latest?.checks.some(item => item.manual);
      const status = version.stale ? '历史已通过 · 当前待复验' : version.readOnly && delivered(version) ? '历史已通过 · 未检查当前代码' : delivered(version) ?
        manual ? '已通过 · 含人工核对' : '已通过 · 自动结项' : overall(version)[0];
      function evidence(check, current) {
        return h('div', { key: check.requirement + '/' + check.condition, className: 'ys-evidence' },
          h('div', { className: 'ys-version-row-head' },
            h('div', null, check.expected ?? requirements.find(row => row.id === check.requirement)?.criterion),
            check.result && h(Badge, { status: check.manual ? ['人工通过', 'success'] : labels[check.result] })),
          check.reason && !check.manual && h('p', { className: 'ys-muted' }, check.reason),
          check.result && h('details', { open: current && check.result !== 'PASS' }, h('summary', null, '验收证据'),
            check.test && h('p', { className: 'ys-version-copy ys-muted' }, '计划用例 · ' + check.test),
            h('p', { className: 'ys-version-copy' }, check.actual),
            check.command && h('p', { className: 'ys-version-copy' }, check.command.command + ' · 退出码 ' + check.command.exitCode),
            check.command?.matched && h('p', { className: 'ys-version-copy' }, '用例记录 · ' + check.command.matched),
            h('pre', { className: 'ys-version-source' }, check.evidence),
            check.manual && h('p', { className: 'ys-version-copy' }, '人工核对 · ' + check.manual.note)),
          current && check.expected && check.result === 'UNVERIFIED' && (!check.command || check.command.exitCode === 0) && !version.readOnly && !openRequest(version) &&
            version.job?.status === 'blocked' && version.job.phase === 'verify' &&
            button('人工核对', { disabled: busy || locked, onClick: () => show({ kind: 'attest', check }) }));
      }
      return h('div', { className: 'ys-version-columns' },
        h(VersionList, { title: '验收清单', meta: latest ? count(list) + ' 项通过' : list.length + ' 项条件' },
          requirements.map(row => {
            const related = version.tasks.filter(task => task.requirements.includes(row.id));
            return h(VersionRow, { key: row.id, id: [row.id, ids.has(row.id) ? '回归' : '本版', ...related.map(task => taskLabel(task.id))].join(' · '),
              title: row.title, status: !latest && (related.every(task => task.status === 'DONE') ? ['已实现', 'active']
                : related.some(task => task.status === 'IN_PROGRESS') ? ['实现中', 'active'] : ['待开发', 'neutral']) },
            version.inputRequests?.filter(request => request.requirement === row.id).map(request =>
              h(CooperationRequest, { key: request.id, request, edit, disabled: busy || locked, readOnly: version.readOnly })),
            list.filter(check => check.requirement === row.id).map(check => evidence(check, true)));
          })),
        h(VersionAside, { title: '交付摘要', fields: [
          ['交付状态', status], ['任务进度', completed + '/' + version.tasks.length + ' 项已实现'],
          ['本版条件', count(list.filter(item => !ids.has(item.requirement)))],
          ...(regressions.length ? [['回归条件', count(regressions)]] : []),
          ['登记改动', (version.changedFiles?.length ?? 0) + ' 个文件'],
        ] },
        version.snapshotError && h('p', { className: 'ys-error' }, version.snapshotError),
        !!version.changedFiles?.length && h('details', null, h('summary', null, '变更文件'),
          h('pre', { className: 'ys-version-source' }, version.changedFiles.join('\n'))),
        version.rounds.map((round, index) => h('details', { key: index },
          h('summary', null, '第 ' + (index + 1) + ' 轮验收'),
          h('p', { className: 'ys-muted' }, new Date(round.completedAt).toLocaleString()),
          round.checks.map(check => evidence(check, false)),
          button('查看验收会话', { disabled: busy, onClick: () => openSession(round.sessionId) }))),
        !!version.history?.length && h('details', null, h('summary', null, '阶段会话'),
          version.history.map((entry, i) => button((i + 1) + ' · ' + phaseLabels[entry.phase].replace(/中$/, ''),
            { key: i, className: 'ys-quiet', disabled: busy, onClick: () => openSession(entry.sessionId) })))));
    }

    function VersionPage({ version, stage, busy, locked, edit, show, openSession, choose, download }) {
      const disabled = busy || locked;
      let next;
      if (!version) return h('section', { className: 'ys-welcome' },
        h(BrandMark, { size: 36 }), h('h1', null, '这次想做什么？'),
        h('p', { className: 'ys-muted' }, '描述想要的功能和预期结果，或导入一份 PRD。'),
        primary('新建需求', { disabled, onClick: () => show({ kind: 'create' }) }));
      if (!version.job && !version.readOnly && version.status === 'ready') {
        if (stage === 0 && !version.design) next = primary('准备方案与计划', { disabled, onClick: () => edit('prepare') });
        if (stage === 1 && version.tasks) next = primary('查看开发计划', { onClick: () => choose(2) });
        if (stage >= 2 && version.tasks && !version.rounds.length) next = primary(
          version.design.state === 'draft' ? '确认方案并开始开发' : '开始开发',
          { disabled, onClick: () => edit('develop', { approve: true }) });
      }
      if (stage === 3 && version.rounds.length) next = h('div', { className: 'ys-actions' },
        !version.job && !version.readOnly && button('只读复验', { disabled, onClick: () => edit('recheck') }),
        button('导出报告', { disabled: busy, onClick: download }));
      const Component = [RequirementStage, DesignStage, PlanningStage, ExecutionStage][stage];
      return h('section', { 'aria-labelledby': 'ys-version-heading' },
        h('div', { className: 'ys-version-heading' }, h('div', null,
          h('h1', { id: 'ys-version-heading' }, stageNames[stage]),
          h('p', { className: 'ys-muted' }, stage === 3 && version.stale ? '当前文件与上轮候选不一致或无法核对，请重新验收。'
            : stage === 3 && version.rounds.length ? '以下为最近一次已完成的验收记录。' : stageDescriptions[stage])), next),
        h(Fragment, null,
          version.readOnly && h('div', { className: 'ys-version-archive ys-actions' },
            h('span', { className: 'ys-muted' }, version.canActivate ? '正在查看历史版本' : '正在查看历史版本，当前运行结束后可切换'),
            version.canActivate && primary('继续此版本', { disabled: busy || locked, onClick: () => show({ kind: 'activate' }) })),
          h(JobCard, { version, stage, busy, locked, show, openSession }),
          h(Component, { key: version.id, version, busy, locked, edit, show, openSession, choose })));
    }

    function VersionDialog({ modal, version, busy, error, close, edit, getDeliveredFile, saveManifest }) {
      const updating = modal.kind === 'update';
      const importing = updating || modal.kind === 'create';
      const adjusting = ['revise', 'restore', 'add'].includes(modal.kind);
      const [title, setTitle] = useState(updating ? version.title : adjusting ? modal.row?.title ?? '' : '');
      const [increment, setIncrement] = useState(updating);
      const [delta, setDelta] = useState('');
      const [source, setSource] = useState(updating ? version.source : '');
      const [sourceName, setSourceName] = useState('');
      const [criterion, setCriterion] = useState((!adjusting && modal.row?.suggestion) || modal.row?.criterion || modal.row?.suggestion || '');
      const [reason, setReason] = useState('misparsed');
      const [note, setNote] = useState(modal.kind === 'mapTest' ? modal.check.test ?? '' : '');
      const [fileError, setFileError] = useState('');
      const [reading, setReading] = useState(false);
      const element = useRef(null);
      const upload = useRef(0);
      useEffect(() => { element.current?.showModal(); return () => { upload.current++; }; }, []);
      const labels = { manifest: '历史交付清单', update: '创建新版本', create: '新建需求', confirm: '确认需求',
        revise: '编辑条件', restore: '恢复需求', add: '补充需求', design: '调整方案', plan: '重新编排', attest: '确认已验证', mapTest: '保存用例',
        source: '原始 PRD', retry: '继续执行', exclude: '排除此项', activate: '继续此版本', delete: '删除版本', organize: '重新分析 PRD' };
      const valid = importing ? title.trim() && (increment ? delta : source).trim()
        : adjusting ? title.trim() && criterion.trim() : modal.kind === 'attest' ? note.trim() : modal.kind !== 'confirm' || criterion.trim();
      async function readFile(event) {
        const file = event.target.files[0];
        if (!file) return;
        const sequence = ++upload.current;
        setFileError('');
        setReading(true);
        try {
          if (!/\.(?:md|txt)$/i.test(file.name) || file.size > 120000) throw new Error('请选择较小的 .md 或 .txt 文件。');
          const raw = await file.text();
          if (!raw.trim() || raw.length > 38000 || raw.includes('\0')) throw new Error('PRD 须为有效文本，最多 38,000 字。');
          if (upload.current !== sequence) return;
          setSource(raw);
          setSourceName(file.name);
          setTitle(existing => existing || file.name.replace(/\.(?:md|txt)$/i, '').slice(0, 120));
        } catch (failure) {
          if (upload.current === sequence) setFileError(failure.message);
        } finally {
          if (upload.current === sequence) setReading(false);
        }
      }
      function submit(event) {
        event.preventDefault();
        if (busy || reading || !valid || ['source', 'manifest'].includes(modal.kind)) return;
        const target = { revision: modal.revision, version: version?.id };
        if (importing) edit(modal.kind, { ...target, title, ...(increment ? { delta, sourceName: '增量修订' } : { source, sourceName }) });
        else if (adjusting) edit(modal.kind, { ...target, requirement: modal.row?.id, title, criterion });
        else if (modal.kind === 'mapTest') edit('mapTest', { ...target, test: note,
          requirement: modal.check.requirement, condition: modal.check.condition });
        else if (modal.kind === 'attest') edit('attest', { ...target, note, requirement: modal.check.requirement,
          condition: modal.check.condition, round: version.rounds.length });
        else if (modal.kind === 'confirm') edit('confirm', { ...target, requirement: modal.row.id, criterion });
        else if (modal.kind === 'exclude') edit('exclude', { ...target, requirement: modal.row.id, reason, note });
        else edit(modal.kind, { ...target, note });
      }
      return h('dialog', { ref: element, className: 'ys-version-dialog', 'aria-labelledby': 'ys-dialog-title',
        onCancel: event => { event.preventDefault(); if (!busy) close(); } },
      h('form', { onSubmit: submit }, h('h2', { id: 'ys-dialog-title' }, labels[modal.kind]),
        importing && h(Fragment, null,
          h('p', { className: 'ys-muted' }, updating ? '从 ' + version.id + ' 继续，保留原版记录，重新验证沿用的规则。'
            : '写下目标、输入样例和预期结果。资料保存在工作区 .yansu 目录，请勿填写密钥。'),
          updating && h('label', null, '修订方式', h('select', { value: increment ? 'delta' : 'full',
            onChange: event => setIncrement(event.target.value === 'delta') },
            h('option', { value: 'delta' }, '只写本次变化'), h('option', { value: 'full' }, '编辑完整 PRD'))),
          h('label', null, '版本名称', h('input', { value: title, maxLength: 120, required: true, disabled: busy,
            onChange: event => setTitle(event.target.value) })),
          increment ? h(Fragment, null,
            h('label', null, '本次变化', h('textarea', { value: delta, maxLength: 12000, required: true, disabled: busy,
              placeholder: '例如：最多导出 7 天，保留权限校验。', onChange: event => setDelta(event.target.value) })),
            h('details', null, h('summary', null, '预览完整修订稿'),
              h('pre', { className: 'ys-version-source' }, version.source + '\n\n## 本次变更（优先于前文）\n' + delta.trim())))
            : h(Fragment, null, h('label', null, '上传 PRD（.md 或 .txt）', h('input', { type: 'file', accept: '.md,.txt', disabled: busy, onChange: readFile })),
          h('label', null, 'PRD 正文', h('textarea', { value: source, maxLength: 38000, required: true, disabled: busy,
            placeholder: '例如：导出订单 CSV，最多 31 天。请测试 31 天成功、32 天被拒绝。',
            onChange: event => setSource(event.target.value) })))),
        adjusting && h(Fragment, null,
          h('label', null, '需求名称', h('input', { value: title, maxLength: 160, required: true, disabled: busy, onChange: event => setTitle(event.target.value) })),
          h('label', null, '验收条件（每行一项）', h('textarea', { value: criterion, maxLength: 4000, required: true, disabled: busy, onChange: event => setCriterion(event.target.value) }))),
        (adjusting || modal.kind === 'exclude') && version.design && h('p', null, '修改范围后，需要重新生成方案与计划。'),
        ['design', 'plan'].includes(modal.kind) && h('label', null, modal.kind === 'design' ? '修改意见（重新生成后需重编计划）' : '编排要求（选填）',
          h('textarea', { value: note, maxLength: 2500, disabled: busy, onChange: event => setNote(event.target.value) })),
        modal.kind === 'mapTest' && h(Fragment, null, h('p', null, modal.check.expected),
          h('label', null, '测试输出中的完整用例名（留空则需人工核对）', h('input', {
            value: note, maxLength: 300, disabled: busy, onChange: event => setNote(event.target.value) })),
          h('p', { className: 'ys-muted' }, '开工后锁定。重新编排任务会刷新测试计划。')),
        modal.kind === 'attest' && h(Fragment, null, h('p', null, modal.check.expected),
          h('p', null, '请实际核对当前实现。此操作会记为人工通过，可能直接结项。'),
          h('label', null, '验证过程与实际结果', h('textarea', { required: true, maxLength: 1500, value: note, disabled: busy,
            onChange: event => setNote(event.target.value) }))),
        modal.kind === 'confirm' && h(Fragment, null, h('p', null, `${modal.row.id} · ${modal.row.title}`),
          h('p', { className: 'ys-muted' }, modal.row.question),
          h('label', null, '确认后的验收条件（每行一项）', h('textarea', { value: criterion, maxLength: 4000, required: true, disabled: busy,
            onChange: event => setCriterion(event.target.value) }))),
        modal.kind === 'exclude' && h(Fragment, null, h('p', null, `${modal.row.id} · ${modal.row.title}`),
          h('label', null, '原因', h('select', { value: reason, disabled: busy, onChange: event => setReason(event.target.value) },
            Object.entries(exclusionLabels).map(([value, label]) => h('option', { key: value, value }, label)))),
          h('label', null, '说明（选填）', h('textarea', { value: note, maxLength: 2500, disabled: busy,
            onChange: event => setNote(event.target.value) }))),
        modal.kind === 'activate' && h('p', null, `将 ${version.id} · ${version.title} 设为当前执行版本。切换后可从保存的阶段继续，不会恢复工作区代码。`),
        modal.kind === 'delete' && h(Fragment, null,
          h('p', null, `${version.id} · ${version.title}`),
          h('p', null, '删除此版本在研序内保存的 PRD 快照、需求、设计、任务和验收记录。工作区文件与 Harness 会话会保留。')),
        modal.kind === 'organize' && h('p', null, '分析完成后，将重新生成需求条目和待决问题，并清除未确认的方案与计划。'),
        modal.kind === 'retry' && h(Fragment, null, h('p', null, version.job.reason),
          h('label', null, '补充说明（选填）', h('textarea', { value: note, maxLength: 2500, disabled: busy,
            onChange: event => setNote(event.target.value) }))),
        modal.kind === 'source' && h('pre', { className: 'ys-version-source' }, version.source),
        modal.kind === 'manifest' && h(Fragment, null,
          h('p', null, modal.manifest.title),
          h('p', { className: 'ys-version-copy' }, modal.manifest.evidence?.evidence),
          h('div', { className: 'ys-actions' },
            button('下载交付清单', { onClick: () => saveManifest(modal.manifest) }),
            modal.manifest.contract?.approval?.snapshot && button('下载已确认 PRD', {
              onClick: () => getDeliveredFile(modal.key, modal.manifest.contract.approval.snapshot.path),
            }),
            modal.manifest.artifacts?.map(file => button(file.path, { key: file.path, disabled: busy,
              onClick: () => getDeliveredFile(modal.key, file.path) })))),
        (fileError || error) && h('p', { className: 'ys-error', role: 'alert' }, fileError || error),
        h('div', { className: 'ys-version-dialog-actions' },
          button(['source', 'manifest'].includes(modal.kind) ? '关闭' : '取消', { disabled: busy, onClick: close }),
          !['source', 'manifest'].includes(modal.kind) && h('button', { type: 'submit', className: modal.kind === 'delete' ? 'ys-destructive' : 'ys-primary', disabled: busy || reading || !valid },
            importing ? '保存版本' : labels[modal.kind]))));
    }

    function Panel({ ctx, SessionProvider, renderSlot }) {
      const [catalog, setCatalog] = useState(null);
      const [workspace, setWorkspace] = useState('');
      const [report, setReport] = useState(null);
      const [selection, setSelection] = useState('');
      const [selectedStage, setSelectedStage] = useState(null);
      const [modal, setModal] = useState(null);
      const [chat, setChat] = useState(null);
      const [runs, setRuns] = useState(null);
      const [runError, setRunError] = useState('');
      const [workspaceFormOpen, setWorkspaceFormOpen] = useState(false);
      const [intakeOpen, setIntakeOpen] = useState(false);
      const [quick, setQuick] = useState(false);
      const [workspacePath, setWorkspacePath] = useState('');
      const [workspaceError, setWorkspaceError] = useState('');
      const [addingWorkspace, setAddingWorkspace] = useState(false);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const [loadError, setLoadError] = useState('');
      const runAction = useRef(null);
      const editAction = useRef(null);
      const runRefresh = useRef(0);
      const reportRefresh = useRef(0);
      const binding = catalog?.find(row => row.id === workspace)?.binding ?? '';
      const version = report?.version;
      const stage = selectedStage ?? recommendedStage(version);

      useEffect(() => {
        const ctrl = new AbortController();
        api({ action: 'workspaces' }, ctrl.signal).then(rows => {
          if (ctrl.signal.aborted) return;
          setCatalog(rows);
          const current = ctx.get('uiWorkspace')?.mainReference?.sessionId;
          const same = current && rows.find(row => row.sessionIds.includes(current));
          setWorkspace(same?.id ?? rows[0]?.id ?? '');
        }).catch(failure => { if (!ctrl.signal.aborted) setLoadError(failure.message); });
        return () => ctrl.abort();
      }, [ctx]);

      useEffect(() => {
        if (!workspace) return;
        const ctrl = new AbortController();
        let timer;
        async function refresh() {
          const sequence = ++reportRefresh.current;
          let interval = 8000;
          try {
            if (document.hidden) return;
            const data = await api({ action: 'versionDelivery', workspace, binding, version: selection || undefined }, ctrl.signal);
            if (data.running) interval = 1000;
            if (!ctrl.signal.aborted && sequence === reportRefresh.current && !editAction.current) {
              setReport(data);
              setLoadError('');
            }
          } catch (failure) {
            if (!ctrl.signal.aborted && sequence === reportRefresh.current) {
              setLoadError(failure.message);
              // A temporary network failure must not discard an unsaved PRD.
              if ([401, 403, 404, 409].includes(failure.status)) {
                setReport(null);
                setModal(null);
                setRuns(null);
              }
            }
          } finally {
            if (!ctrl.signal.aborted) timer = setTimeout(refresh, interval);
          }
        }
        refresh();
        return () => { ctrl.abort(); clearTimeout(timer); reportRefresh.current++; };
      }, [workspace, binding, selection, report?.running]);

      useEffect(() => {
        if (!workspace) return;
        const ctrl = new AbortController();
        let timer;
        async function refresh() {
          const sequence = ++runRefresh.current;
          try {
            const rows = await api({ action: 'runs', workspace, binding }, ctrl.signal);
            if (!ctrl.signal.aborted && sequence === runRefresh.current) setRuns(rows);
          } catch (failure) {
            if (!ctrl.signal.aborted && sequence === runRefresh.current) setRunError(failure.message);
          } finally {
            if (!ctrl.signal.aborted) timer = setTimeout(refresh, intakeOpen ? 4000 : 12000);
          }
        }
        refresh();
        return () => { ctrl.abort(); clearTimeout(timer); runRefresh.current++; };
      }, [workspace, binding, intakeOpen]);

      useEffect(() => () => editAction.current?.abort(), []);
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

      function show(next) {
        setError('');
        setModal(next && { ...next, version, revision: report?.revision });
      }

      async function edit(action, fields = {}) {
        if (editAction.current || busy) return;
        const ctrl = new AbortController();
        editAction.current = ctrl;
        setBusy(true);
        setError('');
        try {
          const data = await api({ action: 'deliveryEdit', workspace, binding }, ctrl.signal, {
            action, revision: report.revision, version: version?.id, ...fields,
          });
          if (ctrl.signal.aborted) return;
          reportRefresh.current++;
          setReport(data);
          setLoadError('');
          setModal(null);
          if (['create', 'update', 'activate', 'delete'].includes(action)) setSelection('');
          if (['activate', 'delete', 'prepare', 'design', 'plan', 'develop', 'retry', 'recheck', 'resolveInput'].includes(action)) setSelectedStage(null);
          if (['update', 'create', 'organize'].includes(action)) setSelectedStage(0);
        } catch (failure) {
          if (!ctrl.signal.aborted) setError(failure.message);
        } finally {
          editAction.current = null;
          if (!ctrl.signal.aborted) setBusy(false);
        }
      }

      function openSession(id) {
        changeRun(async signal => {
          await api({ action: 'session', workspace, binding, session: id }, signal);
          const reference = await openStageConversation(ctx, workspace, { sessionId: id }, signal);
          setChat({ reference });
        });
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

      function startRun(mode, intake) {
        changeRun(async signal => {
          const conversation = ctx.get('conversation');
          if (!conversation?.sendSession) throw new Error('当前 Harness 组合缺少会话发送组件。');
          const reference = await openStageConversation(ctx, workspace, {}, signal);
          let registered;
          let shown = false;
          let sent = false;
          try {
            const title = intake.trim().split(/\r?\n/)[0].slice(0, 120);
            const result = await api({ action: 'runStart', workspace, binding }, signal, {
              mode, title, intake, sessionId: reference.sessionId,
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
                const { run } = await api({ action: 'runControl', workspace, binding }, signal, { id: registered.id, control: 'stop' });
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
          const result = await api({ action: 'runApprove', workspace, binding }, signal, {
            id: run.id, actor, candidate: run.proposal.candidate.digest, verdict: 'PASS', openIssues: 0,
          });
          updateRun(result.run);
        });
      }

      function openRun(run) {
        changeRun(async signal => {
          await api({ action: 'session', workspace, binding, session: run.sessionId }, signal);
          const reference = await openStageConversation(ctx, workspace, { sessionId: run.sessionId }, signal);
          setChat({ reference, runId: run.id });
        });
      }

      function controlRun(run, control) {
        changeRun(async signal => {
          if (control !== 'resume') {
            const result = await api({ action: 'runControl', workspace, binding }, signal, { id: run.id, control });
            updateRun(result.run);
            return;
          }
          await api({ action: 'session', workspace, binding, session: run.sessionId }, signal);
          const existing = chat?.runId === run.id ? chat.reference : null;
          const reference = existing ?? await openStageConversation(ctx, workspace, { sessionId: run.sessionId }, signal);
          let shown = false;
          let dispatch;
          try {
            const result = await api({ action: 'runControl', workspace, binding }, signal, { id: run.id, control });
            dispatch = result.run;
            updateRun(dispatch);
            const text = `继续研序交付 ${run.id}。先核对上次进度和工作区已完成的改动，从记录的阶段或当前任务接续。若仍有待确认事项，报告阻塞并等待答复。`;
            const sent = await reference.binding.session.prompt([{ type: 'text', text }], 'queue', signal);
            if (!sent.ok) throw new Error(sent.error?.message || '继续消息未能发送。');
            if (!existing) setChat({ reference, runId: run.id });
            shown = true;
          } catch (failure) {
            if (dispatch) {
              const result = await api({ action: 'runControl', workspace, binding }, signal, {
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
          const query = new URLSearchParams({ action: 'artifact', workspace, binding, id, file });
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
          const query = new URLSearchParams({ action: 'delivery', workspace, binding, key, file });
          const response = await fetch('/yansu/api?' + query, { signal, credentials: 'same-origin' });
          if (!response.ok) throw new Error('无法读取交付文件。');
          saveFile(await response.blob(), file.split('/').at(-1));
        });
      }

      function download() {
        changeRun(async signal => {
          const result = await api({ action: 'report', workspace, binding, version: version.id }, signal);
          saveFile(new Blob([result.markdown], { type: 'text/markdown;charset=utf-8' }), 'yansu-' + version.id + '.md');
        });
      }

      function saveManifest(manifest) {
        saveFile(new Blob([JSON.stringify(manifest, null, 2) + '\n'], { type: 'application/json' }), 'delivery.json');
      }

      function showManifest(key) {
        changeRun(async signal => {
          const manifest = await api({ action: 'delivery', workspace, binding, key }, signal);
          if (chat) setChat(null);
          show({ kind: 'manifest', manifest, key });
        });
      }

      function changeWorkspace(id) {
        closeWorkspaceForm();
        setReport(null);
        setRuns(null);
        setRunError('');
        setLoadError('');
        setIntakeOpen(false);
        setQuick(false);
        setLegacyManifests([]);
        show(null);
        setWorkspace(id);
        setSelection('');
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
          const { workspaceId: id } = await ctx.get('workspaces').create({ path });
          const rows = await api({ action: 'workspaces' });
          setCatalog(rows);
          if (id !== workspace) changeWorkspace(id);
          else closeWorkspaceForm();
        } catch (failure) {
          setWorkspaceError(failure.message);
        } finally {
          setAddingWorkspace(false);
        }
      }

      const [legacyManifests, setLegacyManifests] = useState([]);
      useEffect(() => {
        if (!workspace || !intakeOpen) return;
        const ctrl = new AbortController();
        api({ action: 'deliveryHistory', workspace, binding }, ctrl.signal).then(rows => {
          if (!ctrl.signal.aborted) setLegacyManifests(rows);
        }).catch(failure => { if (!ctrl.signal.aborted) setRunError(failure.message); });
        return () => ctrl.abort();
      }, [workspace, binding, intakeOpen, runs?.find(row => row.status === 'done')?.id]);

      const runCardProps = { busy, open: openRun, control: controlRun, download: downloadArtifact, approve: acceptRun, showManifest };
      if (chat) return h('section', { className: 'ys-stage-chat' + (chat.runId ? ' ys-run-chat' : ''), 'aria-labelledby': 'ys-stage-chat-title' },
        h('header', { className: 'ys-stage-chat-header' },
          button('返回工作台', { disabled: busy, onClick: () => setChat(null) }),
          h('h2', { id: 'ys-stage-chat-title' }, chat.runId ? '执行对话' : '版本交付会话'),
          h('span', null, catalog?.find(item => item.id === workspace)?.title)),
        chatRun && h('div', { className: 'ys ys-chat-progress' },
          runError && h('p', { className: 'ys-error', role: 'alert' }, runError),
          h(RunCard, { ...runCardProps, run: chatRun, embedded: true })),
        h(SessionProvider, { session: chat.reference }, renderSlot('yansu.conversation', {})));

      const hasWorkspaces = Boolean(catalog?.length);
      const locked = Boolean(runs?.some(run => !['done', 'stopped'].includes(run.status)));
      const running = report?.running;
      const archive = version?.readOnly;
      return h('div', { className: 'ys' },
        h('header', { className: 'ys-version-header' }, h('div', { className: 'ys-version-wrap' },
          h('div', { className: 'ys-brand', role: 'img', 'aria-label': '研序' }, h(BrandMark, { size: 34 }), h(BrandWordmark)),
          h('label', { className: 'ys-field ys-workspace' }, h('span', null, '工作区'), h('select', {
            value: workspace || addWorkspaceOption, onChange: selectWorkspace, disabled: !catalog || busy || addingWorkspace,
          }, catalog?.map(row => h('option', { key: row.id, value: row.id }, row.title)),
          h('option', { value: addWorkspaceOption }, '添加工作区…'))))),
        h('main', { className: 'ys-version-wrap' },
          (workspaceFormOpen || catalog?.length === 0) && h(WorkspaceForm, {
            modal: hasWorkspaces, path: workspacePath, setPath: setWorkspacePath, busy, adding: addingWorkspace,
            error: workspaceError, add: addWorkspace, close: closeWorkspaceForm,
          }),
          (loadError || error && !modal || runError) && h('p', { className: 'ys-error ys-notice', role: 'alert' }, loadError || error || runError),
          workspace && !report && !loadError && h('p', { className: 'ys-notice', role: 'status' }, '正在读取 PRD 版本…'),
          report && h(Fragment, null,
            version && h('section', { className: 'ys-version-toolbar', 'aria-label': 'PRD 版本管理' },
              h('div', { className: 'ys-actions' },
                h('label', { className: 'ys-field' }, h('span', null, 'PRD 版本'), h('select', {
                  value: version?.id ?? '', disabled: busy || !version, onChange: event => {
                    setSelection(event.target.value === report.current ? '' : event.target.value);
                    setSelectedStage(null);
                    setReport(null);
                  },
                }, report.versions.length ? report.versions.map(item => h('option', { key: item.id, value: item.id },
                  `${item.id} · ${item.title}${item.id === report.current ? '' : '（历史）'}`)) : h('option', { value: '' }, '暂无版本'))),
                version && h('span', { 'aria-live': 'polite' }, h(Badge, { status: overall(version) }))),
              h('div', { className: 'ys-actions' },
                button('新建需求', { disabled: busy || locked || running, onClick: () => show({ kind: 'create' }) }),
                button('创建新版本', { disabled: busy || locked || running || archive, onClick: () => show({ kind: 'update' }) }),
                h('details', { className: 'ys-more', key: version.id },
                  h('summary', null, '更多'), h('div', { className: 'ys-card', onClick: event => { event.currentTarget.parentElement.open = false; } },
                    version.canAnalyze && !archive && version.status !== 'raw' && button('重新分析 PRD', {
                      disabled: busy || locked, onClick: () => show({ kind: 'organize' }) }),
                    button('删除版本', { className: 'ys-destructive', disabled: busy || runningJob(version.job), onClick: () => show({ kind: 'delete' }) }))))),
            version && h(StageNav, { version, stage, choose: setSelectedStage }),
            version?.job && stage !== phaseStage[version.job.phase] && h('div', { className: 'ys-actions ys-card ys-version-job' },
              h('strong', null, overall(version)[0]), button('查看当前阶段', { onClick: () => setSelectedStage(null) })),
            version?.status === 'raw' && version.canAnalyze && !archive && primary('分析 PRD', { disabled: busy || locked, onClick: () => edit('organize') }),
            h(VersionPage, { version, stage, busy, locked, edit, show, openSession, choose: setSelectedStage, download }),
            h('footer', { className: 'ys-version-footer' },
              !locked && !running && button(quick ? '收起快速实现' : '快速实现单次改动', { className: 'ys-quiet', 'aria-expanded': quick, onClick: () => setQuick(value => !value) }),
              button(intakeOpen ? '收起旧版工具' : locked ? '查看进行中的旧版任务' : '旧版工具与记录', { className: 'ys-quiet', 'aria-expanded': intakeOpen,
                onClick: () => setIntakeOpen(value => !value) }),
              !locked && !running && quick && h(Intake, { busy, start: (_, intake) => { setIntakeOpen(true); setQuick(false); startRun('quick', intake); } }),
              intakeOpen && h(Fragment, null,

                runs?.map(run => h(RunCard, { key: run.id, ...runCardProps, run })),
                legacyManifests.length > 0 && h(VersionList, { title: '旧版交付清单' },
                  legacyManifests.map(item => h(VersionRow, { key: item.key, id: item.prd ?? '快速实现', title: item.title },
                    button('查看交付清单', { disabled: busy, onClick: () => showManifest(item.key) }))))))),
          modal && h(VersionDialog, { key: modal.kind, modal, version: modal.version, busy, error, close: () => show(null), edit, getDeliveredFile, saveManifest })));
    }

    const css = `
      .ys, .ys-stage-chat-header {
        --ys-base: #fff;
        --ys-bg: #f6f8f8;
        --ys-soft: #edf1f2;
        --ys-ink: #1c292f;
        --ys-muted: #59696e;
        --ys-line: #dfe6e6;
        --ys-control: #cbd5d6;
        --ys-accent: #15586a;
        --ys-accent-hover: #103f4f;
        --ys-accent-text: #155c71;
        --ys-focus: #197588;
        --ys-tint: #e5f2f5;
        --ys-success: #146554;
        --ys-check: #c9f0e3;
        --ys-selected: #21383f;
        --ys-selected-text: #fff;
        --ys-selected-caption: #c7dedf;
        --ys-positive-bg: #e4f6ef;
        --ys-warning: #895000;
        --ys-pending-bg: #fff5df;
        --ys-danger: #ab3037;
        --ys-danger-bg: #fff0f0;
        --ys-radius: 12px;
        accent-color: var(--ys-accent);
        color-scheme: light;
      }
      .ys {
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
        .ys, .ys-stage-chat-header {
          --ys-base: #1c2428;
          --ys-bg: #13191c;
          --ys-soft: #293438;
          --ys-ink: #eff5f5;
          --ys-muted: #afc0c4;
          --ys-line: #344146;
          --ys-control: #4a5b60;
          --ys-accent: #19677b;
          --ys-accent-hover: #207186;
          --ys-accent-text: #90d9ea;
          --ys-focus: #72ccdf;
          --ys-tint: #1a3942;
          --ys-success: #96e4ca;
          --ys-check: #26534a;
          --ys-selected: #d9e8e9;
          --ys-selected-text: #172b31;
          --ys-selected-caption: #36555b;
          --ys-positive-bg: #1a3932;
          --ys-warning: #ffce80;
          --ys-pending-bg: #41331f;
          --ys-danger: #ffa4a7;
          --ys-danger-bg: #45262e;
          color-scheme: dark;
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
      .ys button, .ys-stage-chat-header button, .ys input:not([type=checkbox], [type=radio]), .ys select, .ys textarea {
        min-width: 0;
        font: inherit;
        color: inherit;
        border: 1px solid var(--ys-control);
        border-radius: 8px;
        background: var(--ys-base);
        padding: 7px 11px;
      }
      .ys button, .ys-stage-chat-header button, .ys select, .ys input:not([type=checkbox], [type=radio]) { min-height: 38px; }
      .ys button, .ys-stage-chat-header button { cursor: pointer; font-weight: 600; }
      .ys button:disabled, .ys-stage-chat-header button:disabled { opacity: .6; cursor: default; }
      .ys button:not(.ys-version-step):hover:enabled, .ys-stage-chat-header button:hover:enabled { border-color: var(--ys-focus); }
      .ys-stage-chat-header button:focus-visible,
      .ys :is(button, input, select, textarea, summary, [tabindex]):focus-visible {
        outline: 2px solid var(--ys-focus);
        outline-offset: 2px;
      }
      .ys .ys-primary { background: var(--ys-accent); border-color: var(--ys-accent); color: #fff; }
      .ys .ys-primary:hover:enabled { background: var(--ys-accent-hover); }
      .ys button.ys-destructive { color: var(--ys-danger); border-color: currentColor; }
      .ys button.ys-destructive:hover:enabled { background: color-mix(in srgb, var(--ys-danger) 10%, var(--ys-base)); }
      .ys .ys-card, .ys .ys-notice { border: 1px solid var(--ys-line); border-radius: var(--ys-radius); background: var(--ys-base); }
      .ys .ys-notice { padding: 14px 20px; margin: 12px 0; }
      .ys .ys-error { color: var(--ys-danger); }
      .ys .ys-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
      .ys .ys-brand { display: flex; align-items: center; gap: 8px; }
      .ys .ys-field { display: flex; align-items: center; gap: 9px; min-width: 0; }
      .ys .ys-field > span { color: var(--ys-muted); font-size: 12px; font-weight: 650; white-space: nowrap; }
      .ys .ys-workspace select { width: clamp(122px, 26cqi, 240px); }
      .ys .ys-quiet { background: transparent; border-color: transparent; color: var(--ys-accent-text); }
      .ys .ys-quiet:hover:enabled { background: var(--ys-soft); border-color: transparent; }
      .ys .ys-version-wrap { width: min(1120px, calc(100% - 52px)); margin-inline: auto; }
      .ys .ys-version-header { background: var(--ys-base); border-bottom: 1px solid var(--ys-line); }
      .ys .ys-version-header > div { min-height: 67px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
      .ys .ys-version-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 16px; margin-top: 24px; }
      .ys .ys-version-toolbar select { max-width: min(300px, 56cqi); }
      .ys .ys-welcome { display: grid; justify-items: center; gap: 16px; text-align: center; padding: clamp(48px, 15cqi, 168px) 0 0; }
      .ys .ys-welcome h1 { font-size: 25px; }
      .ys .ys-welcome button { padding: 9px 25px; }
      .ys .ys-more { position: relative; }
      .ys .ys-more > summary { color: var(--ys-muted); list-style: none; padding: 8px; }
      .ys .ys-more > summary::after { content: ' ▾'; }
      .ys .ys-more > div { position: absolute; z-index: 2; top: 100%; right: 0; width: max-content; display: grid; padding: 6px; box-shadow: 0 5px 15px #1111; }
      .ys .ys-more button { border-color: transparent; text-align: left; }
      .ys .ys-plan { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
      .ys .ys-proof { display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: baseline; overflow-wrap: anywhere; }
      .ys .ys-proof button { font-size: 12px; min-height: 28px; padding: 3px; }
      .ys .ys-proof div { flex: 1 1 240px; min-width: 0; }
      .ys .ys-row-actions { margin-top: 5px; gap: 0 12px; }
      .ys .ys-row-actions details { margin: 0; }
      .ys .ys-row-actions :is(button.ys-quiet, summary) { padding: 3px 0; color: var(--ys-muted); font-size: 13px; min-height: 28px; font-weight: 500; }
      .ys .ys-row-actions summary:hover, .ys .ys-row-actions button:hover { color: var(--ys-accent-text); }
      .ys .ys-evidence { padding-top: 10px; overflow-wrap: anywhere; }
      .ys .ys-version-aside button { margin-top: 8px; max-width: 100%; }
      .ys [data-tone=neutral], .ys .ys-TODO {
        --ys-status-text: var(--ys-muted); --ys-status-fill: var(--ys-soft);
      }
      .ys [data-tone=active], .ys .ys-IN_PROGRESS {
        --ys-status-text: var(--ys-accent-text); --ys-status-fill: var(--ys-tint);
      }
      .ys [data-tone=success], .ys .ys-DONE {
        --ys-status-text: var(--ys-success); --ys-status-fill: var(--ys-positive-bg);
      }
      .ys [data-tone=pending], .ys .ys-REVIEW {
        --ys-status-text: var(--ys-warning); --ys-status-fill: var(--ys-pending-bg);
      }
      .ys [data-tone=danger], .ys .ys-BLOCKED {
        --ys-status-text: var(--ys-danger); --ys-status-fill: var(--ys-danger-bg);
      }
      .ys [data-tone] { --ys-status-line: color-mix(in srgb, var(--ys-status-text) 20%, var(--ys-status-fill)); }
      .ys .ys-stage-nav {
        display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 16px 0 24px;
        padding: 4px; gap: 4px; border-radius: calc(var(--ys-radius) + 2px);
        background: var(--ys-base); border: 1px solid var(--ys-line);
      }
      .ys .ys-version-step {
        display: flex; align-items: center; justify-content: center; gap: 11px;
        padding: 9px 6px; border: 0; border-radius: 10px; text-align: left;
        background: var(--ys-base); color: var(--ys-ink);
      }
      .ys .ys-version-step[data-tone=neutral] { color: var(--ys-muted); }
      .ys .ys-version-step:hover { background: var(--ys-soft); }
      .ys .ys-version-step[aria-current=step] {
        background: var(--ys-selected); color: var(--ys-selected-text);
      }
      .ys .ys-version-step[aria-current=step] small { color: var(--ys-selected-caption); }
      .ys .ys-version-step:focus-visible { outline-offset: 1px; }
      .ys .ys-version-step strong, .ys .ys-version-step small { display: block; }
      .ys .ys-version-step small { color: var(--ys-status-text); font-size: 12px; font-weight: 500; margin-top: 1px; }
      .ys .ys-stage-marker {
        display: grid; place-items: center; flex: none; width: 25px; height: 25px; border-radius: 50%;
        background: var(--ys-status-fill); color: var(--ys-status-text); font-size: 13px; font-weight: 700;
        border: 1px solid var(--ys-status-line);
      }
      .ys .ys-version-step[data-tone=success] .ys-stage-marker {
        background: var(--ys-check); color: var(--ys-success); border: 0;
      }
      .ys .ys-version-step[data-tone=active] .ys-stage-marker {
        background: var(--ys-accent); color: white; border-color: var(--ys-accent);
      }
      .ys .ys-version-step[data-tone=active][aria-current=step] .ys-stage-marker { border-color: var(--ys-selected-caption); }
      .ys .ys-version-badge {
        display: inline-flex; flex: none; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 20px;
        color: var(--ys-status-text); background: var(--ys-status-fill);
        font-size: 12px; font-weight: 650; white-space: nowrap;
      }
      .ys .ys-version-badge:not([data-tone=success])::before {
        content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor;
      }
      .ys .ys-version-heading {
        display: flex; align-items: end; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-bottom: 19px;
      }
      .ys .ys-version-heading h1 { font-size: clamp(22px, 3.4cqi, 26px); letter-spacing: -.04em; }
      .ys .ys-version-heading p { margin-top: 5px; }
      .ys .ys-version-columns { display: grid; grid-template-columns: minmax(0, 2.1fr) minmax(215px, 1fr); gap: 15px; align-items: start; }
      .ys .ys-version-columns > * { min-width: 0; }
      .ys .ys-version-panel-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 16px 19px; border-bottom: 1px solid var(--ys-line);
      }
      .ys .ys-version-panel-head p, .ys .ys-version-aside dt { font-size: 12px; }
      .ys .ys-version-list-actions { padding: 9px 19px; border-bottom: 1px solid var(--ys-line); }
      .ys .ys-version-rows, .ys .ys-version-round { list-style: none; padding: 0; margin: 0; }
      .ys .ys-version-rows > li { padding: 15px 19px; }
      .ys .ys-version-rows > li + li { border-top: 1px solid var(--ys-line); }
      .ys .ys-version-row-head { display: flex; align-items: start; justify-content: space-between; gap: 8px; }
      .ys .ys-version-row-head > div { min-width: 0; overflow-wrap: anywhere; }
      .ys .ys-version-row-head code { display: block; color: var(--ys-muted); margin-bottom: 4px; }
      .ys .ys-version-copy, .ys .ys-version-source { white-space: pre-wrap; overflow-wrap: anywhere; }
      .ys .ys-version-copy { margin-top: 6px; }
      .ys .ys-version-question {
        margin-top: 12px; padding: 11px; border-radius: 10px; color: var(--ys-status-text);
        background: var(--ys-status-fill); border: 1px solid var(--ys-status-line);
      }
      .ys .ys-version-question button:not(.ys-primary) { color: var(--ys-ink); }
      .ys .ys-version-question .ys-check, .ys .ys-version-cooperation label { margin-top: 9px; }
      .ys .ys-version-cooperation label, .ys .ys-version-cooperation textarea { display: block; }
      .ys .ys-version-cooperation textarea { width: 100%; min-height: 72px; margin-top: 4px; resize: vertical; color: var(--ys-ink); }
      .ys .ys-version-question button, .ys .ys-version-notice button { display: block; margin-top: 9px; }
      .ys .ys-version-aside, .ys .ys-version-notice { padding: 18px 19px; }
      .ys .ys-version-aside dl { margin: 5px 0 10px; }
      .ys .ys-version-aside dl div { padding: 8px 0; border-bottom: 1px solid var(--ys-line); }
      .ys .ys-version-aside dt { color: var(--ys-muted); }
      .ys .ys-version-aside dd { margin: 2px 0 0; overflow-wrap: anywhere; }
      .ys .ys-version-aside .ys-quiet { margin-left: -10px; }
      .ys .ys-version-aside details, .ys .ys-version-rows > li > details, .ys .ys-evidence details { margin-top: 7px; }
      .ys .ys-version-round li { padding: 7px 0; overflow-wrap: anywhere; }
      .ys .ys-version-notice p { margin-top: 5px; }
      .ys .ys-version-archive { margin-bottom: 10px; }
      .ys .ys-version-job {
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;
        margin-bottom: 12px; padding: 12px 15px; color: var(--ys-status-text); background: var(--ys-status-fill);
      }
      .ys .ys-version-job[data-tone] { border-color: var(--ys-status-line, var(--ys-line)); }
      .ys .ys-version-job button:not(.ys-primary) { color: var(--ys-ink); }
      .ys .ys-version-job p, .ys .ys-version-question p { color: var(--ys-ink); }
      .ys .ys-version-job p { white-space: pre-wrap; overflow-wrap: anywhere; }
      .ys .ys-version-footer { display: flex; flex-wrap: wrap; gap: 9px; padding: 17px 0 27px; }
      .ys .ys-version-footer > button.ys-quiet { color: var(--ys-muted); font-weight: 500; font-size: 13px; }
      .ys .ys-welcome + .ys-version-footer { justify-content: center; padding-top: 20px; gap: 6px 12px; }
      .ys .ys-welcome + .ys-version-footer > button.ys-quiet {
        display: inline-flex; align-items: center; justify-content: center; gap: 9px;
        min-height: 34px; padding: 6px 12px; border-radius: 8px;
      }
      .ys .ys-welcome + .ys-version-footer > button:is(:hover, [aria-expanded="true"]) {
        color: var(--ys-accent-text); background: var(--ys-soft);
      }
      .ys .ys-welcome + .ys-version-footer > button::after {
        content: ""; width: 5px; height: 5px; border: solid currentColor; border-width: 0 1.5px 1.5px 0;
        transform: translateY(-2px) rotate(45deg);
      }
      .ys .ys-welcome + .ys-version-footer > button[aria-expanded="true"]::after {
        transform: translateY(1px) rotate(225deg);
      }
      @container (max-width: 360px) {
        .ys .ys-welcome + .ys-version-footer > button.ys-quiet { flex-basis: 100%; }
      }
      .ys .ys-version-footer .ys-card { width: 100%; }
      .ys .ys-version-source { padding: 9px 12px; border-radius: 8px; background: var(--ys-soft); font: inherit; }
      .ys .ys-version-dialog {
        width: min(610px, calc(100% - 32px)); max-height: calc(100% - 36px); padding: 20px;
        border: 1px solid var(--ys-line); border-radius: var(--ys-radius); background: var(--ys-base); color: var(--ys-ink);
      }
      .ys .ys-version-dialog::backdrop { background: #1b263d72; }
      .ys .ys-version-dialog label { display: block; margin-top: 10px; }
      .ys .ys-version-dialog p { margin-top: 5px; }
      .ys .ys-version-dialog :is(input, textarea, select) { display: block; width: 100%; margin-top: 4px; }
      .ys .ys-version-dialog input[type=file]::file-selector-button {
        font: inherit; font-weight: 600; color: var(--ys-ink); background: var(--ys-base);
        border: 1px solid var(--ys-line); border-radius: 8px; padding: 5px 10px; margin-inline-end: 9px; cursor: pointer;
      }
      .ys .ys-version-dialog input[type=file]:enabled:hover::file-selector-button { border-color: var(--ys-accent); }
      .ys .ys-version-dialog textarea { min-height: 145px; resize: vertical; }
      .ys .ys-version-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
      .ys details summary { color: var(--ys-accent-text); cursor: pointer; width: fit-content; font-weight: 500; }
      @container ys-panel (max-width: 670px) {
        .ys .ys-version-wrap { width: calc(100% - 32px); }
        .ys .ys-version-columns { grid-template-columns: minmax(0, 1fr); }
        .ys .ys-stage-nav { margin-bottom: 23px; }
        .ys .ys-version-step { padding: 10px 3px; gap: 6px; }
        .ys .ys-stage-marker { width: 23px; height: 23px; }
        .ys .ys-version-panel-head { flex-wrap: wrap; }
      }
      @container ys-panel (max-width: 470px) {
        .ys .ys-version-wrap { width: calc(100% - 24px); }
        .ys .ys-stage-nav { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .ys .ys-version-step { min-height: 52px; padding-inline: 10px; }
        .ys .ys-version-toolbar { margin-top: 16px; }
      }
      .ys-workspace-dialog {
        width: min(460px, calc(100% - 32px)); max-height: calc(100% - 32px); padding: 0;
        border: 1px solid var(--ys-line); border-radius: var(--ys-radius);
        color: var(--ys-ink); background: var(--ys-base); box-shadow: 0 14px 42px #101e2c30;
      }
      .ys-workspace-dialog .ys-intake { padding: 20px; gap: 16px; }
      .ys-workspace-dialog .ys-intake-actions { justify-content: flex-end; }
      .ys-workspace-dialog .ys-intake-actions > :first-child { margin-inline-end: auto; }
      .ys-stage-chat {
        height: 100%; min-height: 0; min-width: 0; display: grid; grid-template-rows: auto minmax(0, 1fr);
        background: var(--dsw-alias-bg-base, #fff); color: var(--dsw-alias-label-primary, #1b263d);
      }
      .ys-stage-chat-header {
        display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px;
        padding: max(12px, var(--dsh-frame-top-clearance, 0px)) 20px 12px;
        border-bottom: 1px solid var(--ys-line); background: var(--ys-base); color: var(--ys-ink);
      }
      .ys .ys-run-stages, .ys-run-tasks, .ys-run-files { list-style: none; padding: 0; margin: 0; }
      .ys .ys-run-stages, .ys-intake-actions, .ys-run-heading { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
      .ys-approval { display: grid; gap: 8px; padding: 12px; border: 1px solid var(--ys-line); border-radius: 9px; }
      .ys-check { display: flex; align-items: start; gap: 8px; }
      .ys-stage-chat-header h2 { margin: 0; font-size: 16px; font-weight: 680; }
      .ys-stage-chat-header span { font-size: 12px; color: var(--ys-muted); overflow-wrap: anywhere; }
      .ys-stage-chat-header button:hover { background: var(--dsw-alias-bg-hover, #7a89aa1a); }
      .ys-intake, .ys-run { padding: 16px; display: grid; gap: 10px; }
      .ys-intake-field { display: grid; gap: 4px; min-width: 0; }
      .ys-intake-field textarea { width: 100%; resize: vertical; }
      .ys-run-history > summary { padding: 11px 16px; }
      .ys-run-heading { justify-content: space-between; }
      .ys-run-heading h2, .ys-run-copy { overflow-wrap: anywhere; }
      .ys-run-state { color: var(--ys-accent-text); background: var(--ys-tint); border-radius: 6px; padding: 3px 8px; }
      .ys .ys-status:is(.ys-TODO, .ys-IN_PROGRESS, .ys-DONE, .ys-BLOCKED, .ys-REVIEW), .ys .ys-run-state[data-tone] {
        color: var(--ys-status-text); background: var(--ys-status-fill); box-shadow: inset 0 0 0 1px var(--ys-status-line, transparent);
      }
      .ys-run-stages li { color: var(--ys-muted); background: var(--ys-soft); padding: 3px 8px; border-radius: 5px; font-size: 13px; }
      .ys-run-stages li[aria-current="step"] { color: var(--ys-accent-text); background: var(--ys-tint); font-weight: 700; }
      .ys-run-tasks li { display: flex; align-items: start; justify-content: space-between; gap: 8px; padding: 7px 0; border-bottom: 1px solid var(--ys-line); }
      .ys-run-files { display: flex; flex-wrap: wrap; gap: 6px; }
      .ys-run-files li { min-width: 0; max-width: 100%; }
      .ys-run-files button { overflow-wrap: anywhere; text-align: left; }
      .ys-run-copy { white-space: pre-wrap; }
      .ys-result, .ys-history-list { display: grid; gap: 8px; }
      .ys-result { padding: 12px; background: var(--ys-soft); border-radius: 10px; }
      .ys-run-chat { grid-template-rows: auto auto minmax(0, 1fr); }
    `;

    function apply(ctx) {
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
      }, props => h(Panel, { ...props, ctx })));
      ctx.slots.inject('yansu.conversation', () => ctx.slots.register({ name: 'yansu.conversation' }, ConversationContent));
    }
    return { inject: ['slots', 'uiWorkspace', 'workspaces', 'sessions', 'conversation'], apply };
  },
});
