# Hardware checklist — laptop + Arduino Uno

Work through these steps in order. Every step states exactly what the LCD, LEDs and buzzer
must do, so a failure points at one specific cause instead of "it doesn't work".

**Wiring assumed** (see the header of `arduino/skilltracker_alarm/skilltracker_alarm.ino`):

| Part | Pin |
| --- | --- |
| LCD RS / E / D4 / D5 / D6 / D7 | D7 / D6 / D5 / D4 / D3 / D2 |
| LCD V0 (contrast) | middle leg of a 10k potentiometer |
| Green LED (+220 Ω) | D8 |
| Red LED (+220 Ω) | D9 |
| Buzzer | D10 |

Both LEDs are **active high**, the buzzer is a plain on/off pulse (400 ms on, 400 ms off).
The board only ever shows the four states below:

| State | LCD line 1 | LCD line 2 | Green | Red | Buzzer |
| --- | --- | --- | --- | --- | --- |
| NORMAL | `NO ATTACK` | `System normal` | on | off | silent |
| RATE LIMIT | `ATTACK DETECTED` | `RATE LIMIT` | off | on | pulsing |
| SESSION TAKEOVER | `ATTACK DETECTED` | `SESSION TAKEOVER` | off | on | pulsing |
| Generic attack | `ATTACK DETECTED` | (blank) | off | on | pulsing |

---

## 1. Upload the sketch

1. Install **Arduino IDE 2.x** and plug the Uno in with a USB cable that carries data
   (some charge-only cables enumerate nothing).
2. Open `SkillTrackerBackend/arduino/skilltracker_alarm/skilltracker_alarm.ino`.
3. **Tools → Board → Arduino AVR Boards → Arduino Uno**.
4. **Tools → Port →** the port that appeared when you plugged the board in (`COM3`, `COM4`, …).
   If no port is listed, install the USB driver: CH340 clones need the CH340 driver, official
   boards use the ATmega16U2 driver that ships with Windows.
5. Click **Upload** (→ arrow). Wait for `Done uploading.`

**Expected right after upload**

- LCD line 1: `NO ATTACK`
- LCD line 2: `System normal`
- Green LED on, red LED off, buzzer silent.

**If it differs**

| Symptom | Fix |
| --- | --- |
| LCD blank but backlight on | Turn the 10k pot until the text appears (contrast). |
| LCD shows 16 black boxes | Contrast too high — turn the pot the other way; check RS/E/data wiring. |
| LCD shows garbage characters | Wrong data-pin order, or a loose jumper on D2–D5. |
| Upload fails: `avrdude: ser_open(): can't open device` | Close the Arduino IDE **Serial Monitor** and any other program holding the port. |
| Upload fails: `not in sync` | Wrong board selected (must be Arduino Uno), or wrong COM port. |
| Nothing at all / no port appears | Charge-only USB cable, or missing CH340 driver. |

---

## 2. Point the backend at the board

1. In `SkillTrackerBackend/.env` set the port you used in step 1:
   `ARDUINO_PORT=COM3` (leave it empty to auto-detect by USB vendor id).
2. Keep `ARDUINO_BAUD=9600` and `ARDUINO_ENABLED=true`.

**Expected:** nothing changes on the board yet; the backend is not running.

**If it differs:** `ARDUINO_PORT` must be the exact name from the IDE (`COM3`, not `3`).
Only one program can own the port, so the IDE Serial Monitor must be closed.

---

## 3. Wiring self-test (no web app, no database)

```bash
cd SkillTrackerBackend
npm run hardware:test
```

It opens the port, waits 2 s for the Uno to reboot, then sends `N`, `R`, `S`, `N` five seconds apart.

**Expected sequence**

| Sent | LCD line 1 | LCD line 2 | Green | Red | Buzzer |
| --- | --- | --- | --- | --- | --- |
| `N` | `NO ATTACK` | `System normal` | on | off | silent |
| `R` | `ATTACK DETECTED` | `RATE LIMIT` | off | on | pulsing 400 ms |
| `S` | `ATTACK DETECTED` | `SESSION TAKEOVER` | off | on | pulsing 400 ms |
| `N` | `NO ATTACK` | `System normal` | on | off | **stops immediately** |

The run ends with `[hardware] Done. Board left in NORMAL and the port is released.`

**If it differs**

| Symptom | Fix |
| --- | --- |
| `No Arduino found. Set ARDUINO_PORT` | Plug the board in, or set `ARDUINO_PORT` in `.env`. |
| `Failed: Permission denied` / `Access denied` | Serial Monitor or another terminal still holds the port — close it. |
| First `N` shows nothing, later steps work | Normal: the Uno reboots on open; the backend waits 2 s for exactly this. |
| `SESSION TAKEOVER` still shows `RATE LIMIT` behind it | Stale sketch: re-upload (line padding was added for this). |
| Red LED never lights | LED in backwards (long leg = +, to the pin through 220 Ω). |
| Buzzer never sounds | Passive buzzer wired to a pin it cannot drive, or missing GND. |

