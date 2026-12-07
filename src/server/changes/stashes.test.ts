import { describe, expect, it } from 'vitest';

import { describe as describeStash, parseStashLog } from './stashes.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const I = 'c'.repeat(40);
const U = 'd'.repeat(40);

describe('parseStashLog', () => {
  it('reads each stash, newest first, with its base and untracked commits', () => {
    const output = `${A}\0${B} ${I} ${U}\0${1_700_000_000}\0WIP on main: bbbbbbb Fix it\0\n${B}\0${A} ${I}\0${1_600_000_000}\0On topic: try: this\0\n`;
    expect(parseStashLog(output)).toEqual([
      { index: 0, sha: A, base: B, untracked: U, branch: 'main', message: 'Fix it', subject: 'WIP on main: bbbbbbb Fix it', time: 1_700_000_000 },
      { index: 1, sha: B, base: A, untracked: null, branch: 'topic', message: 'try: this', subject: 'On topic: try: this', time: 1_600_000_000 },
    ]);
  });

  it('reads no output as no stashes, and refuses output it doesn’t understand', () => {
    expect(parseStashLog('')).toEqual([]);
    expect(() => parseStashLog(`${A}\0${B}\0`)).toThrow(/not a multiple/);
    expect(() => parseStashLog(`${A}\0\0${1}\0On main: x\0\n`)).toThrow(/near stash/);
    expect(() => parseStashLog(`nope\0${B}\0${1}\0On main: x\0\n`)).toThrow(/near stash/);
  });
});

describe('describe', () => {
  it('takes the branch and the message from git’s description', () => {
    expect(describeStash('WIP on main: 1a2b3c4 Tune the util constants')).toEqual({ branch: 'main', message: 'Tune the util constants' });
    expect(describeStash('On feature/cache: Try a cache')).toEqual({ branch: 'feature/cache', message: 'Try a cache' });
    expect(describeStash('On main: ratio 1: 2')).toEqual({ branch: 'main', message: 'ratio 1: 2' });
  });

  it('has no branch on a detached HEAD, and keeps descriptions it doesn’t know whole', () => {
    expect(describeStash('WIP on (no branch): 1a2b3c4 Bisect here')).toEqual({ branch: null, message: 'Bisect here' });
    expect(describeStash('On (no branch): saved')).toEqual({ branch: null, message: 'saved' });
    expect(describeStash('autostash')).toEqual({ branch: null, message: 'autostash' });
    expect(describeStash('On main')).toEqual({ branch: null, message: 'On main' });
    // Only an abbreviated hash is dropped from a "WIP on" description.
    expect(describeStash('WIP on main: not-a-hash subject')).toEqual({ branch: 'main', message: 'not-a-hash subject' });
  });
});
