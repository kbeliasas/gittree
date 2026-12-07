/**
 * Parses `git status --porcelain=v2 -z [--branch]`. Every record ends with a NUL; a rename's or
 * copy's record is followed by one more, its original path. Paths are verbatim (no quoting with -z)
 * and relative to the work tree's root, whatever folder git ran in.
 */

/** `S<c><m><u>`: a submodule whose checked-out commit changed, with changed files, with new files. */
export interface SubmoduleState {
  commit: boolean;
  modified: boolean;
  untracked: boolean;
}

/** `1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>`, or `2 …` with a rename or copy score and the original path. */
export interface TrackedEntry {
  kind: 'tracked';
  /** The index compared with HEAD (`.` unchanged, else M A D R C T). */
  x: string;
  /** The working tree compared with the index (`.` unchanged, else M A D R C T). */
  y: string;
  submodule: SubmoduleState | null;
  modes: { head: string; index: string; worktree: string };
  /** Object ids in HEAD and in the index; all zeros where the file is absent. */
  objects: { head: string; index: string };
  path: string;
  /** Renames and copies: the path the file had (in HEAD for x, in the index for y). */
  origPath?: string;
  /** Renames and copies: similarity in percent. */
  score?: number;
}

/** `u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>`: stages 1 (base), 2 (ours), 3 (theirs). */
export interface UnmergedEntry {
  kind: 'unmerged';
  xy: string;
  submodule: SubmoduleState | null;
  modes: { base: string; ours: string; theirs: string; worktree: string };
  objects: { base: string; ours: string; theirs: string };
  path: string;
}

export interface OtherEntry {
  kind: 'untracked' | 'ignored';
  /** A folder (another repository inside this one) ends with `/`. */
  path: string;
}

export type StatusEntry = TrackedEntry | UnmergedEntry | OtherEntry;

export interface StatusBranch {
  /** HEAD's commit; null before the first commit. */
  oid: string | null;
  /** The branch HEAD is on; null when detached. */
  head: string | null;
  upstream: string | null;
  /** Commits ahead of and behind the upstream; null when it is configured but gone (or there is none). */
  ahead: number | null;
  behind: number | null;
}

export interface Status {
  branch: StatusBranch;
  entries: StatusEntry[];
}

const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const MODE = /^[0-7]{6}$/;

export function parseStatus(output: string): Status {
  const branch: StatusBranch = { oid: null, head: null, upstream: null, ahead: null, behind: null };
  const entries: StatusEntry[] = [];
  const records = output.split('\0');
  // The output ends with a NUL, so the last piece is empty.
  if (records.at(-1) === '') records.pop();

  for (let i = 0; i < records.length; i++) {
    const record = records[i]!;
    switch (record[0]) {
      case '#':
        readHeader(record, branch);
        break;
      case '1': {
        const [fields, path] = split(record, 7);
        entries.push(tracked(fields, path, record));
        break;
      }
      case '2': {
        const [fields, path] = split(record, 8);
        const origPath = records[++i];
        if (origPath === undefined || origPath === '') throw new Error(`rename record without its original path: ${JSON.stringify(record)}`);
        const score = /^[RC](\d{1,3})$/.exec(fields[7]!);
        if (!score) throw new Error(`unexpected rename score: ${JSON.stringify(record)}`);
        entries.push({ ...tracked(fields, path, record), origPath, score: Number.parseInt(score[1]!, 10) });
        break;
      }
      case 'u': {
        const [fields, path] = split(record, 9);
        const modes = fields.slice(2, 6);
        const objects = fields.slice(6, 9);
        if (!modes.every((m) => MODE.test(m)) || !objects.every((o) => OBJECT_ID.test(o))) {
          throw new Error(`unexpected unmerged record: ${JSON.stringify(record)}`);
        }
        entries.push({
          kind: 'unmerged',
          xy: fields[0]!,
          submodule: submoduleState(fields[1]!, record),
          modes: { base: modes[0]!, ours: modes[1]!, theirs: modes[2]!, worktree: modes[3]! },
          objects: { base: objects[0]!, ours: objects[1]!, theirs: objects[2]! },
          path,
        });
        break;
      }
      case '?':
      case '!': {
        if (record[1] !== ' ' || record.length < 3) throw new Error(`unexpected status record: ${JSON.stringify(record)}`);
        entries.push({ kind: record[0] === '?' ? 'untracked' : 'ignored', path: record.slice(2) });
        break;
      }
      default:
        throw new Error(`unexpected status record: ${JSON.stringify(record)}`);
    }
  }
  return { branch, entries };
}

/** `count` space-separated fields after the record's type, then the path (which may contain spaces). */
function split(record: string, count: number): [string[], string] {
  const fields: string[] = [];
  let offset = 2; // after "1 ", "2 " or "u "
  for (let k = 0; k < count; k++) {
    const end = record.indexOf(' ', offset);
    if (end === -1) throw new Error(`truncated status record: ${JSON.stringify(record)}`);
    fields.push(record.slice(offset, end));
    offset = end + 1;
  }
  const path = record.slice(offset);
  if (path === '') throw new Error(`status record without a path: ${JSON.stringify(record)}`);
  return [fields, path];
}

function tracked(fields: string[], path: string, record: string): TrackedEntry {
  const [xy = '', sub = '', head = '', index = '', worktree = '', headObject = '', indexObject = ''] = fields;
  if (xy.length !== 2 || ![head, index, worktree].every((m) => MODE.test(m)) || !OBJECT_ID.test(headObject) || !OBJECT_ID.test(indexObject)) {
    throw new Error(`unexpected status record: ${JSON.stringify(record)}`);
  }
  return {
    kind: 'tracked',
    x: xy[0]!,
    y: xy[1]!,
    submodule: submoduleState(sub, record),
    modes: { head, index, worktree },
    objects: { head: headObject, index: indexObject },
    path,
  };
}

/** `N...` for anything but a submodule. */
function submoduleState(field: string, record: string): SubmoduleState | null {
  if (field === 'N...') return null;
  const match = /^S([C.])([M.])([U.])$/.exec(field);
  if (!match) throw new Error(`unexpected submodule state: ${JSON.stringify(record)}`);
  return { commit: match[1] === 'C', modified: match[2] === 'M', untracked: match[3] === 'U' };
}

function readHeader(record: string, branch: StatusBranch): void {
  const space = record.indexOf(' ', 2);
  const key = space === -1 ? record.slice(2) : record.slice(2, space);
  const value = space === -1 ? '' : record.slice(space + 1);
  switch (key) {
    case 'branch.oid':
      branch.oid = value === '(initial)' ? null : value;
      break;
    case 'branch.head':
      branch.head = value === '(detached)' ? null : value;
      break;
    case 'branch.upstream':
      branch.upstream = value;
      break;
    case 'branch.ab': {
      const match = /^\+(\d+) -(\d+)$/.exec(value);
      if (match) {
        branch.ahead = Number.parseInt(match[1]!, 10);
        branch.behind = Number.parseInt(match[2]!, 10);
      }
      break;
    }
    default:
      break; // `# stash <n>` and whatever later versions add
  }
}
