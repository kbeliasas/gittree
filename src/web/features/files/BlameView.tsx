import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';

import type { BlameChunk, BlameCommit, BlamePayload } from '../../../shared/api.ts';
import { errorMessage } from '../../components/Screens.tsx';
import { ApiError } from '../../lib/api.ts';
import { cx } from '../../lib/cx.ts';
import { dateTime, numberFormat, shortAge, shortSha } from '../../lib/format.ts';
import { FIND_KEYS, isFindNextShortcut, isFindShortcut } from '../../lib/platform.ts';
import { blameQuery } from '../../lib/queries.ts';
import { CopyButton } from '../details/DetailsPanel.tsx';
import { visiblePath } from '../details/FileList.tsx';
import { tokenStyles } from '../diff/DiffLines.tsx';
import { Notice } from '../diff/DiffPanel.tsx';
import { highlightInWorker, spansFor } from '../diff/highlight.ts';
import { findMatches, firstMatchFrom, MAX_MATCHES, type Match } from './find.ts';
import { contains, extendLines, linesLabel, type LineSpan } from './lines.ts';
import { agePosition, tintColor, tintWash } from './tint.ts';

export interface BlameOptions {
  /** `-w`, shared with the diff's Ignore whitespace. */
  ws: boolean;
  /** `-M -C`. */
  moves: boolean;
  /** Skip the commits `.git-blame-ignore-revs` lists. */
  skip: boolean;
}

interface BlameViewProps {
  repoId: string;
  /** The blamed commit. */
  sha: string;
  /** The file's name in that commit. */
  path: string;
  /** The blamed commit's author time: the new end of the age tint. */
  time: number;
  options: BlameOptions;
  onOptions(patch: Partial<BlameOptions>): void;
  /** Lines picked with the line numbers (in this version). */
  picked: LineSpan | null;
  /** Lines a line history traces, where they are in this version. */
  traced: LineSpan | null;
  onPick(lines: LineSpan | null): void;
  /** Clicking a commit in the gutter: its change to these lines (the user's pick). */
  onChunk(chunk: BlameChunk): void;
  /** ↶: blame at the parent the lines came from. */
  onBefore(chunk: BlameChunk): void;
  /** Starts a line history of the picked lines. */
  onTrace(lines: LineSpan): void;
  /** The picked lines on the hosting service. */
  permalink: { url: string; host: string } | null;
  /** Shows the commit's change instead (for files that can't be blamed). */
  onDiff(): void;
}

