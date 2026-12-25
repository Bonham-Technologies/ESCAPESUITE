import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useDialogBehaviour, useSingleKeyShortcuts } from '@escapesuite/shared/hooks';
import { holdScreenAwake } from '@escapesuite/shared/utils';
import { useEditorStore } from '../../store/projectStore';
import {
  exportToWebM,
  exportToMP4,
  exportToGIF,
  estimateGifBytes,
  hasMP4EncodeGlobals,
  isMP4ExportSupported,
  isWebMExportSupported,
  ExportAbortedError,
  ExportError,
  EXPORT_NO_VIDEO_CODEC_REASON,
  EXPORT_NO_WEBCODECS_REASON,
  MP4_NO_CODEC_REASON,
  WEBM_NO_CODEC_REASON,
  GIF_ALWAYS_AVAILABLE_NOTE,
  exportedWithoutSoundReason,
  noAudioNote,
} from '../../core/exporter';
import type { ExportFormatSupport, ExportResult, VideoExportFormat } from '../../core/exporter';
import {
  getResolution,
  gifFrameRate,
  resolutionForFormat,
  DEFAULT_GIF_FPS,
  GIF_FPS_OPTIONS,
  GIF_RESOLUTIONS,
  GIF_LONG_RANGE_SECONDS,
  GIF_LONG_RANGE_WARNING,
  TAB_VISIBLE_NOTE,
  calculateTimelineDuration,
  exportLengthReason,
  exportedLengthReason,
  EXPORT_TOO_LONG_REASON,
  VIDEO_EXPORT_FRAME_RATE,
  formatExportLog,
  projectHasAudio as computeProjectHasAudio,
} from '../../core/exportTypes';
import { LOUDNESS_TARGETS, formatLoudnessSummary, loudnessTargetOrOff } from '../../core/loudness';
import {
  BYTES_PER_MB,
  FIT_UNDER_MB_CHOICES,
  MAX_FIT_UNDER_BYTES,
  MIN_FIT_UNDER_BYTES,
  exportBitrates,
  fitUnder,
  fitUnderBytesOrOff,
  formatMegabytes,
  largestResolutionThatFits,
  targetSizeUnreachableReason,
} from '../../core/fitSize';
import type { ExportSizeInput, FitFormat } from '../../core/fitSize';
import type { LoudnessTarget } from '../../core/loudness';
import { shouldAnnounceProgress } from './progressAnnouncement';
import { sectionOnTimeline, sectionPastEndReason } from './sectionRange';
import { registerLiveExport, clearLiveExport } from './liveExport';
import type { ProgressAnnouncement } from './progressAnnouncement';
import { getSetting, setSetting } from '../../core/storage';
import { analytics } from '../../utils/analytics';
import { sendMessage } from '../../utils/integration';
import { downloadBlob } from '../../utils/downloadBlob';
import {
  FileWriteError,
  chooseSaveDestination,
  chooseSaveFolder,
  errorMessage,
  fileSafeName,
  fileWriteError,
  freeBaseName,
  mayPickFolder,
  mayPickSaveFile,
  openFileSink,
  writeBlobToFile,
} from '../../core/saveFile';
import type { FileSink, FolderDestination, SaveDestination, SaveFileType } from '../../core/saveFile';
import { buildPlayerPage, cuesInRange } from '../../core/playerPage';
import { serializeCaptions } from '../../core/captions';
import { captionCuesOf, checkCaptions, hardToReadCount, hardToReadText } from '../../core/captionCheck';
import { buildYoutubeChapters } from '../../utils/youtubeChapters';
import type { YoutubeChapters } from '../../utils/youtubeChapters';
import type { CaptionCue, CaptionFormat } from '../../core/captions';
import { languageName } from '../../core/transcriptionLanguage';
import type { ExportOptions, ExportProgress } from '../../store/types';
import { formatTime, formatFileSize } from '../../utils/timeUtils';
import styles from './ExportDialog.module.css';

/**
 * What the progress line calls each phase. Shown in capitals, so the one
 * phase with a hyphenated identifier gets words (ESCSUITE-301); every other
 * phase is its own label.
 */
const PHASE_LABELS: Record<ExportProgress['phase'], string> = {
  preparing: 'preparing',
  'measuring-loudness': 'Measuring loudness',
  encoding: 'encoding',
  muxing: 'muxing',
  complete: 'complete',
  error: 'error',
};

/**
 * A resolution dropdown option's label, with its actual output dimensions
 * spelled out. Since ESCSUITE-94 a preset follows the *project's* aspect, so a
 * bare "720p" says too little (720×1280 on a 9:16 project since ESCSUITE-637,
 * 960×720 on a 4:3 one) — printing the dimensions makes the rule self-evident
 * (ESCSUITE-111).
 */
function resolutionOptionLabel(
  label: string,
  preset: ExportOptions['resolution'],
  projectResolution: { width: number; height: number }
): string {
  const { width, height } = getResolution(preset, projectResolution.width, projectResolution.height, projectResolution);
  return `${label} — ${width}×${height}`;
}

/** The resolution presets a format offers, in the order the dropdown lists them. */
const VIDEO_RESOLUTIONS: readonly ExportOptions['resolution'][] = ['project', '1080p', '720p', '480p'];

/**
 * The video presets offered for this project. On a project taller than wide a
 * preset scales the short side (ESCSUITE-637), so the one that comes out at the
 * project's own size — 1080p of 1080×1920 — would be "Project" listed twice,
 * and is left out. Landscape and square projects keep the whole list.
 */
function videoResolutionsFor(
  projectResolution: { width: number; height: number }
): readonly ExportOptions['resolution'][] {
  if (projectResolution.height <= projectResolution.width) return VIDEO_RESOLUTIONS;
  const { width, height } = projectResolution;
  const project = getResolution('project', width, height, projectResolution);
  return VIDEO_RESOLUTIONS.filter((preset) => {
    if (preset === 'project') return true;
    const size = getResolution(preset, width, height, projectResolution);
    return size.width !== project.width || size.height !== project.height;
  });
}

/** A preset's dropdown label — `'project'` reads as "Project", the rest as themselves. */
function resolutionPresetLabel(preset: ExportOptions['resolution']): string {
  return preset === 'project' ? 'Project' : preset;
}

/** What each normalise-to-target option is for, after its LUFS figure (ESCSUITE-292). */
const LOUDNESS_TARGET_USES: Record<LoudnessTarget, string> = {
  [-14]: 'streaming',
  [-16]: 'podcast/mobile',
  [-23]: 'broadcast',
};

/** One caption track's sidecar (ESCSUITE-473): its row label, file name (no extension) and cues. */
interface CaptionSidecar {
  id: string;
  label: string;
  /** The track's language, when known (ESCSUITE-564: the player page's track language). */
  language?: string;
  name: string;
  cues: CaptionCue[];
}

/** The sidecar files' MIME types (ESCSUITE-293). */
const CAPTION_MIME_TYPES: Record<CaptionFormat, string> = {
  srt: 'application/x-subrip',
  vtt: 'text/vtt',
};

/** Each format's entry in the save picker's type list (ESCSUITE-470). */
const EXPORT_FILE_TYPES: Record<ExportOptions['format'], SaveFileType> = {
  webm: { description: 'WebM video', accept: { 'video/webm': ['.webm'] } },
  mp4: { description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } },
  gif: { description: 'GIF animation', accept: { 'image/gif': ['.gif'] } },
};

/** The visible length notices the disabled downloads point at (ESCSUITE-385). */
const LENGTH_REASON_ID = 'export-length-reason';
const FULL_LENGTH_REASON_ID = 'export-full-length-reason';
const CHAPTERS_EMPTY_ID = 'export-chapters-empty';

/**
 * The quick export: the buttons above Advanced options export these, whatever
 * Advanced holds (ESCSUITE-632). Each one's accessible name says so after its
 * visible words, so it never shares a name with the advanced button, and a
 * line under them says it on screen.
 */
const QUICK_EXPORT_OPTIONS = { format: 'webm', quality: 'medium', resolution: 'project' } as const;
const QUICK_EXPORT_NAME_SETTINGS = 'Medium, no size limit';
const QUICK_EXPORT_NOTE =
  'Quick export: WebM at Medium quality and the project’s size, with no size limit. Advanced options exports with its own settings.';
/**
 * Why the quick export is off while a File size limit is chosen: a click on it
 * would ignore the limit (ESCSUITE-632).
 */
const QUICK_EXPORT_LIMIT_REASON =
  'File size is set, and the quick export has no size limit. Export with the button under Advanced options, which keeps to it, or set File size to No limit.';
/**
 * The same with In and Out points set: the button under Advanced options then
 * exports the section, so the full video has no way to keep to the limit and
 * the line says so rather than sending Export Full Video there.
 */
const QUICK_EXPORT_LIMIT_REASON_SECTION =
  'File size is set, and the quick export has no size limit. The button under Advanced options keeps to it and exports the section. To export the full video, set File size to No limit.';
const QUICK_LIMIT_REASON_ID = 'export-quick-limit-reason';

/** The ids an `aria-describedby` lists, or none. */
function describedByIds(...ids: (string | false | null | undefined)[]): string | undefined {
  const listed = ids.filter((id): id is string => typeof id === 'string' && id !== '');
  return listed.length > 0 ? listed.join(' ') : undefined;
}

/** A section wholly past the timeline's end has no chapters (ESCSUITE-519). */
const NO_CHAPTERS: YoutubeChapters = { chapters: [], text: '', warnings: [] };

/**
 * How to set a section, from the keys `useAppKeyboardShortcuts` binds: I and O
 * set the in and out points at the playhead (ESCSUITE-385). With those keys
 * switched off (ESCSUITE-663), from the toolbar's buttons for the same.
 */
const SECTION_KEYS_HINT =
  'Close this dialog, then press I on the timeline to set the in point and O to set the out point at the playhead.';
const SECTION_BUTTONS_HINT =
  'Close this dialog, then use the Set in point and Set out point buttons above the timeline to mark a section at the playhead.';

/** A length reason as the dialog says it: a sentence, plus how to set a section when it is too long. */
function lengthNoticeText(reason: string, singleKeysOn: boolean): string {
  if (reason !== EXPORT_TOO_LONG_REASON) return `${reason}.`;
  return `${reason}. ${singleKeysOn ? SECTION_KEYS_HINT : SECTION_BUTTONS_HINT}`;
}

/**
 * The words on an export button (ESCSUITE-498): "Export WebM…" where a click
 * opens the save picker (`mayPickSaveFile`), whose ellipsis says a dialog
 * follows; "Download WebM" where the export downloads. Its accessible name is
 * the same words, and the quick export's goes on to say what it exports
 * (ESCSUITE-632).
 */
function exportButtonLabel(format: 'WebM' | 'MP4' | 'GIF', pickerMayOpen: boolean): string {
  return pickerMayOpen ? `Export ${format}…` : `Download ${format}`;
}

/** What the finished screen says about the file that was written (ESCSUITE-674). */
interface CompletedExport {
  name: string;
  /** The size in words, with the File size limit beside it when one was set. */
  size: string;
}

