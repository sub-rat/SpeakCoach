import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).parent.parent / "app.db"


def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_conn()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY,
            created_at TEXT NOT NULL,
            audio_path TEXT NOT NULL,
            video_path TEXT,
            duration_sec REAL,
            status TEXT NOT NULL DEFAULT 'pending',
            transcript TEXT,
            overall_score REAL,
            scores_json TEXT,
            feedback TEXT,
            next_steps TEXT,
            error TEXT,
            topic TEXT,
            tracker_day INTEGER
        )
    """)
    existing_cols = {row["name"] for row in conn.execute("PRAGMA table_info(sessions)")}
    if "topic" not in existing_cols:
        conn.execute("ALTER TABLE sessions ADD COLUMN topic TEXT")
    if "tracker_day" not in existing_cols:
        conn.execute("ALTER TABLE sessions ADD COLUMN tracker_day INTEGER")
    conn.commit()
    conn.close()
