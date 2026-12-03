import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react';

import { DEFAULT_EXCLUDED_PATHS, SCAN_DEPTH, SettingsResponse, type ScanRootStatus } from '../../../shared/api.ts';
import { trimSlashes } from '../../../shared/paths.ts';
import { InlineError } from '../../components/Screens.tsx';
import { ApiError, sendJson } from '../../lib/api.ts';
import { cx } from '../../lib/cx.ts';
import { longAge, plural } from '../../lib/format.ts';
import { looksLikePath, tildify } from '../../lib/paths.ts';
import { dirsQuery, healthQuery, reposQuery, settingsQuery } from '../../lib/queries.ts';
import { useNow } from '../../lib/useNow.ts';
import { AppHeader } from '../repos/HomePage.tsx';
import { rescan } from '../repos/repos.ts';

const INPUT = 'w-full rounded border border-zinc-300 bg-transparent px-2 py-1 outline-none focus:border-sky-500 dark:border-zinc-700';
const BUTTON =
  'rounded border border-zinc-300 px-2.5 py-1 text-sm hover:bg-zinc-100 disabled:opacity-40 disabled:hover:bg-transparent dark:border-zinc-700 dark:hover:bg-zinc-800';
const LINK = 'text-sky-700 hover:underline disabled:opacity-50 dark:text-sky-300';

/** `/settings`: Settings outside a repository, from the home page. */
export function SettingsPage() {
  const health = useQuery(healthQuery()).data;
  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader version={health ? `v${health.version} · git ${health.git.version}` : null} />
      <main className="mx-auto w-full max-w-2xl px-4 py-8">
        <SettingsView />
      </main>
    </div>
  );
}

/** `/r/:id/settings`: the same, inside a repository's page. */
export function RepoSettingsView() {
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="mx-auto w-full max-w-2xl px-4 py-6">
        <SettingsView />
      </div>
    </div>
  );
}

/**
 * PLAN §8 Settings: scan roots, Jira, the Branches view's staleness thresholds and the paths Stats
 * leave out, saved to config.json (other keys in the file stay as they are).
 */
export function SettingsView() {
  const settings = useQuery(settingsQuery());
  // The revision this page saved: "Saved." outlives the form, which starts over after a save.
  const [savedRevision, setSavedRevision] = useState<string | null>(null);
  if (settings.isError) return <InlineError error={settings.error} />;
  if (!settings.data) return <p className="text-sm text-zinc-500">Loading settings…</p>;
  // A new revision (saved here, or reloaded after a hand edit) starts the form over.
  return (
    <SettingsForm
      key={settings.data.revision}
      settings={settings.data}
      justSaved={savedRevision === settings.data.revision}
      onSaved={setSavedRevision}
    />
  );
}

interface Draft {
  baseUrl: string;
  projectKeys: string;
  scanRoots: string[];
  /** Days, as typed. */
  agingAfterDays: string;
  staleAfterDays: string;
  /** One pattern per line, as typed. */
  excludedPaths: string;
}

function draftOf(settings: SettingsResponse): Draft {
  return {
    baseUrl: settings.jira.baseUrl ?? '',
    projectKeys: settings.jira.projectKeys.join(', '),
    scanRoots: settings.scanRoots,
    agingAfterDays: String(settings.staleness.agingAfterDays),
    staleAfterDays: String(settings.staleness.staleAfterDays),
    excludedPaths: settings.stats.excludedPaths.join('\n'),
  };
}

interface SettingsFormProps {
  settings: SettingsResponse;
  /** These settings are what this page just saved. */
  justSaved: boolean;
  onSaved(revision: string): void;
}

