/**
 * ESCSUITE-638: the user guide (`docs/user/*.md`) covers the features shipped
 * after it was written: voice-over (ESCSUITE-515, its pause-and-seek stop
 * ESCSUITE-600), the portrait, square and 4:5 project presets (ESCSUITE-535),
 * ESCAPECRAFT's Test microphone (ESCSUITE-554) and Check captions
 * (ESCSUITE-569). Each file must name its features, in the words the app uses,
 * so a guide that falls silent on one of them fails here.
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

/** The text of one `##` section, from its heading to the next `##` heading. */
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`)
  assert.ok(start >= 0, `expected a "## ${heading}" section`)
  const body = text.slice(start + 1)
  const next = body.indexOf('\n## ', 1)
  return next < 0 ? body : body.slice(0, next)
}

test('editing.md has a "Record a voice-over" section: the button, its stop and where the take lands', () => {
  const text = section(read('docs/user/editing.md'), 'Record a voice-over')
  assert.match(text, /\*\*Record voice-over\*\*/)
  assert.match(text, /\*\*Stop voice-over\*\*/)
  assert.match(text, /\*\*Mute timeline while recording\*\*/)
  assert.match(text, /pausing (playback )?or (seeking|moving the playhead)/i, 'says a pause or a seek stops it')
  assert.match(text, /playhead/i)
  assert.match(text, /undo/i)
})

test('editing.md has a "Portrait and square projects" section naming all three presets and their sizes', () => {
  const text = section(read('docs/user/editing.md'), 'Portrait and square projects')
  assert.match(text, /\*\*Resolution\*\*/)
  assert.match(text, /Portrait 9:16/)
  assert.match(text, /1080x1920/)
  assert.match(text, /Square 1:1/)
  assert.match(text, /1080x1080/)
  assert.match(text, /Portrait 4:5/)
  assert.match(text, /1080x1350/)
})

test('editing.md quotes no export resolution size for portrait projects', () => {
  const text = section(read('docs/user/editing.md'), 'Portrait and square projects')
  assert.doesNotMatch(text, /608/)
  assert.doesNotMatch(text, /1080p\s*[—-]/)
})

test('recording.md has a "Test your microphone" section: the button, the meter, the stop and the take', () => {
  const text = section(read('docs/user/recording.md'), 'Test your microphone')
  assert.match(text, /\*\*Test microphone\*\*/)
  assert.match(text, /\*\*Stop test\*\*/)
  assert.match(text, /meter/i)
  assert.match(text, /10 seconds/)
  assert.match(text, /start(ing)? (a|the) (recording|take)/i, 'says starting a take closes it')
})

test('captions.md has a "Check captions" section: the button, what it flags and Go to', () => {
  const text = section(read('docs/user/captions.md'), 'Check captions')
  assert.match(text, /\*\*Check captions\*\*/)
  assert.match(text, /\*\*Go to\*\*/)
  assert.match(text, /\*\*Export Video\*\*|Export/)
  assert.match(text, /20 characters per second/)
  assert.match(text, /42 characters/)
  assert.match(text, /overlap/i)
})

// ESCSUITE-672: since ESCSUITE-607 a speech model folder the user brings
// transcribes in Firefox and Safari too.
const flat = (text) => text.replace(/\s+/g, ' ')

test('captions.md has a "With your own speech model" section that links to the offline guide\'s', () => {
  const text = read('docs/user/captions.md')
  assert.match(text, /\n### With your own speech model\n/)
  assert.match(text, /\]\(offline\.md#transcribe-with-your-own-speech-model-folder\)/)
  assert.match(read('docs/user/offline.md'), /\n## Transcribe with your own speech model folder\n/)
})

test('neither captions.md nor faq.md says transcribing needs built-in recognition', () => {
  const captions = flat(read('docs/user/captions.md'))
  const faq = flat(read('docs/user/faq.md'))
  assert.doesNotMatch(captions, /The button appears only where your browser has that; see \[Known limitations\]\([^)]*#transcribe-captions\)/)
  assert.doesNotMatch(captions, /With no network, transcription works only if/)
  assert.doesNotMatch(faq, /Transcribing and translating use your browser's own/)
  assert.doesNotMatch(faq, /Transcribe to captions and Translate captions are the exception/)
})

test('faq.md says you can bring your own speech model, and that translating needs the browser', () => {
  const faq = flat(read('docs/user/faq.md'))
  // Once in the offline answer, once in the captions answer.
  assert.equal(faq.split('](captions.md#with-your-own-speech-model)').length - 1, 2)
  assert.match(faq, /Translating uses your browser's own on-device translation, so it appears only in browsers that have it/)
})

// ESCSUITE-724: the same folder, on the page that says what leaves the device.
test('privacy.md covers transcribing with a speech model folder, and keeps the condition on translating', () => {
  const text = flat(read('docs/user/privacy.md'))
  const link = 'offline.md#transcribe-with-your-own-speech-model-folder'
  assert.ok(text.includes(`or a speech model that you bring as a [folder of files](${link}), which also runs on this device`))
  assert.match(text, /Translate captions uses your browser's own on-device translation/)
  assert.match(text, /ESCAPEARTIST sends no audio or captions anywhere for them/)
  assert.match(text, /translate between two languages, or transcribe in a language with your browser's own recognition, your browser may download/)
  assert.match(text, /With no network, these work only if the model is already installed in that browser/)
  assert.match(text, /With a speech model folder, Transcribe to captions works with no network and no browser download/)
})
