# Architecture

Raspberry Pi is the source of truth.

ESP32 UI:
- Reads keypad
- Reads fingerprint
- Reads hall sensor
- Sends events

ESP32 Control:
- Executes commands
- Controls lock
- Controls buzzer
- Reads MPU6050

ESP32s do not communicate directly.
All communication passes through Raspberry Pi.
