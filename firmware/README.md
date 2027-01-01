# Eye camera and head sensor

Use a Seeed XIAO ESP32S3 Sense with its camera expansion board (OV2640, or
the newer OV3660 or OV5640), an MPU6050 breakout, four jumper wires and a
USB-C data cable.

> **It gets hot.** Seeed, who make the board, [warn of burns](https://wiki.seeedstudio.com/xiao_esp32s3_camera_usage/)
> when the camera runs for a long time and report more than 70 °C on the
> OV5640. Never let the board or the camera touch skin. Leave air around them,
> add a heat sink, and check the temperature after an hour of use before
> anyone wears it. This matters most for someone who cannot take it off.

With power off, seat the camera board and press the included Wi-Fi antenna
onto its connector. Without the antenna the connection is weak. Solder the
pins, then wire the motion sensor. Pins that are only pushed in lose contact.

![3V3 to VCC, GND to GND, D4 to SDA, D5 to SCL](wiring.svg)

| MPU6050 | XIAO |
| --- | --- |
| VCC | 3V3 |
| GND | GND |
| SDA | D4 (GPIO 5) |
| SCL | D5 (GPIO 6) |
| AD0 | GND if not already pulled low (address 0x68) |

## Connect to the computer

1. Put the computer and board on the same trusted network. The board needs
   2.4 GHz Wi-Fi. On Windows set this network to **Private** in **Settings >
   Network & internet**. Then run `ipconfig` and find the IPv4 address of the
   active Wi-Fi or Ethernet adapter.
2. Copy `voxen_esp32/voxen_config.example.h` to `voxen_esp32/voxen_config.h`.
   Fill in the Wi-Fi name, password and computer IPv4 address (no URL prefix).
   Keep this file private. Leave the port at 8000.
3. Start Voxen with `python start.py` from the main folder. If Windows asks
   whether Python may use the network, allow it for private networks only.
   If it does not ask, open Windows Defender Firewall with Advanced Security,
   choose **Inbound Rules > New Rule > Port > TCP**, enter **8000**, allow the
   connection and select **Private** only. Name it Voxen. Limit remote
   addresses to Local subnet under the rule's Scope tab.

## Flash over USB

- **PlatformIO** — install it with `pip install platformio`. From `firmware/`
  run `pio run -t upload`. Use `pio device monitor` for logs.
- **Arduino IDE** — in **File > Preferences** add
  `https://espressif.github.io/arduino-esp32/package_esp32_index.json` to the
  additional boards manager URLs. Install **esp32 by Espressif Systems**
  2.0.17 in Boards Manager and **WebSockets by Markus Sattler** 2.6.1 in
  Library Manager. Open `voxen_esp32/voxen_esp32.ino`. In the **Tools** menu
  select the board **XIAO_ESP32S3**, **PSRAM > OPI PSRAM**,
  **USB CDC On Boot > Enabled** and the USB port. Click Upload.

No USB port? Hold the board's BOOT button while you plug in the cable.

## Check the connection

Steady light means both sockets connected. Slow blinking means connecting.
Fast blinking takes priority when a sensor is unavailable. Check the camera
connector and MPU wiring with power off. Serial Monitor at 115200 names the
failing part. The board retries automatically.

If nothing arrives, check the server console, computer address, firewall
profile and router client isolation. Open `http://localhost:8000/api/health`
on the computer. If directions are wrong, edit `AXES` in the private settings
and flash again. Right should increase x and down should increase y.
