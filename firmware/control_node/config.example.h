#pragma once
// ================= Parcel Locker — CONTROL NODE config (EXAMPLE) =================
// Copy this file to `config.h` in the same folder and fill in the real values.
// `config.h` is git-ignored because it holds secrets (WiFi + MQTT password).

#define WIFI_SSID   "YOUR_WIFI_SSID"        // <-- FILL IN
#define WIFI_PASS   "YOUR_WIFI_PASSWORD"    // <-- FILL IN

#define MQTT_HOST      "parcel.local"       // Pi mDNS hostname — survives DHCP IP changes (cert SAN has DNS:parcel.local)
// #define MQTT_HOST   "10.22.235.182"      // fallback: hard IP if mDNS is ever unavailable
#define MQTT_PORT      8883                 // TLS listener
#define MQTT_USER      "control-node"
#define MQTT_PASS      "FILL_IN_control-node_MQTT_PASSWORD"  // from ~/parcel/secrets/mqtt_credentials.txt
#define MQTT_CLIENT_ID "control-node"

// CA that signed the broker's server cert (self-signed ParcelLockerCA).
// This is a public certificate — paste the contents of ~/parcel/ca.crt here.
static const char* CA_CERT = R"EOF(
-----BEGIN CERTIFICATE-----
PASTE_ParcelLockerCA_ca.crt_CONTENTS_HERE
-----END CERTIFICATE-----
)EOF";
