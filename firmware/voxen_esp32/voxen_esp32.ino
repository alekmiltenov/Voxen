#include <Arduino.h>
#include <WiFi.h>
#include <WebSocketsClient.h>
#include <Wire.h>
#include <esp_camera.h>
#include <atomic>
#include "motion.h"

#if __has_include("voxen_config.h")
#include "voxen_config.h"
#else
#error "Copy voxen_config.example.h to voxen_config.h and fill in Wi-Fi and server settings."
#include "voxen_config.example.h"
#endif

static_assert(CAMERA_FPS > 0 && CAMERA_FPS <= 1000, "Invalid CAMERA_FPS");
constexpr int magnitude(int n) { return n < 0 ? -n : n; }
static_assert(magnitude(AXES[0]) + magnitude(AXES[1]) + magnitude(AXES[2]) == 6 &&
              magnitude(AXES[0] * AXES[1] * AXES[2]) == 6, "Use each axis 1, 2, 3 once");

constexpr int LED_PIN = 21;
constexpr uint8_t MPU = 0x68;
QueueHandle_t frames;
std::atomic<int> outstanding{0};
std::atomic<bool> cameraReady{false}, motionReady{false};
std::atomic<bool> cameraOnline{false}, motionOnline{false};

struct Socket : WebSocketsClient {
  void open(const char *path) {
    begin(SERVER, PORT, path);
    setReconnectInterval(2000);
    enableHeartbeat(10000, 3000, 2);
  }
  bool service() {
    if (WiFi.status() == WL_CONNECTED) loop();
    else if (isConnected()) drop();
    return isConnected();
  }
  // disconnect() says goodbye first, which takes up to 10 seconds on a stuck connection.
  void drop() { clientDisconnect(&_client); }
} cameraSocket, motionSocket;

bool startCamera() {
  camera_config_t c = {};
  c.ledc_channel = LEDC_CHANNEL_0;
  c.ledc_timer = LEDC_TIMER_0;
  c.pin_d0 = 15;
  c.pin_d1 = 17;
  c.pin_d2 = 18;
  c.pin_d3 = 16;
  c.pin_d4 = 14;
  c.pin_d5 = 12;
  c.pin_d6 = 11;
  c.pin_d7 = 48;
  c.pin_xclk = 10;
  c.pin_pclk = 13;
  c.pin_vsync = 38;
  c.pin_href = 47;
  c.pin_sccb_sda = 40;
  c.pin_sccb_scl = 39;
  c.pin_pwdn = -1;
  c.pin_reset = -1;
  c.xclk_freq_hz = 20000000;
  c.pixel_format = PIXFORMAT_JPEG;
  c.frame_size = PICTURE_SIZE;
  c.jpeg_quality = 20;
  c.fb_location = CAMERA_FB_IN_PSRAM;
  c.grab_mode = CAMERA_GRAB_LATEST;
  c.fb_count = 3;
  if (esp_camera_init(&c) != ESP_OK) return false;
  sensor_t *sensor = esp_camera_sensor_get();
  // Newer boards come with other cameras. The OV3660's picture starts upside down.
  if (sensor->id.PID == OV3660_PID) sensor->set_vflip(sensor, 1);
  // The OV5640 gets over 70 C. Weaker output signals keep it near 54 C, says Seeed.
  if (sensor->id.PID == OV5640_PID) sensor->set_reg(sensor, 0x302C, 0xC0, 0);
  return true;
}

void releaseFrame(camera_fb_t *frame) {
  esp_camera_fb_return(frame);
  --outstanding;
}

void discardQueued() {
  camera_fb_t *old;
  if (xQueueReceive(frames, &old, 0)) releaseFrame(old);
}

void cameraTask(void *) {
  for (;;) {
    if (startCamera()) {
      Serial.println("Camera started");
      for (;;) {
        uint32_t start = millis();
        camera_fb_t *frame = esp_camera_fb_get();
        if (!frame) break;
        cameraReady = true;
        ++outstanding;
        discardQueued();
        xQueueOverwrite(frames, &frame);
        uint32_t elapsed = millis() - start;
        if (elapsed < 1000 / CAMERA_FPS)
          vTaskDelay(pdMS_TO_TICKS(1000 / CAMERA_FPS - elapsed));
        else
          taskYIELD();
      }
      cameraReady = false;
      discardQueued();
      // Deinit frees the whole pool, including any JPEG still being sent.
      while (outstanding) vTaskDelay(1);
      esp_camera_deinit();
    }
    Serial.println("Camera unavailable. Retrying in 3 seconds");
    vTaskDelay(pdMS_TO_TICKS(3000));
  }
}

