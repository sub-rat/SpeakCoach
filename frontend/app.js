const micBtn = document.getElementById("mic-btn");
const statusText = document.getElementById("status-text");
const timerEl = document.getElementById("timer");
const resultCard = document.getElementById("result-card");
const videoToggle = document.getElementById("video-toggle");
const cameraPreview = document.getElementById("camera-preview");

let mediaRecorderAudio, mediaRecorderVideo;
let audioChunks = [], videoChunks = [];
let recording = false;
let timerInterval, seconds = 0;
let currentStream;

function fmtTime(s) {
  const m = Math.floor(s / 60).toString().padStart(2, "0");
  const r = (s % 60).toString().padStart(2, "0");
  return `${m}:${r}`;
}

async function startRecording() {
  const wantVideo = videoToggle.checked;
  const constraints = wantVideo ? { audio: true, video: { facingMode: "user" } } : { audio: true };

  try {
    currentStream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (e) {
    console.error("getUserMedia failed:", e);
    statusText.textContent = `Couldn't access ${wantVideo ? "camera/mic" : "mic"}: ${e.message || e.name}`;
    return;
  }

  audioChunks = [];
  videoChunks = [];

  if (wantVideo) {
    cameraPreview.srcObject = currentStream;
    cameraPreview.classList.remove("hidden");
    mediaRecorderVideo = new MediaRecorder(currentStream, { mimeType: "video/webm" });
    mediaRecorderVideo.ondataavailable = (e) => videoChunks.push(e.data);
    mediaRecorderVideo.start();
  }

  const audioOnlyStream = new MediaStream(currentStream.getAudioTracks());
  mediaRecorderAudio = new MediaRecorder(audioOnlyStream, { mimeType: "audio/webm" });
  mediaRecorderAudio.ondataavailable = (e) => audioChunks.push(e.data);
  mediaRecorderAudio.start();

  recording = true;
  micBtn.classList.add("recording");
  statusText.textContent = "Recording... tap to stop";
  seconds = 0;
  timerEl.textContent = fmtTime(0);
  timerInterval = setInterval(() => {
    seconds++;
    timerEl.textContent = fmtTime(seconds);
  }, 1000);
}

function stopRecording() {
  recording = false;
  micBtn.classList.remove("recording");
  clearInterval(timerInterval);
  statusText.textContent = "Processing...";

  const stops = [];
  if (mediaRecorderAudio && mediaRecorderAudio.state !== "inactive") {
    stops.push(new Promise((res) => {
      mediaRecorderAudio.onstop = res;
      mediaRecorderAudio.stop();
    }));
  }
  if (mediaRecorderVideo && mediaRecorderVideo.state !== "inactive") {
    stops.push(new Promise((res) => {
      mediaRecorderVideo.onstop = res;
      mediaRecorderVideo.stop();
    }));
  }

  Promise.all(stops).then(() => {
    currentStream.getTracks().forEach((t) => t.stop());
    cameraPreview.srcObject = null;
    cameraPreview.classList.add("hidden");
    uploadRecording();
  });
}

async function uploadRecording() {
  const form = new FormData();
  const audioBlob = new Blob(audioChunks, { type: "audio/webm" });
  form.append("audio", audioBlob, "audio.webm");
  if (videoChunks.length > 0) {
    const videoBlob = new Blob(videoChunks, { type: "video/webm" });
    form.append("video", videoBlob, "video.webm");
  }

  try {
    const resp = await fetch("/api/sessions", { method: "POST", body: form });
    const data = await resp.json();
    statusText.textContent = "Analyzing your speech...";
    pollSession(data.id);
  } catch (e) {
    statusText.textContent = "Upload failed. Try again.";
  }
}

async function pollSession(id) {
  const resp = await fetch(`/api/sessions/${id}`);
  const data = await resp.json();
  if (data.status === "pending") {
    setTimeout(() => pollSession(id), 2000);
    return;
  }
  statusText.textContent = "Tap to start speaking";
  timerEl.textContent = "00:00";
  if (data.status === "error") {
    resultCard.classList.remove("hidden");
    resultCard.innerHTML = `<p class="error-tag">Analysis failed: ${escapeHtml(data.error || "unknown error")}</p>`;
    return;
  }
  renderResult(data);
  loadHistory();
}

function scoreColor(v) {
  if (v >= 75) return "var(--good)";
  if (v >= 50) return "var(--warn)";
  return "var(--bad)";
}

function renderResult(data) {
  const scoresObj = JSON.parse(data.scores_json || "{}");
  const scores = scoresObj.scores || {};
  const strengths = scoresObj.strengths || [];
  const mistakes = scoresObj.mistakes || [];
  const nextSteps = JSON.parse(data.next_steps || "[]");

  resultCard.classList.remove("hidden");
  resultCard.innerHTML = `
    <div class="score-big" style="color:${scoreColor(data.overall_score || 0)}">${Math.round(data.overall_score || 0)}</div>
    <div class="score-label">Overall Score</div>
    <div class="score-grid">
      ${Object.entries(scores).map(([k, v]) => `
        <div class="score-item">
          <div class="name">${labelize(k)}</div>
          <div class="bar-bg"><div class="bar-fill" style="width:${v}%;background:${scoreColor(v)}"></div></div>
          <div class="val">${v}</div>
        </div>
      `).join("")}
    </div>
    <div class="block-title">Feedback</div>
    <p class="transcript">${escapeHtml(data.feedback || "")}</p>
    ${strengths.length ? `<div class="block-title">Strengths</div><ul class="plain">${strengths.map(s => `<li>${escapeHtml(s)}</li>`).join("")}</ul>` : ""}
    ${mistakes.length ? `<div class="block-title">Mistakes & Corrections</div><ul class="plain">${mistakes.map(s => `<li>${escapeHtml(s)}</li>`).join("")}</ul>` : ""}
    ${nextSteps.length ? `<div class="block-title">Next Steps</div><ul class="plain">${nextSteps.map(s => `<li>${escapeHtml(s)}</li>`).join("")}</ul>` : ""}
    <div class="block-title">Transcript</div>
    <p class="transcript">${escapeHtml(data.transcript || "")}</p>
  `;
}

function labelize(k) {
  return k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function escapeHtml(s) {
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

micBtn.addEventListener("click", () => {
  if (!recording) startRecording();
  else stopRecording();
});

// Tabs
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    if (btn.dataset.tab === "history") loadHistory();
    if (btn.dataset.tab === "progress") loadProgress();
  });
});

