// The offline player page (ESCSUITE-564): one HTML file, written beside an
// exported video, that plays it with switchable captions, chapters and a
// clickable transcript when opened from a folder with no server.
//
// Pure: no DOM, no store. The export dialog hands it the video's file name,
// the title, the caption tracks and the chapters, and writes the string it
// returns. Everything the page shows is in the HTML itself, every piece of user
// text escaped; its one inline script reads the cues back out of the
// transcript's own markup and adds them as text tracks with `addTextTrack` and
// `VTTCue`, because a `<track src>` is a fetch, which Chromium refuses from
// file://. Like the offline builds (`scripts/offline-csp.mjs`), the page
// carries a Content-Security-Policy `<meta>` that admits no network source:
// its script and style by SHA-256 hash, and the video beside it.
import type { CaptionCue } from './captions';
import { formatChapterTime } from '../utils/youtubeChapters';

/** One caption track as the page shows it: its menu label, its language (a BCP 47 tag) when known, its cues. */
export interface PlayerCaptionTrack {
  label: string;
  language?: string;
  cues: CaptionCue[];
}

/** One chapter: seconds from the start of the video, and its title. */
export interface PlayerChapter {
  time: number;
  title: string;
}

export interface PlayerPageInput {
  /** The video's file name, as it sits beside the page. */
  videoFileName: string;
  title: string;
  tracks: PlayerCaptionTrack[];
  chapters: PlayerChapter[];
}

/**
 * The page's script. It runs at the end of `<body>`, so the elements exist.
 * Plain ES5-ish code, no modules: it runs as it is in any browser that plays
 * the video. Changing it changes `PLAYER_SCRIPT_HASH` (the unit test says to
 * what).
 */
export const PLAYER_SCRIPT = `(function () {
  'use strict';
  var video = document.getElementById('video');
  var lists = [].slice.call(document.querySelectorAll('ol.transcript'));
  var toggle = document.getElementById('captions-toggle');
  var select = document.getElementById('captions-language');
  var current = 0;
  var on = true;
  var lines = function (list) { return [].slice.call(list.querySelectorAll('button[data-start]')); };
  // A cue's text is WebVTT cue text, so the browser reads tags and entities
  // in it: escape them, as a WebVTT sidecar does, to show the text as written.
  var vtt = function (text) { return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
  video.addEventListener('error', function () {
    document.getElementById('video-error').hidden = false;
  });
  var tracks = lists.map(function (list) {
    var track = video.addTextTrack('captions', list.getAttribute('data-label') || '', list.getAttribute('lang') || '');
    lines(list).forEach(function (line) {
      track.addCue(new VTTCue(Number(line.getAttribute('data-start')), Number(line.getAttribute('data-end')),
        vtt(line.querySelector('.cue').textContent)));
    });
    return track;
  });
  function highlight() {
    var t = video.currentTime;
    lists.forEach(function (list, i) {
      lines(list).forEach(function (line) {
        var active = i === current && t >= Number(line.getAttribute('data-start')) && t < Number(line.getAttribute('data-end'));
        if (active) line.setAttribute('aria-current', 'true');
        else line.removeAttribute('aria-current');
      });
    });
  }
  function render() {
    lists.forEach(function (list, i) { list.hidden = i !== current; });
    if (toggle) toggle.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (select) select.value = String(current);
    highlight();
  }
  // A track not shown is 'disabled', not 'hidden': Firefox and WebKit turn a
  // hidden caption track into a disabled one themselves, so every engine
  // agrees only on 'disabled'. Nothing here reads a track's cues back.
  function apply() {
    tracks.forEach(function (track, i) { track.mode = on && i === current ? 'showing' : 'disabled'; });
    render();
  }
  if (toggle) toggle.addEventListener('click', function () { on = !on; apply(); });
  if (select) select.addEventListener('change', function () { current = Number(select.value); on = true; apply(); });
  // The browser's own captions menu can pick a track, or none, too.
  video.textTracks.addEventListener('change', function () {
    var showing = -1;
    tracks.forEach(function (track, i) { if (track.mode === 'showing') showing = i; });
    on = showing >= 0;
    if (on) current = showing;
    render();
  });
  document.addEventListener('click', function (event) {
    var target = event.target && event.target.closest ? event.target.closest('button[data-start]') : null;
    if (target) video.currentTime = Number(target.getAttribute('data-start'));
  });
  video.addEventListener('timeupdate', highlight);
  video.addEventListener('seeked', highlight);
  apply();
})();`;

/** The page's style: dark text on white, a visible focus ring, the current transcript line marked. */
export const PLAYER_STYLE = `
body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #1a1a1a; background: #fff; }
main { max-width: 960px; margin: 0 auto; padding: 16px; }
h1 { font-size: 1.5rem; margin: 0 0 12px; }
h2 { font-size: 1.125rem; margin: 16px 0 8px; }
video { display: block; width: 100%; max-height: 70vh; background: #000; }
.controls { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin: 12px 0; }
button, select { font: inherit; color: #1a1a1a; background: #f2f2f2; border: 1px solid #595959; border-radius: 4px; padding: 4px 10px; }
button[aria-pressed="true"] { background: #1a1a1a; color: #fff; }
button:focus-visible, select:focus-visible { outline: 3px solid #0b57d0; outline-offset: 2px; }
ol { list-style: none; margin: 0; padding: 0; }
ol button { display: flex; gap: 12px; width: 100%; text-align: left; background: none; border-color: transparent; }
ol button:hover { background: #f2f2f2; }
ol button[aria-current="true"] { background: #fff3bf; border-color: #595959; }
.time { flex: none; font-variant-numeric: tabular-nums; color: #4a4a4a; }
.cue { white-space: pre-line; }
.transcript { max-height: 50vh; overflow-y: auto; }
#video-error { color: #a50e0e; font-weight: bold; }
`;

