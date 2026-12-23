import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { LogIn, LogOut, ShieldCheck, AlertCircle } from 'lucide-react';
import { auth, signInWithGoogle, signOutUser } from './lib/firebase';
import {
  deleteVerificationRecord,
  getVerificationRecord,
  listVerificationRecords,
  saveVerificationRecord,
} from './lib/verificationStore';
import { storedToReport } from './lib/reportConverters';
import { VerificationInput } from './components/VerificationInput';
import { LiveProgressPanel } from './components/LiveProgressPanel';
import { ResultsDashboard } from './components/ResultsDashboard';
import { ReportOverview } from './components/ReportOverview';
import { HistoryView } from './components/HistoryView';
import { MethodologyView } from './components/MethodologyView';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  PIPELINE_STAGES,
  type InputMode,
  type PipelineStageState,
  type StoredVerificationSummary,
  type StreamEvent,
  type VerificationReport,
} from './types/verification';

type NavTab = 'verify' | 'history' | 'methodology';

const API_BASE_URL = (
  typeof import.meta.env.VITE_API_BASE_URL === 'string'
    ? import.meta.env.VITE_API_BASE_URL
    : ''
)
  .trim()
  .replace(/\/+$/, '');

function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

interface RouteParams {
  tab: NavTab;
  reportId: string | null;
}

function readRouteParams(): RouteParams {
  if (typeof window === 'undefined') {
    return { tab: 'verify', reportId: null };
  }
  const params = new URLSearchParams(window.location.search);
  const reportId = params.get('report');
  if (reportId) {
    return { tab: 'history', reportId: reportId.trim() };
  }
  const rawTab = params.get('tab');
  const tab: NavTab =
    rawTab === 'history' || rawTab === 'methodology' ? rawTab : 'verify';
  return { tab, reportId: null };
}

function writeRouteParams(next: Partial<RouteParams>, replace = false) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  url.searchParams.delete('report');
  url.searchParams.delete('tab');
  if (next.reportId) {
    url.searchParams.set('report', next.reportId);
  } else if (next.tab && next.tab !== 'verify') {
    url.searchParams.set('tab', next.tab);
  }
  const target = `${url.pathname}${url.search}${url.hash}`;
  if (replace) {
    window.history.replaceState(null, '', target);
  } else {
    window.history.pushState(null, '', target);
  }
}

interface HealthStatus {
  ok: boolean;
  geminiConfigured: boolean;
  vertexConfigured: boolean;
  model: string;
  maxImageSizeMb: number;
  maxTextLength: number;
}

function createInitialStages(): PipelineStageState[] {
  return PIPELINE_STAGES.map((s) => ({
    key: s.key,
    label: s.label,
    status: 'pending',
  }));
}

