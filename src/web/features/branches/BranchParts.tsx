import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { StalenessSettings, WebLink } from '../../../shared/api.ts';
import type { GraphModel } from '../../graph/model.ts';
import { cx } from '../../lib/cx.ts';
import { plural } from '../../lib/format.ts';
import { jiraUrl, type JiraMatcher } from '../../lib/jira.ts';
import type { HistorySearch } from '../../lib/search.ts';
import type { MergeHint } from './hints.ts';
import type { BranchInfo } from './rows.ts';
import type { Age, BranchStatus } from './status.ts';

/** The History view with the branch focused (its tip selected); the default branch can't be focused, so only its tip. */
export function historySearchFor(info: BranchInfo, model: GraphModel): HistorySearch {
  const sel = model.commits[info.tip]?.sha;
  if (info.isDefault) return { sel };
  return { sel, focus: info.local?.name ?? info.remote?.name };
}

/** The row's remote branch on the hosting service the repository links to, if it has one there. */
export function branchPage(info: BranchInfo, web: WebLink | null): { host: string; url: string } | null {
  if (!web || !info.remote || info.remote.remote !== web.remote) return null;
  const { branch } = info.remote;
  const path = branch.split('/').map(encodeURIComponent).join('/');
  return { host: web.host, url: web.branchUrl.replaceAll('{branch:query}', encodeURIComponent(branch)).replaceAll('{branch}', path) };
}

/** "rebased: its 2 commits are in main as copies" and the like, for titles and the panel. */
export function hintText(hint: MergeHint, base: string): string {
  switch (hint.kind) {
    case 'rebased':
      return hint.commits === 1 ? `its commit is in ${base} as a copy (rebased or cherry-picked)` : `its ${hint.commits} commits are in ${base} as copies (rebased or cherry-picked)`;
    case 'squashed':
      return `squash-merged: a commit in ${base} has the same change as the whole branch`;
    case 'empty':
      return `its commits change nothing ${base} doesn’t have`;
  }
}

/** A link to a commit in the History view: its short hash. */
export function CommitLink({ repoId, model, row }: { repoId: string; model: GraphModel; row: number }) {
  const commit = model.commits[row];
  if (!commit) return null;
  return (
    <Link
      to="/r/$repoId/history"
      params={{ repoId }}
      search={{ sel: commit.sha }}
      className="font-mono text-sky-700 hover:underline dark:text-sky-300"
      title={commit.subject}
    >
      {commit.sha.slice(0, 7)}
    </Link>
  );
}

const AGE_TONE: Record<Age, string> = {
  active: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  aging: 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  stale: 'bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
};

export function Chip({ className, title, children }: { className: string; title?: string; children: ReactNode }) {
  return (
    <span className={cx('shrink-0 rounded px-1.5 text-[11px] leading-[18px] font-medium', className)} title={title}>
      {children}
    </span>
  );
}

/** Merged (or maybe merged), upstream gone, and the age: active, aging or stale. */
export function StatusChips({ status, ageTitle, maybeTitle }: { status: BranchStatus; ageTitle: string; maybeTitle?: string }) {
  const flags = [status.merged && 'merged', status.maybe && 'maybe', status.gone && 'gone', status.age];
  return (
    <span className="flex items-center gap-1" data-status={flags.filter(Boolean).join(' ')}>
      {status.merged && (
        <Chip className="bg-sky-50 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300" title="Every commit is in the base branch: deleting it loses nothing">
          merged
        </Chip>
      )}
      {status.maybe && (
        <Chip className="border border-dashed border-sky-400 text-sky-800 dark:border-sky-700 dark:text-sky-300" title={maybeTitle}>
          maybe merged
        </Chip>
      )}
      {status.gone && (
        <Chip className="bg-violet-50 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300" title="The branch it tracks was deleted on the remote">
          gone
        </Chip>
      )}
      <Chip className={AGE_TONE[status.age]} title={ageTitle}>
        {status.age}
      </Chip>
    </span>
  );
}

