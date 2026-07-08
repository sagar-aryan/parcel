// ================================================================
// TFT_eSPI setup for the Parcel Locker UI NODE (ESP32 Dev Module / WROOM-32)
// ----------------------------------------------------------------
// Your display tuning (ST7735 driver, RGB order, inversion) is preserved.
// SPI pins are grouped on the right header for easy wiring. SCLK uses the
// native VSPI clock (18); the rest route via the GPIO matrix (fine at 27MHz).
//
// HOW TO USE: copy these lines into the TFT_eSPI library's User_Setup.h
// (replacing the driver/pin section), OR replace that file entirely with
// this content. Then rebuild.
// ================================================================

#define ST7735_DRIVER
#define TFT_RGB_ORDER TFT_RGB
#define TFT_INVERSION_ON
// If colours/offsets look wrong, try ONE tab option, e.g.:
// #define ST7735_GREENTAB
// #define ST7735_BLACKTAB
// #define ST7735_REDTAB

#define TFT_WIDTH  128
#define TFT_HEIGHT 160

// ---- ESP32 Dev Module pins (native VSPI; see firmware pin map) ----
#define TFT_MOSI 23
#define TFT_SCLK 18
#define TFT_CS    5
#define TFT_DC   27
#define TFT_RST  26
// TFT LED/BL -> tie to 3V3 (no control pin used)

// Fonts (match your original setup)
#define LOAD_GLCD
#define LOAD_FONT2
#define LOAD_FONT4
#define LOAD_FONT6
#define LOAD_FONT7
#define LOAD_FONT8
#define LOAD_GFXFF
#define SMOOTH_FONT

#define SPI_FREQUENCY 27000000