function SettingsForm({ settings, justSaved, onSaved }: SettingsFormProps) {
  const client = useQueryClient();
  const repos = useQuery(reposQuery()).data;
  const home = repos?.home ?? '';
  const [draft, setDraft] = useState<Draft>(() => draftOf(settings));
  const [fields, setFields] = useState<Readonly<Record<string, string>>>({});
  const [problem, setProblem] = useState<{ message: string; reload: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const baseUrlId = useId();
  const keysId = useId();
  const agingId = useId();
  const staleId = useId();
  const excludedId = useId();

  const initial = draftOf(settings);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const change = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  const save = async () => {
    setSaving(true);
    setProblem(null);
    setFields({});
    try {
      const next = await sendJson('PUT', '/api/settings', {
        schema: SettingsResponse,
        body: {
          revision: settings.revision,
          jira: { baseUrl: draft.baseUrl.trim() || null, projectKeys: draft.projectKeys.split(/[\s,]+/).filter(Boolean) },
          scanRoots: draft.scanRoots,
          staleness: { agingAfterDays: draft.agingAfterDays, staleAfterDays: draft.staleAfterDays },
          stats: { excludedPaths: draft.excludedPaths.split('\n') },
        },
      });
      onSaved(next.revision);
      client.setQueryData(settingsQuery().queryKey, next); // a new revision: the form starts over with what was saved
      void client.invalidateQueries({ queryKey: reposQuery().queryKey }); // changed roots are scanned again
      void client.invalidateQueries({ queryKey: ['stats'] }); // other excluded paths, other numbers
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length > 0) setFields(error.fields);
      setProblem({
        message: error instanceof Error ? error.message : String(error),
        reload: error instanceof ApiError && (error.code === 'settings_changed' || error.code === 'config_invalid'),
      });
    } finally {
      setSaving(false);
    }
  };

  const statusOf = (root: string) => repos?.scan.roots.find((status) => status.path === root);

  return (
    <form
      className="flex flex-col gap-6 text-sm"
      // The server checks every value and says what is wrong with each, in gittree's words.
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div>
        <h1 className="text-lg font-semibold">Settings</h1>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          Saved in <code>{tildify(settings.path, home)}</code>, which you can also edit by hand. gittree keeps any other settings in it.
        </p>
      </div>

      {settings.problems.length > 0 && (
        <div role="note" className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100" data-settings-problems>
          <p className="font-medium">Some of the file couldn’t be used:</p>
          <ul className="mt-1 list-disc pl-4">
            {settings.problems.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
      )}

      <section aria-labelledby={`${baseUrlId}-repos`} className="flex flex-col gap-2">
        <h2 id={`${baseUrlId}-repos`} className="font-semibold">
          Scan roots
        </h2>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Folders whose repositories the repository menu and the home page list: gittree looks {SCAN_DEPTH} folders deep, skipping hidden
          folders, dependencies (node_modules, vendor, venv) and build output.
        </p>
        <ul className="flex flex-col gap-1" aria-label="Scan roots">
          {draft.scanRoots.map((root, index) => (
            <li key={root} className="flex flex-col">
              <div className="flex items-center gap-2 rounded border border-zinc-200 px-2 py-1 dark:border-zinc-800">
                <code className="min-w-0 flex-1 truncate">{root}</code>
                <RootStatus status={statusOf(root)} saved={settings.scanRoots.includes(root)} />
                <button
                  type="button"
                  aria-label={`Remove ${root}`}
                  title="Remove this scan root (its repositories stay where they are)"
                  className="shrink-0 rounded px-1 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
                  onClick={() => change({ scanRoots: draft.scanRoots.filter((r) => r !== root) })}
                >
                  ✕
                </button>
              </div>
              <FieldError message={fields[`scanRoots.${index}`]} />
            </li>
          ))}
          {draft.scanRoots.length === 0 && <li className="text-xs text-zinc-500 dark:text-zinc-400">None yet.</li>}
        </ul>
        <AddRoot home={home} roots={draft.scanRoots} onAdd={(root) => change({ scanRoots: [...draft.scanRoots, root] })} />
        {repos && repos.scan.roots.length > 0 && <ScanLine scannedAt={repos.scan.scannedAt} />}
      </section>

      <section aria-labelledby={`${baseUrlId}-jira`} className="flex flex-col gap-3">
        <h2 id={`${baseUrlId}-jira`} className="font-semibold">
          Jira
        </h2>
        <Field id={baseUrlId} label="Base URL" error={fields['jira.baseUrl']} hint="Keys such as SHOP-123 link to <base URL>/browse/SHOP-123. Empty: keys are marked, not linked.">
          <input
            id={baseUrlId}
            type="url"
            inputMode="url"
            placeholder="https://acme.atlassian.net"
            className={INPUT}
            value={draft.baseUrl}
            onChange={(event) => change({ baseUrl: event.target.value })}
          />
        </Field>
        <Field
          id={keysId}
          label="Project keys"
          error={fields['jira.projectKeys']}
          hint="Only these keys are recognized, separated by commas. Empty: any ABC-123, except look-alikes such as UTF-8."
        >
          <input
            id={keysId}
            type="text"
            placeholder="SHOP, OPS"
            spellCheck={false}
            autoCapitalize="characters"
            className={INPUT}
            value={draft.projectKeys}
            onChange={(event) => change({ projectKeys: event.target.value })}
          />
        </Field>
      </section>

      <section aria-labelledby={`${baseUrlId}-branches`} className="flex flex-col gap-3">
        <h2 id={`${baseUrlId}-branches`} className="font-semibold">
          Branches
        </h2>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          The Branches view rates each branch by its last commit: active, then aging, then stale. Stale branches are the ones to look at
          when tidying up.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={agingId} label="Aging after" error={fields['staleness.agingAfterDays']} hint="Days without commits before a branch is aging.">
            <DaysInput id={agingId} value={draft.agingAfterDays} onChange={(agingAfterDays) => change({ agingAfterDays })} />
          </Field>
          <Field id={staleId} label="Stale after" error={fields['staleness.staleAfterDays']} hint="Days without commits before a branch is stale.">
            <DaysInput id={staleId} value={draft.staleAfterDays} onChange={(staleAfterDays) => change({ staleAfterDays })} />
          </Field>
        </div>
      </section>

      <section aria-labelledby={`${baseUrlId}-stats`} className="flex flex-col gap-3">
        <h2 id={`${baseUrlId}-stats`} className="font-semibold">
          Stats
        </h2>
        <Field
          id={excludedId}
          label="Excluded paths"
          error={fields['stats.excludedPaths']}
          hint="Lines changed in these paths don’t count in Stats. One pattern per line, as in .gitignore: *.lock matches files anywhere, dist/ folders anywhere, /docs/api/ from the top folder, ** any number of folders. A commit that changed only these paths still counts, without lines."
        >
          <textarea
            id={excludedId}
            rows={6}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className={cx(INPUT, 'font-mono text-xs')}
            value={draft.excludedPaths}
            onChange={(event) => change({ excludedPaths: event.target.value })}
          />
        </Field>
        {draft.excludedPaths.split('\n').map((line) => line.trim()).filter(Boolean).join('\n') !== DEFAULT_EXCLUDED_PATHS.join('\n') && (
          <button type="button" className={cx(LINK, 'self-start text-xs')} onClick={() => change({ excludedPaths: DEFAULT_EXCLUDED_PATHS.join('\n') })}>
            Use the defaults (lockfiles, build output, vendored code, minified files and source maps)
          </button>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
        <button type="submit" className={cx(BUTTON, 'font-medium')} disabled={!dirty || saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          className={BUTTON}
          disabled={!dirty || saving}
          onClick={() => {
            setDraft(initial);
            setFields({});
            setProblem(null);
          }}
        >
          Discard changes
        </button>
        {justSaved && !dirty && (
          <span role="status" className="text-xs text-emerald-700 dark:text-emerald-400">
            Saved.
          </span>
        )}
        {problem && (
          <span role="alert" className="text-xs text-red-700 dark:text-red-400" data-settings-error>
            {problem.message}{' '}
            {problem.reload && (
              <button type="button" className={LINK} onClick={() => void client.invalidateQueries({ queryKey: settingsQuery().queryKey })}>
                Reload settings (your changes here are dropped)
              </button>
            )}
          </span>
        )}
      </div>
    </form>
  );
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint: string; error?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {children}
      <FieldError message={error} />
      <p className="text-xs text-zinc-500 dark:text-zinc-400">{hint}</p>
    </div>
  );
}

function DaysInput({ id, value, onChange }: { id: string; value: string; onChange(value: string): void }) {
  return (
    <div className="flex items-center gap-2">
      <input
        id={id}
        type="text"
        inputMode="numeric"
        spellCheck={false}
        className={cx(INPUT, 'w-20 text-right tabular-nums')}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className="text-zinc-500 dark:text-zinc-400">days</span>
    </div>
  );
}

function FieldError({ message }: { message: string | undefined }) {
  if (!message) return null;
  return (
    <p className="text-xs text-red-700 dark:text-red-400" data-field-error>
      {message}
    </p>
  );
}

function RootStatus({ status, saved }: { status: ScanRootStatus | undefined; saved: boolean }) {
  const className = 'shrink-0 text-xs';
  if (!saved) return <span className={cx(className, 'text-zinc-500 dark:text-zinc-400')}>not saved yet</span>;
  if (!status) return null;
  if (status.problem) return <span className={cx(className, 'text-amber-700 dark:text-amber-400')}>{status.problem}</span>;
  return <span className={cx(className, 'text-zinc-500 dark:text-zinc-400')}>{plural(status.found, 'repository', 'repositories')}</span>;
}

function ScanLine({ scannedAt }: { scannedAt: number | null }) {
  const client = useQueryClient();
  const now = useNow(30_000);
  const [scanning, setScanning] = useState(false);
  return (
    <p className="text-xs text-zinc-500 dark:text-zinc-400">
      {scannedAt !== null && <>Scanned {longAge(scannedAt, now)} · </>}
      <button
        type="button"
        className={LINK}
        disabled={scanning}
        onClick={() => {
          setScanning(true);
          void rescan(client).finally(() => setScanning(false));
        }}
      >
        {scanning ? 'Scanning…' : 'Rescan'}
      </button>
    </p>
  );
}

/** A path field with folder suggestions (Tab completes, Enter adds). */
function AddRoot({ home, roots, onAdd }: { home: string; roots: readonly string[]; onAdd: (root: string) => void }) {
  const [text, setText] = useState('');
  const [active, setActive] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const pathMode = looksLikePath(text);
  const dirs = useQuery({ ...dirsQuery(text), enabled: pathMode, placeholderData: keepPreviousData });
  const suggestions = pathMode ? (dirs.data?.dirs ?? []) : [];
  useEffect(() => setActive(null), [text]);

  const add = () => {
    const root = trimSlashes(text.trim());
    if (root === '') return;
    if (!looksLikePath(root)) {
      setError('Use a full path, such as ~/code or /work.');
      return;
    }
    const written = home ? tildify(root, home) : root;
    if (!roots.includes(written)) onAdd(written);
    setText('');
    setError(null);
  };
  const complete = (path: string) => {
    setText(`${path}/`);
    setError(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && suggestions.length > 0) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current === null ? (step === 1 ? 0 : suggestions.length - 1) : (current + step + suggestions.length) % suggestions.length));
    } else if (event.key === 'Tab' && !event.shiftKey && suggestions.length > 0) {
      event.preventDefault();
      const pick = suggestions[active ?? 0];
      if (pick) complete(pick.path);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const pick = active === null ? undefined : suggestions[active];
      if (pick) complete(pick.path);
      else add();
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          aria-label="Folder to add as a scan root"
          placeholder="Add a folder: ~/code"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          className={INPUT}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="button" className={BUTTON} disabled={text.trim() === ''} onClick={add}>
          Add
        </button>
      </div>
      {error && <FieldError message={error} />}
      {suggestions.length > 0 && (
        <ul aria-label="Folder suggestions" className="max-h-48 overflow-auto rounded border border-zinc-200 py-0.5 dark:border-zinc-800">
          {suggestions.map((dir, index) => (
            <li key={dir.path}>
              <button
                type="button"
                className={cx(
                  'flex w-full items-baseline gap-2 px-2 py-0.5 text-left font-mono text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800',
                  index === active && 'bg-zinc-100 dark:bg-zinc-800',
                )}
                onClick={() => complete(dir.path)}
              >
                {dir.name}/{dir.repo && <span className="ml-auto font-sans text-[10px] text-zinc-500 uppercase">repository</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
