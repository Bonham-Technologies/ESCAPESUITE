import { useRef, useState, useEffect, useCallback } from 'react';
import { useSingleKeyShortcuts } from '@escapesuite/shared/hooks';
import { singleKeyIsOff } from '@escapesuite/shared/utils';
import styles from './VideoPlayer.module.css';

/**
 * Everything the platform activates with Space, as a selector.
 *
 * One string rather than a chain of checks so it carries no branch of its own.
 * `input` and `textarea` are not in it: the typing guard in front of this
 * check already returns for those on every key, so they can never reach it —
 * an operand no caller can exercise, left out rather than tested.
 */
const SPACE_ACTIVATES = 'button, [role="button"], a[href], select';

/**
 * Whether Space belongs to whatever has focus rather than to the player
 * (ESCSUITE-185).
 *
 * Space is the browser's own activation key for a focused control, and the
 * player claimed it for play/pause everywhere except an `<input>` or a
 * `<textarea>` — so Space on the playback dialog's close button, which is
 * where focus starts, toggled playback instead of closing the dialog. The
 * mechanism is `preventDefault()`: it is what suppresses the click the
 * platform synthesises on keyup, so the fix is to leave the keydown alone
 * when the target is something Space operates.
 *
 * Space stays the player's own shortcut everywhere else: the dialog body, the
 * video, the progress bar, and a keydown whose target is not an element at all.
 */
function spaceBelongsToTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && (target.isContentEditable || target.matches(SPACE_ACTIVATES));
}

/** How far the pointer must travel, in px, before a press on the progress bar is a drag. */
const DRAG_THRESHOLD = 3;

/** "1 minute 5 seconds": a time as a screen reader should say it, not "1:05". */
function spokenTime(seconds: number): string {
  const total = Math.floor(seconds);
  const parts = ([
    [Math.floor(total / 3600), 'hour'],
    [Math.floor((total % 3600) / 60), 'minute'],
    [total % 60, 'second'],
  ] as const)
    .filter(([value]) => value > 0)
    .map(([value, unit]) => `${value} ${unit}${value === 1 ? '' : 's'}`);
  return parts.join(' ') || '0 seconds';
}

/**
 * Drop the click the browser sends after a mouse button that went down on the
 * progress bar comes up. Released over the dialog's backdrop, that click lands
 * on the backdrop and would close the player.
 */
function swallowNextClick(): void {
  const swallow = (e: MouseEvent) => e.stopPropagation();
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
}

interface VideoPlayerProps {
  src: string;
  title?: string;
  autoPlay?: boolean;
  knownDuration?: number; // Use this instead of video.duration for WebM files
  /**
   * `'audio'` for a take with no picture (ESCSUITE-233): the one `<video>`
   * element stays the playback engine, visually hidden, and a speaker glyph is
   * drawn over the same dark surface instead of a black 300x150 box.
   */
  mediaType?: 'video' | 'audio';
  onClose?: () => void;
  onError?: (error: Error) => void;
}

