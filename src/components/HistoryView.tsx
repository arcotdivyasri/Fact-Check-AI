import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  LogIn,
  Search,
  Trash2,
  XCircle,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import type {
  StoredVerificationSummary,
  VerdictType,
} from '../types/verification';

interface HistoryViewProps {
  isSignedIn: boolean;
  isAuthReady: boolean;
  records: StoredVerificationSummary[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSelectRecord: (record: StoredVerificationSummary) => void;
  onDeleteRecord: (id: string) => Promise<void>;
  onSignIn: () => void;
  onStartNew: () => void;
}

function formatRecordDate(val: StoredVerificationSummary['createdAt']): string {
  if (!val) return 'Just now';
  if (typeof val === 'string') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? val : d.toLocaleString();
  }
  if (typeof val === 'object' && typeof val.seconds === 'number') {
    return new Date(val.seconds * 1000).toLocaleString();
  }
  return 'Unknown date';
}

function verdictIcon(verdict: VerdictType) {
  switch (verdict) {
    case 'TRUE':
      return <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />;
    case 'MISLEADING':
      return <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />;
    case 'FALSE':
      return <XCircle className="w-4 h-4 text-red-700 shrink-0" />;
    default:
      return <HelpCircle className="w-4 h-4 text-slate-600 shrink-0" />;
  }
}

function verdictTextColor(verdict: VerdictType): string {
  switch (verdict) {
    case 'TRUE':
      return 'text-emerald-800';
    case 'MISLEADING':
      return 'text-amber-800';
    case 'FALSE':
      return 'text-red-800';
    default:
      return 'text-slate-700';
  }
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  isSignedIn,
  isAuthReady,
  records,
  loading,
  error,
  onRefresh,
  onSelectRecord,
  onDeleteRecord,
  onSignIn,
  onStartNew,
}) => {
  const [query, setQuery] = useState('');
  const [verdictFilter, setVerdictFilter] = useState<'ALL' | VerdictType>('ALL');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records.filter((rec) => {
      if (verdictFilter !== 'ALL' && rec.verdict !== verdictFilter) return false;
      if (!q) return true;
      return (
        rec.submittedText.toLowerCase().includes(q) ||
        rec.summaryExplanation.toLowerCase().includes(q) ||
        rec.id.toLowerCase().includes(q)
      );
    });
  }, [records, query, verdictFilter]);

  const handleConfirmDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteRecord(id);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  if (!isAuthReady) {
    return (
      <div className="bg-[#F5F5FC] border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
        Checking account status…
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <section className="bg-[#F3F0FA] border border-slate-200 rounded-xl p-8 sm:p-10 text-center space-y-4 max-w-2xl mx-auto fc-enter fc-card-soft">
        <h2 className="text-xl font-semibold text-slate-900">
          Cloud Verification History
        </h2>
        <p className="text-sm text-slate-600 leading-relaxed max-w-md mx-auto">
          Sign in with Google to save completed verification reports, inspect past evidence sources, and manage records stored privately in Firestore. Uploaded image binaries are never saved.
        </p>
        <div className="pt-2">
          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg fc-btn cursor-pointer min-h-[44px]"
          >
            <LogIn className="w-4 h-4" />
            Sign in with Google
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-5 fc-enter">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Verification History
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            {records.length} stored record{records.length === 1 ? '' : 's'} · Private to your account
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-[#F5F5FC] border border-slate-300 rounded-lg fc-btn fc-btn-soft self-start sm:self-auto min-h-[40px] cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="bg-[#F3F0FA] border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 fc-card-soft">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search claims, explanations, or report IDs…"
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#F1F4FA] border border-slate-300 rounded-lg fc-input"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#E7E6F4] rounded-lg self-start lg:self-auto">
          {(
            [
              ['ALL', 'All'],
              ['TRUE', 'True'],
              ['MISLEADING', 'Misleading'],
              ['FALSE', 'False'],
              ['INSUFFICIENT EVIDENCE', 'Insufficient'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setVerdictFilter(val)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md fc-tab whitespace-nowrap cursor-pointer ${
                verdictFilter === val
                  ? 'bg-[#F5F5FC] text-slate-900 shadow-sm'
                  : 'text-slate-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Records List */}
      <div className="bg-[#F5F5FC] border border-slate-200 rounded-xl overflow-hidden fc-card-soft">
        {loading && records.length === 0 ? (
          <div className="divide-y divide-slate-100">
            {[1, 2, 3].map((row) => (
              <div key={row} className="p-5 space-y-2.5">
                <div className="h-4 rounded-md w-1/3 fc-skeleton" />
                <div className="h-3 rounded-md w-2/3 fc-skeleton" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8 sm:p-10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-800">
              {records.length === 0
                ? 'No verification records saved yet'
                : 'No records match your current search or verdict filter'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {records.length === 0
                ? 'Run a verification from the Verify workspace and your completed reports will be stored here.'
                : 'Try clearing your search text or selecting "All" verdicts.'}
            </p>
            {records.length === 0 && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={onStartNew}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg fc-btn cursor-pointer min-h-[40px]"
                >
                  Run First Verification
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {filtered.map((rec) => {
              const sourceCount =
                (rec.supportingEvidence?.length || 0) +
                (rec.contradictingEvidence?.length || 0) +
                (rec.neutralEvidence?.length || 0);
              const isConfirming = confirmDeleteId === rec.id;

              return (
                <li
                  key={rec.id}
                  className="p-4 sm:p-5 fc-row flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className={`inline-flex items-center gap-1.5 font-semibold ${verdictTextColor(rec.verdict)}`}>
                        {verdictIcon(rec.verdict)}
                        {rec.verdict}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="font-mono text-slate-600 tabular-nums">
                        {rec.confidenceScore}/100
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-slate-500">
                        {rec.submissionType === 'image_text' ? 'Image + Text' : 'Text Only'}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-slate-500 tabular-nums">
                        {sourceCount} source{sourceCount === 1 ? '' : 's'}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-slate-400 font-mono text-[11px] tabular-nums">
                        {formatRecordDate(rec.createdAt)}
                      </span>
                    </div>

                    <p className="text-sm font-medium text-slate-900 line-clamp-2 break-words">
                      {rec.submittedText || 'Image-only verification submission'}
                    </p>
                    <p className="text-xs text-slate-500 line-clamp-1 break-words">
                      {rec.summaryExplanation}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          disabled={deletingId === rec.id}
                          onClick={() => handleConfirmDelete(rec.id)}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md fc-btn fc-btn-peach cursor-pointer min-h-[36px]"
                        >
                          {deletingId === rec.id ? 'Deleting…' : 'Confirm delete'}
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === rec.id}
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-[#F3F0FA] border border-slate-300 rounded-md fc-btn fc-btn-soft cursor-pointer min-h-[36px]"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onSelectRecord(rec)}
                          className="px-3.5 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#F3F0FA] border border-slate-200 rounded-md fc-btn fc-btn-soft whitespace-nowrap cursor-pointer min-h-[36px]"
                        >
                          View Details
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(rec.id)}
                          aria-label={`Delete record ${rec.id}`}
                          className="inline-flex items-center justify-center w-9 h-9 text-slate-500 hover:text-red-700 hover:bg-red-50 border border-transparent hover:border-red-200 rounded-md fc-btn fc-btn-peach cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
};
