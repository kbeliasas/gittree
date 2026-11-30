import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { TestProject } from 'vitest/node';

import { buildFixtures, type Fixtures } from './build.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    fixtures: Fixtures;
    /** A folder for files tests write (settings folders, clones): never under the fixtures root, removed after the run. */
    scratch: string;
  }
}

export default function setup(project: TestProject): () => void {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'gittree-fixtures-'));
  const scratch = mkdtempSync(join(realpathSync(tmpdir()), 'gittree-scratch-'));
  project.provide('fixtures', buildFixtures(root));
  project.provide('scratch', scratch);
  return () => {
    rmSync(scratch, { recursive: true, force: true });
    if (process.env.KEEP_FIXTURES) process.stdout.write(`Fixtures kept in ${root}\n`);
    else rmSync(root, { recursive: true, force: true });
  };
}
