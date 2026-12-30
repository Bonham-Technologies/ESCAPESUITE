import { readFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'
import { importMediaAndAddToTimeline } from './artist'
import { AV_FIXTURE_WEBM } from './mediaHealth'

export async function replaceBytes(page: Page, type: string, bytes: Buffer) {
  // Replace only this context's imported picture. Keep a real storage row
  // with bytes so the missing-source guard cannot produce a false positive.
  await page.evaluate(({ type, data }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('video-editor-db')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('videos', 'readwrite')
      const store = tx.objectStore('videos')
      const read = store.getAll()
      read.onsuccess = () => {
        if (read.result.length !== 1) return tx.abort()
        const { id, metadata } = read.result[0]
        store.put({ id, metadata, type, bytes: Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer })
      }
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Expected one video row')) }
    }
  }), { type, data: bytes.toString('base64') })
}

// Preserve the stored video metadata. An older microphone-only take can
// look exactly like an unsupported movie, even down to its dimensions.
export async function replaceWithSound(page: Page, microphone: boolean, browserName: string) {
  const name = 'interview.webm'
  await importMediaAndAddToTimeline(page, { name, mimeType: 'video/webm', buffer: readFileSync(AV_FIXTURE_WEBM) })
  const file = microphone ? 'narration.webm' : 'unsupported-picture.mp4'
  const bytes = readFileSync(new URL('../fixtures/av/' + file, import.meta.url))
  const type = microphone ? 'video/webm;codecs=vp9,opus' : 'video/mp4'
  if (!microphone && browserName === 'webkit') {
    // macOS WebKit decodes MPEG-4 Part 2. Give just the video sample entry
    // an unknown codec in this copy, leaving the video track and Opus intact.
    const codec = bytes.indexOf('mp4v')
    expect(codec).toBeGreaterThan(0)
    bytes.write('zzzz', codec)
  }
  if (browserName === 'chromium') {
    const dimensions = await page.evaluate(async ({ type, data }) => {
      const video = document.createElement('video')
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type }))
      try {
        await new Promise<void>((resolve, reject) => {
          video.onloadeddata = () => resolve()
          video.onerror = () => reject(new Error('Expected playable audio'))
          video.preload = 'auto'
          video.muted = true
          video.src = url
        })
        return [video.videoWidth, video.videoHeight, video.duration > 0]
      } finally {
        video.removeAttribute('src')
        video.load()
        URL.revokeObjectURL(url)
      }
    }, { type, data: bytes.toString('base64') })
    expect(dimensions).toEqual([0, 0, true])
  }
  await replaceBytes(page, type, bytes)
  return name
}