/**
 * A finished file's size in the File size limit's own unit (1 MB = 1,000,000
 * bytes), in KB below 100 KB, where that unit would round to "0 MB".
 */
function fileSizeText(bytes: number): string {
  return bytes < 100_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : formatMegabytes(bytes);
}

interface ExportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  timeRange?: { start: number; end: number };
  /**
   * Open "Check captions" (ESCSUITE-569). The Captions row's count links to
   * it: the dialog closes first, as Cancel closes it. Without it the count
   * shows with no link.
   */
  onCheckCaptions?: () => void;
}

interface LastExportSettings {
  format: ExportOptions['format'];
  quality: ExportOptions['quality'];
  resolution: ExportOptions['resolution'];
  /** GIF only, and absent from every setting saved before ESCSUITE-34. */
  fps?: ExportOptions['fps'];
  /** Absent for off, and from every setting saved before ESCSUITE-292. */
  loudnessTarget?: ExportOptions['loudnessTarget'];
  /** Absent for no limit, and from every setting saved before ESCSUITE-609. */
  fitUnderBytes?: number;
}

/** Whether a target is one of the File size list's ready-made ones. */
function isListedTarget(bytes: number): boolean {
  return (FIT_UNDER_MB_CHOICES as readonly number[]).includes(bytes / BYTES_PER_MB);
}

/** A target as the Custom field shows it, in MB. */
function megabytesText(bytes: number): string {
  return String(bytes / BYTES_PER_MB);
}

/** What the Custom field's text asks for, in bytes, or `undefined` when it is no size the list accepts. */
function customTargetBytes(text: string): number | undefined {
  const mb = text.trim() === '' ? NaN : Number(text);
  return fitUnderBytesOrOff(Math.round(mb * BYTES_PER_MB));
}

const CUSTOM_FIT_RANGE_REASON = `Enter a size from ${MIN_FIT_UNDER_BYTES / BYTES_PER_MB} to ${MAX_FIT_UNDER_BYTES / BYTES_PER_MB} MB.`;