/** PLAN §8 blame: who last changed each line of the file as of the selected commit, tinted by age. */
export function BlameView(props: BlameViewProps) {
  const { repoId, sha, path, options } = props;
  // Changing an option keeps the lines on screen until the new blame is there.
  const query = useQuery({ ...blameQuery(repoId, sha, path, options), placeholderData: keepPreviousData });
  const data = query.data?.at === sha && query.data.path === path ? query.data : undefined;
  const [findOpen, setFindOpen] = useState(false);
  const blamed = data && !data.binary && data.lines.length > 0 ? data : null;

  let body: ReactNode;
  if (query.error && !data) {
    const tooLarge = query.error instanceof ApiError && query.error.code === 'file_too_large';
    body = (
      <Notice>
        Couldn’t blame the file: {errorMessage(query.error)}
        {tooLarge && <DiffButton onClick={props.onDiff} />}
      </Notice>
    );
  } else if (!data) {
    body = <Loading />;
  } else if (data.binary) {
    body = (
      <Notice>
        Binary file — no lines to blame.
        <DiffButton onClick={props.onDiff} />
      </Notice>
    );
  } else if (data.lines.length === 0) {
    body = <Notice>Empty file.</Notice>;
  } else {
    body = <BlameLines {...props} data={data} findOpen={findOpen} onFindOpen={setFindOpen} />;
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-blame={data ? 'ready' : 'loading'}>
      <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-zinc-200 px-3 py-1 text-xs dark:border-zinc-800">
        <h3 className="min-w-0 truncate font-mono font-semibold" title={path}>
          {visiblePath(path)}
        </h3>
        <CopyButton text={path} label="Copy path" />
        {blamed && <AgeLegend data={blamed} time={props.time} />}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {query.isPlaceholderData && <span className="text-zinc-500 dark:text-zinc-400">Updating…</span>}
          <label
            className="flex items-center gap-1.5 whitespace-nowrap"
            title="Lines moved within the file, or copied from files the same commit changed, keep the commit that first wrote them (git blame -M -C). Slower."
          >
            <input type="checkbox" checked={options.moves} onChange={(event) => props.onOptions({ moves: event.target.checked })} />
            Moved lines
          </label>
          {data?.ignoreRevs && (
            <label
              className="flex items-center gap-1.5 whitespace-nowrap"
              title={`.git-blame-ignore-revs lists ${plural(data.ignoreRevs.listed, 'commit')} (${data.ignoreRevs.found} in this repository): bulk reformatting and the like. Skipped, their lines go to the change before, marked ↷.`}
            >
              <input type="checkbox" checked={options.skip} onChange={(event) => props.onOptions({ skip: event.target.checked })} />
              Skip {plural(data.ignoreRevs.found, 'listed commit')}
            </label>
          )}
          {blamed && (
            <button
              type="button"
              className="rounded border border-zinc-300 px-2 py-0.5 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
              title="Find in this file"
              onClick={() => setFindOpen(true)}
            >
              Find <kbd className="font-sans text-zinc-500 dark:text-zinc-400">{FIND_KEYS}</kbd>
            </button>
          )}
        </div>
      </div>
      {body}
    </div>
  );
}

function Loading() {
  // Most files take a moment; long histories (and moved lines) longer, so say why.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 1500);
    return () => clearTimeout(timer);
  }, []);
  return <Notice>{slow ? 'Blaming… git is going through the file’s history.' : 'Blaming…'}</Notice>;
}

function DiffButton({ onClick }: { onClick(): void }) {
  return (
    <button
      type="button"
      className="mt-2 block rounded border border-zinc-300 px-2 py-1 text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
      onClick={onClick}
    >
      Show the change instead
    </button>
  );
}

function plural(count: number, one: string): string {
  return `${numberFormat.format(count)} ${count === 1 ? one : `${one}s`}`;
}

/** The newest end of the tint: the blamed commit, or a line's commit dated after it. */
function newestOf(data: BlamePayload, time: number): number {
  let newest = time;
  for (const commit of Object.values(data.commits)) newest = Math.max(newest, commit.authorTime);
  return newest;
}

function AgeLegend({ data, time }: { data: BlamePayload; time: number }) {
  const newest = newestOf(data, time);
  const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const stops = [0, 0.25, 0.5, 0.75, 1].map((position) => `${tintColor(position)} ${position * 100}%`).join(', ');
  return (
    <span
      className="flex shrink-0 items-center gap-1 text-zinc-500 dark:text-zinc-400"
      title={`Line age against the repository’s history: from its first commit (${day(data.since)}) to this commit (${day(newest)}), recent changes stretched out.`}
      data-age-legend
    >
      newer
      <span aria-hidden="true" className="h-2 w-16 rounded-sm" style={{ backgroundImage: `linear-gradient(to right, ${stops})` }} />
      older
    </span>
  );
}

/** Consecutive lines blamed on one commit (and with one skip mark): the gutter names the commit once. */
interface Block {
  sha: string;
  /** 0-based first line. */
  start: number;
  count: number;
  /** Its first porcelain group: where "show its change" and "blame before" go. */
  chunk: BlameChunk;
  ignored: boolean;
  unblamable: boolean;
  /** 0 new … 1 old, on the repository's history. */
  age: number;
}

