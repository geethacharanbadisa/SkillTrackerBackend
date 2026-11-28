# SkillTracker Backend

Node + Express 5 + Mongoose API for SkillTracker, plus an Arduino alarm that the
backend drives directly over USB serial (no separate bridge process).

## Setup

```bash
npm install
cp .env.example .env    # then fill in MONGO_URL, JWT_SECRET and ADMIN_EMAILS
npm run dev             # nodemon, or: npm start
```

On start the server prints the port, every non-internal IPv4 address as
`http://<ip>:<PORT>/api`, and a reminder of which `VITE_API_URL` to use. It calls
`app.listen(PORT)` with no host, so it listens on all interfaces and phones on
the same Wi-Fi can reach it.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `5000` | HTTP port |
| `MONGO_URL` | – | MongoDB connection string |
| `JWT_SECRET` | – | JWT signing secret |
| `ADMIN_EMAILS` | – | Comma separated, case insensitive; these users can open `/security` |
| `RATE_LIMIT_MAX` | `20` | Requests per IP allowed per window |
| `RATE_LIMIT_WINDOW_MS` | `10000` | Rate limit window |
| `ALERT_CLEAR_MS` | `30000` | Alarm returns to NORMAL this long after the last attack |
| `SESSION_ACTIVE_WINDOW_MS` | `120000` | A replaced session counts as a takeover only if seen this recently |
| `SESSION_TAKEOVER_THRESHOLD` | `3` | Takeovers inside the window that raise the alarm |
| `SESSION_TAKEOVER_WINDOW_MS` | `300000` | Takeover counting window |
| `ARDUINO_PORT` | *(empty)* | e.g. `COM3`. Empty = auto-detect by USB vendor id / manufacturer |
| `ARDUINO_BAUD` | `9600` | Serial baud rate |
| `ARDUINO_ENABLED` | `true` | `false` runs everything without hardware |

Test-only variables: `MONGO_URL_TEST` (database for `npm run verify:security`;
never uses `MONGO_URL`) and `VERIFY_PORT` (default `5099`).

## Request budget

`RATE_LIMIT_MAX` counts requests **per IP**, and `/api/security/*` is exempt (it
is authenticated and admin-only, so the admin panel keeps working while the demo
laptop is the one flooding).

Worst case for one device on limited endpoints:

| Source | Requests per 10 s |
| --- | --- |
| `/auth/me` heartbeat (1 per 5 s) | 2 |
| Typical page load (heartbeat + up to 3 data calls) | ~4 |
| **Total** | **~6** (30 % of the default limit) |

The security panel does not count, but for the record: status every 3 s (3.33)
plus events every 6 s (1.67) still keeps a page load plus the panel around 11 per
10 s, under the ~12 that would start to be risky. The events poll is 6 s for that
reason; the status poll stays at 3 s so the badge reacts quickly.

Two devices on the same laptop therefore sit near ~12 per 10 s, still well under
the default 20. Note that React StrictMode in `npm run dev` runs every effect
twice, so a dev page load costs a few extra requests; scripted test runs that
navigate several tabs within one 10 s window can hit the limit and raise a
`RATE_LIMIT` attack. That is the limiter working, not a bug — the admin panel
keeps polling because `/api/security/*` is exempt.

## Attack detection

Two detections raise the alarm. Both drive the Arduino and appear in the admin
panel; neither triggers on a normal login, even from several devices in a row.

1. **Rate limiting** — `express-rate-limit` on `/api`, mounted after `cors()` and
   `express.json()` so preflights are never counted, with OPTIONS and
   `/api/security/*` skipped. More than `RATE_LIMIT_MAX` requests from one IP
   inside `RATE_LIMIT_WINDOW_MS` returns `429 {code:"RATE_LIMITED"}`. Every
   blocked request restarts the alarm timer, but only one `RATE_LIMIT` event is
   written to MongoDB per IP per window, so a flood cannot fill the database.
   Sends `R` to the Arduino.
2. **Repeated session takeover** — one active session per account. Logging in
   replaces `sessionId` atomically, so the previous device's token dies at once
   (`401 {code:"SESSION_REPLACED"}`). If that previous session was still active
   (seen within `SESSION_ACTIVE_WINDOW_MS`) a `SESSION_REPLACED` event is logged.
   At `SESSION_TAKEOVER_THRESHOLD` such events inside the window the alarm fires
   (`REPEATED_SESSION_TAKEOVER`, sends `S`). A normal logout clears the session,
   so logging out and signing in elsewhere is never counted.

The alarm clears itself `ALERT_CLEAR_MS` after the *last* attack event; every new
event restarts the countdown. Attack state is kept in memory in
`services/securityState.js`, so it resets when the backend restarts.

### Auth error codes

| Status | Code | Meaning |
| --- | --- | --- |
| 401 | *(none)* | No token |
| 403 | *(none)* | Malformed or expired token |
| 401 | `SESSION_INVALID` | Token issued before single-session support (no `sid`) |
| 401 | `SESSION_REPLACED` | Another login replaced this session |
| 401 | `SESSION_ENDED` | The session was logged out |
| 401 | `USER_NOT_FOUND` | The user was deleted |

