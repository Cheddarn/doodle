# Doodle Park

A co-op physics puzzle game in the spirit of Pico Park, for 1 to 6 players on phones and computers.
Every player draws their own character, and the shape they draw decides how they move:

| You draw | You become | How it moves |
|---|---|---|
| Circle (or a round shape) | **Roller** | Rolls. Fastest, bouncy, slides a little before stopping. |
| Square / rectangle | **Hopper** | Can only move by hopping. Flat top, so it's the best base for stacking. Highest jump. |
| Triangle | **Flipper** | Tumbles corner over corner. Grips slopes. |
| Star / spiky shape | **Clinger** | Walks, slides slowly down walls and can wall-jump. |
| Anything else (blob, ghost, heart…) | **Wobbler** | Walks with a jiggle. The all-rounder. |

Everyone can move left and right and jump. Players are solid, so you can stand on each other's heads.
You also choose an outline colour and a name, and you can redraw your character any time from the pause menu.

### Glue

Press **glue** while touching a friend and you stick together into one physical team that moves, tips and falls as one object.

- **Circles glue on as wheels.** They sit on a free axle, keep spinning, and only their own player's ← → turns them. A car only goes full speed when its wheel players roll the same way; one wheel alone goes about half speed, and wheels rolling opposite ways just wobble in place.
- **A wheel that taps glue again glues itself tight to the car: that's the brake.** Tap again to roll. Braked wheels hold a car still, even on a slope.
- **Any other shapes glue rigid.** Build towers, bridges, battering rams, whatever works.
- Bodies in a team can give a small push with ← →, and if most of the team presses jump, the whole team hops.
- **Hold glue** (about half a second) to let go. Going through the door, falling or touching spikes also unglues you.

A classic car: one player draws a long flat shape, two players draw circles. The circles stand side by side, the flat one jumps on top of them, then both circles press glue.

## What's in this repo

```
docs/              the game itself (GitHub Pages serves this folder)
  index.html
  config.js        your Firebase config (project doodle-e2ae8)
  game.js          the game code
  planck.min.js    the physics engine (planck.js, MIT licence)
  firebase-db.js   Firebase Realtime Database SDK (Apache 2.0), loaded only for online rooms
database.rules.json  security rules for the Realtime Database
firebase.json, .firebaserc   settings if you'd rather use Firebase Hosting
src/, tools/         the same code split into files (optional; see "Editing")
```

## Go online: two steps left

Your Firebase config is already in `docs/config.js`. Then:

1. **Publish the database rules (once).** Firebase console > Build > Realtime Database > **Rules** tab. Replace everything with the contents of `database.rules.json` and press **Publish**. Without this, creating a room fails with "Firebase refused access".
2. **Turn on GitHub Pages.** In this repo on GitHub: **Settings > Pages**. Under *Build and deployment* choose **Deploy from a branch**, branch **main**, folder **/docs**, and press **Save**. About a minute later the game is live at **https://cheddarn.github.io/doodle/**.

Open that address, press **Create room**, and send friends the 4-letter code or the invite link.

**On Vercel instead?** Import this repo and deploy: `vercel.json` already tells Vercel to serve the `docs` folder, so no settings are needed. Prefer Firebase Hosting? With Node.js on a computer: `npm install -g firebase-tools`, `firebase login`, then `firebase deploy` in this folder (it also uploads the database rules).

Note: a GitHub Pages site is public, and GitHub only offers Pages for private repos on paid plans.

## Run it on your computer

Browsers block some features on `file://` pages, so serve the folder instead of double-clicking `index.html`:

```
cd docs
python3 -m http.server 8000      # then open http://localhost:8000
```

With `firebase: null` in `config.js` the game still runs: **Play solo** works, and rooms connect browser tabs on the same device.

## Setting up Firebase from scratch (for a new project)

1. Go to <https://console.firebase.google.com>, click **Add project**, and create it. Google Analytics is not needed.
2. In the left menu open **Build > Realtime Database** and click **Create Database**.
   - Pick the location closest to your players. From Indonesia, **Singapore (asia-southeast1)** gives the lowest lag.
   - Choose **Start in locked mode**.
3. Open the **Rules** tab of the database, replace everything with the contents of `database.rules.json`, and click **Publish**.
4. Open **Project settings** (gear icon) > **General** > **Your apps**, click the **Web** icon (`</>`), give it any nickname and register it (Hosting can stay unticked here).
5. Copy the `firebaseConfig` object it shows into `docs/config.js`, replacing what's there. Make sure it contains `databaseURL`; if it doesn't, copy the URL shown at the top of your Realtime Database page. It looks like:

   ```js
   window.DOODLE_CONFIG = {
     firebase: {
       apiKey: "AIza...",
       authDomain: "my-doodle-park.firebaseapp.com",
       databaseURL: "https://my-doodle-park-default-rtdb.asia-southeast1.firebasedatabase.app",
       projectId: "my-doodle-park",
       appId: "1:1234567890:web:abc123"
     },
   };
   ```