function blocksOf(data: BlamePayload, newest: number): { blocks: Block[]; blockOf: Int32Array } {
  const blocks: Block[] = [];
  const blockOf = new Int32Array(data.lines.length);
  for (const chunk of data.chunks) {
    const ignored = chunk.ignored === true;
    const unblamable = chunk.unblamable === true;
    const last = blocks.at(-1);
    if (last && last.sha === chunk.sha && last.ignored === ignored && last.unblamable === unblamable) {
      last.count += chunk.count;
    } else {
      const time = data.commits[chunk.sha]?.authorTime ?? newest;
      blocks.push({ sha: chunk.sha, start: chunk.line - 1, count: chunk.count, chunk, ignored, unblamable, age: agePosition(time, newest, data.since) });
    }
    blockOf.fill(blocks.length - 1, chunk.line - 1, chunk.line - 1 + chunk.count);
  }
  return { blocks, blockOf };
}

interface BlameLinesProps extends BlameViewProps {
  data: BlamePayload;
  findOpen: boolean;
  onFindOpen(open: boolean): void;
}

function BlameLines(props: BlameLinesProps) {
  const { repoId, sha, path, data, picked, traced, findOpen, onFindOpen } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const newest = newestOf(data, props.time);
  const { blocks, blockOf } = useMemo(() => blocksOf(data, newest), [data, newest]);
  const text = useMemo(() => data.lines.join('\n'), [data]);
  const highlight = useQuery({
    queryKey: ['highlight', 'blame', repoId, sha, path],
    queryFn: () => highlightInWorker(path, [text]),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 60_000,
    structuralSharing: false,
    retry: false,
  });
  const styles = useMemo(() => tokenStyles(highlight.data), [highlight.data]);
  const [hovered, setHovered] = useState<string | null>(null);

  const virtualizer = useVirtualizer({
    count: data.lines.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 20,
    overscan: 40,
  });

  // Marked lines that came with the URL (a link, "show its change", a line history): scroll there
  // once. Lines picked here are already in view.
  const marked = picked ?? traced;
  const markKey = marked ? `${marked.start}-${marked.end}` : null;
  const shownMark = useRef<string | null>(null);
  useEffect(() => {
    if (!marked || shownMark.current === markKey) return;
    shownMark.current = markKey;
    virtualizer.scrollToIndex(Math.min(marked.start, data.lines.length) - 1, { align: 'center' });
  }, [marked, markKey, virtualizer, data.lines.length]);
  const pick = (line: number, extend: boolean) => {
    const next = picked && !extend && picked.start === line && picked.end === line ? null : extendLines(picked, line, extend);
    shownMark.current = next ? `${next.start}-${next.end}` : null;
    props.onPick(next);
  };

  const find = useFind(data.lines, findOpen, onFindOpen, (line) => virtualizer.scrollToIndex(line, { align: 'auto' }), () => virtualizer.getVirtualItems()[0]?.index ?? 0);

  return (
    <>
      {findOpen && <FindBar find={find} onClose={() => onFindOpen(false)} />}
      {picked && <PickedBar lines={picked} permalink={props.permalink} onTrace={() => props.onTrace(picked)} onClear={() => props.onPick(null)} />}
      <div
        ref={scrollRef}
        tabIndex={0}
        aria-label={`Blame of ${path}`}
        data-blame-lines
        data-highlighted={highlight.data ? highlight.data.lang : undefined}
        className="min-h-0 flex-1 overflow-y-auto font-mono text-xs leading-5 outline-none [--blame-gutter:9rem] md:[--blame-gutter:17rem]"
        style={{ '--digits': `${String(data.lines.length).length + 1.5}ch` } as CSSProperties}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && picked) {
            event.preventDefault();
            props.onPick(null);
          }
        }}
      >
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((item) => {
            const block = blocks[blockOf[item.index]!]!;
            const line = item.index + 1;
            return (
              <div
                key={item.key}
                data-index={item.index}
                ref={virtualizer.measureElement}
                className="absolute top-0 left-0 w-full"
                style={{ transform: `translateY(${item.start}px)` }}
              >
                <BlameRow
                  line={line}
                  text={data.lines[item.index]!}
                  block={block}
                  position={item.index - block.start}
                  commit={data.commits[block.sha]}
                  blamed={block.sha === sha}
                  hovered={hovered === block.sha}
                  marked={contains(picked, line) || contains(traced, line)}
                  tokens={highlight.data?.lines[0]?.[item.index]}
                  styles={styles}
                  matches={find.byLine.get(item.index)}
                  current={find.current?.line === item.index ? find.current : null}
                  onPick={pick}
                  onChunk={props.onChunk}
                  onBefore={props.onBefore}
                  onHover={setHovered}
                />
              </div>
            );
          })}
        </div>
      </div>
      <p className="shrink-0 border-t border-zinc-200 px-3 py-1.5 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
        Click a commit for its change, <span aria-hidden="true">↶</span> to blame before it · click a line number to pick it, Shift+click for a range ·{' '}
        <kbd>{FIND_KEYS}</kbd> find
      </p>
    </>
  );
}