/** `'sha256-…'` of {@link PLAYER_SCRIPT}, as a browser hashes an inline script. */
export const PLAYER_SCRIPT_HASH = "'sha256-XsRETSk2VA294CWl1i5OuRvVG8tz8LP8NUmo8oHhZqs='";
/** `'sha256-…'` of {@link PLAYER_STYLE}. */
export const PLAYER_STYLE_HASH = "'sha256-SvjCr7hUotKTzG/iqICPv1csS67ZsVuwAxqc2fzcu3g='";

/**
 * The page's policy. Every directive not named falls back to `default-src
 * 'none'` (connect-src, img-src, font-src, frame-src, object-src…). The one
 * thing it loads is the video beside it: a file: URL opened from disk, or the
 * same server when the folder is served (`'self'`).
 */
export function playerPageCsp(): string {
  return [
    "default-src 'none'",
    `script-src ${PLAYER_SCRIPT_HASH}`,
    `style-src ${PLAYER_STYLE_HASH}`,
    "media-src 'self' file:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** Text as HTML text or a quoted attribute value. */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A time for a `data-` attribute: seconds, to the millisecond, no trailing zeros. */
const seconds = (time: number) => String(Number(time.toFixed(3)));

/**
 * The cues that fall in the exported `range`, timed from its start and cut at
 * its edges. A cue that only touches an edge is dropped.
 */
export function cuesInRange(cues: readonly CaptionCue[], range: { start: number; end: number }): CaptionCue[] {
  return cues
    .filter((cue) => cue.end > range.start && cue.start < range.end)
    .map((cue) => ({
      start: Math.max(cue.start, range.start) - range.start,
      end: Math.min(cue.end, range.end) - range.start,
      text: cue.text,
    }));
}

/** The page for `input`, as one HTML string. */
export function buildPlayerPage(input: PlayerPageInput): string {
  const title = input.title.trim() || 'Video';
  const { tracks, chapters } = input;
  const latest = Math.max(0, ...chapters.map((c) => c.time), ...tracks.flatMap((t) => t.cues.map((c) => c.start)));
  const time = (t: number) => formatChapterTime(t, latest >= 3600);
  const name = escapeHtml(input.videoFileName);

  const parts: string[] = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(playerPageCsp())}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="generator" content="ESCAPEARTIST">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${PLAYER_STYLE}</style>`,
    '</head>',
    '<body>',
    '<main>',
    `<h1>${escapeHtml(title)}</h1>`,
    `<video id="video" controls preload="metadata" src="${escapeHtml(encodeURIComponent(input.videoFileName))}"></video>`,
    `<p id="video-error" role="alert" hidden>The video “${name}” did not load. Keep it in the same folder as this page, under that name.</p>`,
  ];

  if (tracks.length > 0) {
    parts.push('<div class="controls" role="group" aria-label="Captions">');
    parts.push('<button type="button" id="captions-toggle" aria-pressed="true">Captions</button>');
    if (tracks.length > 1) {
      parts.push('<label for="captions-language">Caption language</label>');
      parts.push('<select id="captions-language">');
      tracks.forEach((track, i) => parts.push(`<option value="${i}">${escapeHtml(track.label)}</option>`));
      parts.push('</select>');
    }
    parts.push('</div>');
  }

  if (chapters.length > 0) {
    parts.push('<nav aria-labelledby="chapters-heading">', '<h2 id="chapters-heading">Chapters</h2>', '<ol class="chapters">');
    for (const chapter of chapters) {
      parts.push(
        `<li><button type="button" data-start="${seconds(chapter.time)}"><span class="time">${time(chapter.time)}</span> ${escapeHtml(chapter.title)}</button></li>`
      );
    }
    parts.push('</ol>', '</nav>');
  }

  if (tracks.length > 0) {
    parts.push('<section aria-labelledby="transcript-heading">', '<h2 id="transcript-heading">Transcript</h2>');
    tracks.forEach((track, i) => {
      const lang = track.language ? ` lang="${escapeHtml(track.language)}"` : '';
      parts.push(`<ol class="transcript" data-label="${escapeHtml(track.label)}"${lang}${i > 0 ? ' hidden' : ''}>`);
      for (const cue of track.cues) {
        parts.push(
          `<li><button type="button" data-start="${seconds(cue.start)}" data-end="${seconds(cue.end)}"><span class="time">${time(cue.start)}</span> <span class="cue">${escapeHtml(cue.text)}</span></button></li>`
        );
      }
      parts.push('</ol>');
    });
    parts.push('</section>');
  }

  parts.push('</main>', `<script>${PLAYER_SCRIPT}</script>`, '</body>', '</html>', '');
  return parts.join('\n');
}
