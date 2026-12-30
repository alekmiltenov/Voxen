
  #include <WiFi.h>
  #include <WebSocketsClient.h>
  #include "esp_camera.h"


  // XIAO ESP32S3 Sense camera pins (официален)
  #define PWDN_GPIO_NUM    -1
  #define RESET_GPIO_NUM   -1
  #define XCLK_GPIO_NUM    10
  #define SIOD_GPIO_NUM    40
  #define SIOC_GPIO_NUM    39

  #define Y9_GPIO_NUM      48
  #define Y8_GPIO_NUM      11
  #define Y7_GPIO_NUM      12
  #define Y6_GPIO_NUM      14
  #define Y5_GPIO_NUM      16
  #define Y4_GPIO_NUM      18
  #define Y3_GPIO_NUM      17
  #define Y2_GPIO_NUM      15
  #define VSYNC_GPIO_NUM   38
  #define HREF_GPIO_NUM    47
  #define PCLK_GPIO_NUM    13

  // WIFI
  const char* ssid = "YOUR_VALUE";
  const char* password = "YOUR_VALUE";
  // SERVER
  const char* host = "YOUR_PC_IP"; // <-- сложи твоя IP
  const int port = 8000;
  const char* path = "/ws/esp32/camera";

  WebSocketsClient webSocket;

  uint32_t seq = 0;
  uint32_t lastFrame = 0;
  const int FPS = 5;
  const int FRAME_INTERVAL = 1000 / FPS;

  // ───────────────── CAMERA INIT (FIXED) ─────────────────

  void initCamera() {
    camera_config_t config;
    config.ledc_channel = LEDC_CHANNEL_0;
    config.ledc_timer = LEDC_TIMER_0;

    config.pin_d0 = Y2_GPIO_NUM;
    config.pin_d1 = Y3_GPIO_NUM;
    config.pin_d2 = Y4_GPIO_NUM;
    config.pin_d3 = Y5_GPIO_NUM;
    config.pin_d4 = Y6_GPIO_NUM;
    config.pin_d5 = Y7_GPIO_NUM;
    config.pin_d6 = Y8_GPIO_NUM;
    config.pin_d7 = Y9_GPIO_NUM;

    config.pin_xclk = XCLK_GPIO_NUM;
    config.pin_pclk = PCLK_GPIO_NUM;
    config.pin_vsync = VSYNC_GPIO_NUM;
    config.pin_href = HREF_GPIO_NUM;

    config.pin_sccb_sda = SIOD_GPIO_NUM;
    config.pin_sccb_scl = SIOC_GPIO_NUM;

    config.pin_pwdn = PWDN_GPIO_NUM;
    config.pin_reset = RESET_GPIO_NUM;

    config.xclk_freq_hz = 20000000;
    config.pixel_format = PIXFORMAT_JPEG;

    config.frame_size = FRAMESIZE_QVGA;
    config.jpeg_quality = 12;
    config.fb_count = 2;

    if (esp_camera_init(&config) != ESP_OK) {
      Serial.println("Camera init failed ❌");
      while (1);
    }

    Serial.println("Camera OK ✅");


    // 🧪 SENSOR CHECK
    sensor_t * s = esp_camera_sensor_get();
    if (s == NULL) {
      Serial.println("Sensor NOT detected ❌");
    } else {
      Serial.println("Sensor detected ✅");
    }
  }

  // ───────────────── WS EVENTS ─────────────────
  void webSocketEvent(WStype_t type, uint8_t * payload, size_t length) {
    if (type == WStype_CONNECTED) {
      Serial.println("WS Connected ✅");
    } else if (type == WStype_DISCONNECTED) {
      Serial.println("WS Disconnected ❌");
    }
  }

  void setup() {
    Serial.println("SETUP START");
    Serial.begin(115200);
    delay(1000);

    Serial.println("SETUP START");

    // WiFi
    WiFi.begin(ssid, password);
    Serial.print("Connecting WiFi");
    while (WiFi.status() != WL_CONNECTED) {
      delay(500);
      Serial.print(".");
    }
    Serial.println("\nWiFi OK ✅");

    // Camera
    initCamera();

    // WebSocket
    webSocket.begin(host, port, path);
    webSocket.onEvent(webSocketEvent);
    webSocket.setReconnectInterval(2000);
  }

  void loop() {
    webSocket.loop();

    uint32_t now = millis();
    if (now - lastFrame < FRAME_INTERVAL) return;
    lastFrame = now;

    camera_fb_t * fb = esp_camera_fb_get();
    if (!fb) {
      Serial.println("Frame capture failed ❌");
      return;
    }

    if (webSocket.isConnected()) {
      // META
      char meta[128];
      snprintf(meta, sizeof(meta),
        "{\"type\":\"meta\",\"seq\":%lu,\"t_capture_ms\":%lu}",
        seq++, millis());

      webSocket.sendTXT(meta);

      // IMAGE
      webSocket.sendBIN(fb->buf, fb->len);

      Serial.println("Frame sent ✅");
    }

    esp_camera_fb_return(fb);
    delay(5);
    }