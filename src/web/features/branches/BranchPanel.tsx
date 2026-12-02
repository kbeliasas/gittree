import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import type { WebLink } from '../../../shared/api.ts';
import type { GraphModel } from '../../graph/model.ts';
import { cx } from '../../lib/cx.ts';
import { dateTime, longAge, plural, shortSha } from '../../lib/format.ts';
import type { JiraMatcher } from '../../lib/jira.ts';
import { branchPage, CommitLink, CopyButton, hintText, historySearchFor, JiraKeys, StatusChips, upstreamLabel } from './BranchParts.tsx';
import type { BranchEntry } from './BranchTable.tsx';
import { cleanupOf, commandsFor, deletionOf, type Deletion } from './cleanup.ts';

export interface PanelProps {
  repoId: string;
  model: GraphModel;
  baseName: string | null;
  counting: boolean;
  now: number;
  jira: { matcher: JiraMatcher; baseUrl: string | null };
  web: WebLink | null;
}

const MUTED = 'text-zinc-500 dark:text-zinc-400';

/** The selected branch: what it is, how it relates to the base branch, and the commands that delete it. */
export function BranchPanel(props: PanelProps & { entry: BranchEntry }) {
  const { repoId, model, baseName, counting, now, jira, web, entry } = props;
  const { info, status, author, ageTitle, maybeTitle } = entry;
  const base = baseName ?? 'the base branch';
  const last = model.commits[info.last]!;
  const { vs } = info;
  const name = info.local?.name ?? info.remote!.name;
  const page = branchPage(info, web);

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
          {info.isDefault && <span>· the default branch</span>}
          {info.isBase && !info.isDefault && <span>· the base the others are compared with</span>}
          <JiraKeys info={info} matcher={jira.matcher} baseUrl={jira.baseUrl} />
        </div>
        <div className="flex flex-wrap items-center gap-x-3">
          <Link
            to="/r/$repoId/history"
            params={{ repoId }}
            search={historySearchFor(info, model)}
            className="text-sky-700 hover:underline dark:text-sky-300"
            data-show-in-history
          >
            {info.isDefault ? 'Show in History →' : 'Focus in History →'}
          </Link>
          {page && (
            <a
              href={page.url}
              target="_blank"
              rel="noreferrer"
              className="text-sky-700 hover:underline dark:text-sky-300"
              title={`${info.remote!.name} on ${page.host}: its pull request, if it has one`}
              data-branch-page
            >
              {page.host} ↗
            </a>
          )}
        </div>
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
              {counting || !vs ? (
                '…'
              ) : (
                <span data-panel-merged>
                  <Merged entry={entry} model={model} repoId={repoId} base={base} now={now} />
                </span>
              )}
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
            <StatusChips status={status} ageTitle={ageTitle} maybeTitle={maybeTitle} />
            <span className={cx('mt-0.5 block text-xs', MUTED)}>{ageTitle}</span>
          </Row>
        )}
      </dl>

      {!info.isBase && !info.isDefault && <CleanupSection entry={entry} base={base} counting={counting} />}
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

