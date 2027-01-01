# ESP32-S3 firmware

See the [setup guide](../firmware/README.md) for wiring and flashing and
[architecture](architecture.md) for the WebSocket contract.

## Three FreeRTOS tasks

```mermaid
flowchart LR
    Camera[Camera task on core 1] -->|JPEG pointer| Slot[Queue of length one]
    Slot -->|take newest| Pictures[Picture task on core 0]
    Pictures -->|metadata then JPEG| Eye["/ws/esp32/camera"]
    MPU[MPU6050] -->|I2C| Motion[Motion task on core 0]
    Motion -->|motion JSON| Head["/ws/esp32/imu"]
```

| Task | Priority | Owns |
| --- | --- | --- |
| Camera | 4 | Camera initialization and capture |
| Motion | 3 | The motion sensor's Wire bus and the motion socket |
| Pictures | 2 | The camera socket |

Connecting can block for five seconds and sending for ten when Wi-Fi is weak.
Each socket therefore has its own task, so a stuck picture never holds up
head motion. Camera control uses the camera driver's separate SCCB bus.

Arduino's own loop retries Wi-Fi, prints status and drives the active-low
GPIO 21 LED. Atomic flags tell it what the tasks are doing.

## Capture and ownership

The board ships with an OV2640, OV3660 or OV5640 camera. The driver detects
which one. The sketch turns the OV3660's picture the right way up and lowers
the OV5640's output strength, which keeps it cooler.

The driver uses three PSRAM buffers so it can capture while one JPEG waits in
the queue and another is being sent. The queue copies a pointer. The JPEG
stays in the driver's buffer.

1. Get a frame. Count it as outstanding before publishing it.
2. Try a zero-wait receive to claim any queued frame. Return it if successful.
   A peek would leave the picture task free to take the same pointer.
3. Publish the new pointer with `xQueueOverwrite`. Only the camera writes,
   so the slot is empty at this point.
4. Sleep for the rest of the capture interval (100 ms by default), or yield
   if capture already took that long. The driver keeps recent frames.

Either task can claim a queued frame. Only the successful receiver returns
it. A slow connection therefore costs pictures without building a backlog.

```mermaid
flowchart TD
    Driver -->|fb_get| Capture
    Capture --> Queue
    Queue -->|camera takes stale frame| Return
    Queue -->|picture task takes frame| Send{Socket ready?}
    Send -->|yes| Write[Send metadata then JPEG]
    Send -->|no| Return
    Write -->|success or failure| Return[fb_return]
    Return --> Driver
```

## What each network task does

Both repeat every millisecond: keep the socket connected, send what is due.

**Motion.** Wake the MPU6050 at address 0x68 and select the ±2 g range. Allow
one sample interval for startup. Then every 40 ms read six bytes starting at
register 0x3B, decode three signed big-endian values, divide by 16384 and
apply the signed axis mapping. Send `{"x":0.00,"y":0.00,"z":1.00}` as text for
a level sensor with Z up. A delay on the board skips samples. Readings already
handed to the network arrive together after it stalls.

**Pictures.** Take at most one frame without waiting. Send the driver's
capture time in milliseconds since boot as `{"t_capture_ms":123}`, then one
binary JPEG. Skip the JPEG if the metadata write failed. Return the frame
even on disconnect or write failure.

25 Hz is a target on a healthy link. Both sockets share one radio, so reduce
picture size or frame rate if motion lags on a busy network.

## Recovery

| Failure | Response |
| --- | --- |
| Wi-Fi down | Close stale sockets, discard pictures and retry Wi-Fi every ten seconds. Keep checking motion. |
| Server down | Each socket tries again two seconds after its last attempt failed. An attempt can take five seconds if the computer does not answer. Heartbeats detect silent peers. A failed write drops that socket at once, without the library's closing message, which could wait another ten seconds. |
| Camera missing | Retry initialization every three seconds. Motion runs independently. |
| Capture returns null | Mark the camera unavailable, drain the queue, wait for the sender to release its frame, then deinitialize and retry. |
| Motion read fails | Discard the sample, close Wire and wake the sensor again 40 ms later. Six zero bytes also count as a failed read: after a short power loss the sensor sleeps and answers with zeros. |
| Motion sensor missing | Retry initialization five times a second. Keep streaming JPEGs. |

The outstanding count falls only after the driver receives a buffer back.
An empty queue alone cannot establish that the driver is safe to tear down.
The picture task might already have removed the pointer and still be using it.

A missing sensor takes priority on the LED (fast blink). Otherwise the LED
blinks slowly until both sockets connect, then stays on.
