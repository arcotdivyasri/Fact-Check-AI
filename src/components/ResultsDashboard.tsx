import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookmarkCheck,
  BookmarkPlus,
  BookOpen,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  HelpCircle,
  Image as ImageIcon,
  RotateCcw,
  Scale,
  ScanText,
  Settings2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { ConfidenceRing } from './ConfidenceRing';
import type {
  EvidenceBasis,
  EvidenceSource,
  VerdictType,
  VerificationReport,
} from '../types/verification';

interface ResultsDashboardProps {
  report: VerificationReport;
  imagePreviewUrl: string | null;
  onReset: () => void;
  isSignedIn: boolean;
  isSaved: boolean;
  isSaving: boolean;
  saveError: string | null;
  onSave: () => void;
  onRequestSignIn: () => void;
  viewMode?: 'live' | 'saved';
  onBackToHistory?: () => void;
}

function getVerdictTheme(verdict: VerdictType) {
  switch (verdict) {
    case 'TRUE':
      return {
        bg: 'bg-emerald-50/90',
        border: 'border-emerald-200',
        badgeBg: 'bg-emerald-700',
        text: 'text-emerald-950',
        accent: 'text-emerald-700',
        bar: 'bg-emerald-600',
        Icon: CheckCircle2,
      };
    case 'MISLEADING':
      return {
        bg: 'bg-amber-50/90',
        border: 'border-amber-200',
        badgeBg: 'bg-amber-600',
        text: 'text-amber-950',
        accent: 'text-amber-700',
        bar: 'bg-amber-600',
        Icon: AlertTriangle,
      };
    case 'FALSE':
      return {
        bg: 'bg-red-50/90',
        border: 'border-red-200',
        badgeBg: 'bg-red-700',
        text: 'text-red-950',
        accent: 'text-red-700',
        bar: 'bg-red-600',
        Icon: XCircle,
      };
    default:
      return {
        bg: 'bg-[#EAE9F6]',
        border: 'border-slate-300',
        badgeBg: 'bg-slate-700',
        text: 'text-slate-900',
        accent: 'text-slate-600',
        bar: 'bg-slate-600',
        Icon: HelpCircle,
      };
  }
}

function getEvidenceBasisInfo(
  basis: EvidenceBasis | undefined,
  hasSources: boolean
): { label: string; tone: string } {
  const effective: EvidenceBasis =
    basis ?? (hasSources ? 'external_evidence' : 'insufficient_evidence');
  switch (effective) {
    case 'external_evidence':
      return {
        label: 'Verified External Evidence',
        tone: 'text-emerald-800 bg-[#EFF7F3] border-emerald-200',
      };
    case 'model_knowledge':
      return {
        label: 'Established Reference Knowledge',
        tone: 'text-blue-800 bg-[#F1F4FA] border-blue-200',
      };
    case 'multimodal_analysis':
      return {
        label: 'Visual & Context Analysis',
        tone: 'text-amber-900 bg-[#F9F2E8] border-amber-200',
      };
    default:
      return {
        label: 'Limited Evidence Available',
        tone: 'text-slate-700 bg-[#F3F0FA] border-slate-300',
      };
  }
}

function safeHref(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : '#';
  } catch {
    return '#';
  }
}

