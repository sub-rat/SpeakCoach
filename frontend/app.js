const micBtn = document.getElementById("mic-btn");
const statusText = document.getElementById("status-text");
const timerEl = document.getElementById("timer");
const resultCard = document.getElementById("result-card");
const videoToggle = document.getElementById("video-toggle");
const cameraPreview = document.getElementById("camera-preview");
const topicSelect = document.getElementById("topic-select");
const topicCustom = document.getElementById("topic-custom");
const topicCurrent = document.getElementById("topic-current");
const notesPreview = document.getElementById("notes-preview");
const notesPreviewText = document.getElementById("notes-preview-text");

let mediaRecorderAudio, mediaRecorderVideo;
let audioChunks = [], videoChunks = [];
let recording = false;
let timerInterval, seconds = 0;
let currentStream;
let activeTopic = null;
let pendingTrackerDay = null;

const SUGGESTED_TOPICS = [
  "Introduce yourself in under a minute",
  "Explain a complex topic in 60 seconds",
  "Describe your current job or a recent project",
  "Talk about a book, movie, or show you enjoyed",
  "Persuade someone to try something you love",
  "Tell a story about a challenge you overcame",
  "Answer: 'Where do you see yourself in 5 years?'",
  "Describe your hometown to a stranger",
  "Explain why you'd be a great fit for a job",
  "Give a short toast or speech for a friend",
];

function populateTopicSelect() {
  SUGGESTED_TOPICS.forEach((topic) => {
    const opt = document.createElement("option");
    opt.value = topic;
    opt.textContent = topic;
    topicSelect.insertBefore(opt, topicSelect.querySelector('option[value="__custom__"]'));
  });
}
populateTopicSelect();

topicSelect.addEventListener("change", () => {
  if (topicSelect.value === "__custom__") {
    topicCustom.classList.remove("hidden");
    topicCustom.focus();
  } else {
    topicCustom.classList.add("hidden");
  }
});

function getSelectedTopic() {
  if (topicSelect.value === "__custom__") {
    return topicCustom.value.trim() || null;
  }
  return topicSelect.value || null;
}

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

  activeTopic = getSelectedTopic();
  topicSelect.disabled = true;
  topicCustom.disabled = true;
  if (activeTopic) {
    topicCurrent.textContent = `Topic: ${activeTopic}`;
    topicCurrent.classList.remove("hidden");
  } else {
    topicCurrent.classList.add("hidden");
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
    topicSelect.disabled = false;
    topicCustom.disabled = false;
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
  if (activeTopic) form.append("topic", activeTopic);
  if (pendingTrackerDay) form.append("tracker_day", String(pendingTrackerDay));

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
  topicCurrent.classList.add("hidden");
  notesPreview.classList.add("hidden");
  activeTopic = null;
  pendingTrackerDay = null;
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
  const topicFeedback = scoresObj.topic_feedback || "";
  const nextSteps = JSON.parse(data.next_steps || "[]");

  resultCard.classList.remove("hidden");
  resultCard.innerHTML = `
    ${data.topic ? `<div class="topic-badge">🎯 ${escapeHtml(data.topic)}</div>` : ""}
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
    ${topicFeedback ? `<div class="block-title">Topic Refinement</div><p class="transcript">${escapeHtml(topicFeedback)}</p>` : ""}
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
function switchTab(tabName) {
  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tabName}`));
  if (tabName === "history") loadHistory();
  if (tabName === "progress") loadProgress();
  if (tabName === "tracker") loadTracker();
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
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
        ${s.topic ? `<div class="topic-badge small">🎯 ${escapeHtml(s.topic)}</div>` : ""}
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

function startPracticeWithTopic(topic, trackerDay) {
  switchTab("record");
  pendingTrackerDay = trackerDay || null;
  if (topic) {
    const matchingOption = Array.from(topicSelect.options).find((o) => o.value === topic);
    if (matchingOption) {
      topicSelect.value = topic;
      topicCustom.classList.add("hidden");
    } else {
      topicSelect.value = "__custom__";
      topicCustom.value = topic;
      topicCustom.classList.remove("hidden");
    }
  }

  if (trackerDay) {
    const notes = getTrackerNotes()[trackerDay];
    if (notes && notes.trim()) {
      notesPreviewText.textContent = notes;
      notesPreview.classList.remove("hidden");
    } else {
      notesPreview.classList.add("hidden");
    }
  } else {
    notesPreview.classList.add("hidden");
  }
}

