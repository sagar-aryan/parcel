# BEHAVIOUR — Smart Parcel Locker

A plain-English description of what the locker does and how people interact with
it. No code here — for the technical version see [`HANDOFF.md`](HANDOFF.md) and
the engineering spec in [`docs/behavior.md`](docs/behavior.md).

---

## What it is

A lockable parcel box for a home. It lets a **delivery courier** drop off a
parcel using a one-time code, safely tucks that parcel into a sealed inner
compartment, and lets the **owner** take deliveries out using their fingerprint.
It watches itself with two cameras, a motion sensor, and GPS, and it raises an
alarm if someone tampers with it, tries to force it open, or tries to carry it
away. The owner manages everything from a **web dashboard** on their phone or
computer.

It keeps working even without internet — the box itself is self-contained. The
internet connection only adds remote control and remote viewing.

## The people involved

- **The owner** — you. You create delivery codes, open the box with your
  fingerprint, watch the cameras, and get alerted to problems.
- **The delivery courier** — types a one-time code into the keypad to drop a
  parcel. They can only ever open the box once per code, and only the outer door.

## The parts (from a user's point of view)

- A **keypad** and a small **screen** on the front, plus a **status light**
  (red = locked, green = open/unlocked).
- A **fingerprint reader** for the owner (up to 2 fingerprints).
- The **door lock**, and inside, a **rotating drum** that tips a delivered parcel
  down into a sealed bin so a courier can never reach previously delivered items.
- **Two cameras**, a **motion/tilt sensor**, a **GPS**, and a **buzzer**.

---

## Main flows (step by step)

### 1. A courier delivers a parcel (one-time code)

1. **You create a code** in the dashboard (optionally auto-generated as 6 digits).
   You can tag it with a courier name (Amazon/Flipkart/Other) and a label. You
   share this code with the courier. The code works **once**, for a single
   open-and-close, and **expires 8 hours after you create it** if unused.
2. The courier **types the code on the keypad**; the screen echoes the digits.
3. If the code is **correct**: the status light turns **green**, and the door lock
   **releases for 5 seconds** so the courier can pull the door open. (No buzzer on
   a correct code.)
4. When the door opens, the **inside light turns on** and the box **takes a 
   photo every 10 seconds** as a record. (Live video streaming is always on).
5. The courier puts the parcel in and **pushes the door shut** (it re-locks by
   itself — no button needed).
6. Once closed, the light turns off, and the **drum rotates to tip the
   parcel into the sealed inner bin**, then returns to its resting position. The
   code is now **used up** and the box is locked again (light back to **red**).

### 2. The owner collects parcels (fingerprint)

1. You **press your finger** on the reader.
2. The lock **releases for 5 seconds**; you pull the door open. Light on, photos
   are taken (while you watch the live stream).
3. With the door open, the **drum rotates to present the parcels** that have
   accumulated in the bin (after a brief safety pause so nothing moves while your
   hand is near it).
4. You take your parcels and **push the door shut**. The drum returns to its
   resting position, and the box locks again.

### 3. The owner opens the box remotely

From the dashboard's **Overview** page you can press **Remote unlock**. This runs
the same open sequence as a fingerprint unlock (5-second release, photos, etc.).
Useful for letting someone in while you watch the live feed.

### 4. Something goes wrong → Alarm

The box goes into **ALARM** if any of these happen:
- The motion/tilt sensor detects the box being **moved or tampered with** while
  it's sitting idle.
- The **GPS** shows the box has been carried **more than 50 metres** from its set
  home spot.
- The door is **forced open** without a valid code or fingerprint.
- A courier enters a **wrong code 4 times** in a row.
- The drum **jams or a sensor fails** during a rotation.
- The door is **left open too long** (more than 2 minutes).

In alarm, the box **sounds the buzzer, turns on the light, starts snapping photos every 
10 seconds**, and immediately sends a push notification to your phone. It refuses all 
unlock attempts until you acknowledge the alarm. The alarm is
**remembered even through a power cut** — if the box loses power and comes back,
it returns straight to the alarm until you clear it.

**To clear an alarm:** press **Clear alarm** in the dashboard. The buzzer and
light switch off, the photo-taking stops, the wrong-code counter resets, the box tries
to re-home the drum, and the alarm is fully cleared. (If the
alarm was caused by a genuinely broken drum sensor, it will fail to reset the drum
and stay in fault until the hardware is fixed.)

---

## The dashboard (what the owner sees)

You sign in with an email and password. The pages:

- **Overview** — current box state, whether the box's messaging link is
  connected, how many codes are active, buttons for **Remote unlock** and **Clear
  alarm**, and a feed of recent activity.
- **OTP** — create a delivery code, see all codes and their status
  (active / verifying / used / expired / cancelled / etc.), and cancel active
  ones. There's also a "Test verify" box that really submits a code to unlock, for
  testing.
