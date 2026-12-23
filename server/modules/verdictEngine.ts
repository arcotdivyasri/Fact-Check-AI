import {
  NO_SDK_RETRY_OPTIONS,
  STAGE_TIMEOUTS_MS,
  getGeminiClient,
  parseJsonSafely,
  runWithModelFallback,
  sanitizeHttpUrl,
} from '../config.ts';
import type {
  ClaimAnalysisResult,
  EvidenceBasis,
  EvidenceComparisonResult,
  EvidenceSource,
  ExifMetadataResult,
  InputMode,
  OcrResult,
  SourceStance,
  VerdictType,
  VisualAnalysisResult,
  WebEvidenceResult,
} from '../../src/types/verification.ts';

interface VerdictSynthesisOutput {
  verdict: VerdictType;
  confidenceScore: number;
  evidenceBasis: EvidenceBasis;
  directAnswer: string;
  summaryExplanation: string;
  accurateElements: string[];
  misleadingElements: string[];
  verdictRationale: string[];
  limitations: string[];
  evidenceComparison: EvidenceComparisonResult;
  mostRelevantEvidenceUrl: string;
  sourceAssessments: Array<{
    url: string;
    stance: SourceStance;
    relevanceScore: number;
    directlyAnswersQuestion: boolean;
    relevanceNote: string;
    publicationDate: string;
  }>;
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: {
      type: 'string',
      enum: ['TRUE', 'MISLEADING', 'FALSE', 'INSUFFICIENT EVIDENCE'],
    },
    confidenceScore: {
      type: 'integer',
      description: 'Evidence-based confidence indicator between 0 and 100.',
    },
    evidenceBasis: {
      type: 'string',
      enum: ['external_evidence', 'model_knowledge', 'multimodal_analysis', 'insufficient_evidence'],
      description: 'Primary basis for the verdict: external_evidence when backed by retrieved sources, model_knowledge when using established general reference knowledge without external citations, multimodal_analysis when determined primarily from image-vs-caption inspection, or insufficient_evidence when uncertain.',
    },
    directAnswer: {
      type: 'string',
      description: 'For questions or short lookup queries, give a concise direct natural-language answer first (1 sentence, e.g., "Yes, the Taj Mahal is in Agra, Uttar Pradesh, India." or "No, the Taj Mahal is in Agra, Uttar Pradesh, not Delhi." or "The Taj Mahal is located in Agra, Uttar Pradesh, India."). Leave empty string if not a question/lookup or if ambiguous.',
    },
    summaryExplanation: {
      type: 'string',
      description: 'Clear, plain-language explanation of the verdict and supporting reasoning. Do NOT include internal API errors, HTTP status codes, or model names.',
    },
    accurateElements: {
      type: 'array',
      items: { type: 'string' },
      description: 'Specific factual parts of the claim, headline, or image that ARE genuinely true, real, or supported (REQUIRED whenever verdict is MISLEADING or partially accurate; otherwise empty array if wholly true/false/insufficient).',
    },
    misleadingElements: {
      type: 'array',
      items: { type: 'string' },
      description: 'Specific parts that distort the impression, omit critical context, present outdated info as current, attach an incorrect location/date caption, or are false (REQUIRED whenever verdict is MISLEADING; otherwise empty array).',
    },
    verdictRationale: {
      type: 'array',
      items: { type: 'string' },
      description: 'Step-by-step reasoning points tying specific evidence to the verdict.',
    },
    limitations: {
      type: 'array',
      items: { type: 'string' },
      description: 'Explicit limitations, missing metadata, unverified locations/dates, or sparse evidence warnings.',
    },
    evidenceComparison: {
      type: 'object',
      properties: {
        contextualDiscrepancies: { type: 'array', items: { type: 'string' } },
        dateDiscrepancies: { type: 'array', items: { type: 'string' } },
        geographicalInconsistencies: { type: 'array', items: { type: 'string' } },
        imageCaptionContradictions: { type: 'array', items: { type: 'string' } },
        unsupportedClaims: { type: 'array', items: { type: 'string' } },
        supportingFindings: { type: 'array', items: { type: 'string' } },
      },
      required: [
        'contextualDiscrepancies',
        'dateDiscrepancies',
        'geographicalInconsistencies',
        'imageCaptionContradictions',
        'unsupportedClaims',
        'supportingFindings',
      ],
    },
    mostRelevantEvidenceUrl: {
      type: 'string',
      description: 'Exact URL from retrievedWebSources of the SINGLE most relevant source that best answers the complete question or directly supports/contradicts the core claim (must have relevanceScore >= 40). Empty string "" if no retrieved source is genuinely relevant.',
    },
    sourceAssessments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          stance: { type: 'string', enum: ['supporting', 'contradicting', 'neutral'] },
          relevanceScore: {
            type: 'integer',
            description: 'Semantic relevance (0-100) to the COMPLETE question/claim and primarySubject. 85-100: directly answers the exact question. 60-84: strongly about exact subject & relevant aspect. 40-59: moderately relevant background on exact subject. 0-39: unrelated homonym, wrong entity, bare number/word match, or off-topic.',
          },
          directlyAnswersQuestion: {
            type: 'boolean',
            description: 'True only if this source directly addresses or answers the specific question or central claim asked.',
          },
          relevanceNote: { type: 'string' },
          publicationDate: { type: 'string' },
        },
        required: ['url', 'stance', 'relevanceScore', 'directlyAnswersQuestion', 'relevanceNote', 'publicationDate'],
      },
      description: 'Evaluate ONLY the exact URLs supplied in retrievedWebSources. Score every candidate honestly for semantic relevance to the complete question.',
    },
  },
  required: [
    'verdict',
    'confidenceScore',
    'evidenceBasis',
    'directAnswer',
    'summaryExplanation',
    'accurateElements',
    'misleadingElements',
    'verdictRationale',
    'limitations',
    'evidenceComparison',
    'mostRelevantEvidenceUrl',
    'sourceAssessments',
  ],
};