const TRACKER_PHASES = [
  { title: "Phase 1 — Build the reps", range: "Days 1–5" },
  { title: "Phase 2 — Into the room", range: "Days 6–10" },
  { title: "Phase 3 — Full simulation", range: "Days 11–15" },
];

const TRACKER_DAYS = [
  { topic: "Describe your morning routine in detail", tasks: [
    "Breathing reset (4-4-6) before practicing",
    "60-sec impromptu on today's topic, recorded",
    "Mirror check: shoulders, hands, eyes, feet",
    "Listen back once, note 1 thing to fix tomorrow",
  ]},
  { topic: "A skill you learned that changed how you work", tasks: [
    "Breathing reset (4-4-6) before practicing",
    "60-sec impromptu on today's topic, recorded",
    "Mirror check: shoulders, hands, eyes, feet",
    "Compare to Day 1 recording — 1 improvement, 1 gap",
  ]},
  { topic: "Explain your job to someone outside tech", tasks: [
    "Breathing reset (4-4-6) before practicing",
    "60-sec impromptu on today's topic, recorded",
    "Use the 3-point framework: open / anchors / close",
    "Add one deliberate 2-sec pause before your main point",
  ]},
  { topic: "A mistake you made and what it taught you", tasks: [
    "Breathing reset (4-4-6) before practicing",
    "60-sec impromptu on today's topic, recorded",
    "Mirror check + one deliberate pause",
    "Rate yourself 1–5 on pace and volume",
  ]},
  { topic: "Why someone should trust your judgment on a project", tasks: [
    "Breathing reset (4-4-6) before practicing",
    "60-sec impromptu on today's topic, recorded",
    "Full framework + pause + mirror check together",
    "Review all 5 recordings back to back — note the trend",
  ]},
  { topic: "One change you'd make to how your team communicates", tasks: [
    "Breathing reset before a real group conversation today",
    "Speak up in the first 2 minutes of one real group talk",
    "3-point framework prepped for today's topic beforehand",
    "Note afterward: did you get interrupted or heard?",
  ]},
  { topic: "A recent decision you'd defend if challenged", tasks: [
    "Breathing reset before a real group conversation today",
    "Speak up in the first 2 minutes of one real group talk",
    "Use one deliberate pause before your key sentence live",
    "Note afterward: did you get interrupted or heard?",
  ]},
  { topic: "What people should know about your priorities", tasks: [
    "Breathing reset before practicing this out loud",
    "60-sec version recorded using the 3-point framework",
    "Speak up in first 2 minutes of one real group talk today",
    "Compare energy/clarity to Day 6 recording",
  ]},
  { topic: "Answer as if asked: \"Why should we choose you?\"", tasks: [
    "Breathing reset before practicing",
    "60-sec impromptu answer, recorded, unscripted",
    "Speak up in first 2 minutes of one real group talk today",
    "Rate: did you hedge (\"I think maybe\") or state it directly?",
  ]},
  { topic: "A disagreement you'd handle differently now", tasks: [
    "Breathing reset before a real group conversation today",
    "Speak up in the first 2 minutes of one real group talk",
    "Use pause + framework together, live",
    "Review the week: is speaking up feeling more automatic?",
  ]},
  { topic: "Mock Q&A: \"What's your biggest weakness for this role?\"", tasks: [
    "Breathing + reframe (\"this is adrenaline, not danger\")",
    "Answer aloud unscripted, recorded, no notes",
    "Mirror check while answering",
    "Rate clarity and directness 1–5",
  ]},
  { topic: "Mock Q&A: \"What will you actually change in 90 days?\"", tasks: [
    "Breathing + reframe before answering",
    "Answer aloud unscripted, recorded",
    "Use one deliberate pause before your commitment line",
    "Note any filler words used (um, like, I think)",
  ]},
  { topic: "Mock Q&A: \"Why should we pick you over another candidate?\"", tasks: [
    "Breathing + reframe before answering",
    "Answer aloud unscripted, recorded",
    "Full framework: open / anchors / close, live",
    "Compare directness to Day 11 answer",
  ]},
  { topic: "Full pitch: your case, 90 seconds", tasks: [
    "Breathing + reframe before the full run",
    "Record the full 90-second pitch, no notes",
    "Use your signature closing line deliberately",
    "Get one other person to listen and react if possible",
  ]},
  { topic: "Full pitch + 3 unscripted follow-up questions", tasks: [
    "Breathing + reframe before the full simulation",
    "Record the full pitch, then answer 3 surprise questions",
    "Review this recording against Day 1 — note the gap",
    "Write down 1 thing you're proud of from these 15 days",
  ]},
];

