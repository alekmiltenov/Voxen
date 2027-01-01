#include <cassert>
#include <cstring>
#include "voxen_esp32/motion.h"

int main() {
  char json[64];
  const uint8_t bytes[] = {0x20, 0, 0xf0, 0, 0x40, 0};
  motionJson(json, bytes, {1, 2, 3});
  assert(!strcmp(json, R"({"x":0.50,"y":-0.25,"z":1.00})"));
  motionJson(json, bytes, {-2, 1, -3});
  assert(!strcmp(json, R"({"x":0.25,"y":0.50,"z":-1.00})"));
}
