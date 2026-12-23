import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type {
  EvidenceSource,
  StoredVerificationSummary,
  VerificationReport,
} from '../types/verification';

const COLLECTION_NAME = 'verifications';
const ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;

function clampStr(val: string | undefined, max: number): string {
  if (!val) return '';
  return val.trim().slice(0, max);
}

function clampList(items: string[] | undefined, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(items)) return [];
  return items
    .filter((i): i is string => typeof i === 'string' && i.trim().length > 0)
    .slice(0, maxItems)
    .map((i) => i.trim().slice(0, maxLen));
}

function sanitizeSingleEvidence(item: EvidenceSource | null | undefined): EvidenceSource | null {
  if (!item || typeof item.url !== 'string' || !/^https?:\/\//i.test(item.url)) {
    return null;
  }
  const clean: EvidenceSource = {
    title: clampStr(item.title, 240) || clampStr(item.domain, 120) || 'Source',
    url: clampStr(item.url, 600),
    domain: clampStr(item.domain, 120),
    snippet: clampStr(item.snippet, 420),
    publicationDate: clampStr(item.publicationDate, 64) || 'Not Available',
    reliabilityTier: item.reliabilityTier,
    stance: item.stance,
    relevanceNote: clampStr(item.relevanceNote, 320),
  };
  if (typeof item.relevanceScore === 'number' && !Number.isNaN(item.relevanceScore)) {
    clean.relevanceScore = Math.max(0, Math.min(100, Math.round(item.relevanceScore)));
  }
  if (typeof item.directlyAnswersQuestion === 'boolean') {
    clean.directlyAnswersQuestion = item.directlyAnswersQuestion;
  }
  return clean;
}

function sanitizeEvidence(items: EvidenceSource[] | undefined): EvidenceSource[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => sanitizeSingleEvidence(item))
    .filter((item): item is EvidenceSource => item !== null)
    .slice(0, 15);
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
  return ID_PATTERN.test(cleaned) ? cleaned : `fc_${Date.now()}`;
}

