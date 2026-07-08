# Parcel Locker — ESP32 Firmware

Two Arduino-ESP32 nodes. Both talk to the Raspberry Pi over MQTT/TLS (port 8883);
they never talk to each other. The Pi is the source of truth.

## Nodes
| Node | Board | FQBN | Peripherals |
|------|-------|------|-------------|
| `control_node/` | ESP32 Dev Module | `esp32:esp32:esp32` | 4-ch relay (lock/buzzer/light/spare), MPU6050 tamper |
| `ui_node/` | ESP32 Dev Module | `esp32:esp32:esp32` | 4x3 keypad, AS608 fingerprint, NEO-8M GPS, ST7735 TFT, A3144 hall |

Both nodes are the **same board** — they're distinguished only by firmware + MQTT
identity (they talk over WiFi, never to each other). Label them so you flash the
right sketch to each.

## Pin maps
**Control node (ESP32 Dev):** relay CH1 lock `25`, CH2 buzzer `26`, CH3 light `27`,
CH4 spare `14` (all active-LOW); MPU6050 `SDA21 / SCL22`.

**UI node (ESP32 Dev):**
- TFT ST7735 (native VSPI): `SCLK18 MOSI23 CS5 DC27 RST26` (BL → 3.3V)
- Keypad 4x3: rows `13,14,25,32` cols `33,4,21`
- Fingerprint AS608 (UART1): RX `34` (input-only) TX `17`
- GPS NEO-8M (UART2): RX `35` (input-only) TX `16`
- Hall A3144: `22` (INPUT_PULLUP)
- Status LED (active-LOW): RED `19` = locked, GREEN `2` = unlocked
- TFT pins are set in `ui_node/User_Setup_parcel.h` (copy into the TFT_eSPI library).

## One-time setup
1. **Cores:** ESP32 core 3.x (`arduino-cli core install esp32:esp32`). Verified on 3.3.8.
2. **Libraries:** `PubSubClient`, `ArduinoJson` (v7), `TFT_eSPI`, `Keypad`,
   `Adafruit Fingerprint Sensor Library`, `TinyGPSPlus`.
3. **WiFi:** edit `WIFI_SSID` / `WIFI_PASS` in each node's `config.h`.
   (MQTT creds + CA cert are already filled in for this Pi. `config.h` holds
   secrets — keep it out of any public repo.)
4. **TFT (UI node only):** copy `ui_node/User_Setup_parcel.h` contents into the
   TFT_eSPI library's `User_Setup.h` (preserves your ST7735 tuning, fixes the
   SPI pins for the S3). If colours/offsets look wrong, set the matching
   `ST7735_*TAB` line.

## Build & flash (arduino-cli)
```bash
# Control node
arduino-cli compile --fqbn esp32:esp32:esp32   firmware/control_node
arduino-cli upload  --fqbn esp32:esp32:esp32   -p COMx firmware/control_node

# UI node
arduino-cli compile --fqbn esp32:esp32:esp32   firmware/ui_node
arduino-cli upload  --fqbn esp32:esp32:esp32   -p COMy firmware/ui_node
```
Find the port with `arduino-cli board list`.

## Fingerprint enrollment
Run `ui/fingerprint_enroll_demo/` once to enroll up to 2 owner prints (IDs 1 & 2)
before relying on `ui_node` fingerprint unlock.

## MQTT contract (must match the Pi backend)
- UI pub: `parcel/ui/evt/{keypad,fingerprint,gps,hall}`
- Control sub: `parcel/control/cmd/{lock,buzzer,light}`; pub `parcel/control/evt/{ack,tamper}`
- Both pub `parcel/system/heartbeat/{ui,control}`; sub `parcel/system/state`
