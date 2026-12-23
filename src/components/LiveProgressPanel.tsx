import React from 'react';
import { AlertTriangle, CheckCircle2, MinusCircle, RotateCcw, X } from 'lucide-react';
import type { PipelineStageState } from '../types/verification';

interface LiveProgressPanelProps {
  stages: PipelineStageState[];
  isRunning: boolean;
  errorMessage: string | null;
  onCancel?: () => void;
  onRetry?: () => void;
}

export const LiveProgressPanel: React.FC<LiveProgressPanelProps> = ({
  stages,
  isRunning,
  errorMessage,
  onCancel,
  onRetry,
}) => {
  const activeCount = stages.filter((s) => s.status !== 'skipped').length;
  const doneCount = stages.filter(
    (s) => s.status === 'completed' || s.status === 'error'
  ).length;
  const progressPct = activeCount > 0 ? Math.round((doneCount / activeCount) * 100) : 0;

  return (
    <section
      aria-label="Verification pipeline progress"
      className="bg-[#F5F5FC] border border-slate-200 rounded-xl p-5 sm:p-7 space-y-5 fc-enter"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            {isRunning
              ? 'Verification Pipeline Running'
              : errorMessage
              ? 'Verification Stopped'
              : 'Pipeline Complete'}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Stages update live as each backend module finishes processing.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className="font-mono text-xs text-slate-600 tabular-nums">
            {doneCount}/{activeCount} stages · {progressPct}%
          </span>
          {isRunning && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-[#E7E6F4] border border-slate-200 rounded-md fc-btn fc-btn-soft cursor-pointer whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5 shrink-0" />
              Cancel
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className={`h-2 w-full rounded-full overflow-hidden ${isRunning ? 'fc-progress-shimmer' : 'bg-[#E7E6F4]'}`}>
        <div
          className={`h-full rounded-full fc-progress-fill ${
            isRunning ? 'fc-progress-fill-active' : ''
          } ${errorMessage ? 'bg-red-500' : 'bg-[#3b82f6]'}`}
          style={{ width: `${Math.max(isRunning ? 8 : 2, progressPct)}%` }}
        />
      </div>

      {/* Stage List */}
      <ol className="divide-y divide-slate-100">
        {stages.map((stage, idx) => {
          const isStageRunning = stage.status === 'running';
          const isDone = stage.status === 'completed';
          const isSkipped = stage.status === 'skipped';
          const isError = stage.status === 'error';

          return (
            <li
              key={stage.key}
              className={`py-3 flex items-start justify-between gap-3 text-sm rounded-lg px-2.5 -mx-2.5 transition-colors duration-200 ${
                isStageRunning ? 'fc-stage-active' : isDone ? 'bg-emerald-50/35' : ''
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="mt-0.5 shrink-0 w-5 h-5 flex items-center justify-center">
                  {isDone && <CheckCircle2 className="w-4 h-4 text-emerald-700" />}
                  {isSkipped && <MinusCircle className="w-4 h-4 text-slate-300" />}
                  {isError && <AlertTriangle className="w-4 h-4 text-amber-600" />}
                  {isStageRunning && (
                    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#1D4ED8] fc-dot" />
                      <span className="w-1.5 h-1.5 rounded-full bg-[#1D4ED8] fc-dot" />
                      <span className="w-1.5 h-1.5 rounded-full bg-[#1D4ED8] fc-dot" />
                    </span>
                  )}
                  {stage.status === 'pending' && (
                    <span className="text-xs font-mono text-slate-400 tabular-nums">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <p
                    className={`font-medium leading-snug ${
                      isStageRunning
                        ? 'text-[#1D4ED8]'
                        : isDone
                        ? 'text-slate-900'
                        : isError
                        ? 'text-amber-900'
                        : isSkipped
                        ? 'text-slate-400'
                        : 'text-slate-500'
                    }`}
                  >
                    {stage.label}
                  </p>
                  {stage.detail && (
                    <p
                      className={`text-xs mt-0.5 leading-relaxed break-words ${
                        isError ? 'text-amber-800' : 'text-slate-500'
                      }`}
                    >
                      {stage.detail}
                    </p>
                  )}
                </div>
              </div>

              <span
                className={`text-xs font-mono shrink-0 whitespace-nowrap pt-0.5 ${
                  isStageRunning
                    ? 'text-[#1D4ED8]'
                    : isDone
                    ? 'text-emerald-700'
                    : isError
                    ? 'text-amber-700'
                    : 'text-slate-400'
                }`}
              >
                {isStageRunning
                  ? 'Active'
                  : isDone
                  ? 'Done'
                  : isError
                  ? 'Failed'
                  : isSkipped
                  ? 'Skipped'
                  : !isRunning && errorMessage
                  ? 'Stopped'
                  : 'Queued'}
              </span>
            </li>
          );
        })}
      </ol>

      {errorMessage && (
        <div
          role="alert"
          className="px-4 py-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800 leading-relaxed flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <span>{errorMessage}</span>
          {!isRunning && onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg fc-btn whitespace-nowrap shrink-0 cursor-pointer min-h-[38px]"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              Retry verification
            </button>
          )}
        </div>
      )}
    </section>
  );
};
