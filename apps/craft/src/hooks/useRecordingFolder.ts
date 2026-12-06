// The "Save recordings to a folder" setting's state (ESCSUITE-530): whether the
// browser can offer it at all, which folder is chosen, and whether CRAFT may
// write there now. Read on mount and again whenever `core/recordingFolder.ts`
// says something changed (a folder chosen or forgotten, permission asked for,
// a copy that found the permission gone).
import { useEffect, useRef, useState } from 'react';
import {
  allowFolder,
  canSaveToFolder,
  chooseFolder,
  folderPermission,
  forgetFolder,
  loadFolder,
  subscribeFolder,
} from '../core/recordingFolder';

export interface RecordingFolder {
  /** False where the browser has no directory picker: the setting is not drawn. */
  available: boolean;
  /** False until the remembered folder has been read. */
  loaded: boolean;
  folder: FileSystemDirectoryHandle | null;
  permission: PermissionState | null;
  /** Ask for a folder. Call from a click. Throws what the picker throws, but not a cancel. */
  choose: () => Promise<void>;
  /** Ask for write permission again. Call from a click. */
  allow: () => Promise<void>;
  forget: () => Promise<void>;
}

export function useRecordingFolder(): RecordingFolder {
  const [available] = useState(canSaveToFolder);
  const [state, setState] = useState<{
    loaded: boolean;
    folder: FileSystemDirectoryHandle | null;
    permission: PermissionState | null;
  }>({ loaded: false, folder: null, permission: null });
  // The latest read wins: an earlier one landing afterwards is dropped.
  const readToken = useRef(0);

  useEffect(() => {
    if (!available) return;
    let live = true;
    const read = async () => {
      const token = ++readToken.current;
      const folder = await loadFolder();
      const permission = folder ? await folderPermission(folder) : null;
      if (live && token === readToken.current) setState({ loaded: true, folder, permission });
    };
    void read();
    const unsubscribe = subscribeFolder(() => void read());
    return () => {
      live = false;
      unsubscribe();
    };
  }, [available]);

  const { folder } = state;
  return {
    available,
    ...state,
    // Each reaches the picker or the permission prompt before any await, so
    // the click's user activation is still there.
    choose: async () => {
      await chooseFolder();
    },
    allow: async () => {
      if (folder) await allowFolder(folder);
    },
    forget: forgetFolder,
  };
}