interface BlameRowProps {
  /** 1-based. */
  line: number;
  text: string;
  block: Block;
  /** The line's place in its block: 0 names the commit, 1 shows its subject. */
  position: number;
  commit: BlameCommit | undefined;
  /** The block is the blamed commit's own change. */
  blamed: boolean;
  /** The pointer is over a block of the same commit. */
  hovered: boolean;
  marked: boolean;
  tokens: number[] | undefined;
  styles: ReturnType<typeof tokenStyles>;
  matches: readonly Match[] | undefined;
  current: Match | null;
  onPick(line: number, extend: boolean): void;
  onChunk(chunk: BlameChunk): void;
  onBefore(chunk: BlameChunk): void;
  onHover(sha: string | null): void;
}

const BlameRow = memo(function BlameRow(props: BlameRowProps) {
  const { line, text, block, position, commit, blamed, hovered, marked, tokens, styles, matches, current } = props;
  const time = commit?.authorTime;
  const summary = commit?.summary || '(no subject)';
  const skipped = block.ignored ? 'Blamed past a commit .git-blame-ignore-revs lists' : block.unblamable ? 'A commit .git-blame-ignore-revs lists added this line' : null;
  return (
    <div
      className={cx('grid grid-cols-[var(--blame-gutter)_var(--digits)_1fr]', position === 0 && line > 1 && 'border-t border-zinc-100 dark:border-zinc-800/80')}
      data-line={line}
      data-sha={block.sha}
      data-marked={marked || undefined}
    >
      <div
        className="relative flex min-w-0 items-center gap-1.5 border-r border-zinc-200 pr-1 pl-2.5 font-sans text-[11px] dark:border-zinc-800"
        style={{ background: hovered ? 'color-mix(in oklab, var(--age-new) 32%, transparent)' : tintWash(block.age) }}
        onMouseEnter={() => props.onHover(block.sha)}
        onMouseLeave={() => props.onHover(null)}
      >
        <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1" style={{ background: tintColor(block.age) }} />
        {position === 0 && (
          <>
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:underline"
              title={`${shortSha(block.sha)} ${summary}\n${commit?.author.name ?? ''}${time !== undefined ? ` · ${dateTime(time)}` : ''}${skipped ? `\n${skipped}` : ''}${commit?.boundary ? '\nThis shallow clone stops here: the line may be older.' : ''}\nClick: its change`}
              aria-label={`Show the change: ${shortSha(block.sha)} ${summary}`}
              data-chunk={block.sha}
              onClick={() => props.onChunk(block.chunk)}
            >
              <code className={cx('shrink-0 font-mono', blamed ? 'font-semibold text-sky-700 dark:text-sky-300' : 'text-zinc-600 dark:text-zinc-300')}>
                {shortSha(block.sha)}
              </code>
              <span className="hidden min-w-0 truncate md:inline">{commit?.author.name}</span>
              {skipped && (
                <span className="shrink-0 text-violet-700 dark:text-violet-400" aria-label={skipped}>
                  ↷
                </span>
              )}
              {commit?.boundary && <span className="shrink-0 text-zinc-500">^</span>}
            </button>
            {time !== undefined && (
              <span className="shrink-0 text-zinc-500 dark:text-zinc-400" title={dateTime(time)}>
                {shortAge(time)}
              </span>
            )}
            {block.chunk.previous && (
              <button
                type="button"
                className="shrink-0 rounded px-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-800 dark:text-zinc-500 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                title={`Blame before this change: at ${shortSha(block.chunk.previous.sha)}`}
                aria-label={`Blame before ${shortSha(block.sha)}`}
                data-before={block.sha}
                onClick={() => props.onBefore(block.chunk)}
              >
                ↶
              </button>
            )}
          </>
        )}
        {position === 1 && (
          <span className="hidden min-w-0 truncate text-zinc-500 md:inline dark:text-zinc-400" title={summary}>
            {summary}
          </span>
        )}
      </div>
      <button
        type="button"
        className={cx(
          'pr-2 text-right text-zinc-400 select-none hover:text-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-200',
          marked && 'line-mark text-zinc-700 dark:text-zinc-200',
        )}
        aria-label={`Line ${line}`}
        title="Pick this line; Shift+click picks a range"
        data-line-number={line}
        onClick={(event) => props.onPick(line, event.shiftKey)}
      >
        {line}
      </button>
      <Code text={text} tokens={tokens} styles={styles} matches={matches} current={current} marked={marked} />
    </div>
  );
});

