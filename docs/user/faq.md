# Frequently asked questions

## Does it cost anything, and do I need an account?

No. ESCAPE Suite is free at [escapesuite.tech](https://escapesuite.tech), with no account and no
sign-up. It is open source under the Apache License 2.0 ([LICENSE](../../LICENSE)).

## Are my recordings uploaded?

No. What you record and edit stays in your browser's storage on this device, or in files you save
or download. One exception: when another site shows ESCAPEARTIST or ESCAPECRAFT inside its own
page, that page is sent your exports, and recordings you upload to it. See
[What stays on your device](privacy.md).

## What does the site record about me?

escapesuite.tech counts page views and feature events with Vercel Web Analytics, which uses no
cookies; the [Privacy Policy](https://escapesuite.tech/privacy) lists exactly what it records. The
offline files collect no analytics.

## Where are my recordings and projects kept?

In your browser's storage for the site, on this device. Clearing the site's data in your browser
deletes them, so download or export what you want to keep. In ESCAPEARTIST, **File > Save Project**
saves a project as a file. Where your browser offers it, ESCAPECRAFT's **Save recordings to a
folder** also writes each recording to a folder you choose ([Recording with ESCAPECRAFT](recording.md)).

## Which browsers does it work in?

Recording works in Chrome, Edge, Firefox and Safari. Exporting WebM or MP4 needs your browser's
video encoder (WebCodecs), which Chrome, Edge, Firefox ESR 153.9+ and Safari 26.6+ provide; GIF
export works without it. Some features need a particular browser:
[Known limitations](https://escapesuite.tech/limitations) lists them.

Firefox ESR is the Extended Support Release that many managed and Red Hat Enterprise Linux computers
have; the ordinary Firefox was measured from 155. We measured 153.9 ESR as Mozilla ships it, on
Ubuntu Linux, in December 2026: it recorded, and it exported WebM with sound. We have not measured
Red Hat's own build of it. MP4 is the part that may differ: Firefox on Linux uses the computer's own
H.264 encoder, and without one ESCAPEARTIST offers WebM and GIF only, and says so.

## Why does my MP4 have no sound in Firefox?

Firefox has no AAC audio encoder, so an MP4 made in Firefox is silent, from ESCAPEARTIST's export
or ESCAPECRAFT's MP4 download. Choose WebM, which keeps the sound in Firefox, or make the MP4 in
Chrome, Edge or Safari.

## Does it work on a phone or tablet?

No. ESCAPE Suite is made for desktop browsers. Its pages may open on a phone or tablet, but
recording, editing and exporting there are not supported.

## Does it work without an internet connection?

Yes. On escapesuite.tech, each app keeps working offline once you have opened it while online.
For a computer that never connects, use the offline single-file builds:
[Air-gapped deployment](offline.md) says which to use and how to check them.

Two features may need a download first: Translate captions, and Transcribe to captions without a
speech model folder. Your browser may download the model for each from its maker the first time, so
with no network they work only if that model is already installed in that browser. With
[your own speech model](captions.md#with-your-own-speech-model), Transcribe to captions works with
no network and no download.

## Can I caption a video, or cut out the pauses?

Yes, in ESCAPEARTIST: see [Captions](captions.md) and [Remove silences](remove-silences.md).
Transcribing uses your browser's own on-device speech recognition, or
[your own speech model](captions.md#with-your-own-speech-model). Without a speech model folder, the
button appears only where your browser has on-device recognition. Translating uses your browser's
own on-device translation, so it appears only in browsers that have it. Your audio and captions are
not sent anywhere for them.
