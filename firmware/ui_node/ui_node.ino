/*
 * Smart Parcel Locker — UI NODE  (ESP32 Dev Module / ESP-WROOM-32, Arduino-ESP32 3.x)
 * -----------------------------------------------------------------------
 * Delivery/owner interface. Reads keypad OTP, fingerprint, GPS, and the hall
 * door sensor; shows status on the TFT; relays everything to the Pi via MQTT.
 * The Pi decides; this node never actuates the lock.
 *
 * GPIO (ESP32 Dev Module):
 *   TFT ST7735 (VSPI, set in TFT_eSPI User_Setup): SCLK18 MOSI23 CS5 DC27 RST26  (BL -> 3.3V)
 *   Keypad 4x3:  rows 13,14,25,32   cols 33,4,21
 *   Fingerprint AS608 (UART1): RX 34 (input-only) TX 17  @57600
 *   GPS NEO-8M        (UART2): RX 35 (input-only) TX 16  @9600
 *   Hall A3144: GPIO22 (INPUT_PULLUP; LOW = magnet present = door CLOSED)
 *   Status LED (active-LOW): RED 19 = locked, GREEN 2 = unlocked
 *
 * MQTT:
 *   pub  parcel/ui/evt/{keypad,fingerprint,gps,hall}, parcel/system/heartbeat/ui
 *   sub  parcel/ui/cmd/#, parcel/system/state
 *
 * Libraries: TFT_eSPI, Keypad, Adafruit Fingerprint, TinyGPSPlus,
 *            PubSubClient, ArduinoJson (v7)
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <TFT_eSPI.h>
#include <Keypad.h>
#include <Adafruit_Fingerprint.h>
#include <TinyGPSPlus.h>
#include "config.h"

// ---------------- pins (ESP32 Dev Module) ----------------
#define PIN_HALL 22
#define FP_RX  34   // UART1 RX (input-only pin is fine for RX)  <- AS608 TX
#define FP_TX  17   // UART1 TX  -> AS608 RX
#define GPS_RX 35   // UART2 RX (input-only pin is fine for RX)  <- NEO-8M TX
#define GPS_TX  16  // UART2 TX  -> NEO-8M RX

#define PIN_LED_RED   19   // active-LOW: ON when locked
#define PIN_LED_GREEN 2    // active-LOW: ON when unlocked
#define LED_ON  LOW
#define LED_OFF HIGH

const byte ROWS = 4, COLS = 3;
char keys[ROWS][COLS] = {
  {'1','2','3'},
  {'4','5','6'},
  {'7','8','9'},
  {'*','0','#'}
};
byte rowPins[ROWS] = {13, 14, 25, 32};   // keypad rows (outputs)
byte colPins[COLS] = {33, 4, 21};        // keypad cols (inputs w/ pullup)
Keypad keypad = Keypad(makeKeymap(keys), rowPins, colPins, ROWS, COLS);

TFT_eSPI tft = TFT_eSPI();
HardwareSerial fpSerial(1);
Adafruit_Fingerprint finger(&fpSerial);
HardwareSerial gpsSerial(2);
TinyGPSPlus gps;

WiFiClientSecure net;
PubSubClient mqtt(net);

String otpBuf = "";
String state = "CONNECTING";
bool   dirty = true;
bool   doorOpen = false;
bool   fingerOk = false;
unsigned long lastFp = 0, lastGps = 0, lastBeat = 0, lastHallDebounce = 0, lastGpsDbg = 0;
int    lastHallRaw = -1;

// ---------------- status LED (active-low) ----------------
// Unlocked while the locker is open/being accessed; locked otherwise.
bool isUnlocked() {
  return state == "UNLOCKING" || state == "WAIT_FOR_OPEN" || state == "WAIT_FOR_CLOSE";
}
void updateLeds() {
  bool unlocked = isUnlocked();
  digitalWrite(PIN_LED_GREEN, unlocked ? LED_ON : LED_OFF);
  digitalWrite(PIN_LED_RED,   unlocked ? LED_OFF : LED_ON);
}

// ---------------- TFT ----------------
void drawUI() {
  updateLeds();
  tft.fillScreen(TFT_BLACK);
  tft.setTextColor(TFT_CYAN, TFT_BLACK);
  tft.setTextDatum(TL_DATUM);
  tft.drawString("PARCEL LOCKER", 4, 4, 2);
  tft.drawFastHLine(0, 22, tft.width(), TFT_DARKGREY);

  tft.setTextColor(TFT_WHITE, TFT_BLACK);
  tft.drawString("State:", 4, 30, 2);
  uint16_t sc = (state == "ALARM") ? TFT_RED :
                (state == "READY") ? TFT_GREEN : TFT_YELLOW;
  tft.setTextColor(sc, TFT_BLACK);
  tft.drawString(state, 60, 30, 2);

  tft.setTextColor(TFT_WHITE, TFT_BLACK);
  tft.drawString("OTP:", 4, 56, 2);
  tft.setTextColor(TFT_ORANGE, TFT_BLACK);
  tft.drawString(otpBuf.length() ? otpBuf : String("______"), 44, 56, 2);

  tft.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
  tft.drawString(doorOpen ? "Door: OPEN" : "Door: closed", 4, 82, 2);
  tft.drawString("# submit  * clear", 4, 104, 2);
  dirty = false;
}

// ---------------- MQTT ----------------
void publishJson(const char* topic, JsonDocument& d) {
  char buf[192]; size_t n = serializeJson(d, buf);
  mqtt.publish(topic, buf, n);
}

void onMessage(char* topic, byte* payload, unsigned int len) {
  JsonDocument d;
  if (deserializeJson(d, payload, len)) return;
  String t(topic);
  if (t == "parcel/system/state" || t == "parcel/ui/cmd/display") {
    const char* s = d["state"] | "";
    if (strlen(s)) { state = s; dirty = true; }
  }
}

void connectWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);          // disable modem power-save: avoids intermittent
                                 // MQTT/TLS drops + wedged reconnects on ESP32
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.printf("WiFi joining '%s'", WIFI_SSID);
  while (WiFi.status() != WL_CONNECTED) { delay(400); Serial.print("."); }
  Serial.printf(" ok, IP %s RSSI %d dBm\n",
                WiFi.localIP().toString().c_str(), WiFi.RSSI());
}

void connectMqtt() {
  net.setCACert(CA_CERT);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setKeepAlive(45);         // margin over any blocking work between loop() passes
  mqtt.setCallback(onMessage);
  while (!mqtt.connected()) {
    Serial.printf("MQTT connect %s:%d ... ", MQTT_HOST, MQTT_PORT);
    if (mqtt.connect(MQTT_CLIENT_ID, MQTT_USER, MQTT_PASS)) {
      Serial.println("connected");
      mqtt.subscribe("parcel/ui/cmd/#", 1);
      mqtt.subscribe("parcel/system/state", 1);
    } else {
      Serial.printf("failed rc=%d\n", mqtt.state());
      delay(2000);
    }
  }
}

// ---------------- inputs ----------------
void handleKeypad() {
  char k = keypad.getKey();
  if (!k) return;
  if (k == '#') {
    if (otpBuf.length() >= 4) {
      JsonDocument d; d["otp"] = otpBuf;
      publishJson("parcel/ui/evt/keypad", d);
    }
    otpBuf = "";
  } else if (k == '*') {
    otpBuf = "";
  } else if (otpBuf.length() < 8) {
    otpBuf += k;
  }
  dirty = true;
}

void handleFingerprint() {
  if (millis() - lastFp < 150) return;
  lastFp = millis();
  if (finger.getImage() != FINGERPRINT_OK) return;
  if (finger.image2Tz(1) != FINGERPRINT_OK) return;
  if (finger.fingerFastSearch() == FINGERPRINT_OK) {
    JsonDocument d;
    d["matched"] = true; d["slot"] = finger.fingerID; d["confidence"] = finger.confidence;
    publishJson("parcel/ui/evt/fingerprint", d);
    delay(2000);   // simple cooldown to avoid repeats
  }
}

void handleHall() {
  int raw = digitalRead(PIN_HALL);      // LOW = closed, HIGH = open
  if (raw != lastHallRaw && millis() - lastHallDebounce > 60) {
    lastHallDebounce = millis();
    lastHallRaw = raw;
    bool nowOpen = (raw == HIGH);
    if (nowOpen != doorOpen) {
      doorOpen = nowOpen;
      JsonDocument d; d["event"] = doorOpen ? "opened" : "closed";
      publishJson("parcel/ui/evt/hall", d);
      dirty = true;
    }
  }
}

void handleGps() {
  while (gpsSerial.available()) gps.encode(gpsSerial.read());
  if (millis() - lastGps > 30000 && gps.location.isValid()) {
    lastGps = millis();
    JsonDocument d;
    d["lat"] = gps.location.lat();
    d["lng"] = gps.location.lng();
    d["accuracy"] = gps.hdop.isValid() ? gps.hdop.hdop() : 0;
    publishJson("parcel/ui/evt/gps", d);
  }
}

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\n=== UI node boot ===");
  pinMode(PIN_HALL, INPUT_PULLUP);
  pinMode(PIN_LED_RED, OUTPUT);
  pinMode(PIN_LED_GREEN, OUTPUT);
  updateLeds();                 // start in locked state (red on)

  tft.init();
  tft.setRotation(1);
  drawUI();

  Serial.println("TFT ok; init fingerprint...");
  fpSerial.begin(57600, SERIAL_8N1, FP_RX, FP_TX);
  finger.begin(57600);
  fingerOk = finger.verifyPassword();
  Serial.printf("fingerprint: %s\n", fingerOk ? "ok" : "not found (continuing)");

  gpsSerial.begin(9600, SERIAL_8N1, GPS_RX, GPS_TX);

  connectWifi();
  connectMqtt();
  state = "READY"; dirty = true;
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) connectWifi();
  if (!mqtt.connected()) connectMqtt();
  mqtt.loop();

  handleKeypad();
  if (fingerOk) handleFingerprint();
  handleHall();
  handleGps();

  // GPS link health — proves the module->ESP32 wiring works even with NO fix.
  // chars rising = bytes arriving; good>0 = valid NMEA sentences (baud correct).
  if (millis() - lastGpsDbg > 3000) {
    lastGpsDbg = millis();
    Serial.printf("GPS link: chars=%lu good=%lu badChecksum=%lu sats=%d fix=%d\n",
                  gps.charsProcessed(), gps.passedChecksum(), gps.failedChecksum(),
                  gps.satellites.value(), (int)gps.location.isValid());
  }

  if (millis() - lastBeat > 15000) {
    lastBeat = millis();
    mqtt.publish("parcel/system/heartbeat/ui", "{\"up\":true}");
  }
  if (dirty) drawUI();
}
