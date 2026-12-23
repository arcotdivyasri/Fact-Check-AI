import crypto from 'node:crypto';
import { APP_MODEL, FALLBACK_MODEL, formatGeminiError, isAbortError } from '../config.ts';
import type {
  ExifMetadataResult,
  InputMode,
  OcrResult,
  StageKey,
  StreamEvent,
  VerificationReport,
  VisualAnalysisResult,
} from '../../src/types/verification.ts';
import { analyzeImageContent } from './visionAnalyzer.ts';
import { extractExifMetadata } from './exifExtractor.ts';
import { extractEmbeddedText } from './ocrProcessor.ts';
import { analyzeClaims } from './claimAnalyzer.ts';
import { retrieveWebEvidence } from './webEvidence.ts';
import { compareAndGenerateVerdict } from './verdictEngine.ts';
import type { ValidatedImage } from './imageValidation.ts';

const STAGE_LABELS: Record<StageKey, string> = {
  image_analysis: 'Analysing uploaded image...',
  exif_extraction: 'Extracting image metadata...',
  ocr_extraction: 'Extracting embedded text...',
  claim_analysis: 'Analysing caption and factual claims...',
  web_search: 'Searching external web sources...',
  evidence_comparison: 'Comparing available evidence...',
  verdict_generation: 'Generating final verification verdict...',
};

export interface PipelineInput {
  mode: InputMode;
  text: string;
  image: ValidatedImage | null;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('Verification was cancelled.');
    err.name = 'AbortError';
    throw err;
  }
}

