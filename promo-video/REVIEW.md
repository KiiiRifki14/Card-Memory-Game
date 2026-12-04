# REVIEW.md — Meja Main Promo Video ("Satu Meja, Semua Seru")

## Creative Calls & Unbuilt Storylines
- **Selected Storyline (Option A — "Satu Meja, Semua Seru"):** Built as a continuous wooden-tavern-to-felt-table journey (`1920x1080`, `30 fps`, `36.0 s` / `1080` frames) driven by a cheerful young Indonesian male voiceover (`edge-tts` `id-ID-ArdiNeural`, `+22Hz` pitch, `+11%` rate, `vo.words.json`) and Meja Main's official BGM (`Afternoon_at_the_Oak_Desk.mp3`) + 8 non-overlapping SFX cues.
- **Voiceover Provider Decision:** HeyGen TTS (`heygen-tts.mjs` and `media-use generate --type voice`) required a paid HyperFrames Pro subscription on the user's account, so per user confirmation we used local `edge-tts` (`id-ID-ArdiNeural`) with tuned pitch/rate and exact `WordBoundary` timestamps.
- **Unbuilt Storylines (preserved in [STORYLINES.md](STORYLINES.md)):**
  - *Option B ("Bubar Bengong, Gabung Meja")*: 4-panel dim split-screen collapsing into one wooden table.
  - *Option C ("Anti Ribet, Langsung Gas!")*: Beat-synced match cuts on one central card with mascot emote commentary.

## What Was Measured vs. Visually Checked
- **Measured (`hyperframes check --json`):**
  - Lint: `0` errors (`4` informational `timeline_track_too_dense` warnings for scenes holding 4-6 sequential clips).
  - Runtime: `0` errors, `0` warnings.
  - Layout: `0` errors, `0` warnings (resolved `text_occluded` on `+2`/`+4` cards and `wild-label` in `s04-uno`).
  - Motion & Contrast & Craft: `0` errors, `0` warnings (resolved contrast AA on `s03-memori` card numbers, `dead_stretch` in `s01-hook`, and `text_below_floor` in `s05-urut-room`).
  - Audio: `ffprobe`/`ffmpeg` is not installed on this machine, so `check` reported `audio_source_unreadable` (`ffprobe not found`) for the `.mp3` files; **audio timing and loudness in a final `.mp4` mix were NOT heard or measured via `hyperframes audio` yet**, though `vo.mp3` duration (`33.538s`) and word boundaries were measured directly from `edge-tts` and inspected via `read_file`.
- **Visually Checked (`snapshot --review`):**
  - Inspected `review-beats.jpg`, `review-phone.jpg` (360px width), and all 5 seam sheets (`review-seam-01`..`05.jpg`). Verified clean mascot cutouts (no checkerboard artifacts), crisp `Baloo 2` + `Nunito` legibility at 360px, real captured Meja Main UI screens (`screen-landing`, `screen-catalog`, `screen-memori`, `screen-uno`, `screen-urut`, `screen-room`), and smooth match-cut handoffs.

## Weakest Shot & Future Improvement
- **Weakest shot:** `s02-reveal` around `11.55s` catches the 3-card wooden wipe mid-transition over `screen-landing`; extending `s02-reveal` by ~0.4s or sliding slightly slower across `screen-catalog` would let the 3 game cards in the catalog breathe slightly longer if desired.

## Warnings Kept on Purpose
- `timeline_track_too_dense` (4–6 `.clip` groups inside `s01`–`s04`): Kept intentionally so each narrative beat stays self-contained in one scene file rather than splitting every single badge into separate sub-compositions.
