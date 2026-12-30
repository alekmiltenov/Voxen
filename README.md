# Voxen

AI-powered adaptive communication system for people with motor and speech impairments.

## Tech Stack

- Frontend: React + Vite
- Backend API: FastAPI (`Interface/server.py`)
- Data: MongoDB (default: `mongodb://localhost:27017`)

## Prerequisites

- Python 3.10+
- Node.js 18+
- npm
- MongoDB running locally (or set `MONGO_URI` in `.env`)

## 1) Install dependencies

From project root:

```bash
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
python -m pip install opencv-python numpy
```

Then install frontend packages:

```bash
cd frontend
npm install
```

## 2) Run backend (FastAPI)

Open a terminal in project root and run:

```bash
cd Interface
python -m uvicorn server:app --host 0.0.0.0 --port 8000 --reload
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

Create a `.env` file in the project root if needed:

```env
MONGO_URI=mongodb://localhost:27017
GROQ_API_KEY=your_key_here
```

`GROQ_API_KEY` is only required for AI chat features.