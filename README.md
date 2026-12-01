# yt-shorts-games

- `backend/` — FastAPI + SQLAlchemy (SQLite)
- `frontend/` — React (Vite)

## Backend

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate        # Windows  (source .venv/bin/activate on Linux/macOS)
pip install -r requirements.txt
uvicorn app.main:app --reload
```

API on http://localhost:8000 — docs at http://localhost:8000/docs

## Frontend

```bash
cd frontend
npm install
npm run dev
```

App on http://localhost:5173 (`/api` is proxied to the backend).
