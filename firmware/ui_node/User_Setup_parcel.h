// ================================================================
// TFT_eSPI setup for the Parcel Locker UI NODE (ESP32-S3 Super Mini)
// ----------------------------------------------------------------
// Your display tuning (ST7735 driver, RGB order, inversion) is preserved
// from your original User_Setup.h. Only the SPI PINS are changed to valid
// ESP32-S3 GPIOs (your original 23/18/15/2/4 are classic-ESP32 pins;
// GPIO23 does not exist on the S3).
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

// ---- ESP32-S3 Super Mini pins (see firmware pin map) ----
#define TFT_MOSI 11
#define TFT_SCLK 12
#define TFT_CS   10
#define TFT_DC   13
#define TFT_RST   9
// #define TFT_BL 47   // optional backlight control; else tie LED pin to 3V3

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
