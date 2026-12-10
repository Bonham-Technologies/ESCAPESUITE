// The folder setting's view of the take copies (ESCSUITE-579): where they
// stand (`core/folderCopyStatus.ts`), and a `beforeunload` guard that asks
// before the tab closes on a copy still being written.
import { useEffect, useSyncExternalStore } from 'react';
import {
  folderCopyStatus,
  subscribeFolderCopyStatus,
  type FolderCopyStatus,
} from '../core/folderCopyStatus';

export function useFolderCopyStatus(): FolderCopyStatus {
  return useSyncExternalStore(subscribeFolderCopyStatus, folderCopyStatus);
}

function askBeforeLeaving(event: BeforeUnloadEvent): void {
  event.preventDefault();
  // Chromium before 119 asks only when this is set as well.
  event.returnValue = '';
}

/**
 * While `active`, closing or reloading the tab asks first. The browser
 * words the prompt itself. Removed as soon as `active` turns false, and when
 * the component goes.
 */
export function useLeaveGuard(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    window.addEventListener('beforeunload', askBeforeLeaving);
    return () => window.removeEventListener('beforeunload', askBeforeLeaving);
  }, [active]);
}
