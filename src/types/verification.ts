export type InputMode = 'image_text' | 'text_only';

export type VerdictType =
  | 'TRUE'
  | 'MISLEADING'
  | 'FALSE'
  | 'INSUFFICIENT EVIDENCE';

export type SearchStatus = 'available' | 'partial' | 'unavailable';

export type StageKey =
  | 'image_analysis'
  | 'exif_extraction'
  | 'ocr_extraction'
  | 'claim_analysis'
  | 'web_search'
  | 'evidence_comparison'
  | 'verdict_generation';

export type StageStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'skipped'
  | 'error';

export interface PipelineStageState {
  key: StageKey;
  label: string;
  status: StageStatus;
  detail?: string;
}

export interface ExifMetadataResult {
  dateTime: string;
  cameraMake: string;
  cameraModel: string;
  camera: string;
  lens: string;
  gpsCoordinates: string;
  dimensions: string;
  fileFormat: string;
  fileSize: string;
  software: string;
  orientation: string;
  exposureInfo: string;
  colorSpace: string;
  availableCount: number;
  notes: string[];
}

export interface VisualAnalysisResult {
  objectiveDescription: string;
  objects: string[];
  peopleAndActivities: string[];
  placesAndSurroundings: string[];
  relevantContextToCaption: string;
  potentialInconsistencies: string[];
  authenticityLimitation: string;
}

export interface OcrResult {
  found: boolean;
  text: string;
  confidence: number;
  wordCount: number;
  note: string;
}

export interface NamedEntity {
  text: string;
  type: string;
}

export interface ExtractedClaim {
  claim: string;
  verifiable: boolean;
  category: string;
  keywords: string[];
}

export type InputIntent =
  | 'factual_question'
  | 'factual_statement'
  | 'opinion'
  | 'ambiguous'
  | 'visual_only';

export interface ClaimAnalysisResult {
  preprocessedText: string;
  inputIntent?: InputIntent;
  primarySubject?: string;
  normalizedClaim?: string;
  detectedLanguageNote?: string;
  needsClarification?: boolean;
  clarificationQuestion?: string;
  factualClaims: ExtractedClaim[];
  opinionsFiltered: string[];
  namedEntities: NamedEntity[];
  keywords: string[];
  datesIdentified: string[];
  locationsIdentified: string[];
  searchQueries: string[];
}

export type SourceStance = 'supporting' | 'contradicting' | 'neutral';

export type SourceReliabilityTier =
  | 'Government / Official'
  | 'Academic / Research'
  | 'Reference / Encyclopedia'
  | 'Established News'
  | 'Fact-Check Organization'
  | 'General Web Source';

export type EvidenceBasis =
  | 'external_evidence'
  | 'model_knowledge'
  | 'multimodal_analysis'
  | 'insufficient_evidence';

export type SearchProviderMode =
  | 'auto'
  | 'google_search'
  | 'reference_api'
  | 'google_and_reference';

export interface EvidenceSource {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publicationDate: string;
  reliabilityTier: SourceReliabilityTier;
  stance: SourceStance;
  relevanceNote: string;
  relevanceScore?: number;
  directlyAnswersQuestion?: boolean;
}

export interface WebEvidenceResult {
  status: SearchStatus;
  message: string;
  queriesUsed: string[];
  sources: EvidenceSource[];
  groundingSummary: string;
  providerUsed?: string;
  technicalNote?: string;
}

export interface EvidenceComparisonResult {
  contextualDiscrepancies: string[];
  dateDiscrepancies: string[];
  geographicalInconsistencies: string[];
  imageCaptionContradictions: string[];
  unsupportedClaims: string[];
  supportingFindings: string[];
}

