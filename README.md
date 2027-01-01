# SmartDisplayPi

**This is v3 of the project.** It has a new Nest Hub-style interface, cards you can add and edit on the screen, and a much lighter server and browser setup for 1 GB Pis.

Turn your Raspberry Pi into a beautiful, Nest Hub-style smart display! This project creates a stunning carousel of cards featuring weather, calendar, photos, health, a timer and Home Assistant controls, light enough for a 1 GB Raspberry Pi 3B - perfect for your kitchen counter, living room, or anywhere you want a smart display.

![Smart Display Demo](https://img.shields.io/badge/Status-Ready-green) ![Node.js](https://img.shields.io/badge/Node.js-18+-blue) ![Raspberry Pi](https://img.shields.io/badge/Raspberry%20Pi-Compatible-red) ![Performance](https://img.shields.io/badge/Performance-Optimized-orange)

## Screenshots

<div align="center">
  <img src="images/photo-screen.png" alt="Photo screen with clock, weather, an upcoming event and the current song" width="600">
  <p><em>Photo screen</em></p>

  <img src="images/cards.png" alt="A page of cards" width="600">
  <p><em>A page of cards</em></p>

  <img src="images/sleep.png" alt="Health card with steps, resting pulse and a chart of sleep stages" width="600">
  <p><em>Health, with last night's sleep stages</em></p>

  <img src="images/quick-settings.png" alt="Quick settings along the bottom edge" width="600">
  <p><em>Quick settings, swiped up from the bottom</em></p>

  <img src="images/edit-card.png" alt="Editing a card beside its settings" width="600">
  <p><em>Editing a card</em></p>
</div>

## Features

- **Photo screen**: an Unsplash photo with the clock, weather and your next event. The display returns to it after 5 minutes without a touch, unless a timer is running.
- **Coming up**: events starting within the hour appear on a white card in the top left corner with a countdown; tap it for the calendar. With a Gemini key, long titles are shortened here; the Calendar card keeps them in full
- **Now playing**: the current Spotify song appears in the top right corner, with a pause button
- **Card pages**: arrange cards to suit you, on a plain background that follows the sun: white at midday, black at night, sunrise and sunset colours in between
- **Home control**: every allowed Home Assistant button, one swipe away
- **Night mode**: dim red clock on black, on a schedule or from quick settings; tap to wake

| Gesture | Opens |
|---|---|
| Tap the photo | Cards |
| Swipe left or right | The next or previous page |
| Swipe down (from the top edge on card pages) | Home control, if Home Assistant is set up |
| Swipe up (from the bottom edge on card pages) | Quick settings: night, timer, home, edit cards, settings |

Without a touchscreen, use the arrow keys, or click the bar at the bottom of the photo.

| Card | Shows |
|---|---|
| Clock | Time and date |
| Weather | Current conditions; tap for the hours (OpenMeteo, no key needed) |
| Forecast | 5 days; tap a day for its temperature curve and chance of rain, then tap an hour for details |
| Calendar | The next 24 hours or 7 days from Google Calendar |
| Home controls | The Home Assistant buttons you pick, including thermostats and robot vacuums; add one card per room |
| Sensors | Temperature, humidity and other Home Assistant readings |
| Timer | Countdown and Pomodoro; tap the time to set any length. The screen flashes when it ends |
| Spotify | The current song on any device, with play, skip, volume and device buttons (optional) |
| Health | Steps, resting pulse and sleep from Google Health, with a chart of your sleep stages and the share of the night you slept (optional) |
| Daily summary | Written by Google Gemini, opened every hour (optional) |
| Note | Your own text |

### Arranging cards

Swipe up and tap **Edit cards**, or tap the pencil on any card page.

- **Add card** lists every type. A new card opens its settings beside it, so you see each change as you make it.
- **The pencil on a card** changes its size, options and title, or removes it. Removing can be undone.
- **The arrows on a card** move it earlier or later. Pages fill themselves in order.

Changes save as you go to `cards.json` and appear on every connected display. Tap a text box for the on-screen keyboard. Delete `cards.json` and restart to get the default cards back.

## Getting Started

### What You'll Need
- **Raspberry Pi** (3B or newer recommended)
- **Node.js 18.17+** and npm
- **Touchscreen Display** (optional but highly recommended)
- **Google Account** with Calendar access
- **Unsplash Account** (free)
- **Google Gemini API Key** (optional, for AI summaries)

### Installation Steps

1. **Clone the repository**
   ```bash
   git clone https://github.com/Piflyer/SmartDisplayPi.git
   cd SmartDisplayPi
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Set up Google Calendar OAuth2**
   
   Do this on a computer with a browser:
   - Follow steps 1-6 of the [Google Calendar API quickstart](https://developers.google.com/workspace/calendar/api/quickstart/nodejs) to create an OAuth client
   - Save the downloaded JSON as `client_secret.json` in the project root
   - Run `node setup-oauth.js` and approve access in the browser
   - Copy the resulting `token.json` to the project folder on the Pi

   An existing `token.json` keeps working. Use `node setup-oauth.js --force` to sign in again.

4. **Set up Unsplash API**
   - Create account at [Unsplash Developers](https://unsplash.com/developers)
   - Create a new application
   - Get your Access Key

5. **Set up Google Gemini AI (Optional)**
   - Go to [Google AI Studio](https://aistudio.google.com/app/apikey)
   - Create an API key for Gemini
   - Add it to your environment variables

6. **Configure environment variables**
   ```bash
   cp env.example .env
   ```
   
   Edit `.env`. Every setting is explained in the file, and everything except the port is optional.

7. **Start the server**
   ```bash
   npm start
   ```

8. **Enjoy your smart display!**
   - Open `http://localhost:3000` in your browser
   - The server only accepts connections from the device itself. There is no login, so set `HOST=0.0.0.0` in `.env` only if everyone on your network may see your calendar and health data and control your home.

### Home Assistant

1. In Home Assistant, open your profile, then **Security**, and create a long-lived access token.
2. Set `HA_URL` and `HA_TOKEN` in `.env`. The token never reaches the browser.
3. Set `HA_ENTITIES` to the entities you want, for example `light.bedroom,switch.fan,sensor.bedroom_temperature`. If it is empty, the first 24 controllable entities and the first 12 temperature and humidity sensors are used.

Only entities shown on the display can be controlled. Locks and other types you list are shown read-only.

Tap a thermostat to set its temperature and mode, or a robot vacuum to start, pause, dock or find it and set its suction. Only what the device supports is shown.

To see readings, add the **Sensors** card. Any `sensor.` entity works there, such as CO2 or power, if you list it in `HA_ENTITIES`. After adding devices to Home Assistant, restart the display so it finds them.

### Spotify (optional)

Controlling playback needs Spotify Premium.

1. Create an app in the [Spotify dashboard](https://developer.spotify.com/dashboard) with the **Web API** and the redirect URI `http://127.0.0.1:8898/callback`.
2. On a computer with a browser, set `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` in `.env` and run `node setup-spotify.js`.
3. Move `spotify.json` to the Pi, restart the server and add the Spotify card.

Spotify can replace the saved sign-in while it is in use, so use `spotify.json` on one device only and do not overwrite the Pi's copy later. Spotify ends the sign-in after 180 days; repeat steps 2 and 3 then.

### Google Health (optional)

1. Enable the Google Health API in your Google Cloud project and add its read-only activity, health metrics and sleep scopes to the consent screen.
2. Google's setup guide asks for a **Web application** OAuth client. Add `http://localhost:3456/oauth2callback` as an authorized redirect URI and download the JSON as `client_secret.json`.
3. Set `GOOGLE_HEALTH_ENABLED=true` in `.env` and run `node setup-oauth.js` again.

The sleep chart appears on large and full-page Health cards, and on a wide one set to show only Sleep. On other sizes, tap **Last night**. It needs a tracker that records sleep stages. Google does not share its sleep score, so the card shows the percentage of the night you were asleep instead.

You need a personal Google Account with a Google Health profile. While the consent screen is in **Testing**, Google expires the sign-in after 7 days, so publish the app to avoid repeating it.

## Customization

Swipe up and tap **Settings**: photo search, name, weather location, night mode hours, when to return to the photo, and the hourly summary. They are stored in the browser and take priority over `.env`.

### Adding a new card type

Each type is one entry in `public/cards.js`. This is a complete one:

```js
humidity: {
    name: 'Humidity',
    icon: 'rain',
    about: 'Outdoor humidity',
    sizes: ['small', 'wide'],
    render: (card, { data }) => `<div class="note">${data.weather?.current.relative_humidity_2m ?? '–'}%</div>`,
},
```

Reload the page and it is in the picker, with sizing, moving, titles and saving already working. Options, buttons and setup hints are described at the top of the file. Pass any outside text through `escapeHtml`. Avoid iframes on a 1 GB Pi, since each one costs as much memory as another browser tab.

## How It Works

The server caches every source in memory and pushes one JSON snapshot to the display over Server-Sent Events whenever something changes. Nothing is fetched while no display is connected.

| Data | Refreshed every |
|---|---|
| Weather | 30 minutes |
| Calendar | 15 minutes |
| Health | 20 minutes |
| Home Assistant | 30 seconds, and after each button press |
| Spotify | 5 seconds while playing, 15 seconds otherwise |

```
SmartDisplayPi/
├── server.js             # Routes and startup
├── lib/                  # Cache and SSE, saved cards, Google, Home Assistant, photos, summary, weather
├── setup-oauth.js        # One-time Google sign-in
├── setup-spotify.js      # One-time Spotify sign-in
├── test-server.js        # The real app with mock data and a fake Home Assistant
├── public/               # cards.js (card types), devices.js (thermostats, vacuums), hourly.js (forecast), app.js (pages, editing), styles.css, index.html
├── cards.json            # Your card layout (created when you first edit)
├── kiosk.sh              # cage + Chromium launcher
├── cursors/              # Invisible mouse cursor for the kiosk
├── kiosk.service         # Runs kiosk.sh on tty1
└── smartdisplay.service  # Runs the server
```

### API

| Endpoint | Returns |
|---|---|
| `GET /api/events` | SSE stream of snapshots; optional `?lat=&lon=` |
| `GET /api/ha/states` | Entities on the display and whether HA is online |
| `POST /api/ha/:domain/:service` | Calls a service; JSON body with `entity_id` |
| `GET /api/cards`, `PUT /api/cards` | The card list, in order |
| `GET /api/spotify/devices` | Spotify Connect devices |
| `POST /api/spotify/:action` | `play`, `pause`, `next`, `previous`, `volume` or `device`; JSON body |
| `GET /api/weather` | Current, hourly and 5-day weather; optional `?lat=&lon=` |
| `GET /api/calendar/events` | Next 24 hours |
| `GET /api/calendar/agenda` | Next 7 days |
| `GET /api/tasks` | Google Tasks, if your token has that scope |
| `GET /api/photo?w=800&h=480&q=nature` | The current photo at that size |
| `GET /api/summary` | The hourly AI summary |

### Try it without any keys

```bash
npm test                                     # mock data on http://localhost:3000
MOCK_HA_URL=http://127.0.0.1:9 npm test      # the same, with Home Assistant offline
```

## Deployment

These steps are for Raspberry Pi OS Lite (Debian 13 Trixie) with the user `pi`. For another user, change the user and paths in both `.service` files.

1. **Install the packages**:
   ```bash
   sudo apt install -y nodejs npm cage chromium curl fonts-dejavu-core
   ```

2. **Get the project**:
   ```bash
   git clone https://github.com/Piflyer/SmartDisplayPi.git /home/pi/SmartDisplayPi
   cd /home/pi/SmartDisplayPi
   npm ci --omit=dev
   cp env.example .env && nano .env
   ```

3. **Copy `token.json`** from the computer where you ran `node setup-oauth.js`.

4. **Install both services**:
   ```bash
   sudo cp smartdisplay.service kiosk.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now smartdisplay kiosk
   ```

The kiosk takes over tty1, so use SSH or another console (Ctrl+Alt+F2) to log in. If you installed an older version, remove `/lib/systemd/system/kiosk.service` first. Logs are in `journalctl -u smartdisplay -u kiosk`.

## Low-RAM Setup (1 GB Pis)

- **Use the Lite image.** The kiosk needs no desktop session.
- **Lower GPU memory.** Add `gpu_mem=64` to `/boot/firmware/config.txt` and reboot. `vcgencmd get_mem gpu` shows the current value.
- **Swap to ZRAM, not the SD card.** Check with `swapon --show`; you want `/dev/zram0`. Systems with the `rpi-swap` package are set in `/etc/rpi/swap.conf.d/`:
  ```ini
  # /etc/rpi/swap.conf.d/90-zram.conf
  [Main]
  Mechanism=zram
  ```
  Otherwise, install `zram-tools`, set `PERCENT=50` in `/etc/default/zramswap` and turn off the swap file.
- **Do not enable the full OverlayFS** in `raspi-config`. It keeps every changed file in RAM, which slowly eats a 1 GB Pi.
- **`/tmp` is in RAM on Debian 13.** That saves the SD card, and the project keeps little there: a 20 MB Chromium cache and one photo.

### Check the memory use

Let it run for 10 minutes first.

```bash
free -h                                      # "used" should stay under about 650 MB
swapon --show
ps aux | grep '[s]erver.js'                  # RSS is the 6th column, in KB
# Whole browser, counting shared memory once (PSS)
sudo sh -c 'cat $(pgrep chromium | sed "s|.*|/proc/&/smaps_rollup|") 2>/dev/null' | awk '/^Pss:/ {t+=$2} END {print t/1024 " MB"}'

curl -sN -m 5 http://localhost:3000/api/events | cut -c1-300
curl -s http://localhost:3000/api/ha/states
curl -s -X POST http://localhost:3000/api/ha/light/toggle \
  -H 'Content-Type: application/json' -d '{"entity_id":"light.bedroom"}'
```

## License

This project is licensed under the GNU General Public License v3.0 - see the [LICENSE](LICENSE) file for details.

---

## Acknowledgments

### **Kiosk Mode Configuration**
The kiosk mode setup files (`kiosk.sh` and `kiosk.service`) are adapted from [Jeff Geerling's pi-kiosk project](https://github.com/geerlingguy/pi-kiosk). This project provides a simple and effective way to create a persistent browser kiosk on Raspberry Pi devices.

**Original Project**: [geerlingguy/pi-kiosk](https://github.com/geerlingguy/pi-kiosk)  
**License**: GPL v3  
**Author**: Jeff Geerling

The kiosk configuration enables full-screen browser mode that automatically starts on boot, making it perfect for creating a smart display that runs continuously without user intervention.

