// The "Save recordings to a folder" setting's state (ESCSUITE-530): whether the
// browser can offer it at all, which folder is chosen, and whether CRAFT may
// write there now. Read on mount and again whenever `core/recordingFolder.ts`
// says something changed (a folder chosen or forgotten, permission asked for,
// a copy that found the permission gone). The actions are the core module's
// own functions, called by the setting straight from its clicks.
import { useEffect, useState } from 'react';
import { canSaveToFolder, folderPermission, loadFolder, subscribeFolder } from '../core/recordingFolder';

export interface RecordingFolderState {
  /** False until the remembered folder has been read. */
  loaded: boolean;
  folder: FileSystemDirectoryHandle | null;
  permission: PermissionState | null;
}

export interface RecordingFolder extends RecordingFolderState {
  /** False where the browser has no directory picker: the setting is not drawn. */
  available: boolean;
}

export function useRecordingFolder(): RecordingFolder {
  const [available] = useState(canSaveToFolder);
  const [state, setState] = useState<RecordingFolderState>({ loaded: false, folder: null, permission: null });

  useEffect(() => {
    if (!available) return;
    let live = true;
    const read = async () => {
      const folder = await loadFolder();
      const permission = folder ? await folderPermission(folder) : null;
      if (live) setState({ loaded: true, folder, permission });
    };
    void read();
    const unsubscribe = subscribeFolder(() => void read());
    return () => {
      live = false;
      unsubscribe();
    };
  }, [available]);

  return { available, ...state };
}
