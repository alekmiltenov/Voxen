# The gaze model

A small network looks at one picture from the eye camera and says where the eye points: left, right, up, down or center.

**Every person needs their own recordings.** The pictures in this folder show one eye of one person, and the model that
comes with Voxen learned from them. For anybody else it is only a starting point.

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
   `2` right, `3` up, `4` down, `5` center. `d` removes the last picture, `q` ends.
   Record every direction **at least twice, with a pause of some seconds in between**, until its number at the bottom turns
   green (80 pictures).
2. **Train.** `train` first tests itself on recordings it has not seen, prints how often each direction is right, and then
   learns from everything.
3. **Restart Voxen.** It uses the new model from now on.

To watch the model at work, run `eye_tracking.predict` the same way.

The recordings (`data/gaze.db`) and the model made from them (`data/gaze.pt`) stay on this computer. Git ignores that folder.
Delete both files to go back to the model that comes with Voxen.

## How good is it?

| Tested on | All pictures | Left | Right | Up | Down | Center |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Recordings it has not seen (39 recordings, 5 rounds) | **98.1%** | 100% | 100% | 99.2% | 90.4% | 99.1% |
| One half of the session, trained on the other half, both ways | **97.2%** | 100% | 100% | 99.2% | 83.0% | 100% |

These numbers are for the person in the pictures: 2,214 pictures of one eye, made in one sitting of 15 minutes. They say
nothing about other people, another day, or a camera that has moved.

How much the own recordings matter shows a stand-in for another eye: the same pictures, mirrored. The model that comes with
Voxen recognizes 57% of them. When it also learns from one short recording of that eye for each direction, it recognizes all
461 pictures of a second one (the originals of these pictures were not used for the training). A real other eye is harder:
the mirrored one was recorded in the same sitting, with the same camera and light.

**Down is the weakest direction.** Seen from the front, looking down lowers the eyelid almost like a blink. The model has no
class for blinks, so one can look like a short "down". Voxen waits until several pictures agree before it believes a
direction.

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
- **Training** counts rare directions more, and changes the light in 70% of the pictures: brighter, darker, or lit from one
  side. Shifting, blurring and mirroring made the results worse and are not used.