### Endpoints

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/auth/signup` | Returns `{id, email}` only |
| POST | `/api/auth/login` | Returns `{token, email, isAdmin}` |
| POST | `/api/auth/logout` | Auth required; clears the session |
| GET | `/api/auth/me` | Auth required; `{email, isAdmin}`, used as the 5s heartbeat |
| GET | `/api/security/status` | Admin only; current state, reason, `clearsInMs` |
| GET | `/api/security/events?limit=50` | Admin only; newest first |

## Scripts

| Command | What it does |
| --- | --- |
| `npm run verify:security` | Full security test suite (see below) |
| `npm run arduino:test` | Serial layer tested against an in-memory mock, no board |
| `npm run hardware:test` | Wiring walkthrough: sends N, R, S, N five seconds apart |
| `npm run flood -- http://localhost:5000 40` | Demo helper: burst of requests to `/api/tasks`, prints a status tally |

### `npm run verify:security`

End-to-end checks against a real server instance: signup response shape, admin
vs non-admin access, 20 allowed + 5 × 429 out of 25 fast requests, one
`RATE_LIMIT` row per flood, `/api/security/status` staying 200 during the flood,
`ATTACK` → `NORMAL` after `ALERT_CLEAR_MS=3000`, 4 logins with 3 ×
`SESSION_REPLACED` and the alarm only on the 3rd takeover, logout-then-login not
counting as a takeover, and the 401/403 error codes.

```bash
npm run verify:security
# or point it at a throwaway database:
MONGO_URL_TEST=mongodb://127.0.0.1:27017/skilltracker-verify npm run verify:security
```

Without `MONGO_URL_TEST` it starts an in-memory MongoDB
(`mongodb-memory-server`, a devDependency). It always overrides `MONGO_URL` for
the app under test, so the real database is never touched, and it refuses to run
if `MONGO_URL_TEST` equals `MONGO_URL`. It prints PASS/FAIL per check and exits
non-zero on any failure.

### `npm run arduino:test`

Runs `services/arduino.js` against an in-memory serialport mock
(`scripts/mock-register.mjs` swaps the module through an ESM loader, so no extra
dependency or hardware is needed). It asserts: nothing is written during the 2 s
boot wait; the desired state is sent afterwards; `R`/`S`/`N` are single bytes
with no newline; the last desired state is re-sent after an unplug/replug;
auto-detect only picks known vendor ids or an "arduino" manufacturer; and a
missing port never throws and warns only once. It also covers the shutdown
behaviour.

## Arduino alarm

Sketch: `arduino/skilltracker_alarm/skilltracker_alarm.ino` (LiquidCrystal, no
extra libraries). Open it in the Arduino IDE and upload it before starting the
backend.

| Part | Pin |
| --- | --- |
| LCD RS / E / D4 / D5 / D6 / D7 | D7 / D6 / D5 / D4 / D3 / D2 |
| Green LED (220 ohm to GND) | D8 |
| Red LED (220 ohm to GND) | D9 |
| Buzzer | D10 |

Serial protocol, one character per command with no newline:

| Byte | Meaning |
| --- | --- |
| `N` | Normal — LCD `NO ATTACK` / `System normal`, green on, red off, buzzer off |
| `R` | Attack — LCD `ATTACK DETECTED` / `RATE LIMIT`, red on, green off, 400 ms pulse |
| `S` | Attack — LCD line 2 `SESSION TAKEOVER` |
| `A`, `I` | Attack — LCD line 2 blank (compatibility with the earlier firmware) |
| `C` | Normal (compatibility alias for `N`) |

`\r`, `\n` and unknown bytes are ignored. Because an Uno resets when the port
opens, the backend waits 2 s after connecting and then re-sends the current
desired state, and it re-sends it after every reconnect. If the board is
unplugged, busy, or `ARDUINO_ENABLED=false`, the API keeps working: the backend
logs `[arduino] would send X`, retries every 5 s, and the site behaves normally.

On `SIGINT`, `SIGTERM` and `SIGUSR2` (nodemon's restart signal) the backend sends
`N`, closes the port and exits, so Ctrl+C never leaves the board buzzing or the
COM port locked for the next run. With no board connected the shutdown is
immediate (a 300 ms cap on closing the port).

## Testing without hardware

```bash
ARDUINO_ENABLED=false ALERT_CLEAR_MS=3000 npm run dev
```

Then flood your own server:

```bash
npm run flood -- http://localhost:5000 40
```

Expect `200/401` for the first 20 and `429` for the rest, one
`[arduino] would send R` log, and `GET /api/security/status` reporting `ATTACK`
that flips back to `NORMAL` after `ALERT_CLEAR_MS`.

`scripts/flood.mjs` refuses any host that is not localhost or a private LAN
address (127.x, 10.x, 172.16-31.x, 192.168.x, 169.254.x, `*.local`, IPv6
loopback/ULA/link-local) unless you pass `--force`.

## LAN demo (phone + laptop)

1. Backend: `npm run dev`. The startup log lists the LAN URLs to use.
2. Frontend `.env.local`:

   ```
   VITE_API_URL=http://192.168.1.50:5000/api
   ```

   (use the laptop's LAN IP, from `ipconfig`).
3. Frontend: `npm run dev -- --host`, then open
   `http://<laptop-LAN-IP>:5173` on the phone.
4. Windows Firewall: allow inbound TCP **5000** (backend) and **5173** (Vite), e.g.
   `netsh advfirewall firewall add rule name="SkillTracker API" dir=in action=allow protocol=TCP localport=5000`
   and the same with `localport=5173`. Both devices must be on the same network.

## Security panel

`/security` is admin only and shows the alarm state, an Arduino connected/not
connected indicator and the latest events. If this device is the one being
rate-limited, the panel keeps the last known data on screen and shows
"This device is being rate-limited. An attack is in progress." instead of going
blank — the admin endpoints themselves are never rate limited.
