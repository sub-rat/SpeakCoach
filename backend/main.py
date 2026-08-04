import json
import shutil
import uuid
from datetime import datetime, date
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, File, Form, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

BASE_DIR = Path(__file__).parent.parent
load_dotenv(BASE_DIR / ".env")

from db import init_db, get_conn
from analysis import analyze_audio, refine_notes

RECORDINGS_DIR = BASE_DIR / "recordings"
FRONTEND_DIR = BASE_DIR / "frontend"

app = FastAPI(title="Speak Coach")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

init_db()


def _ext_for(content_type: str) -> str:
    if "webm" in content_type:
        return "webm"
    if "wav" in content_type:
        return "wav"
    if "mp4" in content_type:
        return "mp4"
    if "ogg" in content_type:
        return "ogg"
    return "webm"


def _run_analysis(session_id: str, audio_path: str, topic: str | None):
    conn = get_conn()
    try:
        result = analyze_audio(audio_path, topic=topic)
        conn.execute(
            """UPDATE sessions SET status='done', transcript=?, overall_score=?,
               scores_json=?, feedback=?, next_steps=? WHERE id=?""",
            (
                result.get("transcript", ""),
                result.get("overall_score"),
                json.dumps({
                    "scores": result.get("scores", {}),
                    "strengths": result.get("strengths", []),
                    "mistakes": result.get("mistakes", []),
                    "topic_feedback": result.get("topic_feedback", ""),
                }),
                result.get("feedback", ""),
                json.dumps(result.get("next_steps", [])),
                session_id,
            ),
        )
    except Exception as e:
        conn.execute(
            "UPDATE sessions SET status='error', error=? WHERE id=?",
            (str(e), session_id),
        )
    finally:
        conn.commit()
        conn.close()


@app.post("/api/sessions")
async def create_session(
    background_tasks: BackgroundTasks,
    audio: UploadFile = File(...),
    video: UploadFile | None = File(None),
    topic: str | None = Form(None),
    tracker_day: int | None = Form(None),
):
    session_id = str(uuid.uuid4())
    today = date.today().isoformat()
    day_dir = RECORDINGS_DIR / today
    day_dir.mkdir(parents=True, exist_ok=True)

    audio_ext = _ext_for(audio.content_type or "")
    audio_path = day_dir / f"{session_id}.{audio_ext}"
    with audio_path.open("wb") as f:
        shutil.copyfileobj(audio.file, f)

    video_path = None
    if video is not None:
        video_ext = "webm" if "webm" in (video.content_type or "") else "mp4"
        video_path = day_dir / f"{session_id}_video.{video_ext}"
        with video_path.open("wb") as f:
            shutil.copyfileobj(video.file, f)

    topic = topic.strip() if topic and topic.strip() else None

    conn = get_conn()
    conn.execute(
        "INSERT INTO sessions (id, created_at, audio_path, video_path, status, topic, tracker_day) VALUES (?, ?, ?, ?, 'pending', ?, ?)",
        (session_id, datetime.now().isoformat(), str(audio_path), str(video_path) if video_path else None, topic, tracker_day),
    )
    conn.commit()
    conn.close()

    background_tasks.add_task(_run_analysis, session_id, str(audio_path), topic)

    return {"id": session_id, "status": "pending"}


class RefineNotesRequest(BaseModel):
    topic: str | None = None
    notes: str


@app.post("/api/refine-notes")
async def refine_notes_endpoint(body: RefineNotesRequest):
    if not body.notes or not body.notes.strip():
        raise HTTPException(400, "notes must not be empty")
    try:
        result = refine_notes(body.topic, body.notes.strip())
    except Exception as e:
        raise HTTPException(502, str(e))
    return result


@app.get("/api/sessions")
async def list_sessions():
    conn = get_conn()
    rows = conn.execute("SELECT * FROM sessions ORDER BY created_at DESC").fetchall()
    conn.close()
    return [dict(r) for r in rows]


@app.get("/api/sessions/{session_id}")
async def get_session(session_id: str):
    conn = get_conn()
    row = conn.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(404, "not found")
    return dict(row)


@app.get("/api/sessions/{session_id}/audio")
async def get_audio(session_id: str):
    conn = get_conn()
    row = conn.execute("SELECT audio_path FROM sessions WHERE id=?", (session_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(404, "not found")
    return FileResponse(row["audio_path"])


@app.get("/api/sessions/{session_id}/video")
async def get_video(session_id: str):
    conn = get_conn()
    row = conn.execute("SELECT video_path FROM sessions WHERE id=?", (session_id,)).fetchone()
    conn.close()
    if not row or not row["video_path"]:
        raise HTTPException(404, "not found")
    return FileResponse(row["video_path"])


@app.delete("/api/sessions/{session_id}")
async def delete_session(session_id: str):
    conn = get_conn()
    row = conn.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(404, "not found")
    for path_key in ("audio_path", "video_path"):
        p = row[path_key]
        if p and Path(p).exists():
            Path(p).unlink()
    conn.execute("DELETE FROM sessions WHERE id=?", (session_id,))
    conn.commit()
    conn.close()
    return {"ok": True}


app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")
