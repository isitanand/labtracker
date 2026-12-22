// Strict Safety-Gated State Machine + Idempotent Event Processor
// Rules:
//   1. Status can only move forward along STATUS_ORDER (no stale offline rollback!).
//   2. Duplicate clientEventId (UUID) is safely ignored (idempotency).
//   3. Duplicate QR code bound to a different booking is hard-blocked.
//   4. Abnormal result CANNOT transition to "Released" without Doctor Approval.

const STATUS_ORDER = {
  Registered: 1,
  Collected: 2,
  "In Transit": 3,
  Received: 4,
  Testing: 5,
  "Tech Verified": 6,
  "Doctor Review": 7,
  Released: 8,
  Rejected: 99, // Terminal exception state -> requires recollection
};

// Maps internal technical actions to calm, jargon-free patient messages
function getPatientSafeMessage(event) {
  switch (event.type) {
    case "BIND_AND_COLLECT":
      return "Your sample has been safely collected from home and labelled.";
    case "MARK_IN_TRANSIT":
      return "Your sample is on its way to our laboratory.";
    case "RECEIVE":
      return "Your sample has arrived at the lab and is queued for testing.";
    case "START_TESTING":
      return "Your sample is currently being tested in our lab.";
    case "FLAG_RETEST":
      return "To make sure your result is 100% accurate, our lab is running a quick double-check. Your updated time is shown below.";
    case "MARK_ABNORMAL":
      return "Your report is undergoing an extra verification step with our senior doctor for accuracy. This may add a short delay.";
    case "VERIFY_NORMAL":
      return "Testing is complete and final checks are underway.";
    case "DOCTOR_APPROVE":
      return "Our doctor has completed the review. Your report is ready to be released.";
    case "RELEASE":
      return "Your report is ready! Please collect it from the lab or check your registered billing portal.";
    case "REJECT":
      return "To give you an accurate result, we need a fresh sample. Our front-desk team will contact you shortly to arrange a free recollection.";
    default:
      return "Your sample is progressing normally.";
  }
}

function generateUUID() {
  return "evt-" + Math.random().toString(36).slice(2, 10) + "-" + Date.now().toString(36);
}