export async function saveVerificationRecord(
  report: VerificationReport
): Promise<StoredVerificationSummary> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in with Google to save verification history.');
  }
  const safeId = sanitizeId(report.id);
  const path = `${COLLECTION_NAME}/${safeId}`;

  const docPayload: Record<string, unknown> = {
    id: safeId,
    ownerId: user.uid,
    submissionType: report.submissionType,
    submittedText: clampStr(report.submittedText, 4000),
    hasImage: Boolean(report.hasImage),
    imageMimeType: clampStr(report.imageMimeType, 64),
    imageDimensions: clampStr(report.imageDimensions, 64),
    verdict: report.verdict,
    confidenceScore: Math.max(0, Math.min(100, Math.round(report.confidenceScore))),
    summaryExplanation: clampStr(report.summaryExplanation, 4000) || 'No explanation provided.',
    limitations: clampList(report.limitations, 15, 950),
    searchStatus: report.searchStatus,
    claimAnalysis: {
      factualClaims: report.claimAnalysis.factualClaims
        .slice(0, 12)
        .map((c) => clampStr(c.claim, 300)),
      opinionsFiltered: clampList(report.claimAnalysis.opinionsFiltered, 10, 240),
      namedEntities: report.claimAnalysis.namedEntities
        .slice(0, 20)
        .map((e) => `${clampStr(e.text, 60)} (${clampStr(e.type, 24)})`),
      keywords: clampList(report.claimAnalysis.keywords, 20, 60),
      datesIdentified: clampList(report.claimAnalysis.datesIdentified, 15, 80),
      locationsIdentified: clampList(report.claimAnalysis.locationsIdentified, 15, 80),
    },
    evidenceComparison: {
      contextualDiscrepancies: clampList(report.evidenceComparison.contextualDiscrepancies, 10, 300),
      dateDiscrepancies: clampList(report.evidenceComparison.dateDiscrepancies, 10, 300),
      geographicalInconsistencies: clampList(
        report.evidenceComparison.geographicalInconsistencies,
        10,
        300
      ),
      imageCaptionContradictions: clampList(
        report.evidenceComparison.imageCaptionContradictions,
        10,
        300
      ),
      unsupportedClaims: clampList(report.evidenceComparison.unsupportedClaims, 10, 300),
      supportingFindings: clampList(report.evidenceComparison.supportingFindings, 10, 300),
    },
    supportingEvidence: sanitizeEvidence(report.supportingEvidence),
    contradictingEvidence: sanitizeEvidence(report.contradictingEvidence),
    neutralEvidence: sanitizeEvidence(report.neutralEvidence),
    createdAt: serverTimestamp(),
  };

  if (report.directAnswer) {
    docPayload.directAnswer = clampStr(report.directAnswer, 400);
  }
  if (report.inputIntent) {
    docPayload.inputIntent = report.inputIntent;
  }
  if (report.claimAnalysis.primarySubject) {
    docPayload.primarySubject = clampStr(report.claimAnalysis.primarySubject, 160);
  }
  if (report.claimAnalysis.normalizedClaim) {
    docPayload.normalizedClaim = clampStr(report.claimAnalysis.normalizedClaim, 600);
  }
  if (report.evidenceBasis) {
    docPayload.evidenceBasis = report.evidenceBasis;
  }
  if (report.searchProvider) {
    docPayload.searchProvider = clampStr(report.searchProvider, 120);
  }
  if (report.verdictRationale?.length) {
    docPayload.verdictRationale = clampList(report.verdictRationale, 10, 580);
  }
  if (report.accurateElements?.length) {
    docPayload.accurateElements = clampList(report.accurateElements, 8, 580);
  }
  if (report.misleadingElements?.length) {
    docPayload.misleadingElements = clampList(report.misleadingElements, 8, 580);
  }

  const sanitizedTop = sanitizeSingleEvidence(report.mostRelevantEvidence);
  if (sanitizedTop) {
    docPayload.mostRelevantEvidence = sanitizedTop;
  }

  if (report.visualAnalysis) {
    docPayload.visualAnalysis = {
      objectiveDescription: clampStr(report.visualAnalysis.objectiveDescription, 1500),
      relevantContextToCaption: clampStr(report.visualAnalysis.relevantContextToCaption, 1000),
      potentialInconsistencies: clampList(report.visualAnalysis.potentialInconsistencies, 10, 300),
      objects: clampList(report.visualAnalysis.objects, 20, 80),
      authenticityLimitation: clampStr(report.visualAnalysis.authenticityLimitation, 500),
    };
  }

  if (report.exifMetadata) {
    docPayload.exifMetadata = {
      dateTime: clampStr(report.exifMetadata.dateTime, 100),
      camera: clampStr(report.exifMetadata.camera, 120),
      gpsCoordinates: clampStr(report.exifMetadata.gpsCoordinates, 120),
      dimensions: clampStr(report.exifMetadata.dimensions, 64),
      fileFormat: clampStr(report.exifMetadata.fileFormat, 24),
      fileSize: clampStr(report.exifMetadata.fileSize, 40),
      software: clampStr(report.exifMetadata.software, 120),
      orientation: clampStr(report.exifMetadata.orientation, 64),
      exposureInfo: clampStr(report.exifMetadata.exposureInfo, 120),
      availableCount: Math.max(0, Math.round(report.exifMetadata.availableCount)),
    };
  }

  if (report.ocrResult) {
    docPayload.ocrSummary = {
      found: Boolean(report.ocrResult.found),
      text: clampStr(report.ocrResult.text, 2500),
      confidence: Math.max(0, Math.min(100, Math.round(report.ocrResult.confidence))),
      wordCount: Math.max(0, Math.round(report.ocrResult.wordCount)),
      note: clampStr(report.ocrResult.note, 300),
    };
  }

  try {
    await setDoc(doc(db, COLLECTION_NAME, safeId), docPayload);
    return {
      ...(docPayload as unknown as StoredVerificationSummary),
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function getVerificationRecord(
  id: string
): Promise<StoredVerificationSummary | null> {
  if (!ID_PATTERN.test(id) || id.length > 128) {
    return null;
  }
  const path = `${COLLECTION_NAME}/${id}`;
  try {
    const snap = await getDoc(doc(db, COLLECTION_NAME, id));
    if (!snap.exists()) return null;
    return snap.data() as StoredVerificationSummary;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listVerificationRecords(uid: string): Promise<StoredVerificationSummary[]> {
  try {
    const q = query(
      collection(db, COLLECTION_NAME),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snapshot = await getDocs(q);
    const rows = snapshot.docs.map((d) => d.data() as StoredVerificationSummary);
    return rows
      .sort((a, b) => {
        const ta =
          typeof a.createdAt === 'object' && a.createdAt?.seconds
            ? a.createdAt.seconds
            : typeof a.createdAt === 'string'
            ? Date.parse(a.createdAt) / 1000
            : 0;
        const tb =
          typeof b.createdAt === 'object' && b.createdAt?.seconds
            ? b.createdAt.seconds
            : typeof b.createdAt === 'string'
            ? Date.parse(b.createdAt) / 1000
            : 0;
        return tb - ta;
      })
      .slice(0, 50);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, COLLECTION_NAME);
  }
}

export async function deleteVerificationRecord(id: string): Promise<void> {
  const safeId = sanitizeId(id);
  const path = `${COLLECTION_NAME}/${safeId}`;
  try {
    await deleteDoc(doc(db, COLLECTION_NAME, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
