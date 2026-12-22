// Clean, product-grade UI Controller connecting 4 role views to our State Machine & Dynamic ETA Engine.

const state = {
  samples: createInitialSamples(),
  auditLog: [],
  processedEventIds: new Set(),
  offlineMode: false,
  offlineQueue: [],
  activeTab: "home",
  selectedPatientId: "BK-101",
  lastEventCopy: null,
};

recalculateAllETAs(state.samples, DEMO_NOW);

function showToast(message, type = "ok") {
  const el = document.getElementById("toast");
  el.className = `toast ${type}`;
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add("hidden"), 4500);
}

function dispatchEvent(event, forceOnline = false) {
  if (state.offlineMode && !forceOnline) {
    state.offlineQueue.push(event);
    showToast(`Saved offline (${event.clientEventId}). Tap "Sync Now" when back online.`, "warn");
    renderAll();
    return;
  }

  state.lastEventCopy = { ...event };
  const result = applyEvent(state, event);
  recalculateAllETAs(state.samples, DEMO_NOW);

  if (!result.ok) showToast(result.reason, "err");
  else if (result.skipped) showToast(result.reason, "warn");
  else showToast(`Done — ${event.sampleId} updated.`, "ok");

  renderAll();
}

function syncOfflineQueue() {
  if (state.offlineQueue.length === 0) return;
  let synced = 0;
  let skipped = 0;
  while (state.offlineQueue.length > 0) {
    const ev = state.offlineQueue.shift();
    const res = applyEvent(state, ev);
    if (res.ok && !res.skipped) synced++;
    else skipped++;
  }
  recalculateAllETAs(state.samples, DEMO_NOW);
  showToast(`Synced ${synced} update(s)${skipped ? `, skipped ${skipped} duplicate/old` : ""}.`, "ok");
  renderAll();
}

function simulateDuplicateRetry() {
  if (!state.lastEventCopy) {
    showToast("Tap any action first, then test duplicate retry.", "warn");
    return;
  }
  dispatchEvent({ ...state.lastEventCopy }, true);
}

function badgeClass(status) {
  if (status === "Doctor Review") return "Doctor";
  if (status === "In Transit") return "Transit";
  return status;
}

function renderProgressBar(status) {
  const stepMap = {
    Registered: 1,
    Collected: 2,
    "In Transit": 3,
    Received: 4,
    Testing: 5,
    "Tech Verified": 6,
    "Doctor Review": 6,
    Released: 7,
    Rejected: 7,
  };
  const activeStep = stepMap[status] || 1;
  const segs = [];
  for (let i = 1; i <= 7; i++) {
    let cls = "progress-seg";
    if (i <= activeStep) {
      if (status === "Released") cls += " released";
      else if (status === "Rejected") cls += " rejected";
      else if (status === "Doctor Review" && i === 6) cls += " doctor";
      else cls += " done";
    }
    segs.push(`<div class="${cls}"></div>`);
  }
  return `<div class="progress-track" title="Stage ${activeStep} of 7">${segs.join("")}</div>`;
}

// -------- TAB 1: HOME COLLECTION --------
function renderHomeTab() {
  const homeSamples = state.samples.filter((s) => s.channel === "home");
  const container = document.getElementById("tab-home");

  container.innerHTML = `
    <div class="guide-bar">
      <div>
        <div class="guide-title">Home Collection (Offline-First)</div>
        <div class="guide-desc">Your morning visits are cached on lab Wi-Fi. Tap once to bind a QR sticker &amp; collect—even offline.</div>
      </div>
      <div class="btn-row">
        <button class="btn ${state.offlineMode ? "warn" : "soft"}" onclick="toggleOffline()">
          ${state.offlineMode ? "📡 Offline: ON" : "📶 Online"}
        </button>
        <button class="btn ok" onclick="syncOfflineQueue()" ${state.offlineQueue.length === 0 ? "disabled" : ""}>
          Sync (${state.offlineQueue.length})
        </button>
        <button class="btn soft" onclick="simulateDuplicateRetry()">
          Test Duplicate
        </button>
      </div>
    </div>

    ${state.offlineQueue.length > 0
      ? `<div class="toast warn">Queued offline: ${state.offlineQueue.map((e) => `<strong>${e.sampleId}</strong>`).join(", ")} — will sync automatically when signal returns.</div>`
      : ""}

    <div class="grid-2">
      ${homeSamples.map((s) => `
        <div class="card">
          <div class="card-top">
            <div>
              <h3 class="card-title">${s.patientLabel}</h3>
              <div class="meta">${s.id} · QR: <code>${s.qrCode || "unbound"}</code></div>
            </div>
            <span class="badge ${badgeClass(s.status)}">${s.status}</span>
          </div>
          ${renderProgressBar(s.status)}
          <div class="small" style="margin-bottom:14px;">
            Tests: ${s.tests.map((t) => TEST_CATALOG[t.code].plainName).join(", ")}
          </div>
          ${s.status === "Registered"
            ? `<button class="btn primary-action" onclick="collectSample('${s.id}', 'SMP-2001')">
                 📷 Scan QR (SMP-2001) &amp; Collect
               </button>
               <div class="exception-row">
                 <span class="exception-label">Camera failed?</span>
                 <input id="manual-qr-${s.id}" type="text" placeholder="e.g. 2001" maxlength="10" style="width:92px; padding:6px 9px; border:1px solid var(--border); border-radius:7px; font-size:0.82rem;" />
                 <button class="btn soft" onclick="collectManualCode('${s.id}')">Bind Code</button>
                 <button class="btn danger-soft" onclick="collectSample('${s.id}', 'SMP-2002')">Try Duplicate (2002)</button>
               </div>`
            : s.status === "Collected"
            ? `<button class="btn primary-action ok" onclick="markInTransit('${s.id}')">
                 🛵 Mark In Transit to Lab
               </button>`
            : `<div class="eta-strip">
                 <span class="small">Handed off to lab</span>
                 <strong>${s.status}</strong>
               </div>`}
        </div>
      `).join("")}
    </div>
  `;
}