function Code(props: { text: string; tokens: number[] | undefined; styles: BlameRowProps['styles']; matches: readonly Match[] | undefined; current: Match | null; marked: boolean }) {
  const { text, tokens, styles, matches, current, marked } = props;
  const spans = spansFor(text, styles ? tokens : undefined, matches ?? []);
  let offset = 0;
  return (
    <span className={cx('min-w-0 pr-3 pl-2 break-all whitespace-pre-wrap', marked && 'bg-[var(--line-mark)]')}>
      {spans.map((span, i) => {
        const start = offset;
        offset += span.text.length;
        const look = span.style >= 0 ? styles?.[span.style] : undefined;
        const content = (
          <span key={i} className={look?.className} style={look?.style}>
            {span.text}
          </span>
        );
        if (!span.changed) return content;
        const isCurrent = current !== null && current.start <= start && start < current.end;
        return (
          <mark key={i} className={cx('find', isCurrent && 'find-current')}>
            {content}
          </mark>
        );
      })}
    </span>
  );
}

function PickedBar(props: { lines: LineSpan; permalink: BlameViewProps['permalink']; onTrace(): void; onClear(): void }) {
  const { lines, permalink } = props;
  const label = linesLabel(lines);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-zinc-200 bg-amber-50 px-3 py-1 text-xs dark:border-zinc-800 dark:bg-amber-950/30" data-picked-lines>
      <span className="font-medium">{label[0]!.toUpperCase() + label.slice(1)}</span>
      <button
        type="button"
        className="rounded border border-zinc-300 bg-white px-2 py-0.5 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
        title="The commits that changed these lines, followed back through renames (git log -L)"
        onClick={props.onTrace}
      >
        History of {lines.start === lines.end ? 'this line' : 'these lines'}
      </button>
      {permalink && (
        <>
          <a
            className="rounded border border-zinc-300 bg-white px-2 py-0.5 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
            href={permalink.url}
            target="_blank"
            rel="noreferrer noopener"
            title={`Open ${label} at this commit on ${permalink.host}`}
          >
            {permalink.host} ↗
          </a>
          <CopyButton text={permalink.url} label="Copy link" />
        </>
      )}
      <button type="button" className="ml-auto rounded px-1.5 py-0.5 hover:bg-amber-100 dark:hover:bg-amber-900/50" aria-label="Clear the picked lines" title="Clear (Esc)" onClick={props.onClear}>
        ×
      </button>
    </div>
  );
}

