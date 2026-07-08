/*
 * Smart Parcel Locker — UI NODE  (ESP32-S3 Super Mini, Arduino-ESP32 3.x)
 * -----------------------------------------------------------------------
 * Delivery/owner interface. Reads keypad OTP, fingerprint, GPS, and the hall
 * door sensor; shows status on the TFT; relays everything to the Pi via MQTT.
 * The Pi decides; this node never actuates the lock.
 *
 * GPIO (see firmware pin map):
 *   TFT ST7735 (SPI, set in TFT_eSPI User_Setup): SCLK12 MOSI11 CS10 DC13 RST9
 *   Keypad 4x3:  rows 1,2,6,7   cols 21,38,14
 *   Fingerprint AS608 (UART1):  RX 17  TX 18  @57600
 *   GPS NEO-8M       (UART2):   RX 15  TX 16  @9600
 *   Hall A3144:  GPIO8 (INPUT_PULLUP; LOW = magnet present = door CLOSED)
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

// ---------------- pins ----------------
#define PIN_HALL   8
#define FP_RX 17
#define FP_TX 18
#define GPS_RX 15
#define GPS_TX 16

const byte ROWS = 4, COLS = 3;
char keys[ROWS][COLS] = {
  {'1','2','3'},
  {'4','5','6'},
  {'7','8','9'},
  {'*','0','#'}
};
byte rowPins[ROWS] = {1, 2, 6, 7};
byte colPins[COLS] = {21, 38, 14};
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
unsigned long lastFp = 0, lastGps = 0, lastBeat = 0, lastHallDebounce = 0;
int    lastHallRaw = -1;

// ---------------- TFT ----------------
void drawUI() {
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
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) { delay(400); }
}

void connectMqtt() {
  net.setCACert(CA_CERT);
  mqtt.setServer(MQTT_HOST_IP, MQTT_PORT);
  mqtt.setCallback(onMessage);
  while (!mqtt.connected()) {
    if (mqtt.connect(MQTT_CLIENT_ID, MQTT_USER, MQTT_PASS)) {
      mqtt.subscribe("parcel/ui/cmd/#", 1);
      mqtt.subscribe("parcel/system/state", 1);
    } else {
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
  pinMode(PIN_HALL, INPUT_PULLUP);

  tft.init();
  tft.setRotation(1);
  drawUI();

  fpSerial.begin(57600, SERIAL_8N1, FP_RX, FP_TX);
  finger.begin(57600);
  fingerOk = finger.verifyPassword();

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

  if (millis() - lastBeat > 15000) {
    lastBeat = millis();
    mqtt.publish("parcel/system/heartbeat/ui", "{\"up\":true}");
  }
  if (dirty) drawUI();
}
