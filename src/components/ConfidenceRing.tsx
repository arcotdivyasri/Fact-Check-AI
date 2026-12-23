import React, { useEffect, useState } from 'react';
import type { VerdictType } from '../types/verification';

interface ConfidenceRingProps {
  score: number;
  verdict: VerdictType;
  size?: number;
  strokeWidth?: number;
  label?: string;
}

function getRingColors(verdict: VerdictType): {
  stroke: string;
  track: string;
  text: string;
} {
  switch (verdict) {
    case 'TRUE':
      return {
        stroke: '#059669', // emerald-600
        track: '#D1FAE5', // emerald-100
        text: 'text-emerald-900',
      };
    case 'MISLEADING':
      return {
        stroke: '#D97706', // amber-600
        track: '#FEF3C7', // amber-100
        text: 'text-amber-900',
      };
    case 'FALSE':
      return {
        stroke: '#DC2626', // red-600
        track: '#FEE2E2', // red-100
        text: 'text-red-900',
      };
    default:
      return {
        stroke: '#475569', // slate-600
        track: '#E2E8F0', // slate-200
        text: 'text-slate-800',
      };
  }
}

export const ConfidenceRing: React.FC<ConfidenceRingProps> = ({
  score,
  verdict,
  size = 112,
  strokeWidth = 10,
  label = 'Confidence',
}) => {
  const clamped = Math.max(0, Math.min(100, Math.round(Number.isFinite(score) ? score : 0)));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const targetOffset = circumference - (clamped / 100) * circumference;
  const colors = getRingColors(verdict);

  const [mounted, setMounted] = useState(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return true;
    }
    return false;
  });

  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setMounted(true);
      return;
    }
    setMounted(false);
    const timer = window.setTimeout(() => setMounted(true), 60);
    return () => window.clearTimeout(timer);
  }, [clamped, verdict]);

  const dashOffset = mounted ? targetOffset : circumference;

  return (
    <div
      className="inline-flex flex-col items-center gap-1.5 shrink-0 fc-ring-in"
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`${label}: ${clamped}%`}
    >
      <div
        className="relative rounded-full"
        style={{
          width: size,
          height: size,
          boxShadow: `0 0 0 6px ${colors.track}66`,
        }}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90 block"
          aria-hidden="true"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={colors.track}
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={colors.stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{
              transition: 'stroke-dashoffset 950ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className={`text-2xl font-bold font-mono tabular-nums leading-none ${colors.text}`}>
            {clamped}%
          </span>
        </div>
      </div>
      <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
        {label}
      </span>
    </div>
  );
};
