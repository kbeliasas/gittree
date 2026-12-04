import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

/**
 * Builds gittree into `<outDir>/server` and `<outDir>/web`, where the built CLI finds its web app,
 * and returns the CLI's path. dist/ stays as it is: a gittree running from it keeps working.
 */
export function buildGittree(dir: string): string {
  // Absolute: Vite resolves a relative outDir from its root, src/web.
  const outDir = resolve(dir);
  run(join('node_modules', '.bin', 'vite'), ['build', '--outDir', join(outDir, 'web'), '--emptyOutDir', '--logLevel', 'warn']);
  run(join('node_modules', '.bin', 'tsdown'), ['--out-dir', join(outDir, 'server'), '--logLevel', 'warn']);
  return join(outDir, 'server', 'cli.js');
}

function run(command: string, args: string[]): void {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed:\n${result.stdout ?? ''}${result.stderr ?? ''}${result.error?.message ?? ''}`);
  }
}
