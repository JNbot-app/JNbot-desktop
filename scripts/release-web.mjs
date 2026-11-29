import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const app = resolve(import.meta.dirname, '..');
const web = resolve(app, '../JNbot-web');
const { values: { 'dry-run': dryRun } } = parseArgs({
  options: { 'dry-run': { type: 'boolean' } },
});
const netlifySite = '1a46c467-83ba-43eb-8a7b-0801f2e3ef8c'; // jnbot-app.netlify.app
const pagesAccount = '550d3aa477cd2826557bfd6a56691f36'; // jnbot-web.pages.dev

if (!existsSync(join(web, 'node_modules', '.bin', 'wrangler'))) {
  throw new Error(`Install JNbot-web dependencies with npm ci in ${web}.`);
}

const webEnv = { ...process.env, CLOUDFLARE_ACCOUNT_ID: pagesAccount };
const renderer = mkdtempSync(join(tmpdir(), 'jnbot-netlify-'));
try {
  execFileSync('npm', [
    'exec', '--', 'vite', 'build', '--config', 'src/renderer/vite.prod.config.ts',
    '--mode', 'netlify', '--outDir', renderer, '--emptyOutDir',
  ], { cwd: app, stdio: 'inherit' });

  if (dryRun) {
    execFileSync('npm', ['run', 'build'], { cwd: web, env: webEnv, stdio: 'inherit' });
    console.log('Built both web targets. No deployments were sent.');
  } else {
    const deploys = [
      ['Netlify', [
        'exec', '--yes', '--package=netlify-cli@27.20.1', '--', 'netlify', 'deploy',
        '--site', netlifySite, '--dir', renderer, '--prod', '--no-build',
      ], { cwd: app }],
      ['Cloudflare Pages', ['run', 'deploy'], { cwd: web, env: webEnv }],
    ];
    for (const [target, args, options] of deploys) {
      try {
        execFileSync('npm', args, { ...options, stdio: 'inherit' });
      } catch (error) {
        console.error(`${target} deployment failed: ${error.message}`);
        process.exitCode = 1;
      }
    }
  }
} finally {
  rmSync(renderer, { force: true, recursive: true });
}