const TRACKER_STORAGE_KEY = "speak_coach_tracker_manual_v1";
let trackerActiveSubTab = "tracker";

function getTrackerManualState() {
  try {
    return JSON.parse(localStorage.getItem(TRACKER_STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

function setTrackerManualState(state) {
  localStorage.setItem(TRACKER_STORAGE_KEY, JSON.stringify(state));
}

const TRACKER_NOTES_STORAGE_KEY = "speak_coach_tracker_notes_v1";

function getTrackerNotes() {
  try {
    return JSON.parse(localStorage.getItem(TRACKER_NOTES_STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

function setTrackerNotes(notes) {
  localStorage.setItem(TRACKER_NOTES_STORAGE_KEY, JSON.stringify(notes));
}

function recordTaskIndex(tasks) {
  return tasks.findIndex((t) => t.toLowerCase().includes("recorded"));
}

async function loadTracker() {
  const resp = await fetch("/api/sessions");
  const sessions = await resp.json();
  const sessionsByDay = {};
  sessions.forEach((s) => {
    if (s.tracker_day && (!sessionsByDay[s.tracker_day] || new Date(s.created_at) > new Date(sessionsByDay[s.tracker_day].created_at))) {
      sessionsByDay[s.tracker_day] = s;
    }
  });

  const manualState = getTrackerManualState();
  const view = document.getElementById("tracker-view");

  view.innerHTML = `
    <div class="tracker-header">
      <div class="tracker-eyebrow">15-Day Speaking Prep</div>
      <div class="tracker-h1">Find Your Voice</div>
      <p class="tracker-sub">Daily reps for clarity, confidence, and being heard in the room.</p>
      <div class="tracker-subtabs">
        <button class="tracker-subtab-btn" data-subtab="tracker">Tracker</button>
        <button class="tracker-subtab-btn" data-subtab="prep">Prep Method</button>
        <button class="tracker-subtab-btn" data-subtab="howto">How-To</button>
      </div>
    </div>
    <div id="tracker-subview"></div>
  `;

  view.querySelectorAll(".tracker-subtab-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.subtab === trackerActiveSubTab);
    btn.addEventListener("click", () => {
      trackerActiveSubTab = btn.dataset.subtab;
      renderTrackerSubview(sessionsByDay, manualState);
      view.querySelectorAll(".tracker-subtab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });

  renderTrackerSubview(sessionsByDay, manualState);
}

function renderTrackerSubview(sessionsByDay, manualState) {
  const subview = document.getElementById("tracker-subview");
  if (trackerActiveSubTab === "prep") {
    subview.innerHTML = renderPrepMethodHtml();
  } else if (trackerActiveSubTab === "howto") {
    subview.innerHTML = renderHowToHtml();
    wireBreathingModal();
  } else {
    subview.innerHTML = renderTrackerDaysHtml(sessionsByDay, manualState);
    wireTrackerDayEvents(sessionsByDay, manualState);
  }
}

function renderTrackerDaysHtml(sessionsByDay, manualState) {
  let totalDone = 0;
  const totalTasks = TRACKER_DAYS.length * 4;
  const notesState = getTrackerNotes();

  const dayCards = TRACKER_DAYS.map((dayData, idx) => {
    const dayNum = idx + 1;
    const recIdx = recordTaskIndex(dayData.tasks);
    const session = sessionsByDay[dayNum];
    const recordDone = recIdx >= 0 && session && session.status === "done";
    const recordPending = recIdx >= 0 && session && session.status === "pending";

    let doneCount = 0;
    const taskRows = dayData.tasks.map((task, tIdx) => {
      if (tIdx === recIdx) {
        if (recordDone) doneCount++;
        const statusLabel = recordPending ? "Analyzing..." : recordDone ? `Done — score ${Math.round(session.overall_score || 0)}` : "Not recorded yet";
        return `
          <div class="task ${recordDone ? "checked" : ""}">
            <span class="task-record-dot ${recordDone ? "done" : recordPending ? "pending" : ""}"></span>
            <label>${escapeHtml(task)}<span class="task-record-status">${statusLabel}</span></label>
            ${!recordDone ? `<button class="task-record-btn" data-day="${dayNum}" data-topic="${escapeHtml(dayData.topic)}">${recordPending ? "..." : "Record"}</button>` : ""}
          </div>
        `;
      }
      const key = `${dayNum}-${tIdx}`;
      const checked = !!manualState[key];
      if (checked) doneCount++;
      return `
        <div class="task ${checked ? "checked" : ""}">
          <input type="checkbox" class="tracker-task-checkbox" data-key="${key}" ${checked ? "checked" : ""} />
          <label>${escapeHtml(task)}</label>
        </div>
      `;
    }).join("");

    totalDone += doneCount;
    const complete = doneCount === dayData.tasks.length;

    const noteValue = notesState[dayNum] || "";

    return `
      <div class="tracker-day ${complete ? "complete" : ""}">
        <div class="tracker-day-head" data-toggle-day="${dayNum}">
          <div class="tracker-day-num">${String(dayNum).padStart(2, "0")}</div>
          <div class="tracker-day-title">Day ${dayNum}<br><span class="topic-tag">${escapeHtml(dayData.topic)}</span></div>
          <div class="tracker-day-meta">${doneCount}/${dayData.tasks.length}</div>
          <div class="tracker-chev">▶</div>
        </div>
        <div class="tracker-tasks">
          ${taskRows}
          <div class="tracker-notes">
            <label class="tracker-notes-label">Prep notes — what you plan to say (optional)</label>
            <textarea class="tracker-notes-input" data-day="${dayNum}" placeholder="Jot down rough ideas — even messy fragments are fine...">${escapeHtml(noteValue)}</textarea>
            <button class="refine-notes-btn" data-day="${dayNum}" data-topic="${escapeHtml(dayData.topic)}">✨ Refine with AI</button>
            <div class="refine-result hidden" data-refine-result="${dayNum}"></div>
          </div>
        </div>
      </div>
    `;
  });

  const phaseBlocks = TRACKER_PHASES.map((phase, pIdx) => `
    <div class="tracker-phase">
      <span class="tracker-phase-title">${phase.title}</span>
      <span class="tracker-phase-range">${phase.range}</span>
    </div>
    ${dayCards.slice(pIdx * 5, pIdx * 5 + 5).join("")}
  `).join("");

  const pct = Math.round((totalDone / totalTasks) * 100);

  return `
    <div class="tracker-progress-row">
      <div class="tracker-progress-track"><div class="tracker-progress-fill" style="width:${pct}%"></div></div>
      <div class="tracker-progress-label">${totalDone} / ${totalTasks} reps</div>
    </div>
    ${phaseBlocks}
    <div class="tracker-footer">
      <strong>How to review yourself:</strong> after each recording, Gemini scores fluency, grammar, vocabulary, pronunciation, confidence, and pace — plus a topic-specific refinement in the result. Manual checklist items (breathing, mirror check, listen-back) are self-tracked and stored on this device only.
      <div>
        <button class="reset-tracker-btn" id="tracker-reset-btn">Reset manual checklist progress</button>
      </div>
    </div>
  `;
}

function wireTrackerDayEvents(sessionsByDay, manualState) {
  const subview = document.getElementById("tracker-subview");

  subview.querySelectorAll("[data-toggle-day]").forEach((head) => {
    head.addEventListener("click", (e) => {
      if (e.target.closest(".task-record-btn")) return;
      head.parentElement.classList.toggle("open");
    });
  });

  subview.querySelectorAll(".tracker-task-checkbox").forEach((cb) => {
    cb.addEventListener("click", (e) => e.stopPropagation());
    cb.addEventListener("change", () => {
      const state = getTrackerManualState();
      state[cb.dataset.key] = cb.checked;
      setTrackerManualState(state);
      renderTrackerSubview(sessionsByDay, state);
    });
  });

  subview.querySelectorAll(".task-record-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      startPracticeWithTopic(btn.dataset.topic, parseInt(btn.dataset.day, 10));
    });
  });

  let notesSaveTimer;
  subview.querySelectorAll(".tracker-notes-input").forEach((textarea) => {
    textarea.addEventListener("input", () => {
      clearTimeout(notesSaveTimer);
      notesSaveTimer = setTimeout(() => {
        const notes = getTrackerNotes();
        notes[textarea.dataset.day] = textarea.value;
        setTrackerNotes(notes);
      }, 300);
    });
  });

  const resetBtn = document.getElementById("tracker-reset-btn");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      if (!confirm("Clear all manual checklist ticks? (Your actual recordings are not affected.)")) return;
      setTrackerManualState({});
      renderTrackerSubview(sessionsByDay, {});
    });
  }

  subview.querySelectorAll(".refine-notes-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const dayNum = btn.dataset.day;
      const textarea = subview.querySelector(`.tracker-notes-input[data-day="${dayNum}"]`);
      const resultBox = subview.querySelector(`[data-refine-result="${dayNum}"]`);
      const rawNotes = textarea.value.trim();

      if (!rawNotes) {
        resultBox.classList.remove("hidden");
        resultBox.innerHTML = `<p class="refine-error">Write a few rough ideas in the notes box first, then refine them.</p>`;
        return;
      }

      btn.disabled = true;
      btn.textContent = "Refining...";
      resultBox.classList.remove("hidden");
      resultBox.innerHTML = `<p class="refine-loading">Asking Gemini to structure your points...</p>`;

      try {
        const resp = await fetch("/api/refine-notes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ topic: btn.dataset.topic, notes: rawNotes }),
        });
        if (!resp.ok) throw new Error(`Server returned ${resp.status}`);
        const data = await resp.json();
        renderRefineResult(resultBox, dayNum, data);
      } catch (err) {
        resultBox.innerHTML = `<p class="refine-error">Couldn't refine notes: ${escapeHtml(err.message)}</p>`;
      } finally {
        btn.disabled = false;
        btn.textContent = "✨ Refine with AI";
      }
    });
  });

}

function renderRefineResult(resultBox, dayNum, data) {
  const openingLine = data.opening_line || "";
  const keyPoints = data.key_points || [];
  const closingLine = data.closing_line || "";
  const note = data.note || "";

  const formatted = [
    `Open: ${openingLine}`,
    `Points: ${keyPoints.join(", ")}`,
    `Close: ${closingLine}`,
  ].join("\n");

  resultBox.innerHTML = `
    <div class="refine-block">
      <div class="refine-row"><span class="refine-lbl">Opening line</span><span class="refine-val">${escapeHtml(openingLine)}</span></div>
      <div class="refine-row"><span class="refine-lbl">Key points</span><span class="refine-val">${keyPoints.map(escapeHtml).join(" • ")}</span></div>
      <div class="refine-row"><span class="refine-lbl">Closing line</span><span class="refine-val">${escapeHtml(closingLine)}</span></div>
      ${note ? `<p class="refine-note">${escapeHtml(note)}</p>` : ""}
      <button class="refine-insert-btn" data-day="${dayNum}" data-formatted="${escapeHtml(formatted)}">Insert into notes</button>
    </div>
  `;

  resultBox.querySelectorAll(".refine-insert-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const subview = document.getElementById("tracker-subview");
      const textarea = subview.querySelector(`.tracker-notes-input[data-day="${dayNum}"]`);
      textarea.value = btn.dataset.formatted;
      const notes = getTrackerNotes();
      notes[dayNum] = btn.dataset.formatted;
      setTrackerNotes(notes);
    });
  });
}

