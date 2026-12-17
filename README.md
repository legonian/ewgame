# EW Tower Defense — vertical slice

A complete playable loop: a generated map, days of drones, quads and wings,
jammer heat and breakdowns, picking new devices, and autosave. Plain visuals.

## Run

Needs Go 1.22 or newer.

```
go run .                     # http://localhost:8080
go run . -addr :80           # any port; open http://<your IP>/
go build -o ewproto .        # one binary with the game inside it
```

The game files are built into the binary, so rebuild after changing anything in `public/`.

## Host it as a static site

The game is only the files in `public/`; the Go server just hands them out. The live
version runs on Cloudflare Pages, connected to the GitHub repo: every push to the main
branch publishes it again, with no build command.

**Before each push:** run `node tools/stamp.mjs`. It writes one build number into every JS file, `index.html` and `style.css`. The menu shows it as «Збірка …». If the browser ever loads files from two different builds, a red bar appears at the top; press Ctrl+Shift+R. `public/_headers` tells Cloudflare not to let browsers keep old copies.

## How to play

1. **Main menu:** *Нова гра* generates a new map (5–7 towns, forests, an enemy line along
   the top). Saved maps are listed with their day and when you last played; *Продовжити*
   loads one, *Видалити* (press twice) removes it. *Меню* in the top bar brings you back here; click outside the menu to return to the game.
   Before placing anything on day 1, *Інша карта* rolls a different map.
2. **Prepare:** you start with 3 jammers and 2 sensors in stock. The panel lists them in two
   groups: **РЕБ** — 200–900 MHz (yellow) or 2200–2600 MHz (orange) — and **РТР** — directional
   (60°, 20 km, turned by hand) or omni (360°, 10 km). Pick one and click the map. Devices go
   only into woods and tree lines (highlighted green while placing), and the map shows heights.
   A new device faces the enemy line: that is the centre of its 180° range. Drag around the
   dial to change it — only between days; during a day the dial is locked. Between days you
   can also move a device or send it back to stock (red button).
   Then press **Почати добу** at the top — the same button becomes *Пауза* / *Продовжити*.
3. **Battle:** day 1 has 4 drones, and each day adds 2; at most 3 fly at once. Most come from
   behind the enemy line on top, about 1 in 6 from the upper part of the left or right edge,
   none from the bottom. From day 2 some are fixed-wing drones. Tracks jump every 3 s.
4. **Jam:** click a drone to open its camera. Jammers that can reach it (right band, in range,
   inside their 180°, not behind a hill) are highlighted; each row says whether the drone is
   in the beam or which way to turn. Click one to set it up while watching LQ:
   frequency (80 MHz window over the drone's 40 MHz channel), LoRa, polarization (10 s to
   change), and the beam direction within ±90° of its centre. Then press **Увімкнути**.
   A quad falls 2 s after LQ hits 0%; a wing flies on and goes down only after 15 s at 0%.
5. **Device states:** a jammer shows *Налаштування* (switched off — hollow icon on the map),
   *Працює* (jamming — solid icon), *Зміна поляризації* or *Несправна*. While on it
   heats up; a hot jammer fails more often, then repairs itself in 60 s. Switch idle jammers off.
6. **End of day:** once every drone is jammed or has hit, the stats screen shows detected,
   jammed, hits, undetected hits and effectiveness. Pick 3 new devices (up to 40 jammers and
   10 sensors in total), then rearrange and start the next day.

Each map saves itself every few seconds and at each phase change, in this browser. The RFMD
table and the channel log open full-screen. Space pauses; Esc closes pop-ups or cancels placing.

## Testing helpers

- **Усі: так** shows undetected drones faded, plus each drone's real settings and jamming margin in its panel. During a day it also adds a **Запустити дрон** button for an extra drone.
- Saves live in the browser's local storage under `ewgame.saves.v3` (the list) and `ewgame.save.v3.<id>`. Saves from earlier builds are not loaded.
- **×5 / ×20** speed the clock up.
- `window.__ew` in the browser console is the live game state.
- `node tools/radio_test.mjs` checks the radio maths against the tuning sheet's LQ tests.
- `node tools/sim_test.mjs` checks the rules headless: jammed and unjammed quads, wings, a whole day, picks, heat and failures, save/load, radio shadow, manual turning, delete, where drones take off, omni sensors.

## Files

| File | What it does |
|---|---|
| `main.go` | Serves `public/` locally, embedded in one binary |
| `public/js/config.js` | Every tuning value from the sheet |
| `public/js/radio.js` | Path loss, polarization, LoRa, pointing, LQ |
| `public/js/terrain.js` | Map generation from a seed, line of sight, map pictures |
| `public/js/game.js` | Game state, days, drones, heat, saving, the once-per-second tick |
| `public/js/render.js` | Map and camera drawing |
| `public/js/ui.js` | Top bar and side panel |
| `public/js/saves.js` | Several saved maps in local storage |
| `public/js/main.js` | Main menu, loop, input, wiring |
| `public/_headers` | Cloudflare Pages: browsers re-check files on every load |
| `tools/stamp.mjs` | Sets the build number in all files |

## Not in this build yet

Final art and sound, the English locale, a tutorial, and difficulty tuning.
