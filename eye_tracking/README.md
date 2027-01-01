# The gaze model

A small network looks at one picture from the eye camera and says where the eye points: left, right, up, down or center.

## Calibrate first

![The guide: “Look at the middle”, with a point to look at](../docs/images/eye-calibration.png)

Open Settings, Calibration and choose Calibrate eye camera. Follow the spoken directions for about 20 seconds.
Then practise each direction and close your eyes. Try the controls and choose Yes, keep it within 30 seconds.
Keep the same headset connected until you confirm. Each step needs ten pictures. If too few arrive, check
the connection and choose Try again. Stopping or leaving the guide keeps the old calibration.
You can remove it on the same page. Removal is immediate unless the eye camera uses that calibration to control the app.
In that case you can try the controls for 30 seconds before deciding.

Repeat when you put the headset back on or train a new model. Only the numbers from the pictures stay on this
computer, in `data/calibration.json`. If practice still fails after checking the picture and adjusting the headset,
train with your own recordings. The supplied model learned from one person.

On five days the model had never seen, using ten pictures per direction changed the share of correct answers
from 32% to 37%, 42% to 75%, 54% to 69%, 66% to 95% and 29% to 68%. Even with a separate centre for closed eyes,
the model mistook them for a direction in 6% to 9% of pictures on two days and 60% to 64% on two others.
Do not rely on closing your eyes to stop a selection.

To try the guide without a headset, run `.venv/bin/python -m backend.simulate` while Voxen is running (on Windows:
`.venv\Scripts\python -m backend.simulate`). It follows the guide and uses a dark picture for closed eyes. This cannot
test real eyelids.

## Teach it a new eye

You need the headset, about five minutes of recording, and about ten minutes of computing time. Start Voxen first
(`python start.py`), then open a second terminal in the project folder.

On Windows:

```
.venv\Scripts\python -m eye_tracking.collect
.venv\Scripts\python -m eye_tracking.train
```

On macOS and Linux, write `.venv/bin/python` instead of `.venv\Scripts\python`.

1. **Record.** `collect` shows the camera picture. Ask the person to look in one direction and hold the key for it: `1` left,
   `2` right, `3` up, `4` down, `5` center. `d` removes the last picture from this run, `q` ends.
   Record every direction **twice, and take the headset off and put it on again in between**: it never sits in quite the
   same place. Go on until the number of every direction at the bottom turns green (80 pictures). Those numbers count only what
   you recorded since starting `collect`.
2. **Train.** `train` first tests itself on recordings it has not seen, prints how often each direction is right, and then
   learns from everything.
3. **Start Voxen again.** Stop it with Ctrl+C in its window, then start it as usual. From now on it uses the new model.

If directions are wrong on another day, repeat all three steps. New recordings are added to the old ones.

To watch the model at work, run `eye_tracking.predict` the same way.

The recordings (`data/gaze.db`) and the model made from them (`data/gaze.pt`) stay on this computer. Git ignores that folder.
**Before you record another person, move both files away**, or the model learns two eyes at once. Without these files, Voxen
uses the model that comes with it.

## How good is it?

| Tested on | All pictures | Left | Right | Up | Down | Center |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Recordings it has not seen (39 recordings, 5 rounds) | **98.1%** | 100% | 100% | 99.2% | 90.4% | 99.1% |
| One half of the session, trained on the other half, both ways | **97.2%** | 100% | 100% | 99.2% | 83.0% | 100% |

These numbers are for the person in the pictures: 2,214 pictures of one eye, made in one sitting of 15 minutes. The second
line is the average of 99.7% one way and 94.7% the other.

**After the headset was taken off, expect less.** We trained in the same way with older recordings of our team, which have
four directions and are not in this folder. One day's pictures were mirrored first, because left was on the other side that day.
Without that, the first line says 40%, 51% and 57%.

| It learned from | Right on pictures of another sitting |
| --- | --- |
| Other days only | 40%, 63% and 80%, on three days |
| The pictures in this folder and the first sitting of that day | 64% and 99%, on two days |

It depends on how the headset sits. That is why step 1 asks you to take it off in between. The finished model learns from
both recordings and is usually better than the test. In the one case we measured, the test said 57%, and the finished model
recognized 81% of a third sitting.

**Another eye needs its own recordings.** As a stand-in we mirrored 461 of the pictures. The model that comes with Voxen
recognizes 52.9% of them. After training with them (one recording per direction), it recognized 98.7% of the other
recordings. Without the originals of these pictures in the training, it recognized 100%. A real other eye is harder: the
mirrored one has the same camera, light and sitting.

**Down is the weakest direction.** All 33 mistakes come from one of its eight recordings.

**Without calibration the network takes a closed eye for "down"** (95% of 259 older pictures), because it never learned what that is. A quick blink does not
matter, since Voxen waits until several pictures agree. But a slow one, or resting the eyes, moves down. For this reason,
Voxen selects with "right". Do not change that to "down", or resting the eyes presses whatever has the ring.

<details>
<summary>How this was measured, and which mistakes it makes</summary>

The camera takes about five pictures a second, so neighbours are nearly identical. Drawing test pictures at random, as an
earlier version did, tests the network on what it has already learned. Now a whole recording (one direction, until the
direction changes or there is a pause of more than 3 seconds) is either used for training or for the test, never for both.
With your own recordings, the test uses only yours.

Of 2,214 pictures (rows: where the eye looked, columns: what the model said):

| | Left | Right | Up | Down | Center |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Left** | 346 | | | | |
| **Right** | | 460 | | | |
| **Up** | | | 381 | | 3 |
| **Down** | | | 20 | 309 | 13 |
| **Center** | | 6 | | | 676 |

</details>

## How it works

- **The same preparation everywhere.** `preprocess_eye_frame` turns every picture into 64 x 64 grey pixels and evens out the
  brightness (histogram equalization). It runs exactly once per picture: when recording, and when Voxen is used.
  The pictures in `training_data.db` were stored without it, so `train.py` prepares them when it loads them.
- **The network** has four convolution layers and two dense ones, 3 MB in total. On a laptop without a graphics card it needs
  about 10 milliseconds for a picture.
- **Calibration** takes the 2048 numbers after the fourth convolution block. Subtract the mean of all calibration
  pictures, normalize each result and average by direction, including closed eyes. The nearest centre by cosine
  wins. Closed eyes take part in the vote of the last pictures like a direction.
- **Training** counts rare directions more, and changes the light in 70% of the pictures: brighter, darker, or lit from one
  side. Shifting, turning, zooming and mirroring them as well helped in three of five tests with other days, but made the
  best of these results much worse (82% instead of 99%), so it is not used.
