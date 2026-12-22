## lites

Control a [lites](https://github.com/gadiiii/lites) DMX lighting server from Companion. Buttons show live state: the active cue, fades, blackout, running effects and timeline time.

### Setup

1. Start lites. Its log prints the address to use under **Access on your network**, e.g. `http://192.168.1.20:3000`.
2. In Companion, add a **lites** connection. Enter that **host** and **port** (default 3000).
3. If lites has a password (Setup → Access, or `ADMIN_PASSWORD`) or an `API_KEY`, enter either one as the **password**. A dedicated `API_KEY` is recommended for Companion.

The connection logs in again and reconnects by itself if lites restarts.

### Presets

The presets are built from your show and update when you change it:

- **Cuelists**: GO (shows the next cue, amber while fading), BACK, STOP, a current-cue display, and one button per cue (green when active).
- **Presets**: one recall button per preset.
- **Positions**: one button per saved position, to aim the moving lights.
- **Master & blackout**: blackout toggle (red when active), master level display, ±10 %, full.
- **Tempo**: TAP (shows the current BPM), +1 and −1 BPM.
- **Groups**: flash (while held), full, off.
- **Effects**: toggle each effect (blue while running), all effects off.
- **Timelines**: play/pause with elapsed time (green while playing), stop & rewind.

### Actions

Cuelist GO / BACK / STOP / jump to cue · Preset recall with fade time · Position recall with move time · Blackout on / off / toggle · Grand master set / adjust (good on encoders) · Group dimmer, colour and flash · Effect on / off / toggle · All effects off · Tempo tap / set / adjust (good on encoders) · Timeline play / pause / toggle / stop & rewind

### Feedbacks

Blackout active · Cue is active · Cuelist fading · Effect running · Timeline playing

### Variables

- `blackout`: On / Off
- `master`: grand master %
- `tempo`: show tempo in BPM
- Per cuelist, named after it (e.g. a cuelist called "Main"): `cl_main_name`, `cl_main_cue`, `cl_main_next`, `cl_main_state` (Idle / Fading / Ready / End)
- Per timeline (e.g. "Intro"): `tl_intro_name`, `tl_intro_state`, `tl_intro_time`, `tl_intro_remaining`