bool writeRegister(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(MPU);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

bool readMotion(char (&json)[64]) {
  Wire.beginTransmission(MPU);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0 || Wire.requestFrom(MPU, size_t(6)) != 6)
    return false;
  uint8_t bytes[6];
  bool awake = false;
  for (auto &b : bytes) {
    b = Wire.read();
    awake |= b != 0;
  }
  // After a short power loss the sensor sleeps and sends only zeros. Gravity never does.
  if (!awake) return false;
  motionJson(json, bytes, AXES);
  return true;
}

void serviceMotion() {
  static uint32_t last = 0;
  static uint32_t interval = 0;
  uint32_t now = millis();
  if (now - last < interval) return;
  last = now;
  if (!motionReady) {
    interval = 200;
    if (!Wire.begin(MPU_SDA, MPU_SCL) || !writeRegister(0x6B, 0) ||
        !writeRegister(0x1C, 0)) {
      static uint32_t told = 0;
      if (now - told >= 2000) {
        told = now;
        Serial.println("Motion sensor unavailable. Check wiring. Retrying");
      }
      Wire.end();
      return;
    }
    motionReady = true;
    Serial.println("Motion sensor started");
    interval = 40;
    return;
  }
  char json[64];
  if (!readMotion(json)) {
    Serial.println("Motion read failed. Retrying");
    motionReady = false;
    Wire.end();
  } else if (motionSocket.isConnected() && !motionSocket.sendTXT(json)) {
    motionSocket.drop();
  }
}

void sendPicture() {
  camera_fb_t *frame;
  if (!xQueueReceive(frames, &frame, 0)) return;
  if (cameraSocket.isConnected()) {
    char meta[48];
    uint32_t ms = frame->timestamp.tv_sec * 1000UL + frame->timestamp.tv_usec / 1000;
    snprintf(meta, sizeof(meta), "{\"t_capture_ms\":%lu}", (unsigned long)ms);
    if (!cameraSocket.sendTXT(meta) || !cameraSocket.sendBIN(frame->buf, frame->len))
      cameraSocket.drop();
  }
  releaseFrame(frame);
}

// Connecting takes up to 5 seconds and sending up to 10 when Wi-Fi is weak.
// Each socket has its own task, so a stuck picture never holds up head motion.
void motionTask(void *) {
  motionSocket.open("/ws/esp32/imu");
  for (;;) {
    motionOnline = motionSocket.service();
    serviceMotion();
    vTaskDelay(1);
  }
}

void pictureTask(void *) {
  cameraSocket.open("/ws/esp32/camera");
  for (;;) {
    cameraOnline = cameraSocket.service();
    sendPicture();
    vTaskDelay(1);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  Serial.println("Connecting to Wi-Fi");
  WiFi.persistent(false);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  frames = xQueueCreate(1, sizeof(camera_fb_t *));
  xTaskCreatePinnedToCore(cameraTask, "camera", 8192, nullptr, 4, nullptr, 1);
  xTaskCreatePinnedToCore(motionTask, "motion", 8192, nullptr, 3, nullptr, 0);
  xTaskCreatePinnedToCore(pictureTask, "pictures", 8192, nullptr, 2, nullptr, 0);
}

void loop() {
  static bool wifi = false, server = false;
  static uint32_t retry = 0;
  uint32_t now = millis();

  bool wifiNow = WiFi.status() == WL_CONNECTED;
  if (wifiNow != wifi) {
    wifi = wifiNow;
    retry = now;
    Serial.println(wifi ? "Wi-Fi connected. Connecting to server" : "Wi-Fi lost. Retrying");
  } else if (!wifi && now - retry >= 10000) {
    retry = now;
    Serial.println("Retrying Wi-Fi. Check network settings");
    WiFi.reconnect();
  }

  bool serverNow = cameraOnline && motionOnline;
  if (serverNow != server) {
    server = serverNow;
    Serial.println(server ? "Server connected" : "Server disconnected. Retrying");
  }

  bool missing = !cameraReady || !motionReady;
  bool on = (!missing && server) || now / (missing ? 125 : 500) % 2 == 0;
  digitalWrite(LED_PIN, on ? LOW : HIGH);
  delay(25);
}