// -------- TAB 2: LAB TECH KIOSK (GUIDED SINGLE PRIMARY ACTION) --------
function getPrimaryLabAction(sample) {
  const hasAbnormalUnapproved = sample.tests.some((t) => t.isAbnormal && !t.doctorApproved);
  if (hasAbnormalUnapproved) {
    return { label: "👨‍⚕️ Doctor Approve & Unlock", type: "DOCTOR_APPROVE", cls: "warn" };
  }
  switch (sample.status) {
    case "Registered":
    case "Collected":
    case "In Transit":
      return { label: "Receive Sample at Lab", type: "RECEIVE", cls: "" };
    case "Received":
      return { label: "Start Testing on Analyzer", type: "START_TESTING", cls: "" };
    case "Testing":
      return { label: "✓ Verify Normal Result", type: "VERIFY_NORMAL", cls: "ok" };
    case "Tech Verified":
      return { label: "Release Final Report", type: "RELEASE", cls: "ok" };
    default:
      return null;
  }
}

function renderLabTab() {
  const container = document.getElementById("tab-lab");
  container.innerHTML = `
    <div class="guide-bar">
      <div>
        <div class="guide-title">Lab Tech Kiosk (Glove-Friendly)</div>
        <div class="guide-desc">Each card shows <strong>one obvious next step</strong>. Exceptions are separated below so you never mis-tap with gloves.</div>
      </div>
    </div>

    <div class="grid-2">
      ${state.samples.map((s) => {
        const primary = getPrimaryLabAction(s);
        const hasAbnormalUnapproved = s.tests.some((t) => t.isAbnormal && !t.doctorApproved);
        const isTerminal = s.status === "Released" || s.status === "Rejected";

        return `
          <div class="card">
            <div class="card-top">
              <div>
                <h3 class="card-title">${s.id} · ${s.qrCode ? `<code>${s.qrCode}</code>` : "No QR"}</h3>
                <div class="meta">${s.patientLabel}</div>
              </div>
              <span class="badge ${badgeClass(s.status)}">${s.status}</span>
            </div>

            ${renderProgressBar(s.status)}

            <div class="eta-strip">
              <div>
                <div class="small">Live ETA${s.bottleneckTest ? ` · slowest: <strong>${s.bottleneckTest}</strong>` : ""}</div>
                <div class="eta-time">${s.status === "Rejected" ? "Paused (Recollect)" : formatTime(s.currentEtaTs)}</div>
              </div>
              <div class="small" style="text-align:right;">
                ${s.tests.map((t) => `${t.code}${t.retestCount ? ` (×${t.retestCount} retest)` : ""}${t.isAbnormal ? (t.doctorApproved ? " ✓" : " 🔒") : ""}${t.etaTs ? ` · <strong>${formatTime(t.etaTs)}</strong>` : ""}`).join("<br/>")}
              </div>
            </div>

            ${primary
              ? `<button class="btn primary-action ${primary.cls}" onclick="techAction('${s.id}', '${primary.type}')">${primary.label}</button>`
              : `<div class="small" style="text-align:center; padding:8px 0;">No further actions — <strong>${s.status}</strong></div>`}

            ${!isTerminal
              ? `<div class="exception-row">
                   <span class="exception-label">Exceptions</span>
                   ${s.tests.length > 1
                     ? `<select id="exc-test-${s.id}" aria-label="Select test" style="padding:6px 8px; border:1px solid var(--border); border-radius:7px; font-size:0.8rem; background:#fff; font-weight:600;">
                          ${s.tests.map((t) => `<option value="${t.code}" ${t.code === s.bottleneckTest ? "selected" : ""}>${t.code}</option>`).join("")}
                        </select>`
                     : ""}
                   <button class="btn warn-soft" onclick="techActionWithSelectedTest('${s.id}', 'FLAG_RETEST')">Re-test</button>
                   ${!hasAbnormalUnapproved
                     ? `<button class="btn danger-soft" onclick="techActionWithSelectedTest('${s.id}', 'MARK_ABNORMAL')">Flag Abnormal</button>`
                     : `<button class="btn danger-soft" onclick="techAction('${s.id}', 'RELEASE')">Test Release Lock</button>`}
                   <button class="btn danger-soft" onclick="techAction('${s.id}', 'REJECT')">Reject</button>
                 </div>`
              : ""}
          </div>
        `;
      }).join("")}
    </div>
  `;
}

