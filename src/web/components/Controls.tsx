import type { ReactNode } from 'react';

import { cx } from '../lib/cx.ts';

/** Toolbar controls shared by the views: an on/off button and a choice of a few options. */
export function Toggle(props: { on: boolean; onChange(on: boolean): void; title: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={props.on}
      title={props.title}
      className={cx(
        'shrink-0 rounded border px-2 py-0.5',
        props.on
          ? 'border-zinc-800 bg-zinc-800 text-white dark:border-zinc-200 dark:bg-zinc-200 dark:text-zinc-900'
          : 'border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800',
      )}
      onClick={() => props.onChange(!props.on)}
    >
      {props.children}
    </button>
  );
}

export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; title: string }>;
  onChange(value: T): void;
}) {
  return (
    <div role="group" aria-label={props.label} className="flex overflow-hidden rounded border border-zinc-300 dark:border-zinc-700">
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={props.value === option.value}
          title={option.title}
          className={cx(
            'px-2 py-0.5',
            props.value === option.value
              ? 'bg-zinc-800 text-white dark:bg-zinc-200 dark:text-zinc-900'
              : 'hover:bg-zinc-100 dark:hover:bg-zinc-800',
          )}
          onClick={() => props.onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