interface Find {
  query: string;
  setQuery(query: string): void;
  matches: Match[];
  byLine: Map<number, Match[]>;
  /** Index into matches; -1 without any. */
  index: number;
  current: Match | null;
  step(by: 1 | -1): void;
  inputRef: RefObject<HTMLInputElement | null>;
}

/**
 * Find in file (extra taken in M6): Cmd+F opens the bar while blame is shown, since the browser's
 * own find only sees the lines rendered so far. Enter / Shift+Enter (and Cmd+G, F3) step through.
 */
function useFind(lines: readonly string[], open: boolean, onOpen: (open: boolean) => void, show: (line: number) => void, topLine: () => number): Find {
  const [query, setQuery] = useState('');
  const matches = useMemo(() => (open ? findMatches(lines, query) : []), [lines, query, open]);
  const [index, setIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const latest = useRef({ show, topLine, onOpen, open });
  latest.current = { show, topLine, onOpen, open };

  // A new query starts from where the view is.
  useEffect(() => {
    const first = firstMatchFrom(matches, latest.current.topLine());
    setIndex(first);
    if (first >= 0) latest.current.show(matches[first]!.line);
  }, [matches]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [open]);

  const step = (by: 1 | -1) => {
    if (matches.length === 0) return;
    const next = (index + by + matches.length) % matches.length;
    setIndex(next);
    latest.current.show(matches[next]!.line);
  };
  const stepRef = useRef(step);
  stepRef.current = step;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isFindShortcut(event)) {
        event.preventDefault();
        if (latest.current.open) {
          inputRef.current?.focus();
          inputRef.current?.select();
        } else latest.current.onOpen(true);
      } else if (latest.current.open && isFindNextShortcut(event)) {
        event.preventDefault();
        stepRef.current(event.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const byLine = useMemo(() => {
    const map = new Map<number, Match[]>();
    for (const match of matches) {
      const list = map.get(match.line);
      if (list) list.push(match);
      else map.set(match.line, [match]);
    }
    return map;
  }, [matches]);

  return { query, setQuery, matches, byLine, index, current: matches[index] ?? null, step, inputRef };
}

function FindBar({ find, onClose }: { find: Find; onClose(): void }) {
  const { query, matches, index } = find;
  const count = matches.length > MAX_MATCHES ? `${numberFormat.format(MAX_MATCHES)}+` : numberFormat.format(matches.length);
  const BUTTON = 'rounded px-1.5 py-0.5 hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800';
  return (
    <div role="search" className="flex shrink-0 items-center gap-2 border-b border-zinc-200 px-3 py-1 text-xs dark:border-zinc-800">
      <input
        ref={find.inputRef}
        type="search"
        aria-label="Find in file"
        placeholder="Find in file"
        className="w-56 rounded border border-zinc-300 bg-transparent px-2 py-0.5 dark:border-zinc-700"
        value={query}
        onChange={(event) => find.setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            find.step(event.shiftKey ? -1 : 1);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          }
        }}
      />
      <span className="min-w-20 text-zinc-500 tabular-nums dark:text-zinc-400" aria-live="polite" data-find-count>
        {query === '' ? '' : matches.length === 0 ? 'No matches' : `${numberFormat.format(index + 1)} of ${count}`}
      </span>
      <button type="button" className={BUTTON} aria-label="Previous match" title="Previous match (Shift+Enter)" disabled={matches.length === 0} onClick={() => find.step(-1)}>
        ↑
      </button>
      <button type="button" className={BUTTON} aria-label="Next match" title="Next match (Enter)" disabled={matches.length === 0} onClick={() => find.step(1)}>
        ↓
      </button>
      <button type="button" className={cx(BUTTON, 'ml-auto')} aria-label="Close find" title="Close (Esc)" onClick={onClose}>
        ×
      </button>
    </div>
  );
}
