# EW Tower Defense — grey-box prototype

The first playable build: real jamming rules, plain visuals. It's for checking
whether finding the right slot, LoRa and polarization is fun.

## Run

Needs Go 1.22 or newer.

```
go run .                     # http://localhost:8080
go run . -addr :80           # any port; open http://<your IP>/
go build -o ewproto .        # one binary with the game inside it
```

The game files are built into the binary, so rebuild after changing anything in `public/`.

## Host it as a static site (optional)

The game is only the files in `public/`; the Go server just hands them out. So the
same folder also works on any static host, for example Cloudflare Pages:

- **Dashboard:** Workers & Pages → Create → Pages → upload your files (drag and drop).
  Name the project, then drop the `public` folder or `ew-game-site.zip`. To update,
  open the project and create a new deployment the same way.
- **Command line:** `npx wrangler pages deploy public --project-name=ew-game`

The site gets an address like `https://ew-game.pages.dev`. A project made by direct
upload can't be switched to Git deploys later.

## How to play

1. Press **+ РТР 1000–6000** and click the map to place a sensor. Devices go only into woods and tree lines (highlighted green while placing); a click snaps to the nearest tree cover. The map also shows heights (25 m contour lines) and the height under the cursor. The light-blue sector is where the sensor sees drones; hills block it.
2. Press **+ РЕБ 200–900** (yellow) or **+ РЕБ 2200–2600** (orange) and click to place a jammer. It faces the nearest enemy border. Clicking a jammer shows its radio shadow (hatched) and 20 km range.
3. Most drones come from the enemy side behind the ragged red line along the north and east edges. One takes off every ~12 s when none is flying (or press **Запустити дрон**). It flies to a town, searches around it, then strikes.
4. When a sensor sees it, click the drone: its camera opens over the map, showing `VTX` and `RFMD:LQ`. Open **Таблиця RFMD** to guess its slot and LoRa.
5. In the drone panel, click a jammer: it turns toward the drone, switches on, and its settings open right below. It follows the drone within ±90° of its central azimuth.
6. Set the frequency (slider or ±10/±40 MHz), LoRa and polarization. A drone's control channel is 40 MHz wide, centred anywhere in the band in 10 MHz steps; the jammer covers 80 MHz. If it covers only part of the channel, jamming is weaker (half covered = −3 dB). A polarization change takes 10 s with no jamming.
7. LQ at 0% for 2 s brings a quad down. The channel goes into the **Журнал відеоканалів**.

Drone tracks jump to a new position every 3 s, like sensor reports (`trackUpdate` in `config.js`). The RFMD table and the channel log open full-screen; Esc or a click outside closes them, and the game keeps running behind. Space pauses. Esc cancels placing.

## Testing helpers

- **Усі дрони: так** shows undetected drones faded, plus each drone's real settings and jamming margin in its panel.
- **×5 / ×20** speed the clock up.
- `window.__ew` in the browser console is the live game state.
- `node tools/radio_test.mjs` checks the radio maths against the tuning sheet's LQ tests.
- `node tools/sim_test.mjs` runs a jammed and an unjammed drone headless and checks radio shadow.

## Files

| File | What it does |
|---|---|
| `main.go` | Serves `public/` locally, embedded in one binary |
| `public/js/config.js` | Every tuning value from the sheet |
| `public/js/radio.js` | Path loss, polarization, LoRa, pointing, LQ |
| `public/js/terrain.js` | Heights, line of sight, roads, towns, map picture |
| `public/js/game.js` | Game state and the once-per-second tick |
| `public/js/render.js` | Map and camera drawing |
| `public/js/ui.js` | Top bar and side panel |
| `public/js/main.js` | Loop, input, wiring |

## Not in this build yet

Fixed-wing drones, procedural maps, jammer heat and failures, end-of-day screen and stats,
moving devices between days, autosave, the English locale, and final art.
