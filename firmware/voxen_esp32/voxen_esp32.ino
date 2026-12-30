#include <Arduino.h>
#include <WiFi.h>
#include <WebSocketsClient.h>
#include <Wire.h>
#include <esp_camera.h>
#include <atomic>
#include "motion.h"

#if __has_include("config.h")
#include "config.h"
#else
#error "Copy config.example.h to config.h and fill in Wi-Fi and server settings."
#include "config.example.h"
#endif

static_assert(CAMERA_FPS > 0 && CAMERA_FPS <= 1000, "Invalid CAMERA_FPS");
constexpr int magnitude(int n) { return n < 0 ? -n : n; }
static_assert(magnitude(AXES[0]) + magnitude(AXES[1]) + magnitude(AXES[2]) == 6 &&
              magnitude(AXES[0] * AXES[1] * AXES[2]) == 6, "Use each axis 1, 2, 3 once");

constexpr int LED_PIN = 21;
constexpr uint8_t MPU = 0x68;
QueueHandle_t frames;
std::atomic<int> outstanding{0};
std::atomic<bool> cameraReady{false}, motionReady{false}, connected{false};
WebSocketsClient cameraSocket, motionSocket;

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
  return esp_camera_init(&c) == ESP_OK;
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
  for (auto &b : bytes) b = Wire.read();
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
    interval = 2000;
    if (!Wire.begin(MPU_SDA, MPU_SCL) || !writeRegister(0x6B, 0) ||
        !writeRegister(0x1C, 0)) {
      Serial.println("Motion sensor unavailable. Check wiring. Retrying");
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
    interval = 2000;
  } else if (motionSocket.isConnected() && !motionSocket.sendTXT(json)) {
    motionSocket.disconnect();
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
      cameraSocket.disconnect();
  }
  releaseFrame(frame);
}

void openSocket(WebSocketsClient &socket, const char *path) {
  socket.begin(SERVER, PORT, path);
  socket.setReconnectInterval(2000);
  socket.enableHeartbeat(10000, 3000, 2);
}

void networkTask(void *) {
  WiFi.persistent(false);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  Serial.println("Connecting to Wi-Fi");
  uint32_t retry = millis();
  openSocket(motionSocket, "/ws/esp32/imu");
  openSocket(cameraSocket, "/ws/esp32/camera");
  bool online = false;
  for (;;) {
    bool wifi = WiFi.status() == WL_CONNECTED;
    if (wifi != online) {
      online = wifi;
      Serial.println(wifi ? "Wi-Fi connected. Connecting to server" : "Wi-Fi lost. Retrying");
      if (!wifi) {
        motionSocket.disconnect();
        cameraSocket.disconnect();
        retry = millis();
      }
    }
    if (!wifi && millis() - retry >= 10000) {
      retry = millis();
      Serial.println("Retrying Wi-Fi. Check network settings");
      WiFi.reconnect();
    }
    if (wifi) motionSocket.loop();
    serviceMotion();
    if (wifi) {
      cameraSocket.loop();
      serviceMotion();
      sendPicture();
    } else {
      discardQueued();
    }
    bool ready = wifi && motionSocket.isConnected() && cameraSocket.isConnected();
    if (ready != connected) {
      connected = ready;
      Serial.println(ready ? "Server connected" : "Server disconnected. Retrying");
    }
    vTaskDelay(1);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  frames = xQueueCreate(1, sizeof(camera_fb_t *));
  xTaskCreatePinnedToCore(cameraTask, "camera", 8192, nullptr, 4, nullptr, 1);
  xTaskCreatePinnedToCore(networkTask, "network", 8192, nullptr, 3, nullptr, 0);
}

void loop() {
  bool missing = !cameraReady || !motionReady;
  bool on = (!missing && connected) || millis() / (missing ? 125 : 500) % 2 == 0;
  digitalWrite(LED_PIN, on ? LOW : HIGH);
  delay(25);
}
