import json
import os

from google import genai
from google.genai import types

MODEL = "gemini-flash-latest"

BASE_PROMPT = """You are a supportive English-speaking coach helping the user improve their spoken English \
and speaking personality through daily practice recordings. Listen to this recording and respond with \
ONLY a JSON object (no markdown fences) with this exact shape:

{{
  "transcript": "full transcript of what was said",
  "overall_score": 0-100 integer,
  "scores": {{
    "fluency": 0-100,
    "grammar": 0-100,
    "vocabulary": 0-100,
    "pronunciation_clarity": 0-100,
    "confidence_tone": 0-100,
    "pace_and_pauses": 0-100
  }},
  "strengths": ["short bullet", "short bullet"],
  "mistakes": ["specific mistake with correction", "..."],
  "feedback": "2-4 sentence encouraging but honest feedback paragraph",
  "next_steps": ["concrete actionable step for the next practice session", "..."],
  "topic_feedback": "1-3 sentences on how well the speaker addressed and structured a response to their assigned topic, with a specific suggestion to refine it next time. Omit/empty string if no topic was assigned."
}}

Be specific and reference actual words/phrases the speaker used when pointing out mistakes or strengths. \
If the recording is very short or silent, still return valid JSON with low scores and note that in feedback.
{topic_clause}"""

NO_TOPIC_CLAUSE = "This was a freeform practice session with no assigned topic — leave topic_feedback as an empty string."

TOPIC_CLAUSE_TEMPLATE = """The speaker was given this specific topic to talk about: "{topic}". \
Evaluate how directly and clearly they addressed this topic, whether their response was well-structured \
(e.g. clear opening, body, conclusion where appropriate), and give one concrete, topic-specific refinement \
suggestion in topic_feedback — something they could do differently next time they tackle this same topic \
or one like it."""


def analyze_audio(audio_path: str, topic: str | None = None) -> dict:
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

    topic_clause = TOPIC_CLAUSE_TEMPLATE.format(topic=topic) if topic else NO_TOPIC_CLAUSE
    prompt = BASE_PROMPT.format(topic_clause=topic_clause)

    response = client.models.generate_content(
        model=MODEL,
        contents=[
            prompt,
            types.Part.from_bytes(data=audio_bytes, mime_type=mime_type),
        ],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
        ),
    )

    text = response.text.strip()
    data = json.loads(text)
    return data


REFINE_PROMPT = """You are a speaking coach helping someone prepare short spoken remarks using a "3-point \
framework": one memorable opening line, 2-3 keyword anchors to hit in the middle (spoken loosely, not \
scripted), and one memorable closing line. This mirrors how people naturally speak — never a word-for-word \
script for the middle.

Topic they are speaking about: "{topic}"

Their raw, messy notes/ideas (unordered fragments, rough language, possibly non-native English phrasing):
\"\"\"
{raw_notes}
\"\"\"

Turn this into a JSON object (ONLY JSON, no markdown fences) with this exact shape:

{{
  "opening_line": "one polished, natural-sounding sentence to memorize as the opening",
  "key_points": ["short keyword-style anchor phrase", "short keyword-style anchor phrase", "short keyword-style anchor phrase (optional, 2-3 total)"],
  "closing_line": "one polished, natural-sounding sentence to memorize as the closing",
  "note": "1 sentence noting any grammar/phrasing issue you fixed from their raw notes, or empty string if none"
}}

Keep their original ideas and intent — refine the language and structure, don't invent new content. \
The opening and closing lines should sound like natural spoken English, not written prose. Key points should \
be short anchor phrases (3-6 words each), not full sentences, since they're meant to be spoken loosely from memory."""


def refine_notes(topic: str | None, raw_notes: str) -> dict:
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY environment variable is not set")

    client = genai.Client(api_key=api_key)

    prompt = REFINE_PROMPT.format(topic=topic or "General practice (no specific topic)", raw_notes=raw_notes)

    response = client.models.generate_content(
        model=MODEL,
        contents=[prompt],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
        ),
    )

    text = response.text.strip()
    return json.loads(text)
