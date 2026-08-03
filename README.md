# Speak Coach

A personal, fully local web app to practice and improve your spoken English. Record yourself
talking (audio, optionally video), get an AI-generated transcript, scores across fluency/grammar/
vocabulary/pronunciation/confidence/pacing, feedback, and next-step suggestions. Everything is
stored on your own machine — nothing is uploaded anywhere except the audio sent to Google's
Gemini API for analysis.

## Setup (one-time)

1. Get a free Gemini API key from https://aistudio.google.com/apikey
2. Create a `.env` file in this directory (already done for you) containing:

```
GEMINI_API_KEY=your-key-here
```

`.env` is in `.gitignore` and never committed or sent anywhere except loaded into the local
server process.

## Run

```bash
./run.sh
```

Open http://localhost:8420 in your browser. On the same wifi, you can also open it from your
phone using the LAN URL printed in the terminal (e.g. http://192.168.x.x:8420) — the UI is
mobile-responsive.

## How it works

- Tap the mic button to record. Toggle "Also record video" if you want to see yourself too.
- Tap again to stop — it uploads and Gemini analyzes your speech (transcript, scores, feedback,
  next steps), usually within 5-15 seconds.
- **History** tab: browse all past sessions, play back audio/video, delete any you don't want.
- **Progress** tab: your average score and a trend line across sessions over time.

## Where your data lives

- Recordings: `recordings/<date>/<session-id>.webm` (and `_video.webm` if recorded)
- Metadata, transcripts, scores, feedback: `app.db` (SQLite, in the project root)

Delete a session from the History tab to remove both the file and its database row. To wipe
everything, just delete the `recordings/` folder and `app.db`.

## Cost

Gemini's free tier is generous for personal daily use. No subscriptions, no other paid services.