function renderPrepMethodHtml() {
  return `
    <div class="tracker-card">
      <h3>5-Minute Prep, Every Day</h3>
      <p>Same process for every topic in your tracker — only the topic changes, never the method. Do this before you record.</p>
      <div class="prep-steps">
        ${[
          ["What's really being asked?", "30 sec", "Don't start talking. Name the real question under the topic — e.g. \"why choose you\" is really asking what you've done, what you'll do, why it matters to them."],
          ["Brain dump, no filter", "1 min", "Write 5–6 raw idea fragments, messy, unordered. Don't judge quality. This separates thinking from speaking so you don't freeze trying to do both at once."],
          ["Pick your strongest 3, order them", "1 min", "Choose the most concrete (specific beats vague), order logically — usually past → present → future, or problem → action → result."],
          ["Write only your opening + closing line", "1 min", "Not the whole thing — just the first sentence (so you never freeze at the start) and the last (so you land it instead of trailing off). Middle stays loose."],
          ["Say it once quietly before recording", "1 min", "Not to memorize — just so the recorded take isn't the literal first time the words leave your mouth."],
        ].map(([title, time, desc], i) => `
          <div class="prep-step">
            <div class="prep-n">${i + 1}</div>
            <div>
              <div class="prep-t">${title} <span class="prep-time">${time}</span></div>
              <div class="prep-d">${desc}</div>
            </div>
          </div>
        `).join("")}
      </div>
    </div>
    <div class="tracker-card">
      <h3>Worked Example — Day 1</h3>
      <p class="small">Topic: "Describe your morning routine in detail"</p>
      <div class="ex-row"><span class="ex-lbl">Real question</span><span class="ex-val">What does discipline/structure look like for me?</span></div>
      <div class="ex-row"><span class="ex-lbl">Brain dump</span><span class="ex-val">wake early, phone check (bad habit), coffee, plan the day, gym sometimes, work starts</span></div>
      <div class="ex-row"><span class="ex-lbl">Top 3, ordered</span><span class="ex-val">(1) wake time + first action → (2) habit I'm proud of → (3) how it sets up my work day</span></div>
      <div class="pause-ex">
        <b>Open:</b> "My mornings start at 6, and honestly, the first 20 minutes decide how the rest of my day goes."<br><br>
        <b>Close:</b> "By the time I sit down to work, I've already made my hardest decisions of the day — which is exactly the point."
      </div>
      <p class="small" style="margin-top:10px;">Middle stays loose — hit points 2 and 3 in whatever words come naturally when you actually speak.</p>
    </div>
    <div class="tracker-card">
      <h3>English Clarity — 3 Daily Habits</h3>
      <div class="bl-grid single">
        <div class="bl-item"><div class="lbl">Stop translating in your head</div>Do step 2 (brain dump) directly in English, even broken fragments. Fluency comes from thinking in the language, not perfect grammar.</div>
        <div class="bl-item"><div class="lbl">Short sentences beat impressive ones</div>One clear idea per sentence. Long compound sentences are where the thread gets lost mid-way — simplicity reads as confidence.</div>
        <div class="bl-item"><div class="lbl">Read your closing lines aloud daily</div>Even outside practice time. Hearing correct rhythm and stress patterns repeatedly retrains your ear faster than grammar study alone.</div>
      </div>
    </div>
  `;
}

