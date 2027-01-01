# Contributing to Voxen

Voxen helps people who cannot speak or use their hands to communicate. Ideas and reports from people who use a
communication aid, or care for someone who does, are as welcome as code. You do not need to program to help:
[open an issue](https://github.com/alekmiltenov/Voxen/issues/new/choose) and tell us what is hard.

## Run it

`python start.py`, or double-click `start.bat` on Windows. This also installs everything into `.venv`.

For development, start the two parts separately. The server first, from the project folder:

```bash
.venv/bin/python -m uvicorn backend.main:app --reload       # on Windows: .venv\Scripts\python
```

Then the app, which reloads when you change it:

```bash
cd frontend
npm run dev
```

No headset? This plays one while the server runs:

```bash
.venv/bin/python -m backend.simulate        # on Windows: .venv\Scripts\python -m backend.simulate
```

The AI chat and the emergency SMS need keys: copy `.env.example` to `.env`. Everything else works without them.

[docs/architecture.md](docs/architecture.md) shows how the parts fit together.

## Checks

GitHub runs these for every pull request. The first two need `pip install pytest ruff` in `.venv`, the last two Google
Chrome. For the last check, activate the Python environment or set `PYTHON` to its Python executable.

```bash
ruff check .
python -m pytest
cd frontend
npm run lint
npm test
npm run build
npm run check      # opens every screen in Chrome
npm run check:server  # runs the app with the Python server
```

## What every change to a screen must keep

- It can be used with the arrow keys alone, and with a single switch. `npm run check` tests both.
- It can be read from a bed: large, clear, nothing cut off.
- It never claims more than is known. This matters most for the emergency alert: if the message did not go out, the
  screen says so.

## Keep private things out

Never commit real names, phone numbers, keys, Wi-Fi details or pictures of people. An example number is `+15550100`.

## Pull requests

- One topic for each.
- Say in one sentence what changes for the person using Voxen.
- Say how you checked it, and what you could not check.
