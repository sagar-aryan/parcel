for the control node:
ESP32 Pin	Connected Component	Component Pin
3.3V	DRV8825	VDD
3.3V	DRV8825	RESET & SLEEP (tied together)
GND	DRV8825	GND (Logic)
GND	Relay Module	GND
GND	MPU6050	GND
GND	Limit Switch 1	One terminal
GND	Limit Switch 2	One terminal
GND	12V Power Supply	Negative (Common Ground)
GPIO14	Relay Module	CH4 (Spare)
GPIO18	DRV8825	STEP
GPIO19	DRV8825	DIR
GPIO21	MPU6050	SDA
GPIO22	MPU6050	SCL
GPIO23	DRV8825	ENABLE
GPIO25	Relay Module	CH1 (Solenoid Lock)
GPIO26	Relay Module	CH2 (Buzzer)
GPIO27	Relay Module	CH3 (Light)
GPIO32	Limit Switch 1	Signal Terminal
GPIO33	Limit Switch 2	Signal Terminal


for the ui node
#define PIN_HALL 22
#define FP_RX  34   // UART1 RX (input-only pin is fine for RX)  <- AS608 TX
#define FP_TX  17   // UART1 TX  -> AS608 RX
#define GPS_RX 35   // UART2 RX (input-only pin is fine for RX)  <- NEO-8M TX
#define GPS_TX  16  // UART2 TX  -> NEO-8M RX

#define PIN_LED_RED   19   // active-LOW: ON when locked
#define PIN_LED_GREEN 2    // active-LOW: ON when unlocked

byte rowPins[ROWS] = {13, 14, 25, 32};   // keypad rows (outputs)
byte colPins[COLS] = {33, 4, 21};        // keypad cols (inputs w/ pullup)