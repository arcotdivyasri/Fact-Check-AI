import type {
  EvidenceSource,
  StoredVerificationSummary,
  VerificationReport,
} from '../types/verification';

const TIER_RANK: Record<string, number> = {
  'Government / Official': 6,
  'Academic / Research': 5,
  'Fact-Check Organization': 4,
  'Reference / Encyclopedia': 3,
  'Established News': 3,
  'General Web Source': 1,
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'have', 'has', 'had', 'been', 'will', 'would', 'could', 'should', 'what',
  'when', 'where', 'which', 'who', 'whom', 'why', 'how', 'does', 'did', 'not',
  'but', 'about', 'into', 'over', 'after', 'before', 'under', 'between', 'end',
  'season', 'alive', 'dead', 'true', 'false', 'is', 'in', 'of', 'at', 'to', 'on',
]);

function tokenize(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 2 && !STOP_WORDS.has(t))
    )
  );
}

function isLikelyIrrelevantLegacySource(src: EvidenceSource, queryText: string): boolean {
  const titleLower = src.title.toLowerCase().replace(/\s*\(wikidata\)\s*$/i, '').trim();
  const qLower = queryText.toLowerCase();
  if (
    (/^\d{1,4}$/.test(titleLower) || /\((number|year|letter|word)\)$/i.test(titleLower)) &&
    !/\b(number|digit|math|mathematics|prime|integer|year\s+\d+)\b/.test(qLower)
  ) {
    return true;
  }
  const note = (src.relevanceNote || '').toLowerCase();
  if (/\b(not relevant|irrelevant|unrelated|off-topic|different subject|homonym)\b/.test(note)) {
    return true;
  }
  return false;
}

function rankLegacySources(
  sources: EvidenceSource[],
  queryText: string
): EvidenceSource[] {
  const queryTokens = tokenize(queryText);
  return [...sources]
    .filter((s) => !isLikelyIrrelevantLegacySource(s, queryText))
    .sort((a, b) => {
      const da = a.directlyAnswersQuestion ? 1 : 0;
      const db = b.directlyAnswersQuestion ? 1 : 0;
      if (db !== da) return db - da;

      const sa = typeof a.relevanceScore === 'number' ? a.relevanceScore : -1;
      const sb = typeof b.relevanceScore === 'number' ? b.relevanceScore : -1;
      if (sa >= 0 || sb >= 0) {
        if (sb !== sa) return sb - sa;
      }

      // Token overlap fallback for older saved records without relevanceScore
      const scoreOverlap = (src: EvidenceSource) => {
        const tLower = src.title.toLowerCase();
        const combined = `${src.title} ${src.snippet}`.toLowerCase();
        let score = 0;
        for (const tok of queryTokens) {
          if (tLower.includes(tok)) score += 16;
          else if (combined.includes(tok)) score += 6;
        }
        return score;
      };
      const oa = scoreOverlap(a);
      const ob = scoreOverlap(b);
      if (ob !== oa) return ob - oa;

      return (TIER_RANK[b.reliabilityTier] ?? 0) - (TIER_RANK[a.reliabilityTier] ?? 0);
    });
}

function pickBestSource(
  explicitTop: EvidenceSource | null | undefined,
  supporting: EvidenceSource[],
  contradicting: EvidenceSource[],
  neutral: EvidenceSource[],
  queryText: string
): EvidenceSource | null {
  if (explicitTop && !isLikelyIrrelevantLegacySource(explicitTop, queryText)) {
    return explicitTop;
  }
  const primary = rankLegacySources([...supporting, ...contradicting], queryText);
  if (primary.length > 0) return primary[0];
  const rankedNeutral = rankLegacySources(neutral, queryText);
  if (
    rankedNeutral.length > 0 &&
    (rankedNeutral[0].directlyAnswersQuestion || (rankedNeutral[0].relevanceScore ?? 0) >= 60)
  ) {
    return rankedNeutral[0];
  }
  return null;
}

function timestampToIso(val: StoredVerificationSummary['createdAt']): string {
  if (typeof val === 'object' && val && typeof val.seconds === 'number') {
    return new Date(val.seconds * 1000).toISOString();
  }
  if (typeof val === 'string' && val.trim()) {
    return val;
  }
  return new Date().toISOString();
}