function renderHowToHtml() {
  return `
    <div class="tracker-card">
      <h3>4-4-6 Breathing Reset</h3>
      <p>Do this before every practice session and before speaking up in a real group. It calms the fight-or-flight response so your voice doesn't shake or speed up.</p>
      <div class="breath-diagram">
        <div class="breath-circle"><div class="inner"></div></div>
        <div class="breath-steps">
          <div><b>Inhale</b> through nose — 4 counts</div>
          <div><b>Hold</b> — 4 counts</div>
          <div><b>Exhale</b> slowly through mouth — 6 counts</div>
        </div>
      </div>
      <p class="small">Repeat 4 rounds (~1 minute). The circle breathes at roughly this pace — sync to it once to get the feel.</p>
      <button class="breathing-start-btn" id="breathing-start-btn">▶ Start 60-sec Guided Breathing</button>
      <div id="breathing-log" class="breathing-log"></div>
    </div>
    <div class="tracker-card">
      <h3>3-Point Framework</h3>
      <p>Never script word-for-word — it raises anxiety and falls apart under pressure. Instead, before any talk, pin down 3 anchor points.</p>
      <div class="framework">
        <div class="fw-box"><div class="fw-num">1</div><div class="fw-label">Opening line<br>(memorize this one)</div></div>
        <div class="fw-box"><div class="fw-num">2</div><div class="fw-label">2–3 keyword<br>anchors</div></div>
        <div class="fw-box"><div class="fw-num">3</div><div class="fw-label">Closing line<br>(memorize this one)</div></div>
      </div>
      <p class="small" style="margin-top:10px;">Example — topic "Why I'm the right choice": Open: "I've spent 10 years building things people actually use." Anchors: <i>experience → what I'll fix → what I need from you</i>. Close: "I'm asking for your support, not your sympathy."</p>
    </div>
    <div class="tracker-card">
      <h3>The Deliberate Pause</h3>
      <p>Most people rush the sentence right before their key point — that's exactly where a pause makes you sound authoritative instead of nervous.</p>
      <div class="pause-ex">
        "We've reviewed the numbers three times this quarter. <span class="pause-mark">// pause 2 sec //</span> And every time, the answer is the same: we need to act now. <span class="pause-mark">// pause 1 sec //</span> Not next month."
      </div>
      <p class="small" style="margin-top:10px;">Practice: read any paragraph aloud and force a 2-second silent pause wherever you see a period. It'll feel unnaturally long — that's correct, it doesn't sound long to listeners.</p>
    </div>
    <div class="tracker-card">
      <h3>Mirror / Body Language Check</h3>
      <p>60 seconds in front of a mirror, checking these four things while you talk:</p>
      <div class="bl-grid">
        <div class="bl-item"><div class="lbl">Shoulders</div>Back and level, not hunched toward the phone/notes</div>
        <div class="bl-item"><div class="lbl">Hands</div>Visible, moving with intention — not in pockets or fidgeting</div>
        <div class="bl-item"><div class="lbl">Eyes</div>Hold on one imaginary listener per full sentence, then shift</div>
        <div class="bl-item"><div class="lbl">Feet</div>Planted, weight even — no rocking or shifting</div>
      </div>
    </div>
    <div class="tracker-card">
      <h3>Group Talk: "First 2 Minutes" Rule</h3>
      <p>Getting talked over is usually a timing problem, not a content problem — by the time you've composed the perfect sentence, the topic has moved on.</p>
      <p class="small">Rule: in any group conversation, say <i>something</i> — even a short, imperfect sentence — within the first 2 minutes. It can be a question, an agreement with a reason attached, or one observation. This sets your presence early instead of trying to force your way in later.</p>
    </div>
  `;
}

