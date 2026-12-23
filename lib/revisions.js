import { readEntries } from './markdown.js';
import { ProjectError } from './workspace.js';

const clean = value => (value ?? '').replace(/\s+/g, ' ').trim();

export function contextForAnalysis(previous = []) {
  return JSON.stringify(previous.map(({ id, title, criterion, status, exclusion, resolvedQuestion }) =>
    ({ id, title, criterion, status, exclusion, resolvedQuestion })));
}

export function changes(rows, previous = [], source) {
  const originals = readEntries('prd', source);
  const old = new Map(previous.map(item => [item.id, item]));
  const found = new Set(rows.map(item => item.id));
  const output = rows.map(row => {
    const prev = old.get(row.id);
    const { unchanged, ...next } = row;
    if (!prev) return { ...next, change: 'added', origin: 'ai' };
    const sameExcerpt = prev.excerpt && clean(prev.excerpt) === clean(row.excerpt);
    const sameTitle = clean(prev.title) === clean(row.title);
    const repeated = row.question && row.question === (prev.resolvedQuestion || prev.question);
    const sameRule = row.criterion && clean(row.criterion) === clean(prev.criterion);
    // A prior decision survives rewording only with matching source and no reported conflict.
    if (sameTitle && sameExcerpt && unchanged !== false &&
        (sameRule && !row.question || repeated && !row.criterion)) {
      if (prev.status === 'confirmed' || prev.exclusion) {
        return { ...prev, change: prev.exclusion ? 'excluded' : 'retained', previousCriterion: prev.criterion };
      }
    }
    const modified = { ...next, change: 'modified', previousCriterion: prev.criterion, origin: 'ai' };
    if (prev.exclusion || prev.origin === 'user' || prev.resolvedQuestion || !sameTitle) {
      modified.status = 'pending';
      modified.question ||= prev.exclusion ? '上次已排除，这次需要纳入吗？' : '与上版决定不同，请确认新的验收条件。';
      modified.suggestion ||= modified.criterion;
      modified.previousExclusion = prev.exclusion;
    }
    return modified;
  });
  for (const prev of previous) {
    if (found.has(prev.id)) continue;
    found.add(prev.id);
    if (prev.status === 'retired' && (!originals.some(entry => entry.id === prev.id) || prev.excerpt && clean(source).includes(clean(prev.excerpt)))) {
      output.push({ ...prev, change: 'excluded' });
    } else {
      output.push({ ...prev, status: 'pending', change: 'missing', previousCriterion: prev.criterion,
        previousExclusion: prev.exclusion, exclusion: undefined, excerpt: undefined,
        question: '本次未识别到上版条目，请决定保留、修订或排除。', suggestion: prev.criterion });
    }
  }
  for (const entry of originals) {
    if (found.has(entry.id) || /撤回|废弃|DEPRECATED|CANCELLED/i.test(entry.fields.status ?? '')) continue;
    found.add(entry.id);
    output.push({ id: entry.id, title: entry.title, description: entry.body, status: 'pending',
      question: '原文中的编号未被分析覆盖，请补充条件或排除。', change: 'missing', criterion: '' });
  }
  if (output.length > 100) throw new ProjectError('包含待核对条目后超过 100 条，请分版交付。', 400);
  return output;
}

export function decision(row, criterion) {
  Object.assign(row, { criterion, status: 'confirmed', origin: 'user',
    resolvedQuestion: row.question || row.resolvedQuestion, question: '', exclusion: undefined,
    change: row.previousCriterion ? (criterion === row.previousCriterion ? 'retained' : 'modified') : 'added' });
}