export function storedToReport(rec: StoredVerificationSummary): VerificationReport {
  const queryText = [rec.submittedText, rec.primarySubject, rec.normalizedClaim]
    .filter(Boolean)
    .join(' ');
  const supporting = rankLegacySources(rec.supportingEvidence ?? [], queryText);
  const contradicting = rankLegacySources(rec.contradictingEvidence ?? [], queryText);
  const neutral = rankLegacySources(rec.neutralEvidence ?? [], queryText);
  const mostRelevantEvidence = pickBestSource(
    rec.mostRelevantEvidence,
    supporting,
    contradicting,
    neutral,
    queryText
  );

  return {
    id: rec.id,
    submissionType: rec.submissionType,
    submittedText: rec.submittedText,
    hasImage: rec.hasImage,
    imageMimeType: rec.imageMimeType,
    imageDimensions: rec.imageDimensions,
    timestamp: timestampToIso(rec.createdAt),
    verdict: rec.verdict,
    confidenceScore: rec.confidenceScore,
    confidenceNote:
      'Evidence-based confidence indicator derived from source quality, consistency, and coverage — not a statistically calibrated probability.',
    directAnswer: rec.directAnswer,
    inputIntent: rec.inputIntent,
    summaryExplanation: rec.summaryExplanation,
    verdictRationale: rec.verdictRationale ?? [],
    accurateElements: rec.accurateElements ?? [],
    misleadingElements: rec.misleadingElements ?? [],
    limitations: rec.limitations ?? [],
    searchStatus: rec.searchStatus,
    searchMessage:
      rec.searchStatus === 'available'
        ? 'Loaded saved evidence from this report.'
        : rec.searchStatus === 'partial'
        ? 'Limited external evidence was available at verification time.'
        : 'No external web evidence was retrieved when this verification ran.',
    visualAnalysis: rec.visualAnalysis
      ? {
          objectiveDescription: rec.visualAnalysis.objectiveDescription,
          objects: rec.visualAnalysis.objects ?? [],
          peopleAndActivities: [],
          placesAndSurroundings: [],
          relevantContextToCaption: rec.visualAnalysis.relevantContextToCaption,
          potentialInconsistencies: rec.visualAnalysis.potentialInconsistencies ?? [],
          authenticityLimitation: rec.visualAnalysis.authenticityLimitation,
        }
      : null,
    exifMetadata: rec.exifMetadata
      ? {
          dateTime: rec.exifMetadata.dateTime,
          cameraMake: 'Not Available',
          cameraModel: 'Not Available',
          camera: rec.exifMetadata.camera,
          lens: 'Not Available',
          gpsCoordinates: rec.exifMetadata.gpsCoordinates,
          dimensions: rec.exifMetadata.dimensions,
          fileFormat: rec.exifMetadata.fileFormat,
          fileSize: rec.exifMetadata.fileSize,
          software: rec.exifMetadata.software,
          orientation: rec.exifMetadata.orientation,
          exposureInfo: rec.exifMetadata.exposureInfo,
          colorSpace: 'Not Available',
          availableCount: rec.exifMetadata.availableCount,
          notes: [],
        }
      : null,
    ocrResult: rec.ocrSummary ?? null,
    claimAnalysis: {
      preprocessedText: rec.submittedText,
      inputIntent: rec.inputIntent,
      primarySubject: rec.primarySubject,
      normalizedClaim: rec.normalizedClaim,
      factualClaims: (rec.claimAnalysis?.factualClaims ?? []).map((c) => ({
        claim: c,
        verifiable: true,
        category: 'General',
        keywords: [],
      })),
      opinionsFiltered: rec.claimAnalysis?.opinionsFiltered ?? [],
      namedEntities: (rec.claimAnalysis?.namedEntities ?? []).map((n) => ({
        text: n,
        type: 'Entity',
      })),
      keywords: rec.claimAnalysis?.keywords ?? [],
      datesIdentified: rec.claimAnalysis?.datesIdentified ?? [],
      locationsIdentified: rec.claimAnalysis?.locationsIdentified ?? [],
      searchQueries: [],
    },
    evidenceComparison: rec.evidenceComparison ?? {
      contextualDiscrepancies: [],
      dateDiscrepancies: [],
      geographicalInconsistencies: [],
      imageCaptionContradictions: [],
      unsupportedClaims: [],
      supportingFindings: [],
    },
    supportingEvidence: supporting,
    contradictingEvidence: contradicting,
    neutralEvidence: neutral,
    mostRelevantEvidence,
    evidenceBasis: rec.evidenceBasis,
    searchProvider: rec.searchProvider,
    modelUsed: 'Saved snapshot',
  };
}
