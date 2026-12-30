# Voxen

AI-powered adaptive communication system for people with motor and speech impairments.

## Tech Stack

- Frontend: React + Vite
- Backend API: FastAPI (`backend/`)
- Data: MongoDB (default: `mongodb://localhost:27017`)

## Prerequisites

- Python 3.11+
- Node.js 22.12+
- npm
- MongoDB running locally (or set `MONGO_URI` in `.env`)

## 1) Install dependencies

From project root:

```bash
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

Then install frontend packages:

```bash
cd frontend
npm install
```

## 2) Run backend (FastAPI)

Open a terminal in project root and run:

```bash
python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000 --reload
```

Backend URL: `http://localhost:8000`

## 3) Run frontend (Vite)

Open a second terminal in project root and run:

```bash
cd frontend
npm run dev
```

Vite will print the frontend URL (usually `http://localhost:5173`).

## Quick start on Windows

You can also use:

```bat
start.bat
```

This starts the backend on port `8000` and then launches the frontend dev server.

## Environment variables (optional)

Copy `.env.example` to `.env` and fill in what you need. Without a value, the default is used or only that feature is off.