export interface VerificationReport {
  id: string;
  submissionType: InputMode;
  submittedText: string;
  hasImage: boolean;
  imageMimeType: string;
  imageDimensions: string;
  timestamp: string;
  verdict: VerdictType;
  confidenceScore: number;
  confidenceNote: string;
  directAnswer?: string;
  inputIntent?: InputIntent;
  needsClarification?: boolean;
  clarificationQuestion?: string;
  summaryExplanation: string;
  verdictRationale: string[];
  limitations: string[];
  searchStatus: SearchStatus;
  searchMessage: string;
  visualAnalysis: VisualAnalysisResult | null;
  exifMetadata: ExifMetadataResult | null;
  ocrResult: OcrResult | null;
  claimAnalysis: ClaimAnalysisResult;
  evidenceComparison: EvidenceComparisonResult;
  supportingEvidence: EvidenceSource[];
  contradictingEvidence: EvidenceSource[];
  neutralEvidence: EvidenceSource[];
  mostRelevantEvidence?: EvidenceSource | null;
  accurateElements?: string[];
  misleadingElements?: string[];
  modelUsed: string;
  evidenceBasis?: EvidenceBasis;
  searchProvider?: string;
  technicalNotes?: string[];
}

export interface StoredVerificationSummary {
  id: string;
  ownerId: string;
  submissionType: InputMode;
  submittedText: string;
  hasImage: boolean;
  imageMimeType: string;
  imageDimensions: string;
  verdict: VerdictType;
  confidenceScore: number;
  directAnswer?: string;
  inputIntent?: InputIntent;
  primarySubject?: string;
  normalizedClaim?: string;
  evidenceBasis?: EvidenceBasis;
  searchProvider?: string;
  summaryExplanation: string;
  verdictRationale?: string[];
  accurateElements?: string[];
  misleadingElements?: string[];
  limitations: string[];
  searchStatus: SearchStatus;
  visualAnalysis?: {
    objectiveDescription: string;
    relevantContextToCaption: string;
    potentialInconsistencies: string[];
    objects: string[];
    authenticityLimitation: string;
  };
  exifMetadata?: {
    dateTime: string;
    camera: string;
    gpsCoordinates: string;
    dimensions: string;
    fileFormat: string;
    fileSize: string;
    software: string;
    orientation: string;
    exposureInfo: string;
    availableCount: number;
  };
  ocrSummary?: {
    found: boolean;
    text: string;
    confidence: number;
    wordCount: number;
    note: string;
  };
  claimAnalysis?: {
    factualClaims: string[];
    opinionsFiltered: string[];
    namedEntities: string[];
    keywords: string[];
    datesIdentified: string[];
    locationsIdentified: string[];
  };
  evidenceComparison?: EvidenceComparisonResult;
  mostRelevantEvidence?: EvidenceSource | null;
  supportingEvidence: EvidenceSource[];
  contradictingEvidence: EvidenceSource[];
  neutralEvidence: EvidenceSource[];
  createdAt?: { seconds: number; nanoseconds: number } | string;
}

export type StreamEvent =
  | { type: 'ping'; ts: number }
  | { type: 'stage_start'; stage: StageKey; label: string }
  | { type: 'stage_complete'; stage: StageKey; label: string; detail?: string }
  | { type: 'stage_skipped'; stage: StageKey; label: string; detail?: string }
  | { type: 'stage_error'; stage: StageKey; label: string; detail: string }
  | { type: 'complete'; report: VerificationReport }
  | { type: 'error'; message: string; code?: string };

export const PIPELINE_STAGES: Array<{ key: StageKey; label: string }> = [
  { key: 'image_analysis', label: 'Analysing uploaded image...' },
  { key: 'exif_extraction', label: 'Extracting image metadata...' },
  { key: 'ocr_extraction', label: 'Extracting embedded text...' },
  { key: 'claim_analysis', label: 'Analysing caption and factual claims...' },
  { key: 'web_search', label: 'Searching external web sources...' },
  { key: 'evidence_comparison', label: 'Comparing available evidence...' },
  { key: 'verdict_generation', label: 'Generating final verification verdict...' },
];
