# lites — Local DMX Web Controller

A real-time DMX512 lighting controller with a web UI. The Node.js server drives an **ENTTEC DMX USB Pro** interface; the React frontend provides a Lightkey-inspired stage view accessible from any device on your local network.

```
┌──────────────────────────────────────────────────────┐
│  Browser (any device)                                │
│  React + Konva stage  ←──WebSocket──→  Node server   │
│                                            │         │
│                                       ENTTEC USB Pro │
│                                            │         │
│                                       DMX fixtures   │
└──────────────────────────────────────────────────────┘
```

---

## Prerequisites

| Tool | Version |
|------|---------|
| Node.js | ≥ 20 |
| npm | ≥ 10 |

---

## Quick Start

```bash
# 1. Clone / enter the project
cd lites

# 2. Install all dependencies (root + shared + server + client)
npm install

# 3. Copy and configure the environment file
cp .env.example .env
# Edit .env and set SERIAL_PORT to your ENTTEC device path (see below)

# 4. Start both server and client in development mode
npm run dev
```

Open **http://localhost:5173** in your browser.

> **No hardware?** The server runs fine without an ENTTEC device attached — it will log a warning and continue in headless mode. All UI controls still work and state is persisted.

---

## Serial Port Configuration

### macOS

The ENTTEC DMX USB Pro appears as a USB-serial device:

```bash
ls /dev/tty.usbserial*
# e.g. /dev/tty.usbserial-EN231234
```

Set in `.env`:
```
SERIAL_PORT=/dev/tty.usbserial-EN231234
```

macOS 12+ includes the FTDI driver built-in; no extra drivers needed.

### Linux (including Raspberry Pi)

The device appears as `/dev/ttyUSB0` (or `ttyUSB1` if other USB-serial devices are connected):

```bash
ls /dev/ttyUSB*
dmesg | grep ttyUSB   # confirm device name after plugging in
```

**Grant your user access to the serial port:**

```bash
sudo usermod -a -G dialout $USER
# Log out and back in (or reboot) for the group change to take effect
```

**Optional — persistent udev rule** (so the device always gets a predictable name):

```bash
# Find the idVendor and idProduct
udevadm info -a /dev/ttyUSB0 | grep -E 'idVendor|idProduct'
# ENTTEC Pro: idVendor=="0403", idProduct=="6001"

# Create rule
sudo tee /etc/udev/rules.d/99-enttec-dmx.rules <<'EOF'
SUBSYSTEM=="tty", ATTRS{idVendor}=="0403", ATTRS{idProduct}=="6001", \
  SYMLINK+="ttyDMX", GROUP="dialout", MODE="0664"
EOF

sudo udevadm control --reload-rules && sudo udevadm trigger
# Device now also available as /dev/ttyDMX
```

Set in `.env`:
```
SERIAL_PORT=/dev/ttyUSB0
```

### Windows

The device appears as a COM port (e.g. `COM3`). Check **Device Manager → Ports (COM & LPT)** after plugging in.

You may need to install the FTDI VCP driver from https://ftdichip.com/drivers/vcp-drivers/

Set in `.env`:
```
SERIAL_PORT=COM3
```

---

## Multiple Universes

Each fixture has a universe (1–16, default 1), set in **Settings → Patch**. Only universes that have fixtures are sent, plus universe 1.

Where they go is set in **Settings → Connections → DMX output**:

- **Art-Net or sACN** carries every universe, numbered in order from the first one. With Art-Net starting at 0, universe 1 goes out as 0 and universe 2 as 1.
- **ENTTEC USB Pro** carries universe 1 only.
- Any universe can have its own output instead, such as USB for universe 1 and Art-Net for universe 2. These choices appear once a second universe has a fixture.

If two universes would go to the same place, only the first is sent and the other shows why.

---

## Password

Without a password, anyone on your network can open lites, change the show and shut it down. Set one in **Setup → Access**.

