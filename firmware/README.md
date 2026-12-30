# Eye camera and head sensor

Use a Seeed XIAO ESP32S3 Sense with its OV2640 camera expansion board, an
MPU6050 breakout, four jumper wires and a USB-C data cable. With power off,
seat the camera board and wire the motion sensor.

| MPU6050 | XIAO |
| --- | --- |
| VCC | 3V3 |
| GND | GND |
| SDA | D4 (GPIO 5) |
| SCL | D5 (GPIO 6) |
| AD0 | GND if not already pulled low (address 0x68) |

## Connect to the computer

1. Put the computer and board on the same trusted network. The board needs
   2.4 GHz Wi-Fi. On Windows run `ipconfig` and find the IPv4 address of the
   active Wi-Fi or Ethernet adapter.
2. Copy `voxen_esp32/config.example.h` to `voxen_esp32/config.h`. Fill in
   the Wi-Fi name, password and computer IPv4 address (no URL prefix).
   Keep this file private. Leave the port at 8000.
3. From the repository root run `python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000`.
   In Windows Defender Firewall with Advanced Security, choose **Inbound Rules >
   New Rule > Port > TCP**, enter **8000**, allow the connection and select
   **Private** only. Name it Voxen. Limit remote addresses to Local subnet
   under the rule's Scope tab.

## Flash over USB

- **PlatformIO** — from `firmware/` run `pio run -t upload`. Use
  `pio device monitor` for logs.
- **Arduino IDE** — install **esp32 by Espressif Systems** in Boards Manager
  and **WebSockets by Markus Sattler** 2.6.1 in Library Manager. Open
  `voxen_esp32/voxen_esp32.ino`, select **XIAO_ESP32S3**, **OPI PSRAM**,
  **USB CDC On Boot > Enabled** and the USB port. Click Upload.

## Check the connection

Steady light means both sockets connected. Slow blinking means connecting.
Fast blinking takes priority when a sensor is unavailable. Check the camera
connector and MPU wiring with power off. Serial Monitor at 115200 names the
failing part. The board retries automatically.

If nothing arrives, check the server console, computer address, firewall
profile and router client isolation. Open `http://localhost:8000/api/health`
on the computer. If directions are wrong, edit `AXES` in the private settings
and flash again. Right should increase x and down should increase y.
