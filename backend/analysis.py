import json
import os

from google import genai
from google.genai import types

MODEL = "gemini-flash-latest"

PROMPT = """You are a supportive English-speaking coach helping the user improve their spoken English \
and speaking personality through daily practice recordings. Listen to this recording and respond with \
ONLY a JSON object (no markdown fences) with this exact shape:

{
  "transcript": "full transcript of what was said",
  "overall_score": 0-100 integer,
  "scores": {
    "fluency": 0-100,
    "grammar": 0-100,
    "vocabulary": 0-100,
    "pronunciation_clarity": 0-100,
    "confidence_tone": 0-100,
    "pace_and_pauses": 0-100
  },
  "strengths": ["short bullet", "short bullet"],
  "mistakes": ["specific mistake with correction", "..."],
  "feedback": "2-4 sentence encouraging but honest feedback paragraph",
  "next_steps": ["concrete actionable step for the next practice session", "..."]
}

Be specific and reference actual words/phrases the speaker used when pointing out mistakes or strengths. \
If the recording is very short or silent, still return valid JSON with low scores and note that in feedback.
"""


def analyze_audio(audio_path: str) -> dict:
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY environment variable is not set")

    client = genai.Client(api_key=api_key)

    with open(audio_path, "rb") as f:
        audio_bytes = f.read()

    mime_type = "audio/webm"
    if audio_path.endswith(".wav"):
        mime_type = "audio/wav"
    elif audio_path.endswith(".mp3"):
        mime_type = "audio/mp3"
    elif audio_path.endswith(".ogg"):
        mime_type = "audio/ogg"

    response = client.models.generate_content(
        model=MODEL,
        contents=[
            PROMPT,
            types.Part.from_bytes(data=audio_bytes, mime_type=mime_type),
        ],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
        ),
    )

    text = response.text.strip()
    data = json.loads(text)
    return data
