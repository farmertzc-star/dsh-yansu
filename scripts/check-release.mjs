import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
assert.ok(pkg.engines.dsh, '需要声明 Harness 兼容范围。');
assert.equal(pkg.peerDependencies['@deepseek-ai/dsh-tools'], pkg.engines.dsh, 'dsh-tools 与 Harness 兼容范围应一致。');
const readme = await readFile('README.md', 'utf8');
const versions = [...readme.matchAll(/\bdsh-yansu@(\d+\.\d+\.\d+(?:[-.][a-z0-9.-]+)?)/gi)].map(match => match[1]);
const tarballs = [...readme.matchAll(/dsh-yansu-(\d+\.\d+\.\d+(?:[-.][a-z0-9.-]+)?)\.tgz/gi)].map(match => match[1]);
assert.ok(tarballs.length > 0 && tarballs.every(version => version === pkg.version), '本地安装包版本不一致。');
assert.ok(versions.length > 0 && versions.every(version => version === pkg.version), 'README 安装版本应与 package.json 一致。');
const shots = [...readme.matchAll(/!\[[^\]]+\]\((docs\/images\/workflow\/[^)\s]+\.png)\)/g)].map(match => match[1]);
assert.ok(shots.length >= 6, 'README 需要完整的实际工作流截图。');
assert.ok(pkg.files.includes('docs/images/workflow'), 'npm 安装包需包含 README 截图。');
await Promise.all(shots.map(async path => {
  const image = await readFile(path);
  assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', path + ' 应为 PNG。');
}));
if (process.argv[2]) {
  const base = process.argv[2];
  const oldVersion = JSON.parse(execFileSync('git', ['show', base + ':package.json'], { encoding: 'utf8' })).version;
  if (oldVersion !== pkg.version) {
    const changed = new Set(execFileSync('git', ['diff', '--name-only', base], { encoding: 'utf8' }).trim().split('\n'));
    const oldFiles = new Set(execFileSync('git', ['ls-tree', '-r', '--name-only', base, 'docs/images/workflow'], { encoding: 'utf8' }).trim().split('\n'));
    assert.ok(changed.has('README.md') && shots.every(path => changed.has(path) || !oldFiles.has(path)), '提升版本时请同步更新 README 并更换其中的运行截图。');
  }
}
console.log('README、版本与 ' + shots.length + ' 张截图已核对。');