// Processes a single event safely (used by BOTH online actions and offline queue sync)
function applyEvent(state, event) {
  // 1. Idempotency check: already processed this exact clientEventId?
  if (state.processedEventIds.has(event.clientEventId)) {
    return { ok: true, skipped: true, reason: `Duplicate event ignored (idempotency key: ${event.clientEventId})` };
  }

  const sample = state.samples.find((s) => s.id === event.sampleId);
  if (!sample) {
    return { ok: false, reason: `Booking ${event.sampleId} not found.` };
  }

  const prevStatus = sample.status;

  // Helper to commit event to append-only audit log
  function record(toStatus, internalReason, blocked = false) {
    state.processedEventIds.add(event.clientEventId);
    state.auditLog.unshift({
      clientEventId: event.clientEventId,
      sampleId: sample.id,
      fromStatus: prevStatus,
      toStatus,
      actorRole: event.actorRole || "system",
      internalReason,
      patientSafeMessage: blocked ? null : getPatientSafeMessage(event),
      timestamp: event.timestamp || Date.now(),
      blocked,
    });
  }

  // Cannot mutate a Released or Rejected sample via normal forward taps
  if ((sample.status === "Released" || sample.status === "Rejected") && event.type !== "RELEASE") {
    record(sample.status, `Ignored late event '${event.type}' on terminal state '${sample.status}'`, true);
    return { ok: false, reason: `Sample is already ${sample.status}; state preserved for safety.` };
  }

  switch (event.type) {
    case "BIND_AND_COLLECT": {
      const qr = (event.qrCode || "").trim().toUpperCase();
      if (!qr) return { ok: false, reason: "QR code cannot be empty." };
      // Duplicate QR collision check across other bookings
      const conflict = state.samples.find((s) => s.qrCode === qr && s.id !== sample.id);
      if (conflict) {
        record(sample.status, `BLOCKED: QR ${qr} already bound to ${conflict.id}`, true);
        return { ok: false, reason: `SAFETY BLOCK: Sticker ${qr} is already linked to ${conflict.id}! Use a fresh sticker.` };
      }
      // Out-of-order protection
      if (STATUS_ORDER[sample.status] > STATUS_ORDER.Collected) {
        record(sample.status, `Out-of-order offline event logged (kept status at ${sample.status})`);
        return { ok: true, skipped: true, reason: `Late offline event logged safely without reverting ${sample.status}.` };
      }
      sample.qrCode = qr;
      sample.status = "Collected";
      sample.lastUpdatedAt = Date.now();
      record("Collected", `Bound sticker ${qr} to ${sample.id} & marked Collected`);
      return { ok: true };
    }

    case "MARK_IN_TRANSIT": {
      if (STATUS_ORDER[sample.status] >= STATUS_ORDER["In Transit"]) {
        record(sample.status, `Out-of-order / already past In Transit (kept ${sample.status})`);
        return { ok: true, skipped: true, reason: `Sample already at ${sample.status}; state not reverted.` };
      }
      sample.status = "In Transit";
      sample.inTransitSince = DEMO_NOW;
      sample.lastUpdatedAt = Date.now();
      record("In Transit", "Phlebotomist left for lab");
      return { ok: true };
    }

    case "RECEIVE": {
      sample.status = "Received";
      sample.inTransitSince = null;
      sample.lastUpdatedAt = Date.now();
      record("Received", "QR scanned at lab intake desk");
      return { ok: true };
    }

    case "START_TESTING": {
      sample.status = "Testing";
      sample.lastUpdatedAt = Date.now();
      record("Testing", "Loaded onto analyzer");
      return { ok: true };
    }

    case "FLAG_RETEST": {
      // Target specified testCode, or the current bottleneck (slowest) test so ETA updates visibly
      const target =
        sample.tests.find((t) => t.code === event.testCode) ||
        sample.tests.find((t) => t.code === sample.bottleneckTest) ||
        sample.tests[0];
      target.retestCount += 1;
      sample.status = "Testing";
      sample.lastUpdatedAt = Date.now();
      record("Testing", `Re-test #${target.retestCount} flagged on ${target.code} (suspicious reading)`);
      return { ok: true };
    }

    case "MARK_ABNORMAL": {
      const target =
        sample.tests.find((t) => t.code === event.testCode) ||
        sample.tests.find((t) => t.code === sample.bottleneckTest) ||
        sample.tests[0];
      target.isAbnormal = true;
      target.doctorApproved = false;
      sample.status = "Doctor Review";
      sample.lastUpdatedAt = Date.now();
      record("Doctor Review", `Critical/abnormal value on ${target.code} — LOCKED for pathologist review`);
      return { ok: true };
    }

    case "VERIFY_NORMAL": {
      const hasPendingAbnormal = sample.tests.some((t) => t.isAbnormal && !t.doctorApproved);
      if (hasPendingAbnormal) {
        record(sample.status, "BLOCKED: Cannot mark Verified Normal while abnormal test awaits Doctor Review", true);
        return { ok: false, reason: "SAFETY BLOCK: Abnormal test requires Doctor Review first." };
      }
      sample.status = "Tech Verified";
      sample.lastUpdatedAt = Date.now();
      record("Tech Verified", "Technician verified results");
      return { ok: true };
    }

    case "DOCTOR_APPROVE": {
      sample.tests.forEach((t) => {
        if (t.isAbnormal) t.doctorApproved = true;
      });
      sample.status = "Tech Verified";
      sample.lastUpdatedAt = Date.now();
      record("Tech Verified", "Pathologist reviewed & signed off abnormal result");
      return { ok: true };
    }

    case "RELEASE": {
      // HARD SAFETY GATE: Never release an unapproved abnormal report!
      const blockedTest = sample.tests.find((t) => t.isAbnormal && !t.doctorApproved);
      if (blockedTest) {
        record(sample.status, `HARD BLOCK: Attempted to release abnormal ${blockedTest.code} without Doctor Review`, true);
        return {
          ok: false,
          reason: `SAFETY LOCK (403): Cannot release report! ${blockedTest.code} is flagged abnormal and requires Doctor Approval.`,
        };
      }
      if (sample.status !== "Tech Verified") {
        record(sample.status, `BLOCKED: Cannot release from '${sample.status}' without Tech Verification`, true);
        return {
          ok: false,
          reason: `SAFETY LOCK: Sample must be 'Tech Verified' before release (currently '${sample.status}').`,
        };
      }
      sample.status = "Released";
      sample.lastUpdatedAt = Date.now();
      record("Released", "Final verified report released to patient");
      return { ok: true };
    }

    case "REJECT": {
      sample.status = "Rejected";
      sample.rejectionReason = event.reason || "Hemolyzed / insufficient volume";
      sample.lastUpdatedAt = Date.now();
      record("Rejected", `Sample rejected (${sample.rejectionReason}) — Front Desk alerted for free recollect`);
      return { ok: true };
    }

    default:
      return { ok: false, reason: `Unknown event type: ${event.type}` };
  }
}

