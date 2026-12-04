import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';

export interface Running {
  process: ChildProcess;
  /** The one-time sign-in link gittree printed. */
  authUrl: string;
  origin: string;
  stop(): Promise<void>;
}

/**
 * Starts a built gittree CLI on `repo` and reads the sign-in link it prints. `--new`: a server of
 * its own, never a hand-off to a gittree that's already running; `--no-open`: the caller drives the
 * browser. `env` should set XDG_CONFIG_HOME and XDG_CACHE_HOME, so the user's own settings, recent
 * repositories and stats cache stay out of it.
 */
export async function startBuilt(cli: string, repo: string, env: NodeJS.ProcessEnv): Promise<Running> {
  const child = spawn(process.execPath, [cli, repo, '--new', '--no-open'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });
  let output = '';
  const collect = (chunk: Buffer) => {
    output += chunk.toString();
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  const authUrl = await new Promise<string>((resolve, reject) => {
    const poll = setInterval(() => {
      const match = /http:\/\/127\.0\.0\.1:\d+\/auth\?token=[\w-]+/.exec(output);
      if (match) finish(() => resolve(match[0]));
    }, 25);
    const timer = setTimeout(() => finish(() => reject(new Error(`gittree printed no sign-in link:\n${output}`))), 15_000);
    const exited = (code: number | null) => finish(() => reject(new Error(`gittree exited with code ${code}:\n${output}`)));
    child.once('exit', exited);
    function finish(settle: () => void) {
      clearInterval(poll);
      clearTimeout(timer);
      child.off('exit', exited);
      settle();
    }
  });
  return {
    process: child,
    authUrl,
    origin: new URL(authUrl).origin,
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGTERM');
      await once(child, 'exit');
    },
  };
}