export async function runVerificationPipeline(
  input: PipelineInput,
  onEvent: (event: StreamEvent) => void,
  signal?: AbortSignal
): Promise<VerificationReport> {
  const id = `fc_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const isImageMode = input.mode === 'image_text' && input.image !== null;

  let visualAnalysis: VisualAnalysisResult | null = null;
  let exifMetadata: ExifMetadataResult | null = null;
  let ocrResult: OcrResult | null = null;
  const modelsUsed = new Set<string>();
  let fallbackUsed = false;

  const recordModel = (model: string | undefined, fellBack?: boolean) => {
    if (!model || model === 'none' || model.startsWith('deterministic')) return;
    modelsUsed.add(model);
    if (fellBack) fallbackUsed = true;
  };

  const emitStageFailure = (stage: StageKey, err: unknown) => {
    if (isAbortError(err)) {
      onEvent({
        type: 'stage_error',
        stage,
        label: STAGE_LABELS[stage],
        detail: 'Cancelled before stage completed.',
      });
      return;
    }
    const formatted = formatGeminiError(err);
    onEvent({
      type: 'stage_error',
      stage,
      label: STAGE_LABELS[stage],
      detail: formatted.message,
    });
  };

  // Stages 1-3: Run Image Visual Analysis, EXIF Extraction, and OCR in parallel
  if (isImageMode && input.image) {
    throwIfAborted(signal);
    const img = input.image;

    onEvent({ type: 'stage_start', stage: 'image_analysis', label: STAGE_LABELS.image_analysis });
    onEvent({ type: 'stage_start', stage: 'exif_extraction', label: STAGE_LABELS.exif_extraction });
    onEvent({ type: 'stage_start', stage: 'ocr_extraction', label: STAGE_LABELS.ocr_extraction });

    const stageAbort = new AbortController();
    const forwardAbort = () => stageAbort.abort(signal?.reason);
    signal?.addEventListener('abort', forwardAbort, { once: true });

    try {
      const visionPromise = analyzeImageContent(img.base64, img.mimeType, input.text, stageAbort.signal)
        .then((visionRes) => {
          recordModel(visionRes.modelUsed, visionRes.fellBack);
          onEvent({
            type: 'stage_complete',
            stage: 'image_analysis',
            label: STAGE_LABELS.image_analysis,
            detail: `Identified ${visionRes.analysis.objects.length} visible object${visionRes.analysis.objects.length === 1 ? '' : 's'} · Model: ${visionRes.modelUsed}${visionRes.fellBack ? ' (fallback)' : ''}.`,
          });
          return visionRes.analysis;
        })
        .catch((err) => {
          emitStageFailure('image_analysis', err);
          if (!stageAbort.signal.aborted) stageAbort.abort(err);
          throw err;
        });

      const exifPromise = extractExifMetadata(img.buffer, img.mimeType)
        .then((meta) => {
          onEvent({
            type: 'stage_complete',
            stage: 'exif_extraction',
            label: STAGE_LABELS.exif_extraction,
            detail:
              meta.availableCount > 0
                ? `Found ${meta.availableCount} EXIF metadata field${meta.availableCount === 1 ? '' : 's'}.`
                : 'No embedded EXIF camera/date/GPS fields found.',
          });
          return meta;
        })
        .catch((err) => {
          // Non-fatal: continue pipeline even if EXIF parsing fails on unusual image headers
          emitStageFailure('exif_extraction', err);
          return null;
        });

      const ocrPromise = extractEmbeddedText(img.buffer, stageAbort.signal)
        .then((ocr) => {
          onEvent({
            type: 'stage_complete',
            stage: 'ocr_extraction',
            label: STAGE_LABELS.ocr_extraction,
            detail: ocr.found
              ? `Extracted ${ocr.wordCount} word${ocr.wordCount === 1 ? '' : 's'} of embedded text.`
              : 'No embedded text detected; continuing with visual analysis.',
          });
          return ocr;
        })
        .catch((err) => {
          if (isAbortError(err) && signal?.aborted) {
            emitStageFailure('ocr_extraction', err);
            throw err;
          }
          // Non-fatal: OCR is optional; images without readable text must still complete
          onEvent({
            type: 'stage_complete',
            stage: 'ocr_extraction',
            label: STAGE_LABELS.ocr_extraction,
            detail: 'OCR skipped after processing error; continuing with visual analysis.',
          });
          return {
            found: false,
            text: '',
            confidence: 0,
            wordCount: 0,
            note: 'OCR could not extract embedded text from this image; continuing with visual analysis.',
          } satisfies OcrResult;
        });

      const [resolvedVision, resolvedExif, resolvedOcr] = await Promise.all([
        visionPromise,
        exifPromise,
        ocrPromise,
      ]);
      visualAnalysis = resolvedVision;
      exifMetadata = resolvedExif;
      ocrResult = resolvedOcr;
    } finally {
      signal?.removeEventListener('abort', forwardAbort);
    }
  } else {
    onEvent({
      type: 'stage_skipped',
      stage: 'image_analysis',
      label: STAGE_LABELS.image_analysis,
      detail: 'Skipped for text-only submission.',
    });
    onEvent({
      type: 'stage_skipped',
      stage: 'exif_extraction',
      label: STAGE_LABELS.exif_extraction,
      detail: 'Skipped for text-only submission.',
    });
    onEvent({
      type: 'stage_skipped',
      stage: 'ocr_extraction',
      label: STAGE_LABELS.ocr_extraction,
      detail: 'Skipped for text-only submission.',
    });
  }

  // Stage 4: Text & Claim Analysis
  throwIfAborted(signal);
  onEvent({
    type: 'stage_start',
    stage: 'claim_analysis',
    label: STAGE_LABELS.claim_analysis,
  });
  let claimAnalysis;
  try {
    const claimRes = await analyzeClaims(input.text, ocrResult, visualAnalysis, signal);
    claimAnalysis = claimRes.analysis;
    recordModel(claimRes.modelUsed, claimRes.fellBack);
    onEvent({
      type: 'stage_complete',
      stage: 'claim_analysis',
      label: STAGE_LABELS.claim_analysis,
      detail: `Extracted ${claimAnalysis.factualClaims.length} factual claim${claimAnalysis.factualClaims.length === 1 ? '' : 's'} and ${claimAnalysis.namedEntities.length} entit${claimAnalysis.namedEntities.length === 1 ? 'y' : 'ies'}${claimRes.modelUsed !== 'none' ? ` · Model: ${claimRes.modelUsed}${claimRes.fellBack ? ' (fallback)' : ''}` : ''}.`,
    });
  } catch (err) {
    emitStageFailure('claim_analysis', err);
    throw err;
  }

  // Stage 5: External Web Evidence Retrieval (Google Search grounding + open reference fallback)
  throwIfAborted(signal);
  const skipWebForNonClaim =
    !isImageMode &&
    (claimAnalysis.inputIntent === 'opinion' || claimAnalysis.inputIntent === 'ambiguous') &&
    claimAnalysis.factualClaims.length === 0;
  const skipWebForNoImageEntities =
    isImageMode &&
    !input.text.trim() &&
    !ocrResult?.found &&
    claimAnalysis.factualClaims.length === 0 &&
    claimAnalysis.searchQueries.length === 0;

  let webEvidence: Awaited<ReturnType<typeof retrieveWebEvidence>>;
  if (skipWebForNonClaim || skipWebForNoImageEntities) {
    webEvidence = {
      status: 'unavailable',
      message: skipWebForNonClaim
        ? 'Skipped web lookup because no verifiable factual claim was identified.'
        : 'Skipped web lookup because no caption, embedded text, or searchable factual claim was present.',
      queriesUsed: [],
      sources: [],
      groundingSummary: '',
      providerUsed: 'Skipped (no factual claim)',
    };
    onEvent({
      type: 'stage_skipped',
      stage: 'web_search',
      label: STAGE_LABELS.web_search,
      detail: webEvidence.message,
    });
  } else {
    onEvent({
      type: 'stage_start',
      stage: 'web_search',
      label: STAGE_LABELS.web_search,
    });
    const fallbackSearchText =
      claimAnalysis.normalizedClaim ||
      input.text.trim() ||
      ocrResult?.text ||
      visualAnalysis?.objectiveDescription ||
      '';
    try {
      webEvidence = await retrieveWebEvidence(claimAnalysis, fallbackSearchText, signal);
    } catch (err) {
      emitStageFailure('web_search', err);
      throw err;
    }

    if (webEvidence.modelUsed) {
      recordModel(webEvidence.modelUsed, webEvidence.fellBack);
    }

    if (webEvidence.status === 'unavailable') {
      onEvent({
        type: 'stage_complete',
        stage: 'web_search',
        label: STAGE_LABELS.web_search,
        detail: 'No matching external pages retrieved; continuing with available evidence.',
      });
    } else {
      onEvent({
        type: 'stage_complete',
        stage: 'web_search',
        label: STAGE_LABELS.web_search,
        detail: webEvidence.message,
      });
    }
  }

  // Stage 6: Evidence Comparison
  throwIfAborted(signal);
  onEvent({
    type: 'stage_start',
    stage: 'evidence_comparison',
    label: STAGE_LABELS.evidence_comparison,
  });
  let verdictOutput;
  try {
    verdictOutput = await compareAndGenerateVerdict({
      mode: isImageMode ? 'image_text' : 'text_only',
      userText: input.text,
      visualAnalysis,
      exifMetadata,
      ocrResult,
      claimAnalysis,
      webEvidence,
      signal,
    });
    recordModel(verdictOutput.modelUsed, verdictOutput.fellBack);
    const totalSources =
      verdictOutput.supportingEvidence.length +
      verdictOutput.contradictingEvidence.length +
      verdictOutput.neutralEvidence.length;
    onEvent({
      type: 'stage_complete',
      stage: 'evidence_comparison',
      label: STAGE_LABELS.evidence_comparison,
      detail:
        totalSources > 0
          ? `Compared ${verdictOutput.supportingEvidence.length} supporting, ${verdictOutput.contradictingEvidence.length} contradicting, and ${verdictOutput.neutralEvidence.length} contextual source${verdictOutput.neutralEvidence.length === 1 ? '' : 's'} · Model: ${verdictOutput.modelUsed}${verdictOutput.fellBack ? ' (fallback)' : ''}.`
          : 'No external web sources available to compare; proceeding with evidence-strict verdict.',
    });
  } catch (err) {
    emitStageFailure('evidence_comparison', err);
    throw err;
  }

  // Stage 7: Final Verdict Generation
  throwIfAborted(signal);
  onEvent({
    type: 'stage_start',
    stage: 'verdict_generation',
    label: STAGE_LABELS.verdict_generation,
  });

  const usedList = Array.from(modelsUsed);
  const technicalNotes: string[] = [];
  if (webEvidence.technicalNote) {
    technicalNotes.push(webEvidence.technicalNote);
  }
  if (fallbackUsed) {
    const activeFallbacks = usedList.filter((m) => m !== APP_MODEL);
    const fallbackLabel = activeFallbacks.length > 0 ? activeFallbacks.join(', ') : FALLBACK_MODEL;
    technicalNotes.push(
      `Primary model ${APP_MODEL} was temporarily unavailable or rate-limited; analysis automatically switched to ${fallbackLabel}.`
    );
  }

  const limitations = [...verdictOutput.limitations];
  if (verdictOutput.evidenceBasis === 'model_knowledge') {
    const modelBasisNote =
      'This verdict used established general reference knowledge because no live external webpage citations were retrieved.';
    if (!limitations.some((l) => l.toLowerCase().includes('reference knowledge'))) {
      limitations.unshift(modelBasisNote);
    }
  }

  const modelUsedSummary =
    usedList.length === 0
      ? APP_MODEL
      : fallbackUsed && !usedList.includes(APP_MODEL)
      ? `${usedList.join(', ')} (fallback from ${APP_MODEL})`
      : fallbackUsed
      ? `${usedList.join(', ')} (fallback)`
      : usedList.join(', ');

  const report: VerificationReport = {
    id,
    submissionType: isImageMode ? 'image_text' : 'text_only',
    submittedText: input.text.trim(),
    hasImage: isImageMode,
    imageMimeType: input.image ? input.image.mimeType : '',
    imageDimensions: exifMetadata ? exifMetadata.dimensions : 'Not Available',
    timestamp: new Date().toISOString(),
    verdict: verdictOutput.verdict,
    confidenceScore: verdictOutput.confidenceScore,
    confidenceNote:
      'Evidence-based confidence indicator derived from source quality, consistency, and coverage — not a statistically calibrated probability.',
    directAnswer: verdictOutput.directAnswer || undefined,
    inputIntent: claimAnalysis.inputIntent,
    needsClarification: claimAnalysis.needsClarification,
    clarificationQuestion: claimAnalysis.clarificationQuestion || undefined,
    summaryExplanation: verdictOutput.summaryExplanation,
    verdictRationale: verdictOutput.verdictRationale,
    limitations: limitations.slice(0, 15),
    searchStatus: webEvidence.status,
    searchMessage: webEvidence.message,
    visualAnalysis,
    exifMetadata,
    ocrResult,
    claimAnalysis,
    evidenceComparison: verdictOutput.evidenceComparison,
    supportingEvidence: verdictOutput.supportingEvidence,
    contradictingEvidence: verdictOutput.contradictingEvidence,
    neutralEvidence: verdictOutput.neutralEvidence,
    mostRelevantEvidence: verdictOutput.mostRelevantEvidence ?? null,
    accurateElements: verdictOutput.accurateElements ?? [],
    misleadingElements: verdictOutput.misleadingElements ?? [],
    modelUsed: modelUsedSummary,
    evidenceBasis: verdictOutput.evidenceBasis,
    searchProvider: webEvidence.providerUsed,
    technicalNotes,
  };
  onEvent({
    type: 'stage_complete',
    stage: 'verdict_generation',
    label: STAGE_LABELS.verdict_generation,
    detail: `Verdict: ${report.verdict} (${report.confidenceScore}/100).`,
  });

  onEvent({ type: 'complete', report });
  return report;
}
