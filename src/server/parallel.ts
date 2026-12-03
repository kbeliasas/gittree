/** Runs tasks, at most `limit` at once, yielding each result as it arrives. */
export async function* inParallel<T>(tasks: ReadonlyArray<() => Promise<T>>, limit: number): AsyncGenerator<T> {
  const running = new Map<number, Promise<readonly [number, T]>>();
  let next = 0;
  const launch = () => {
    const id = next++;
    const promise = tasks[id]!().then((value) => [id, value] as const);
    promise.catch(() => {}); // a failure surfaces through race() below
    running.set(id, promise);
  };
  while (next < tasks.length && running.size < limit) launch();
  while (running.size > 0) {
    const [id, value] = await Promise.race(running.values());
    running.delete(id);
    if (next < tasks.length) launch();
    yield value;
  }
}

/** `items` in batches: the first of `first` items, the rest of `size`. */
export function batches<T>(items: readonly T[], first: number, size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; ) {
    const end = start + (result.length === 0 ? first : size);
    result.push(items.slice(start, end));
    start = end;
  }
  return result;
}
