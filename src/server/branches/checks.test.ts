import { describe, expect, it } from 'vitest';

import { GitError } from '../git/errors.ts';
import type { GitRequest, GitRunner } from '../git/runner.ts';
import type { RefsSnapshot } from '../graph/graph.ts';
import type { Repo } from '../repos/repo.ts';
import { checkBranches } from './checks.ts';

const BASE = 'a'.repeat(40);
const TIP = 'b'.repeat(40);
const snapshot: RefsSnapshot = {
  id: 'snapshot',
  head: { sha: BASE, branch: 'main' },
  refs: [
    { name: 'main', kind: 'local', commit: BASE },
    { name: 'topic', kind: 'local', commit: TIP },
  ],
  defaultBranch: 'main',
  tips: [BASE, TIP],
  shallow: new Set(),
};
const repo = { id: 'r', path: '/repo', name: 'repo', bare: false } as Repo;

/** A runner whose `cherry` fails as given; for-each-ref says topic isn't merged. */
function runner(cherryError: GitError): GitRunner {
  const text = async (sub: string, req: GitRequest) => {
    if (sub === 'for-each-ref') return 'refs/heads/topic\n';
    if (sub === 'cherry') throw cherryError;
    if (sub === 'config') return ''; // not a partial clone
    throw new Error(`unexpected git ${sub} ${JSON.stringify(req.args)}`);
  };
  return { text } as unknown as GitRunner;
}

describe('checkBranches when git fails', () => {
  it('reports file contents a partial clone lacks', async () => {
    const error = new GitError('GIT_FAILED', 'git cherry failed', { stderr: `fatal: could not fetch ${'c'.repeat(40)} from promisor remote\n` });
    const payload = await checkBranches(runner(error), repo, snapshot, {});
    expect(payload.branches).toEqual([{ name: 'topic', kind: 'local', tip: TIP, state: 'contents_missing' }]);
  });

  it('reports other failures per branch, but gives up when the request is gone', async () => {
    const timeout = new GitError('GIT_TIMEOUT', 'git cherry took longer than 30 s');
    expect((await checkBranches(runner(timeout), repo, snapshot, {})).branches).toEqual([
      { name: 'topic', kind: 'local', tip: TIP, state: 'failed', message: 'git cherry took longer than 30 s' },
    ]);
    await expect(checkBranches(runner(new GitError('GIT_ABORTED', 'aborted')), repo, snapshot, {})).rejects.toMatchObject({ code: 'GIT_ABORTED' });
  });
});