6. Put the game online. With Firebase Hosting (needs Node.js on a computer):

   ```
   npm install -g firebase-tools
   firebase login
   firebase use --add          # pick your project
   firebase deploy             # uploads docs/ and the database rules
   ```

   It prints your game's address, for example `https://my-doodle-park.web.app`.
   Any static host works too (GitHub Pages, Netlify, Vercel…): publish the `docs` folder.

7. Open the address, press **Create room**, and send friends the 4-letter code or the invite link (`…/?room=ABCD`).

The Firebase web config is not a secret; it's meant to be in the page. The database rules are what protect your data.

## How a game works

- Everyone starts in the **lobby**, a playground where you can try your character. The host (crown icon) picks a level and presses **Start**.
- Find the **key**, carry it to the **door**, then everyone goes in (press **↓**, or the door button on phones). When the last player is in, the level is cleared and the next one starts.
- Some levels have a **package** instead of a key. It's too heavy for anyone alone: it only moves while it rides on a glued team. Drop it in the marked zone to open the door. If it ends up on the floor, it goes back to its shelf after a couple of seconds.
- Numbers of dots on buttons, lifts and crates show how many players they need. Puzzles scale with the number of players in the room.
- The screen is shared like in Pico Park: you can't run too far ahead of the group.
- Falling or touching spikes sends you back to your last checkpoint. If you were carrying the key, it goes back to its spot.

### Levels

1. **First Steps**: moving, jumping, key and door.
2. **Tower**: stand on each other's heads to reach a button that opens a tunnel.
3. **All Aboard**: a lift that only rises with everyone on it.
4. **Heavy Lifting**: a crate that needs every player pushing, to fill a spike pit.
5. **Hold the Door**: take turns holding buttons so friends can pass gates.
6. **Special Delivery**: glue yourselves into a car, park under the shelf, catch the package and drive it over the hills to the drop zone.
7. **Ramps & Rides**: a big ramp, a moving platform over spikes, stairs.
8. **Grand Finale**: crate, buttons, gate and a lift together.

### Controls

| | Keyboard | Phone | Gamepad |
|---|---|---|---|
| Move | ← → or A D | ◀ ▶ buttons (slide your thumb between them) | Left stick / d-pad |
| Jump | ↑, W, Space, K or Z | Big arrow button | A / B |
| Glue (tap) / let go (hold) | G, E or X | Glue button | X / Y |
| Brake (when you're a wheel) | Tap glue | Tap glue | X / Y |
| Enter door | ↓ or S | Door button (appears near an open door) | D-pad down |
| Menu | Esc or P | ☰ button | Start |

Phones play best sideways. Hold jump longer to jump higher.

## How the online sync works

- Each player's own device simulates their character with real physics and sends its position 10 times a second to `rooms/CODE/st/PLAYER` (once every 2 seconds while standing still).
- Other players appear on your screen slightly delayed (about 0.15 s) and smoothed, so movement looks fluid even on mobile data.
- The **host** (whoever created the room) runs the puzzle logic: buttons, gates, lifts, crates, key, door and the package, and writes it to `rooms/CODE/obj`. If the host leaves, the next player who joined becomes host automatically.
- **Glued teams are simulated by the host** as one physics object with real joints (axles for wheels, welds for everything else). Each member's device sends only its buttons; the host sends back where every team member is. Members of a team feel a bit of extra delay on their controls (a few tenths of a second); that's the price of everyone seeing the exact same car.
- Leaving through the menu or closing the tab removes you from the room. The last player to leave through the menu deletes the room; if they just close the tab, a few hundred bytes stay behind until a new room reuses the code.

**Free plan limits.** On the free Spark plan the Realtime Database allows 100 simultaneous connections and about 360 MB of downloads per day (roughly 10 GB a month). By my estimate each player downloads around 15–30 MB per hour of play, depending on how much everyone moves, so a full 6-player room uses about 100–180 MB an hour: roughly 2–4 hours of full-room play a day for free, more with fewer players. Beyond that the Blaze plan charges about $1 per GB. Check real usage in the database's **Usage** tab.

**Security note.** The included rules let anyone who knows a room code read and write that room, and nobody can list rooms. That's fine for games with friends. For a public release, add Firebase Anonymous Authentication and require `auth != null` in the rules.

## Editing

- Quick changes: edit `docs/game.js` directly. Levels are in the `makeLevels` section; each level is a list of rectangles in metres (`[x, y, width, height]`, y points up, ground at 0), plus keys, doors, buttons (`plates`), `gates`, `lifts` and crates (`blocks`).
- Movement tuning (speeds, jump heights) is in the `KINDS` table and the `Mover` class near the top of `game.js`; wheel power and brake strength are `WHEEL_SPEED`, `WHEEL_TORQUE` and `WHEEL_LOCK` next to the `Glue` class.
- If you prefer separate files, edit `src/*.js` and rebuild `docs/game.js` with `python3 tools/build.py`.

Physics: [planck.js](https://github.com/piqnt/planck.js) (MIT). Online sync: Firebase Realtime Database.
