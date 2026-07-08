/*
 * AS608 Fingerprint Enrollment Demo  —  ESP32 Dev Module
 * -----------------------------------------------------------
 * Enrolls at most 2 fingerprints (owner slots: ID 1 and ID 2).
 *
 * Wiring (AS608 -> ESP32 Dev Module) — same pins as ui_node so no rewiring:
 *   Red    3.3V  -> 3V3
 *   Black  TX    -> GPIO34 (ESP RX / UART1 RX)
 *   Yellow RX    -> GPIO17 (ESP TX / UART1 TX)   [AS608 is 3.3V logic, fine]
 *   Green  GND   -> GND
 *
 * Library: Adafruit Fingerprint Sensor Library (install via Library Manager)
 * Board  : "ESP32 Dev Module" (Arduino-ESP32 core)
 * Serial monitor baud: 115200
 *
 * Usage: open Serial Monitor. It reports how many templates are stored,
 * then asks which slot (1 or 2) to enroll. Enrolling into an occupied slot
 * overwrites it. Type 'd' to delete a slot, 'c' to clear all.
 */

#include <Adafruit_Fingerprint.h>
#include <HardwareSerial.h>

#define FP_RX_PIN 34  // ESP32 receives on this pin  (<- sensor TX / Black)
#define FP_TX_PIN 17  // ESP32 transmits on this pin (-> sensor RX / Yellow)
#define MAX_SLOTS 2   // only IDs 1 and 2 are valid owners

HardwareSerial fpSerial(1);                        // use UART1
Adafruit_Fingerprint finger = Adafruit_Fingerprint(&fpSerial);

void setup() {
  Serial.begin(115200);
  while (!Serial) { delay(10); }
  delay(300);
  Serial.println(F("\n=== AS608 Enrollment Demo (max 2 prints) ==="));

  // AS608 default UART baud is 57600
  fpSerial.begin(57600, SERIAL_8N1, FP_RX_PIN, FP_TX_PIN);
  finger.begin(57600);
  delay(100);

  if (finger.verifyPassword()) {
    Serial.println(F("Sensor found and handshake OK."));
  } else {
    Serial.println(F("Sensor NOT found. Check wiring/baud. Halting."));
    while (true) { delay(1000); }
  }

  finger.getTemplateCount();
  Serial.print(F("Templates currently stored: "));
  Serial.println(finger.templateCount);
}

void loop() {
  Serial.println(F("\nType a slot to enroll (1 or 2),"));
  Serial.println(F("  'd' + slot to delete (e.g. d1),"));
  Serial.println(F("  'c' to clear ALL templates."));
  int cmd = readCommandBlocking();

  if (cmd == 'c') {
    finger.emptyDatabase();
    Serial.println(F("All templates cleared."));
    return;
  }
  if (cmd == 'd') {
    int slot = readSlotBlocking();
    if (slot < 1 || slot > MAX_SLOTS) { Serial.println(F("Invalid slot.")); return; }
    if (finger.deleteModel(slot) == FINGERPRINT_OK) {
      Serial.print(F("Deleted slot ")); Serial.println(slot);
    } else {
      Serial.println(F("Delete failed."));
    }
    return;
  }

  int slot = cmd - '0';
  if (slot < 1 || slot > MAX_SLOTS) {
    Serial.println(F("Only slots 1 and 2 are allowed."));
    return;
  }
  enrollFinger(slot);
}

// ---- Enrollment routine: captures the same finger twice and stores it ----
bool enrollFinger(uint8_t id) {
  int p = -1;
  Serial.print(F("\nEnrolling ID #")); Serial.println(id);
  Serial.println(F("Place finger on sensor..."));

  // First image
  while (p != FINGERPRINT_OK) {
    p = finger.getImage();
    if (p == FINGERPRINT_NOFINGER)      { /* waiting */ }
    else if (p == FINGERPRINT_OK)        Serial.println(F("Image 1 taken."));
    else                                 Serial.println(F("Imaging error, retry."));
    delay(50);
  }
  if (finger.image2Tz(1) != FINGERPRINT_OK) { Serial.println(F("Feature extract 1 failed.")); return false; }

  Serial.println(F("Remove finger."));
  delay(1500);
  while (finger.getImage() != FINGERPRINT_NOFINGER) { delay(50); }

  Serial.println(F("Place the SAME finger again..."));
  p = -1;
  while (p != FINGERPRINT_OK) {
    p = finger.getImage();
    if (p == FINGERPRINT_OK) Serial.println(F("Image 2 taken."));
    delay(50);
  }
  if (finger.image2Tz(2) != FINGERPRINT_OK) { Serial.println(F("Feature extract 2 failed.")); return false; }

  if (finger.createModel() != FINGERPRINT_OK) {
    Serial.println(F("Prints did not match. Try again."));
    return false;
  }
  if (finger.storeModel(id) != FINGERPRINT_OK) {
    Serial.println(F("Store failed."));
    return false;
  }

  Serial.print(F("SUCCESS: fingerprint stored in slot ")); Serial.println(id);
  finger.getTemplateCount();
  Serial.print(F("Total stored: ")); Serial.println(finger.templateCount);
  return true;
}

// ---- tiny blocking serial helpers ----
int readCommandBlocking() {
  while (!Serial.available()) { delay(10); }
  int c = Serial.read();
  while (Serial.available()) Serial.read();   // flush rest of line
  return c;
}
int readSlotBlocking() {
  while (!Serial.available()) { delay(10); }
  int c = Serial.read();
  while (Serial.available()) Serial.read();
  return c - '0';
}