- Each device asks for it once and stays signed in for 30 days, also when lites restarts. Changing the password signs every other device out.
- The Performer page never asks for it. It can run the lights but can't change the show.
- Companion and the HTTP API need it too, or an `API_KEY`.
- It's kept as a hash in `access.json` beside the show file, never in the show, its exports or its backups. **Forgot it?** Delete that file on the lites computer and restart.
- `ADMIN_PASSWORD` in `.env` takes precedence, and can then only be changed there.

lites uses plain HTTP, so someone able to capture traffic on the network could read the password. Don't reuse one from elsewhere, and don't expose lites to the internet.

---

## Backups

lites keeps dated copies of the show in `data/backups/`, beside the show file. Open **More → Backups** to go back to one.

- A copy is taken when lites starts, before and after an import or a restore, and before a change if the last copy is more than 10 minutes old. Moving faders and running cues don't count as changes.
- The newest 30 are kept, plus the last one of each day for 60 days. The newest 50 you save with **Back up now** are kept as well.
- Restoring brings back fixtures, presets, positions, cues, effects, timelines, MIDI mappings and the Performer page. DMX outputs, OSC settings and the stage picture stay as they are. You can undo a restore.
- If the show file is damaged, lites starts from the newest backup and says so. The damaged file is kept in the same folder.

The copies are on the same computer as the show. Use **Export show** to keep one somewhere else.

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `SERIAL_PORT` | `/dev/ttyUSB0` | Path to the ENTTEC DMX USB Pro serial device |
| `DMX_FPS` | `40` | DMX output frame rate (max ~44 for the Pro) |
| `WS_PORT` | `3000` | HTTP + WebSocket listen port |
| `SHOW_FILE` | `data/show.json` in the lites folder | Path to the show data file. A relative path starts from the folder lites is started in |
| `ADMIN_PASSWORD` | — | Require a password for the admin UI. Overrides the one set in Setup |
| `API_KEY` | — | Long-lived key for Companion and the HTTP control API |

---

## Production Build

```bash
# Build everything (shared → server → client into server/dist/public)
npm run build

# Start the production server (serves the UI + WebSocket on one port)
npm start
# Open http://localhost:3000
```

---

## Project Structure

```
lites/
├── data/show.json              # The show: patch, profiles, looks, cues… (auto-saved)
├── data/backups/               # Dated copies of the show
├── shared/src/protocol.ts      # WebSocket message types (server + client)
├── server/
│   ├── src/
│   │   ├── index.ts            # Boot sequence, HTTP API, static files
│   │   ├── dmxEngine.ts        # Frame composer + fixed-rate output loop
│   │   ├── layers.ts           # Frame composition order (see below)
│   │   ├── patch.ts            # Fixtures/profiles/groups, base + overlay write paths
│   │   ├── fadeEngine.ts       # Preset/scene crossfades
│   │   ├── cuelistEngine.ts    # Cuelists with split fades + follow
│   │   ├── effectsEngine.ts    # Color, movement and level effects; show tempo
│   │   ├── timelineEngine.ts   # Time-coded event playback
│   │   ├── positions.ts        # Links presets and cues to saved positions
│   │   ├── midi.ts / osc.ts    # External control
│   │   ├── output/             # ENTTEC USB Pro, Art-Net, sACN, null drivers
│   │   ├── websocket.ts        # Message routing + broadcast
│   │   ├── persistence.ts      # Debounced atomic show.json saves
│   │   └── undo.ts             # Snapshot undo for destructive operations
│   └── test/                   # Vitest suite (engines, layering, persistence)
├── companion-module-lites/      # Bitfocus Companion module
├── client/src/
│   ├── App.tsx                 # Shell; secondary views are lazy-loaded
│   ├── store/useShowStore.ts   # Zustand store (selector subscriptions)
│   ├── ws/useWebSocket.ts      # Connection, reconnect, batched param sends
│   └── components/             # Stage, fixture list, pages
└── app/                        # Electron desktop wrapper
```

