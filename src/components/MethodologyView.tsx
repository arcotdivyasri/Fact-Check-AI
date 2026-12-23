import React from 'react';
import {
  Camera,
  Eye,
  FileSearch,
  Globe,
  Scale,
  ScanText,
  ShieldCheck,
} from 'lucide-react';

const STAGES = [
  {
    step: '01',
    title: 'Visual Content Analysis',
    desc: 'Gemini multimodal vision describes visible objects, people, surroundings, signage, and observable inconsistencies without assuming realism implies authenticity.',
    Icon: Eye,
  },
  {
    step: '02',
    title: 'EXIF Metadata Extraction',
    desc: 'Parses embedded TIFF, EXIF, and GPS headers using exifr and image-size. Unavailable dates, camera models, or coordinates are explicitly marked Not Available.',
    Icon: Camera,
  },
  {
    step: '03',
    title: 'OCR Embedded Text Scan',
    desc: 'Runs Tesseract.js locally on the server to extract text printed inside screenshots, banners, or memes. Continues gracefully if no embedded text is found.',
    Icon: ScanText,
  },
  {
    step: '04',
    title: 'NLP & Factual Claim Extraction',
    desc: 'Preprocesses captions and OCR text to extract atomic verifiable claims, separate opinions, tag named entities, dates, locations, and build neutral search queries.',
    Icon: FileSearch,
  },
  {
    step: '05',
    title: 'Web Evidence Retrieval',
    desc: 'Uses server-side Google Search grounding to retrieve real external webpages, prioritizing government, official, academic, fact-check, and established news sources.',
    Icon: Globe,
  },
  {
    step: '06',
    title: 'Multimodal Evidence Comparison',
    desc: 'Cross-examines user text, visual observations, OCR text, EXIF fields, and retrieved sources to surface contextual, date, geographical, or image–caption discrepancies.',
    Icon: Scale,
  },
  {
    step: '07',
    title: 'Explainable Verdict Synthesis',
    desc: 'Generates one of four verdicts with an evidence-based confidence indicator (0–100), rationale, strict citation allowlisting, and explicit limitations.',
    Icon: ShieldCheck,
  },
];

const VERDICTS = [
  {
    name: 'TRUE',
    color: 'text-emerald-800',
    desc: 'Reliable external evidence supports the important factual claims, and visual context (when supplied) is consistent.',
  },
  {
    name: 'MISLEADING',
    color: 'text-amber-800',
    desc: 'The content contains real facts or authentic imagery presented in an incorrect, exaggerated, unrelated, or out-of-context framing.',
  },
  {
    name: 'FALSE',
    color: 'text-red-800',
    desc: 'Reliable external evidence directly contradicts the core factual claims asserted in the submission.',
  },
  {
    name: 'INSUFFICIENT EVIDENCE',
    color: 'text-slate-700',
    desc: 'Available sources or context are absent, single-source, ambiguous, or inconclusive. The system avoids forcing a verdict when proof is lacking.',
  },
];

export const MethodologyView: React.FC<{
  model: string;
  vertexConfigured: boolean;
}> = ({ model, vertexConfigured }) => {
  return (
    <div className="space-y-8 max-w-5xl mx-auto fc-enter">
      <section className="space-y-2">
        <h2 className="text-2xl font-bold text-slate-900 tracking-tight">
          Verification Methodology & Architecture
        </h2>
        <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-3xl">
          FACTCHECK AI combines computer vision, header forensics, OCR, NLP claim decomposition, and live Google Search grounding to evaluate multimodal misinformation transparently.
        </p>
      </section>

      <section className="bg-[#F3F0FA] border border-slate-200 rounded-xl p-5 sm:p-7 space-y-5 fc-card-soft">
        <h3 className="text-base font-semibold text-slate-900 border-b border-slate-100 pb-3">
          Seven-Stage Verification Pipeline
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6">
          {STAGES.map(({ step, title, desc, Icon }) => (
            <div key={step} className="flex items-start gap-3.5 p-2.5 -m-2.5 rounded-xl border border-transparent fc-card">
              <div className="w-8 h-8 rounded-lg bg-[#E7E6F4] border border-slate-200 flex items-center justify-center shrink-0 text-slate-700 mt-0.5">
                <Icon className="w-4 h-4" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-semibold text-slate-900">
                  {step}. {title}
                </h4>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-[#F3F0FA] border border-slate-200 rounded-xl p-5 sm:p-7 space-y-4 fc-card-soft fc-enter-delayed">
        <h3 className="text-base font-semibold text-slate-900 border-b border-slate-100 pb-3">
          Verdict Definitions
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          {VERDICTS.map((v) => (
            <div
              key={v.name}
              className={`space-y-1 p-3 -m-1 rounded-xl border border-transparent fc-card ${
                v.name === 'TRUE'
                  ? 'fc-card-mint'
                  : v.name === 'MISLEADING' || v.name === 'FALSE'
                  ? 'fc-card-peach'
                  : ''
              }`}
            >
              <h4 className={`text-sm font-bold ${v.color}`}>{v.name}</h4>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{v.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-[#F5F5FC] border border-slate-200 rounded-xl p-5 sm:p-7 grid grid-cols-1 md:grid-cols-2 gap-6 fc-card-soft fc-enter-late">
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-900">System Stack & Privacy</h3>
          <ul className="space-y-1.5 text-xs sm:text-sm text-slate-600 list-disc pl-5 leading-relaxed">
            <li>Active reasoning model: <span className="font-mono text-slate-800">{model}</span></li>
            <li>Web retrieval: Google Search grounding with strict citation URL validation</li>
            <li>Optional Vertex AI integration: {vertexConfigured ? 'Enabled via server environment' : 'Off (using standard server-side Gemini API)'}</li>
            <li>History storage: Private per-user Firebase Firestore documents (no image binaries persisted)</li>
          </ul>
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-900">Explicit Scope & Limitations</h3>
          <ul className="space-y-1.5 text-xs sm:text-sm text-slate-600 list-disc pl-5 leading-relaxed">
            <li>No external reverse image search API is integrated; original image provenance cannot be verified from pixels alone.</li>
            <li>Confidence scores (0–100) are evidence-based indicators, not statistically calibrated probabilities.</li>
            <li>Social media images commonly strip EXIF headers; absent metadata is not proof of manipulation.</li>
            <li>Scoped to Image + Text, Text Only, and browser voice typing (no video, audio-file, or PDF verification).</li>
          </ul>
        </div>
      </section>
    </div>
  );
};
