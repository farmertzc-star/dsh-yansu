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
      if (!response.ok || !data) throw new Error(data?.error ?? `研序接口不可用（${response.status}）`);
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
      h('h2', null, '快速实现'),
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
      const tone = { done: 'success', running: 'active', dispatching: 'active', waiting: 'neutral' }[run.status];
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

    const stageNames = ['需求接入', '架构设计', '任务编排', '开发与验收'];
    const prdLabels = { raw: ['待分析', 'neutral'], analyzing: ['分析中', 'active'], empty: ['无可交付需求', 'neutral'],
      pending: ['待确认', 'pending'], ready: ['就绪', 'success'] };
    const stageDescriptions = [
      '整理需求与验收标准，把需要决策的问题留给你。',
      '把已确认需求落实到技术方案，并确认交付边界。',
      '检查任务能否按依赖执行，以及每项任务对应的需求。',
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

    function recommendedStage(version) {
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
        version.design?.state === 'approved' ? ['已完成', 'success']
          : job?.phase === 'design' ? current
          : version.design ? ['待确认', 'pending'] : version.status === 'ready' && !version.readOnly ? ['可开始', 'neutral'] : waiting,
        version.tasks ? ['已完成', 'success'] : job?.phase === 'plan' ? current
          : version.design?.state === 'approved' && !version.readOnly ? ['可开始', 'neutral'] : waiting,
        delivered(version) ? ['已完成', 'success'] : job && phaseStage[job.phase] === 3 ? current
          : version.tasks && !version.readOnly ? ['可开始', 'neutral'] : waiting,
      ];
    }

    function Badge({ status }) {
      return h('span', { className: 'ys-version-badge', 'data-tone': status[1] }, status[0]);
    }

    function StageNav({ version, stage, choose }) {
      return h('nav', { className: 'ys-stage-nav', 'aria-label': '交付阶段' },
        versionStages(version).map(([status, tone], index) =>
          button(h(Fragment, null,
            h('span', { className: 'ys-stage-marker', 'data-tone': tone, 'aria-hidden': true },
              tone === 'success' ? '✓' : String(index + 1).padStart(2, '0')),
            h('span', null, h('strong', null, stageNames[index]), h('small', { 'data-tone': tone }, status))),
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
      const canDecide = !version.readOnly && !version.job;
      const eligible = canDecide ? pending.filter(row => row.suggestion).map(row => row.id) : [];
      const checked = eligible.filter(id => selected.includes(id));
      const allChecked = eligible.length > 0 && checked.length === eligible.length;
      const disabled = busy || locked;
      const actions = (eligible.length > 0 || pending.length > 0 && settled.length > 0) && h('div', { className: 'ys-actions ys-version-list-actions' },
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
            displayRows.map(row => h(VersionRow, { key: row.id, id: row.id, title: row.title,
              status: row.status === 'confirmed' ? ['已明确', 'success'] : row.status === 'retired' ? [row.exclusion ? '已排除' : '已撤回', 'neutral'] : ['待确认', 'pending'] },
            row.description && h('p', { className: 'ys-version-copy ys-muted' }, row.description.split('\n')
              .filter(line => !/^\s*[-*+]?\s*(?:\*\*)?(?:状态|验收标准|status|acceptance|criteria)\s*[:：]/i.test(line)).join('\n')),
            row.status !== 'pending' && row.criterion && h('details', null, h('summary', null, '验收标准'),
              h('p', { className: 'ys-version-copy' }, row.criterion)),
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
                button('不确认此项', { disabled, onClick: () => show({ kind: 'exclude', row }) }))))))
          : h(VersionNotice, { title: version.status === 'empty' ? '没有可交付需求' : '已接入 PRD',
            copy: version.status === 'empty' ? '可更新 PRD，补充本版需要实现的行为或验收条件。'
              : '分析结果就绪后，可在这里查看具体需求和待决问题。' }),
        h(VersionAside, { title: '版本资料', fields: [
          ['PRD', `${version.id} · ${version.title}`], ['来源', version.sourceName],
          ['版本范围', version.readOnly ? '历史版本 · 只读' : '当前版本'],
        ] }, button('查看原始 PRD ↗', { className: 'ys-quiet', onClick: () => show({ kind: 'source' }) })));
    }

    function DesignStage({ version, busy, locked, edit, choose }) {
      if (version.status !== 'ready') return h(VersionNotice, { title: '等待需求就绪', copy: '整理并确认本版需求后即可开始设计。' },
        button('回到需求接入', { onClick: () => choose(0) }));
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
          primary('确认技术方案', { disabled: busy || locked, onClick: () => edit('approve') }),
          button('重新生成', { disabled: busy || locked, onClick: () => edit('design') }))));
    }

    function PlanningStage({ version, busy, locked, edit, choose }) {
      if (version.design?.state !== 'approved') return h(VersionNotice, { title: '等待设计确认', copy: '确认本版技术方案后可以生成任务清单。' },
        button('回到架构设计', { onClick: () => choose(1) }));
      if (!version.tasks) return h(VersionNotice, { title: '本版尚无任务',
        copy: version.readOnly ? '该版本没有可证实的任务编排记录。' : '研序会把方案拆为任务，并将任务关联到验收标准。' },
        !version.readOnly && !version.job && primary('生成任务清单', { disabled: busy || locked, onClick: () => edit('plan') }));
      return h('div', { className: 'ys-version-columns' },
        h(VersionList, { title: '任务清单', meta: `${version.tasks.length} 项任务` },
          version.tasks.map(task => h(VersionRow, { key: task.id, id: `${taskLabel(task.id)} · ${task.requirements.join('、')}`, title: task.title },
            h('p', { className: 'ys-version-copy' }, task.acceptance),
            h('p', { className: 'ys-muted' }, task.dependencies.length ? `依赖 ${task.dependencies.map(taskLabel).join('、')}` : '无前置任务')))),
        h(VersionAside, { title: '编排结果', fields: [
          ['需求覆盖', `${new Set(version.tasks.flatMap(task => task.requirements)).size} 条`],
          ['执行顺序', '先执行前置任务，再推进依赖任务'],
        ] }));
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

    function ExecutionStage({ version, busy, locked, edit, openSession, choose }) {
      if (!version.tasks) return h(VersionNotice, { title: '等待任务编排', copy: '生成任务清单后即可开始开发。' },
        button('回到任务编排', { onClick: () => choose(2) }));
      const latest = lastResult(version);
      const requirements = requirementRows(version).filter(row => row.status === 'confirmed');
      const complete = version.tasks.filter(task => task.status === 'DONE').length;
      const passed = requirements.filter(row => latest?.checks.some(check => check.requirement === row.id && check.result === 'PASS')).length;
      const checks = { PASS: ['已通过', 'success'], FAIL: ['未通过', 'danger'], UNVERIFIED: ['未验证', 'danger'] };
      return h('div', { className: 'ys-version-columns' },
        h(VersionList, { title: 'PRD 验收清单', meta: latest ? `${passed}/${requirements.length} 项通过` : `${requirements.length} 项验收` },
          requirements.map(row => {
            const related = version.tasks.filter(task => task.requirements.includes(row.id));
            const check = latest?.checks.find(item => item.requirement === row.id);
            const requests = version.inputRequests?.filter(request => request.requirement === row.id) ?? [];
            const status = requests.some(request => !request.response) ? ['等待用户配合', 'pending']
              : runningJob(version.job) && version.job.phase === 'verify' ? ['验收中', 'active']
                : check ? checks[check.result]
                  : related.length > 0 && related.every(task => task.status === 'DONE') ? ['已实现', 'success']
                    : related.some(task => task.status === 'IN_PROGRESS') ? ['实现中', 'active'] : ['待开发', 'neutral'];
            return h(VersionRow, { key: row.id,
              id: [row.id, ...related.map(task => taskLabel(task.id))].join(' · '), title: row.title, status },
            h('p', { className: 'ys-version-copy' }, row.criterion),
            requests.map(request => h(CooperationRequest, { key: request.id, request, edit,
              disabled: busy || locked, readOnly: version.readOnly })),
            check && h('details', { open: check.result !== 'PASS' }, h('summary', null, '验收证据'),
              h('p', { className: 'ys-version-copy' }, check.actual),
              check.command && h('p', { className: 'ys-version-copy' }, check.command.command + ' · 退出码 ' + check.command.exitCode),
              h('pre', { className: 'ys-version-source' }, check.evidence)));
          })),
        h(VersionAside, { title: '运行记录', fields: [
          ['验收依据', `${version.id} · ${version.title}`],
          ['任务进度', `${complete}/${version.tasks.length} 项已实现`],
          ['交付状态', delivered(version) ? '已通过 · 自动结项'
            : version.job ? versionStages(version)[3][0] : '待开始'],
        ] },
        version.rounds.map((round, index) => h('details', { key: index },
          h('summary', null, `第 ${index + 1} 轮验收`),
          h('ul', { className: 'ys-version-round' }, round.checks.map(check => h('li', { key: check.requirement },
            h('strong', null, `${check.requirement} · ${checks[check.result][0]}`),
            h('p', { className: 'ys-version-copy' }, check.actual), h('p', { className: 'ys-version-copy ys-muted' }, check.evidence)))),
          button('查看验收会话', { disabled: busy, onClick: () => openSession(round.sessionId) })))));
    }

    function VersionPage({ version, stage, busy, locked, edit, show, openSession, choose }) {
      let next;
      if (stage === 1 && version?.design?.state === 'approved') next = primary('任务编排 →', { onClick: () => choose(2) });
      if (stage === 2 && version?.tasks) next = primary('开发与验收 →', { onClick: () => choose(3) });
      if (stage === 3 && version?.tasks && !version.readOnly && !version.job && !version.rounds.length) {
        next = primary('开始开发', { disabled: busy || locked, onClick: () => edit('develop') });
      }
      const Component = [RequirementStage, DesignStage, PlanningStage, ExecutionStage][stage];
      return h('section', { 'aria-labelledby': 'ys-version-heading' },
        h('div', { className: 'ys-version-heading' }, h('div', null,
          h('h1', { id: 'ys-version-heading' }, stageNames[stage]),
          h('p', { className: 'ys-muted' }, stageDescriptions[stage])), next),
        version ? h(Fragment, null,
          version.readOnly && h('div', { className: 'ys-version-archive ys-actions' },
            h('span', { className: 'ys-muted' }, version.canActivate ? '正在查看历史版本' : '正在查看历史版本，当前运行结束后可切换'),
            version.canActivate && primary('继续此版本', { disabled: busy || locked, onClick: () => show({ kind: 'activate' }) })),
          h(JobCard, { version, stage, busy, locked, show, openSession }),
          h(Component, { key: version.id, version, busy, locked, edit, show, openSession, choose }))
          : h(VersionNotice, { title: '这个工作区还没有 PRD', copy: '上传 Markdown 或纯文本，也可以粘贴需求说明。' }));
    }

    function VersionDialog({ modal, version, busy, error, close, edit, getDeliveredFile, saveManifest }) {
      const updating = modal.kind === 'update';
      const importing = updating || modal.kind === 'create';
      const [title, setTitle] = useState(updating ? version.title : '');
      const [source, setSource] = useState(updating ? version.source : '');
      const [sourceName, setSourceName] = useState('');
      const [criterion, setCriterion] = useState(modal.row?.suggestion || modal.row?.criterion || '');
      const [reason, setReason] = useState('misparsed');
      const [note, setNote] = useState('');
      const [fileError, setFileError] = useState('');
      const [reading, setReading] = useState(false);
      const element = useRef(null);
      const upload = useRef(0);
      useEffect(() => { element.current?.showModal(); return () => { upload.current++; }; }, []);
      const labels = { manifest: '历史交付清单', update: '更新 PRD', create: '新增 PRD', confirm: '确认需求',
        source: '原始 PRD', retry: '继续执行', exclude: '不确认此项', activate: '继续此版本', delete: '删除版本', organize: '重新分析 PRD' };
      const valid = importing ? title.trim() && source.trim() : modal.kind !== 'confirm' || criterion.trim();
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
        if (importing) edit(modal.kind, { ...target, title, source, sourceName });
        else if (modal.kind === 'confirm') edit('confirm', { ...target, requirement: modal.row.id, criterion });
        else if (modal.kind === 'exclude') edit('exclude', { ...target, requirement: modal.row.id, reason, note });
        else edit(modal.kind, { ...target, note });
      }
      return h('dialog', { ref: element, className: 'ys-version-dialog', 'aria-labelledby': 'ys-dialog-title',
        onCancel: event => { event.preventDefault(); if (!busy) close(); } },
      h('form', { onSubmit: submit }, h('h2', { id: 'ys-dialog-title' }, labels[modal.kind]),
        importing && h(Fragment, null,
          h('p', { className: 'ys-muted' }, updating ? `保存完整修订稿后会分析新版本，${version.id} 的进度会保留。` : '上传或粘贴需求正文。保存后，研序会分析可交付需求和待确认事项。'),
          h('label', null, '版本名称', h('input', { value: title, maxLength: 120, required: true, disabled: busy,
            onChange: event => setTitle(event.target.value) })),
          h('label', null, '上传 PRD（.md 或 .txt）', h('input', { type: 'file', accept: '.md,.txt', disabled: busy, onChange: readFile })),
          h('label', null, 'PRD 正文', h('textarea', { value: source, maxLength: 38000, required: true, disabled: busy,
            placeholder: '粘贴完整 PRD，包含本版范围、预期行为和已知验收标准。',
            onChange: event => setSource(event.target.value) }))),
        modal.kind === 'confirm' && h(Fragment, null, h('p', null, `${modal.row.id} · ${modal.row.title}`),
          h('p', { className: 'ys-muted' }, modal.row.question),
          h('label', null, '确认后的行为与验收标准', h('textarea', { value: criterion, maxLength: 4000, required: true, disabled: busy,
            onChange: event => setCriterion(event.target.value) }))),
        modal.kind === 'exclude' && h(Fragment, null, h('p', null, `${modal.row.id} · ${modal.row.title}`),
          h('label', null, '原因', h('select', { value: reason, disabled: busy, onChange: event => setReason(event.target.value) },
            Object.entries(exclusionLabels).map(([value, label]) => h('option', { key: value, value }, label)))),
          h('label', null, '说明（选填）', h('textarea', { value: note, maxLength: 2500, disabled: busy,
            onChange: event => setNote(event.target.value) }))),
        modal.kind === 'activate' && h('p', null, `将 ${version.id} · ${version.title} 设为当前执行版本。切换后可从该版本保存的阶段继续。`),
        modal.kind === 'delete' && h(Fragment, null,
          h('p', null, `${version.id} · ${version.title}`),
          h('p', null, '删除此版本在研序内保存的 PRD 快照、需求、设计、任务和验收记录。工作区文件与 Harness 会话会保留。')),
        modal.kind === 'organize' && h('p', null, '分析完成后，将重新生成需求条目和待决问题，并清除该版本的未确认设计草稿。'),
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
          try {
            const data = await api({ action: 'versionDelivery', workspace, version: selection || undefined }, ctrl.signal);
            if (!ctrl.signal.aborted && sequence === reportRefresh.current && !editAction.current) {
              setReport(data);
              setLoadError('');
            }
          } catch (failure) {
            if (!ctrl.signal.aborted && sequence === reportRefresh.current) setLoadError(failure.message);
          } finally {
            if (!ctrl.signal.aborted) timer = setTimeout(refresh, 1600);
          }
        }
        refresh();
        return () => { ctrl.abort(); clearTimeout(timer); reportRefresh.current++; };
      }, [workspace, selection]);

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
            if (!ctrl.signal.aborted) timer = setTimeout(refresh, 4000);
          }
        }
        refresh();
        return () => { ctrl.abort(); clearTimeout(timer); runRefresh.current++; };
      }, [workspace]);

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
          const data = await api({ action: 'deliveryEdit', workspace }, ctrl.signal, {
            action, revision: report.revision, version: version?.id, ...fields,
          });
          if (ctrl.signal.aborted) return;
          reportRefresh.current++;
          setReport(data);
          setModal(null);
          if (['create', 'update', 'activate', 'delete'].includes(action)) setSelection('');
          if (['activate', 'delete'].includes(action)) setSelectedStage(null);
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
            const result = await api({ action: 'runStart', workspace }, signal, {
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

      function showManifest(key) {
        changeRun(async signal => {
          const manifest = await api({ action: 'delivery', workspace, key }, signal);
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

      const [legacyManifests, setLegacyManifests] = useState([]);
      useEffect(() => {
        if (!workspace || !intakeOpen) return;
        const ctrl = new AbortController();
        api({ action: 'deliveryHistory', workspace }, ctrl.signal).then(rows => {
          if (!ctrl.signal.aborted) setLegacyManifests(rows);
        }).catch(failure => { if (!ctrl.signal.aborted) setRunError(failure.message); });
        return () => ctrl.abort();
      }, [workspace, intakeOpen, runs?.find(row => row.status === 'done')?.id]);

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
            h('section', { className: 'ys-version-toolbar', 'aria-label': 'PRD 版本管理' },
              h('div', { className: 'ys-actions' },
                h('label', { className: 'ys-field' }, h('span', null, 'PRD 版本'), h('select', {
                  value: version?.id ?? '', disabled: busy || !version, onChange: event => {
                    setSelection(event.target.value === report.current ? '' : event.target.value);
                    setSelectedStage(null);
                    setReport(null);
                  },
                }, report.versions.length ? report.versions.map(item => h('option', { key: item.id, value: item.id },
                  `${item.id} · ${item.title}${item.id === report.current ? '' : '（历史）'}`)) : h('option', { value: '' }, '暂无版本'))),
                version && h('span', { 'aria-live': 'polite' }, h(Badge, { status: prdLabels[version.status] }))),
              h('div', { className: 'ys-actions' },
                button('＋ 新增 PRD', { disabled: busy || locked || running, onClick: () => show({ kind: 'create' }) }),
                button('更新 PRD', { disabled: busy || locked || !version || running || archive, onClick: () => show({ kind: 'update' }) }),
                version?.canAnalyze && !archive && (version.status === 'raw' ? primary : button)(
                  version.status === 'raw' ? '分析 PRD' : '重新分析 PRD', { disabled: busy || locked,
                    onClick: () => version.status === 'raw' ? edit('organize') : show({ kind: 'organize' }),
                  }),
                version && button('删除版本', { disabled: busy || runningJob(version.job), onClick: () => show({ kind: 'delete' }) }),
                stage === 0 && version?.status === 'ready' && primary('架构设计 →', { onClick: () => setSelectedStage(1) }))),
            h(StageNav, { version, stage, choose: setSelectedStage }),
            h(VersionPage, { version, stage, busy, locked, edit, show, openSession, choose: setSelectedStage }),
            h('footer', { className: 'ys-version-footer' },
              button(intakeOpen ? '收起快速实现与旧版记录' : '快速实现与旧版记录', { className: 'ys-quiet', 'aria-expanded': intakeOpen,
                onClick: () => setIntakeOpen(value => !value) }),
              intakeOpen && h(Fragment, null,
                !locked && !running && h(Intake, { busy, start: (_, intake) => startRun('quick', intake) }),
                runs?.map(run => h(RunCard, { key: run.id, ...runCardProps, run })),
                legacyManifests.length > 0 && h(VersionList, { title: '旧版交付清单' },
                  legacyManifests.map(item => h(VersionRow, { key: item.key, id: item.prd ?? '快速实现', title: item.title },
                    button('查看交付清单', { disabled: busy, onClick: () => showManifest(item.key) }))))))),
          modal && h(VersionDialog, { key: modal.kind, modal, version: modal.version, busy, error, close: () => show(null), edit, getDeliveredFile, saveManifest })));
    }

    const css = `
      .ys, .ys-stage-chat-header {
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
      .ys button, .ys-stage-chat-header button, .ys input:not([type=checkbox], [type=radio]), .ys select, .ys textarea {
        min-width: 0;
        font: inherit;
        color: inherit;
        border: 1px solid var(--ys-line);
        border-radius: 8px;
        background: var(--ys-base);
        padding: 7px 11px;
      }
      .ys button, .ys-stage-chat-header button, .ys select, .ys input:not([type=checkbox], [type=radio]) { min-height: 38px; }
      .ys button, .ys-stage-chat-header button { cursor: pointer; font-weight: 600; }
      .ys button:disabled, .ys-stage-chat-header button:disabled { opacity: .6; cursor: default; }
      .ys button:hover:enabled, .ys-stage-chat-header button:hover:enabled { border-color: var(--ys-accent); }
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
      .ys .ys-version-toolbar button:not(.ys-primary):enabled, .ys .ys-version-notice button:not(.ys-primary):enabled {
        color: var(--ys-accent-text);
      }
      .ys .ys-version-toolbar select { max-width: min(300px, 56cqi); }
      .ys .ys-version-toolbar button, .ys .ys-version-toolbar select { min-height: 42px; }
      .ys .ys-stage-nav { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 17px 0 33px; }
      .ys .ys-version-step {
        display: flex; align-items: center; gap: 9px; min-height: 68px; padding: 9px 12px;
        text-align: left; border-radius: 11px; background: var(--ys-base);
      }
      .ys .ys-version-step:hover { background: var(--ys-soft); }
      .ys .ys-version-step[aria-current=step] {
        background: var(--ys-status-fill); border-color: #3B82F6; box-shadow: inset 0 -2px #3B82F6;
      }
      .ys .ys-version-step strong, .ys .ys-version-step small { display: block; }
      .ys .ys-stage-marker {
        display: grid; place-items: center; width: 31px; height: 31px; border-radius: 50%; flex: none;
        font: 700 12px/1 ui-monospace, monospace;
      }
      .ys [data-tone=neutral], .ys [data-tone=pending], .ys .ys-TODO {
        --ys-status-text: #4B5563; --ys-status-fill: #F3F4F6; --ys-status-line: #E5E7EB; --ys-status-icon: #6B7280;
      }
      .ys [data-tone=active], .ys .ys-IN_PROGRESS {
        --ys-status-text: #1D4ED8; --ys-status-fill: #EFF6FF; --ys-status-line: #BFDBFE; --ys-status-icon: #2563EB;
      }
      .ys [data-tone=success], .ys .ys-DONE {
        --ys-status-text: #15803D; --ys-status-fill: #F0FDF4; --ys-status-line: #DCFCE7; --ys-status-icon: #16A34A;
      }
      .ys [data-tone=danger] { --ys-status-text: var(--ys-danger); --ys-status-fill: color-mix(in srgb, var(--ys-danger) 10%, var(--ys-base)); }
      .ys .ys-version-step small { color: var(--ys-status-text); margin-top: 2px; }
      @media (prefers-color-scheme: dark) {
        .ys .ys-version-step[aria-current=step]:not([data-tone=danger]) strong { color: #111827; }
        .ys .ys-version-step:not([aria-current=step]) small:is([data-tone=pending], [data-tone=neutral]) { color: #D1D5DB; }
        .ys .ys-version-step:not([aria-current=step]) small[data-tone=active] { color: #93C5FD; }
        .ys .ys-version-step:not([aria-current=step]) small[data-tone=success] { color: #86EFAC; }
      }
      .ys .ys-stage-marker, .ys .ys-version-badge {
        color: var(--ys-status-text); background: var(--ys-status-fill);
        box-shadow: inset 0 0 0 1px var(--ys-status-line, transparent);
      }
      .ys .ys-stage-marker { color: var(--ys-status-icon, var(--ys-status-text)); }
      .ys .ys-version-badge {
        display: inline-flex; flex: none; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 20px;
        font-size: 12px; font-weight: 700; white-space: nowrap;
      }
      .ys .ys-version-badge::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--ys-status-icon, currentColor); }
      .ys .ys-version-heading {
        display: flex; align-items: end; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-bottom: 19px;
      }
      .ys .ys-version-heading h1 { font-size: clamp(27px, 4.2cqi, 36px); letter-spacing: -.04em; }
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
      .ys .ys-version-aside details, .ys .ys-version-rows details { margin-top: 7px; }
      .ys .ys-version-round li { padding: 7px 0; overflow-wrap: anywhere; }
      .ys .ys-version-notice p { margin-top: 5px; }
      .ys .ys-version-archive { margin-bottom: 10px; }
      .ys .ys-version-job {
        display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;
        margin-bottom: 12px; padding: 12px 15px; color: var(--ys-status-text); background: var(--ys-status-fill);
      }
      .ys .ys-version-job[data-tone] { border-color: var(--ys-status-line, var(--ys-line)); }
      @media (prefers-color-scheme: dark) {
        .ys .ys-version-job button:not(.ys-primary) { color: var(--ys-ink); }
      }
      .ys .ys-version-job p { white-space: pre-wrap; overflow-wrap: anywhere; }
      .ys .ys-version-footer { display: grid; justify-items: start; gap: 9px; padding: 17px 0 27px; }
      .ys .ys-version-footer .ys-card { width: 100%; }
      .ys .ys-version-source { padding: 9px 12px; border-radius: 8px; background: var(--ys-soft); font: inherit; }
      .ys .ys-version-dialog {
        width: min(540px, calc(100% - 36px)); max-height: calc(100% - 36px); padding: 20px;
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
      .ys .ys-version-dialog textarea { min-height: 110px; resize: vertical; }
      .ys .ys-version-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
      .ys details summary { color: var(--ys-accent-text); cursor: pointer; width: fit-content; font-weight: 650; }
      @container ys-panel (max-width: 670px) {
        .ys .ys-version-wrap { width: calc(100% - 32px); }
        .ys .ys-version-columns { grid-template-columns: minmax(0, 1fr); }
        .ys .ys-stage-nav { margin-bottom: 23px; }
        .ys .ys-version-step { padding: 7px; gap: 5px; }
        .ys .ys-stage-marker { width: 25px; height: 25px; }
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
        border-bottom: 1px solid var(--dsw-alias-line-normal, #dbe5fa);
      }
      .ys .ys-run-stages, .ys-run-tasks, .ys-run-files { list-style: none; padding: 0; margin: 0; }
      .ys .ys-run-stages, .ys-intake-actions, .ys-run-heading { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
      .ys-approval { display: grid; gap: 8px; padding: 12px; border: 1px solid var(--ys-line); border-radius: 9px; }
      .ys-check { display: flex; align-items: start; gap: 8px; }
      .ys-stage-chat-header h2 { margin: 0; font-size: 16px; font-weight: 680; }
      .ys-stage-chat-header span { font-size: 12px; color: var(--dsw-alias-label-secondary, #52617b); overflow-wrap: anywhere; }
      .ys-stage-chat-header button:hover { background: var(--dsw-alias-bg-hover, #7a89aa1a); }
      .ys-intake, .ys-run { padding: 16px; display: grid; gap: 10px; }
      .ys-intake-field { display: grid; gap: 4px; min-width: 0; }
      .ys-intake-field textarea { width: 100%; resize: vertical; }
      .ys-run-history > summary { padding: 11px 16px; }
      .ys-run-heading { justify-content: space-between; }
      .ys-run-heading h2, .ys-run-copy { overflow-wrap: anywhere; }
      .ys-run-state { color: var(--ys-accent-text); background: var(--ys-tint); border-radius: 6px; padding: 3px 8px; }
      .ys .ys-status:is(.ys-TODO, .ys-IN_PROGRESS, .ys-DONE), .ys .ys-run-state[data-tone] {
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
