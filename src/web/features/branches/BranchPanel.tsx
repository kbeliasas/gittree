import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import type { GraphModel } from '../../graph/model.ts';
import { cx } from '../../lib/cx.ts';
import { dateTime, longAge, plural } from '../../lib/format.ts';
import type { JiraMatcher } from '../../lib/jira.ts';
import { CommitLink, CopyButton, historySearchFor, JiraKeys, StatusChips, upstreamLabel } from './BranchParts.tsx';
import type { BranchEntry } from './BranchTable.tsx';
import { cleanupOf } from './cleanup.ts';

interface PanelProps {
  repoId: string;
  model: GraphModel;
  baseName: string | null;
  counting: boolean;
  now: number;
  jira: { matcher: JiraMatcher; baseUrl: string | null };
}

const MUTED = 'text-zinc-500 dark:text-zinc-400';

/** The selected branch: what it is, how it relates to the base branch, and the commands that delete it. */
export function BranchPanel(props: PanelProps & { entry: BranchEntry }) {
  const { repoId, model, baseName, counting, now, jira, entry } = props;
  const { info, status, author, ageTitle } = entry;
  const base = baseName ?? 'the base branch';
  const last = model.commits[info.last]!;
  const { vs } = info;
  const name = info.local?.name ?? info.remote!.name;

  return (
    <div className="flex flex-col gap-4 p-4 text-sm" data-branch-panel={info.key}>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 font-semibold break-all">{name}</h2>
          <CopyButton text={name} label="Copy name" />
        </div>
        <div className={cx('flex flex-wrap items-center gap-1.5 text-xs', MUTED)}>
          <span>{info.local && info.remote ? `local · ${info.remote.name}` : info.local ? 'local branch' : 'remote branch'}</span>
          {info.isHead && <span>· checked out</span>}
          {info.isBase && <span>· the default branch</span>}
          <JiraKeys info={info} matcher={jira.matcher} baseUrl={jira.baseUrl} />
        </div>
        <Link
          to="/r/$repoId/history"
          params={{ repoId }}
          search={historySearchFor(info, model)}
          className="self-start text-sky-700 hover:underline dark:text-sky-300"
          data-show-in-history
        >
          {info.isBase ? 'Show in History →' : 'Focus in History →'}
        </Link>
      </div>

      <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5">
        <Row label="Last commit">
          <span className="break-words">{last.subject || '(no subject)'}</span>
          <span className={cx('block text-xs', MUTED)}>
            <CommitLink repoId={repoId} model={model} row={info.last} /> · {author} · <span title={dateTime(last.commitTime)}>{longAge(last.commitTime, now)}</span>
            {info.last !== info.tip && info.remote && ` · on ${info.remote.name}`}
          </span>
        </Row>
        {!info.isBase && (
          <>
            <Row label={`vs ${base}`}>
              {counting || !vs ? (
                '…'
              ) : (
                <span data-panel-vs>
                  {plural(vs.ahead, 'commit')} ahead · {plural(vs.behind, 'commit')} behind
                </span>
              )}
            </Row>
            <Row label="Merged">
              {counting || !vs ? '…' : <Merged entry={entry} model={model} repoId={repoId} base={base} now={now} />}
            </Row>
            <Row label="Forked from">
              {counting || !vs ? (
                '…'
              ) : vs.fork >= 0 ? (
                <>
                  <CommitLink repoId={repoId} model={model} row={vs.fork} /> ·{' '}
                  <span title={dateTime(model.commits[vs.fork]!.commitTime)}>{longAge(model.commits[vs.fork]!.commitTime, now)}</span>
                </>
              ) : (
                <span className={MUTED}>{vs.merge < 0 && status.merged ? `on ${base}’s own line` : 'no common history'}</span>
              )}
            </Row>
          </>
        )}
        <Row label="Upstream">
          <span data-panel-upstream>{upstreamText(entry, counting)}</span>
        </Row>
        {!info.isBase && (
          <Row label="Status">
            <StatusChips status={status} ageTitle={ageTitle} />
            <span className={cx('mt-0.5 block text-xs', MUTED)}>{ageTitle}</span>
          </Row>
        )}
      </dl>

      {!info.isBase && <CleanupSection entry={entry} base={base} counting={counting} />}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className={MUTED}>{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

function Merged({ entry, model, repoId, base, now }: { entry: BranchEntry; model: GraphModel; repoId: string; base: string; now: number }) {
  const { info, status } = entry;
  const vs = info.vs!;
  if (!status.merged) {
    const remoteOnly = vs.ahead === 0 && vs.unmerged > 0 && info.remote;
    return remoteOnly ? (
      <span>
        no: {info.remote!.name} has {plural(vs.unmerged, 'commit')} {base} doesn’t
      </span>
    ) : (
      <span>no</span>
    );
  }
  if (vs.merge < 0) return <span>yes: its commits are on {base}’s own line</span>;
  const merge = model.commits[vs.merge]!;
  return (
    <span>
      yes, in <CommitLink repoId={repoId} model={model} row={vs.merge} /> <span title={dateTime(merge.commitTime)}>{longAge(merge.commitTime, now)}</span>
      {vs.own > 0 && ` (${plural(vs.own, 'commit')})`}
    </span>
  );
}

/** The upstream state in words, for the panel. */
function upstreamText(entry: BranchEntry, counting: boolean): string {
  const { upstream, sync } = entry.info;
  if (upstream.kind === 'none') return 'none: it tracks no remote branch';
  if (upstream.kind === 'remote') return 'none: no local branch tracks it';
  if (upstream.kind === 'tracking' && !sync && counting) return '…';
  return upstreamLabel(entry.info, counting).title;
}

function CleanupSection({ entry, base, counting }: { entry: BranchEntry; base: string; counting: boolean }) {
  if (counting) return null;
  const cleanup = cleanupOf(entry.info);
  if (!cleanup) return null;
  const text = cleanup.commands.join('\n');
  const force = cleanup.drops > 0;
  const softDelete = cleanup.commands.some((command) => command.startsWith('git branch -d '));

  return (
    <section aria-labelledby="branch-cleanup" className="flex flex-col gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800" data-cleanup>
      <h3 id="branch-cleanup" className="font-semibold">
        Delete it
      </h3>
      {cleanup.commands.length > 0 ? (
        <>
          <pre className="overflow-x-auto rounded bg-zinc-100 px-2 py-1.5 font-mono text-xs leading-5 dark:bg-zinc-900" data-commands>
            {text}
          </pre>
          <div className="flex flex-wrap items-center gap-2">
            {force ? (
              <>
                <CopyButton text={text} label="Copy (force)" title="Copies the commands; they delete commits the base branch doesn’t have" danger />
                <span role="note" className="text-xs text-rose-700 dark:text-rose-400" data-drops>
                  Drops {plural(cleanup.drops, 'commit')} {base} doesn’t have.
                </span>
              </>
            ) : (
              <CopyButton text={text} label="Copy commands" />
            )}
          </div>
          <p className={cx('text-xs', MUTED)}>gittree only copies them: run them in a terminal.</p>
          {softDelete && !force && (
            <p className={cx('text-xs', MUTED)}>
              <code>git branch -d</code> checks the branch is merged into its upstream (or HEAD, when it has none), not {base}; if it refuses,
              <code> -D</code> is safe here: {base} has every commit.
            </p>
          )}
        </>
      ) : (
        <p className={cx('text-xs', MUTED)}>Nothing to delete from here.</p>
      )}
      {cleanup.notes.map((note) => (
        <p key={note} className={cx('text-xs', MUTED)}>
          {note}
        </p>
      ))}
    </section>
  );
}
