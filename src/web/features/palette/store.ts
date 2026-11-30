import { create } from 'zustand';

interface PaletteState {
  open: boolean;
  /** The palette's "Branches…" asked the History view to open its Branches picker. */
  branchesRequested: boolean;
}

/** Whether the Cmd+K palette is open; header buttons, the shortcut and the palette share it. */
export const usePalette = create<PaletteState>()(() => ({ open: false, branchesRequested: false }));

export function openPalette(): void {
  usePalette.setState({ open: true });
}

export function closePalette(): void {
  usePalette.setState({ open: false });
}

export function togglePalette(): void {
  usePalette.setState((state) => ({ open: !state.open }));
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