/** The upstream state in a few characters ("↑1 ↓2", "in sync", "gone"), with a title in words. */
export function upstreamLabel(info: BranchInfo, counting: boolean): { text: string; title: string } {
  const { upstream, sync } = info;
  switch (upstream.kind) {
    case 'none':
      return { text: 'none', title: 'Tracks no remote branch' };
    case 'remote':
      return { text: '—', title: 'A remote branch no local branch tracks' };
    case 'gone':
      return { text: 'gone', title: `Tracked ${upstream.name}, which was deleted on the remote` };
    case 'unknown':
      return { text: '?', title: `Tracks ${upstream.name}, which isn’t in the loaded history` };
    case 'tracking': {
      const name = upstream.configured ? upstream.name : `${upstream.name} (same name; not set as its upstream)`;
      if (!sync) return { text: counting ? '…' : '?', title: name };
      if (sync.ahead === 0 && sync.behind === 0) return { text: 'in sync', title: `${name}: at the same commit` };
      const parts = [sync.ahead > 0 && `${plural(sync.ahead, 'commit')} not pushed`, sync.behind > 0 && `${plural(sync.behind, 'commit')} not pulled`];
      const text = [sync.ahead > 0 && `↑${sync.ahead}`, sync.behind > 0 && `↓${sync.behind}`].filter(Boolean).join(' ');
      return { text, title: `${name}: ${parts.filter(Boolean).join(', ')}` };
    }
  }
}

/** Jira keys in a branch's name; links once a Jira base URL is set in Settings. */
export function JiraKeys({ info, matcher, baseUrl }: { info: BranchInfo; matcher: JiraMatcher; baseUrl: string | null }) {
  const name = info.local?.name ?? info.remote?.branch ?? '';
  const keys = [...new Set(matcher(name).map((match) => match.key))];
  if (keys.length === 0) return null;
  const className = 'shrink-0 rounded bg-zinc-100 px-1 text-[11px] leading-[18px] text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300';
  return (
    <>
      {keys.map((key) =>
        baseUrl ? (
          <a
            key={key}
            href={jiraUrl(baseUrl, key)}
            target="_blank"
            rel="noreferrer"
            className={cx(className, 'hover:underline')}
            title={`${key} in Jira`}
            onClick={(event) => event.stopPropagation()}
            data-jira={key}
          >
            {key} ↗
          </a>
        ) : (
          <span key={key} className={className} title="A Jira key; it links once Settings has the Jira base URL" data-jira={key}>
            {key}
          </span>
        ),
      )}
    </>
  );
}

/** Copies text to the clipboard and says so for a moment. */
export function CopyButton({ text, label, title, danger = false }: { text: string; label: string; title?: string; danger?: boolean }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
    timer.current = window.setTimeout(() => setState('idle'), 1500);
  };
  return (
    <button
      type="button"
      title={title}
      className={cx(
        'shrink-0 rounded border px-2 py-0.5 text-xs',
        danger
          ? 'border-rose-300 text-rose-800 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/60'
          : 'border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800',
      )}
      onClick={() => void copy()}
    >
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : label}</span>
    </button>
  );
}

/** The age chip's explanation: "Stale: no commits for 205 days (stale after 90)". */
export function ageTitleOf(status: BranchStatus, lastTime: number, now: number, staleness: StalenessSettings): string {
  const days = Math.floor((now - lastTime) / 86_400);
  const quiet = days < 1 ? 'a commit today' : `no commits for ${plural(days, 'day')}`;
  const rule =
    status.age === 'stale'
      ? `stale after ${staleness.staleAfterDays}`
      : status.age === 'aging'
        ? `aging after ${staleness.agingAfterDays}, stale after ${staleness.staleAfterDays}`
        : `aging after ${staleness.agingAfterDays}`;
  return `${status.age[0]!.toUpperCase()}${status.age.slice(1)}: ${quiet} (${rule} days)`;
}
