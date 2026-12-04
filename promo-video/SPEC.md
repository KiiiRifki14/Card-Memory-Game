# SPEC.md — Meja Main Promo ("Satu Meja, Semua Seru")

GOAL:    Viewers immediately want to open mejamain.web.id in their browser to play Meja Memori, UNO Klasik & No Mercy, and Urut Kilat solo or together via Room Code without installing anything.
OUTPUT:  HyperFrames, 1920 x 1080, 30 fps
TIME:    36.0 s x 30 fps = 1080 frames; Afternoon_at_the_Oak_Desk.mp3 (~73 BPM, ~24.6 frames/beat); voiceover clock (`vo.words.json`, +0.20s offset, ends 33.74s)
LOOK:
  ground:  #3A2415 (walnut wood), #1F4D36 (forest felt), #FBF1DE (woven linen paper, subtle CSS grain 2%);
  ink:     #FBF1DE on dark wood/felt (>12:1 contrast), #2B1A0F on linen/amber (>9:1 contrast);
  accent:  #F5B83D (warm amber 3D bevel #C68A14) — rationed to 1 highlighted headline phrase, active card/tile highlight, Room Code badge, and final CTA button;
  display: "Baloo 2" (700/800, 48–82 px, letter-spacing -0.02em) via @font-face assets/fonts/baloo2-latin.woff2;
  body:    "Nunito" (600/800, 30–38 px, tabular-nums);
  medium:  Warm wooden card-tavern & tactile HTML5 tabletop UI (4px solid bevels, 0 14px 32px rgba(24,12,4,0.38) contact shadows, zero neon).

OBJECTS:
  - Mascot: Chibi boy in forest-green hoodie with yellow compass star emblem, 8 transparent poses (`mascot-bored`, `hub-mascot`, `mascot-point`, `mascot-think`, `mascot-cheer`, `mascot-shock`, `mascot-win`, `mascot-wave`) + emote stickers.
  - Real Meja Main UI screens (1920x1080 captures): `screen-landing.png`, `screen-catalog.png`, `screen-memori.png`, `screen-uno.png`, `screen-urut.png`, `screen-room.png`.
  - Tactile game cards & tiles: Meja Memori cards (forest back with gold 4-point star, cream face with red sun / green leaf), UNO +2 / +4 Wild cards, Urut Kilat numbered wooden tiles (1-4), Room Code ticket (`C39K3G`, 4/4 player slots).
  - Official mark: `logo-meja-main.svg`.

MOTION:
  enter:   power4.out / expo.out (14–22 frames / 0.45–0.73s)
  move:    power2.inOut (12–18 frames / 0.4–0.6s)
  exit:    power3.in (8–12 frames / 0.25–0.4s)
  char:    back.out(1.4) / elastic.out(1, 0.5) playful squash-and-stretch on mascot only (never on UI/text)
  stagger: 3–5 frames per badge/tile

SHOTS:
  s01-hook (f0-276 | 0.0-9.2s):     Tavern table + mascot-bored + stalled 14% download card -> mascot snaps awake (hub-mascot) at f222, swats card off, pops golden star card full-frame; SFX whoosh-short @ 7.80s.
  s02-reveal (f276-417 | 9.2-13.9s): Golden card opens browser mejamain.web.id (screen-landing) -> 5% cursor clicks Main Sekarang @ 11.35s -> 3 wooden cards wipe to screen-catalog + mascot-point + "Gratis • Tanpa Login"; SFX click @ 11.38s.
  s03-memori (f417-579 | 13.9-19.3s): Felt table glide to screen-memori -> 1.8x isolated card pair flips in 3D to match star emblem + "4-200 Kartu" & "12 Skill Acak" badges; mascot-think -> mascot-cheer; SFX pop @ 15.25s.
  s04-uno (f579-696 | 19.3-23.2s):   Whip onto uno-table-bg + screen-uno -> +2 and +4 Wild cards slam center + mascot-shock + sweat/star emotes + "Tumpuk +4 Challenge"; SFX whoosh @ 19.15s, uno-plus4 @ 21.45s.
  s05-urut-room (f696-888 | 23.2-29.6s): Glide to screen-urut + 4 enlarged wooden tiles pulsing 1-2-3-4 -> cursor clicks Buat Room -> morphs to screen-room + C39K3G 4/4 players + mascot-win leaping; SFX ping @ 23.85s, notification @ 27.85s.
  s06-endcard (f888-1080 | 29.6-36.0s): Walnut & felt sash -> mascot-wave + logo-meja-main.svg + "Meja Main" wordmark + 3D amber button mejamain.web.id + "Satu meja kayu, semua seru.", held dead still f1012-1080; SFX chime @ 31.25s.

BANNED:
  - dark void / black navy background with floating small cards
  - neon glow, bloom, lens flares, floating decorative particles
  - cream-serif-mono-pill generic look
  - 3-card row slides or KPI grids
  - titles drifting or breathing after landing
  - docked corner logo watermark
  - fake/invented UI mockups or raw uncleaned checkerboard images

QA:
  - Frame 0 (0.0s): Rich wooden tavern + mascot-bored + stalled download card (never blank).
  - 8.9s & 9.4s: Golden card fill -> browser reveal match cut.
  - 15.8s: 3D memory card match + readable badges >= 30px.
  - 21.6s: UNO +4 slam + shocked mascot + clear contrast.
  - 28.4s: Room Code C39K3G 4/4 + mascot-win leap.
  - 34.5s: End card dead still, logo + mejamain.web.id sharp at 1080p and 360px phone sheet.
