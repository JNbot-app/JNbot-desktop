#!/usr/bin/env node
// Fast checks: tsgo (native TypeScript, incremental) on every project in parallel + oxlint.
// By default only problems in files changed vs HEAD (incl. untracked) are listed;
// problems elsewhere are only counted. `--all` lists everything.
// Flags: --types (types only), --lint (lint only), --all.
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = new Set(process.argv.slice(2));
const all = args.has('--all');
const runTypes = !args.has('--lint') || args.has('--types');
const runLint = !args.has('--types') || args.has('--lint');
const projects = ['src/main/tsconfig.json', 'src/renderer/tsconfig.json', 'tsconfig.tools.json'];

// Call the native binary directly: the npm `tsgo` launcher needs Node 20+.
const require = createRequire(import.meta.url);
const tsgo = path.join(path.dirname(require.resolve(`@typescript/native-preview-${process.platform}-${process.arch}/package.json`)), 'lib', process.platform === 'win32' ? 'tsgo.exe' : 'tsgo');
const oxlint = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'oxlint.cmd' : 'oxlint');

const run = (cmd, cmdArgs) => new Promise((resolve) => {
  let out = '';
  const child = spawn(cmd, cmdArgs, { cwd: root });
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('close', (code) => resolve({ out, code }));
});

const changed = all ? null : new Set(
  execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(Boolean).map((l) => l.slice(3).split(' -> ').pop().replace(/^"|"$/g, '')),
);
const relevant = (file) => !changed || !file || changed.has(file);

let shown = 0;
let hidden = 0;
const report = (label, problems) => {
  const keep = problems.filter((p) => relevant(p.file));
  hidden += problems.length - keep.length;
  shown += keep.length;
  if (keep.length) console.log(`\n${label}:\n${keep.map((p) => p.text).join('\n')}`);
};
// A tool that fails without reporting problems crashed (e.g. Node < 20 for oxlint): show it, never pass silently.
const crashed = (label, { out, code }, problems) => {
  if (code === 0 || problems.length) return false;
  shown += 1;
  console.log(`\n${label} failed (exit ${code}):\n${out.trim()}`);
  return true;
};

const jobs = [];
if (runTypes) {
  for (const project of projects) {
    jobs.push(run(tsgo, ['-p', project, '--noEmit', '--pretty', 'false', '--incremental', '--tsBuildInfoFile', `node_modules/.cache/tsgo/${project.replace(/\W+/g, '_')}.tsbuildinfo`]).then((result) => {
      // A diagnostic starts with `file(line,col): error`; indented lines continue it.
      const problems = [];
      for (const line of result.out.split('\n')) {
        const m = /^(.+?)\(\d+,\d+\): error /.exec(line);
        if (m) problems.push({ file: path.relative(root, path.resolve(root, m[1])), text: line });
        else if (line.trim() && problems.length) problems[problems.length - 1].text += `\n${line}`;
        else if (line.trim()) problems.push({ file: null, text: line }); // config errors: always shown
      }
      if (!crashed(`types ${project}`, result, problems)) report(`types ${project}`, problems);
    }));
  }
}
if (runLint) {
  const lintArgs = ['--format', 'unix', '--quiet'];
  jobs.push(run(oxlint, lintArgs).then((result) => {
    const problems = result.out.split('\n').filter((l) => /^[^\s].*:\d+:\d+:/.test(l)).map((text) => ({ file: path.relative(root, path.resolve(root, text.split(':')[0])), text }));
    if (!crashed('lint (oxlint)', result, problems)) report('lint (oxlint)', problems);
  }));
}

await Promise.all(jobs);
console.log(`\n${shown} problem(s)${changed ? ` in changed files, ${hidden} in other files (--all to list)` : ''}.`);
process.exit(shown ? 1 : 0);
