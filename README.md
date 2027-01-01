<p align="center">
  <img src="docs/images/demo.gif" width="820" alt="A person builds the sentence I need water with small head movements, and Voxen says it aloud">
</p>

<h1 align="center">Voxen</h1>

<p align="center">
  <b>Talk with a look, a small head movement, or one switch.</b><br>
  A free communication aid for people who cannot speak or use their hands.
</p>

<p align="center">
  <a href="https://github.com/alekmiltenov/Voxen/actions/workflows/ci.yml"><img src="https://github.com/alekmiltenov/Voxen/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-black" alt="MIT license"></a>
</p>

Most communication aids expect one fixed way of using them. Voxen works the other way round: **the technology adapts
to the person.** It takes whatever movement someone can still make, turns it into words, and says them aloud. It runs on
an ordinary laptop and works without the internet.

## Try it

You need [Python](https://www.python.org/downloads/) 3.11 or newer and [Node.js](https://nodejs.org/) 22.12 or newer.

```bash
git clone https://github.com/alekmiltenov/Voxen.git
cd Voxen
python start.py
```

On Windows you can also double-click `start.bat`. The first start downloads about 650 MB and takes a few minutes. After that,
Voxen opens in seconds and works without the internet.

No special hardware is needed: use the arrow keys and Enter, or choose another way under **Settings**.

## Ways to control it

| | What you need | How it works |
| --- | --- | --- |
| **One switch** | any switch, or one key | rows light up in turn, a press picks |
| **Webcam: head** | a webcam | turn or nod a little |
| **Webcam: eyes** | a webcam | look left, right, up or down |
| **Webcam: blink** | a webcam | a long blink is a press of the switch |
| **Eye camera** | the [headset](firmware/README.md) | a small neural network reads the direction of the eye |
| **Head sensor** | the [headset](firmware/README.md) | tilt the head |
| **Resting pointer** | a head mouse or eye mouse | rest on a tile |
| **Arrow keys** | a keyboard | move and pick |

Each of them can be adjusted, for example how long to look or how fast the rows light up. A guided calibration finds out
how far a person can look or turn.

## What it does

<table>
  <tr>
    <td width="50%"><img src="docs/images/speak.png" alt="Speak: a sentence from words that are already there"></td>
    <td width="50%"><img src="docs/images/keyboard.png" alt="Keyboard with suggestions"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/pain.png" alt="Pain: where it hurts, and how much"></td>
    <td width="50%"><img src="docs/images/ai-chat.png" alt="AI chat with short replies to pick from"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/emergency.png" alt="Emergency: I need help, in large letters, and whether the SMS was delivered"></td>
    <td width="50%"><img src="docs/images/settings.png" alt="Settings: every way to control Voxen"></td>
  </tr>
</table>

- **Speak**: builds a sentence word by word. The next word is usually already there.
- **Phrases**: whole sentences, spoken at once. A helper can add their own. **Food & drink** has its own screen.
- **Keyboard**: letters with suggestions for everything else.
- **Pain**: shows where it hurts and how much.
- **AI chat**: a conversation partner, with short replies to pick from.
- **Emergency**: a loud siren at once and, if you set it up, an SMS to a helper a few seconds later. It says honestly
  whether the SMS arrived.

## Suggestions that fit

Every word that does not have to be spelled saves many small movements. So Voxen blends three sources: what people
commonly say with a communication aid, a language model that runs on the computer, and what this person has said before.

How often the wanted word is among the first eight, for someone Voxen does not know yet:

| | Voxen suggests the right word |
| --- | --- |
| before typing anything | **57%** of the time |
| after typing one letter | **88%** of the time |

<sub>[Measured](phrases/README.md) on 243 everyday sentences Voxen had never seen. Everyday sentences it knows do better,
and without the server it is 51% and 82%. It gets better with every sentence the person writes and speaks.</sub>

## How it works

<img src="docs/images/how-it-works.svg" width="820" alt="Small movements go from the webcam, the headset, a switch or keys to the browser app, which speaks. The local server adds suggestions and memory">

The browser app holds everything a person needs to be heard: input, screens, voice, and basic suggestions. The local
server adds the headset, better suggestions and memory. [Architecture](docs/architecture.md) has the details.

## Build the headset

<img src="firmware/wiring.svg" width="560" alt="Four wires connect the motion sensor to the board">

A thumb-sized [XIAO ESP32S3 Sense](https://wiki.seeedstudio.com/xiao_esp32s3_getting_started/) with a camera, an MPU6050 motion sensor and four wires.
[The guide](firmware/README.md) covers wiring, flashing and what to do when nothing arrives.

Everyone's eyes are different, and the camera never sits twice in the same place. So each time the headset is put on, a
helper opens **Settings**, **Calibration** and picks **Calibrate eye camera**. A spoken guide then asks the person to look in
every direction. If that is not enough, [train the gaze model](eye_tracking/README.md) with your own pictures.

No headset at hand? While Voxen is running, this plays both sensors:

```bash
.venv/bin/python -m backend.simulate        # on Windows: .venv\Scripts\python -m backend.simulate
```

## Private by default

Words, settings and camera pictures stay on the computer. Three things can use the internet:

- the emergency SMS ([Twilio](https://www.twilio.com)) and the AI chat ([Groq](https://groq.com)). Both are off until you
  copy `.env.example` to `.env` and fill it in.
- the voice, if the computer has no English one. The browser may then offer a voice from the internet, which gets every
  sentence it says. It is marked "online" under **Settings**, **Voice**. An English voice on the computer also speaks offline.

## Good to know

- Voxen is a student project, not a medical device. This version has not been tested with people who depend on
  such an aid. Never make it the only way to call for help.
- **After every start, click once in the window and check the volume.** Browsers keep the voice and the siren silent until
  the first click or key.
- **Turn off sleep on the computer.** Voxen keeps the screen on while it is visible, but not after the lid is closed or the
  computer goes to sleep.
- This version has not sent a real SMS yet. Send one to yourself before you rely on it.
- It speaks and suggests English.
- The eye camera learned from pictures of one person. Even with the 20-second calibration it recognized only 37% to 95%
  of the directions, [depending on the day](eye_tracking/README.md). The webcam needs no training.
- This version of the headset software has only been tested on a simulated board. The board gets hot: read the
  [safety notes](firmware/README.md) before anyone wears it.

## Help us make it better

You use a communication aid, or care for someone who does? Tell us what is hard:
[open an issue](https://github.com/alekmiltenov/Voxen/issues/new/choose). No programming needed. For code, see
[CONTRIBUTING.md](CONTRIBUTING.md).

---

Made by [students](https://github.com/alekmiltenov/Voxen/graphs/contributors) for TUES Fest 2026. The [slides](docs/presentation.pptx) (in Bulgarian) show an
earlier version. [MIT license](LICENSE).
Everyday messages by Keith Vertanen and Per Ola Kristensson, [CC BY 4.0](phrases/README.md). Webcam control with Google's
[Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker), Apache 2.0.
