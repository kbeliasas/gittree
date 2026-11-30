import { describe, expect, it } from 'vitest';

import { GitError } from '../git/errors.ts';
import type { ParsedRef } from '../git/refs.ts';
import { AUTH_HINT, describeFailure, diffRefs, ProgressTracker } from './fetch.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);

describe('ProgressTracker', () => {
  it('reads the phases and percentages git redraws on stderr', () => {
    const tracker = new ProgressTracker();
    const feed = (line: string) => tracker.feed(line, 'stderr');
    expect(feed('remote: Enumerating objects: 5, done.        ')).toEqual({ remote: null, phase: 'Enumerating objects', percent: null });
    expect(feed('remote: Counting objects:  25% (1/4)        ')).toEqual({ remote: null, phase: 'Counting objects', percent: 25 });
    expect(feed('remote: Compressing objects: 100% (2/2), done.        ')).toMatchObject({ phase: 'Compressing objects', percent: 100 });
    expect(feed('Receiving objects:  45% (9/20), 1.20 MiB | 2.00 MiB/s')).toMatchObject({ phase: 'Receiving objects', percent: 45 });
    expect(feed('Resolving deltas: 100% (1/1), done.')).toMatchObject({ phase: 'Resolving deltas', percent: 100 });
  });

  it('ignores ref updates, totals, errors and anything else', () => {
    const tracker = new ProgressTracker();
    for (const line of [
      'From /tmp/origin',
      ' * [new branch]      topic      -> origin/topic',
      '   07c4db4..134cbfe  main       -> origin/main',
      ' - [deleted]         (none)     -> origin/side',
      'remote: Total 3 (delta 0), reused 0 (delta 0), pack-reused 0 (from 0)',
      "fatal: '/nowhere' does not appear to be a git repository",
      'error: could not fetch broken',
    ]) {
      expect(tracker.feed(line, 'stderr'), line).toBeNull();
    }
  });

  it('names the remote once git says which one it fetches', () => {
    const tracker = new ProgressTracker();
    expect(tracker.feed('Fetching upstream', 'stdout')).toEqual({ remote: 'upstream', phase: 'Connecting', percent: null });
    expect(tracker.feed('Receiving objects:  10% (1/10)', 'stderr')).toEqual({ remote: 'upstream', phase: 'Receiving objects', percent: 10 });
    expect(tracker.feed('something else', 'stdout')).toBeNull();
  });
});

describe('diffRefs', () => {
  const ref = (kind: ParsedRef['kind'], name: string, commit: string): ParsedRef => ({ kind, name, commit });

  it('lists new, moved and deleted refs: remote branches, then local ones, then tags, by name', () => {
    const before = [ref('local', 'main', A), ref('remote', 'origin/main', A), ref('remote', 'origin/old', B), ref('tag', 'v1', A)];
    const after = [ref('local', 'main', A), ref('remote', 'origin/main', C), ref('remote', 'origin/new', C), ref('tag', 'v1', A), ref('tag', 'v2', C)];
    expect(diffRefs(before, after)).toEqual([
      { kind: 'remote', name: 'origin/main', from: A, to: C },
      { kind: 'remote', name: 'origin/new', to: C },
      { kind: 'remote', name: 'origin/old', from: B },
      { kind: 'tag', name: 'v2', to: C },
    ]);
  });

  it('tells a branch and a tag of the same name apart, and finds nothing when nothing moved', () => {
    const refs = [ref('local', 'v1', A), ref('tag', 'v1', B)];
    expect(diffRefs(refs, [ref('local', 'v1', A), ref('tag', 'v1', C)])).toEqual([{ kind: 'tag', name: 'v1', from: B, to: C }]);
    expect(diffRefs(refs, [...refs])).toEqual([]);
  });
});

describe('describeFailure', () => {
  const failed = (stderr: string) => new GitError('GIT_FAILED', `git fetch: ${stderr.split('\n')[0]}`, { stderr, exitCode: 1 });

  it("keeps git's error lines without their prefixes", () => {
    const stderr = [
      "fatal: '/nowhere/repo.git' does not appear to be a git repository",
      'fatal: Could not read from remote repository.',
      '',
      'Please make sure you have the correct access rights',
      'and the repository exists.',
      'error: could not fetch broken',
    ].join('\n');
    expect(describeFailure(failed(stderr), 60_000)).toEqual({
      error: 'fetch_failed',
      message: "'/nowhere/repo.git' does not appear to be a git repository\nCould not read from remote repository.\ncould not fetch broken",
    });
  });

  it.each([
    'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.',
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    "remote: Invalid username or password.\nfatal: Authentication failed for 'https://example.com/repo.git/'",
    'Host key verification failed.\nfatal: Could not read from remote repository.',
  ])('explains that gittree never prompts: %s', (stderr) => {
    const described = describeFailure(failed(stderr), 60_000);
    expect(described.error).toBe('fetch_auth');
    expect(described.hint).toBe(AUTH_HINT);
    expect(described.message).not.toMatch(/^fatal: /m);
  });

  it('says when the fetch ran out of time', () => {
    expect(describeFailure(new GitError('GIT_TIMEOUT', 'git fetch: timed out'), 60_000)).toMatchObject({
      error: 'fetch_timeout',
      message: 'The fetch took longer than 60 seconds and was stopped.',
    });
  });

  it("falls back to the runner's message when git printed no error line", () => {
    expect(describeFailure(failed('something odd'), 60_000)).toEqual({ error: 'fetch_failed', message: 'git fetch: something odd' });
  });
});
