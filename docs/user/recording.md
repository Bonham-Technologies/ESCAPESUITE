# Recording with ESCAPECRAFT

ESCAPECRAFT records your screen, webcam and microphone in your browser. Each recording is saved
in your browser's storage on this device. To trim it, caption it or remove its pauses, open it in
ESCAPEARTIST ([Editing with ESCAPEARTIST](editing.md)).

## Choose your sources

The **Sources** panel has four switches: **Screen**, **Webcam**, **Microphone** and
**System Audio**. Turn on the ones you want in the recording.

- **Webcam** and **Microphone** each have a device picker. Until you have allowed the camera or
  microphone once, the picker offers only the default device; after that it lists each one by name.
- **Voice processing** (on at first) reduces echo and background noise and evens out your
  microphone's level. Turn it off for music, or for a microphone that already does this.
- **System Audio** records the sound your computer plays. Only some browsers can capture it; where
  yours cannot, the switch is off and says why. See
  [Known limitations](https://escapesuite.tech/limitations#system-audio).

## Test your microphone

With **Microphone** on, **Test microphone** sits under its picker. ESCAPECRAFT opens no
microphone until you record, so use the test to check the one you picked, and its level, before a
take.

1. Press **Test microphone**. Your browser may ask to use the microphone.
2. Speak. A level meter shows what the microphone hears.
3. Press **Stop test** to close it. Left alone, the test closes itself after 10 seconds. The
   browser's recording indicator goes off when it closes.

The test uses the microphone in the picker and its **Voice processing** setting. It closes by
itself when you change either, turn **Microphone** off, or start a recording. Once your browser has
allowed the microphone, the microphone picker lists your microphones by name.

## Record

1. Press the round **Start recording** button, or press **R**.
2. If Screen is on, your browser asks what to share, such as your **entire screen**, one
   **window** or one **browser tab**. The entire screen captures everything you switch to. A window
   or a tab leaves everything else out of the recording, ESCAPECRAFT's own tab included.
3. A three-second countdown runs, then recording starts. The timer shows how long you have
   recorded.
4. Press **Stop recording** (**S**) when you are done. The recording appears at the top of
   **Recordings**.

While recording you can:

- **Pause** and **Resume** with the pause button or **P**.
- **Mark this moment** with the flag button or **M**, for a mistake to cut or the start of
  a section. In ESCAPEARTIST each mark is a marker on the timeline.
- **Cancel** with the cancel button or **Esc**. A cancelled recording is not saved.

**Record only a region of the screen** records part of what you share: after you choose what to
share, draw the region on the preview, and nothing outside it is saved.

## Webcam overlay

With both Screen and Webcam on, the webcam is drawn on top of your screen. The **Webcam Overlay**
panel sets its corner, its size, and whether it is a circle or a rectangle.

**Record webcam as a separate track** saves the screen and the webcam as separate files instead,
so you can place the webcam yourself in ESCAPEARTIST. Only some browsers can do this; where yours
cannot, the switch is off and says why.

## Float controls

**Float controls** opens a small window that stays on top of whatever you are recording. It has
the timer, the level meters and the record, pause, stop and cancel buttons, so you do not have to
switch back to the ESCAPECRAFT tab.

The button appears only where your browser can open such a window (Document Picture-in-Picture)
and only when ESCAPECRAFT is not embedded in another page. See
[Known limitations](https://escapesuite.tech/limitations#float-controls).

## Speaker notes

Type notes in **Speaker notes** to read while you record. They stay on this device and are never
recorded. With Float controls open, the notes show in that small window. If you record your whole
screen, anything on it is in the recording, that window included: record a window or a tab
instead to keep your notes out of view
([Known limitations](https://escapesuite.tech/limitations#speaker-notes)).

## Your recordings

Each recording in **Recordings** has buttons to:

- **Play** it.
- **Download** it as WebM, straight away. A browser that can only record MP4, such as Safari
  before 18.4, gives you that MP4 instead.
- Download it as **MP4**, or its sound alone as **M4A**. Your browser converts the recording on
  this device, which takes about as long as the recording itself. These buttons work only where
  your browser can convert; where it cannot, the button stays on screen, turned off, with the
  reason beside it. One conversion runs at a time, and you can cancel it.
- **Open in Editor**, to edit it in ESCAPEARTIST.
- **Delete** it.

Where your browser can write to a folder you choose, **Save recordings to a folder** also saves
each new recording there as a file, so it does not depend on the browser keeping its storage. See
[Known limitations](https://escapesuite.tech/limitations#save-recordings-to-a-folder).

## Keyboard shortcuts

| Key | Action |
|---|---|
| **R** | Start recording |
| **P** | Pause or resume |
| **S** | Stop recording |
| **M** | Mark this moment |
| **Esc** | Cancel the countdown or the recording |

If a letter sometimes sets one of these off by accident, as it can with dictation, turn off
**Single-key shortcuts**, beside the list of keys under the Record button or in **Help**. **Esc**
keeps working, every button still does the same job, and this browser remembers your choice.
