# ESP32-S3 firmware

See the [setup guide](../firmware/README.md) for wiring and flashing and
[architecture](architecture.md) for the WebSocket contract.

## Two FreeRTOS tasks

```mermaid
flowchart LR
    Camera[Camera task on core 1] -->|JPEG pointer| Slot[Queue of length one]
    Slot -->|take newest| Network[Network task on core 0]
    MPU[MPU6050] -->|I2C| Network
    Network -->|motion JSON| Head["/ws/esp32/imu"]
    Network -->|metadata then JPEG| Eye["/ws/esp32/camera"]
```

The camera task (priority 4) owns camera initialization and capture. The
network task (priority 3) owns Wi-Fi, both WebSockets and the motion sensor's
Wire bus. Camera control uses the camera driver's separate SCCB bus.
Arduino's existing loop only displays status on the active-low GPIO 21 LED.
Atomic flags let it keep blinking during a blocking network call.

## Capture and ownership

The driver uses three PSRAM buffers so it can capture while one JPEG waits in
the queue and another is being sent. The queue copies a pointer. The JPEG
stays in the driver's buffer.

1. Get a frame. Count it as outstanding before publishing it.
2. Try a zero-wait receive to claim any queued frame. Return it if successful.
   A peek would leave the network task free to take the same pointer.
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
    Queue -->|network takes frame| Send{Socket ready?}
    Send -->|yes| Write[Send metadata then JPEG]
    Send -->|no| Return
    Write -->|success or failure| Return[fb_return]
    Return --> Driver
```

## Network order

1. Check Wi-Fi and service the motion WebSocket when online.
2. Check the motion deadline even when offline. Wake the MPU6050 at address
   0x68 and select the ±2 g range. Allow one sample interval for startup.
3. Every 40 ms, read six bytes starting at register 0x3B. Decode three signed
   big-endian values, divide by 16384 and apply the signed axis mapping.
   Send `{"x":0.00,"y":0.00,"z":1.00}` as text for a level sensor with Z up.
   Skip missed samples so a delay cannot cause a burst of old readings.
4. Service the camera socket and check motion again because reconnecting
   can take time. Take at most one frame without waiting. Send the driver's
   capture time in milliseconds since boot as `{"t_capture_ms":123}`, then
   one binary JPEG. Skip the JPEG if the metadata write failed.
5. Return the frame even on disconnect or write failure. Update connection
   status and sleep one tick so other work can run.

Motion gets the first opportunity to send. A synchronous WebSocket write
or connection attempt already in progress can delay the next sample.
25 Hz is a target on a healthy link. Reduce picture size or frame rate if
motion lags on a busy network.

## Recovery

| Failure | Response |
| --- | --- |
| Wi-Fi down | Close stale sockets, discard pictures and retry Wi-Fi every ten seconds. Keep checking motion. |
| Server down | Each client's loop retries independently every two seconds. Heartbeats detect silent peers. A failed write closes that socket. |
| Camera missing | Retry initialization every three seconds. Motion runs independently. |
| Capture returns null | Mark the camera unavailable, drain the queue, wait for the sender to release its frame, then deinitialize and retry. |
| MPU missing or short read | Discard the sample, close Wire and retry initialization after two seconds. Keep streaming JPEGs. |

The outstanding count falls only after the driver receives a buffer back.
An empty queue alone cannot establish that the driver is safe to tear down.
The network task might already have removed the pointer and still be using it.

A missing sensor takes priority on the LED (fast blink). Otherwise the LED
blinks slowly until both sockets connect, then stays on.
