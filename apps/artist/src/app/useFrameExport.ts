// File > Export Frame... and Copy Frame (ESCSUITE-568).
//
// Both draw the frame under the playhead with the export renderer
// (`core/exportFrame.ts`) at the project's resolution. Export Frame asks where
// to save where the browser has a save picker and downloads elsewhere, the
// way every ARTIST export does (`core/saveFile.ts`); Copy Frame puts the PNG on
// the clipboard and is offered only where the browser takes one there.
//
// Everything is read from the store at the click (`getState()`), not
// subscribed to: a `currentTime` subscription in `App` re-renders the editor
// on every playback tick (`App.rerender.test.tsx`).
import { useCallback, useRef, useState } from 'react';
import { useEditorStore } from '../store/projectStore';
import {
  PNG_FILE_TYPE,
  canCopyPng,
  copyPngToClipboard,
  frameFileName,
  renderFramePng,
  type FrameRequest,
} from '../core/exportFrame';
import {
  chooseSaveDestination,
  discardEmptyFile,
  errorMessage,
  mayPickSaveFile,
  writeBlobToFile,
  type SaveDestination,
} from '../core/saveFile';
import { downloadBlob } from '../utils/downloadBlob';
import type { ShowNotification } from './useNotification';

export interface FrameExportApi {
  /** Save the playhead's frame as a PNG. Does nothing while one is running or the timeline is empty. */
  exportFrame: () => Promise<void>;
  /** Copy the playhead's frame to the clipboard; absent where the browser cannot take a PNG there. */
  copyFrame?: () => Promise<void>;
  /** A frame is being drawn, saved or copied. */
  isExportingFrame: boolean;
}

/** The frame the playhead is on, as the store has it right now. */
function frameAtPlayhead(): (FrameRequest & { projectName: string }) | null {
  const { project, sourceVideos, currentTime } = useEditorStore.getState();
  if (project.timeline.clips.length === 0) return null;
  return {
    clips: project.timeline.clips,
    tracks: project.timeline.tracks,
    sourceVideos,
    time: currentTime,
    projectResolution: project.resolution,
    projectName: project.name,
  };
}

export function useFrameExport(showNotification: ShowNotification): FrameExportApi {
  const [isExportingFrame, setIsExportingFrame] = useState(false);
  // A ref as well as the state, so a second press in the same tick is caught.
  const runningRef = useRef(false);

  const begin = (): boolean => {
    if (runningRef.current) return false;
    runningRef.current = true;
    setIsExportingFrame(true);
    return true;
  };
  const end = () => {
    runningRef.current = false;
    setIsExportingFrame(false);
  };

  const exportFrame = useCallback(async () => {
    const frame = frameAtPlayhead();
    if (!frame || !begin()) return;
    try {
      const fileName = frameFileName(frame.projectName, frame.time);
      // The picker first, from the click itself: it needs the gesture's
      // activation, and drawing the frame awaits.
      let destination: SaveDestination = { kind: 'download' };
      if (mayPickSaveFile()) {
        try {
          destination = await chooseSaveDestination(fileName, PNG_FILE_TYPE);
        } catch (error) {
          showNotification(`Frame not saved: could not choose where to save: ${errorMessage(error)}`, 'error');
          return;
        }
        if (destination.kind === 'cancelled') return;
      }

      let png: Blob;
      try {
        png = await renderFramePng(frame);
      } catch (error) {
        // The picker already made the file: don't leave it empty on disk.
        if (destination.kind === 'file') await discardEmptyFile(destination.handle);
        showNotification(`Frame not saved: ${errorMessage(error)}`, 'error');
        return;
      }

      if (destination.kind === 'file') {
        try {
          await writeBlobToFile(destination.handle, png);
        } catch (error) {
          await discardEmptyFile(destination.handle);
          showNotification(`Frame not saved: ${errorMessage(error)}`, 'error');
          return;
        }
        showNotification(`Frame saved to ${destination.handle.name}.`, 'success');
      } else {
        downloadBlob(png, fileName);
        showNotification(`Frame exported as ${fileName}.`, 'success');
      }
    } finally {
      end();
    }
  }, [showNotification]);

  const copyFrame = useCallback(async () => {
    const frame = frameAtPlayhead();
    if (!frame || !begin()) return;
    try {
      // The clipboard write starts now, inside the click, with the PNG still
      // to come (`copyPngToClipboard`).
      await copyPngToClipboard(renderFramePng(frame));
      showNotification('Frame copied to the clipboard.', 'success');
    } catch (error) {
      showNotification(`Frame not copied: ${errorMessage(error)}`, 'error');
    } finally {
      end();
    }
  }, [showNotification]);

  // Asked once: whether the browser can take a PNG on the clipboard does not
  // change while the page is open.
  const [copySupported] = useState(canCopyPng);

  return { exportFrame, copyFrame: copySupported ? copyFrame : undefined, isExportingFrame };
}
