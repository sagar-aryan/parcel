/*
 * Smart Parcel Locker — CONTROL NODE  (ESP32 Dev Module, Arduino-ESP32 3.x)
 * -------------------------------------------------------------------------
 * Executes actuator commands from the Pi and reports tamper/status over MQTT/TLS.
 * The Pi is the source of truth; this node only obeys + senses.
 *
 * Peripherals / GPIO:
 *   4-channel relay (ACTIVE-LOW):
 *     CH1 Solenoid lock  -> GPIO25   (energize = open)
 *     CH2 Buzzer         -> GPIO26
 *     CH3 Light          -> GPIO27
 *     CH4 Spare          -> GPIO14
 *   MPU6050 (tamper, I2C): SDA GPIO21, SCL GPIO22  (INT GPIO34 optional)
 *
 * MQTT:
 *   sub  parcel/control/cmd/{lock,buzzer,light}
 *   pub  parcel/control/evt/{ack,tamper}, parcel/system/heartbeat/control
 *
 * Libraries: PubSubClient, ArduinoJson (v7), Wire (builtin), WiFiClientSecure (builtin)
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include "esp_task_wdt.h"
#include "config.h"

// ---------------- pins ----------------
#define PIN_RELAY_LOCK   25
#define PIN_RELAY_BUZZER 26
#define PIN_RELAY_LIGHT  27
#define PIN_RELAY_SPARE  14
#define PIN_I2C_SDA      21
#define PIN_I2C_SCL      22
#define RELAY_ON  LOW      // active-low module
#define RELAY_OFF HIGH

#define MPU_ADDR 0x68
#define WDT_TIMEOUT_S 8
#define TAMPER_THRESHOLD 0.30f   // g of vector deviation from baseline
#define TAMPER_COOLDOWN_MS 10000

WiFiClientSecure net;
PubSubClient mqtt(net);

float baseX = 0, baseY = 0, baseZ = 1.0f;   // baseline accel vector (g)
bool  baseSet = false;
unsigned long lastTamper = 0, lastBeat = 0, lastMpu = 0;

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

// ---------------- MQTT ----------------
void publishAck(const char* cmd, const char* action, bool ok) {
  JsonDocument d;
  d["cmd"] = cmd; d["action"] = action; d["ok"] = ok;
  char buf[128]; size_t n = serializeJson(d, buf);
  mqtt.publish("parcel/control/evt/ack", buf, n);
}

void onMessage(char* topic, byte* payload, unsigned int len) {
  JsonDocument d;
  if (deserializeJson(d, payload, len)) return;
  const char* action = d["action"] | "";
  String t(topic);

  if (t == "parcel/control/cmd/lock") {
    if (!strcmp(action, "open"))  relay(PIN_RELAY_LOCK, true);
    else if (!strcmp(action, "close")) relay(PIN_RELAY_LOCK, false);
    publishAck("lock", action, true);
  } else if (t == "parcel/control/cmd/buzzer") {
    if (!strcmp(action, "on"))  relay(PIN_RELAY_BUZZER, true);
    else if (!strcmp(action, "off")) relay(PIN_RELAY_BUZZER, false);
    else if (!strcmp(action, "chirp")) { relay(PIN_RELAY_BUZZER, true); delay(150); relay(PIN_RELAY_BUZZER, false); }
    publishAck("buzzer", action, true);
  } else if (t == "parcel/control/cmd/light") {
    if (!strcmp(action, "on"))  relay(PIN_RELAY_LIGHT, true);
    else if (!strcmp(action, "off")) relay(PIN_RELAY_LIGHT, false);
    publishAck("light", action, true);
  }
}

void connectWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("WiFi");
  while (WiFi.status() != WL_CONNECTED) { delay(400); Serial.print("."); esp_task_wdt_reset(); }
  Serial.printf(" ok, IP %s\n", WiFi.localIP().toString().c_str());
}

void connectMqtt() {
  net.setCACert(CA_CERT);
  mqtt.setServer(MQTT_HOST_IP, MQTT_PORT);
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
  pinMode(PIN_RELAY_LOCK, OUTPUT);   relay(PIN_RELAY_LOCK, false);   // locked
  pinMode(PIN_RELAY_BUZZER, OUTPUT); relay(PIN_RELAY_BUZZER, false);
  pinMode(PIN_RELAY_LIGHT, OUTPUT);  relay(PIN_RELAY_LIGHT, false);
  pinMode(PIN_RELAY_SPARE, OUTPUT);  relay(PIN_RELAY_SPARE, false);

  esp_task_wdt_config_t wdt = { .timeout_ms = WDT_TIMEOUT_S * 1000, .idle_core_mask = 0, .trigger_panic = true };
  esp_task_wdt_init(&wdt);
  esp_task_wdt_add(NULL);

  if (mpuInit()) Serial.println("MPU6050 ok"); else Serial.println("MPU6050 MISSING");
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
    // slow baseline adaptation while stable
    baseX += dx * 0.02f; baseY += dy * 0.02f; baseZ += dz * 0.02f;
  }
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) connectWifi();
  if (!mqtt.connected()) connectMqtt();
  mqtt.loop();

  unsigned long now = millis();
  if (now - lastMpu > 200)  { lastMpu = now;  checkTamper(); }
  if (now - lastBeat > 15000) {
    lastBeat = now;
    mqtt.publish("parcel/system/heartbeat/control", "{\"up\":true}");
  }
  esp_task_wdt_reset();
}