- **Events** — the full history log of everything the box has done.
- **GPS** — the box's latest location, its "home" spot and geofence radius,
  whether it's currently in place or MOVED, a button to **set the home spot to the
  current location**, and a link to view the position on a map.
- **Live Camera** — real-time continuous video from the two webcams.
- **Photos** — the record of captured photos (see the note under "What it does
  not do").
- **Diagnostics** — whether the cloud link and messaging are healthy and how
  fresh the data is.
- **Settings** — adjust timers, photo interval, geofence radius, etc.

---

## Inputs it accepts and outputs it produces

**Inputs:**
- Keypad digits (courier's code), and `#` to submit / `*` to clear.
- A fingerprint (owner).
- The door position (a sensor tells the box open vs. closed).
- Dashboard actions: create/cancel a code, remote unlock, clear alarm, set the GPS
  home spot, change settings.
- Automatic sensor readings: GPS fixes, tilt/motion, drum limit switches.

**Outputs:**
- The door lock releasing (for 5 seconds at a time).
- The drum rotating to store or present parcels.
- The status light (red locked / green open), the inside light, and the buzzer.
- Live camera video and periodic photos.
- A running event log, code history, and GPS history in the dashboard.
- Alerts to the owner on alarm.

---

## The states the box can be in

- **Starting up** — briefly, right after power-on. It makes sure the box is
  locked and dark and the drum is at its resting position.
- **Ready** — the normal resting state. Locked, light red, watching for tamper.
- **Unlocking / waiting for the door to open** — a valid code or fingerprint was
  accepted; the lock is released for its 5-second window.
- **Door open** — someone is accessing the box; photos are currently being taken.
- **Closing up** — the door was shut and the drum is doing its rotation.
- **Alarm** — something is wrong; buzzer and photos are active until you clear it.

---

## Edge cases and how they're handled

- **Courier is too slow to open the door.** The lock only releases for 5 seconds.
  If they don't open in time (a ~7-second grace window), the box re-locks and the
  code becomes **usable again** so they can simply re-enter it.
- **Wrong code.** The buzzer gives two short chirps. After **4 wrong tries**, the
  box goes into alarm and the keypad is **locked out** until you clear the alarm
  from the dashboard.
- **Door left open.** After 2 minutes open, the box alerts you and goes into
  alarm.
- **The box is jostled during a legitimate delivery.** The tamper sensor is
  **switched off** while the door is legitimately open and while the drum is
  moving, so a normal delivery won't trigger a false alarm. It switches back on,
  and re-learns the box's resting position, once the drum is home.
- **A drum sensor fails or the drum jams.** The drum motion is slow and stops the
  moment it reaches its end sensor. If it never reaches the sensor within a
  generous safety limit, it **stops itself** (rather than grinding) and raises an alarm.
- **Power cut mid-use.** On power-up the box re-locks, returns the drum to its
  resting position, and — if an alarm was active — comes back in alarm.
- **Internet/cloud goes down.** The box keeps working entirely on its own: codes,
  fingerprints, unlocking, alarms, and logging all still function. Only the remote
  dashboard control and remote viewing pause until the connection returns.
- **Remote command sent while the box is offline.** The dashboard waits for the
  box to pick up the command and, if it doesn't respond in time, tells you it
  timed out and to check whether the box is online.
- **A courier tries to reach earlier deliveries.** They can't — delivered parcels
  are tipped into a **sealed inner bin**; the drum only ever presents accumulated
  parcels to the **owner's fingerprint**, never to a delivery code.

---

## What it does NOT do (boundaries)

- **Couriers can never reach stored parcels** or open anything but the outer door
  for a single drop-off.
- **A delivery code is single-use.** It cannot open the box twice, and it expires
  after 8 hours if unused.
- **No battery monitoring** — the box is expected to run on mains/UPS power.
- **It does not detect a full bin.** There's no "bin full" sensor; the owner
  empties it periodically.
- **Remote *live* video works, but remote *saved photos* are not viewable.** The
  photo record (times, which camera) is visible in the dashboard, but the actual
  saved images currently stay on the box itself and are not uploaded for remote
  viewing. *(See HANDOFF.md §9 — a known limitation.)*
- **Only one owner account.** No multiple users or permission levels.
- **At most two fingerprints** can be enrolled.
- **The box never decides to unlock on its own** — only a valid code, an enrolled
  fingerprint, or the owner's explicit remote unlock opens it. The two electronic
  units inside never act on their own; the Raspberry Pi brain makes every
  decision.
- **Live Video** — The box streams live video continuously so you can check on it 
  at any time via the dashboard. However, it only stores photos when the door is 
  opened or an alarm triggers, to preserve storage space.
