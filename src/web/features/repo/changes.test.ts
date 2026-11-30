import { describe, expect, it } from 'vitest';

import type { RefChange } from '../../../shared/api.ts';
import { groupChanges } from './changes.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

describe('groupChanges', () => {
  it('sorts changes into updated, new and deleted refs, keeping their order', () => {
    const changes: RefChange[] = [
      { kind: 'remote', name: 'origin/fresh', to: B },
      { kind: 'remote', name: 'origin/main', from: A, to: B },
      { kind: 'remote', name: 'origin/old', from: A },
      { kind: 'tag', name: 'v1', from: A, to: B },
      { kind: 'tag', name: 'v2', to: B },
    ];
    expect(groupChanges(changes)).toEqual({
      updated: [changes[1], changes[3]],
      added: [changes[0], changes[4]],
      deleted: [changes[2]],
    });
    expect(groupChanges([])).toEqual({ updated: [], added: [], deleted: [] });
  });
});