const SourceCard: React.FC<{
  source: EvidenceSource;
  stanceLabel: string;
  stanceAccent: string;
}> = ({ source, stanceLabel, stanceAccent }) => (
  <article className="p-4 rounded-xl border border-slate-200 bg-[#F5F5FC] fc-card space-y-2">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
      <span className={`font-semibold ${stanceAccent}`}>{stanceLabel}</span>
      <span aria-hidden="true">·</span>
      <span>{source.reliabilityTier}</span>
      <span aria-hidden="true">·</span>
      <span className="font-mono text-slate-600">{source.domain}</span>
      {source.publicationDate && source.publicationDate !== 'Not Available' && (
        <>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{source.publicationDate}</span>
        </>
      )}
    </div>

    <a
      href={safeHref(source.url)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-start gap-1.5 text-sm font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline break-words leading-snug"
    >
      <span>{source.title}</span>
      <ExternalLink className="w-3.5 h-3.5 shrink-0 mt-0.5" />
    </a>

    {source.relevanceNote && (
      <p className="text-xs text-slate-700 leading-relaxed">{source.relevanceNote}</p>
    )}

    {source.snippet && (
      <p className="text-xs text-slate-600 leading-relaxed break-words border-l-2 border-slate-200 pl-3">
        {source.snippet}
      </p>
    )}
  </article>
);

const MostRelevantSourceCard: React.FC<{ source: EvidenceSource }> = ({ source }) => {
  const isSupporting = source.stance === 'supporting';
  const isContradicting = source.stance === 'contradicting';
  const tone = isSupporting
    ? {
        wrapper: 'border-emerald-300 bg-emerald-50/55',
        label: 'text-emerald-800',
        stanceText: 'Supporting',
        bar: 'border-emerald-300',
      }
    : isContradicting
    ? {
        wrapper: 'border-red-300 bg-red-50/55',
        label: 'text-red-800',
        stanceText: 'Contradicting',
        bar: 'border-red-300',
      }
    : {
        wrapper: 'border-blue-300 bg-blue-50/55',
        label: 'text-blue-800',
        stanceText: 'Key Reference',
        bar: 'border-blue-300',
      };

  return (
    <article className={`p-5 rounded-xl border-2 ${tone.wrapper} space-y-2.5 shadow-sm fc-card ${isSupporting ? 'fc-card-mint' : isContradicting ? 'fc-card-peach' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider ${tone.label}`}>
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          Most Relevant Evidence
        </span>
        <span className={`text-xs font-semibold ${tone.label}`}>
          {tone.stanceText}
          {source.directlyAnswersQuestion ? ' · Directly answers question' : ''}
        </span>
      </div>

      <a
        href={safeHref(source.url)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-start gap-1.5 text-base font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline break-words leading-snug"
      >
        <span>{source.title}</span>
        <ExternalLink className="w-4 h-4 shrink-0 mt-0.5" />
      </a>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
        <span>{source.reliabilityTier}</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono text-slate-700">{source.domain}</span>
        {source.publicationDate && source.publicationDate !== 'Not Available' && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{source.publicationDate}</span>
          </>
        )}
      </div>

      {source.relevanceNote && (
        <p className="text-sm text-slate-800 leading-relaxed">{source.relevanceNote}</p>
      )}

      {source.snippet && (
        <p className={`text-xs text-slate-700 leading-relaxed break-words border-l-2 ${tone.bar} pl-3`}>
          {source.snippet}
        </p>
      )}
    </article>
  );
};

const ComparisonList: React.FC<{
  title: string;
  items: string[];
  tone?: 'neutral' | 'warn' | 'good';
}> = ({ title, items, tone = 'neutral' }) => {
  if (items.length === 0) return null;
  const headingColor =
    tone === 'warn' ? 'text-amber-900' : tone === 'good' ? 'text-emerald-900' : 'text-slate-900';
  return (
    <div className="space-y-1.5">
      <h4 className={`text-xs font-semibold ${headingColor}`}>{title}</h4>
      <ul className="space-y-1 text-sm text-slate-700 list-disc pl-5 leading-relaxed">
        {items.map((item, i) => (
          <li key={i} className="break-words">{item}</li>
        ))}
      </ul>
    </div>
  );
};

export const ResultsDashboard: React.FC<ResultsDashboardProps> = ({
  report,
  imagePreviewUrl,
  onReset,
  isSignedIn,
  isSaved,
  isSaving,
  saveError,
  onSave,
  onRequestSignIn,
  viewMode = 'live',
  onBackToHistory,
}) => {
  const theme = getVerdictTheme(report.verdict);
  const VerdictIcon = theme.Icon;
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);

  const isSavedOverview = viewMode === 'saved';

  const totalSources =
    report.supportingEvidence.length +
    report.contradictingEvidence.length +
    report.neutralEvidence.length;

  const mostRelevant =
    report.mostRelevantEvidence ??
    report.supportingEvidence[0] ??
    report.contradictingEvidence[0] ??
    (report.neutralEvidence[0] &&
    (report.neutralEvidence[0].directlyAnswersQuestion || (report.neutralEvidence[0].relevanceScore ?? 0) >= 60)
      ? report.neutralEvidence[0]
      : null);

  const otherSupporting = report.supportingEvidence.filter(
    (s) => !mostRelevant || s.url !== mostRelevant.url
  );
  const otherContradicting = report.contradictingEvidence.filter(
    (s) => !mostRelevant || s.url !== mostRelevant.url
  );
  const otherNeutral = report.neutralEvidence.filter(
    (s) => !mostRelevant || s.url !== mostRelevant.url
  );
  const otherCount =
    otherSupporting.length + otherContradicting.length + otherNeutral.length;

  const accurateElements = report.accurateElements ?? [];
  const misleadingElements = report.misleadingElements ?? [];
  const hasMisleadingBreakdown =
    accurateElements.length > 0 || misleadingElements.length > 0;

  const basisInfo = getEvidenceBasisInfo(report.evidenceBasis, totalSources > 0);

  const hasComparisonFindings =
    report.evidenceComparison.supportingFindings.length > 0 ||
    report.evidenceComparison.contextualDiscrepancies.length > 0 ||
    report.evidenceComparison.dateDiscrepancies.length > 0 ||
    report.evidenceComparison.geographicalInconsistencies.length > 0 ||
    report.evidenceComparison.imageCaptionContradictions.length > 0 ||
    report.evidenceComparison.unsupportedClaims.length > 0;

  return (
    <div className="space-y-6 fc-enter">
      {/* Clean Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {isSavedOverview && onBackToHistory && (
            <button
              type="button"
              onClick={onBackToHistory}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-[#F5F5FC] border border-slate-300 rounded-lg fc-btn fc-btn-soft whitespace-nowrap min-h-[38px] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to History
            </button>
          )}
          <span className="text-xs font-medium text-slate-500">
            {isSavedOverview
              ? 'Saved Verification Report'
              : report.submissionType === 'image_text'
              ? 'Image & Text Verification'
              : 'Fact Verification Result'}
            {report.timestamp && (
              <>
                <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {new Date(report.timestamp).toLocaleString()}
                </span>
              </>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isSavedOverview && (
            isSignedIn ? (
              <button
                type="button"
                onClick={onSave}
                disabled={isSaved || isSaving}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border fc-btn whitespace-nowrap min-h-[40px] cursor-pointer disabled:cursor-default ${
                  isSaved
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 fc-btn-mint'
                    : 'bg-[#F5F5FC] text-slate-700 border-slate-300 fc-btn-soft'
                }`}
              >
                {isSaved ? (
                  <>
                    <BookmarkCheck className="w-3.5 h-3.5" />
                    Saved
                  </>
                ) : isSaving ? (
                  'Saving…'
                ) : (
                  <>
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    Save to History
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={onRequestSignIn}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#F5F5FC] text-slate-700 border border-slate-300 rounded-lg fc-btn fc-btn-soft whitespace-nowrap min-h-[40px] cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Sign in to Save
              </button>
            )
          )}

          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg fc-btn whitespace-nowrap min-h-[40px] shadow-sm cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            New Verification
          </button>
        </div>
      </div>

      {saveError && (
        <div role="alert" className="px-4 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
          {saveError}
        </div>
      )}

      {/* Primary Verdict Card */}
      <section className={`${theme.bg} border ${theme.border} rounded-2xl p-6 sm:p-8 shadow-sm space-y-6 fc-verdict-pop`}>
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-6">
          <div className="space-y-3 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-sm font-bold tracking-wide text-white fc-verdict-badge ${theme.badgeBg}`}
              >
                <VerdictIcon className="w-4 h-4 shrink-0" />
                {report.verdict}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${basisInfo.tone}`}
              >
                {report.evidenceBasis === 'model_knowledge' ? (
                  <BookOpen className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                )}
                {basisInfo.label}
              </span>
            </div>

            {report.directAnswer && (
              <div className="space-y-1 pt-1">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Direct Answer
                </p>
                <p className="text-lg sm:text-xl font-semibold text-slate-950 leading-snug break-words">
                  {report.directAnswer}
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {report.hasImage
                  ? 'Submitted Caption / Claim'
                  : report.inputIntent === 'factual_question'
                  ? 'Your Question'
                  : report.inputIntent === 'opinion'
                  ? 'Submitted Opinion'
                  : 'Submitted Claim'}
              </p>
              <p className="text-base sm:text-lg font-medium text-slate-900 leading-snug break-words">
                {report.submittedText || 'Image submitted without an accompanying text claim.'}
              </p>
              {report.claimAnalysis.detectedLanguageNote && (
                <p className="text-xs text-slate-500 leading-snug">
                  Interpreted: {report.claimAnalysis.normalizedClaim || report.claimAnalysis.preprocessedText}
                </p>
              )}
            </div>
          </div>

          {/* Circular Confidence Indicator */}
          <div className="flex justify-center md:justify-end shrink-0">
            <ConfidenceRing
              score={report.confidenceScore}
              verdict={report.verdict}
              size={112}
              strokeWidth={10}
            />
          </div>
        </div>

        {/* Clear Explanation */}
        <div className="pt-5 border-t border-slate-900/10 space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
            Explanation
          </h2>
          <p className="text-sm sm:text-base text-slate-900 leading-relaxed">
            {report.summaryExplanation}
          </p>
          {report.needsClarification && report.clarificationQuestion && (
            <div className="mt-2 p-4 rounded-xl bg-[#F3F0FA] border border-slate-300 flex items-start gap-3">
              <HelpCircle className="w-4 h-4 text-[#1D4ED8] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-xs font-semibold text-slate-900">Need a quick clarification</p>
                <p className="text-sm text-slate-700 leading-relaxed">
                  {report.clarificationQuestion}
                </p>
              </div>
            </div>
          )}
          {report.verdictRationale.length > 0 && (
            <ul className="space-y-1.5 text-sm text-slate-700 list-disc pl-5 leading-relaxed">
              {report.verdictRationale.map((point, idx) => (
                <li key={idx} className="break-words">{point}</li>
              ))}
            </ul>
          )}

          {hasMisleadingBreakdown && (
            <div className="mt-4 pt-4 border-t border-slate-900/10 grid grid-cols-1 md:grid-cols-2 gap-4">
              {accurateElements.length > 0 && (
                <div className="rounded-xl bg-[#EFF7F3] border border-emerald-200 p-4 space-y-2">
                  <h3 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-800">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    What’s Accurate
                  </h3>
                  <ul className="space-y-1 text-sm text-slate-800 list-disc pl-5 leading-relaxed">
                    {accurateElements.map((item, idx) => (
                      <li key={idx} className="break-words">{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              {misleadingElements.length > 0 && (
                <div className="rounded-xl bg-[#F9F2E8] border border-amber-200 p-4 space-y-2">
                  <h3 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-800">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    What’s Misleading
                  </h3>
                  <ul className="space-y-1 text-sm text-slate-800 list-disc pl-5 leading-relaxed">
                    {misleadingElements.map((item, idx) => (
                      <li key={idx} className="break-words">{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Submitted Image Preview (Image + Text Mode) */}
      {report.hasImage && (
        <section className="bg-[#F3F0FA] border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-3 fc-card-soft fc-enter-delayed">
          <h3 className="text-sm font-semibold text-slate-900">Submitted Image</h3>
          {imagePreviewUrl ? (
            <div className="rounded-xl overflow-hidden border border-slate-200 bg-[#F1F4FA] max-h-80 flex items-center justify-center">
              <img
                src={imagePreviewUrl}
                alt="Uploaded image analyzed during fact verification"
                referrerPolicy="no-referrer"
                className="w-full max-h-80 object-contain"
              />
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-[#F1F4FA] px-4 py-4 flex items-center gap-3 text-xs text-slate-600">
              <ImageIcon className="w-5 h-5 text-slate-400 shrink-0" />
              <div>
                <p className="font-medium text-slate-800">
                  Image analyzed ({report.imageMimeType || 'image'} · {report.imageDimensions})
                </p>
                <p className="text-slate-500 mt-0.5">
                  Image binaries are not stored in saved reports. See the visual analysis, OCR, and metadata findings below.
                </p>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Evidence Section */}
      <section className="bg-[#F3F0FA] border border-slate-200 rounded-2xl p-5 sm:p-7 space-y-5 fc-enter-delayed fc-card-soft">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-4">
          <h3 className="text-base font-semibold text-slate-900">Evidence & Sources</h3>
          {totalSources > 0 && (
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              {totalSources} relevant source{totalSources === 1 ? '' : 's'}
            </span>
          )}
        </div>

        {totalSources === 0 ? (
          report.evidenceBasis === 'model_knowledge' ? (
            <div className="flex items-start gap-3 p-4 rounded-xl bg-blue-50/70 border border-blue-200/80 text-sm text-blue-950">
              <BookOpen className="w-4 h-4 shrink-0 mt-0.5 text-blue-700" />
              <div className="space-y-1">
                <p className="font-medium">No directly relevant external sources found</p>
                <p className="text-xs text-blue-900/80 leading-relaxed">
                  Unrelated keyword matches were excluded. Because this is a well-established reference fact, the direct answer above reflects established general knowledge rather than an external webpage citation.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-3 p-4 rounded-xl bg-[#F1F4FA] border border-slate-200 text-sm text-slate-700">
              <HelpCircle className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
              <div className="space-y-1">
                <p className="font-medium text-slate-900">No directly relevant external sources found</p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  FactCheck AI filters out unrelated keyword matches and only displays real, verified links that directly address your question.
                </p>
              </div>
            </div>
          )
        ) : (
          <div className="space-y-6">
            {mostRelevant && <MostRelevantSourceCard source={mostRelevant} />}

            {otherCount > 0 && (
              <div className="space-y-5 pt-2">
                {otherSupporting.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-800">
                      Other Supporting Sources ({otherSupporting.length})
                    </h4>
                    <div className="grid grid-cols-1 gap-3">
                      {otherSupporting.map((src, idx) => (
                        <SourceCard
                          key={`sup-${src.url}-${idx}`}
                          source={src}
                          stanceLabel="Supporting"
                          stanceAccent="text-emerald-700"
                        />
                      ))}
                    </div>
                  </div>
                )}

                {otherContradicting.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-red-800">
                      Other Contradicting Sources ({otherContradicting.length})
                    </h4>
                    <div className="grid grid-cols-1 gap-3">
                      {otherContradicting.map((src, idx) => (
                        <SourceCard
                          key={`con-${src.url}-${idx}`}
                          source={src}
                          stanceLabel="Contradicting"
                          stanceAccent="text-red-700"
                        />
                      ))}
                    </div>
                  </div>
                )}

                {otherNeutral.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Additional Relevant Context ({otherNeutral.length})
                    </h4>
                    <div className="grid grid-cols-1 gap-3">
                      {otherNeutral.map((src, idx) => (
                        <SourceCard
                          key={`neu-${src.url}-${idx}`}
                          source={src}
                          stanceLabel="Context"
                          stanceAccent="text-slate-600"
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Cross-Modal Comparison Findings */}
      {hasComparisonFindings && (
        <section className="bg-[#F5F5FC] border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4 fc-card-soft fc-enter-late">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Scale className="w-4 h-4 text-slate-500" />
            <h3 className="text-base font-semibold text-slate-900">Key Findings</h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <ComparisonList
              title="Image–Caption Contradictions"
              items={report.evidenceComparison.imageCaptionContradictions}
              tone="warn"
            />
            <ComparisonList
              title="Supporting Findings"
              items={report.evidenceComparison.supportingFindings}
              tone="good"
            />
            <ComparisonList
              title="Contextual Discrepancies"
              items={report.evidenceComparison.contextualDiscrepancies}
              tone="warn"
            />
            <ComparisonList
              title="Date Discrepancies"
              items={report.evidenceComparison.dateDiscrepancies}
              tone="warn"
            />
            <ComparisonList
              title="Geographical Inconsistencies"
              items={report.evidenceComparison.geographicalInconsistencies}
              tone="warn"
            />
            <ComparisonList
              title="Unverified Aspects"
              items={report.evidenceComparison.unsupportedClaims}
              tone="neutral"
            />
          </div>
        </section>
      )}

      {/* Image Forensic Modules */}
      {report.hasImage && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {report.visualAnalysis && (
            <section className="bg-[#F5F5FC] border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4 fc-card-soft fc-enter-late">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                <Eye className="w-4 h-4 text-slate-500" />
                <h3 className="text-base font-semibold text-slate-900">Visual Analysis</h3>
              </div>
              <p className="text-sm text-slate-800 leading-relaxed">
                {report.visualAnalysis.objectiveDescription}
              </p>
              <div className="space-y-3 text-sm">
                <div>
                  <h4 className="text-xs font-semibold text-slate-600 mb-1">
                    Relevance to Caption
                  </h4>
                  <p className="text-slate-700 leading-relaxed">
                    {report.visualAnalysis.relevantContextToCaption}
                  </p>
                </div>
                {report.visualAnalysis.objects.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-slate-600 mb-1">Visible Objects</h4>
                    <p className="text-slate-700">{report.visualAnalysis.objects.join(' · ')}</p>
                  </div>
                )}
                {report.visualAnalysis.placesAndSurroundings.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-slate-600 mb-1">
                      Setting & Surroundings
                    </h4>
                    <p className="text-slate-700">
                      {report.visualAnalysis.placesAndSurroundings.join(' · ')}
                    </p>
                  </div>
                )}
                {report.visualAnalysis.potentialInconsistencies.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-amber-800 mb-1">
                      Visual Inconsistencies
                    </h4>
                    <ul className="list-disc pl-5 text-slate-700 space-y-0.5">
                      {report.visualAnalysis.potentialInconsistencies.map((inc, i) => (
                        <li key={i}>{inc}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="text-xs text-slate-500 pt-2 border-t border-slate-100 leading-relaxed">
                  {report.visualAnalysis.authenticityLimitation}
                </p>
              </div>
            </section>
          )}

          <div className="space-y-6">
            {report.exifMetadata && (
              <section className="bg-[#F5F5FC] border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4 fc-card-soft fc-enter-late">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Camera className="w-4 h-4 text-slate-500" />
                    <h3 className="text-base font-semibold text-slate-900">Image Metadata</h3>
                  </div>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">
                    {report.exifMetadata.availableCount} EXIF fields
                  </span>
                </div>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2.5 text-sm">
                  {(
                    [
                      ['Date / Time', report.exifMetadata.dateTime],
                      ['Camera', report.exifMetadata.camera],
                      ['GPS Coordinates', report.exifMetadata.gpsCoordinates],
                      ['Dimensions', report.exifMetadata.dimensions],
                      ['Format / Size', `${report.exifMetadata.fileFormat} · ${report.exifMetadata.fileSize}`],
                      ['Software', report.exifMetadata.software],
                      ['Exposure', report.exifMetadata.exposureInfo],
                      ['Orientation', report.exifMetadata.orientation],
                    ] as const
                  ).map(([label, val]) => (
                    <div key={label} className="border-b border-slate-100 pb-2">
                      <dt className="text-xs text-slate-500">{label}</dt>
                      <dd
                        className={`font-mono text-xs mt-0.5 break-words tabular-nums ${
                          val === 'Not Available' ? 'text-slate-400 italic' : 'text-slate-900'
                        }`}
                      >
                        {val}
                      </dd>
                    </div>
                  ))}
                </dl>
                {report.exifMetadata.notes.length > 0 && (
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {report.exifMetadata.notes[0]}
                  </p>
                )}
              </section>
            )}

            {report.ocrResult && (
              <section className="bg-[#F5F5FC] border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-3 fc-card-soft fc-enter-late">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <ScanText className="w-4 h-4 text-slate-500" />
                    <h3 className="text-base font-semibold text-slate-900">Embedded Text (OCR)</h3>
                  </div>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">
                    {report.ocrResult.found ? `${report.ocrResult.confidence}% conf.` : 'None found'}
                  </span>
                </div>
                {report.ocrResult.found ? (
                  <pre className="text-xs font-mono text-slate-800 bg-[#F1F4FA] border border-slate-200/80 rounded-xl p-3.5 whitespace-pre-wrap break-words leading-relaxed max-h-56 overflow-y-auto">
                    {report.ocrResult.text}
                  </pre>
                ) : (
                  <p className="text-sm text-slate-500 leading-relaxed">
                    {report.ocrResult.note}
                  </p>
                )}
              </section>
            )}
          </div>
        </div>
      )}

      {/* Expandable Technical Details */}
      <section className="bg-[#F5F5FC] border border-slate-200 rounded-2xl overflow-hidden fc-card-soft">
        <button
          type="button"
          onClick={() => setShowTechnicalDetails((prev) => !prev)}
          aria-expanded={showTechnicalDetails}
          className="w-full px-5 sm:px-6 py-4 flex items-center justify-between gap-3 text-left fc-accordion-btn cursor-pointer"
        >
          <span className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
            <Settings2 className="w-4 h-4 text-slate-500" />
            Technical Details
          </span>
          {showTechnicalDetails ? (
            <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
          )}
        </button>

        {showTechnicalDetails && (
          <div className="px-5 sm:px-6 pb-6 pt-2 border-t border-slate-100 space-y-5 text-xs text-slate-600 fc-enter">
            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <dt className="text-slate-400">Report ID</dt>
                <dd className="font-mono text-slate-800 mt-0.5 break-all">{report.id}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Checked At</dt>
                <dd className="font-mono text-slate-800 mt-0.5 tabular-nums">
                  {new Date(report.timestamp).toLocaleString()}
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Input Mode</dt>
                <dd className="text-slate-800 mt-0.5">
                  {report.submissionType === 'image_text' ? 'Image + Text' : 'Text Only'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">AI Model Used</dt>
                <dd className="font-mono text-slate-800 mt-0.5 break-words">{report.modelUsed}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Evidence Source</dt>
                <dd className="text-slate-800 mt-0.5">
                  {report.searchProvider || (totalSources > 0 ? 'External retrieval' : 'None retrieved')}
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Evidence Basis</dt>
                <dd className="text-slate-800 mt-0.5">{basisInfo.label}</dd>
              </div>
              {report.inputIntent && (
                <div>
                  <dt className="text-slate-400">Detected Intent</dt>
                  <dd className="text-slate-800 mt-0.5 capitalize">
                    {report.inputIntent.replace(/_/g, ' ')}
                  </dd>
                </div>
              )}
              {report.claimAnalysis.primarySubject && (
                <div>
                  <dt className="text-slate-400">Primary Subject</dt>
                  <dd className="text-slate-800 mt-0.5">{report.claimAnalysis.primarySubject}</dd>
                </div>
              )}
              {report.claimAnalysis.normalizedClaim && (
                <div className="sm:col-span-2">
                  <dt className="text-slate-400">Normalized Claim</dt>
                  <dd className="text-slate-800 mt-0.5">{report.claimAnalysis.normalizedClaim}</dd>
                </div>
              )}
              {report.claimAnalysis.detectedLanguageNote && (
                <div className="sm:col-span-2 lg:col-span-3">
                  <dt className="text-slate-400">Normalization Note</dt>
                  <dd className="text-slate-800 mt-0.5">
                    {report.claimAnalysis.detectedLanguageNote}
                  </dd>
                </div>
              )}
            </dl>

            {/* Extracted Claims & Entities */}
            {report.claimAnalysis.factualClaims.length > 0 && (
              <div className="pt-4 border-t border-slate-100 space-y-2">
                <h4 className="font-semibold text-slate-700">Extracted Factual Claims</h4>
                <ul className="list-disc pl-5 space-y-1">
                  {report.claimAnalysis.factualClaims.map((c, idx) => (
                    <li key={idx} className="text-slate-700">
                      {c.claim} <span className="text-slate-400">({c.category})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {report.claimAnalysis.namedEntities.length > 0 && (
              <div className="space-y-1">
                <h4 className="font-semibold text-slate-700">Named Entities</h4>
                <p className="text-slate-600 leading-relaxed">
                  {report.claimAnalysis.namedEntities
                    .map((e) => `${e.text} (${e.type})`)
                    .join(' · ')}
                </p>
              </div>
            )}

            {report.limitations.length > 0 && (
              <div className="pt-4 border-t border-slate-100 space-y-1.5">
                <h4 className="font-semibold text-slate-700">Limitations & Notes</h4>
                <ul className="list-disc pl-5 space-y-1 leading-relaxed">
                  {report.limitations.map((item, idx) => (
                    <li key={idx} className="break-words">{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {report.technicalNotes && report.technicalNotes.length > 0 && (
              <div className="pt-4 border-t border-slate-100 space-y-1.5">
                <h4 className="font-semibold text-slate-700">Retrieval & Model Diagnostics</h4>
                <ul className="list-disc pl-5 space-y-1 font-mono text-[11px] text-slate-500 leading-relaxed">
                  {report.technicalNotes.map((note, idx) => (
                    <li key={idx} className="break-words">{note}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