### How a DMX frame is built

Every frame (default 40 fps) is composed in layers, lowest priority first:

| Layer | Written by | Notes |
|-------|------------|-------|
| Base | Direct edits, presets, cues, fades, MIDI, OSC | The programmer's look; persisted |
| Overlay | Effects, then timelines | Frame-only — stopping one simply reveals the base |
| Grand master | Master fader | Scales dimmer channels, or the colour channels of fixtures with no dimmer or one that colors ignore |
| Blackout | Blackout button | Zeroes intensity only — pan/tilt/gobo stay put |

The loop is scheduled against absolute times so it doesn't drift.

### Effects and tempo

Effects run in the overlay layer, so pausing one brings the look underneath straight back.

- **Color** effects sweep red, green and blue together between two hues. **Movement** effects draw a shape around wherever the fixture is aimed. **Dimmer** and **single channel** effects run one channel between a low and a high level.
- **Spread** delays each fixture behind its neighbour. Left → right, right → left and center out use the positions on the stage view, so drag fixtures to where they really hang.
- **Tempo** is shared by the whole show. Tap it in the top bar, on the Effects page, or from Companion. Effects set to *Follow tempo* stay on the beat together, from one cycle every 8 beats to four per beat.

### Moving lights

- **Setup:** make a profile from the *Moving head* template, or import one, then add the light. `panFine` and `tiltFine` name the 16-bit fine channels; lites fills them in for smooth movement. If a light hangs upside down, flip or swap its axes in the fixture's settings.
- **A light that changes color but ignores the dimmer:** some lights only use their dimmer channel for built-in programs. Edit the profile in Setup and turn on **Dim using the colors**, so the dimmer, master, blackout and dimmer effects all work. The Chauvet SlimPAR T12 BT is recognized by its name.
- **Starting values** in the profile open a shutter that is closed at 0. New lights start centered.
- **Aiming:** select the lights on Live and open *Position*. *Fine* nudges each light from where it is.
- **Saved positions** store the aim of each light. Presets and cues remember which position a light was at when they were saved, so re-aiming *Pulpit* updates every one that uses it.
- Gobos, color wheels, shutters and built-in programs jump during a fade instead of passing through every slot.

### Live updates

- While dragging a control, the client merges edits for all selected fixtures into one `setFixtures` message per animation frame.
- The server applies the edits and sends them to every *other* client (the sender already shows them).
- Values driven by effects, fades and timelines go out to clients about 10 times a second, and only when they change.
- A client that falls behind (slow Wi-Fi) is skipped rather than queued, then gets one full update once it catches up.

---

## Testing

```bash
npm test            # server engine tests (Vitest)
npm run typecheck   # shared + server + client
```

---

## Companion & Stream Deck

### Companion module

