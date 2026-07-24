/*
 * Smart Parcel Locker — CONTROL NODE  (ESP32 Dev Module, Arduino-ESP32 3.x)
 * -------------------------------------------------------------------------
 * Executes actuator commands from the Pi and reports tamper/stepper/status
 * over MQTT/TLS. The Pi is the source of truth; this node only obeys + senses.
 *
 * Peripherals / GPIO (see connections.md):
 *   4-channel relay (ACTIVE-LOW):
 *     CH1 Solenoid lock  -> GPIO25   (energize = strike released; spring re-locks)
 *     CH2 Buzzer         -> GPIO26
 *     CH3 Light          -> GPIO27
 *     CH4 Spare          -> GPIO14
 *   DRV8825 stepper (microstepping M0/M1/M2 hardwired to 3.3V = 1/32):
 *     STEP  -> GPIO18   DIR -> GPIO19   ENABLE -> GPIO23 (active-LOW)
 *     RESET+SLEEP tied to 3.3V (always awake)
 *   Limit switches (INPUT_PULLUP, switch->GND, interrupt on FALLING):
 *     HOME (switch 1) -> GPIO32     DUMP (switch 2) -> GPIO33
 *   MPU6050 (tamper, I2C): SDA GPIO21, SCL GPIO22
 *
 * Stepper choreography (drum):
 *   HOME (32) = rest / accept position.  DUMP (33) = CCW end (drop into bin /
 *   present to owner). Motion is SLOW and terminated by the limit switches; a
 *   step-count backstop (no time limit) aborts only if a switch is never reached
 *   (dead switch) and reports "stall" so the Pi can alarm.
 *     deliver_cycle : CCW->DUMP, hold 5 s, CW->HOME, disable driver
 *     owner_present : settle, CCW->DUMP (hold, driver stays energized)
 *     return_home   : CW->HOME, disable driver
 *     home          : (boot / recovery) CW->HOME, disable driver
 *
 * MQTT:
 *   sub  parcel/control/cmd/{solenoid,stepper,buzzer,light,tamper,lock}
 *   pub  parcel/control/evt/{ack,tamper,stepper}, parcel/system/heartbeat/control
 *
 * Libraries: PubSubClient, ArduinoJson (v7), Wire (builtin), WiFiClientSecure
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include "esp_task_wdt.h"
#include "config.h"

// ---------------- relay pins ----------------
#define PIN_RELAY_LOCK   25
#define PIN_RELAY_BUZZER 26
#define PIN_RELAY_LIGHT  27
#define PIN_RELAY_SPARE  14
#define RELAY_ON  LOW      // active-low module
#define RELAY_OFF HIGH

// ---------------- I2C (MPU6050) ----------------
#define PIN_I2C_SDA      21
#define PIN_I2C_SCL      22
#define MPU_ADDR         0x68

// ---------------- DRV8825 stepper ----------------
#define PIN_STEP   18
#define PIN_DIR    19
#define PIN_EN     23          // active-LOW: LOW = enabled
#define PIN_LIMIT_HOME 32      // limit switch 1 -> HOME (rest/accept)
#define PIN_LIMIT_DUMP 33      // limit switch 2 -> DUMP (CCW end)

// Direction mapping. If the drum turns the WRONG way, swap these two values.
#define DIR_TO_DUMP  HIGH      // CCW toward switch 33
#define DIR_TO_HOME  LOW       // CW  toward switch 32

// Motion tuning (slow; the LIMIT SWITCH is authoritative — a move runs until the
// switch trips, with NO time limit. Only a generous step-count backstop remains
// so a dead/miswired switch can't grind forever.
// The drum requires ~17 full motor revolutions (~108,800 microsteps at 1/32) to
// travel HOME↔DUMP. The backstop is set to ~23 rev to give comfortable margin.
#define STEP_PULSE_US     300  // half-period -> ~1.6k steps/s at 1/32 microstep
#define STEP_MAX_STEPS 150000  // dead-switch backstop ONLY; never used for normal stops
#define DUMP_HOLD_MS     5000  // hold at DUMP so the parcel slides out
#define PRESENT_SETTLE_MS 800  // pinch-safety pause before owner-present move

// ---------------- misc ----------------
#define WDT_TIMEOUT_S      15
#define SOLENOID_PULSE_MS  5000
#define TAMPER_THRESHOLD   0.30f   // g of vector deviation from baseline
#define TAMPER_COOLDOWN_MS 10000

WiFiClientSecure net;
PubSubClient mqtt(net);

// MPU baseline (recaptured each time tamper is armed)
float baseX = 0, baseY = 0, baseZ = 1.0f;
bool  baseSet = false;
bool  armed   = true;            // default ARMED (safe idle default)
unsigned long lastTamper = 0, lastBeat = 0, lastMpu = 0;

// actuator scheduling (all touched only from loop()/onMessage in one thread)
unsigned long solenoidOffAt = 0;     // 0 = solenoid idle
char pendingStepper[16] = "";        // "" = none; else action name to run

// limit-switch interrupt flags
volatile bool hitHome = false;
volatile bool hitDump = false;
void IRAM_ATTR isrHome() { if (digitalRead(PIN_LIMIT_HOME) == LOW) hitHome = true; }
void IRAM_ATTR isrDump() { if (digitalRead(PIN_LIMIT_DUMP) == LOW) hitDump = true; }

// ---------------- MPU6050 (minimal) ----------------
bool mpuWrite(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg); Wire.write(val);
  return Wire.endTransmission() == 0;
}
bool mpuInit() {
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  Wire.beginTransmission(MPU_ADDR);
  if (Wire.endTransmission() != 0) return false;   // not present
  mpuWrite(0x6B, 0x00);   // PWR_MGMT_1: wake
  delay(50);
  return true;
}
bool mpuReadAccel(float &ax, float &ay, float &az) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(MPU_ADDR, 6) != 6) return false;
  int16_t x = (Wire.read() << 8) | Wire.read();
  int16_t y = (Wire.read() << 8) | Wire.read();
  int16_t z = (Wire.read() << 8) | Wire.read();
  ax = x / 16384.0f; ay = y / 16384.0f; az = z / 16384.0f;  // +/-2g
  return true;
}

// ---------------- relays ----------------
void relay(uint8_t pin, bool on) { digitalWrite(pin, on ? RELAY_ON : RELAY_OFF); }

// ---------------- watchdog-friendly blocking delay ----------------
void delayWdt(unsigned long ms) {
  unsigned long t = millis();
  while (millis() - t < ms) { delay(20); esp_task_wdt_reset(); }
}

// ---------------- stepper ----------------
void stepperEnable(bool en) { digitalWrite(PIN_EN, en ? LOW : HIGH); }

// Step (slow) toward a switch until it presses. Returns true on switch hit,
// false if a safety cap tripped (dead switch / jam). Interrupt flag AND a
// direct poll both stop the move (belt-and-suspenders).
bool moveToSwitch(uint8_t dir, uint8_t targetPin, volatile bool *hitFlag) {
  digitalWrite(PIN_DIR, dir);
  stepperEnable(true);
  delayMicroseconds(50);           // DIR/ENABLE setup
  *hitFlag = false;
  if (digitalRead(targetPin) == LOW) return true;   // already there
  unsigned long steps = 0;
  while (true) {
    if (*hitFlag || digitalRead(targetPin) == LOW) return true;   // switch = authoritative stop
    if (steps > STEP_MAX_STEPS) return false;                     // dead-switch backstop only
    digitalWrite(PIN_STEP, HIGH); delayMicroseconds(STEP_PULSE_US);
    digitalWrite(PIN_STEP, LOW);  delayMicroseconds(STEP_PULSE_US);
    steps++;
    if ((steps & 0x3F) == 0) esp_task_wdt_reset();
  }
}

void publishStepper(const char *action, bool ok) {
  JsonDocument d;
  d["action"] = action;
  d["result"] = ok ? "done" : "stall";
  char buf[96]; size_t n = serializeJson(d, buf);
  mqtt.publish("parcel/control/evt/stepper", buf, n);
  Serial.printf("stepper %s -> %s\n", action, ok ? "done" : "STALL");
}

void runStepper(const char *action) {
  bool ok = true;
  if (!strcmp(action, "home") || !strcmp(action, "return_home")) {
    ok = moveToSwitch(DIR_TO_HOME, PIN_LIMIT_HOME, &hitHome);
    stepperEnable(false);                       // released at home
  } else if (!strcmp(action, "owner_present")) {
    delayWdt(PRESENT_SETTLE_MS);                 // let the door settle (pinch safety)
    ok = moveToSwitch(DIR_TO_DUMP, PIN_LIMIT_DUMP, &hitDump);
    // keep the driver energized to hold at DUMP while the owner retrieves
  } else if (!strcmp(action, "deliver_cycle")) {
    ok = moveToSwitch(DIR_TO_DUMP, PIN_LIMIT_DUMP, &hitDump);
    if (ok) { delayWdt(DUMP_HOLD_MS); ok = moveToSwitch(DIR_TO_HOME, PIN_LIMIT_HOME, &hitHome); }
    stepperEnable(false);
  } else {
    return;                                      // unknown action, no-op
  }
  publishStepper(action, ok);
}

// ---------------- MQTT ----------------
void publishAck(const char *cmd, const char *action, bool ok) {
  JsonDocument d;
  d["cmd"] = cmd; d["action"] = action; d["ok"] = ok;
  char buf[128]; size_t n = serializeJson(d, buf);
  mqtt.publish("parcel/control/evt/ack", buf, n);
}

void onMessage(char *topic, byte *payload, unsigned int len) {
  JsonDocument d;
  if (deserializeJson(d, payload, len)) return;
  const char *action = d["action"] | "";
  String t(topic);

  if (t == "parcel/control/cmd/solenoid") {
    if (!strcmp(action, "pulse")) {
      unsigned long ms = d["ms"] | (unsigned long)SOLENOID_PULSE_MS;
      relay(PIN_RELAY_LOCK, true);
      solenoidOffAt = millis() + ms;            // auto-release in loop()
    } else if (!strcmp(action, "lock")) {
      relay(PIN_RELAY_LOCK, false); solenoidOffAt = 0;
    }
    publishAck("solenoid", action, true);

  } else if (t == "parcel/control/cmd/lock") {  // legacy open/close
    if (!strcmp(action, "open"))  { relay(PIN_RELAY_LOCK, true); }
    else if (!strcmp(action, "close")) { relay(PIN_RELAY_LOCK, false); solenoidOffAt = 0; }
    publishAck("lock", action, true);

  } else if (t == "parcel/control/cmd/stepper") {
    strncpy(pendingStepper, action, sizeof(pendingStepper) - 1);
    pendingStepper[sizeof(pendingStepper) - 1] = '\0';
    publishAck("stepper", action, true);        // queued; result comes on evt/stepper

  } else if (t == "parcel/control/cmd/buzzer") {
    if (!strcmp(action, "on"))  relay(PIN_RELAY_BUZZER, true);
    else if (!strcmp(action, "off")) relay(PIN_RELAY_BUZZER, false);
    else if (!strcmp(action, "chirp")) { relay(PIN_RELAY_BUZZER, true); delay(150); relay(PIN_RELAY_BUZZER, false); }
    else if (!strcmp(action, "reject")) {       // two short chirps = wrong OTP
      for (int i = 0; i < 2; i++) { relay(PIN_RELAY_BUZZER, true); delay(120); relay(PIN_RELAY_BUZZER, false); delay(100); }
    }
    publishAck("buzzer", action, true);

  } else if (t == "parcel/control/cmd/light") {
    if (!strcmp(action, "on"))  relay(PIN_RELAY_LIGHT, true);
    else if (!strcmp(action, "off")) relay(PIN_RELAY_LIGHT, false);
    publishAck("light", action, true);

  } else if (t == "parcel/control/cmd/tamper") {
    if (!strcmp(action, "arm"))       { armed = true;  baseSet = false; }  // recapture baseline
    else if (!strcmp(action, "disarm")) { armed = false; }
    publishAck("tamper", action, true);
  }
}

void connectWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);          // disable modem power-save: it causes intermittent
                                 // MQTT/TLS drops + wedged reconnects on ESP32
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("WiFi");
  while (WiFi.status() != WL_CONNECTED) { delay(400); Serial.print("."); esp_task_wdt_reset(); }
  Serial.printf(" ok, IP %s\n", WiFi.localIP().toString().c_str());
}

void connectMqtt() {
  net.setCACert(CA_CERT);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setKeepAlive(120);        // must exceed the longest blocking stepper move
                                 // (~17 rev × 2 legs ≈ ~130 s worst-case deliver_cycle)
                                 // so a tray cycle can't lapse the keepalive
  mqtt.setCallback(onMessage);
  while (!mqtt.connected()) {
    Serial.print("MQTT connect... ");
    if (mqtt.connect(MQTT_CLIENT_ID, MQTT_USER, MQTT_PASS)) {
      Serial.println("connected");
      mqtt.subscribe("parcel/control/cmd/#", 1);
    } else {
      Serial.printf("failed rc=%d\n", mqtt.state());
      delay(2000); esp_task_wdt_reset();
    }
  }
}

void setup() {
  Serial.begin(115200);

  pinMode(PIN_RELAY_LOCK, OUTPUT);   relay(PIN_RELAY_LOCK, false);   // locked (spring)
  pinMode(PIN_RELAY_BUZZER, OUTPUT); relay(PIN_RELAY_BUZZER, false);
  pinMode(PIN_RELAY_LIGHT, OUTPUT);  relay(PIN_RELAY_LIGHT, false);
  pinMode(PIN_RELAY_SPARE, OUTPUT);  relay(PIN_RELAY_SPARE, false);

  pinMode(PIN_STEP, OUTPUT); digitalWrite(PIN_STEP, LOW);
  pinMode(PIN_DIR,  OUTPUT); digitalWrite(PIN_DIR, DIR_TO_HOME);
  pinMode(PIN_EN,   OUTPUT); stepperEnable(false);                  // driver off until needed
  pinMode(PIN_LIMIT_HOME, INPUT_PULLUP);
  pinMode(PIN_LIMIT_DUMP, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_LIMIT_HOME), isrHome, FALLING);
  attachInterrupt(digitalPinToInterrupt(PIN_LIMIT_DUMP), isrDump, FALLING);

  esp_task_wdt_config_t wdt = { .timeout_ms = WDT_TIMEOUT_S * 1000, .idle_core_mask = 0, .trigger_panic = true };
  esp_task_wdt_init(&wdt);
  esp_task_wdt_add(NULL);

  if (mpuInit()) Serial.println("MPU6050 ok"); else Serial.println("MPU6050 MISSING");

  // Home the drum on boot so position is known regardless of how we powered up.
  // (MQTT isn't up yet, so no event is published; the Pi also sends an explicit
  //  "home" during its own initialize as a backup.)
  bool homed = moveToSwitch(DIR_TO_HOME, PIN_LIMIT_HOME, &hitHome);
  stepperEnable(false);
  Serial.printf("boot home -> %s\n", homed ? "done" : "STALL");

  connectWifi();
  connectMqtt();
}

void checkTamper() {
  float ax, ay, az;
  if (!mpuReadAccel(ax, ay, az)) return;
  if (!baseSet) { baseX = ax; baseY = ay; baseZ = az; baseSet = true; return; }
  float dx = ax - baseX, dy = ay - baseY, dz = az - baseZ;
  float dev = sqrtf(dx*dx + dy*dy + dz*dz);
  if (dev > TAMPER_THRESHOLD) {
    if (millis() - lastTamper > TAMPER_COOLDOWN_MS) {
      lastTamper = millis();
      JsonDocument d;
      d["deviation"] = dev; d["ax"] = ax; d["ay"] = ay; d["az"] = az;
      char buf[160]; size_t n = serializeJson(d, buf);
      mqtt.publish("parcel/control/evt/tamper", buf, n);
      Serial.printf("TAMPER dev=%.2f\n", dev);
    }
  } else {
    baseX += dx * 0.02f; baseY += dy * 0.02f; baseZ += dz * 0.02f;  // slow drift track
  }
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) connectWifi();
  if (!mqtt.connected()) connectMqtt();
  mqtt.loop();

  unsigned long now = millis();

  // solenoid auto-release after its pulse window (spring re-locks on push)
  if (solenoidOffAt && now >= solenoidOffAt) { relay(PIN_RELAY_LOCK, false); solenoidOffAt = 0; }

  // run any queued stepper move (blocking, but WDT-fed inside; kept OUT of the
  // MQTT callback so we never call mqtt.loop() re-entrantly)
  if (pendingStepper[0]) {
    char act[16]; strncpy(act, pendingStepper, sizeof(act)); pendingStepper[0] = '\0';
    runStepper(act);
  }

  // tamper only while armed (disarmed during authorized access + tray motion)
  if (armed && now - lastMpu > 200) { lastMpu = now; checkTamper(); }

  if (now - lastBeat > 15000) {
    lastBeat = now;
    mqtt.publish("parcel/system/heartbeat/control", "{\"up\":true}");
  }
  esp_task_wdt_reset();
}
