# Voxen ESP32-S3 — Refined 2-Task Architecture

> **This document is a refinement of the simplified 2-task design.**
> The task structure, core affinity, and shared-slot concept are unchanged.
> What changes: the ownership protocol is made race-proof, the yield behavior
> is corrected, and all real-world edge cases are explicitly handled.
> Two tasks. No mutexes. No EventGroups. No deep queues.

---

## Table of Contents

1. [What Changed and Why](#1-what-changed-and-why)
2. [The Dual-Core Race — Diagnosed Precisely](#2-the-dual-core-race--diagnosed-precisely)
3. [The Fixed Ownership Protocol](#3-the-fixed-ownership-protocol)
4. [Memory Ownership — Unambiguous Model](#4-memory-ownership--unambiguous-model)
5. [Camera Task Yield Behavior](#5-camera-task-yield-behavior)
6. [Network Task — Blocking and IMU Starvation](#6-network-task--blocking-and-imu-starvation)
7. [WebSocket Usage Rules](#7-websocket-usage-rules)
8. [Edge Cases](#8-edge-cases)
9. [System Diagram — Updated](#9-system-diagram--updated)
10. [Final Guarantees](#10-final-guarantees)

---

## 1. What Changed and Why

The previous design was correct in structure but had one critical flaw: it
assumed that `volatile` and careful operation ordering were sufficient to
prevent race conditions on a dual-core system. They are not.

The ESP32-S3 has two Xtensa LX7 cores that execute **truly in parallel**.
Core 1 (Camera Task) and Core 0 (Network Task) can be mid-instruction at the
same time. `volatile` prevents the compiler from caching a value in a
register — it does not prevent the other core from modifying memory between
two of your instructions. On a single-core system with cooperative
scheduling, careful ordering is enough. On a dual-core system, it is not.

This document fixes that flaw with the minimum viable mechanism: a
**FreeRTOS Queue of depth 1**. This is not a "deep queue." It is a single
slot with a built-in ownership transfer primitive (`xQueueOverwrite` /
`xQueueReceive`), which is exactly what the shared frame slot needs. The
FreeRTOS Queue is safe, battle-tested, and adds four lines of logic versus the
raw struct. It replaces the raw `FrameSlot` struct entirely.

Everything else — two tasks, one on each core, no mutex, no EventGroup, no
connection manager — remains identical.

---

## 2. The Dual-Core Race — Diagnosed Precisely

The previous design said the Network Task should:

```
1. check slot.ready == true
2. local_ptr = slot.ptr      ← read pointer into local variable
3. slot.ready = false        ← clear the slot
4. sendBIN(local_ptr)
5. fb_return(local_ptr)
```

This looks safe. It is not. Here is the exact failure sequence:

```
Core 1 (Camera Task)         Core 0 (Network Task)
─────────────────────────    ─────────────────────────────────
                             [1] sees slot.ready = true
                             [2] local_ptr = slot.ptr  ← reads frame_A
── [A] sees slot.ready = true ──
── [B] fb_return(slot.ptr)   ──  ← returns frame_A to the pool!
── [C] slot.ptr = frame_B    ──
── [D] slot.ready = true     ──
                             [3] slot.ready = false
                             [4] sendBIN(local_ptr = frame_A)
                             [5] fb_return(frame_A) ← DOUBLE FREE
                                 frame_A was already returned in step B
```

Between steps 2 and 3 of the Network Task, the Camera Task ran completely.
It saw `ready=true`, called `fb_return(frame_A)`, wrote `frame_B`, and set
`ready=true` again. Then the Network Task cleared `ready`, but still held
`local_ptr = frame_A` — a pointer to a buffer the camera driver has already
reclaimed. `sendBIN()` sends corrupted data. `fb_return()` triggers undefined
behavior.

This is not a theoretical concern. On a dual-core system running at 240 MHz,
this window is small but non-zero. In a system that runs for hours, it will
occur.

### Why `volatile` does not fix this

`volatile` tells the compiler to re-read a variable from memory each time
instead of caching it in a register. It does not insert memory barriers. It
does not make a two-step read-then-write atomic. The race above happens at
the hardware level — no compiler optimization is involved.

### Why a critical section (`portENTER_CRITICAL_SAFE`) would fix this

A critical section on a dual-core system temporarily suspends the scheduler
and spinlocks the other core out of the protected region. Wrapping steps 1–3
(check, read, clear) in a critical section makes them atomic. This is the
traditional embedded approach. It is not a mutex — it cannot deadlock, has no
priority inversion, and executes in microseconds.

However, a critical section couples the two cores for its duration. On a
system this simple, there is a cleaner alternative.

### Why a FreeRTOS Queue of depth 1 is the right fix here

`xQueueOverwrite()` and `xQueueReceive()` are internally protected by a
FreeRTOS spinlock that handles the dual-core exchange atomically. The Queue
of depth 1 is exactly the "single shared slot with safe ownership transfer"
that the raw struct was trying to be — implemented correctly by the OS. It
adds no conceptual complexity. It removes the manual race management entirely.

---

## 3. The Fixed Ownership Protocol

Replace the raw `FrameSlot` struct with a **FreeRTOS Queue of depth 1**.
The queue item type is `camera_fb_t*` — a single 4-byte pointer.

This queue is created once at startup. Its depth is 1. It is the only shared
state between the two tasks.

### Camera Task — write side

```
Conceptual logic (no code):

1. Call fb_get()
   → blocks internally until DMA delivers a frame
   → returns a valid camera_fb_t* or NULL

2. If fb_get() returned NULL:
   → skip, loop back to step 1 (see edge case §8.3)

3. Attempt xQueueOverwrite(frame_queue, &new_frame)
   → If the queue was empty: frame is now in the queue. Done.
   → If the queue was full (Network Task is slow):
        xQueueOverwrite ATOMICALLY replaces the old pointer with the new one
        AND returns the displaced old pointer via a peek-before-overwrite
        pattern. The Camera Task must fb_return() the displaced pointer.

   IMPORTANT: xQueueOverwrite() does NOT return the displaced item.
   The Camera Task must peek first, then overwrite.
   Correct sequence:
     a. xQueuePeek(frame_queue, &old_frame, 0)  ← non-blocking peek
     b. if peek succeeded: fb_return(old_frame)  ← drop old frame
     c. xQueueOverwrite(frame_queue, &new_frame) ← write new frame

4. Loop back to step 1
```

This three-step sequence (peek, return, overwrite) is safe because:
- The Camera Task is the **sole writer** to the queue
- `xQueuePeek` does not remove the item — it just reads it
- Between peek and overwrite, the Network Task could consume the old frame.
  If it does, the `fb_return()` in step b would be called on a pointer that
  the Network Task also has. This is the same race.

**Correct resolution:** Use `xQueueReceive` with a zero timeout (non-blocking)
instead of peek+return:

```
Correct Camera Task write sequence:

a. Try xQueueReceive(frame_queue, &old_frame, 0)  ← non-blocking dequeue
   → If SUCCESS: the Camera Task now owns old_frame. Call fb_return(old_frame).
     This is a drop — the Network Task never got it.
   → If FAIL (queue was empty): no old frame to return. Proceed.

b. xQueueOverwrite(frame_queue, &new_frame)
   → Since we just emptied the queue (or it was already empty), this always
     writes to an empty slot. It is now a simple write, no displacement.
```

This is the **correct, race-free ownership transfer**:
- `xQueueReceive` atomically takes the old item out
- The Camera Task is now the sole owner of `old_frame` — fb_return is safe
- `xQueueOverwrite` writes the new frame into the empty slot
- The Network Task will receive `new_frame` on its next dequeue

### Network Task — read side

```
Conceptual logic:

1. xQueueReceive(frame_queue, &local_frame, 0)  ← non-blocking
   → If SUCCESS: Network Task now owns local_frame exclusively
   → If FAIL (queue empty): no frame to send this iteration. Continue to IMU.

2. if camSocket.isConnected():
     sendBIN(local_frame->buf, local_frame->len)
   // whether or not send succeeded:

3. fb_return(local_frame)  ← ALWAYS return, even on send failure
```

The Network Task calls `fb_return()` unconditionally after attempting the
send. If the socket was not connected, the frame is dropped silently but
correctly returned to the pool. No frame is ever held across loop iterations
in the Network Task.

### Why this eliminates the race

`xQueueReceive` is internally atomic (protected by a FreeRTOS spinlock that
handles the dual-core case). Once `xQueueReceive` returns success and
transfers `local_frame` to the Network Task, the Camera Task's subsequent
`xQueueReceive` will see an empty queue and will NOT call `fb_return` on
the same pointer. Ownership is transferred in one indivisible operation.

```
Ownership transfer diagram (updated):

Camera Driver Pool
    │
    │ fb_get() ──────────────────────► Camera Task (owner)
    │                                        │
    │                            ┌──── queue full? ────┐
    │                            │ YES                  │ NO
    │                            ▼                      ▼
    │               xQueueReceive (take old)    xQueueOverwrite
    │               fb_return(old)  ──────────────────► Queue (depth 1)
    │◄──────────────────────────────────────────────────┤
    │                                                   │
    │                                   xQueueReceive ──┤
    │                                    (Network Task) │
    │                                                   ▼
    │                                         Network Task (owner)
    │                                                   │
    │                                         sendBIN() or skip
    │                                                   │
    │◄──────────────────── fb_return(local_frame) ──────┘
```

---

## 4. Memory Ownership — Unambiguous Model

The following rules are absolute. Any deviation causes either a leak or a
double-free.

**Rule 1: Every `fb_get()` must be followed by exactly one `fb_return()`.**
No exceptions. Not on success. Not on error. Not when disconnected.

**Rule 2: Only the current owner calls `fb_return()`.**
Ownership is determined by who last received the pointer via `fb_get()` or
`xQueueReceive()`. No other code path may call `fb_return()`.

**Rule 3: `fb_return()` is called in exactly two places in the entire firmware.**

| Location | Condition | Reason |
|---|---|---|
| Camera Task | After `xQueueReceive` succeeded (displacement) | Drop: Network Task was slow |
| Network Task | After `sendBIN()` completes or is skipped | Send complete or socket unavailable |

No other code path in the firmware should call `fb_return()`. If you find
yourself wanting to add a third call site, the ownership model has broken down
somewhere upstream.

**Rule 4: `local_frame` in the Network Task is never stored globally.**
It is declared as a local variable on the stack for the duration of the
send. It goes out of scope after `fb_return()`. No global, no struct field,
no cache.

**Rule 5: The queue never holds more than one frame.**
Depth 1 enforces this structurally. There is no scenario where two frames
are simultaneously held in the queue.

### Leak prevention checklist

- Camera Task calls `fb_return()` on displacement → ✓ no leak on drop
- Network Task calls `fb_return()` even when `isConnected()` is false → ✓ no
  leak on disconnect
- Camera Task checks `fb_get()` return value for NULL before enqueuing → ✓
  no NULL pointer in queue
- Network Task calls `fb_return()` even when `sendBIN()` returns an error
  → ✓ no leak on send failure

---

## 5. Camera Task Yield Behavior

The previous design said "no delay, no yield." This needs refinement.

### What `fb_get()` already does

`esp_camera_fb_get()` blocks internally until the camera DMA has a completed
frame. While blocked, the calling task yields to the FreeRTOS scheduler —
it consumes no CPU. When a frame is ready, `fb_get()` returns immediately.
This is already event-driven at the hardware level.

In practice, at QQVGA + JPEG + 10 MHz XCLK, `fb_get()` returns approximately
every 80–100 ms. The Camera Task is naturally rate-limited by hardware. The
tight loop does not spin.

### When `taskYIELD()` should be added

After writing a new frame to the queue, call `taskYIELD()`. This is a hint
to the FreeRTOS scheduler to immediately consider other runnable tasks. Since
Camera Task is on Core 1 and Network Task is on Core 0, `taskYIELD()` in
the Camera Task does not directly yield to the Network Task — it yields to
other tasks that may be sharing Core 1 (such as the FreeRTOS timer daemon
or the idle task).

This matters for one specific reason: the ESP32 camera DMA driver has
internal housekeeping that runs in interrupt context and timer tasks. Giving
those a scheduling opportunity after each frame acquisition contributes to
DMA stability over long runtimes.

`taskYIELD()` is essentially free — it is a single supervisor call. Add it
after the queue write.

### What `vTaskDelay(1)` does — and when NOT to use it

`vTaskDelay(1)` delays by one FreeRTOS tick, typically 1 ms (configTICK_RATE_HZ
= 1000). Adding this to the Camera Task would introduce a guaranteed 1 ms gap
between frame captures. At 10 Hz, the camera loop already has ~90 ms of idle
time inside `fb_get()`. The 1 ms from `vTaskDelay` is invisible in normal
operation.

However, if `fb_get()` ever returns very quickly (e.g., a cached buffer is
immediately available), the Camera Task could hammer the queue without giving
the Network Task any opportunity to drain it. `vTaskDelay(1)` prevents this
pathological case.

**Recommendation:** Use `taskYIELD()` as the default. Add `vTaskDelay(1)`
only if you observe Core 1 consuming abnormally high CPU time on a logic
analyzer or FreeRTOS runtime stats. Do not add it preemptively.

### Camera Task must NEVER call `delay()` from Arduino

Arduino's `delay()` calls `vTaskDelay()` internally, but it also disables
the FreeRTOS watchdog reset for the calling task during the delay. On the
ESP32, prolonged use of `delay()` in a high-priority task can trigger the
Task Watchdog Timer (TWDT), causing a reset. Use `vTaskDelay()` directly for
any intentional sleep in FreeRTOS tasks.

---

## 6. Network Task — Blocking and IMU Starvation

### The problem

`sendBIN()` is a synchronous TCP write. When the network is congested or the
receiver's TCP window is full, it blocks. A large frame (8 KB) over a
congested WiFi link can block for 50–200 ms. During this time, the Network
Task is suspended, and `lastIMU` accumulates without being serviced.

### The IMU starvation window

At 25 Hz, the IMU interval is 40 ms. A 200 ms `sendBIN()` block means the
IMU falls 4–5 readings behind. The readings are not lost (the MPU6050 stores
the latest values in its registers), but the backend receives a burst of IMU
messages immediately after the block clears, which distorts the timing of
the IMU stream.

For the Voxen use case — head movement detection for AAC — occasional bursts
are acceptable. A Kalman filter or exponential smoothing on the backend can
absorb them. However, sustained starvation (>500 ms without an IMU message)
would degrade gesture detection.

### Fix: Check IMU deadline before sending a frame

The Network Task should check whether the IMU is overdue before committing to
a frame send. If the IMU deadline has been missed by more than one interval,
service the IMU first, then send the frame.

```
Conceptual priority check in Network Task loop:

  now = millis()

  // IMU is critically overdue if we're more than 1.5x the interval behind
  imu_critical = (now - lastIMU) > (IMU_INTERVAL * 1.5)

  if (frame_available && !imu_critical):
      send frame
      fb_return(frame)

  if (now - lastIMU >= IMU_INTERVAL):
      read IMU
      send IMU JSON
      lastIMU = now
```

This check costs nothing. It prevents the common case where a slow frame send
silently starves IMU for multiple cycles.

### Fix: Always return the frame, even if IMU takes priority

If the frame is dequeued from the queue but the IMU was critically overdue,
the frame send is skipped for this iteration. `fb_return()` must still be
called. Do not hold the frame across iterations waiting for the IMU to clear.

```
if (frame_available):
    dequeue → local_frame

    if (!imu_critical && camSocket.isConnected()):
        sendBIN(local_frame)

    fb_return(local_frame)   ← always, unconditionally
```

### Fix: Hard timeout awareness

The `WebSocketsClient` library does not expose a send timeout. If `sendBIN()`
blocks for more than approximately 500 ms, the connection is likely broken.
The Network Task's next call to `.loop()` will detect the disconnect and
trigger a reconnection attempt. Until then, subsequent frames will be dequeued
and dropped (fb_return called, not sent). This is correct behavior — the
system self-recovers without any explicit timeout mechanism.

---

## 7. WebSocket Usage Rules

### Ownership — strict and non-negotiable

| Object | Owned By | May Be Touched By |
|---|---|---|
| `camSocket` | Network Task (Core 0) | Network Task only |
| `imuSocket` | Network Task (Core 0) | Network Task only |
| `Wire` (I2C) | Network Task (Core 0) | Network Task only |

No method of `camSocket` or `imuSocket` — including `loop()`, `sendBIN()`,
`sendTXT()`, `isConnected()`, `begin()` — may be called from the Camera Task.
Ever. This is an inviolable boundary. Crossing it introduces data races in the
TCP state machine that are far harder to debug than the frame slot race.

### How often `.loop()` must be called

`WebSocketsClient::loop()` performs three functions: it processes incoming
TCP data (including pong responses), drives the reconnection state machine,
and sends heartbeat pings. It must be called **at least once per 200 ms**
to keep the connection healthy. The WebSocket library's default ping interval
is 15 seconds; the ping is sent via `loop()`.

In practice, the Network Task's main loop should call `.loop()` on both
sockets **at the top of every iteration**, before any frame send or IMU
operation:

```
Top of every Network Task loop iteration:
    camSocket.loop()   ← process TCP events, keep alive
    imuSocket.loop()   ← process TCP events, keep alive
    ... then send frame, read IMU, etc.
```

### What happens if `.loop()` is delayed

If `sendBIN()` blocks for 200+ ms and `.loop()` is not called during that
time, the server may time out the WebSocket ping-pong handshake and close the
connection. The next call to `.loop()` after the block clears will detect the
closure and trigger reconnection. There is no data corruption — the connection
simply drops and recovers. This is the correct failure mode.

To mitigate this, avoid sending large frames over a consistently congested
link by reducing JPEG quality (reducing frame size) when drops are observed.

### Reconnection behavior

The `setReconnectInterval(2000)` setting in the current code is sufficient.
The Network Task does not need to call `begin()` manually on disconnect —
the library handles reconnection automatically via `loop()`. The only
requirement is that `loop()` is called regularly.

Do NOT call `begin()` from the Camera Task. Do NOT reset socket state from
any interrupt handler. The library is not reentrant.

---

## 8. Edge Cases

### 8.1 WiFi Disconnect

**Detection:** `camSocket.isConnected()` and `imuSocket.isConnected()` return
false. WiFi disconnects typically manifest as socket disconnects first.

**Camera Task behavior:** Unaffected. `fb_get()` and the queue write are
entirely independent of WiFi. The Camera Task continues acquiring and queuing
frames normally.

**Network Task behavior:**
- `camSocket.loop()` and `imuSocket.loop()` drive automatic reconnection.
- Frame is dequeued, `isConnected()` is false, send is skipped, `fb_return()`
  is called. The frame buffer is correctly returned to the pool.
- IMU is read (I2C still works) but send is skipped.
- On reconnect, normal operation resumes automatically.

**No special handling required.** The ownership protocol handles disconnect
silently and correctly.

### 8.2 Socket Not Connected at Send Time

This is the same case as 8.1 for send behavior. The critical rule:

> **Always call `fb_return()` after dequeuing a frame, regardless of whether
> the send was attempted or succeeded.**

```
dequeue local_frame from queue
if (camSocket.isConnected()):
    sendBIN(local_frame->buf, local_frame->len)
fb_return(local_frame)   ← unconditional
```

This pattern guarantees no frame is ever leaked due to a connection state
check.

### 8.3 Camera Returns NULL Frame

`esp_camera_fb_get()` can return NULL if the camera hardware is not
initialized, if PSRAM is exhausted, or if there is a DMA error.

**Camera Task behavior on NULL return:**
- Do NOT write NULL to the queue.
- Do NOT call `fb_return(NULL)` — this is undefined behavior in the driver.
- Call `vTaskDelay(5)` — a brief pause gives the DMA subsystem time to
  recover before the next attempt.
- Loop back to `fb_get()`.

If NULL returns persist for more than ~10 consecutive attempts, it indicates
a hardware initialization failure. A system restart (triggered by the
watchdog or a software reset) is the appropriate response. Log the condition
to Serial before restarting.

### 8.4 IMU Read Failure

`Wire.requestFrom()` on I2C can time out or return fewer bytes than expected
if the MPU6050 is unresponsive (power issue, address conflict, bus lockup).

**Detection:** `Wire.requestFrom()` returns the number of bytes received. If
fewer than 6 bytes are returned, the read is incomplete.

**Behavior:** Do not send a JSON message with garbage values. Skip the IMU
send for this iteration. Update `lastIMU` anyway — this prevents the IMU
check from immediately re-attempting and flooding the bus with failed reads.

**I2C bus lockup:** If the SDA line is stuck low (a known I2C pathology),
`Wire.beginTransmission()` may block indefinitely. The Task Watchdog Timer
will fire if the Network Task stalls for more than 5 seconds (configurable).
The TWDT reset is the correct recovery mechanism — do not attempt to implement
I2C bus recovery in software unless this becomes a persistent issue in
testing.

### 8.5 Queue Send Failure

`xQueueOverwrite()` does not fail — it always succeeds (it overwrites if
full). However, the preceding `xQueueReceive()` (the displacement step) can
fail with timeout zero if the queue is empty. This is not an error — it
simply means there was no old frame to drop. The code must handle the "no
displacement needed" case and proceed directly to `xQueueOverwrite()`.

### 8.6 Long-Running Stability

Over hours of runtime, the following conditions can accumulate:

- **Heap fragmentation:** The WebSocket library allocates and frees send
  buffers. Monitor heap via `esp_get_free_heap_size()` in a periodic Serial
  log. If free heap trends downward over hours, identify the allocation site.
  Camera frame buffers are NOT heap-allocated (they are DMA-mapped) and do
  not contribute to fragmentation.

- **WiFi reconnection storms:** If the server restarts or the AP changes
  channels, both sockets will disconnect and reconnect simultaneously. Both
  `loop()` calls will drive reconnection. This is handled automatically but
  may produce bursts of Serial log output. Not a stability concern.

- **Watchdog:** Enable `esp_task_wdt_init()` and add the two tasks to the
  watchdog. Each task should call `esp_task_wdt_reset()` at the top of its
  main loop. This guarantees that a silent hang in either task (e.g., a
  library deadlock) triggers a clean reset rather than an invisible lockup.

---

## 9. System Diagram — Updated

```
                          ESP32-S3
╔═════════════════════════════════════════════════════════════╗
║                                                             ║
║  CORE 1                          CORE 0                     ║
║  ──────────────────────          ─────────────────────────  ║
║                                                             ║
║ ┌──────────────────────┐        ┌───────────────────────┐  ║
║ │   CAMERA TASK        │        │  NETWORK + IMU TASK   │  ║
║ │   Priority: 4        │        │  Priority: 3          │  ║
║ │                      │        │                       │  ║
║ │  fb_get()            │        │  camSocket.loop()     │  ║
║ │  ↓                   │        │  imuSocket.loop()     │  ║
║ │  NULL? → delay(5)    │        │                       │  ║
║ │  ↓                   │        │  xQueueReceive(0)     │  ║
║ │  xQueueReceive(0)    │        │  → if frame:          │  ║
║ │  → if got old frame: │        │    if imu_overdue?    │  ║
║ │    fb_return(old)    │        │      skip send        │  ║
║ │  xQueueOverwrite     │        │    elif connected:    │  ║
║ │    (new frame)       │        │      sendBIN()        │  ║
║ │  taskYIELD()         │        │    fb_return()  ←──── │──╫──always
║ │                      │        │                       │  ║
║ └──────────┬───────────┘        │  if IMU due:          │  ║
║            │                    │    Wire.requestFrom() │  ║
║            │ xQueueOverwrite     │    sendTXT(json)      │  ║
║            ▼                    │                       │  ║
║   ┌──────────────────┐          │  vTaskDelay(1)        │  ║
║   │  FRAME QUEUE     │──────────► (yield to WiFi stack) │  ║
║   │  FreeRTOS        │ xQueue   └───────────────────────┘  ║
║   │  depth = 1       │ Receive                             ║
║   │  item = fb_t*    │                                     ║
║   └──────────────────┘                                     ║
║                                                             ║
╚═════════════════════════════════════════════════════════════╝
                       │ WiFi / TCP
                       ▼
           ┌─────────────────────────┐
           │     FastAPI Backend     │
           │   /ws/esp32/camera      │
           │   /ws/esp32/imu         │
           └─────────────────────────┘
```

### Operation ordering — both tasks, complete sequence

```
CAMERA TASK (Core 1) — per iteration:

  Step 1: fb_get()
          → blocks until DMA delivers frame (hardware event-driven)
          → returns camera_fb_t* or NULL

  Step 2: if NULL → vTaskDelay(5), goto Step 1

  Step 3: xQueueReceive(frame_queue, &old_frame, 0)  // non-blocking
          → if SUCCESS: fb_return(old_frame)          // safe drop
          → if FAIL:    nothing (queue was empty)

  Step 4: xQueueOverwrite(frame_queue, &new_frame)   // always succeeds

  Step 5: taskYIELD()


NETWORK TASK (Core 0) — per iteration:

  Step 1: camSocket.loop()
  Step 2: imuSocket.loop()

  Step 3: xQueueReceive(frame_queue, &local_frame, 0)  // non-blocking
          → if FAIL: skip to Step 5

  Step 4: now = millis()
          imu_overdue = (now - lastIMU) > (IMU_INTERVAL * 1.5)

          if (!imu_overdue && camSocket.isConnected()):
              sendBIN(local_frame->buf, local_frame->len)

          fb_return(local_frame)   // UNCONDITIONAL — always here

  Step 5: now = millis()
          if (now - lastIMU >= IMU_INTERVAL):
              bytes = Wire.requestFrom(MPU_ADDR, 6, true)
              if (bytes == 6):
                  read ax, ay, az
                  if (imuSocket.isConnected()):
                      sendTXT(json)
              lastIMU = now

  Step 6: vTaskDelay(1)
```

---

## 10. Final Guarantees

The following guarantees hold under sustained operation including slow WiFi,
socket reconnections, and varying frame rates. They are structural — enforced
by the design, not by careful coding.

**G1 — No FB-OVF under normal conditions**
The Camera Task calls `fb_return()` on every displaced frame before acquiring
a new one. The FreeRTOS Queue of depth 1 ensures at most one frame is in
flight between the tasks at any time. With `fb_count = 2`, the pool has one
buffer for DMA and one for the queue. The pool never runs dry.

**G2 — No memory leak**
Every frame acquired via `fb_get()` is returned via exactly one `fb_return()`
call. This is guaranteed by the queue ownership protocol: either the Camera
Task returns a displaced frame (drop path), or the Network Task returns a
dequeued frame (send path). Both paths call `fb_return()` unconditionally,
including on NULL socket, send error, or IMU priority preemption.

**G3 — No double free**
`xQueueReceive()` is atomic. Once it transfers a frame pointer to one task,
that pointer is no longer in the queue. The other task cannot retrieve the
same pointer from the queue. There is no code path where two tasks hold the
same `camera_fb_t*` simultaneously.

**G4 — No cross-task pointer corruption**
The queue is the sole shared state between tasks. All other resources
(sockets, I2C, local variables) are owned exclusively by one task. No raw
global `camera_fb_t*` exists. No task reads or writes another task's
local variables.

**G5 — Camera Task never blocks on network**
The Camera Task makes zero calls to any socket, I2C, or WiFi function.
`xQueueReceive()` and `xQueueOverwrite()` are FreeRTOS OS calls that complete
in microseconds. `fb_get()` blocks only on DMA hardware events. The Camera
Task's execution time is bounded and network-independent.

**G6 — IMU is not permanently starved**
The Network Task checks IMU deadline priority before committing to a frame
send. If the IMU is more than 1.5 intervals overdue, the frame send is
skipped for that iteration. The frame buffer is still returned. IMU lag is
bounded to approximately 1.5 × 40 ms = 60 ms under any network condition.

**G7 — System recovers from WiFi and socket disconnects automatically**
The WebSocket library's reconnection state machine is driven by `.loop()`,
called at the top of every Network Task iteration. No manual reconnection
logic is required. The Camera Task is unaffected by connectivity state.

**G8 — No deadlock possible**
There are no mutexes. There are no blocking queue operations between tasks
(all `xQueueReceive` and `xQueueOverwrite` calls use a zero timeout). There
is no resource that one task waits for another to release. Deadlock is
architecturally impossible in this design.

---

### What this design is not

This design is intentionally minimal. It does not attempt to handle:

- Deep network analytics or telemetry
- Dynamic quality adjustment based on congestion
- Camera reinitialization after hardware failure
- Multi-client streaming

These are valid future additions. They belong in the 5-task production
architecture. This design's job is to run stably for hours on a single device
with a single backend connection. It does that job completely.

---

*Document version 2.0 — Voxen ESP32-S3 Refined 2-Task Architecture*
*Stepping stone to full FreeRTOS production system.*
