#pragma once

constexpr char WIFI_NAME[] = "YOUR_WIFI_NAME";
constexpr char WIFI_PASSWORD[] = "YOUR_WIFI_PASSWORD";
constexpr char SERVER[] = "YOUR_COMPUTER_IP";
constexpr uint16_t PORT = 8000;

constexpr int MPU_SDA = 5;
constexpr int MPU_SCL = 6;
// Choose each sensor axis once (1=X, 2=Y, 3=Z). Negate to reverse.
// Output order is right, down, then Z. Example for a rotated board: {2, -1, 3}.
constexpr int AXES[] = {1, 2, 3};

constexpr int CAMERA_FPS = 10;
constexpr framesize_t PICTURE_SIZE = FRAMESIZE_QCIF;
