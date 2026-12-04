import { readReceipt, recordReceipt, saveArtifactBytes, text } from './delivery.js';
import { applyLine, designReferences, entryStatusEdit, readEntries } from './markdown.js';
import { digest, ProjectError, replaceDocument } from './workspace.js';

export function requirementState(row, duplicates) {
  if (duplicates.has(row.id)) return 'duplicate';
  const status = row.fields.status ?? '';
  if (/^(?:已废弃|废弃|撤回|DEPRECATED|CANCELLED)$/i.test(status)) return 'retired';
  if (!row.fields.acceptance || !/^(?:APPROVED|CONFIRMED|已确认|已批准)?$/i.test(status)) return 'pending';
  return 'confirmed';
}

export const designRequirements = designReferences;
const approvedStatus = /^(?:APPROVED|已确认|已批准)$/i;

function prdBaseline(project) {
  const source = project.documents.prd;
  const version = project.prdVersions.current;
  if (!source || !version) return null;
  const path = project.paths.prd;
  const hash = digest(source);
  const requirements = [...project.index.prd.index.values()].map(row => ({
    id: row.id, title: row.title, acceptance: row.fields.acceptance ?? '',
    state: requirementState(row, project.index.prd.duplicates),
    riskReview: /^(?:需设计确认|需要复核|高|HIGH|REVIEW_REQUIRED)$/i.test(row.fields.risk ?? ''),
  }));
  const key = digest([path, version, hash]);
  return { path, version, hash, key, requirements };
}

export function designKey(project, row) {
  return digest([project.paths.design, row.id, row.title, row.body, designRequirements(row).map(id => {
    const req = project.index.prd.index.get(id);
    return req ? [id, req.title, req.body] : [id, null];
  })]);
}

export async function inspectApprovals(project) {
  const baseline = prdBaseline(project);
  if (baseline) baseline.approval = await readReceipt(project.root, 'prd-approvals', baseline.key);
  const designs = new Map(await Promise.all([...project.index.design.index.values()].map(async row => {
    const key = designKey(project, row);
    const declared = row.fields.status ?? '';
    const eligible = (approvedStatus.test(declared) || /^DRAFT$/i.test(declared)) && designRequirements(row).length > 0 &&
      !project.index.design.duplicates.has(row.id) && designRequirements(row).every(id => baseline?.requirements.some(
        req => req.id === id && req.state === 'confirmed'));
    const approval = eligible && approvedStatus.test(declared) && baseline?.approval ? await readReceipt(project.root, 'design-approvals', key) : null;
    return [row.id, { id: row.id, title: row.title, key, eligible, approval }];
  })));
  if (baseline) {
    const approved = [...project.index.design.index.values()].filter(row => designs.get(row.id)?.approval);
    const risk = baseline.requirements.filter(row => row.state === 'confirmed' && row.riskReview);
    baseline.riskApprovals = risk.map(requirement => ({
      req: requirement.id,
      designs: approved.filter(row => designRequirements(row).includes(requirement.id))
        .map(row => ({ id: row.id, key: designs.get(row.id).key })),
    }));
    baseline.riskMissing = baseline.riskApprovals.filter(row => !row.designs.length).map(row => row.req);
  }
  return { baseline, designs };
}

export async function confirmApproval(project, { kind, key, designId, actor }) {
  const name = text(actor, 80, '确认人');
  const { baseline, designs } = project.approvals;
  if (kind === 'prd') {
    if (!baseline || baseline.key !== key) throw new ProjectError('PRD 已变化，请刷新并审阅当前版本。', 409);
    if (!baseline.requirements.some(row => row.state === 'confirmed') ||
        baseline.requirements.some(row => row.state === 'duplicate')) {
      throw new ProjectError('请先整理稳定的 REQ ID 和验收标准，并解决重复 ID。', 409);
    }
    const snapshot = await saveArtifactBytes(project.root, baseline.path, Buffer.from(project.documents.prd, 'utf8'));
    return recordReceipt(project.root, 'prd-approvals', key, {
      actor: name, at: new Date().toISOString(), path: baseline.path, version: baseline.version, hash: baseline.hash, snapshot,
    });
  }
  if (kind !== 'design') throw new ProjectError('未知的确认类型。');
  const design = designs.get(designId);
  if (!design || design.key !== key || !design.eligible || !baseline?.approval) {
    throw new ProjectError('设计尚未就绪或需求已变化。请重新审阅 PRD 与设计。', 409);
  }
  const row = project.index.design.index.get(designId);
  const doc = project.documents.design;
  const isDraft = /^DRAFT$/i.test(row.fields.status);
  const edit = isDraft ? entryStatusEdit(doc, row, row.fields.status, 'APPROVED') : null;
  if (isDraft && !edit) throw new ProjectError('无法定位设计状态，请刷新设计文档。', 409);
  const updated = edit ? applyLine(doc, edit) : doc;
  const approved = edit ? readEntries('design', updated).find(candidate => candidate.id === designId) : row;
  const receipt = await recordReceipt(project.root, 'design-approvals', designKey(project, approved), {
    actor: name, at: new Date().toISOString(), designId, baseline: baseline.key,
  });
  if (edit) await replaceDocument(project.root, project.paths.design, doc, updated);
  return receipt;
}

export function formalBaseline(project) {
  const baseline = project.approvals.baseline;
  if (!baseline?.approval) throw new ProjectError('请先在需求接入确认当前 PRD。', 409);
  if (baseline.requirements.some(row => row.state !== 'confirmed' && row.state !== 'retired')) {
    throw new ProjectError('当前 PRD 仍有待确认需求。请处理后再一键交付。', 409);
  }
  if (baseline.riskMissing.length) {
    throw new ProjectError('请先确认高风险需求的技术设计：' + baseline.riskMissing.join('、'), 409);
  }
  return baseline;
}