/** Merged by the graph (and by which merge), maybe merged (and how), or not, with what the checks found. */
function Merged({ entry, model, repoId, base, now }: { entry: BranchEntry; model: GraphModel; repoId: string; base: string; now: number }) {
  const { info, status, checks } = entry;
  const vs = info.vs!;
  if (status.merged) {
    if (vs.merge < 0) return <>yes: its commits are on {base}’s own line</>;
    const merge = model.commits[vs.merge]!;
    return (
      <>
        yes, in <CommitLink repoId={repoId} model={model} row={vs.merge} /> <span title={dateTime(merge.commitTime)}>{longAge(merge.commitTime, now)}</span>
        {vs.own > 0 && ` (${plural(vs.own, 'commit')})`}
      </>
    );
  }
  if (checks.state === 'checked' && checks.hint) {
    const { hint } = checks;
    if (hint.kind === 'squashed') {
      const row = model.rowOf.get(hint.commit);
      const commit = row === undefined ? undefined : model.commits[row];
      return (
        <>
          maybe: squash-merged in {row === undefined ? shortSha(hint.commit) : <CommitLink repoId={repoId} model={model} row={row} />}
          {commit && (
            <>
              {' '}
              <span title={dateTime(commit.commitTime)}>{longAge(commit.commitTime, now)}</span>
            </>
          )}
          <span className={cx('block text-xs', MUTED)}>That commit has the same change as the whole branch.</span>
        </>
      );
    }
    return <>maybe: {hintText(hint, base)}</>;
  }
  const remoteAhead = vs.ahead === 0 && vs.unmerged > 0 && info.remote;
  const why = remoteAhead ? `: ${info.remote!.name} has ${plural(vs.unmerged, 'commit')} ${base} doesn’t` : '';
  return (
    <>
      no{why}
      <span className={cx('block text-xs', MUTED)}>
        {checks.state === 'pending' && 'Checking for rebased and squash merges…'}
        {checks.state === 'checked' &&
          (checks.copies > 0
            ? `${checks.copies} of its ${plural(checks.commits, 'commit')} ${checks.copies === 1 ? 'is' : 'are'} in ${base} already (cherry-picked).`
            : `Not rebased or squash-merged either, as far as git can tell; a squash merge that needed conflict fixes looks like another change.`)}
        {checks.state === 'contents_missing' && 'Can’t check for rebased or squash merges: this partial clone doesn’t store the file contents they compare.'}
        {checks.state === 'failed' && `Couldn’t check for rebased or squash merges: ${checks.message}`}
      </span>
    </>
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

/** Why a force delete may be fine after all, for the warning next to "Copy (force)". */
function dropsNote(entry: BranchEntry): string {
  return entry.status.maybe ? ', though they look merged' : '';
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
                  Drops {plural(cleanup.drops, 'commit')} {base} doesn’t have{dropsNote(entry)}.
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

/**
 * The branches picked in the table, deleted together: local branches by `-d` and `-D`, each
 * remote's branches in one command. Copying only the merged ones needs no force.
 */
export function PickedSection({ entries, base, onClear }: { entries: readonly BranchEntry[]; base: string; onClear(): void }) {
  const deletions = entries.map((entry) => ({ entry, deletion: deletionOf(entry.info) })).filter((item): item is { entry: BranchEntry; deletion: Deletion } => item.deletion !== null);
  const all = commandsFor(deletions.map((item) => item.deletion));
  const safe = commandsFor(deletions.filter((item) => item.deletion.drops === 0).map((item) => item.deletion));
  const dropping = deletions.filter((item) => item.deletion.drops > 0);
  const notes = deletions.flatMap((item) => item.deletion.notes);

  return (
    <section aria-labelledby="picked-branches" className="flex flex-col gap-2 border-b border-zinc-200 p-4 text-sm dark:border-zinc-800" data-picked>
      <div className="flex items-center gap-2">
        <h2 id="picked-branches" className="flex-1 font-semibold">
          {plural(entries.length, 'branch', 'branches')} picked
        </h2>
        <button type="button" className="text-xs text-sky-700 hover:underline dark:text-sky-300" onClick={onClear}>
          Clear
        </button>
      </div>
      {all.length > 0 ? (
        <>
          <pre className="overflow-x-auto rounded bg-zinc-100 px-2 py-1.5 font-mono text-xs leading-5 dark:bg-zinc-900" data-picked-commands>
            {all.join('\n')}
          </pre>
          <div className="flex flex-wrap items-center gap-2">
            {dropping.length === 0 ? (
              <CopyButton text={all.join('\n')} label="Copy commands" />
            ) : (
              <>
                {safe.length > 0 && (
                  <CopyButton text={safe.join('\n')} label="Copy merged only" title={`Only the branches whose every commit is in ${base}: no force needed`} />
                )}
                <CopyButton text={all.join('\n')} label="Copy all (force)" title="Copies every command; some delete commits the base branch doesn’t have" danger />
              </>
            )}
          </div>
          {dropping.length > 0 && (
            <p role="note" className="text-xs text-rose-700 dark:text-rose-400" data-picked-drops>
              Drops commits {base} doesn’t have:{' '}
              {dropping.map((item) => `${item.entry.info.key} (${item.deletion.drops}${item.entry.status.maybe ? ', maybe merged' : ''})`).join(', ')}.
            </p>
          )}
        </>
      ) : (
        <p className={cx('text-xs', MUTED)}>Nothing to delete from here.</p>
      )}
      {notes.map((note) => (
        <p key={note} className={cx('text-xs', MUTED)}>
          {note}
        </p>
      ))}
    </section>
  );
}
