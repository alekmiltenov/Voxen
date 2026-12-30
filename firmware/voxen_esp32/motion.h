#pragma once
#include <stdint.h>
#include <stdio.h>

inline void motionJson(char (&json)[64], const uint8_t bytes[6], const int (&axes)[3]) {
  float g[3];
  for (int i = 0; i < 3; ++i) {
    int axis = axes[i];
    int offset = 2 * ((axis < 0 ? -axis : axis) - 1);
    int16_t raw = (bytes[offset] << 8) | bytes[offset + 1];
    g[i] = raw / (axis < 0 ? -16384.0f : 16384.0f);
  }
  snprintf(json, sizeof(json), "{\"x\":%.2f,\"y\":%.2f,\"z\":%.2f}", g[0], g[1], g[2]);
}
