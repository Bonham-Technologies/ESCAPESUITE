# What stays on your device

ESCAPE Suite says that nothing you record or edit leaves your machine. This page says what that
covers in plain words, and where it stops. It is not a privacy policy; for that, see the
[Privacy Policy](https://escapesuite.tech/privacy). For what enforces each claim and which test
checks it, see the [threat model](../THREAT-MODEL.md).

## What it covers

- **Your recordings, imported files, projects and captions.** ESCAPECRAFT and ESCAPEARTIST keep
  them in your browser's storage on this device, or in files you save or download. They are not
  uploaded.
- **Your camera, microphone and screen.** What they capture is recorded in the browser on this
  device and is not sent anywhere.
- **Your exports.** ESCAPEARTIST makes the exported file in your browser, and it goes to your
  computer.
- **Captions and translation.** Transcribe to captions uses your browser's own on-device speech
  recognition, or a speech model that you bring as a
  [folder of files](offline.md#transcribe-with-your-own-speech-model-folder), which also runs on
  this device. Translate captions uses your browser's own on-device translation. ESCAPEARTIST sends
  no audio or captions anywhere for them.

There is no account and no sign-in.

## Where it stops

- **A page that embeds an app is sent your work there.** Another site can show ESCAPEARTIST or
  ESCAPECRAFT inside its own page (the [integration API](../reference/integration-api.md)). Embedded
  ESCAPEARTIST sends that page each export when it finishes, and embedded ESCAPECRAFT offers an
  **Upload to host** button that sends it a recording. escapesuite.tech itself cannot be shown
  inside another site's page.
- **Your browser may download a speech or translation model.** The first time you transcribe in a
  language without a speech model folder, or translate between two languages, your browser may
  download its on-device model from its maker (Chrome gets it from Google). ESCAPEARTIST asks first,
  and the download is the browser's own request. With no network, transcribing without a
  folder and translating work only if the model is already installed in that browser. With a speech
  model folder, Transcribe to captions works with no network and no download: you fetch the files
  yourself, and ESCAPEARTIST never downloads them.
- **The hosted site counts page views.** escapesuite.tech uses Vercel Web Analytics, with no
  cookies: page views and feature events such as "recording started", with the details the
  [Privacy Policy, section 2.1](https://escapesuite.tech/privacy) lists. The offline files
  collect no analytics at all.
- **Your browser and its extensions.** The browser makes requests of its own, such as updates and
  safe-browsing checks, and an extension that can read pages can read the app too. No page can stop
  either. For a computer that must not reach a network, disconnect it.

## The offline files

The offline single-file builds make no network requests of their own, and carry a policy inside
the file that refuses them ([Air-gapped deployment](offline.md)). Two things to know:

- **Opened from disk in Chrome or Edge, every local HTML file shares one storage.** Any other HTML
  file you open from disk in the same browser profile can read what the offline apps store. Open
  only HTML files you trust in that profile, or give the offline tools a profile of their own.
  Firefox and Safari are not tested, so assume the same there. See
  [The shared file origin](offline.md#the-shared-file-origin).
- **Their only links to another site** are in their help sheets: the network readout's two links
  to Known limitations, and one link per app to its guide on escapesuite.tech. Nothing opens them
  unless you click.

## Check it yourself

Each app's help sheet shows the page's own count of its network requests. To check independently,
use your browser's developer tools: [Known limitations](https://escapesuite.tech/limitations#check-it-yourself)
says how.
