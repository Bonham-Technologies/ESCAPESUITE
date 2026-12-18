---
"@escapesuite/craft": patch
---

In Firefox, starting a recording in ESCAPECRAFT could freeze the page at "Recording starts in 1" on some Linux audio setups (it was seen with PulseAudio on a heavily loaded machine). ESCAPECRAFT no longer makes the audio-clock request that could hang there, so the countdown ends and the take starts. Recordings in other browsers are unchanged.