function sanitizeVerdict(val: unknown): VerdictType {
  if (val === 'TRUE' || val === 'MISLEADING' || val === 'FALSE' || val === 'INSUFFICIENT EVIDENCE') {
    return val;
  }
  return 'INSUFFICIENT EVIDENCE';
}

function clampScore(val: unknown): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (Number.isNaN(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function strArray(val: unknown, max = 12): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, max);
}

export async function compareAndGenerateVerdict(params: {
  mode: InputMode;
  userText: string;
  visualAnalysis: VisualAnalysisResult | null;
  exifMetadata: ExifMetadataResult | null;
  ocrResult: OcrResult | null;
  claimAnalysis: ClaimAnalysisResult;
  webEvidence: WebEvidenceResult;
  signal?: AbortSignal;
}): Promise<{
  verdict: VerdictType;
  confidenceScore: number;
  directAnswer: string;
  summaryExplanation: string;
  verdictRationale: string[];
  limitations: string[];
  evidenceComparison: EvidenceComparisonResult;
  supportingEvidence: EvidenceSource[];
  contradictingEvidence: EvidenceSource[];
  neutralEvidence: EvidenceSource[];
  mostRelevantEvidence: EvidenceSource | null;
  accurateElements: string[];
  misleadingElements: string[];
  evidenceBasis: EvidenceBasis;
  modelUsed: string;
  fellBack: boolean;
}> {
  const intent = params.claimAnalysis.inputIntent;
  const hasOcrClaims = Boolean(params.ocrResult?.found && params.claimAnalysis.factualClaims.length > 0);
  const hasUserCaption = params.userText.trim().length > 0;

  // Deterministic guardrail for pure opinions or genuinely ambiguous inputs (never classify as TRUE/FALSE)
  if ((intent === 'opinion' || intent === 'ambiguous') && !hasOcrClaims && params.mode === 'text_only') {
    const isOpinion = intent === 'opinion';
    const explanation = isOpinion
      ? 'This input expresses a subjective opinion or value judgment rather than an objective, verifiable factual claim. Opinions cannot be rated as TRUE or FALSE.'
      : params.claimAnalysis.clarificationQuestion
      ? `This request is too ambiguous to verify reliably. ${params.claimAnalysis.clarificationQuestion}`
      : 'This input does not contain enough context to identify a specific factual claim. Please clarify the person, place, event, or statement you would like verified.';
    return {
      verdict: 'INSUFFICIENT EVIDENCE',
      confidenceScore: isOpinion ? 10 : 5,
      directAnswer: '',
      summaryExplanation: explanation,
      verdictRationale: isOpinion
        ? ['Subjective preferences and value judgments lack an objective true/false ground truth.']
        : ['Missing specific entity, claim, or context required to perform factual verification.'],
      limitations: [
        isOpinion
          ? 'Opinion statements are separated from verifiable claims and are not assigned TRUE/FALSE verdicts.'
          : 'Clarification is needed before external evidence can be retrieved and compared.',
      ],
      evidenceComparison: {
        contextualDiscrepancies: [],
        dateDiscrepancies: [],
        geographicalInconsistencies: [],
        imageCaptionContradictions: [],
        unsupportedClaims: params.claimAnalysis.opinionsFiltered.length > 0
          ? params.claimAnalysis.opinionsFiltered
          : params.userText.trim()
          ? [params.userText.trim()]
          : [],
        supportingFindings: [],
      },
      supportingEvidence: [],
      contradictingEvidence: [],
      neutralEvidence: [],
      mostRelevantEvidence: null,
      accurateElements: [],
      misleadingElements: [],
      evidenceBasis: 'insufficient_evidence',
      modelUsed: 'deterministic-intent-guard',
      fellBack: false,
    };
  }

  const ai = getGeminiClient();

  const sourceListForPrompt = params.webEvidence.sources.map((s) => ({
    title: s.title,
    url: s.url,
    domain: s.domain,
    reliabilityTier: s.reliabilityTier,
    snippet: s.snippet,
    publicationDate: s.publicationDate,
  }));

  const payload = {
    inputMode: params.mode,
    userProvidedText: params.userText.trim() || '(No caption or text provided)',
    interpretedIntent: intent ?? 'unknown',
    primarySubject: params.claimAnalysis.primarySubject || '',
    normalizedClaim: params.claimAnalysis.normalizedClaim || params.claimAnalysis.preprocessedText,
    detectedLanguageNote: params.claimAnalysis.detectedLanguageNote || '',
    visualAnalysis: params.visualAnalysis ?? 'Skipped (text-only mode)',
    ocrExtractedText: params.ocrResult
      ? params.ocrResult.found
        ? { text: params.ocrResult.text, confidence: params.ocrResult.confidence }
        : 'No embedded text detected by OCR.'
      : 'Skipped (text-only mode)',
    exifMetadata: params.exifMetadata
      ? {
          dateTime: params.exifMetadata.dateTime,
          camera: params.exifMetadata.camera,
          gpsCoordinates: params.exifMetadata.gpsCoordinates,
          dimensions: params.exifMetadata.dimensions,
          software: params.exifMetadata.software,
          availableFieldCount: params.exifMetadata.availableCount,
        }
      : 'Skipped (text-only mode)',
    extractedClaims: params.claimAnalysis,
    webEvidenceStatus: params.webEvidence.status,
    webEvidenceMessage: params.webEvidence.message,
    webGroundingSummary: params.webEvidence.groundingSummary,
    retrievedWebSources: sourceListForPrompt,
  };

  const instructions = [
    'You are the Multimodal Evidence Comparison & Final Verdict Engine for FACTCHECK AI.',
    'Analyze ALL provided signals carefully and return strictly structured JSON.',
    '',
    'Step 1 — Decompose Truth vs. Distortion BEFORE Choosing a Verdict:',
    'Carefully separate (a) what factual elements or visual details are genuinely accurate/real (`accurateElements`) from (b) what elements are false, outdated, wrongly captioned, cherry-picked, or missing critical context (`misleadingElements`).',
    '',
    'Verdict Decision Policy:',
    '- TRUE: The central factual claim is wholly accurate and supported by evidence (or undisputed timeless reference knowledge when no external pages were retrieved), with no false qualifier, no missing critical context, no outdated-as-current framing, and (for images) full caption consistency.',
    '- FALSE: The central factual premise is fundamentally incorrect WITHOUT a genuine accurate core being distorted (e.g., "The Sun is a planet", "The Taj Mahal is in Delhi", "Earth is flat"). Do NOT classify wholly false statements as MISLEADING.',
    '- MISLEADING: The claim or post contains genuine truth OR depicts a real landmark/event/fact/image, BUT presents it in a way that creates a false or distorted impression. Classify as MISLEADING whenever ANY of these apply:',
    '  * Outdated information, historical event, or old photograph presented as current, recent, or "breaking news today".',
    '  * Real photograph, graphic, or authentic landmark paired with an incorrect location, date, or event caption.',
    '  * Genuine news fact, study, or headline presented without critical qualifying context (e.g., omitting scope, conditions, or exceptions such that it misleads readers).',
    '  * Half-truth / mixed claim where one genuine factual core is paired with a wrong secondary detail (e.g., accurately describing a monument or status while giving the wrong construction year or city).',
    '  * Selective facts, misleading comparisons, or exaggerated absolutes ("always", "never", "100%", "everywhere", "cures all").',
    '  When returning MISLEADING, you MUST populate BOTH `accurateElements` (clearly stating what IS true/real) AND `misleadingElements` (clearly stating what creates the misleading impression), and reflect discrepancies in `evidenceComparison`.',
    '- INSUFFICIENT EVIDENCE: The claim is genuinely uncertain, uncorroborated breaking/recent news, future prediction, fictional plot point without confirmed source evidence, subjective opinion, ambiguous prompt, OR an image uploaded with NO caption and NO verifiable embedded text. Never guess or force TRUE/FALSE.',
    '',
    'Step 2 — Semantic Evidence Ranking Rules (CRITICAL):',
    '- Evaluate EVERY URL in retrievedWebSources strictly against the COMPLETE question/claim and `primarySubject`.',
    '- Assign `relevanceScore` (0-100):',
    '  * 85-100: Directly answers the exact question or confirms/contradicts the core claim about the exact subject.',
    '  * 60-84: Strongly about the exact subject and relevant to the specific aspect asked.',
    '  * 40-59: Moderately relevant background reference on the exact subject.',
    '  * 0-39: Tangential, wrong homonym, unrelated entity sharing a word/number/city (e.g., the Wikipedia page for the number "11" when asked about "Eleven" from Stranger Things; a football club when asked about the capital of France; an unrelated historic battle; a person sharing a monument word). Score homonyms and off-topic matches below 25!',
    '- Set `directlyAnswersQuestion: true` ONLY if the source genuinely addresses what the user asked.',
    '- Set `mostRelevantEvidenceUrl` to the SINGLE exact URL from retrievedWebSources with the highest semantic relevance (>= 40) that best answers the question, or "" if NO retrieved source is genuinely relevant.',
    '- If no retrieved source is relevant (all < 40), do NOT cite unrelated pages; explain honestly that no directly relevant external source was retrieved.',
    '',
    'Strict Accuracy, Question Understanding & Integrity Rules:',
    '1. If interpretedIntent is "factual_question" (including informal wording, typos, short phrases like "taj mahal location", or transliterated queries like "taj mahal up lo undha"):',
    '   - Set directAnswer to a clear, concise direct natural-language answer FIRST (e.g., "Yes, the Taj Mahal is in Agra, Uttar Pradesh, India.", "No, the Taj Mahal is in Agra, Uttar Pradesh, not Delhi.", or "The Taj Mahal is located in Agra, Uttar Pradesh, India.").',
    '   - Evaluate yes/no questions objectively; do NOT agree just because of user phrasing.',
    '   - For open-ended factual lookup phrases (e.g., "taj mahal location"), give the direct answer and set verdict to TRUE when clearly established (or INSUFFICIENT EVIDENCE if uncertain).',
    '2. Never classify an opinion or ambiguous question as TRUE or FALSE.',
    '3. ONLY reference exact URLs from retrievedWebSources. Do NOT invent, modify, or fabricate any URL, title, snippet, or publication date.',
    '4. Set evidenceBasis accurately:',
    '   - "external_evidence" ONLY when at least one genuinely relevant retrieved source (relevanceScore >= 40) substantively supports or contradicts the verdict.',
    '   - "multimodal_analysis" when an image-vs-caption comparison drives the verdict.',
    '   - "model_knowledge" when no genuinely relevant external sources survived filtering AND the claim is a timeless, well-established reference fact.',
    '   - "insufficient_evidence" when the verdict is INSUFFICIENT EVIDENCE.',
    '5. Keep directAnswer and summaryExplanation clear, concise, and easy for a non-technical reader to understand. Do NOT mention HTTP status codes, API quotas, rate limits, or internal model names.',
    '6. Keep confidenceScore (0-100) proportional to evidence strength. For "model_knowledge" verdicts without external citations, do not exceed 85. For "insufficient_evidence", keep confidenceScore <= 35.',
    '7. Multimodal & Authenticity Rules (when inputMode is "image_text"):',
    '   - Compare visualAnalysis, ocrExtractedText, exifMetadata, userProvidedText (caption), and retrievedWebSources together.',
    '   - NEVER claim an image is authentic, unedited, or real, or that its capture date or exact location is confirmed, based solely on visual appearance.',
    '   - If an image shows real or recognizable content/text paired with an incorrect location, date, or event caption, classify as MISLEADING (explaining what the image actually shows vs. what the caption wrongly claims) and record the mismatch in `imageCaptionContradictions`, `accurateElements`, and `misleadingElements`.',
    '   - If an image is uploaded WITH NO caption and NO verifiable embedded factual text, describe what is visible objectively and return INSUFFICIENT EVIDENCE.',
    '   - Only mention EXIF metadata, visual realism, or reverse image search limitations when inputMode is "image_text".',
    '',
    'Evidence Packet (JSON):',
    JSON.stringify(payload, null, 2),
  ].join('\n');

  const { result: interaction, modelUsed, fellBack } = await runWithModelFallback(
    'Evidence comparison and verdict synthesis',
    STAGE_TIMEOUTS_MS.verdict,
    params.signal,
    (model) =>
      ai.interactions.create(
        {
          model,
          system_instruction:
            'You are an impartial academic fact-verification arbiter. Base verdicts strictly on supplied evidence and never fabricate URLs, metadata, or unverified facts.',
          input: instructions,
          generation_config: { thinking_level: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: VERDICT_SCHEMA,
          },
          store: false,
        },
        NO_SDK_RETRY_OPTIONS
      )
  );

  const parsed = parseJsonSafely<Partial<VerdictSynthesisOutput>>(interaction.output_text, {});

  let verdict = sanitizeVerdict(parsed.verdict);
  let confidenceScore = clampScore(parsed.confidenceScore);

  // Enforce guardrails: opinions, ambiguous prompts, and uncaptioned images without verifiable claims cannot be TRUE/FALSE
  if ((intent === 'opinion' || intent === 'ambiguous') && !hasOcrClaims) {
    verdict = 'INSUFFICIENT EVIDENCE';
    confidenceScore = Math.min(confidenceScore, 20);
  } else if (
    params.mode === 'image_text' &&
    !hasUserCaption &&
    !hasOcrClaims &&
    params.webEvidence.sources.length === 0
  ) {
    verdict = 'INSUFFICIENT EVIDENCE';
    confidenceScore = Math.min(confidenceScore, 30);
  }

  // Strictly reconcile source assessments ONLY against real retrieved URLs & enforce semantic relevance >= 40
  const TIER_RANK: Record<string, number> = {
    'Government / Official': 6,
    'Academic / Research': 5,
    'Fact-Check Organization': 4,
    'Reference / Encyclopedia': 3,
    'Established News': 3,
    'General Web Source': 1,
  };

  const allowedByUrl = new Map<string, EvidenceSource>();
  for (const src of params.webEvidence.sources) {
    allowedByUrl.set(src.url, { ...src });
  }

  const assessments = Array.isArray(parsed.sourceAssessments) ? parsed.sourceAssessments : [];
  const assessedUrls = new Set<string>();
  for (const a of assessments) {
    const cleanUrl = sanitizeHttpUrl(a?.url);
    if (!cleanUrl || !allowedByUrl.has(cleanUrl)) continue;
    assessedUrls.add(cleanUrl);
    const target = allowedByUrl.get(cleanUrl)!;
    if (a.stance === 'supporting' || a.stance === 'contradicting' || a.stance === 'neutral') {
      target.stance = a.stance;
    }
    if (typeof a.relevanceScore === 'number' && !Number.isNaN(a.relevanceScore)) {
      target.relevanceScore = clampScore(a.relevanceScore);
    } else if (a.relevanceScore !== undefined) {
      target.relevanceScore = clampScore(a.relevanceScore);
    }
    if (typeof a.directlyAnswersQuestion === 'boolean') {
      target.directlyAnswersQuestion = a.directlyAnswersQuestion;
    }
    if (typeof a.relevanceNote === 'string' && a.relevanceNote.trim()) {
      target.relevanceNote = a.relevanceNote.trim().slice(0, 320);
    }
    if (
      typeof a.publicationDate === 'string' &&
      a.publicationDate.trim() &&
      a.publicationDate.trim().toLowerCase() !== 'unknown'
    ) {
      target.publicationDate = a.publicationDate.trim().slice(0, 64);
    }
  }

  const isSemanticallyRelevant = (s: EvidenceSource): boolean => {
    const note = (s.relevanceNote || '').toLowerCase();
    if (/\b(not relevant|irrelevant|unrelated|off-topic|different subject|homonym)\b/.test(note)) {
      return false;
    }
    if (assessedUrls.size > 0) {
      if (!assessedUrls.has(s.url)) return false;
      const score = s.relevanceScore ?? 0;
      return score >= 40;
    }
    return true;
  };

  const sortByRelevance = (list: EvidenceSource[]): EvidenceSource[] =>
    [...list].sort((a, b) => {
      const da = a.directlyAnswersQuestion ? 1 : 0;
      const db = b.directlyAnswersQuestion ? 1 : 0;
      if (db !== da) return db - da;
      const sa = a.relevanceScore ?? 0;
      const sb = b.relevanceScore ?? 0;
      if (sb !== sa) return sb - sa;
      return (TIER_RANK[b.reliabilityTier] ?? 0) - (TIER_RANK[a.reliabilityTier] ?? 0);
    });

  const survivingSources = Array.from(allowedByUrl.values()).filter(isSemanticallyRelevant);
  const supportingEvidence = sortByRelevance(survivingSources.filter((s) => s.stance === 'supporting'));
  const contradictingEvidence = sortByRelevance(survivingSources.filter((s) => s.stance === 'contradicting'));
  const neutralEvidence = sortByRelevance(survivingSources.filter((s) => s.stance === 'neutral'));

  // Select single strongest relevant source
  const survivingByUrl = new Map(survivingSources.map((s) => [s.url, s]));
  const requestedTopUrl = sanitizeHttpUrl(parsed.mostRelevantEvidenceUrl);
  let mostRelevantEvidence: EvidenceSource | null = null;
  if (requestedTopUrl && survivingByUrl.has(requestedTopUrl)) {
    mostRelevantEvidence = survivingByUrl.get(requestedTopUrl)!;
  } else {
    const primaryCandidates = sortByRelevance([...supportingEvidence, ...contradictingEvidence]);
    if (primaryCandidates.length > 0) {
      mostRelevantEvidence = primaryCandidates[0];
    } else if (
      neutralEvidence.length > 0 &&
      (neutralEvidence[0].directlyAnswersQuestion || (neutralEvidence[0].relevanceScore ?? 0) >= 60)
    ) {
      mostRelevantEvidence = neutralEvidence[0];
    } else if (survivingSources.length > 0 && assessedUrls.size === 0) {
      mostRelevantEvidence = sortByRelevance(survivingSources)[0];
    }
  }

  // Re-evaluate evidenceBasis strictly against SURVIVING semantically relevant sources
  const hasSurvivingExternalSources = survivingSources.length > 0;
  let evidenceBasis: EvidenceBasis;
  if (
    parsed.evidenceBasis === 'external_evidence' ||
    parsed.evidenceBasis === 'model_knowledge' ||
    parsed.evidenceBasis === 'multimodal_analysis' ||
    parsed.evidenceBasis === 'insufficient_evidence'
  ) {
    evidenceBasis = parsed.evidenceBasis;
  } else if (verdict === 'INSUFFICIENT EVIDENCE') {
    evidenceBasis = 'insufficient_evidence';
  } else if (hasSurvivingExternalSources) {
    evidenceBasis = 'external_evidence';
  } else if (params.mode === 'image_text') {
    evidenceBasis = 'multimodal_analysis';
  } else {
    evidenceBasis = 'model_knowledge';
  }

  if (evidenceBasis === 'external_evidence' && !hasSurvivingExternalSources) {
    evidenceBasis =
      verdict === 'INSUFFICIENT EVIDENCE'
        ? 'insufficient_evidence'
        : params.mode === 'image_text'
        ? 'multimodal_analysis'
        : 'model_knowledge';
  }
  if (verdict === 'INSUFFICIENT EVIDENCE') {
    evidenceBasis = 'insufficient_evidence';
    confidenceScore = Math.min(confidenceScore, 35);
  } else if (evidenceBasis === 'model_knowledge') {
    confidenceScore = Math.min(confidenceScore, 85);
  }

  const rawComp = parsed.evidenceComparison;
  const evidenceComparison: EvidenceComparisonResult = {
    contextualDiscrepancies: strArray(rawComp?.contextualDiscrepancies),
    dateDiscrepancies: strArray(rawComp?.dateDiscrepancies),
    geographicalInconsistencies: strArray(rawComp?.geographicalInconsistencies),
    imageCaptionContradictions: strArray(rawComp?.imageCaptionContradictions),
    unsupportedClaims: strArray(rawComp?.unsupportedClaims),
    supportingFindings: strArray(rawComp?.supportingFindings),
  };

  // Safety invariant: never return TRUE when concrete image-caption contradictions are flagged
  if (params.mode === 'image_text' && evidenceComparison.imageCaptionContradictions.length > 0 && verdict === 'TRUE') {
    verdict = 'MISLEADING';
    confidenceScore = Math.min(confidenceScore, 85);
  }

  let accurateElements = strArray(parsed.accurateElements, 8);
  let misleadingElements = strArray(parsed.misleadingElements, 8);
  if (verdict === 'MISLEADING') {
    if (accurateElements.length === 0 && evidenceComparison.supportingFindings.length > 0) {
      accurateElements = evidenceComparison.supportingFindings.slice(0, 5);
    }
    if (misleadingElements.length === 0) {
      misleadingElements = [
        ...evidenceComparison.imageCaptionContradictions,
        ...evidenceComparison.contextualDiscrepancies,
        ...evidenceComparison.dateDiscrepancies,
        ...evidenceComparison.geographicalInconsistencies,
      ].slice(0, 6);
    }
  }

  let limitations = strArray(parsed.limitations, 15);
  if (params.mode === 'text_only') {
    limitations = limitations.filter(
      (l) =>
        !l.toLowerCase().includes('exif') &&
        !l.toLowerCase().includes('reverse image')
    );
  }
  if (params.mode === 'image_text') {
    const hasAuthNote = limitations.some(
      (l) => l.toLowerCase().includes('authenticity') || l.toLowerCase().includes('visual appearance')
    );
    if (!hasAuthNote) {
      limitations.push(
        'Visual appearance alone cannot confirm that an image is authentic, unedited, or captured at a specific location or date.'
      );
    }
    const hasReverseNote = limitations.some((l) => l.toLowerCase().includes('reverse image'));
    if (!hasReverseNote) {
      limitations.push(
        'No external reverse image search API is integrated; original image provenance and earlier publication dates cannot be independently traced from pixels alone.'
      );
    }
    if (params.exifMetadata && params.exifMetadata.availableCount === 0) {
      const hasExifNote = limitations.some((l) => l.toLowerCase().includes('exif'));
      if (!hasExifNote) {
        limitations.push(
          'EXIF camera, date, and GPS metadata were not present in the uploaded image.'
        );
      }
    }
  }
  if (params.webEvidence.status === 'partial') {
    limitations.push('Only a single web source was retrieved during grounding; corroboration from additional independent sources is recommended.');
  }
  if (
    params.webEvidence.status === 'unavailable' &&
    !limitations.some((l) => l.toLowerCase().includes('grounding') || l.toLowerCase().includes('search'))
  ) {
    limitations.push(params.webEvidence.message);
  }

  return {
    verdict,
    confidenceScore,
    directAnswer: typeof parsed.directAnswer === 'string' ? parsed.directAnswer.trim().slice(0, 320) : '',
    summaryExplanation:
      (typeof parsed.summaryExplanation === 'string' && parsed.summaryExplanation.trim()) ||
      'Evidence synthesis could not produce a detailed explanation. Review the retrieved sources and claim details below.',
    verdictRationale: strArray(parsed.verdictRationale, 10),
    limitations: limitations.slice(0, 15),
    evidenceComparison,
    supportingEvidence,
    contradictingEvidence,
    neutralEvidence,
    mostRelevantEvidence,
    accurateElements,
    misleadingElements,
    evidenceBasis,
    modelUsed,
    fellBack,
  };
}