export function ExportDialog({ isOpen, onClose, timeRange: timeRangeProp, onCheckCaptions }: ExportDialogProps) {
  const clips = useEditorStore((state) => state.project.timeline.clips);
  const tracks = useEditorStore((state) => state.project.timeline.tracks);
  const sourceVideos = useEditorStore((state) => state.sourceVideos);
  const projectName = useEditorStore((state) => state.project.name);
  const { on: singleKeysOn } = useSingleKeyShortcuts('escapeartist');
  const projectResolution = useEditorStore((state) => state.project.resolution);
  const inPoint = useEditorStore((state) => state.inPoint);
  const outPoint = useEditorStore((state) => state.outPoint);
  const markers = useEditorStore((state) => state.markers);
  // ESCSUITE-498: the export buttons say Export where a click opens the save
  // picker, Download where it downloads.
  const pickerMayOpen = mayPickSaveFile();
  // ESCSUITE-564: "Player page" writes `<name>.html` beside a WebM or MP4.
  // Where a folder picker may open, both files go into the folder picked;
  // elsewhere they are two downloads. A GIF export never writes one.
  const [playerPage, setPlayerPage] = useState(false);
  const videoPickerMayOpen = playerPage ? mayPickFolder() : pickerMayOpen;

  // Use prop timeRange if provided, otherwise derive from in/out points.
  // Memoised so handleExport, which lists it as a dependency, is not rebuilt
  // on every render.
  const selectedRange = useMemo(
    () =>
      timeRangeProp ??
      (inPoint !== null && outPoint !== null
        ? { start: Math.min(inPoint, outPoint), end: Math.max(inPoint, outPoint) }
        : undefined),
    [timeRangeProp, inPoint, outPoint]
  );
  // ESCSUITE-519: the section as it lies on the timeline. An edit that
  // shortens the timeline (a clip sped up, one removed) leaves the in and out
  // points where they were, and the exporters fill whatever lies past the end
  // with black and silence. A section that straddles the end is clamped to
  // it; one wholly past the end has nothing to export (`timeRange` is then
  // undefined while `selectedRange` is set) and the dialog says why. One that
  // reaches the end but starts less than a frame before it is refused the
  // same way (ESCSUITE-526). The frame is the video exporters' (30 fps), the
  // fastest any format encodes at, so a section kept holds at least a frame
  // in every format.
  const timelineSeconds = calculateTimelineDuration(clips);
  const timeRange = useMemo(
    () =>
      selectedRange
        ? sectionOnTimeline(selectedRange, timelineSeconds, VIDEO_EXPORT_FRAME_RATE) ?? undefined
        : undefined,
    [selectedRange, timelineSeconds]
  );
  const sectionPastEnd = selectedRange !== undefined && timeRange === undefined;
  // What the section button and the chapters' Section choice say: the clamped
  // range, or the selected one when none of it is on the timeline.
  const shownRange = timeRange ?? selectedRange;

  // ESCSUITE-609: the File size list's Custom… entry and its field's text,
  // kept as typed; `advancedOptions.fitUnderBytes` holds what it means.
  const [fitCustom, setFitCustom] = useState(false);
  const [fitCustomText, setFitCustomText] = useState('');
  const [advancedOptions, setAdvancedOptions] = useState<ExportOptions>({
    format: 'webm',
    quality: 'medium',
    resolution: 'project',
    fps: DEFAULT_GIF_FPS,
  });
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Set alongside `error` only when the failed run was WebM, the failure was
  // an ExportError (a diagnosed codec problem, not an abort or a generic
  // crash) and MP4 is actually available — the WebM-side mirror of MP4's own
  // "Try WebM Instead" recovery (ESCSUITE-29 Mechanism 1), offered inline
  // rather than replacing the dialog with a dedicated screen, since WebM is
  // already this dialog's own default/fallback format.
  const [offerMp4Fallback, setOfferMp4Fallback] = useState(false);
  const [mp4FailedError, setMp4FailedError] = useState<string | null>(null);
  // The completion screen's "exported without sound" sentence, or null. Built
  // from the finished export's own result rather than from the probe — the file
  // that was just handed over is the authority on what is in it — and only for
  // a run that actually lost something: see where it is set (ESCSUITE-175).
  const [exportedWithoutSound, setExportedWithoutSound] = useState<string | null>(null);

  // The export currently in flight, if any — the only thing Cancel, ×, and
  // Escape can actually abort. Cleared both by a run's own `finally` (once
  // it finishes) and by handleCancel, so it always names "the run that still
  // needs stopping" and never a stale one — which is not the same question
  // as "am I still the run being displayed" below.
  const abortControllerRef = useRef<AbortController | null>(null);
  // The run whose screen wake lock is actually held (ESCSUITE-474), or null.
  // Keyed by run so a cancelled export's late release cannot clear a newer one.
  const [awakeRun, setAwakeRun] = useState<AbortController | null>(null);
  // Identity of the most recently *started* export. Unlike abortControllerRef,
  // this is never cleared by a run's own completion — only overwritten when a
  // *newer* run starts, and explicitly nulled by handleCancel so a cancelled
  // run's late callbacks cannot resurrect its own progress either. A run's
  // async continuation compares against this to tell whether it is still the
  // one the user is looking at, so its own completion or cancellation never
  // makes it look current to itself again later.
  const latestExportRef = useRef<AbortController | null>(null);
  // The finished file's name and size, or null until the export is done
  // (ESCSUITE-674). The dialog then stays until it is closed, and Done takes
  // focus: once, since each run sets this once.
  const [completed, setCompleted] = useState<CompletedExport | null>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (completed) doneRef.current?.focus();
  }, [completed]);

  // What the live region is saying, and what the throttle has already said
  // (ESCSUITE-215). Refs rather than state on purpose: every progress report
  // already calls setProgress, so the render that will show a new
  // announcement is the one that report schedules anyway — a second piece of
  // state would buy nothing and risk a second render per encoded frame, which
  // is exactly what the export-dialog render pins exist to prevent. Both are
  // written immediately before that setProgress, never during render.
  const announcedRef = useRef<ProgressAnnouncement | null>(null);
  const announcementRef = useRef('');

  // Both formats' support is a real codec probe (ESCSUITE-22/29 for WebM,
  // ESCSUITE-175 for MP4) rather than a boolean read of which globals exist, so
  // neither can be answered synchronously at render time. Optimistic until the
  // probes resolve: a user in Chrome/Edge (by far the common case) never sees a
  // button flash disabled-then-enabled or a note flash in and out, and a user a
  // probe does disable sees it happen within one effect tick of the dialog
  // opening, well before they could have clicked anything.
  const [webmSupport, setWebmSupport] = useState<ExportFormatSupport>({ video: true, audio: true });
  const [mp4Support, setMp4Support] = useState<ExportFormatSupport>({ video: true, audio: true });
  const webmSupported = webmSupport.video;
  const mp4Supported = mp4Support.video;

  // Whether this project has anything that could carry sound — the rule, and
  // the one direction it errs in, are documented on `projectHasAudio` in
  // `core/exportTypes.ts`, which the headless render shares (ESCSUITE-312).
  const projectHasAudio = useMemo(
    () => computeProjectHasAudio(clips, tracks, sourceVideos),
    [clips, tracks, sourceVideos]
  );

  // ESCSUITE-609: what a WebM or MP4 export would weigh, and the bitrates a
  // File size target derives. The same inputs the exporter resolves its
  // bitrates from (`exportBitrates` in `core/fitSize.ts`): the length that
  // will be encoded, the output size, and whether the format will carry sound
  // here. GIF has no target; its own estimate is further down.
  const fitTarget = advancedOptions.format === 'gif' ? undefined : advancedOptions.fitUnderBytes;
  const exportSeconds = timeRange ? timeRange.end - timeRange.start : selectedRange ? 0 : timelineSeconds;
  const outputSize = getResolution(
    advancedOptions.resolution,
    projectResolution.width,
    projectResolution.height,
    projectResolution
  );
  const sizeInput = (format: FitFormat): ExportSizeInput => ({
    format,
    seconds: exportSeconds,
    width: outputSize.width,
    height: outputSize.height,
    hasAudio: projectHasAudio && (format === 'mp4' ? mp4Support.audio : webmSupport.audio),
  });
  // Under a target the probe asks about the bitrate the export will use, so
  // the dialog and the exporter never disagree on support (the exporter probes
  // the same value, constant-bitrate first). No target, or one that does not
  // fit (the export is refused anyway): the preset's probe, as before.
  const fitProbeBitrate = (format: FitFormat): number | undefined => {
    if (fitTarget === undefined || exportSeconds <= 0) return undefined;
    const plan = fitUnder(fitTarget, sizeInput(format));
    return plan.fits ? plan.videoBitrate : undefined;
  };
  const webmFitBitrate = fitProbeBitrate('webm');
  const mp4FitBitrate = fitProbeBitrate('mp4');

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    // Probe at the size the export will actually use once a preset is
    // chosen, not the raw project resolution (review round 1, MINOR 2): a
    // project whose native size this browser cannot configure but whose
    // 720p/480p preset it can should not read as unsupported. Re-runs
    // whenever the chosen resolution preset changes, not on every render —
    // `advancedOptions.resolution` is the only part of `advancedOptions` in
    // the dependency list.
    // Built from the two primitives already in the dependency list below,
    // rather than closing over `projectResolution` itself, so this effect's
    // only real inputs are the ones listed — a fresh object every render
    // would otherwise still need the object itself in the deps, which is
    // exactly the per-render re-probe this is written to avoid.
    const probeResolution = { width: projectResolution.width, height: projectResolution.height };
    const { width, height } = getResolution(
      advancedOptions.resolution,
      probeResolution.width,
      probeResolution.height,
      probeResolution
    );
    // Without a target the probes are called exactly as before ESCSUITE-609.
    const webmProbe =
      webmFitBitrate === undefined
        ? isWebMExportSupported(width, height)
        : isWebMExportSupported(width, height, { videoBitrate: webmFitBitrate });
    const mp4Probe =
      mp4FitBitrate === undefined
        ? isMP4ExportSupported(width, height)
        : isMP4ExportSupported(width, height, { videoBitrate: mp4FitBitrate });
    webmProbe.then((support) => {
      if (!cancelled) setWebmSupport(support);
    });
    // One effect, one `cancelled` flag, two probes: they key on exactly the same
    // inputs (is the dialog open, the project's size, the chosen preset), so
    // splitting them would mean two effects with identical dependency lists and
    // two stale-answer guards to keep in step.
    mp4Probe.then((support) => {
      if (!cancelled) setMp4Support(support);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, projectResolution.width, projectResolution.height, advancedOptions.resolution, webmFitBitrate, mp4FitBitrate]);

  // Neither *video* format can be exported — no WebCodecs in this browser at
  // all (Firefox/Safari before their recent VideoEncoder support, or any
  // browser with it disabled). Both primary buttons are disabled below, with
  // this sentence shown in the main body rather than behind the collapsed
  // Advanced panel — the ESCSUITE-22 fix for the dialog offering an enabled
  // "Download WebM" button that silently failed as soon as it was clicked.
  // Since ESCSUITE-34 it is no longer a dead end: GIF needs no WebCodecs, so
  // the alert carries GIF_ALWAYS_AVAILABLE_NOTE beside it and the GIF radio
  // stays enabled. Hence the rename — "neither format" stopped being true the
  // moment a format that needs no WebCodecs existed.
  const noVideoFormatSupported = !mp4Supported && !webmSupported;

  // When *neither* video format can be encoded there is one reason, not two:
  // each format's own sentence names the other as the way out, and with both
  // gone both halves would be lies. Which of the two it is depends on whether
  // WebCodecs is here at all (ESCSUITE-175) — before MP4 had a real probe this
  // state could only mean the globals were missing, so it said so unconditionally
  // and would now be wrong for a browser that has WebCodecs and no usable codec.
  const bothVideoFormatsBlockedReason = !noVideoFormatSupported
    ? null
    : hasMP4EncodeGlobals()
      ? EXPORT_NO_VIDEO_CODEC_REASON
      : EXPORT_NO_WEBCODECS_REASON;

  // Why the WebM-flavoured buttons (primary + advanced) are disabled, or
  // null when WebM is offered. Mirrors `separateTracksBlockedReason` in
  // ESCAPECRAFT: the browser's answer either way, worded for what WebM
  // specifically needs — VP9/VP8 — distinct from "no WebCodecs at all".
  const webmBlockedReason = webmSupported
    ? null
    : bothVideoFormatsBlockedReason ?? WEBM_NO_CODEC_REASON;

  // The same question for MP4, which ESCSUITE-175 gave an answer to for the
  // first time: `isMP4ExportSupported` used to read globals only, so a browser
  // with WebCodecs and no H.264 encoder had nothing to show up front and found
  // out mid-export.
  // A refusal the probe traced to the output size rather than the browser
  // (ESCSUITE-237: H.264 refused at this preset, accepted at 1280x720) says so
  // in its own words — `MP4_NO_CODEC_REASON` would claim a browser that encodes
  // H.264 cannot.
  const mp4BlockedReason = mp4Supported
    ? null
    : bothVideoFormatsBlockedReason ?? mp4Support.outputSizeReason ?? MP4_NO_CODEC_REASON;

  // A format whose picture this browser can encode but whose sound it cannot:
  // H.264 without AAC (Firefox 155, measured 2026-10-02), or VP9/VP8 without
  // Opus. The format stays offered and this says what the trade is. Not shown
  // for GIF, which has its own "no sound" line, and not shown for a format that
  // is refused outright — there is no silent export to warn about then.
  //
  // Each note names the *other* format as the way out only when that one really
  // would keep the sound: a browser with no `AudioEncoder` at all reaches this
  // with both formats silent, and two notes each pointing at the other would
  // each be wrong (the audio-side twin of `EXPORT_NO_VIDEO_CODEC_REASON`).
  const silentFormatNotes = ((): string[] => {
    if (advancedOptions.format === 'gif') return [];
    const notes: string[] = [];
    const isSilent = (s: ExportFormatSupport) => s.video && !s.audio;
    const keepsAudio = (s: ExportFormatSupport) => s.video && s.audio;
    if (isSilent(mp4Support)) notes.push(noAudioNote('mp4', keepsAudio(webmSupport)));
    if (isSilent(webmSupport)) notes.push(noAudioNote('webm', keepsAudio(mp4Support)));
    return notes;
  })();

  // ESCSUITE-257: a timeline (or a selected section) with no length cannot be
  // exported, so every download says so instead of reaching the exporter's
  // refusal. `clips.length === 0` keeps its own, older handling.
  const wholeLengthReason = exportLengthReason(timelineSeconds);

  // ESCSUITE-293: the Captions track as cues, for the sidecar row — its text
  // clips as they stand now (edits, moves and all), in timeline order. Read
  // from the `clips` / `tracks` this dialog already subscribes to; a hidden
  // caption track is included, since hiding it is how a caption is kept off
  // the picture and wanted only as a sidecar. This runs while the dialog is
  // shut too (it is always mounted), so a damaged clip `parseProject` let
  // through — a text clip with no `textData`, or text that is not a string —
  // is left out rather than read (review I1).
  //
  // ESCSUITE-473: one sidecar per caption track that holds a caption, top of
  // the timeline first (the original above its translation), each named with
  // its track's language when it has one (`name.en.vtt`, `name.es.vtt`); a
  // track whose language is not known keeps the plain `name.vtt`. Two tracks
  // that would share a name get `-2`, `-3`… so no download overwrites another.
  // With only one sidecar to offer, its name is the plain `name.vtt` it has
  // always been, language or not: the language only tells two files apart.
  const captionSidecars = useMemo((): CaptionSidecar[] => {
    const base = projectName || 'export';
    const seen = new Map<string, number>();
    const sidecars = tracks
      .filter((track) => track.kind === 'captions')
      .sort((a, b) => b.index - a.index)
      .map((track) => ({
        track,
        cues: clips
          .filter((clip) => clip.trackId === track.id && typeof clip.textData?.text === 'string')
          .sort((a, b) => a.timelinePosition - b.timelinePosition)
          .map((clip) => ({
            start: clip.timelinePosition,
            end: clip.timelinePosition + clip.duration,
            text: clip.textData!.text,
          })),
      }))
      .filter(({ cues }) => cues.length > 0)
      .map(({ track, cues }) => {
        let name = track.language ? `${base}.${track.language}` : base;
        const count = (seen.get(name) ?? 0) + 1;
        seen.set(name, count);
        if (count > 1) name = `${name}-${count}`;
        return {
          id: track.id,
          label: track.language ? languageName(track.language) : track.name,
          language: track.language,
          name,
          cues,
        };
      });
    return sidecars.length === 1 ? [{ ...sidecars[0], name: base }] : sidecars;
  }, [clips, tracks, projectName]);

  // ESCSUITE-569: how many captions may be hard to read. Advice beside the
  // sidecar row, never a reason to refuse an export.
  const hardToRead = useMemo(() => hardToReadCount(checkCaptions(captionCuesOf(clips, tracks))), [clips, tracks]);

  const downloadCaptions = (sidecar: CaptionSidecar, format: CaptionFormat) => {
    const blob = new Blob([serializeCaptions(sidecar.cues, format)], { type: CAPTION_MIME_TYPES[format] });
    downloadBlob(blob, `${sidecar.name}.${format}`);
  };
  // ESCSUITE-472: the markers as YouTube chapters, timed from the start of the
  // file the user exports. With a section selected the dialog exports either
  // the section or the full video, so the row asks which: the section by
  // default, and whichever the last export from this dialog wrote (set in
  // `handleExport`). Without a section, the whole timeline. Shown when a
  // marker falls in either range.
  const [chaptersForFullVideo, setChaptersForFullVideo] = useState(false);
  // Both lists stop at the timeline's end, as the export does (ESCSUITE-519):
  // a section wholly past it has no chapters.
  const fullChapters = useMemo(
    () => buildYoutubeChapters(markers, { start: 0, end: timelineSeconds }),
    [markers, timelineSeconds]
  );
  const sectionChapters = useMemo(
    () => (!selectedRange ? null : timeRange ? buildYoutubeChapters(markers, timeRange) : NO_CHAPTERS),
    [markers, selectedRange, timeRange]
  );
  const chapters = sectionChapters && !chaptersForFullVideo ? sectionChapters : fullChapters;
  const showChaptersRow = fullChapters.chapters.length > 0 || (sectionChapters?.chapters.length ?? 0) > 0;
  const [chaptersCopy, setChaptersCopy] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => setChaptersCopy(null), [chapters.text, isOpen]);
  const copyChapters = async () => {
    try {
      await navigator.clipboard.writeText(chapters.text);
      setChaptersCopy('copied');
    } catch {
      setChaptersCopy('failed');
    }
  };
  const downloadChapters = () => {
    downloadBlob(new Blob([chapters.text + '\n'], { type: 'text/plain' }), `${projectName || 'export'}-chapters.txt`);
  };

  // ESCSUITE-564: the player page for a video of `range`, named
  // `videoFileName` beside it. The captions are the sidecars' tracks, and the
  // chapters the Chapters row's list, both timed from the start of the range.
  const playerPageHtml = useCallback(
    (videoFileName: string, range: { start: number; end: number }) =>
      buildPlayerPage({
        videoFileName,
        title: projectName,
        tracks: captionSidecars
          .map((sidecar) => ({ label: sidecar.label, language: sidecar.language, cues: cuesInRange(sidecar.cues, range) }))
          .filter((track) => track.cues.length > 0),
        chapters: buildYoutubeChapters(markers, range).chapters,
      }),
    [captionSidecars, markers, projectName]
  );

  // What the whole timeline exports as, and what the click exports: the
  // section when one is selected. Only the stretch encoded is held to the
  // three-hour limit (ESCSUITE-367), so a section of a longer timeline exports.
  // A section wholly past the timeline's end has its own reason (ESCSUITE-519).
  const fullLengthReason = wholeLengthReason ?? exportedLengthReason(timelineSeconds);
  const lengthReason = !selectedRange
    ? fullLengthReason
    : wholeLengthReason ??
      (timeRange
        ? exportedLengthReason(timeRange.end - timeRange.start)
        : sectionPastEndReason(selectedRange, timelineSeconds));
  // ESCSUITE-385: a length reason is said in the dialog, not only in a
  // button's `title` (a hover tooltip keyboard and touch users never see), and
  // each button it disables points at it with `aria-describedby`. The
  // full-video button gets a line of its own only when its reason differs.
  const fullLengthNotice = selectedRange && fullLengthReason !== lengthReason ? fullLengthReason : null;

  // The Advanced "Download {format}" button must gate on the format the
  // click will actually run, not the one selected in the radio (review
  // round 1, MAJOR 1): `handleExport` already falls back from 'mp4' to
  // 'webm' whenever MP4 is unsupported (see `format` below), which is the
  // intentional behaviour `falls back to WebM when MP4 is chosen in a
  // browser without MP4 support` pins — a restored `{format:'mp4'}` setting
  // in a now-MP4-less browser must still export, as WebM. Gating on this
  // effective format rather than the selected one keeps that export reachable
  // while still refusing to run an export that would fail outright.
  // GIF short-circuits the MP4 fallback entirely: it is always available
  // (`gifenc` is pure JavaScript), so nothing can block it (ESCSUITE-34).
  const effectiveAdvancedFormat: ExportOptions['format'] =
    advancedOptions.format === 'gif'
      ? 'gif'
      : advancedOptions.format === 'mp4' && mp4Supported
        ? 'mp4'
        : 'webm';

  // ESCSUITE-609: the estimate, the plan under a target, and the refusal of a
  // target this size cannot meet, for the format the click will run. The
  // refusal offers the largest smaller preset that does fit, never a larger
  // one or the one already chosen.
  const sizeFormat: FitFormat | null = effectiveAdvancedFormat === 'gif' ? null : effectiveAdvancedFormat;
  const videoResolutions = videoResolutionsFor(projectResolution);
  // A preset left out of the portrait list comes out at the project's own size,
  // so the dropdown shows it as Project. The setting itself is left alone: a
  // saved "1080p" still means 1080p on the next landscape project (ESCSUITE-637).
  const shownResolution: ExportOptions['resolution'] =
    advancedOptions.format !== 'gif' &&
    VIDEO_RESOLUTIONS.includes(advancedOptions.resolution) &&
    !videoResolutions.includes(advancedOptions.resolution)
      ? 'project'
      : advancedOptions.resolution;
  const sizePlan = sizeFormat && exportSeconds > 0
    ? exportBitrates({ quality: advancedOptions.quality, fitUnderBytes: fitTarget }, sizeInput(sizeFormat))
    : null;
  const sizeEstimate = sizePlan && !('fits' in sizePlan) ? sizePlan : null;
  const fitRefusal = sizePlan && 'fits' in sizePlan ? sizePlan : null;
  const fitRefusalReason =
    fitRefusal && fitTarget !== undefined
      ? targetSizeUnreachableReason(fitTarget, fitRefusal, outputSize.width, outputSize.height)
      : null;
  const fitOffer =
    fitRefusal && fitTarget !== undefined && sizeFormat
      ? largestResolutionThatFits(
          fitTarget,
          sizeInput(sizeFormat),
          videoResolutions.map((preset) => ({
            preset,
            ...getResolution(preset, projectResolution.width, projectResolution.height, projectResolution),
          }))
        )
      : null;
  const fitCustomReason =
    advancedOptions.format !== 'gif' && fitCustom && customTargetBytes(fitCustomText) === undefined
      ? CUSTOM_FIT_RANGE_REASON
      : null;

  // ESCSUITE-632: the quick export has no size limit, so it is off while one
  // is chosen for a video format, a Custom size not yet typed included. GIF
  // has no limit (ESCSUITE-609), so a value left over from WebM or MP4 counts
  // for nothing there.
  const quickLimitReason =
    advancedOptions.format !== 'gif' && (advancedOptions.fitUnderBytes !== undefined || fitCustom)
      ? shownRange
        ? QUICK_EXPORT_LIMIT_REASON_SECTION
        : QUICK_EXPORT_LIMIT_REASON
      : null;

  const advancedBlockedReason =
    lengthReason ??
    (effectiveAdvancedFormat === 'webm' ? webmBlockedReason : null) ??
    fitCustomReason ??
    fitRefusalReason;

  // What a GIF export would actually produce, for the estimate and the warning.
  // Computed unconditionally (it is arithmetic over values already in scope) and
  // rendered only when GIF is the selected format.
  const gifFps = gifFrameRate(advancedOptions.fps);
  const timelineDuration = clips.reduce(
    (max, clip) => Math.max(max, clip.timelinePosition + clip.duration),
    0
  );
  // The length that will be encoded: the in/out section when there is one, the
  // whole timeline otherwise. The warning is about the output, not the project.
  const gifSeconds = timeRange ? timeRange.end - timeRange.start : selectedRange ? 0 : timelineDuration;
  // Frames, never seconds, derived from the rate — the same expression
  // `exportToGIF` itself uses, so the estimate counts what will be encoded.
  const gifFrames = Math.ceil(gifSeconds * gifFps);
  const gifOutput = getResolution(
    advancedOptions.resolution,
    projectResolution.width,
    projectResolution.height,
    projectResolution
  );

  // Load last export settings on dialog open
  useEffect(() => {
    if (isOpen) {
      getSetting<LastExportSettings>('lastExportSettings').then((saved) => {
        if (saved) {
          setAdvancedOptions({
            format: saved.format,
            quality: saved.quality,
            resolution: saved.resolution,
            // Through `gifFrameRate`, so a setting saved before ESCSUITE-34
            // (no `fps` at all) or one carrying a rate this build no longer
            // offers lands on the default rather than on `undefined`.
            fps: gifFrameRate(saved.fps),
            // Through `loudnessTargetOrOff`, so a setting saved before
            // ESCSUITE-292, or one carrying a target this build no longer
            // offers, is off rather than an arbitrary gain.
            loudnessTarget: loudnessTargetOrOff(saved.loudnessTarget),
            // Through `fitUnderBytesOrOff`, so a setting saved before
            // ESCSUITE-609, or one outside the accepted range, has no limit.
            fitUnderBytes: fitUnderBytesOrOff(saved.fitUnderBytes),
          });
          const target = fitUnderBytesOrOff(saved.fitUnderBytes);
          setFitCustom(target !== undefined && !isListedTarget(target));
          setFitCustomText(target === undefined ? '' : megabytesText(target));
          setShowAdvanced(true);
        }
      });
    }
  }, [isOpen]);

  const handleExport = useCallback(async (formatOverride?: ExportOptions['format'], useAdvanced?: boolean, exportFullVideo?: boolean) => {
    if (clips.length === 0) {
      setError('No clips to export');
      return;
    }

    // A section wholly past the timeline's end has nothing to export, and its
    // buttons are disabled; never let a click fall through to the whole
    // timeline either (ESCSUITE-519).
    if (!exportFullVideo && sectionPastEnd) return;

    // Determine options: primary button uses defaults, advanced button uses configured options
    const effectiveTimeRange = exportFullVideo ? undefined : timeRange;
    // A File size target goes with the advanced settings, the fallback buttons'
    // re-export included, so the other format is held to it too (ESCSUITE-609).
    const settingsOptions: ExportOptions = useAdvanced
      ? { ...advancedOptions, timeRange: effectiveTimeRange }
      : { ...QUICK_EXPORT_OPTIONS, timeRange: effectiveTimeRange };

    const requestedFormat = formatOverride || settingsOptions.format;
    // GIF needs no WebCodecs, so it never falls back; MP4 still does.
    const format: ExportOptions['format'] =
      requestedFormat === 'gif' ? 'gif' : requestedFormat === 'mp4' && mp4Supported ? 'mp4' : 'webm';
    // GIF has no File size target (ESCSUITE-609).
    const exportOptions: ExportOptions =
      format === 'gif' && settingsOptions.fitUnderBytes !== undefined
        ? { ...settingsOptions, fitUnderBytes: undefined }
        : settingsOptions;
    // ESCSUITE-564: the player page goes beside the video, under the same
    // name, one the browser keeps as it is: the page points at the video by it.
    const withPlayerPage = playerPage && format !== 'gif';
    const baseName = withPlayerPage ? fileSafeName(projectName) : projectName || 'export';
    let fileName = `${baseName}.${format}`;
    let pageName = `${baseName}.html`;
    let folder: FileSystemDirectoryHandle | undefined;

    // ESCSUITE-470: where the browser can write to a file, ask for it first,
    // from the click itself: nothing above awaits, and the picker needs the
    // gesture's activation. A cancelled picker starts nothing. Elsewhere the
    // export downloads, as it always has, with no `await` added in front.
    // ESCSUITE-498: decided by the same `mayPickSaveFile` as the button's
    // words, so a button that says Export opens the picker and one that says
    // Download downloads (a cross-origin frame goes straight to the download).
    let destination: SaveDestination = { kind: 'download' };
    if (withPlayerPage) {
      // ESCSUITE-564: the same rule for a folder. The two names are free ones
      // in it (`Talk-2.webm` beside `Talk-2.html` when `Talk.webm` or
      // `Talk.html` is there): a folder picker never asks before replacing.
      if (mayPickFolder()) {
        let picked: FolderDestination;
        try {
          picked = await chooseSaveFolder();
          if (picked.kind === 'folder') {
            folder = picked.handle;
            const free = await freeBaseName(folder, baseName, [format, 'html']);
            fileName = `${free}.${format}`;
            pageName = `${free}.html`;
            destination = { kind: 'file', handle: await folder.getFileHandle(fileName, { create: true }) };
          }
        } catch (pickError) {
          setError(`Could not choose where to save: ${errorMessage(pickError)}`);
          return;
        }
        if (picked.kind === 'cancelled') return;
      }
    } else if (mayPickSaveFile()) {
      try {
        destination = await chooseSaveDestination(fileName, EXPORT_FILE_TYPES[format]);
      } catch (pickError) {
        setError(`Could not choose where to save: ${errorMessage(pickError)}`);
        return;
      }
      if (destination.kind === 'cancelled') return;
    }

    setError(null);
    // ESCSUITE-472: the Chapters row then times its list from this file's
    // start. Set once the run is going, so a cancelled picker changes nothing.
    setChaptersForFullVideo(exportFullVideo === true);
    setOfferMp4Fallback(false);
    setMp4FailedError(null);
    setExportedWithoutSound(null);
    setCompleted(null);
    // A new run announces from scratch: both the words on screen and the
    // bookkeeping behind them belong to the run that wrote them, so the first
    // report of this one is announced however close it lands to the last
    // thing the previous run said.
    announcedRef.current = null;
    announcementRef.current = '';
    setProgress({ phase: 'preparing', progress: 0, message: 'Preparing export...' });

    // Create new AbortController for this export. Cancelling one export and
    // starting another right away is a normal user action — the export
    // buttons reappear the instant Cancel is clicked, well before the
    // cancelled export's promise actually settles (it typically rejects only
    // at its next `await` inside the exporter). Every state write this run
    // makes below is guarded on isCurrentRun(), so a run that has been
    // superseded by a later one can still clear its own abort controller but
    // can never reset a later run's progress, error state or "exporting" UI.
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    latestExportRef.current = abortController;
    // ESCSUITE-220: also the run a crash elsewhere in the editor must stop.
    // The ErrorBoundary unmounts this dialog without reaching handleCancel,
    // and `main.tsx`'s onError aborts whatever is registered here.
    registerLiveExport(abortController);
    const isCurrentRun = () => latestExportRef.current === abortController;

    analytics.exportStarted(format);

    // Save advanced settings if using advanced options
    if (useAdvanced) {
      setSetting('lastExportSettings', {
        format: advancedOptions.format,
        quality: advancedOptions.quality,
        resolution: advancedOptions.resolution,
        fps: gifFrameRate(advancedOptions.fps),
        loudnessTarget: advancedOptions.loudnessTarget,
        fitUnderBytes: advancedOptions.fitUnderBytes,
      });
    } else if (advancedOptions.fitUnderBytes === undefined && !fitCustom) {
      // ESCSUITE-646: a quick export with No limit chosen clears a limit an
      // earlier Advanced export saved, so the next open does not restore it
      // and turn the quick buttons off again. Every other saved field stays.
      void getSetting<LastExportSettings>('lastExportSettings')
        .then((saved) => {
          if (saved && saved.fitUnderBytes !== undefined) {
            const { fitUnderBytes: _cleared, ...rest } = saved;
            return setSetting('lastExportSettings', rest);
          }
        })
        .catch(() => {});
    }

    // Every report the run on screen makes goes through here: the visual line
    // and the bar follow every one of them, the live region only those the
    // throttle lets through (ESCSUITE-215). 'complete' is the exception that
    // always speaks — it is the end of the run, and a throttle that swallowed
    // it would leave the last thing a screen-reader user heard being a frame
    // count part-way through.
    // `spoken` is what the live region says where that differs from the line
    // on screen: the completion adds the file's name and size.
    const report = (p: ExportProgress, spoken = p.message) => {
      const now = Date.now();
      if (p.phase === 'complete' || shouldAnnounceProgress(announcedRef.current, p.progress, now)) {
        announcedRef.current = { progress: p.progress, atMs: now };
        announcementRef.current = `${spoken} (${Math.round(p.progress)}%)`;
      }
      setProgress(p);
    };

    // This run's own last reported progress, read by the failure analytics
    // (ESCSUITE-420). A local rather than the `progress` state: this callback
    // keeps the closure it started with, so `progress` here would still be
    // the value from before the run began, never where the run failed.
    let lastProgress = 0;

    // The picked file the muxer writes into, once it is open. A write it
    // refuses (a full disk, permission taken away) stops the run through its
    // abort signal and is reported below in the run's place.
    let sink: FileSink | undefined;

    // Keep the screen on for the whole run (ESCSUITE-474). Cancel aborts the
    // controller, which releases the lock at once; the `finally` below covers
    // success and failure. Taken right before the `try`, so nothing can throw
    // between it and that `finally`. Best effort: no API or a refusal changes
    // nothing.
    const awake = holdScreenAwake({
      signal: abortController.signal,
      onChange: (held) => setAwakeRun((prev) => (held ? abortController : prev === abortController ? null : prev)),
    });

    try {
      if (destination.kind === 'file') {
        sink = await openFileSink(destination.handle, () => abortController.abort());
      }

      const onProgress = (p: ExportProgress) => {
        lastProgress = p.progress;
        if (!isCurrentRun()) return;
        // The exporter's own 'complete' comes before the file is handed over,
        // so it is shown but not announced: the completion is said once, below.
        if (p.phase === 'complete') setProgress(p);
        else report(p);
      };

      let result: ExportResult;
      let extension: string;

      if (format === 'gif') {
        result = await exportToGIF(clips, sourceVideos, exportOptions, onProgress, tracks, abortController.signal, projectResolution);
        extension = 'gif';
      } else if (format === 'mp4') {
        result = await exportToMP4(clips, sourceVideos, exportOptions, onProgress, tracks, abortController.signal, projectResolution, sink);
        extension = 'mp4';
      } else {
        result = await exportToWebM(clips, sourceVideos, exportOptions, onProgress, tracks, abortController.signal, projectResolution, sink);
        extension = 'webm';
      }
      // A GIF is encoded whole, so it cannot stream: its finished bytes are
      // written to the picked file in one go (ESCSUITE-470).
      const blob = sink && format === 'gif' ? await sink.writeAll(result.blob) : result.blob;

      // A superseded run must neither download nor notify a host: both are
      // user/host-visible side effects that belong only to the export the
      // user is actually looking at.
      if (isCurrentRun()) {
        // Already in the picked file, when there is one.
        if (!sink) downloadBlob(blob, fileName);

        // ESCSUITE-564: the player page, once the video it plays is there.
        if (withPlayerPage) {
          const page = new Blob([playerPageHtml(fileName, effectiveTimeRange ?? { start: 0, end: timelineSeconds })], {
            type: 'text/html',
          });
          if (folder) {
            let pageHandle: FileSystemFileHandle;
            try {
              pageHandle = await folder.getFileHandle(pageName, { create: true });
            } catch (writeError) {
              throw fileWriteError(writeError, pageName);
            }
            await writeBlobToFile(pageHandle, page);
          } else {
            downloadBlob(page, pageName);
          }
        }

        // Hand the finished file to an embedding host (no-op when not embedded).
        // The download above has already happened, so a host channel that throws
        // (a closed frame, a rejected target origin) must not fail the export.
        try {
          sendMessage({
            type: 'EXPORT_COMPLETE',
            // `audio` is additive (ESCSUITE-175): a host that only reads the
            // three fields it has always read is unaffected, and one that wants
            // to know whether the file it was handed has sound in it can.
            payload: { blob, format: extension, name: sink?.name ?? fileName, audio: result.audio },
          });
        } catch (hostError) {
          console.error('Failed to notify host of completed export:', hostError);
        }
      }

      // Calculate total export duration from clips
      const totalDuration = clips.reduce((max, clip) => {
        const clipEnd = clip.timelinePosition + clip.duration;
        return Math.max(max, clipEnd);
      }, 0);

      analytics.exportCompleted(extension as 'webm' | 'mp4' | 'gif', totalDuration);

      if (isCurrentRun()) {
        // Three conditions, because the sentence asserts a *loss*: the format
        // has to be one that carries sound at all (GIF never does, and blaming
        // its container on a missing encoder would be wrong), the browser has
        // to have failed to carry it, and the project has to have had something
        // to carry.
        const soundFormat: VideoExportFormat | null =
          format === 'mp4' || format === 'webm' ? format : null;
        setExportedWithoutSound(
          soundFormat && !result.audio && projectHasAudio
            ? exportedWithoutSoundReason(soundFormat)
            : null
        );
        // The mix's measured loudness, and the gain a target applied, ride on
        // the completion sentence itself (ESCSUITE-292), so the one live
        // region announces them with it rather than a second region competing.
        const saved = folder ? ` Saved ${fileName} and ${pageName}.` : sink ? ` Saved to ${sink.name}.` : '';
        const message = result.loudness
          ? `Export complete!${saved} ${formatLoudnessSummary(result.loudness)}`
          : `Export complete!${saved}`;
        // The name the picker gave, which the user may have changed, and the
        // bytes that were written.
        const name = sink?.name ?? fileName;
        const limit = exportOptions.fitUnderBytes;
        const size = limit === undefined
          ? fileSizeText(blob.size)
          : `${fileSizeText(blob.size)} of the ${formatMegabytes(limit)} limit`;
        setCompleted({ name, size });
        // A "Saved" sentence has already said the name.
        const spokenName = saved ? '' : ` File ${name}.`;
        const stop = /[.!]$/.test(message) ? '' : '.';
        report({ phase: 'complete', progress: 100, message }, `${message}${stop}${spokenName} Size ${size}.`);
      }
    } catch (caught) {
      // A write the picked file refused ended the run through its abort
      // signal: that write is the failure, not a cancel.
      const err: unknown = sink?.failure ?? caught;
      // Cancelled or failed, the picked file keeps none of this run's bytes.
      await sink?.discard();

      // Don't show error for user-initiated cancellation
      if (err instanceof ExportAbortedError) {
        if (isCurrentRun()) setProgress(null);
        return;
      }

      const errorMessage = err instanceof Error ? err.message : 'Export failed';
      const errorType = err instanceof ExportError ? 'ExportError' : (err instanceof Error ? err.name : 'unknown');
      const failProgress = lastProgress / 100;

      console.error('Export failed:', err);
      if (err instanceof ExportError) {
        const label = `[${format === 'gif' ? 'GIF' : format === 'mp4' ? 'MP4' : 'WebM'} Export]`;
        console.debug(`${label} Diagnostic log:`, err.exportLog);
        // The same entries as text, which a console captured outside DevTools
        // (a CI trace) can read (ESCSUITE-412).
        console.debug(`${label} Diagnostic log (text):\n${formatExportLog(err.exportLog)}`);
      }

      // Track the failure
      analytics.exportFailed(format, errorType, failProgress);

      // Failures no other format can help with, so neither format's failure
      // screen offers the other for them. A source this browser cannot seek
      // wedges the other video format exactly as it wedged this one — both draw
      // from the same <video> — and the refusal itself says to use Chrome or
      // Edge (ESCSUITE-305 review round 1); a source with no stored bytes is
      // gone for every exporter (ESCSUITE-330).
      // Nor is a file that could not be written (ESCSUITE-470): the other format
      // would go to the same file.
      const noOtherFormat =
        err instanceof FileWriteError ||
        (err instanceof ExportError && (err.code === 'SOURCE_NOT_SEEKABLE' || err.code === 'SOURCE_MISSING'));

      // If MP4 failed, show the fallback dialog instead of just an error
      if (isCurrentRun()) {
        if (format === 'mp4' && !noOtherFormat) {
          setMp4FailedError(errorMessage);
        } else {
          setError(errorMessage);
          // ESCSUITE-29 Mechanism 1: a WebM ExportError is a diagnosed codec
          // problem (the VP9/VP8 probe found nothing, or the encoder reported
          // one mid-export) rather than a generic crash, so — when MP4 is
          // actually available — offer it as a one-click alternative here,
          // the same thing MP4's own failure screen offers for WebM. A GIF
          // failure is not a codec problem another codec would solve, so it is
          // offered nothing further (ESCSUITE-34).
          setOfferMp4Fallback(format === 'webm' && err instanceof ExportError && mp4Supported && !noOtherFormat);
        }
        setProgress(null);
      }
    } finally {
      awake.release();
      // Clear the abort controller reference — but only if it is still this
      // run's own controller. A cancelled run's `finally` can fire after a
      // later run has already stored its controller here (the cancelled
      // run's promise usually only rejects at its next internal `await`),
      // and clobbering that later controller would leave Cancel / × / Escape
      // unable to abort the export the user is actually looking at.
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
      }
      // Settled, so nothing left for a crash to stop. Guarded by identity
      // inside, for the same reason as the line above.
      clearLiveExport(abortController);
    }
  }, [clips, tracks, sourceVideos, advancedOptions, projectName, projectResolution, mp4Supported, projectHasAudio, fitCustom, timeRange, sectionPastEnd, playerPage, playerPageHtml, timelineSeconds]);

  const handleCancel = useCallback(() => {
    // Abort any in-progress export
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      // Already stopped: a crash after this must not abort it a second time.
      clearLiveExport(abortControllerRef.current);
      abortControllerRef.current = null;
    }
    // A cancelled run is no longer "current" even to itself: without this, a
    // solo run's own late onProgress/success/failure callbacks would still
    // pass isCurrentRun() and could resurrect its progress if the dialog is
    // reopened before its promise actually settles.
    latestExportRef.current = null;
    setProgress(null);
    setMp4FailedError(null);
    // The dialog stays mounted, so a stale alert would be re-announced the next
    // time it opens.
    setError(null);
    setOfferMp4Fallback(false);
    setExportedWithoutSound(null);
    setCompleted(null);
    onClose();
  }, [onClose]);

  const handleWebMFallback = useCallback(() => {
    // Start a WebM export with the same quality/resolution settings
    handleExport('webm', true);
  }, [handleExport]);

  const handleMp4Fallback = useCallback(() => {
    // Start an MP4 export with the same quality/resolution settings
    handleExport('mp4', true);
  }, [handleExport]);

  // Modal keyboard behaviour — initial focus, the Tab trap, Escape-to-close and
  // focus restored to the opener — comes from the shared hook, which is this
  // dialog's own effect lifted into `packages/shared` and then fixed: its
  // Shift+Tab trap has an arm for focus parked on the dialog container, which
  // the copy that lived here did not. Escape still leaves through the same
  // cancel path as the × and Cancel buttons (aborting an in-progress export
  // exactly as they do), and is still stopped in the capture phase so the
  // editor's shortcuts do not also see it.
  const dialogRef = useDialogBehaviour(handleCancel, isOpen);

  if (!isOpen) return null;

  return (
    <div className={styles.overlay} onClick={handleCancel}>
      <div
        className={styles.dialog}
        onClick={(e) => e.stopPropagation()}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-dialog-title"
        tabIndex={-1}
      >
        <div className={styles.header}>
          <h2 className={styles.title} id="export-dialog-title">Export Video</h2>
          <button className={styles.closeButton} onClick={handleCancel} title="Close">
            &times;
          </button>
        </div>

        <div className={styles.body}>
          {mp4FailedError ? (
            <div className={styles.section}>
              <div className={styles.error} role="alert">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="15" y1="9" x2="9" y2="15" />
                  <line x1="9" y1="9" x2="15" y2="15" />
                </svg>
                MP4 export failed: {mp4FailedError}
              </div>
              <p className={styles.radioHint} style={{ marginTop: '8px' }}>
                You can try exporting as WebM instead. WebM files work in most browsers and video players.
              </p>
            </div>
          ) : progress ? (
            <div className={styles.progressSection}>
              <div className={styles.progressInfo}>
                <span className={styles.progressPhase}>{PHASE_LABELS[progress.phase]}</span>
                {/* Out of the accessibility tree, not off the screen: this
                    line changes once per encoded frame, and the live region
                    below carries the same words at a rate a screen reader can
                    actually finish saying (ESCSUITE-215). */}
                <span className={styles.progressMessage} aria-hidden="true">{progress.message}</span>
              </div>

              {/* Rendered for the whole of the progress view and empty until
                  there is something to say — a live region a screen reader
                  first meets already populated is not a change, and is not
                  announced. Its words are the per-frame message with the
                  percentage appended, so one announcement is a whole
                  self-contained sentence (`aria-atomic`) and so it is never
                  the exact text of a visible node, which would read as a
                  duplicate to anyone browsing the dialog. */}
              <span className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
                {announcementRef.current}
              </span>
              {/* ESCSUITE-215: the bar carried a width and nothing else, so
                  an export that can run for minutes was visual only. The
                  rounded value is the one printed beside it — a fractional
                  `aria-valuenow` is read out digit by digit. */}
              <div
                className={styles.progressBar}
                role="progressbar"
                aria-label="Export progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress.progress)}
              >
                <div
                  className={styles.progressFill}
                  style={{ width: `${progress.progress}%` }}
                />
              </div>
              <span className={styles.progressPercent}>{Math.round(progress.progress)}%</span>
              {/* GIF only: the exporter projects the finished size from the
                  bytes it has actually written, which is the one number a user
                  wants while a GIF encodes. Absent on every WebM and MP4
                  report, so this row simply does not exist for them. */}
              {progress.estimatedBytes !== undefined && (
                <span className={styles.summary} role="status">
                  Estimated size: ~{formatFileSize(progress.estimatedBytes)}
                </span>
              )}
              {/* ESCSUITE-474: shown only while the lock is really held. */}
              {awakeRun && progress.phase !== 'complete' && (
                <span className={styles.summary}>Keeping the screen on until the export finishes.</span>
              )}
              {/* ESCSUITE-674: which file was written and how big it is. */}
              {progress.phase === 'complete' && completed && (
                <dl className={styles.completeDetails}>
                  <dt>File</dt>
                  <dd>{completed.name}</dd>
                  <dt>Size</dt>
                  <dd>{completed.size}</dd>
                </dl>
              )}
              {/* The after-the-fact half of `noAudioNote` (ESCSUITE-175): the
                  file is already downloaded by the time this renders, so it
                  reports rather than warns — but it reports, which is the whole
                  point. Before this, a silent MP4 (or WebM) arrived with nothing
                  but a console.warn behind it. */}
              {progress.phase === 'complete' && exportedWithoutSound && (
                <span className={styles.summary} role="status">
                  {exportedWithoutSound}
                </span>
              )}
            </div>
          ) : (
            <>
              {/* Neither format can be exported — shown here, in the main
                  body, rather than behind the collapsed Advanced panel (the
                  dialog's only other "not supported" notice, MP4's, lived
                  there, which is exactly what let an unusable WebM button
                  through unremarked — ESCSUITE-22). */}
              {bothVideoFormatsBlockedReason && (
                <div className={styles.error} role="alert">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="15" y1="9" x2="9" y2="15" />
                    <line x1="9" y1="9" x2="15" y2="15" />
                  </svg>
                  {/* Since ESCSUITE-34 this is no longer a dead end: the second
                      sentence names the one export that needs no WebCodecs.
                      Since ESCSUITE-175 the first sentence is whichever of the
                      two causes actually applies — WebCodecs missing, or present
                      with no usable video codec. */}
                  {bothVideoFormatsBlockedReason} {GIF_ALWAYS_AVAILABLE_NOTE}
                </div>
              )}

              {error && (
                <div className={styles.error} role="alert">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="15" y1="9" x2="9" y2="15" />
                    <line x1="9" y1="9" x2="15" y2="15" />
                  </svg>
                  Export failed: {error}
                </div>
              )}
              {offerMp4Fallback && (
                <button
                  className={styles.exportButton}
                  style={{ marginBottom: '12px' }}
                  onClick={handleMp4Fallback}
                >
                  Try MP4 Instead
                </button>
              )}

              <div className={styles.primarySection}>
                {shownRange ? (
                  <>
                    <button
                      className={styles.primaryExportButton}
                      onClick={() => handleExport(undefined, false)}
                      disabled={clips.length === 0 || !webmSupported || lengthReason !== null || quickLimitReason !== null}
                      title={lengthReason ?? webmBlockedReason ?? quickLimitReason ?? undefined}
                      aria-label={`Export Section (${formatTime(shownRange.start)} - ${formatTime(shownRange.end)}), WebM, ${QUICK_EXPORT_NAME_SETTINGS}`}
                      aria-describedby={describedByIds(
                        lengthReason !== null && LENGTH_REASON_ID,
                        quickLimitReason !== null && QUICK_LIMIT_REASON_ID
                      )}
                    >
                      Export Section ({formatTime(shownRange.start)} - {formatTime(shownRange.end)})
                    </button>
                    <button
                      className={styles.primaryExportButton}
                      onClick={() => handleExport(undefined, false, true)}
                      disabled={clips.length === 0 || !webmSupported || fullLengthReason !== null || quickLimitReason !== null}
                      title={fullLengthReason ?? webmBlockedReason ?? quickLimitReason ?? undefined}
                      aria-label={`Export Full Video, WebM, ${QUICK_EXPORT_NAME_SETTINGS}`}
                      aria-describedby={describedByIds(
                        fullLengthNotice !== null
                          ? FULL_LENGTH_REASON_ID
                          : fullLengthReason !== null && LENGTH_REASON_ID,
                        quickLimitReason !== null && QUICK_LIMIT_REASON_ID
                      )}
                      style={{ background: 'var(--bg-hover)', color: 'var(--text-primary)' }}
                    >
                      Export Full Video
                    </button>
                  </>
                ) : (
                  <button
                    className={styles.primaryExportButton}
                    onClick={() => handleExport(undefined, false)}
                    disabled={clips.length === 0 || !webmSupported || lengthReason !== null || quickLimitReason !== null}
                    title={lengthReason ?? webmBlockedReason ?? quickLimitReason ?? undefined}
                    aria-label={`${exportButtonLabel('WebM', videoPickerMayOpen)}, ${QUICK_EXPORT_NAME_SETTINGS}`}
                    aria-describedby={describedByIds(
                      lengthReason !== null && LENGTH_REASON_ID,
                      quickLimitReason !== null && QUICK_LIMIT_REASON_ID
                    )}
                  >
                    {exportButtonLabel('WebM', videoPickerMayOpen)}
                  </button>
                )}
                <span className={styles.fieldHint}>{QUICK_EXPORT_NOTE}</span>
              </div>

              {quickLimitReason !== null && (
                <div className={styles.summary} id={QUICK_LIMIT_REASON_ID}>
                  {quickLimitReason}
                </div>
              )}

              {/* ESCSUITE-564: an HTML page beside the video that plays it with
                  its captions, chapters and transcript, from a folder. */}
              <div className={styles.section}>
                <label className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={playerPage}
                    onChange={(e) => setPlayerPage(e.target.checked)}
                    aria-describedby="export-player-page-hint"
                  />
                  Player page
                </label>
                <span className={styles.fieldHint} id="export-player-page-hint">
                  Also writes {fileSafeName(projectName)}.html beside the video: a page that plays it with its captions,
                  chapters and a transcript from the folder, with no server. WebM and MP4 only.
                </span>
              </div>

              {lengthReason !== null && (
                <div className={styles.summary} id={LENGTH_REASON_ID}>
                  {lengthNoticeText(lengthReason, singleKeysOn)}
                </div>
              )}
              {fullLengthNotice !== null && (
                <div className={styles.summary} id={FULL_LENGTH_REASON_ID}>
                  Export Full Video: {lengthNoticeText(fullLengthNotice, singleKeysOn)}
                </div>
              )}

              {/* WebM is possible but MP4 is not, or vice versa — say which,
                  without waiting for the Advanced panel (ESCSUITE-22: "when
                  only one format is possible, that one stays enabled and the
                  other is disabled with its reason"). The MP4-only radio's
                  own reason already lives in the Advanced panel below; this
                  is the WebM-side mirror, said where the primary button
                  actually is. */}
              {!noVideoFormatSupported && webmBlockedReason && (
                <div className={styles.summary} role="status">
                  {webmBlockedReason} Choose MP4 under Advanced options to export anyway.
                </div>
              )}

              {/* The MP4-side mirror (ESCSUITE-175). `MP4_NO_CODEC_REASON` names
                  WebM and GIF as what is left, which is only true in this
                  branch — the both-blocked case is the alert above. */}
              {!noVideoFormatSupported && mp4BlockedReason && (
                <div className={styles.summary} role="status">
                  {mp4BlockedReason}
                </div>
              )}

              {/* MP4 decodes through WebCodecs (in a worker) when the decode worker
                  starts successfully; WebM always drives an HTMLVideoElement from
                  rAF, which the browser throttles once the tab is hidden — and so
                  does MP4 when it has fallen back to the same element path
                  (ESCSUITE-153 / ESCSUITE-29 Mechanism 2: a worker that fails to
                  start, missing from a standalone download or blocked by a CSP, is
                  the case this hedge is for). The progress line below says so for
                  that run specifically, once the exporter knows. Hidden when GIF
                  is selected: it is about the two video formats' decoders, and
                  GIF has none (ESCSUITE-34). */}
              {mp4Supported && advancedOptions.format !== 'gif' && (
                <div className={styles.summary}>
                  MP4 exports keep encoding in a background tab when the decoder is available. WebM {TAB_VISIBLE_NOTE}.
                </div>
              )}

              {/* The WebM half of the note above, said on its own when MP4
                  is not even an option to compare against (ESCSUITE-173): the
                  fact is just as true, and used to disappear along with the
                  MP4 half whenever `mp4Supported` was false. Gated on the
                  EFFECTIVE format (the same one `advancedBlockedReason`
                  reads above), not the selected one: a restored `{format:
                  'mp4'}` setting in a now-MP4-less browser still exports as
                  WebM (ESCSUITE-22's fallback) and needs the note just as
                  much, and `webmSupported` keeps it off when WebM itself is
                  the one thing that cannot run (`noVideoFormatSupported`'s
                  own alert is the dialog's answer there, not this note). */}
              {!mp4Supported && webmSupported && effectiveAdvancedFormat === 'webm' && (
                <div className={styles.summary}>
                  WebM {TAB_VISIBLE_NOTE}.
                </div>
              )}

              {/* Said here, in the main body, rather than behind the Advanced
                  disclosure where the format is chosen: the point is that it is
                  read before the choice, not after it (ESCSUITE-175). One row
                  per silent format — normally at most one, two only in a browser
                  with no audio encoder at all. */}
              {silentFormatNotes.map((note) => (
                <div className={styles.summary} role="status" key={note}>
                  {note}
                </div>
              ))}

              {/* The two things a GIF surprises people with, said once. */}
              {advancedOptions.format === 'gif' && (
                <div className={styles.summary}>
                  GIF export {TAB_VISIBLE_NOTE} and has no sound.
                </div>
              )}

              <div className={styles.advancedSection}>
                <button
                  className={styles.advancedToggle}
                  onClick={() => setShowAdvanced(!showAdvanced)}
                  aria-expanded={showAdvanced}
                >
                  <svg
                    className={`${styles.advancedChevron} ${showAdvanced ? styles.advancedChevronOpen : ''}`}
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                  Advanced options
                </button>

                {showAdvanced && (
                  <div className={styles.advancedContent}>
                    <div className={styles.section}>
                      {/* A fieldset named by its legend, so a screen reader
                          announces "Format, radio group" (ESCSUITE-635). */}
                      <fieldset className={styles.fieldset} role="radiogroup" aria-labelledby="export-format-label">
                        <legend className={styles.label} id="export-format-label">Format</legend>
                        <div className={styles.radioGroup}>
                          <label className={`${styles.radio} ${!webmSupported ? styles.radioDisabled : ''}`}>
                            <input
                              type="radio"
                              name="format"
                              value="webm"
                              checked={advancedOptions.format === 'webm'}
                              onChange={() => setAdvancedOptions({
                                ...advancedOptions,
                                format: 'webm',
                                resolution: resolutionForFormat('webm', advancedOptions.resolution),
                              })}
                              disabled={!webmSupported}
                            />
                            <span>WebM (VP9 + Opus)</span>
                            <span className={styles.radioHint}>
                              {webmSupported ? 'Smaller file size' : 'Not supported in this browser'}
                            </span>
                          </label>
                          <label className={`${styles.radio} ${!mp4Supported ? styles.radioDisabled : ''}`}>
                            <input
                              type="radio"
                              name="format"
                              value="mp4"
                              checked={advancedOptions.format === 'mp4'}
                              onChange={() => setAdvancedOptions({
                                ...advancedOptions,
                                format: 'mp4',
                                resolution: resolutionForFormat('mp4', advancedOptions.resolution),
                              })}
                              disabled={!mp4Supported}
                            />
                            <span>MP4 (H.264 + AAC)</span>
                            <span className={styles.radioHint}>
                              {mp4Supported
                                ? 'Best compatibility'
                                : mp4Support.outputSizeReason
                                  ? 'Not supported at this output size'
                                  : 'Not supported in this browser'}
                            </span>
                          </label>
                          {/* Never disabled: `gifenc` is pure JavaScript, so this is
                              the one format that works in a browser where both
                              others are refused. The label and hint deliberately
                              avoid the words "WebM" and "MP4" — the suite finds the
                              other two radios by exactly those words. */}
                          <label className={styles.radio}>
                            <input
                              type="radio"
                              name="format"
                              value="gif"
                              checked={advancedOptions.format === 'gif'}
                              onChange={() => setAdvancedOptions({
                                ...advancedOptions,
                                format: 'gif',
                                resolution: resolutionForFormat('gif', advancedOptions.resolution),
                              })}
                            />
                            <span>GIF (256 colours, no audio)</span>
                            <span className={styles.radioHint}>No WebCodecs needed</span>
                          </label>
                        </div>
                      </fieldset>
                    </div>

                    {/* Hidden when GIF is selected: Quality is a video/audio
                        bitrate knob and `exportGIF.ts` never reads it, so the
                        labels' promise of a "faster"/"slower export" trade-off
                        would be a promise the format cannot keep (ESCSUITE-34
                        final review, MAJOR 1). Gated the same way the frame-rate
                        select is, and the value itself stays in
                        `advancedOptions` and in `lastExportSettings` so
                        switching back to a video format restores it. */}
                    {advancedOptions.format !== 'gif' && (
                      <div className={styles.section}>
                        <label className={styles.label} htmlFor="export-quality">Quality</label>
                        {/* A File size target sets the bitrates itself, so
                            Quality has nothing to choose then (ESCSUITE-609). */}
                        <select
                          id="export-quality"
                          className={styles.select}
                          value={advancedOptions.quality}
                          disabled={fitTarget !== undefined || fitCustom}
                          aria-describedby={fitTarget !== undefined || fitCustom ? 'export-quality-hint' : undefined}
                          onChange={(e) => setAdvancedOptions({ ...advancedOptions, quality: e.target.value as ExportOptions['quality'] })}
                        >
                          <option value="low">Low (faster export)</option>
                          <option value="medium">Medium</option>
                          <option value="high">High (slower export)</option>
                        </select>
                        {(fitTarget !== undefined || fitCustom) && (
                          <span className={styles.fieldHint} id="export-quality-hint">
                            Set by the file size limit.
                          </span>
                        )}
                      </div>
                    )}

                    {/* Every video export measures its mix (ITU-R BS.1770-4); a
                        target also normalises it, under a −1 dBTP true-peak
                        limiter (ESCSUITE-292). Hidden for GIF, which has no
                        sound — the value stays in `advancedOptions` and in
                        `lastExportSettings`, as Quality's does. */}
                    {advancedOptions.format !== 'gif' && (
                      <div className={styles.section}>
                        <label className={styles.label} htmlFor="export-loudness">
                          Audio loudness
                        </label>
                        <select
                          id="export-loudness"
                          className={styles.select}
                          aria-describedby="export-loudness-hint"
                          value={advancedOptions.loudnessTarget ?? 'off'}
                          onChange={(e) => setAdvancedOptions({
                            ...advancedOptions,
                            // 'off' is not a number, so it lands on off.
                            loudnessTarget: loudnessTargetOrOff(Number(e.target.value)),
                          })}
                        >
                          <option value="off">Off</option>
                          {LOUDNESS_TARGETS.map((target) => (
                            <option key={target} value={target}>
                              {`\u2212${-target} LUFS (${LOUDNESS_TARGET_USES[target]})`}
                            </option>
                          ))}
                        </select>
                        <span className={styles.fieldHint} id="export-loudness-hint">
                          Every export is measured. A target also holds peaks under −1 dBTP.
                        </span>
                      </div>
                    )}

                    {/* GIF only: 10/15/20, the three rates a format whose size is
                        roughly linear in its frame count can sensibly offer. */}
                    {advancedOptions.format === 'gif' && (
                      <div className={styles.section}>
                        <label className={styles.label} htmlFor="export-gif-fps">
                          Frames per second
                        </label>
                        <select
                          id="export-gif-fps"
                          className={styles.select}
                          value={gifFps}
                          onChange={(e) => setAdvancedOptions({
                            ...advancedOptions,
                            fps: Number(e.target.value) as ExportOptions['fps'],
                          })}
                        >
                          {GIF_FPS_OPTIONS.map((fps) => (
                            <option key={fps} value={fps}>
                              {fps === 10 ? '10 fps (smallest file)' : fps === 20 ? '20 fps (smoothest)' : '15 fps'}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className={styles.section}>
                      <label className={styles.label} htmlFor="export-resolution">Resolution</label>
                      <select
                        id="export-resolution"
                        className={styles.select}
                        value={shownResolution}
                        onChange={(e) => setAdvancedOptions({ ...advancedOptions, resolution: e.target.value as ExportOptions['resolution'] })}
                      >
                        {/* Per format: GIF offers three fixed presets, the video
                            formats offer the project's own size and up to three
                            presets (a portrait project drops the one equal to
                            itself). Every format radio runs the current
                            selection through `resolutionForFormat`, and a
                            dropped preset shows as Project, so the value shown
                            is always one this list contains. */}
                        {(advancedOptions.format === 'gif' ? GIF_RESOLUTIONS : videoResolutions).map((preset) => (
                          <option key={preset} value={preset}>
                            {resolutionOptionLabel(resolutionPresetLabel(preset), preset, projectResolution)}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* ESCSUITE-609: a size the export must land at or under.
                        The bitrates follow from it and the length; MB here is
                        1,000,000 bytes, so "Under 10 MB" also fits a 10 MiB
                        limit. Hidden for GIF, whose size has no target; the
                        value stays in `advancedOptions`, as Quality's does. */}
                    {advancedOptions.format !== 'gif' && (
                      <div className={styles.section}>
                        <label className={styles.label} htmlFor="export-fit-under">
                          File size
                        </label>
                        <select
                          id="export-fit-under"
                          className={styles.select}
                          value={fitCustom ? 'custom' : advancedOptions.fitUnderBytes === undefined ? 'off' : String(advancedOptions.fitUnderBytes)}
                          onChange={(e) => {
                            const value = e.target.value;
                            if (value === 'custom') {
                              setFitCustom(true);
                              const text = fitCustomText || (advancedOptions.fitUnderBytes === undefined ? '' : megabytesText(advancedOptions.fitUnderBytes));
                              setFitCustomText(text);
                              setAdvancedOptions({ ...advancedOptions, fitUnderBytes: customTargetBytes(text) });
                              return;
                            }
                            setFitCustom(false);
                            // 'off' is not a number, so it lands on no limit.
                            setAdvancedOptions({ ...advancedOptions, fitUnderBytes: fitUnderBytesOrOff(Number(value)) });
                          }}
                        >
                          <option value="off">No limit</option>
                          {FIT_UNDER_MB_CHOICES.map((mb) => (
                            <option key={mb} value={mb * BYTES_PER_MB}>
                              {`Under ${mb} MB`}
                            </option>
                          ))}
                          <option value="custom">Custom…</option>
                        </select>
                        {fitCustom && (
                          <>
                            <label className={styles.fieldHint} htmlFor="export-fit-under-custom">
                              Under (MB)
                            </label>
                            <input
                              id="export-fit-under-custom"
                              className={styles.select}
                              type="number"
                              inputMode="decimal"
                              min={MIN_FIT_UNDER_BYTES / BYTES_PER_MB}
                              max={MAX_FIT_UNDER_BYTES / BYTES_PER_MB}
                              step="any"
                              value={fitCustomText}
                              aria-invalid={fitCustomReason !== null}
                              aria-describedby={fitCustomReason !== null ? 'export-fit-under-custom-hint' : undefined}
                              onChange={(e) => {
                                setFitCustomText(e.target.value);
                                setAdvancedOptions({ ...advancedOptions, fitUnderBytes: customTargetBytes(e.target.value) });
                              }}
                            />
                            {fitCustomReason !== null && (
                              <span className={styles.fieldHint} id="export-fit-under-custom-hint">
                                {fitCustomReason}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    )}

                    {/* ESCSUITE-609: the expected size before anything is
                        encoded. Under a target it is the plan's own figure;
                        with a Quality preset it is the preset's bitrates over
                        the length, which busy footage meets and simple footage
                        comes in under. */}
                    {sizeEstimate && (
                      <div
                        className={styles.summary}
                        role="status"
                        data-testid="export-size-estimate"
                        data-bytes={sizeEstimate.estimatedBytes}
                      >
                        {sizeEstimate.fitted && fitTarget !== undefined
                          ? `Estimated size: about ${formatMegabytes(sizeEstimate.estimatedBytes)}, under ${formatMegabytes(fitTarget)}`
                          : `Estimated size: about ${formatMegabytes(sizeEstimate.estimatedBytes)}. Simple footage often comes out smaller.`}
                      </div>
                    )}

                    {/* ESCSUITE-609: a target this size cannot meet is refused
                        before any work, with the largest smaller preset that
                        does meet it. The export button stays disabled. */}
                    {fitRefusalReason !== null && (
                      <div className={styles.error} role="alert" data-testid="export-fit-refusal">
                        {fitRefusalReason}{' '}
                        {fitOffer ? (
                          <button
                            type="button"
                            className={styles.inlineButton}
                            onClick={() => setAdvancedOptions({ ...advancedOptions, resolution: fitOffer.preset })}
                          >
                            {`Use ${resolutionPresetLabel(fitOffer.preset)} (${fitOffer.width}×${fitOffer.height})`}
                          </button>
                        ) : (
                          'Choose a larger size or a shorter section.'
                        )}
                      </div>
                    )}

                    {/* The up-front estimate: pixels x frames x ~0.3 bytes, which
                        the exporter replaces with a real one (bytes written /
                        frames done x frames total) as soon as it has a frame. */}
                    {advancedOptions.format === 'gif' && (
                      <div className={styles.summary} role="status">
                        Estimated size: ~{formatFileSize(estimateGifBytes(gifOutput.width, gifOutput.height, gifFrames))}
                        {' '}at {gifOutput.width}×{gifOutput.height}, {gifFrames} frames
                      </div>
                    )}

                    {/* A warning, never a refusal. */}
                    {advancedOptions.format === 'gif' && gifSeconds > GIF_LONG_RANGE_SECONDS && (
                      <div className={styles.summary} role="status">
                        {GIF_LONG_RANGE_WARNING}
                      </div>
                    )}

                    <button
                      className={styles.advancedExportButton}
                      onClick={() => handleExport(undefined, true)}
                      disabled={clips.length === 0 || advancedBlockedReason !== null}
                      title={advancedBlockedReason ?? undefined}
                      aria-describedby={lengthReason !== null ? LENGTH_REASON_ID : undefined}
                    >
                      {exportButtonLabel(
                        effectiveAdvancedFormat === 'gif' ? 'GIF' : effectiveAdvancedFormat === 'mp4' ? 'MP4' : 'WebM',
                        effectiveAdvancedFormat === 'gif' ? pickerMayOpen : videoPickerMayOpen
                      )}
                    </button>
                  </div>
                )}
              </div>

              {/* ESCSUITE-293: the Captions track beside the video, as a file
                  of its own. Only when there is a caption to write.
                  ESCSUITE-473: one row per caption track, named for its language. */}
              {captionSidecars.length > 0 && (
                <div className={styles.section} role="group" aria-labelledby="export-captions-label">
                  <span className={styles.label} id="export-captions-label">Captions</span>
                  {captionSidecars.length === 1 ? (
                    <div style={{ display: 'flex', gap: 'var(--spacing-sm)' }}>
                      <button className={styles.cancelButton} onClick={() => downloadCaptions(captionSidecars[0], 'srt')}>
                        Download .srt
                      </button>
                      <button className={styles.cancelButton} onClick={() => downloadCaptions(captionSidecars[0], 'vtt')}>
                        Download .vtt
                      </button>
                    </div>
                  ) : (
                    captionSidecars.map((sidecar) => (
                      <div
                        key={sidecar.id}
                        role="group"
                        aria-label={sidecar.label}
                        style={{ display: 'flex', alignItems: 'center', gap: 'var(--spacing-sm)', flexWrap: 'wrap' }}
                      >
                        <span style={{ minWidth: '8em' }}>{sidecar.label}</span>
                        <button className={styles.cancelButton} onClick={() => downloadCaptions(sidecar, 'srt')}>
                          Download .srt
                        </button>
                        <button className={styles.cancelButton} onClick={() => downloadCaptions(sidecar, 'vtt')}>
                          Download .vtt
                        </button>
                      </div>
                    ))
                  )}
                  {hardToRead > 0 && (
                    <p className={styles.radioHint} style={{ margin: 0 }}>
                      {hardToReadText(hardToRead)}.{' '}
                      {onCheckCaptions && (
                        <button
                          type="button"
                          className={styles.cancelButton}
                          onClick={() => {
                            handleCancel();
                            onCheckCaptions();
                          }}
                        >
                          Check captions
                        </button>
                      )}
                    </p>
                  )}
                </div>
              )}

              {/* ESCSUITE-472: the markers as YouTube chapters. Only when a
                  marker falls in a range the dialog can export; with a
                  section selected, the user picks which file the times are
                  for. */}
              {showChaptersRow && (
                <div className={styles.section} role="group" aria-labelledby="export-chapters-label">
                  <span className={styles.label} id="export-chapters-label">Chapters</span>
                  {shownRange && (
                    <div className={styles.radioGroup} role="radiogroup" aria-label="Chapter times for">
                      <label className={styles.radio}>
                        <input
                          type="radio"
                          name="export-chapters-range"
                          checked={!chaptersForFullVideo}
                          onChange={() => setChaptersForFullVideo(false)}
                        />
                        <span>Section ({formatTime(shownRange.start)} - {formatTime(shownRange.end)})</span>
                      </label>
                      <label className={styles.radio}>
                        <input
                          type="radio"
                          name="export-chapters-range"
                          checked={chaptersForFullVideo}
                          onChange={() => setChaptersForFullVideo(true)}
                        />
                        <span>Full video</span>
                      </label>
                    </div>
                  )}
                  {chapters.chapters.length === 0 && (
                    <div className={styles.summary} id={CHAPTERS_EMPTY_ID}>
                      {chaptersForFullVideo ? 'No markers in the video.' : 'No markers in the section.'}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 'var(--spacing-sm)' }}>
                    <button
                      className={styles.cancelButton}
                      onClick={copyChapters}
                      disabled={chapters.chapters.length === 0}
                      aria-describedby={chapters.chapters.length === 0 ? CHAPTERS_EMPTY_ID : undefined}
                    >
                      Copy chapters
                    </button>
                    <button
                      className={styles.cancelButton}
                      onClick={downloadChapters}
                      disabled={chapters.chapters.length === 0}
                      aria-describedby={chapters.chapters.length === 0 ? CHAPTERS_EMPTY_ID : undefined}
                    >
                      Download chapters .txt
                    </button>
                  </div>
                  <span className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
                    {chaptersCopy === 'copied' ? 'Chapters copied' : chaptersCopy === 'failed' ? 'Could not copy chapters' : ''}
                  </span>
                  {chaptersCopy && (
                    <div className={styles.summary} aria-hidden="true">
                      {chaptersCopy === 'copied' ? 'Copied' : 'Could not copy: use Download chapters .txt'}
                    </div>
                  )}
                  {chapters.warnings.map((warning) => (
                    <div className={styles.summary} role="status" key={warning}>
                      {warning}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <div className={styles.footer}>
          {mp4FailedError ? (
            <>
              <button className={styles.cancelButton} onClick={handleCancel}>
                Close
              </button>
              <button
                className={styles.exportButton}
                onClick={handleWebMFallback}
                disabled={!webmSupported}
                title={webmBlockedReason ?? undefined}
              >
                Try WebM Instead
              </button>
            </>
          ) : progress ? (
            progress.phase !== 'complete' ? (
              <button className={styles.cancelButton} onClick={handleCancel}>
                Cancel
              </button>
            ) : (
              completed && (
                <button ref={doneRef} className={styles.exportButton} onClick={handleCancel}>
                  Done
                </button>
              )
            )
          ) : (
            <button className={styles.cancelButton} onClick={handleCancel}>
              Cancel
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