function FactCheckApp() {
  const initialRoute = useRef<RouteParams>(readRouteParams());
  const [activeTab, setActiveTab] = useState<NavTab>(initialRoute.current.tab);
  const [activeReportId, setActiveReportId] = useState<string | null>(initialRoute.current.reportId);
  const [reportViewMode, setReportViewMode] = useState<'live' | 'saved'>(
    initialRoute.current.reportId ? 'saved' : 'live'
  );
  const [routeReportLoading, setRouteReportLoading] = useState(false);
  const [routeReportError, setRouteReportError] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthStatus>({
    ok: true,
    geminiConfigured: true,
    vertexConfigured: false,
    model: 'gemini-helium',
    maxImageSizeMb: 8,
    maxTextLength: 4000,
  });

  // Firebase Auth state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Verification Input state
  const [mode, setMode] = useState<InputMode>('image_text');
  const [text, setText] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Verification execution state
  const [isRunning, setIsRunning] = useState(false);
  const [showPipeline, setShowPipeline] = useState(false);
  const [stages, setStages] = useState<PipelineStageState[]>(createInitialStages);
  const [pipelineError, setPipelineError] = useState<string | null>(null);
  const [report, setReport] = useState<VerificationReport | null>(null);
  const [reportPreviewUrl, setReportPreviewUrl] = useState<string | null>(null);

  // Persistence state
  const [isSaved, setIsSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // History state
  const [historyRecords, setHistoryRecords] = useState<StoredVerificationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const cancelledByUserRef = useRef(false);
  const sessionPreviewsRef = useRef<Map<string, string>>(new Map());

  // Fetch backend readiness
  useEffect(() => {
    fetch(apiUrl('/api/health'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.ok) setHealth(data);
      })
      .catch(() => {
        // Leave defaults if health check momentarily fails
      });
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(
      auth,
      (currentUser) => {
        setUser(currentUser);
        setAuthReady(true);
      },
      (err) => {
        console.error('Firebase Auth state error:', err);
        setAuthError('Authentication state could not be verified. Please refresh the page.');
        setAuthReady(true);
      }
    );
    return unsub;
  }, []);

  const fetchHistory = useCallback(async (uid: string) => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const rows = await listVerificationRecords(uid);
      setHistoryRecords(rows);
    } catch (err) {
      setHistoryError(
        err instanceof Error ? err.message : 'Unable to load verification history.'
      );
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  // Listen for browser back/forward navigation
  useEffect(() => {
    const onPopState = () => {
      const next = readRouteParams();
      setActiveTab(next.tab);
      setActiveReportId(next.reportId);
      setRouteReportError(null);
      if (next.reportId) {
        setReportViewMode('saved');
      } else {
        setReportViewMode('live');
        if (next.tab !== 'verify') {
          setReport(null);
        }
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Load private saved report when ?report=<id> is present (strictly owner-authenticated)
  useEffect(() => {
    if (!activeReportId) return;
    if (!authReady) {
      setRouteReportLoading(true);
      return;
    }
    if (!user) {
      setReport(null);
      setReportPreviewUrl(null);
      setRouteReportLoading(false);
      setRouteReportError('Sign in with Google to view this private saved report.');
      return;
    }

    // Use already-loaded history record first to avoid extra Firestore read on click
    const localMatch = historyRecords.find((r) => r.id === activeReportId);
    if (localMatch && localMatch.ownerId === user.uid) {
      setReport(storedToReport(localMatch));
      setReportPreviewUrl(sessionPreviewsRef.current.get(localMatch.id) ?? null);
      setReportViewMode('saved');
      setIsSaved(true);
      setSaveError(null);
      setRouteReportError(null);
      setRouteReportLoading(false);
      return;
    }

    let cancelled = false;
    setRouteReportLoading(true);
    setRouteReportError(null);
    setReport(null);
    setReportViewMode('saved');

    getVerificationRecord(activeReportId)
      .then((rec) => {
        if (cancelled) return;
        if (!rec) {
          setRouteReportError(
            'This saved report could not be found in your History.'
          );
          return;
        }
        setReport(storedToReport(rec));
        setReportPreviewUrl(sessionPreviewsRef.current.get(rec.id) ?? null);
        setIsSaved(true);
        setSaveError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
          setRouteReportError(
            'You do not have permission to view this private report.'
          );
        } else {
          setRouteReportError(
            'Could not load this saved report right now. Please try again.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setRouteReportLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeReportId, authReady, user, historyRecords]);

  useEffect(() => {
    if (authReady && user) {
      void fetchHistory(user.uid);
    } else if (authReady && !user) {
      setHistoryRecords([]);
      setHistoryError(null);
    }
  }, [authReady, user, fetchHistory]);

  // Clean up object URLs on unmount (skip URLs cached in sessionPreviewsRef until unmount)
  useEffect(() => {
    const cached = sessionPreviewsRef.current;
    return () => {
      cached.forEach((url) => URL.revokeObjectURL(url));
      cached.clear();
    };
  }, []);

  const handleImageSelect = (file: File | null) => {
    const cachedValues = new Set(sessionPreviewsRef.current.values());
    if (imagePreviewUrl && !cachedValues.has(imagePreviewUrl)) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImageFile(file);
    if (file) {
      setImagePreviewUrl(URL.createObjectURL(file));
    } else {
      setImagePreviewUrl(null);
    }
  };

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError('Google sign-in could not be completed. Please try again.');
      }
    }
  };

  const handleSignOut = async () => {
    setAuthError(null);
    try {
      await signOutUser();
      setIsSaved(false);
      if (activeReportId) {
        setReport(null);
        setRouteReportError('Sign in with Google to view this private saved report.');
      }
    } catch (err) {
      console.error('Sign out error:', err);
      setAuthError('Could not sign out right now. Please try again.');
    }
  };

  const persistReport = useCallback(
    async (completed: VerificationReport) => {
      if (!auth.currentUser) return;
      setIsSaving(true);
      setSaveError(null);
      try {
        const stored = await saveVerificationRecord(completed);
        setIsSaved(true);
        setHistoryRecords((prev) => [
          stored,
          ...prev.filter((item) => item.id !== stored.id),
        ]);
      } catch {
        setSaveError(
          'Could not save this report to Firestore history. Verify your connection and try again.'
        );
      } finally {
        setIsSaving(false);
      }
    },
    []
  );

  const markRunningStagesFailed = useCallback((detail: string) => {
    setStages((prev) =>
      prev.map((s) =>
        s.status === 'running' ? { ...s, status: 'error', detail } : s
      )
    );
  }, []);

  const handleStreamEvent = useCallback(
    (event: StreamEvent, activePreview: string | null) => {
      if (event.type === 'ping') {
        return;
      } else if (event.type === 'stage_start') {
        setStages((prev) =>
          prev.map((s) =>
            s.key === event.stage ? { ...s, status: 'running', detail: undefined } : s
          )
        );
      } else if (event.type === 'stage_complete') {
        setStages((prev) =>
          prev.map((s) =>
            s.key === event.stage
              ? { ...s, status: 'completed', detail: event.detail }
              : s
          )
        );
      } else if (event.type === 'stage_skipped') {
        setStages((prev) =>
          prev.map((s) =>
            s.key === event.stage
              ? { ...s, status: 'skipped', detail: event.detail }
              : s
          )
        );
      } else if (event.type === 'stage_error') {
        setStages((prev) =>
          prev.map((s) =>
            s.key === event.stage
              ? { ...s, status: 'error', detail: event.detail }
              : s
          )
        );
      } else if (event.type === 'complete') {
        if (activePreview && event.report.hasImage) {
          sessionPreviewsRef.current.set(event.report.id, activePreview);
        }
        setReport(event.report);
        setReportPreviewUrl(activePreview);
        setReportViewMode('live');
        setActiveReportId(null);
        setRouteReportError(null);
        setIsSaved(false);
        setSaveError(null);
        setIsRunning(false);
        if (auth.currentUser) {
          void persistReport(event.report);
        }
      } else if (event.type === 'error') {
        markRunningStagesFailed(event.message);
        setPipelineError(event.message);
        setIsRunning(false);
      }
    },
    [persistReport, markRunningStagesFailed]
  );

  const handleCancel = useCallback(() => {
    cancelledByUserRef.current = true;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    markRunningStagesFailed('Cancelled by user.');
    setPipelineError('Verification was cancelled before completion.');
    setIsRunning(false);
  }, [markRunningStagesFailed]);

  const handleSubmit = async () => {
    setValidationError(null);
    setPipelineError(null);

    const trimmedText = text.trim();
    if (mode === 'text_only' && !trimmedText) {
      setValidationError('Enter a factual claim before starting verification.');
      return;
    }
    if (mode === 'image_text' && !imageFile && !trimmedText) {
      setValidationError('Upload an image or provide a caption/claim to verify.');
      return;
    }

    if (!health.geminiConfigured) {
      setValidationError(
        'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable AI verification.'
      );
      return;
    }

    if (abortRef.current) {
      abortRef.current.abort();
    }
    cancelledByUserRef.current = false;
    const controller = new AbortController();
    abortRef.current = controller;

    let timedOutByClient = false;
    const watchdogTimer = window.setTimeout(() => {
      timedOutByClient = true;
      controller.abort();
    }, 95_000);

    const formData = new FormData();
    formData.append('mode', mode);
    formData.append('text', trimmedText);
    if (mode === 'image_text' && imageFile) {
      formData.append('image', imageFile, imageFile.name || 'uploaded-image');
    }

    const activePreview = mode === 'image_text' ? imagePreviewUrl : null;

    setStages(createInitialStages());
    setShowPipeline(true);
    setReport(null);
    setIsSaved(false);
    setSaveError(null);
    setIsRunning(true);

    let receivedTerminalEvent = false;

    const processLine = (rawLine: string) => {
      const clean = rawLine.trim();
      if (!clean) return;
      try {
        const event = JSON.parse(clean) as StreamEvent;
        if (event.type === 'complete' || event.type === 'error') {
          receivedTerminalEvent = true;
        }
        handleStreamEvent(event, activePreview);
      } catch {
        // Ignore non-JSON keepalive or truncated lines
      }
    };

    try {
      const response = await fetch(apiUrl('/api/verify/stream'), {
        method: 'POST',
        body: formData,
        credentials: 'same-origin',
        signal: controller.signal,
      });

      const tryImageJsonFallback = async (): Promise<boolean> => {
        if (mode !== 'image_text' || !imageFile) return false;
        const base64DataUrl = await new Promise<string>((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(typeof fr.result === 'string' ? fr.result : '');
          fr.onerror = () => reject(new Error('Could not read selected image file.'));
          fr.readAsDataURL(imageFile);
        });
        const fallbackRes = await fetch(apiUrl('/api/verify'), {
          method: 'POST',
          credentials: 'same-origin',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'image_text',
            text: trimmedText,
            imageBase64: base64DataUrl,
            imageMimeType: imageFile.type || undefined,
            imageFileName: imageFile.name || 'uploaded-image',
          }),
        });
        const fbType = fallbackRes.headers.get('content-type') || '';
        if (fallbackRes.ok && fbType.includes('application/json')) {
          const fallbackReport = (await fallbackRes.json()) as VerificationReport;
          setStages((prev) =>
            prev.map((s) =>
              s.status === 'running' || s.status === 'pending'
                ? {
                    ...s,
                    status:
                      s.key === 'web_search' && fallbackReport.searchStatus === 'unavailable'
                        ? 'skipped'
                        : 'completed',
                  }
                : s
            )
          );
          handleStreamEvent({ type: 'complete', report: fallbackReport }, activePreview);
          return true;
        }
        return false;
      };

      if (!response.ok) {
        if (mode === 'image_text' && imageFile && (response.status === 502 || response.status === 504)) {
          try {
            if (await tryImageJsonFallback()) return;
          } catch {
            // Fall through to reporting original stream HTTP error
          }
        }
        const rawBody = await response.text().catch(() => '');
        let serverError: string | undefined;
        try {
          const parsed = JSON.parse(rawBody) as { error?: string };
          serverError = parsed?.error;
        } catch {
          serverError = undefined;
        }

        let errMsg: string;
        if (serverError) {
          errMsg = serverError;
        } else if (response.status === 429) {
          errMsg =
            'Gemini API quota or rate limit was reached (HTTP 429). Wait a moment or check your API plan before retrying.';
        } else if (response.status === 503) {
          errMsg =
            'The AI verification service is temporarily experiencing high demand (HTTP 503). Please try again shortly.';
        } else if (response.status === 504 || response.status === 502) {
          errMsg = `Upstream gateway timeout while running verification (HTTP ${response.status}). Please retry.`;
        } else {
          errMsg = `Verification request failed (HTTP ${response.status}).`;
        }
        markRunningStagesFailed(errMsg);
        setPipelineError(errMsg);
        setIsRunning(false);
        return;
      }

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/html') || response.redirected) {
        const errMsg =
          'Your preview session redirected the API request (HTML response instead of verification stream). Please refresh the page and try again.';
        markRunningStagesFailed(errMsg);
        setPipelineError(errMsg);
        setIsRunning(false);
        return;
      }

      if (!response.body) {
        const errMsg = 'The server did not return a live verification stream.';
        markRunningStagesFailed(errMsg);
        setPipelineError(errMsg);
        setIsRunning(false);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          processLine(line);
        }
      }

      buffer += decoder.decode();
      if (buffer.trim()) {
        processLine(buffer);
      }

      if (!receivedTerminalEvent) {
        if (mode === 'image_text' && imageFile) {
          try {
            if (await tryImageJsonFallback()) {
              return;
            }
          } catch {
            // Fall through to reporting stream interruption
          }
        }
        const errMsg =
          'The verification stream closed before producing a final verdict. The upstream AI service may have timed out or hit a temporary limit—please try again.';
        markRunningStagesFailed(errMsg);
        setPipelineError(errMsg);
      }

      setIsRunning(false);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        if (timedOutByClient) {
          const timeoutMsg =
            'Verification timed out after 95 seconds waiting for the server response. Please try again.';
          markRunningStagesFailed(timeoutMsg);
          setPipelineError(timeoutMsg);
          setIsRunning(false);
        }
        // User-initiated cancel or reset already updated state
        return;
      }

      if (cancelledByUserRef.current) return;

      console.error(
        '[/api/verify/stream] Fetch failed:',
        err instanceof Error ? `${err.name}: ${err.message}` : String(err)
      );

      // Probe server reachability (retry once in case a single keep-alive socket was reset)
      let serverReachable = false;
      let probeStatus: number | null = null;
      let probeRedirected = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const probe = await fetch(apiUrl('/api/health'), {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
          });
          probeStatus = probe.status;
          probeRedirected = probe.redirected;
          const probeType = probe.headers.get('content-type') || '';
          if (probe.ok && probeType.includes('application/json')) {
            const healthBody = (await probe.json().catch(() => null)) as { ok?: boolean } | null;
            if (healthBody?.ok) {
              serverReachable = true;
              break;
            }
          } else if (probeType.includes('text/html') || probe.redirected) {
            probeRedirected = true;
            break;
          }
        } catch {
          serverReachable = false;
        }
        if (attempt === 0) {
          await new Promise((r) => window.setTimeout(r, 400));
        }
      }

      // If backend IS healthy, transparently retry via non-streaming JSON endpoint.
      // Use a fresh FormData first, and if multipart transport itself is dropped by a proxy,
      // fall back to a JSON base64 payload for Image + Text mode.
      if (serverReachable && !receivedTerminalEvent) {
        const buildFreshFormData = () => {
          const next = new FormData();
          next.append('mode', mode);
          next.append('text', trimmedText);
          if (mode === 'image_text' && imageFile) {
            next.append('image', imageFile, imageFile.name);
          }
          return next;
        };

        const applyFallbackReport = (fallbackReport: VerificationReport) => {
          setStages((prev) =>
            prev.map((s) =>
              s.status === 'running' || s.status === 'pending'
                ? {
                    ...s,
                    status:
                      fallbackReport.submissionType === 'text_only' &&
                      (s.key === 'image_analysis' ||
                        s.key === 'exif_extraction' ||
                        s.key === 'ocr_extraction')
                        ? 'skipped'
                        : s.key === 'web_search' && fallbackReport.searchStatus === 'unavailable'
                        ? 'skipped'
                        : 'completed',
                  }
                : s
            )
          );
          handleStreamEvent({ type: 'complete', report: fallbackReport }, activePreview);
        };

        const tryJsonEndpoint = async (init: RequestInit): Promise<boolean> => {
          const fallbackRes = await fetch(apiUrl('/api/verify'), {
            method: 'POST',
            credentials: 'same-origin',
            signal: controller.signal,
            ...init,
          });
          const fbType = fallbackRes.headers.get('content-type') || '';
          if (fallbackRes.ok && fbType.includes('application/json')) {
            const fallbackReport = (await fallbackRes.json()) as VerificationReport;
            applyFallbackReport(fallbackReport);
            return true;
          }
          const fbText = await fallbackRes.text().catch(() => '');
          let fbErr = `Verification request failed (HTTP ${fallbackRes.status}).`;
          try {
            const parsed = JSON.parse(fbText) as { error?: string };
            if (parsed?.error) fbErr = parsed.error;
          } catch {
            // Keep HTTP status fallback
          }
          markRunningStagesFailed(fbErr);
          setPipelineError(fbErr);
          setIsRunning(false);
          return true;
        };

        let lastFallbackError = '';
        try {
          if (await tryJsonEndpoint({ body: buildFreshFormData() })) {
            return;
          }
        } catch (fbErr) {
          if (fbErr instanceof Error && fbErr.name === 'AbortError') {
            if (timedOutByClient) {
              const timeoutMsg =
                'Verification timed out after 95 seconds waiting for the server response. Please try again.';
              markRunningStagesFailed(timeoutMsg);
              setPipelineError(timeoutMsg);
              setIsRunning(false);
            }
            return;
          }
          lastFallbackError = fbErr instanceof Error ? `${fbErr.name}: ${fbErr.message}` : String(fbErr);
          console.error('[/api/verify] Multipart fallback failed:', lastFallbackError);
        }

        // Second fallback for image uploads: send JSON base64 in case the reverse proxy
        // interrupted a multipart/form-data POST upload stream.
        if (mode === 'image_text' && imageFile) {
          try {
            const base64DataUrl = await new Promise<string>((resolve, reject) => {
              const fr = new FileReader();
              fr.onload = () => resolve(typeof fr.result === 'string' ? fr.result : '');
              fr.onerror = () => reject(new Error('Could not read selected image file.'));
              fr.readAsDataURL(imageFile);
            });
            const sent = await tryJsonEndpoint({
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                mode: 'image_text',
                text: trimmedText,
                imageBase64: base64DataUrl,
                imageMimeType: imageFile.type || undefined,
                imageFileName: imageFile.name || 'uploaded-image',
              }),
            });
            if (sent) return;
          } catch (b64Err) {
            if (b64Err instanceof Error && b64Err.name === 'AbortError') {
              if (timedOutByClient) {
                const timeoutMsg =
                  'Verification timed out after 95 seconds waiting for the server response. Please try again.';
                markRunningStagesFailed(timeoutMsg);
                setPipelineError(timeoutMsg);
                setIsRunning(false);
              }
              return;
            }
            lastFallbackError = b64Err instanceof Error ? `${b64Err.name}: ${b64Err.message}` : String(b64Err);
            console.error('[/api/verify] Base64 JSON fallback failed:', lastFallbackError);
          }
        }

        const detailSuffix = lastFallbackError ? ` (${lastFallbackError})` : '';
        const errMsg = `The verification stream was interrupted before completing (the server is online)${detailSuffix}. Please retry or try a smaller image.`;
        markRunningStagesFailed(errMsg);
        setPipelineError(errMsg);
        setIsRunning(false);
        return;
      }

      const rawDetail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      const errMsg = probeRedirected
        ? 'Your preview session expired or redirected the request. Refresh the page and try again.'
        : serverReachable
        ? `The verification stream was interrupted before completing (the server is online; ${rawDetail}). Please retry.`
        : probeStatus !== null
        ? `Could not reach the verification API (health check returned HTTP ${probeStatus}). Refresh the page and try again.`
        : 'Could not reach the verification server. Check your network connection or refresh the app and try again.';

      markRunningStagesFailed(errMsg);
      setPipelineError(errMsg);
      setIsRunning(false);
    } finally {
      window.clearTimeout(watchdogTimer);
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  };

  const handleNavigateTab = (tab: NavTab) => {
    setActiveTab(tab);
    setActiveReportId(null);
    setRouteReportError(null);
    if (tab !== 'verify') {
      setReport(null);
      setReportPreviewUrl(null);
      setReportViewMode('live');
    } else if (reportViewMode !== 'live') {
      setReport(null);
      setReportPreviewUrl(null);
      setReportViewMode('live');
    }
    writeRouteParams({ tab });
  };

  const handleReset = () => {
    cancelledByUserRef.current = true;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setReport(null);
    setReportPreviewUrl(null);
    setActiveReportId(null);
    setReportViewMode('live');
    setRouteReportError(null);
    setShowPipeline(false);
    setPipelineError(null);
    setValidationError(null);
    setStages(createInitialStages());
    setIsSaved(false);
    setSaveError(null);
    setText('');
    handleImageSelect(null);
    setActiveTab('verify');
    writeRouteParams({ tab: 'verify' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectHistoryRecord = (rec: StoredVerificationSummary) => {
    setReport(storedToReport(rec));
    setReportPreviewUrl(sessionPreviewsRef.current.get(rec.id) ?? null);
    setActiveReportId(rec.id);
    setReportViewMode('saved');
    setRouteReportError(null);
    setShowPipeline(false);
    setPipelineError(null);
    setIsSaved(true);
    setSaveError(null);
    setActiveTab('history');
    writeRouteParams({ reportId: rec.id });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBackToHistory = () => {
    setActiveReportId(null);
    setRouteReportError(null);
    setReport(null);
    setReportPreviewUrl(null);
    setReportViewMode('live');
    setActiveTab('history');
    writeRouteParams({ tab: 'history' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteHistoryRecord = async (id: string) => {
    await deleteVerificationRecord(id);
    setHistoryRecords((prev) => prev.filter((item) => item.id !== id));
    if (activeReportId === id) {
      handleBackToHistory();
    } else if (report?.id === id) {
      setIsSaved(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F0F2FA] text-[#0F172A]">
      {/* Clean 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#F0EFF8]/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => handleNavigateTab('verify')}
            className="inline-flex items-center gap-2 text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer fc-brand"
          >
            <ShieldCheck className="w-5 h-5 text-[#1D4ED8] shrink-0" />
            <span className="font-[family-name:var(--font-display)]">FACTCHECK AI</span>
          </button>

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden sm:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            {(
              [
                ['verify', 'Verify'],
                ['history', 'History'],
                ['methodology', 'Methodology'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => handleNavigateTab(key)}
                className={`py-1 fc-nav-link whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                  activeTab === key
                    ? 'text-slate-900 border-[#1D4ED8]'
                    : 'border-transparent hover:text-slate-900 hover:border-indigo-200'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Single Primary Account Action */}
          <div className="flex items-center shrink-0">
            {user ? (
              <button
                type="button"
                onClick={handleSignOut}
                title={`Signed in as ${user.email ?? user.displayName ?? 'user'} — click to sign out`}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 bg-[#E7E6F4] rounded-lg fc-btn fc-btn-soft whitespace-nowrap shrink-0 min-h-[38px] cursor-pointer"
              >
                <span className="max-w-[110px] truncate hidden md:inline">
                  {user.displayName?.split(' ')[0] || 'Account'}
                </span>
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span className="md:hidden">Sign out</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg fc-btn whitespace-nowrap shrink-0 min-h-[38px] cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                Sign in
              </button>
            )}
          </div>
        </div>

        {/* Compact Mobile Nav Row (keeps total sticky height compact) */}
        <nav
          aria-label="Mobile navigation"
          className="sm:hidden border-t border-slate-100 px-4 flex items-center gap-5 text-xs font-medium text-slate-600 h-10"
        >
          {(
            [
              ['verify', 'Verify'],
              ['history', 'History'],
              ['methodology', 'Methodology'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => handleNavigateTab(key)}
              className={`h-full border-b-2 fc-nav-link whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === key
                  ? 'text-slate-900 border-[#1D4ED8]'
                  : 'border-transparent text-slate-500'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-7 sm:py-10 space-y-6">
        {authError && (
          <div
            role="alert"
            className="flex items-center gap-2 px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900"
          >
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-700" />
            <span>{authError}</span>
          </div>
        )}

        {!health.geminiConfigured && activeTab === 'verify' && (
          <div
            role="alert"
            className="flex items-start gap-2.5 px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-950"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <div>
              <p className="font-semibold">Gemini API key not detected</p>
              <p className="text-xs text-amber-900 mt-0.5 leading-relaxed">
                Configure <span className="font-mono">GEMINI_API_KEY</span> in your server environment (Settings &gt; Secrets) to run live multimodal verification and web search grounding.
              </p>
            </div>
          </div>
        )}

        {activeTab === 'verify' ? (
          <div className="space-y-6 fc-enter">
            {/* Concise Page Heading (only shown before a report is open) */}
            {!report && (
              <div className="max-w-3xl space-y-2">
                <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-slate-900">
                  Multimodal Misinformation Detection & Fact Verification
                </h1>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  Evaluate uploaded images with captions or standalone factual claims using visual analysis, EXIF metadata extraction, OCR, NLP claim decomposition, and grounded web evidence.
                </p>
              </div>
            )}

            {/* Verification Input Workbench (shown when no final report is displayed) */}
            {!report && (
              <VerificationInput
                mode={mode}
                onModeChange={setMode}
                text={text}
                onTextChange={setText}
                imageFile={imageFile}
                imagePreviewUrl={imagePreviewUrl}
                onImageSelect={handleImageSelect}
                onSubmit={handleSubmit}
                disabled={isRunning}
                maxTextLength={health.maxTextLength}
                maxImageSizeMb={health.maxImageSizeMb}
                validationError={validationError}
                onClearValidationError={() => setValidationError(null)}
              />
            )}

            {/* Live Stage Progress */}
            {showPipeline && (isRunning || pipelineError || !report) && (
              <LiveProgressPanel
                stages={stages}
                isRunning={isRunning}
                errorMessage={pipelineError}
                onCancel={handleCancel}
                onRetry={() => void handleSubmit()}
              />
            )}

            {/* Complete Results Dashboard */}
            {report && (
              <ResultsDashboard
                report={report}
                imagePreviewUrl={reportPreviewUrl}
                onReset={handleReset}
                isSignedIn={Boolean(user)}
                isSaved={isSaved}
                isSaving={isSaving}
                saveError={saveError}
                onSave={() => void persistReport(report)}
                onRequestSignIn={() => void handleSignIn()}
                viewMode={reportViewMode}
              />
            )}
          </div>
        ) : activeTab === 'history' ? (
          activeReportId ? (
            routeReportLoading ? (
              <div className="bg-[#F5F5FC] border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
                Loading saved verification report…
              </div>
            ) : routeReportError ? (
              <section className="bg-[#F5F5FC] border border-slate-200 rounded-2xl p-8 sm:p-10 text-center space-y-4 max-w-2xl mx-auto">
                <AlertCircle className="w-8 h-8 text-slate-400 mx-auto" />
                <h2 className="text-xl font-semibold text-slate-900">
                  Private Report Access
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed max-w-md mx-auto">
                  {routeReportError}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  {!user && (
                    <button
                      type="button"
                      onClick={() => void handleSignIn()}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer min-h-[42px]"
                    >
                      <LogIn className="w-4 h-4" />
                      Sign in with Google
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleBackToHistory}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-[#F3F0FA] border border-slate-300 rounded-lg fc-btn fc-btn-soft cursor-pointer min-h-[42px]"
                  >
                    Back to History
                  </button>
                </div>
              </section>
            ) : report ? (
              <ReportOverview
                report={report}
                onBackToHistory={handleBackToHistory}
                onNewVerification={handleReset}
              />
            ) : null
          ) : (
            <HistoryView
              isSignedIn={Boolean(user)}
              isAuthReady={authReady}
              records={historyRecords}
              loading={historyLoading}
              error={historyError}
              onRefresh={() => user && void fetchHistory(user.uid)}
              onSelectRecord={handleSelectHistoryRecord}
              onDeleteRecord={handleDeleteHistoryRecord}
              onSignIn={() => void handleSignIn()}
              onStartNew={() => handleNavigateTab('verify')}
            />
          )
        ) : (
          <MethodologyView
            model={health.model}
            vertexConfigured={health.vertexConfigured}
          />
        )}
      </main>

      {/* Quiet Academic Footer */}
      <footer className="border-t border-slate-200 bg-[#F0EFF8] mt-auto">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
          <span>FACTCHECK AI · Multimodal Misinformation Detection & Fact Verification System</span>
          <span>Confidence scores are evidence-based indicators, not statistically calibrated probabilities.</span>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FactCheckApp />
    </ErrorBoundary>
  );
}
