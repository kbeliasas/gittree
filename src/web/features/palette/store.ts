import { create } from 'zustand';

/** Everything (Cmd+K), or just the files and folders of one revision (Cmd+P, the file finder). */
export type PaletteMode = 'all' | 'files';

interface PaletteState {
  open: boolean;
  mode: PaletteMode;
  /** The palette's "Branches…" asked the History view to open its Branches picker. */
  branchesRequested: boolean;
}

/** Whether the Cmd+K palette (or the Cmd+P file finder) is open; header buttons, the shortcuts and the palette share it. */
export const usePalette = create<PaletteState>()(() => ({ open: false, mode: 'all', branchesRequested: false }));

export function openPalette(mode: PaletteMode = 'all'): void {
  usePalette.setState({ open: true, mode });
}

export function closePalette(): void {
  usePalette.setState({ open: false });
}

/** The shortcut again closes it; the other one switches to its mode. */
export function togglePalette(mode: PaletteMode = 'all'): void {
  usePalette.setState((state) => (state.open && state.mode === mode ? { open: false } : { open: true, mode }));
}

/** Asks the History view (now or once it shows) to open its Branches picker. */
export function requestBranches(): void {
  usePalette.setState({ branchesRequested: true });
}

/** The History view takes the request: true once per request. */
export function takeBranchesRequest(): boolean {
  if (!usePalette.getState().branchesRequested) return false;
  usePalette.setState({ branchesRequested: false });
  return true;
}