async function loadHistory() {
  const resp = await fetch("/api/sessions");
  const sessions = await resp.json();
  const list = document.getElementById("history-list");
  if (sessions.length === 0) {
    list.innerHTML = `<div class="empty-state">No sessions yet. Go record your first one!</div>`;
    return;
  }
  list.innerHTML = sessions.map((s) => {
    const dt = new Date(s.created_at).toLocaleString();
    let statusHtml = "";
    if (s.status === "pending") statusHtml = `<span class="pending-tag">Analyzing...</span>`;
    else if (s.status === "error") statusHtml = `<span class="error-tag">Error</span>`;
    else statusHtml = `<span class="score" style="color:${scoreColor(s.overall_score || 0)}">${Math.round(s.overall_score || 0)}</span>`;

    return `
      <div class="history-item">
        <div class="row">
          <span class="date">${dt}</span>
          ${statusHtml}
        </div>
        ${s.status === "done" ? `<div class="snippet">${escapeHtml((s.feedback || "").slice(0, 100))}</div>` : ""}
        <audio controls src="/api/sessions/${s.id}/audio"></audio>
        ${s.video_path ? `<video controls src="/api/sessions/${s.id}/video"></video>` : ""}
        <button class="del-btn" data-id="${s.id}">Delete</button>
      </div>
    `;
  }).join("");

  list.querySelectorAll(".del-btn").forEach((b) => {
    b.addEventListener("click", async () => {
      await fetch(`/api/sessions/${b.dataset.id}`, { method: "DELETE" });
      loadHistory();
    });
  });
}

async function loadProgress() {
  const resp = await fetch("/api/sessions");
  const sessions = await resp.json();
  const done = sessions.filter((s) => s.status === "done").reverse();
  const view = document.getElementById("progress-view");

  if (done.length === 0) {
    view.innerHTML = `<div class="empty-state">Complete a few sessions to see your progress trend.</div>`;
    return;
  }

  const avg = Math.round(done.reduce((a, s) => a + (s.overall_score || 0), 0) / done.length);
  const best = Math.max(...done.map((s) => s.overall_score || 0));

  view.innerHTML = `
    <div class="record-card" style="margin-bottom:16px;">
      <div class="score-big">${avg}</div>
      <div class="score-label">Average score across ${done.length} sessions (best: ${Math.round(best)})</div>
    </div>
    <canvas id="trend-canvas" height="200"></canvas>
  `;

  const canvas = document.getElementById("trend-canvas");
  const ctx = canvas.getContext("2d");
  canvas.width = canvas.clientWidth;
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = "#7c6cff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  done.forEach((s, i) => {
    const x = (i / Math.max(done.length - 1, 1)) * (w - 20) + 10;
    const y = h - 20 - ((s.overall_score || 0) / 100) * (h - 40);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  done.forEach((s, i) => {
    const x = (i / Math.max(done.length - 1, 1)) * (w - 20) + 10;
    const y = h - 20 - ((s.overall_score || 0) / 100) * (h - 40);
    ctx.fillStyle = "#ff6c9c";
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fill();
  });
}