export function VideoPlayer({ src, title, autoPlay = true, knownDuration, mediaType, onClose, onError }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const [isPlaying, setIsPlaying] = useState(autoPlay);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [isSeeking, setIsSeeking] = useState(false);
  // The document and window listeners a progress-bar press installs, so the unmount
  // effect below can remove them if the dialog goes away mid-drag — a parent-
  // driven close, a `?loadVideo` navigation, or HMR all skip the mouseup that
  // would otherwise remove them (ESCSUITE-176).
  const dragCleanupRef = useRef<(() => void) | null>(null);
  // Whether the last seek moved a paused take, and nothing has played since. If
  // that seek reached the end, Firefox fires `ended` for it (ESCSUITE-722).
  const pausedSeekRef = useRef(false);
  const { hint } = useSingleKeyShortcuts('escapecraft');

  // Format time as MM:SS or HH:MM:SS
  const formatTime = (seconds: number): string => {
    if (!isFinite(seconds) || isNaN(seconds)) return '0:00';
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hrs > 0) {
      return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  // Handle video metadata loaded
  const handleLoadedMetadata = useCallback(() => {
    const video = videoRef.current;
    if (video) {
      // WebM from MediaRecorder often reports Infinity or 0 duration
      const videoDuration = video.duration;
      const effectiveDuration = (isFinite(videoDuration) && videoDuration > 0)
        ? videoDuration
        : (knownDuration || 0);
      setDuration(effectiveDuration);
      setIsLoaded(true);
      setHasError(false);
    }
  }, [knownDuration]);

  // Handle time update during playback
  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current;
    if (video && !isSeeking) {
      setCurrentTime(video.currentTime);
    }
  }, [isSeeking]);

  // Handle video ended - reset to beginning, but only a take that played to its
  // end. One the user moved there while it was paused stays where they put it.
  const handleEnded = useCallback(() => {
    const video = videoRef.current;
    if (video && !pausedSeekRef.current) {
      video.currentTime = 0;
      setCurrentTime(0);
      setIsPlaying(false);
    }
  }, []);

  // Handle video error — only treat as fatal if video hasn't loaded yet
  // Seek errors in WebM files are common and shouldn't kill the player
  const handleError = useCallback(() => {
    const video = videoRef.current;
    const error = video?.error;

    // MEDIA_ERR_SRC_NOT_SUPPORTED or error before metadata loaded = fatal
    if (!isLoaded || error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
      setHasError(true);
      setIsPlaying(false);
      onError?.(new Error('Failed to load video'));
    } else {
      // Non-fatal error (seek failure, decode hiccup) — log but don't kill player
      console.warn('Video playback error (non-fatal):', error?.message);
    }
  }, [onError, isLoaded]);

  // Toggle play/pause
  const togglePlayPause = useCallback(() => {
    const video = videoRef.current;
    if (!video || hasError) return;

    if (video.paused) {
      video.play().catch(() => {
        setIsPlaying(false);
      });
    } else {
      video.pause();
    }
  }, [hasError]);

  // Handle play state changes
  const handlePlay = useCallback(() => {
    pausedSeekRef.current = false;
    setIsPlaying(true);
  }, []);
  const handlePause = useCallback(() => setIsPlaying(false), []);

  // Seek to position — use fastSeek for WebM compatibility, fall back to currentTime
  const seekTo = useCallback((time: number) => {
    const video = videoRef.current;
    if (!video || !isLoaded) return;

    const clampedTime = Math.max(0, Math.min(time, duration));
    pausedSeekRef.current = video.paused;
    try {
      // fastSeek snaps to nearest keyframe — faster and more reliable for WebM.
      // Not for the end of the take, which may be seconds past the last one.
      if (typeof video.fastSeek === 'function' && clampedTime < duration) {
        video.fastSeek(clampedTime);
      } else {
        video.currentTime = clampedTime;
      }
      setCurrentTime(clampedTime);
    } catch {
      // Seek not supported — ignore silently
    }
  }, [duration, isLoaded]);

  // Press, drag and release on the progress bar. One rule (ESCSUITE-665, WCAG
  // 2.5.2): pressing alone moves nothing, dragging previews the position, and
  // releasing the button is what seeks. Escape before the release cancels, and
  // puts the playhead back where a drag found it.
  const handleProgressMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    // Ctrl+click is the context menu on a Mac, and its release may never come.
    if (e.button !== 0 || e.ctrlKey) return;

    dragCleanupRef.current?.();

    const startX = e.clientX;
    let phase: 'pressed' | 'dragging' | 'cancelled' = 'pressed';
    let released = false;
    // Where the drag finds the player, for Escape to put back. Read when the
    // drag starts, not at the press: a playing take moves on in between.
    let startTime = 0;
    let wasPlaying = false;

    const seekToPointer = (clientX: number) => {
      const progressBar = progressRef.current;
      if (!progressBar) return;

      const rect = progressBar.getBoundingClientRect();
      const percent = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      seekTo(percent * duration);
    };

    const handleMouseMove = (moveEvent: MouseEvent) => {
      // The button is up, so it came up where the page could not hear it (in
      // another window, after Alt+Tab). The press is over, and a drag keeps the
      // last position it previewed (ESCSUITE-722).
      if ((moveEvent.buttons & 1) === 0) {
        endPress();
        return;
      }
      if (phase === 'cancelled') return;
      if (phase === 'pressed') {
        if (Math.abs(moveEvent.clientX - startX) < DRAG_THRESHOLD) return;
        phase = 'dragging';
        startTime = videoRef.current?.currentTime ?? 0;
        wasPlaying = videoRef.current?.paused === false;
        setIsSeeking(true);
      }
      seekToPointer(moveEvent.clientX);
    };

    // On `window` in the capture phase, so it runs before the dialog's own
    // Escape (useDialogBehaviour, capture on `document`), which would close it.
    const handleEscape = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== 'Escape') return;
      // The press is over and this is a new Escape, not the one that cancelled
      // it still held down: it is the dialog's.
      if (released && !keyEvent.repeat) {
        removeEscapeListener();
        return;
      }
      // For as long as the button is down, a repeat or a second press too: none
      // of them is a request to close the player.
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      const video = videoRef.current;
      if (phase === 'dragging' && video) {
        // Not seekTo: fastSeek would land on a keyframe near the old position.
        video.currentTime = startTime;
        setCurrentTime(startTime);
        setIsSeeking(false);
        // Dragged past its end, a playing take has ended and stopped.
        if (wasPlaying && video.paused) video.play().catch(() => setIsPlaying(false));
      }
      phase = 'cancelled';
    };

    const removeEscapeListener = () => {
      window.removeEventListener('keydown', handleEscape, true);
      dragCleanupRef.current = null;
    };

    const removeListeners = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      removeEscapeListener();
    };

    const endPress = () => {
      released = true;
      setIsSeeking(false);
      removeListeners();
      if (phase === 'cancelled') {
        // The Escape that cancelled may still be held, and its next repeat would
        // close the player: keep listening until a new press of the key.
        window.addEventListener('keydown', handleEscape, true);
        dragCleanupRef.current = removeEscapeListener;
      }
    };

    const handleMouseUp = (upEvent: MouseEvent) => {
      if (upEvent.button !== 0) return;
      if (phase !== 'cancelled') seekToPointer(upEvent.clientX);
      endPress();
      swallowNextClick();
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('keydown', handleEscape, true);
    // So the unmount effect can tear this down if mouseup never fires.
    dragCleanupRef.current = removeListeners;
  }, [duration, seekTo]);

  // A drag that is still in progress when the player unmounts — the dialog
  // closed from elsewhere, a `?loadVideo` navigation, HMR — otherwise leaves
  // its listeners behind for the life of the tab, calling seekTo
  // against a detached <video> and setting state on an unmounted component
  // (ESCSUITE-176).
  useEffect(() => () => {
    dragCleanupRef.current?.();
  }, []);

  // Toggle mute
  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    video.muted = !video.muted;
    setIsMuted(video.muted);
  }, []);

  // Handle volume change
  const handleVolumeChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;

    const newVolume = parseFloat(e.target.value);
    video.volume = newVolume;
    setVolume(newVolume);
    if (newVolume === 0) {
      setIsMuted(true);
      video.muted = true;
    } else if (isMuted) {
      setIsMuted(false);
      video.muted = false;
    }
  }, [isMuted]);

  // Restart video from beginning
  const restart = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    video.currentTime = 0;
    setCurrentTime(0);
    video.play().catch(() => {
      setIsPlaying(false);
    });
  }, []);

  // Skip forward/backward
  const skip = useCallback((seconds: number) => {
    seekTo(currentTime + seconds);
  }, [currentTime, seekTo]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't handle if user is typing in an input
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }

      // Cmd/Ctrl/Alt chords belong to the browser — Cmd+0 resets zoom,
      // Cmd/Alt+Left is history back (ESCSUITE-223). Shift stays the player's.
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      // K, M and 0, while the recorder's single-key switch is off
      // (ESCSUITE-663). Space, the arrows, Home and End do the same jobs.
      if (singleKeyIsOff('escapecraft', e)) {
        return;
      }

      // Space is the only key here with a competing meaning: it is how the
      // platform presses whatever has focus (ESCSUITE-185). K, the arrows and
      // M mean nothing to a button, so they stay the player's wherever focus
      // sits.
      if (e.key === ' ' && spaceBelongsToTarget(e.target)) {
        return;
      }

      switch (e.key) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlayPause();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          skip(-5);
          break;
        case 'ArrowRight':
          e.preventDefault();
          skip(5);
          break;
        case 'ArrowUp':
          e.preventDefault();
          if (videoRef.current) {
            const newVol = Math.min(1, volume + 0.1);
            videoRef.current.volume = newVol;
            setVolume(newVol);
          }
          break;
        case 'ArrowDown':
          e.preventDefault();
          if (videoRef.current) {
            const newVol = Math.max(0, volume - 0.1);
            videoRef.current.volume = newVol;
            setVolume(newVol);
          }
          break;
        case 'm':
          e.preventDefault();
          toggleMute();
          break;
        case '0':
        case 'Home':
          e.preventDefault();
          seekTo(0);
          break;
        case 'End':
          e.preventDefault();
          seekTo(duration);
          break;
        case 'Escape':
          e.preventDefault();
          onClose?.();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlayPause, skip, toggleMute, seekTo, duration, volume, onClose]);

  // Calculate progress percentage
  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  const showPlayGlyph = isLoaded && !isPlaying && !hasError;

  return (
    <div className={styles.playerContainer}>
      {/* Video element */}
      <div className={styles.videoWrapper} onClick={togglePlayPause}>
        <video
          ref={videoRef}
          key={src}
          className={mediaType === 'audio' ? `${styles.video} ${styles.videoAudio}` : styles.video}
          src={src}
          autoPlay={autoPlay}
          preload="auto"
          playsInline
          onLoadedMetadata={handleLoadedMetadata}
          onTimeUpdate={handleTimeUpdate}
          onEnded={handleEnded}
          onError={handleError}
          onPlay={handlePlay}
          onPause={handlePause}
        />

        {/* Audio-only take: ONE centred glyph stands in for the picture and
            carries the state (ESCSUITE-319): the play triangle while paused,
            the speaker while playing. The click toggles playback through the
            wrapper, as it does on a video. */}
        {mediaType === 'audio' && (
          <div
            className={styles.audioPlaceholder}
            data-testid="audio-placeholder"
            data-glyph={showPlayGlyph ? 'play' : 'speaker'}
            aria-hidden="true"
          >
            {showPlayGlyph ? <PlayIcon /> : <SpeakerIcon />}
          </div>
        )}

        {/* Play overlay when paused (a video take; an audio take's glyph is above) */}
        {mediaType !== 'audio' && showPlayGlyph && (
          <div className={styles.playOverlay}>
            <PlayIcon />
          </div>
        )}

        {/* Error overlay */}
        {hasError && (
          <div className={styles.errorOverlay}>
            <span className={styles.errorIcon}>!</span>
            <p>This recording could not be played.</p>
            <p className={styles.errorHint}>It may be corrupted or in an unsupported format.</p>
          </div>
        )}

        {/* Loading overlay */}
        {!isLoaded && !hasError && (
          <div className={styles.loadingOverlay}>
            <div className={styles.spinner} />
          </div>
        )}
      </div>

      {/* Controls */}
      <div className={styles.controls}>
        {/* Progress bar. A slider to assistive tech (ESCSUITE-665); its keys
            (Left/Right, Home, End) are the player's own, bound on the window
            above, so Up and Down stay the volume here too. */}
        <div
          ref={progressRef}
          className={styles.progressContainer}
          role="slider"
          tabIndex={0}
          aria-label="Playback position"
          aria-valuemin={0}
          aria-valuemax={Math.floor(Math.max(duration, currentTime))}
          aria-valuenow={Math.floor(currentTime)}
          aria-valuetext={duration > 0 ? `${spokenTime(currentTime)} of ${spokenTime(duration)}` : spokenTime(currentTime)}
          aria-disabled={!isLoaded || hasError}
          onMouseDown={handleProgressMouseDown}
        >
          <div className={styles.progressTrack}>
            <div
              className={styles.progressFilled}
              style={{ width: `${progressPercent}%` }}
            />
            <div
              className={styles.progressHandle}
              style={{ left: `${progressPercent}%` }}
            />
          </div>
        </div>

        {/* Control buttons */}
        <div className={styles.controlsRow}>
          <div className={styles.controlsLeft}>
            {/* Play/Pause */}
            <button
              className={styles.controlButton}
              onClick={togglePlayPause}
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
              disabled={hasError}
            >
              {isPlaying ? <PauseIcon /> : <PlayIcon />}
            </button>

            {/* Restart */}
            <button
              className={styles.controlButton}
              onClick={restart}
              title="Restart"
              disabled={hasError}
            >
              <RestartIcon />
            </button>

            {/* Skip backward */}
            <button
              className={styles.controlButton}
              onClick={() => skip(-5)}
              title="Back 5s (←)"
              disabled={hasError}
            >
              <SkipBackIcon />
            </button>

            {/* Skip forward */}
            <button
              className={styles.controlButton}
              onClick={() => skip(5)}
              title="Forward 5s (→)"
              disabled={hasError}
            >
              <SkipForwardIcon />
            </button>

            {/* Volume controls. The slider stays in the DOM always — only its
                visibility (hover or focus-within, in VideoPlayer.module.css)
                is conditional — so axe-core and keyboard users can reach it
                (ESCSUITE-176); it used to mount only on hover, which hid it
                from both. */}
            <div className={styles.volumeContainer}>
              <button
                className={styles.controlButton}
                onClick={toggleMute}
                title={hint(isMuted ? 'Unmute' : 'Mute', 'M')}
              >
                {isMuted || volume === 0 ? <VolumeMuteIcon /> : volume < 0.5 ? <VolumeLowIcon /> : <VolumeHighIcon />}
              </button>
              <div className={styles.volumeSliderContainer}>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={isMuted ? 0 : volume}
                  onChange={handleVolumeChange}
                  className={styles.volumeSlider}
                  aria-label="Volume"
                />
              </div>
            </div>

            {/* Time display */}
            <span className={styles.timeDisplay}>
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
          </div>

          <div className={styles.controlsRight}>
            {title && <span className={styles.title}>{title}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

// Icons
function SpeakerIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" width="72" height="72">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" strokeLinecap="round" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" width="24" height="24">
      <path d="M8 5v14l11-7z" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" width="24" height="24">
      <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
    </svg>
  );
}

function RestartIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="20" height="20">
      <path d="M1 4v6h6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SkipBackIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
      <path d="M11 18V6l-8.5 6 8.5 6zm.5-6l8.5 6V6l-8.5 6z" />
    </svg>
  );
}

function SkipForwardIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
      <path d="M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z" />
    </svg>
  );
}

function VolumeHighIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="20" height="20">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" strokeLinecap="round" />
    </svg>
  );
}

function VolumeLowIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="20" height="20">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" strokeLinecap="round" />
    </svg>
  );
}

function VolumeMuteIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="20" height="20">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
      <line x1="23" y1="9" x2="17" y2="15" strokeLinecap="round" />
      <line x1="17" y1="9" x2="23" y2="15" strokeLinecap="round" />
    </svg>
  );
}

export default VideoPlayer;