/* Guided breathing popup: 60s timer, 4-4-4 inhale/hold/exhale cycle */

const BREATHING_LOG_KEY = "speak_coach_breathing_log_v1";
const BREATHING_TOTAL_SECONDS = 60;
const BREATHING_PHASE_SECONDS = 4;
const BREATHING_PHASE_NAMES = ["Inhale", "Hold", "Exhale"];

let breathingInterval = null;
let breathingElapsedTotal = 0;
let breathingPhaseIndex = 0;
let breathingPhaseSecond = 0;
let breathingStartedAt = null;

function getBreathingLog() {
  try {
    return JSON.parse(localStorage.getItem(BREATHING_LOG_KEY) || "[]");
  } catch {
    return [];
  }
}

function setBreathingLog(log) {
  localStorage.setItem(BREATHING_LOG_KEY, JSON.stringify(log));
}

function renderBreathingLog() {
  const el = document.getElementById("breathing-log");
  if (!el) return;
  const log = getBreathingLog().slice(-5).reverse();
  if (log.length === 0) {
    el.innerHTML = `<p class="small">No sessions logged yet.</p>`;
    return;
  }
  el.innerHTML = `
    <div class="breathing-log-title">Recent sessions</div>
    <ul class="breathing-log-list">
      ${log.map((entry) => `
        <li>
          <span>${new Date(entry.start).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
          <span class="breathing-log-duration">${entry.completed ? `${entry.durationSec}s completed` : `stopped at ${entry.durationSec}s`}</span>
        </li>
      `).join("")}
    </ul>
  `;
}

function wireBreathingModal() {
  renderBreathingLog();
  const startBtn = document.getElementById("breathing-start-btn");
  if (startBtn) startBtn.addEventListener("click", startBreathingSession);

  const stopBtn = document.getElementById("breathing-stop-btn");
  const restartBtn = document.getElementById("breathing-restart-btn");
  const closeBtn = document.getElementById("breathing-close-btn");

  if (stopBtn) stopBtn.onclick = () => endBreathingSession(false);
  if (restartBtn) restartBtn.onclick = startBreathingSession;
  if (closeBtn) closeBtn.onclick = () => document.getElementById("breathing-modal").classList.add("hidden");
}

function applyBreathingPhaseVisual(phaseIndex) {
  const circle = document.getElementById("breathing-circle");
  const label = document.getElementById("breathing-phase-label");
  label.textContent = BREATHING_PHASE_NAMES[phaseIndex];
  if (phaseIndex === 0) circle.classList.add("expand");
  else if (phaseIndex === 2) circle.classList.remove("expand");
}

function startBreathingSession() {
  clearInterval(breathingInterval);
  breathingElapsedTotal = 0;
  breathingPhaseIndex = 0;
  breathingPhaseSecond = 1;
  breathingStartedAt = new Date();

  const modal = document.getElementById("breathing-modal");
  const timerEl = document.getElementById("breathing-timer");
  const countEl = document.getElementById("breathing-phase-count");
  const stopBtn = document.getElementById("breathing-stop-btn");
  const restartBtn = document.getElementById("breathing-restart-btn");
  const closeBtn = document.getElementById("breathing-close-btn");

  modal.classList.remove("hidden");
  stopBtn.classList.remove("hidden");
  restartBtn.classList.add("hidden");
  closeBtn.classList.add("hidden");
  document.getElementById("breathing-circle").classList.remove("expand");

  timerEl.textContent = BREATHING_TOTAL_SECONDS;
  countEl.textContent = breathingPhaseSecond;
  applyBreathingPhaseVisual(breathingPhaseIndex);

  breathingInterval = setInterval(() => {
    breathingElapsedTotal++;
    const remaining = BREATHING_TOTAL_SECONDS - breathingElapsedTotal;
    timerEl.textContent = Math.max(remaining, 0);

    if (breathingElapsedTotal >= BREATHING_TOTAL_SECONDS) {
      endBreathingSession(true);
      return;
    }

    breathingPhaseSecond++;
    if (breathingPhaseSecond > BREATHING_PHASE_SECONDS) {
      breathingPhaseIndex = (breathingPhaseIndex + 1) % 3;
      breathingPhaseSecond = 1;
      applyBreathingPhaseVisual(breathingPhaseIndex);
    }
    countEl.textContent = breathingPhaseSecond;
  }, 1000);
}

function endBreathingSession(completed) {
  clearInterval(breathingInterval);
  breathingInterval = null;

  const endedAt = new Date();
  const durationSec = Math.min(
    completed ? BREATHING_TOTAL_SECONDS : Math.round((endedAt - breathingStartedAt) / 1000),
    BREATHING_TOTAL_SECONDS
  );

  const log = getBreathingLog();
  log.push({ start: breathingStartedAt.toISOString(), end: endedAt.toISOString(), durationSec, completed });
  setBreathingLog(log.slice(-50));
  renderBreathingLog();

  const label = document.getElementById("breathing-phase-label");
  const stopBtn = document.getElementById("breathing-stop-btn");
  const restartBtn = document.getElementById("breathing-restart-btn");
  const closeBtn = document.getElementById("breathing-close-btn");

  label.textContent = completed ? "Nice work! Session complete." : "Session stopped.";
  stopBtn.classList.add("hidden");
  restartBtn.classList.remove("hidden");
  closeBtn.classList.remove("hidden");
}