// -------- TAB 3: FRONT DESK (ALERTS & ETA MATH) --------
function renderDeskTab() {
  const container = document.getElementById("tab-desk");
  const alerts = [];

  for (const s of state.samples) {
    if (s.status === "Rejected") {
      alerts.push({ level: "err", title: `Recollect Needed — ${s.id}`, text: `${s.patientLabel} was rejected (${s.rejectionReason}). Call to schedule a free home recollection.` });
    }
    if (s.status === "In Transit" && s.inTransitSince && (DEMO_NOW - s.inTransitSince) > 90 * 60000) {
      const mins = Math.round((DEMO_NOW - s.inTransitSince) / 60000);
      alerts.push({ level: "warn", title: `Transit Delay — ${s.id}`, text: `${s.patientLabel} has been in transit for ${mins} mins (limit: 90 min). Check with phlebotomist.` });
    }
    if (s.status === "Doctor Review") {
      alerts.push({ level: "warn", title: `Doctor Lock — ${s.id}`, text: `${s.patientLabel} is waiting for pathologist approval before release.` });
    }
  }

  container.innerHTML = `
    <div class="guide-bar">
      <div>
        <div class="guide-title">Front Desk — Exception Board &amp; Live ETAs</div>
        <div class="guide-desc">Updates automatically from field &amp; lab taps. No manual tracking required.</div>
      </div>
      <span class="badge ${alerts.length ? "Doctor" : "Released"}">${alerts.length} Active Alert(s)</span>
    </div>

    ${alerts.length > 0
      ? `<div class="card">${alerts.map((a) => `<div class="alert-card ${a.level === "warn" ? "warn" : ""}"><div><strong>${a.title}:</strong> ${a.text}</div></div>`).join("")}</div>`
      : `<div class="toast ok">All samples moving smoothly — zero bottlenecks.</div>`}

    ${state.samples.map((s) => `
      <div class="card">
        <div class="card-top">
          <div>
            <h3 class="card-title">${s.id} — ${s.patientLabel}</h3>
            <div class="meta">Final ETA: <strong>${s.status === "Rejected" ? "Paused" : formatTime(s.currentEtaTs)}</strong>${s.bottleneckTest ? ` (driven by ${s.bottleneckTest})` : ""}</div>
          </div>
          <span class="badge ${badgeClass(s.status)}">${s.status}</span>
        </div>
        <div class="grid-2">
          ${s.tests.map((t) => `
            <div class="eta-breakdown">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <strong>${TEST_CATALOG[t.code].plainName}</strong>
                <strong>${formatTime(t.etaTs)}</strong>
              </div>
              <div class="small">${TEST_CATALOG[t.code].type} test</div>
              <ul>${t.etaBreakdown.map((step) => `<li>${step}</li>`).join("")}</ul>
            </div>
          `).join("")}
        </div>
      </div>
    `).join("")}
  `;
}

