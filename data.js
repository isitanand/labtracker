// Mocked seed data for SwaVid Scenario B — Diagnostic Lab Tracker
// Note: Clearly marked as synthetic/mocked data (no real patient information).

const TEST_CATALOG = {
  CBC: {
    code: "CBC",
    plainName: "Complete Blood Count",
    type: "continuous",
    baseDurationMins: 120,
    batchTimes: [], // Runs continuously as samples arrive
    docReviewBufferMins: 45,
  },
  LIPID: {
    code: "LIPID",
    plainName: "Cholesterol Profile",
    type: "continuous",
    baseDurationMins: 150,
    batchTimes: [],
    docReviewBufferMins: 45,
  },
  VIT_D: {
    code: "VIT_D",
    plainName: "Vitamin D Test",
    type: "batch",
    baseDurationMins: 180,
    batchTimes: ["11:00", "16:00"], // Runs twice a day
    cutoffBufferMins: 30, // Must arrive 30 mins before batch starts
    docReviewBufferMins: 60,
  },
  TSH: {
    code: "TSH",
    plainName: "Thyroid Test",
    type: "batch",
    baseDurationMins: 150,
    batchTimes: ["10:30", "15:30"],
    cutoffBufferMins: 30,
    docReviewBufferMins: 60,
  },
};

// Helper to build a Date for today at HH:MM (used for realistic demo math)
function todayAt(hours, mins) {
  const d = new Date();
  d.setHours(hours, mins, 0, 0);
  return d.getTime();
}

// Simulated "current lab clock" fixed at 10:15 AM so batch cutoffs are super clear in demo
const DEMO_NOW = todayAt(10, 15);

function createInitialSamples() {
  return [
    {
      id: "BK-101",
      qrCode: null, // Not yet bound — waiting for Home Collection phlebotomist
      patientToken: "trk-9a81f",
      patientLabel: "Patient A (Home Visit — Sector 14)",
      channel: "home",
      status: "Registered",
      createdAt: todayAt(9, 10),
      lastUpdatedAt: todayAt(9, 10),
      inTransitSince: null,
      rejectionReason: null,
      tests: [
        { code: "CBC", status: "Registered", isAbnormal: false, doctorApproved: false, retestCount: 0, etaTs: null, etaBreakdown: [] },
        { code: "VIT_D", status: "Registered", isAbnormal: false, doctorApproved: false, retestCount: 0, etaTs: null, etaBreakdown: [] },
      ],
    },
    {
      id: "BK-102",
      qrCode: "SMP-2002",
      patientToken: "trk-4b72c",
      patientLabel: "Patient B (Walk-in)",
      channel: "walk_in",
      status: "Received",
      createdAt: todayAt(9, 30),
      lastUpdatedAt: todayAt(9, 50),
      inTransitSince: null,
      rejectionReason: null,
      tests: [
        { code: "CBC", status: "Received", isAbnormal: false, doctorApproved: false, retestCount: 0, etaTs: null, etaBreakdown: [] },
      ],
    },
    {
      id: "BK-103",
      qrCode: "SMP-2003",
      patientToken: "trk-7c19d",
      patientLabel: "Patient C (Clinic Referral)",
      channel: "clinic",
      status: "Testing",
      createdAt: todayAt(8, 15),
      lastUpdatedAt: todayAt(9, 45),
      inTransitSince: null,
      rejectionReason: null,
      tests: [
        { code: "LIPID", status: "Testing", isAbnormal: false, doctorApproved: false, retestCount: 0, etaTs: null, etaBreakdown: [] },
        { code: "TSH", status: "Testing", isAbnormal: false, doctorApproved: false, retestCount: 0, etaTs: null, etaBreakdown: [] },
      ],
    },
    {
      id: "BK-104",
      qrCode: "SMP-2004",
      patientToken: "trk-2e55a",
      patientLabel: "Patient D (Home Visit — Green Park)",
      channel: "home",
      status: "In Transit",
      createdAt: todayAt(7, 45),
      lastUpdatedAt: todayAt(8, 25),
      // In transit for 110 mins (> 90 min threshold -> triggers Front Desk alert!)
      inTransitSince: todayAt(8, 25),
      rejectionReason: null,
      tests: [
        { code: "CBC", status: "In Transit", isAbnormal: false, doctorApproved: false, retestCount: 0, etaTs: null, etaBreakdown: [] },
      ],
    },
  ];
}

