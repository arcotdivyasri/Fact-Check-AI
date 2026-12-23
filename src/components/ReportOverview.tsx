import React from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { ConfidenceRing } from './ConfidenceRing';
import type {
  EvidenceSource,
  VerdictType,
  VerificationReport,
} from '../types/verification';

interface ReportOverviewProps {
  report: VerificationReport;
  onBackToHistory?: () => void;
  onNewVerification: () => void;
}

function getVerdictStyle(verdict: VerdictType) {
  switch (verdict) {
    case 'TRUE':
      return {
        bg: 'bg-emerald-50/85',
        border: 'border-emerald-200',
        badgeBg: 'bg-emerald-700',
        sourceBorder: 'border-emerald-300',
        sourceBg: 'bg-emerald-50/45',
        sourceAccent: 'text-emerald-800',
        Icon: CheckCircle2,
      };
    case 'MISLEADING':
      return {
        bg: 'bg-amber-50/85',
        border: 'border-amber-200',
        badgeBg: 'bg-amber-600',
        sourceBorder: 'border-amber-300',
        sourceBg: 'bg-amber-50/45',
        sourceAccent: 'text-amber-800',
        Icon: AlertTriangle,
      };
    case 'FALSE':
      return {
        bg: 'bg-red-50/85',
        border: 'border-red-200',
        badgeBg: 'bg-red-700',
        sourceBorder: 'border-red-300',
        sourceBg: 'bg-red-50/45',
        sourceAccent: 'text-red-800',
        Icon: XCircle,
      };
    default:
      return {
        bg: 'bg-[#EAE9F6]',
        border: 'border-slate-300',
        badgeBg: 'bg-slate-700',
        sourceBorder: 'border-slate-300',
        sourceBg: 'bg-[#F1F4FA]',
        sourceAccent: 'text-slate-700',
        Icon: HelpCircle,
      };
  }
}

function safeHref(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.toString()
      : '#';
  } catch {
    return '#';
  }
}

function getWebsiteName(source: EvidenceSource): string {
  const domain = (source.domain || '').replace(/^www\./i, '').trim();
  if (domain === 'en.wikipedia.org') return 'Wikipedia';
  if (domain === 'wikidata.org') return 'Wikidata';
  if (domain) return domain;
  try {
    return new URL(source.url).hostname.replace(/^www\./i, '');
  } catch {
    return 'External Source';
  }
}

function pickSingleMostRelevant(report: VerificationReport): EvidenceSource | null {
  if (report.mostRelevantEvidence && safeHref(report.mostRelevantEvidence.url) !== '#') {
    return report.mostRelevantEvidence;
  }
  const primary = [
    ...report.supportingEvidence,
    ...report.contradictingEvidence,
  ].filter((s) => safeHref(s.url) !== '#');
  if (primary.length > 0) return primary[0];

  const relevantNeutral = report.neutralEvidence.filter(
    (s) =>
      safeHref(s.url) !== '#' &&
      (s.directlyAnswersQuestion || (s.relevanceScore ?? 0) >= 60)
  );
  return relevantNeutral[0] ?? null;
}

export const ReportOverview: React.FC<ReportOverviewProps> = ({
  report,
  onBackToHistory,
  onNewVerification,
}) => {
  const style = getVerdictStyle(report.verdict);
  const VerdictIcon = style.Icon;
  const topSource = pickSingleMostRelevant(report);
  const shortExplanation = topSource?.relevanceNote?.trim() || topSource?.snippet?.trim() || '';

  return (
    <div className="max-w-4xl mx-auto space-y-6 fc-enter">
      {/* Clean Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {onBackToHistory && (
            <button
              type="button"
              onClick={onBackToHistory}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-[#F5F5FC] border border-slate-300 rounded-lg fc-btn fc-btn-soft whitespace-nowrap min-h-[40px] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to History
            </button>
          )}
          <span className="text-xs font-medium text-slate-500">
            Report Overview
          </span>
        </div>

        <button
          type="button"
          onClick={onNewVerification}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg fc-btn whitespace-nowrap min-h-[40px] shadow-sm cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          New Verification
        </button>
      </div>

      {/* Main Summary Card: 1. Original Input, 2. Verdict, 3. Circular Confidence, 4. Direct Answer, 5. Short Explanation */}
      <section
        className={`${style.bg} border ${style.border} rounded-2xl p-6 sm:p-8 shadow-sm space-y-6 fc-verdict-pop`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div className="space-y-4 min-w-0 flex-1">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Original Question / Input
              </p>
              <h1 className="text-lg sm:text-2xl font-semibold text-slate-900 leading-snug break-words">
                {report.submittedText || 'Submitted verification claim'}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-sm font-bold tracking-wide text-white fc-verdict-badge ${style.badgeBg}`}
              >
                <VerdictIcon className="w-4 h-4 shrink-0" />
                {report.verdict}
              </span>
            </div>
          </div>

          <div className="flex justify-center sm:justify-end">
            <ConfidenceRing
              score={report.confidenceScore}
              verdict={report.verdict}
              size={116}
              strokeWidth={10}
            />
          </div>
        </div>

        {report.directAnswer && (
          <div className="pt-5 border-t border-slate-900/10 space-y-1.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              Direct Answer
            </h2>
            <p className="text-base sm:text-lg font-semibold text-slate-950 leading-snug break-words">
              {report.directAnswer}
            </p>
          </div>
        )}

        <div className="pt-5 border-t border-slate-900/10 space-y-1.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
            Explanation
          </h2>
          <p className="text-sm sm:text-base text-slate-800 leading-relaxed break-words">
            {report.summaryExplanation}
          </p>
        </div>
      </section>

      {/* 6. Most Relevant Source ONLY */}
      <section className="bg-[#F3F0FA] border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-4 fc-enter-delayed fc-card-soft">
        <div className="flex items-center gap-2">
          <ShieldCheck className={`w-4 h-4 shrink-0 ${topSource ? style.sourceAccent : 'text-slate-400'}`} />
          <h2 className="text-base font-semibold text-slate-900">
            Most Relevant Source
          </h2>
        </div>

        {topSource ? (
          <article className={`p-5 rounded-xl border-2 ${style.sourceBorder} ${style.sourceBg} space-y-2.5 fc-card ${report.verdict === 'TRUE' ? 'fc-card-mint' : report.verdict === 'MISLEADING' ? 'fc-card-peach' : ''}`}>
            <a
              href={safeHref(topSource.url)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-start gap-1.5 text-base font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline break-words leading-snug transition-colors"
            >
              <span>{topSource.title}</span>
              <ExternalLink className="w-4 h-4 shrink-0 mt-0.5" />
            </a>

            {shortExplanation && (
              <p className="text-sm text-slate-700 leading-relaxed break-words">
                {shortExplanation}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
              <span className="font-medium text-slate-600">
                Source: {getWebsiteName(topSource)}
              </span>
              <a
                href={safeHref(topSource.url)}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[#1D4ED8] hover:underline break-all"
              >
                {topSource.url}
              </a>
            </div>
          </article>
        ) : (
          <p className="text-sm text-slate-600 leading-relaxed bg-[#F1F4FA] border border-slate-200 rounded-xl px-4 py-3.5">
            No directly relevant external source was found for this report.
          </p>
        )}
      </section>
    </div>
  );
};