// -------- TAB 4: PATIENT VIEW --------
function renderPatientTab() {
  const container = document.getElementById("tab-patient");
  const sample = state.samples.find((s) => s.id === state.selectedPatientId) || state.samples[0];
  const latestEvent = state.auditLog.find((e) => e.sampleId === sample.id && e.patientSafeMessage);

  const plainMessage = latestEvent
    ? latestEvent.patientSafeMessage
    : sample.status === "In Transit"
    ? "Your sample is on its way to our laboratory."
    : sample.status === "Testing"
    ? "Your sample is currently being tested in our lab."
    : "Your booking is confirmed and moving smoothly.";

  container.innerHTML = `
    <div class="patient-shell">
      <div style="text-align:center; margin-bottom:14px;">
        <label class="small">Preview patient: </label>
        <select id="patientSelect" style="padding:7px 12px; border-radius:8px; border:1px solid var(--border); background:#fff;">
          ${state.samples.map((s) => `<option value="${s.id}" ${s.id === sample.id ? "selected" : ""}>/track/${s.patientToken} (${s.id})</option>`).join("")}
        </select>
      </div>

      <div class="patient-card">
        <div class="small">Private tracking link · No name or lab values shown</div>
        <div style="margin:14px 0 8px;">
          <span class="badge ${badgeClass(sample.status)}">${sample.status === "Rejected" ? "Recollection Needed" : sample.status}</span>
        </div>
        <div class="patient-eta-big">
          ${sample.status === "Rejected" ? "Fresh Sample Needed" : formatTime(sample.currentEtaTs)}
        </div>
        <div class="small">Expected Report Time</div>
        ${renderProgressBar(sample.status)}
        <p style="color:#334155; font-size:0.95rem; margin:16px 0;">${plainMessage}</p>
        <div class="eta-breakdown" style="text-align:left;">
          <strong>Tests included:</strong>
          <ul>
            ${sample.tests.map((t) => `<li>${TEST_CATALOG[t.code].plainName}</li>`).join("")}
          </ul>
        </div>
      </div>
    </div>
  `;

  document.getElementById("patientSelect").addEventListener("change", (e) => {
    state.selectedPatientId = e.target.value;
    renderPatientTab();
  });
}

function renderAuditLog() {
  const el = document.getElementById("auditLog");
  const countEl = document.getElementById("auditCount");
  countEl.textContent = `${state.auditLog.length} event${state.auditLog.length === 1 ? "" : "s"}`;

  if (state.auditLog.length === 0) {
    el.innerHTML = `<div class="log-item small">No events yet. Tap any button above to see idempotency &amp; safety logs.</div>`;
    return;
  }
  el.innerHTML = state.auditLog.map((entry) => `
    <div class="log-item ${entry.blocked ? "blocked" : ""}">
      <strong>[${entry.sampleId}]</strong> ${entry.fromStatus} → <strong>${entry.toStatus}</strong>
      · ${entry.internalReason}
      <span class="small">(${entry.clientEventId})</span>
    </div>
  `).join("");
}

function renderAll() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === state.activeTab);
  });
  ["home", "lab", "desk", "patient"].forEach((tab) => {
    document.getElementById(`tab-${tab}`).classList.toggle("hidden", state.activeTab !== tab);
  });
  renderHomeTab();
  renderLabTab();
  renderDeskTab();
  renderPatientTab();
  renderAuditLog();
}

// Global Handlers
window.toggleOffline = () => {
  state.offlineMode = !state.offlineMode;
  renderAll();
};
window.syncOfflineQueue = syncOfflineQueue;
window.simulateDuplicateRetry = simulateDuplicateRetry;

window.collectSample = (sampleId, qrCode) => {
  dispatchEvent({
    clientEventId: generateUUID(),
    sampleId,
    type: "BIND_AND_COLLECT",
    qrCode,
    actorRole: "phlebotomist",
    timestamp: Date.now(),
  });
};

// Manual short-code fallback when phone camera fails or sticker is damaged
window.collectManualCode = (sampleId) => {
  const input = document.getElementById(`manual-qr-${sampleId}`);
  const raw = (input ? input.value : "").trim().toUpperCase();
  if (!raw) {
    showToast("Enter the 4-digit code printed under the QR sticker (e.g. 2001).", "warn");
    return;
  }
  const normalized = raw.startsWith("SMP-") ? raw : `SMP-${raw}`;
  window.collectSample(sampleId, normalized);
};

window.markInTransit = (sampleId) => {
  dispatchEvent({
    clientEventId: generateUUID(),
    sampleId,
    type: "MARK_IN_TRANSIT",
    actorRole: "phlebotomist",
    timestamp: Date.now(),
  });
};

window.techAction = (sampleId, type, testCode) => {
  dispatchEvent({
    clientEventId: generateUUID(),
    sampleId,
    type,
    testCode,
    actorRole: type === "DOCTOR_APPROVE" ? "doctor" : "technician",
    reason: type === "REJECT" ? "Hemolyzed / insufficient volume" : undefined,
    timestamp: Date.now(),
  }, true);
};

// Reads the selected test from the multi-test exception dropdown (if present)
window.techActionWithSelectedTest = (sampleId, type) => {
  const select = document.getElementById(`exc-test-${sampleId}`);
  const testCode = select ? select.value : undefined;
  window.techAction(sampleId, type, testCode);
};

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.activeTab = btn.dataset.tab;
    renderAll();
  });
});

document.getElementById("resetBtn").addEventListener("click", () => {
  state.samples = createInitialSamples();
  state.auditLog = [];
  state.processedEventIds = new Set();
  state.offlineMode = false;
  state.offlineQueue = [];
  state.lastEventCopy = null;
  recalculateAllETAs(state.samples, DEMO_NOW);
  showToast("Demo reset to 10:15 AM.", "ok");
  renderAll();
});

renderAll();
