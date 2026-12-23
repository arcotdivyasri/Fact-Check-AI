# FACTCHECK AI — Multimodal Misinformation Detection and Fact Verification System

An academic AI-ML full-stack web application that analyzes **Image + Text** submissions and **Text Only** factual claims (with optional browser **Voice Typing**) to identify false, misleading, or unsupported information using multimodal AI, EXIF metadata forensics, OCR, NLP claim extraction, real Google Search grounding, and explainable verdict synthesis.

---

## Project Overview

Misinformation frequently combines real photographs with fabricated captions, altered context, or unsubstantiated claims. **FACTCHECK AI** evaluates submissions across seven live backend stages and produces one of four evidence-based verdicts:

- **TRUE**: Reliable external evidence supports the core factual claim(s), and visual content (when provided) aligns.
- **MISLEADING**: Genuine facts or imagery are presented in an incorrect, exaggerated, unrelated, or out-of-context framing.
- **FALSE**: Reliable external evidence directly contradicts the core factual claim(s).
- **INSUFFICIENT EVIDENCE**: Available evidence is absent, ambiguous, or inadequate to support a definitive verdict.

Every verdict includes an **evidence-based confidence indicator (0–100)** reflecting source quality, consistency, and coverage—explicitly framed as an indicator rather than a statistically calibrated probability.

---

## System Architecture

```text
React Frontend (Vite + Tailwind CSS)
  ├── Mode A: Image + Text Upload (preview, format/size checks)
  ├── Mode B: Text Only Claim Input + Browser Speech Recognition
  ├── Live 7-Stage Progress Panel (NDJSON stream consumer)
  ├── Results Dashboard (verdict, confidence, EXIF, OCR, claims, sources)
  └── Verification History (Firebase Auth + Firestore CRUD)
         │
         ▼ HTTP / Multipart Upload (max 8 MB)
Express Server (`server.ts`, Port 3000)
  ├── /api/health         — Service readiness flags (no secrets exposed)
  ├── /api/verify/stream  — Live NDJSON event stream for real pipeline stages
  └── /api/verify         — Standard JSON verification endpoint
         │
         ▼ Modular Verification Engine (`server/modules/`)
  1. imageValidation.ts      — MIME allowlist, size cap, binary magic-byte checks
  2. visionAnalyzer.ts       — Gemini multimodal visual content analysis
  3. exifExtractor.ts        — exifr + image-size metadata extraction
  4. ocrProcessor.ts         — Tesseract.js OCR with graceful fallback & timeout
  5. claimAnalyzer.ts        — NLP entity, keyword, opinion/claim extraction
  6. webEvidence.ts          — Gemini Google Search grounding (verified URLs only)
  7. verdictEngine.ts        — Cross-modal comparison, strict URL allowlisting, verdict
  8. verificationPipeline.ts — Orchestrator emitting real-time stage events
```

---

## Technology Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Web Speech API (browser voice typing)
- **Backend**: Node.js 22, Express 4, Multer (memory storage; images never saved to disk)
- **AI & Grounding**: `@google/genai` SDK (`gemini-helium`) via server-side Interactions API (`ai.interactions.create`) with Google Search grounding (`tools: [{ type: 'google_search' }]`)
- **Image Processing**: `exifr` (EXIF/GPS/TIFF metadata), `image-size` (dimensions), `tesseract.js` (OCR)
- **Database & Auth**: Firebase Firestore (Enterprise Edition) & Firebase Authentication (Google Sign-In) with hardened security rules (`firestore.rules`)

---

## Installation Instructions

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` (for local development outside AI Studio):
   ```bash
   cp .env.example .env
   ```
3. Configure required environment variables (see below).

---

## Environment Variable Configuration

| Variable | Required | Description |
| :--- | :---: | :--- |
| `GEMINI_API_KEY` | Yes | Server-side Gemini API key (never exposed to browser code). |
| `APP_URL` | No | Hosted application URL (auto-injected in AI Studio). |
| `USE_VERTEX_AI` | No | Set to `true` only if demonstrating optional Vertex AI config. |
| `GOOGLE_CLOUD_PROJECT` | No | GCP project ID when `USE_VERTEX_AI=true`. |
| `GOOGLE_CLOUD_LOCATION` | No | Vertex AI region (defaults to `us-central1`). |

---

## API Setup

- **Gemini API**: Obtain a key from Google AI Studio and set `GEMINI_API_KEY` in **Settings > Secrets** (or `.env` locally).
- **Web Search Grounding**: Uses Gemini's built-in Google Search grounding tool server-side—no separate search API key is required. All displayed URLs are extracted strictly from `url_citation` annotations / `google_search_result` steps returned by the model and validated against an allowlist in `verdictEngine.ts`.

---

## Database Setup (Firebase Firestore)

- Firebase configuration is stored in `firebase-applet-config.json` (using the explicit `firestoreDatabaseId`).
- Schema documentation is defined in `firebase-blueprint.json`.
- Security rules live in `firestore.rules` and strictly isolate `/verifications/{verificationId}` documents per verified Google Auth owner (`ownerId == request.auth.uid`), reject unknown fields, validate IDs, enums, numeric bounds, and server timestamps (`request.time`), and disallow client-side updates (`allow update: if false`).
- Uploaded image binaries are **never** stored in Firestore or permanently saved on disk.

---

## Local Development

```bash
npm run dev
```

Starts the Express API server with Vite middleware on `http://localhost:3000`.

### Production Build & Start

```bash
npm run build
NODE_ENV=production npm start
```

### Type Check

```bash
npm run lint
```

---

## API Endpoints

- `GET /api/health` — Returns `{ ok, geminiConfigured, vertexConfigured, model, searchMode, ocrEngine, maxImageSizeMb, maxTextLength }`.
- `POST /api/verify/stream` — Accepts `multipart/form-data` (`mode`, `text`, optional `image`) and streams newline-delimited JSON events (`stage_start`, `stage_complete`, `stage_skipped`, `stage_error`, `complete`, `error`).
- `POST /api/verify` — Same input format; returns the final `VerificationReport` JSON object.

---

## Scope & Known Limitations

- **Supported inputs**: `Image + Text`, `Text Only`, and browser-based `Voice Typing` (speech-to-text input only). Video, audio-file, PDF, and document verification are intentionally out of scope.
- **No reverse image search**: No external reverse image search API is integrated; original publication provenance cannot be verified solely from pixel content.
- **Visual realism is not proof of authenticity**: Images that look realistic may still be manipulated, AI-generated, or taken out of context.
- **EXIF metadata availability**: Images downloaded from social media or messaging apps frequently strip camera, date, and GPS EXIF headers; absent fields are reported as `"Not Available"`.
- **Confidence scores**: Computed from evidence quality, consistency, and source diversity; they are not statistically calibrated probabilities.
- **Voice typing browser support**: Requires browser SpeechRecognition API support (best in Chrome, Edge, or Safari) and granted microphone permission.
