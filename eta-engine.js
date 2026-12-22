// Dynamic ETA Engine — Calculates realistic completion times from actual lab state.
// Under the hood:
//   1. Continuous tests (CBC, LIPID): now + queue_wait + base_duration + (retests * base_duration)
//   2. Batch tests (VIT_D, TSH):      snaps to next valid batch slot (respecting cutoff!).
//                                     Each re-test ALSO snaps to the next available batch slot + duration!
//   3. Abnormal safety:               adds mandatory Doctor Review buffer on top (never wipes out batch time!).
//   4. Sample ETA:                    max(all child test ETAs) — complete only when slowest test finishes.

function formatTime(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  const startOfDay = new Date(d);
  startOfDay.setHours(0, 0, 0, 0);
  const startOfDemo = new Date(DEMO_NOW);
  startOfDemo.setHours(0, 0, 0, 0);
  const dayDiff = Math.round((startOfDay - startOfDemo) / 86400000);
  const timeStr = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
  if (dayDiff === 0) return timeStr;
  if (dayDiff === 1) return `Tomorrow, ${timeStr}`;
  return `Day +${dayDiff}, ${timeStr}`;
}

function getNextBatchStart(fromTs, batchTimes, cutoffBufferMins) {
  const baseDate = new Date(fromTs);
  for (const slot of batchTimes) {
    const [hh, mm] = slot.split(":").map(Number);
    const slotDate = new Date(baseDate);
    slotDate.setHours(hh, mm, 0, 0);
    const cutoffTs = slotDate.getTime() - cutoffBufferMins * 60000;
    if (fromTs <= cutoffTs) {
      return {
        slotTs: slotDate.getTime(),
        label: `${slot} batch (${formatTime(slotDate.getTime())})`,
        missedCutoff: false,
      };
    }
  }
  // All batch cutoffs for this day missed -> roll over to next day's first batch!
  const [hh, mm] = batchTimes[0].split(":").map(Number);
  const nextDay = new Date(baseDate);
  nextDay.setDate(nextDay.getDate() + 1);
  nextDay.setHours(hh, mm, 0, 0);
  return {
    slotTs: nextDay.getTime(),
    label: `${batchTimes[0]} batch (${formatTime(nextDay.getTime())})`,
    missedCutoff: true,
  };
}

function calculateTestETA(test, sample, machineQueueCount, nowTs = DEMO_NOW) {
  const meta = TEST_CATALOG[test.code];
  const steps = [];
  let cursorTs = nowTs;

  // Released? Lock ETA to release timestamp.
  if (sample.status === "Released") {
    return { etaTs: sample.lastUpdatedAt, steps: ["Report already released."] };
  }
  // Rejected? No valid ETA until fresh sample is recollected.
  if (sample.status === "Rejected") {
    return { etaTs: null, steps: ["Sample unusable — paused until free recollection."] };
  }

  // Transit buffer if sample hasn't arrived at lab yet
  if (sample.status === "Registered") {
    cursorTs += 60 * 60000;
    steps.push("Awaiting home collection & lab arrival (+60 min)");
  } else if (sample.status === "Collected" || sample.status === "In Transit") {
    cursorTs += 45 * 60000;
    steps.push("Estimated transport to lab (+45 min)");
  }

  // Already verified? Clear message, zero blank breakdown!
  if (sample.status === "Tech Verified") {
    return { etaTs: nowTs, steps: ["Testing & verification complete — ready for final release."] };
  }

  // Initial processing (skip only if sample is fully Tech Verified)
  if (sample.status !== "Tech Verified") {
    if (meta.type === "continuous") {
      const queueWaitMins = sample.status === "Testing" ? 0 : machineQueueCount * 20;
      if (queueWaitMins > 0) {
        cursorTs += queueWaitMins * 60000;
        steps.push(`Machine queue wait: ${machineQueueCount} sample(s) ahead (+${queueWaitMins} min)`);
      }
      cursorTs += meta.baseDurationMins * 60000;
      steps.push(`Base run (${meta.code}): +${meta.baseDurationMins} min`);
    } else {
      // Batch test: snap to next valid batch slot respecting cutoff
      const batch = getNextBatchStart(cursorTs, meta.batchTimes, meta.cutoffBufferMins);
      cursorTs = batch.slotTs;
      steps.push(
        batch.missedCutoff
          ? `Missed batch cutoff → rolled to ${batch.label}`
          : `Queued for ${batch.label}`
      );
      cursorTs += meta.baseDurationMins * 60000;
      steps.push(`Batch run (${meta.code}): +${meta.baseDurationMins} min`);
    }
  }

  // Re-tests:
  //   - Continuous test: runs immediately again (+ baseDurationMins per re-test)
  //   - Batch test:      MUST wait for the NEXT valid batch slot (+ baseDurationMins)!
  for (let i = 1; i <= test.retestCount; i++) {
    if (meta.type === "batch") {
      const nextBatch = getNextBatchStart(cursorTs, meta.batchTimes, meta.cutoffBufferMins);
      cursorTs = nextBatch.slotTs + meta.baseDurationMins * 60000;
      steps.push(`Re-test #${i} (${meta.code} batch): rolled to ${nextBatch.label} + ${meta.baseDurationMins} min`);
    } else {
      cursorTs += meta.baseDurationMins * 60000;
      steps.push(`Re-test #${i} (${meta.code} continuous): +${meta.baseDurationMins} min`);
    }
  }

  // Abnormal result adds mandatory Doctor Review buffer ON TOP of test completion time
  if (test.isAbnormal && !test.doctorApproved) {
    cursorTs += meta.docReviewBufferMins * 60000;
    steps.push(`Mandatory Doctor Review buffer: +${meta.docReviewBufferMins} min`);
  }

  return { etaTs: cursorTs, steps };
}

function recalculateAllETAs(samples, nowTs = DEMO_NOW) {
  const activeTestingCount = samples.filter((s) => s.status === "Testing").length;

  for (const sample of samples) {
    let maxEta = null;
    let bottleneckTest = null;

    for (const test of sample.tests) {
      const res = calculateTestETA(test, sample, activeTestingCount, nowTs);
      test.etaTs = res.etaTs;
      test.etaBreakdown = res.steps;
      if (res.etaTs !== null && (maxEta === null || res.etaTs > maxEta)) {
        maxEta = res.etaTs;
        bottleneckTest = test.code;
      }
    }

    sample.currentEtaTs = maxEta;
    sample.bottleneckTest = bottleneckTest;
  }
}