`companion-module-lites/` is a [Bitfocus Companion](https://bitfocus.io/companion) module (Companion 4.3 or later). Its buttons show live state:

- **Actions:** cuelist GO, BACK, STOP and jump to cue; preset recall with a fade time; position recall with a move time; blackout; grand master set and adjust; group dimmer, colour and flash; effect on/off and all off; tempo tap, set and adjust; timeline transport.
- **Feedbacks:** blackout on, active cue, cuelist fading, effect running, timeline playing.
- **Variables:** blackout, master %, and per-cuelist and per-timeline variables such as `$(lites:cl_main_next)` and `$(lites:tl_intro_time)`.
- **Presets:** ready-made buttons built from your show, which update when the show changes.

Build it, then load it into Companion. Either set Companion's *Developer modules path* to the folder that contains `companion-module-lites`, or import the `.tgz` that `npm run package` produces.

```bash
cd companion-module-lites
npm install
npm run build      # dist/ for a developer-modules path
npm run package    # lites-<version>.tgz to import
npm test           # unit + live-server integration tests
```

In the connection settings, enter the lites host and port, plus `API_KEY` (or `ADMIN_PASSWORD`) if lites has one set.

### HTTP control API

For HTTP buttons, scripts, or anything else that can send a request. When a password is set, send `Authorization: Bearer <API_KEY or login token>` (or `?key=`).

| Endpoint | |
|---|---|
| `GET /api/status` | Blackout, master, tempo, each cuelist's active and next cue, presets, positions, groups, effects, timelines |
| `POST /api/control` | One command, or an array of commands run in order; returns `{ ok, status }` |

```bash
curl -X POST http://lites.local:3000/api/control \
  -H 'Authorization: Bearer my-api-key' -H 'Content-Type: application/json' \
  -d '{"type":"cuelistGo","cuelistId":"c1"}'
```

Commands: `cuelistGo` / `cuelistBack` / `cuelistStop` / `jumpToCue`, `recallPreset` and `recallPosition` (with `fadeMs`), `applyScene`, `setBlackout` / `toggleBlackout`, `setMasterDimmer` / `adjustMasterDimmer`, `setFixture` / `setFixtures` / `setGroup`, `flash`, `toggleEffect`, `tapTempo` / `setTempo` / `adjustTempo`, `timelineGo` / `timelineStop` / `timelineJump`. The message shapes are in `shared/src/protocol.ts`.

Errors: 400 for invalid input, 403 for commands that edit the show (those need the UI), 404 for unknown ids.

---

## ENTTEC DMX USB Pro Protocol

The server implements the ENTTEC USB Pro API directly (no third-party DMX library) using `serialport`:

```
Frame (518 bytes):
  0x7E  — Start of message
  0x06  — Label: "Send DMX Packet Request"
  0x01  — Data length LSB (513 = 0x0201)
  0x02  — Data length MSB
  0x00  — DMX start code (always 0 for standard DMX512)
  [512] — Channel values, channels 1–512
  0xE7  — End of message
```

Serial settings: **57600 baud, 8 data bits, 2 stop bits, no parity**.
The Pro's FTDI microcontroller generates the DMX break and mark-after-break timing internally.

---

## Adding Fixtures

Edit `data/show.json` while the server is stopped (or restart after editing):

```json
"fixtures": {
  "moving1": {
    "id": "moving1",
    "name": "Moving Head 1",
    "address": 28,
    "profileId": "RGB_D"
  }
},
"fixtureParams": {
  "moving1": { "dimmer": 0, "red": 0, "green": 0, "blue": 0 }
},
"fixturePositions": {
  "moving1": { "x": 200, "y": 150 }
}
```

To add a new profile (e.g. a 5-channel fixture with strobe):

```json
"profiles": {
  "RGBD_S": {
    "id": "RGBD_S",
    "name": "RGB + Dimmer + Strobe",
    "channelCount": 5,
    "params": { "dimmer": 0, "red": 1, "green": 2, "blue": 3, "strobe": 4 }
  }
}
```

---

## Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `Esc` | Deselect fixtures / group |
| `Space` | Toggle blackout |
| `⌘Z` / `Ctrl+Z` | Undo last destructive operation |

---

## Linux Server

`install.sh` sets up lites on a Linux computer, including a Raspberry Pi. Run it as your normal user, not root:

```bash
curl -fsSL https://raw.githubusercontent.com/gadiiii/lites/main/install.sh -o install.sh
bash install.sh --service
```

It installs what lites needs, puts lites in `~/lites`, and with `--service` starts it on every boot. Then open the address it prints and choose the DMX adapter in **Setup → Connections**.

- **Update:** run the same two commands. lites restarts at the end, so the lights go dark for a few seconds.
- **Show file:** the installer prints where it is, and so does the log. New installs use `~/lites/data/show.json`. Older ones set `SHOW_FILE=../data/show.json` in `~/lites/.env`, which is `~/data/show.json`; they keep using it.
- **USB adapter:** if it is unplugged, or isn't ready when the computer starts, lites tries again every 2 seconds.
- **Log:** `journalctl -u lites -n 50`