---

## 4. Start the backend

```bash
cd SkillTrackerBackend
npm start
```

**Expected output**

```
Server running on port 5000
LAN: http://192.168.x.x:5000/api
MongoDB Connected
[arduino] connected on COM3 @ 9600 baud
```

**Expected board:** unchanged — LCD `NO ATTACK` / `System normal`, green on, red off, silent.

**If it differs:** `[arduino] not available (...)` means the port is wrong or busy — fix
`ARDUINO_PORT` and restart, or plug the board in; the backend retries every 5 s and the site
keeps working meanwhile.

---

## 5. Admin sign-in must not touch the alarm

1. Make sure your account is listed in `ADMIN_EMAILS` (case insensitive).
2. Open the frontend, sign in, open **Security** in the navbar.

**Expected**

- Page shows a green badge `NO ATTACK` / `System normal` and `Arduino connected`.
- LCD: still `NO ATTACK` / `System normal`; green LED on, red off, buzzer silent.

**If it differs:** a changed LCD here means the alarm state was already ATTACK before you
logged in (check the event table); `Arduino not connected` means step 4's port is wrong.

---

## 6. Flood the API — rate-limit alarm

```bash
cd SkillTrackerBackend
node scripts/flood.mjs http://localhost:5000
```

40 requests against `/api/tasks`; the default budget is 20 per 10 s.

**Expected**

- Terminal: `401: 40` against a fresh server, or a mix of `401` and `429` once logged in;
  `[flood] N request(s) were rate limited (HTTP 429).`
- LCD line 1: `ATTACK DETECTED`
- LCD line 2: `RATE LIMIT`
- Red LED on, green off, buzzer pulsing.
- Web panel: red `ATTACK DETECTED` · `Too many requests from one address` · `clears in Ns`,
  with a `RATE_LIMIT` row in the event table.

**If it differs**

| Symptom | Fix |
| --- | --- |
| No `429`s and no alarm | Server started before `.env` had `RATE_LIMIT_MAX=20` — restart it. |
| LCD says `SESSION TAKEOVER` | A previous takeover alarm is still active; wait for it to clear. |
| Panel shows the alarm but the board does not | `[arduino] connected` must be in the server log; re-check step 4. |
| Only one `RATE_LIMIT` row for 40 requests | Correct by design — one row per IP per window. |

---

## 7. Wait for the alarm to clear

Leave everything alone for **30 seconds** (`ALERT_CLEAR_MS=30000`).

**Expected**

- LCD line 1: `NO ATTACK`
- LCD line 2: `System normal`
- Green LED on, red off, buzzer **silent** (it must stop, not wind down).
- Panel badge back to green `NO ATTACK` / `System normal`.

**If it differs:** the board stays in ATTACK only if the backend keeps raising events —
check for a second flood or a looping client. Change `ALERT_CLEAR_MS` only if you want a
longer/shortener window, then restart.

---

## 8. Session takeover — alarm only on the 3rd takeover

1. Sign in to the same account in window **A**.
2. Sign in to the same account in window **B** → A is kicked to `/login` with
   *"You were signed out because your account signed in on another device."*
   **Expected:** LCD unchanged (`NO ATTACK` / `System normal`), green on, buzzer silent.
3. Sign in again in A (2nd takeover) → B is kicked. **Expected:** still `NO ATTACK`.
4. Sign in again in B (3rd takeover) → A is kicked. **Expected now:**
   - LCD line 1: `ATTACK DETECTED`
   - LCD line 2: `SESSION TAKEOVER`
   - Red LED on, green off, buzzer pulsing.
   - Panel: `Repeated session takeover · clears in Ns`, three `SESSION_REPLACED` rows for the
     account, then a `REPEATED_SESSION_TAKEOVER` row.

**If it differs**

| Symptom | Fix |
| --- | --- |
| Alarm on the 1st or 2nd takeover | `SESSION_TAKEOVER_THRESHOLD` is not 3 — fix `.env` and restart. |
| No alarm on the 3rd takeover | More than `SESSION_TAKEOVER_WINDOW_MS` (5 min) passed between logins, or each window used a different account. |
| Old device is never kicked | The old tab polls `/auth/me` every 5 s; give it a few seconds. |
| Panel shows `RATE LIMIT` instead | Logins are inside the same 10 s budget as everything else — wait 10 s and repeat. |

---

## 9. Shutdown

`Ctrl+C` in the backend terminal.

**Expected:** `[arduino] closed on SIGINT` and the board returns to `NO ATTACK` /
`System normal` with the buzzer off, so it is never left buzzing with the port locked.
