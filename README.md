# LabTrack — Scenario B: Diagnostic Laboratory

**Live Demo:** https://labtracker-mu.vercel.app/ · **Loom Walkthrough:** https://www.loom.com/share/2a3739f0025f480eb2170584eaf82987

## 1. Problem Selected
Patients get anxious because front desks give guesswork ETAs, lab staff cannot quickly see where delayed samples are stuck, and releasing a wrong report is far worse than releasing a late one.

I focused on one tight loop: **live, accurate ETAs backed by a safety-gated, offline-first sample workflow.**

## 2. Primary Users
- **Home-collection phlebotomists:** Low-cost Android, patchy internet, 1-tap QR binding.
- **Lab technicians:** Gloved hands, single primary action per card, separated exceptions.
- **Front desk & patients:** Auto-fired alerts (no manual tracking) and plain-language status links.

## 3. What I Chose Not to Solve
- **Billing / payments:** The lab already has billing software.
- **QR printing software:** Treated as existing label printers or pre-printed sticker rolls.
- **Live GPS tracking:** Overkill for one neighbourhood lab; a `>90 min` transit alert handles delays.

## 4. Assumptions & Mocked Data
- All sample/booking records in `data.js` are synthetic (no real patient data).
- Lab clock is fixed at **10:15 AM** so batch cutoffs (`VIT_D` 11:00/16:00, `TSH` 10:30/15:30) are easy to inspect.
- Home visits are cached on lab Wi-Fi before leaving ("Morning Sync").

## 5. How It Works End-to-End

```mermaid
flowchart LR
    A["Registered"] --> B["Collected"]
    B --> C["In Transit"]
    C --> D["Received"]
    D --> E["Testing"]
    E -->|"Re-test"| E
    E -->|"Unusable"| X["Rejected (Alert Front Desk)"]
    E --> F["Tech Verified"]
    E -->|"Abnormal"| G["Doctor Review (Locked)"]
    G -->|"Approved"| F
    F --> H["Released"]
```

- **Dynamic ETA (`eta-engine.js`):** Continuous tests add queue wait + duration; batch tests snap to the next valid batch slot (including on re-tests). Abnormal results add a Doctor Review buffer. Sample ETA = `max(all child tests)`.
- **Safety & Reliability (`state-machine.js`):** UUID idempotency, out-of-order offline protection, duplicate QR collision block (with 4-digit manual fallback), per-test exception targeting, and a hard `403` lock preventing release of unapproved abnormal results.

## 6. How to Run
Open `index.html` in any browser (zero build or install required), or deploy the folder directly to Vercel.

## 7. With 5 Additional Hours
1. Replace in-memory state with a Postgres/SQLite backend and `UNIQUE(client_event_id)` constraints.
2. Integrate a real camera QR scanner (`html5-qrcode`) for field and lab devices.
3. Add WhatsApp/SMS notifications for delays, recollections, and report releases.
