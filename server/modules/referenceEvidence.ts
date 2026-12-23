import { STAGE_TIMEOUTS_MS, isAbortError, sanitizeHttpUrl } from '../config.ts';
import type { ClaimAnalysisResult, EvidenceSource } from '../../src/types/verification.ts';

const USER_AGENT = 'FactCheckAI/1.0 (Academic Multimodal Verification System)';

interface WikiSearchHit {
  title?: string;
  pageid?: number;
  snippet?: string;
}

interface WikiSummaryResponse {
  type?: string;
  title?: string;
  description?: string;
  extract?: string;
  timestamp?: string;
  content_urls?: {
    desktop?: {
      page?: string;
    };
  };
}

interface WikidataSearchItem {
  id?: string;
  label?: string;
  description?: string;
  concepturi?: string;
  url?: string;
}

interface DdgInstantResponse {
  Heading?: string;
  AbstractText?: string;
  AbstractURL?: string;
  AbstractSource?: string;
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOP_WORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'in', 'on', 'at', 'of', 'to', 'for', 'a', 'an', 'and', 'or',
  'by', 'with', 'from', 'that', 'this', 'it', 'as', 'be', 'its', 'about', 'what', 'where', 'when',
  'who', 'which', 'how', 'does', 'do', 'did', 'can', 'has', 'have', 'had', 'not', 'true', 'false',
  'located', 'city', 'state', 'country', 'place', 'location', 'image', 'photo', 'picture', 'graphic',
  'simple', 'showing', 'depicts', 'background', 'color', 'text', 'sign', 'map', 'yes', 'no',
]);

function tokenize(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
    )
  );
}

function isLikelyIrrelevantHomonym(title: string, snippet: string, contextLower: string): boolean {
  const tLower = title.toLowerCase();
  const sLower = snippet.toLowerCase();

  // Filter "List of ..." index pages unless user specifically asked for a list
  if (/^list of\s+/i.test(title) && !/\blist\b/.test(contextLower)) {
    return true;
  }

  // Filter obvious entertainment/biographical homonyms unless the query context mentions them
  const homonymTags: Array<{ pattern: RegExp; allowedIf: RegExp }> = [
    { pattern: /\((musician|singer|composer|band|rapper|songwriter|album|song)\)/i, allowedIf: /\b(music|song|album|singer|band|musician|blues|guitar|concert)\b/i },
    { pattern: /\((actor|actress|film|movie|tv series|television|video game|novel|comic)\)/i, allowedIf: /\b(film|movie|actor|actress|tv|show|series|game|novel|book|comic)\b/i },
    { pattern: /\((disambiguation)\)/i, allowedIf: /$^/ },
  ];
  for (const rule of homonymTags) {
    if (rule.pattern.test(title) && !rule.allowedIf.test(contextLower)) {
      return true;
    }
  }

  // Filter Wikipedia articles whose lead sentence clearly describes an unrelated musician/singer/athlete
  if (
    /\b(is|was) an? (american|british|english|canadian|australian|indian)?\s*(singer|musician|songwriter|rapper|actor|actress|footballer|cricketer|composer)\b/i.test(sLower) &&
    !/\b(music|song|album|singer|musician|actor|actress|football|cricket|player|born|biography)\b/i.test(contextLower)
  ) {
    return true;
  }

  // Avoid matching hotels/resorts when querying a famous monument unless user says hotel/palace
  if (
    tLower.includes('palace hotel') &&
    !/\b(hotel|resort|mumbai|stay)\b/.test(contextLower)
  ) {
    return true;
  }

  return false;
}

function scoreReferenceSource(
  src: EvidenceSource,
  entityTexts: string[],
  contextTokens: string[],
  contextLower: string
): number {
  if (isLikelyIrrelevantHomonym(src.title, src.snippet, contextLower)) {
    return -100;
  }

  const titleLower = src.title.toLowerCase().replace(/\s*\(wikidata\)\s*$/i, '').trim();
  const combinedLower = `${src.title} ${src.snippet} ${src.relevanceNote}`.toLowerCase();
  let score = 0;

  // Strong boost for exact canonical entity match
  for (const ent of entityTexts) {
    const eLower = ent.toLowerCase().trim();
    if (!eLower) continue;
    if (titleLower === eLower) {
      score += 55;
      break;
    }
    if (titleLower.includes(eLower) || eLower.includes(titleLower)) {
      score += 24;
    }
  }

  // Token overlap across title & snippet
  let titleHits = 0;
  let bodyHits = 0;
  for (const tok of contextTokens) {
    if (titleLower.includes(tok)) titleHits++;
    else if (combinedLower.includes(tok)) bodyHits++;
  }
  score += Math.min(titleHits * 16, 48);
  score += Math.min(bodyHits * 7, 35);

  // Slight preference for full Wikipedia summaries over sparse Wikidata one-liners
  if (src.domain === 'en.wikipedia.org' && src.snippet.length >= 120) {
    score += 10;
  }
  if (src.domain === 'www.wikidata.org' && src.snippet.length < 40) {
    score -= 4;
  }

  // Filter Wikipedia number/date/generic homonym pages (e.g., "11", "11 (number)") unless the user asked about math/numbers
  if (
    (/^\d{1,4}$/.test(titleLower) || /\((number|year|letter|word)\)$/i.test(titleLower)) &&
    !/\b(number|digit|math|mathematics|prime|integer|year\s+\d+)\b/i.test(contextLower)
  ) {
    return -100;
  }

  return score;
}

function buildReferenceQueries(
  claimAnalysis: ClaimAnalysisResult,
  fallbackText: string
): string[] {
  const candidates: string[] = [];
  const primarySubject = (claimAnalysis.primarySubject || '').trim();

  // 1. Compound, context-anchored search queries FIRST (preserves full question context,
  // e.g., "Stranger Things season 5 Eleven" instead of bare "Eleven" -> number 11).
  for (const q of claimAnalysis.searchQueries.slice(0, 4)) {
    const clean = q.trim();
    if (clean.length < 2 || clean.length > 140) continue;
    // If primarySubject is known and this query is a single generic word that omits it, anchor it.
    if (
      primarySubject &&
      clean.split(/\s+/).length === 1 &&
      !clean.toLowerCase().includes(primarySubject.toLowerCase()) &&
      !primarySubject.toLowerCase().includes(clean.toLowerCase())
    ) {
      candidates.push(`${primarySubject} ${clean}`);
    } else {
      candidates.push(clean);
    }
  }

  // 2. Include the overarching primarySubject itself as a reliable canonical fallback.
  if (primarySubject.length >= 2 && primarySubject.length <= 100) {
    candidates.push(primarySubject);
  }

  // 3. Only add named entities that ARE the primarySubject or explicitly paired with it.
  // Never search isolated secondary words (like character names or numbers) alone.
  for (const ent of claimAnalysis.namedEntities.slice(0, 4)) {
    const clean = ent.text.trim();
    if (clean.length < 2 || clean.length > 80) continue;
    if (/^\d+$/.test(clean)) continue;
    if (!primarySubject) {
      candidates.push(clean);
    } else if (
      clean.toLowerCase().includes(primarySubject.toLowerCase()) ||
      primarySubject.toLowerCase().includes(clean.toLowerCase())
    ) {
      candidates.push(clean);
    } else if (ent.type === 'LOCATION' && claimAnalysis.searchQueries.length === 0) {
      candidates.push(`${primarySubject} ${clean}`);
    }
  }

  if (candidates.length === 0 && fallbackText.trim()) {
    candidates.push(
      fallbackText
        .replace(/[?!.]+$/g, '')
        .replace(/^(is|are|was|were|does|do|did|can)\s+/i, '')
        .trim()
        .slice(0, 120)
    );
  }

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const c of candidates) {
    const key = c.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(c);
    }
  }
  return unique.slice(0, 4);
}

function combineSignal(
  timeoutMs: number,
  parent?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error('Reference lookup timed out.'));
  }, timeoutMs);
  const onParentAbort = () => controller.abort(parent?.reason);
  if (parent) {
    if (parent.aborted) {
      controller.abort(parent.reason);
    } else {
      parent.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parent) parent.removeEventListener('abort', onParentAbort);
    },
  };
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<T | null> {
  const { signal, cleanup } = combineSignal(timeoutMs, parentSignal);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch (err) {
    if (parentSignal?.aborted || isAbortError(err)) {
      if (parentSignal?.aborted) throw err;
    }
    return null;
  } finally {
    cleanup();
  }
}

async function fetchWikipediaSummary(
  title: string,
  signal?: AbortSignal
): Promise<{ source: EvidenceSource | null; isDisambiguation: boolean }> {
  const encoded = encodeURIComponent(title.replace(/\s+/g, '_'));
  const data = await fetchJsonWithTimeout<WikiSummaryResponse>(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`,
    5000,
    signal
  );
  if (data?.type === 'disambiguation') {
    return { source: null, isDisambiguation: true };
  }
  if (!data || !data.extract?.trim()) {
    return { source: null, isDisambiguation: false };
  }

  const url = sanitizeHttpUrl(data.content_urls?.desktop?.page);
  if (!url) return { source: null, isDisambiguation: false };

  const isoDate =
    typeof data.timestamp === 'string' && /^\d{4}-\d{2}-\d{2}/.test(data.timestamp)
      ? data.timestamp.slice(0, 10)
      : 'Not Available';

  return {
    isDisambiguation: false,
    source: {
      title: data.title?.trim() || title,
      url,
      domain: 'en.wikipedia.org',
      snippet: stripHtml(data.extract).slice(0, 420),
      publicationDate: isoDate,
      reliabilityTier: 'Reference / Encyclopedia',
      stance: 'neutral',
      relevanceNote: data.description?.trim() ? data.description.trim().slice(0, 200) : '',
    },
  };
}

async function searchWikipediaSources(
  queries: string[],
  signal?: AbortSignal
): Promise<EvidenceSource[]> {
  const titles = new Set<string>();
  const snippetsByTitle = new Map<string, string>();

  const searchResults = await Promise.all(
    queries.slice(0, 3).map(async (q) => {
      const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        q
      )}&srlimit=3&utf8=1&format=json`;
      return fetchJsonWithTimeout<{ query?: { search?: WikiSearchHit[] } }>(url, 6000, signal);
    })
  );

  for (const data of searchResults) {
    for (const hit of data?.query?.search ?? []) {
      const t = hit.title?.trim();
      if (!t || /\(disambiguation\)$/i.test(t)) continue;
      if (!titles.has(t)) {
        titles.add(t);
        if (hit.snippet) {
          snippetsByTitle.set(t, stripHtml(hit.snippet).slice(0, 400));
        }
      }
      if (titles.size >= 7) break;
    }
    if (titles.size >= 7) break;
  }

  const summaries = await Promise.all(
    Array.from(titles).map(async (t) => {
      const { source, isDisambiguation } = await fetchWikipediaSummary(t, signal);
      if (isDisambiguation) return null;
      if (source) return source;
      const fallbackUrl = sanitizeHttpUrl(
        `https://en.wikipedia.org/wiki/${encodeURIComponent(t.replace(/\s+/g, '_'))}`
      );
      const snippet = snippetsByTitle.get(t) || '';
      if (!fallbackUrl || !snippet) return null;
      return {
        title: t,
        url: fallbackUrl,
        domain: 'en.wikipedia.org',
        snippet,
        publicationDate: 'Not Available',
        reliabilityTier: 'Reference / Encyclopedia',
        stance: 'neutral',
        relevanceNote: '',
      } as EvidenceSource;
    })
  );

  return summaries.filter((s): s is EvidenceSource => s !== null);
}

async function searchWikidataSources(
  queries: string[],
  signal?: AbortSignal
): Promise<EvidenceSource[]> {
  const topQuery = queries[0];
  if (!topQuery) return [];
  const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
    topQuery
  )}&language=en&limit=2&format=json`;
  const data = await fetchJsonWithTimeout<{ search?: WikidataSearchItem[] }>(url, 5000, signal);
  const sources: EvidenceSource[] = [];
  for (const item of data?.search ?? []) {
    if (!item.id || !item.description?.trim()) continue;
    const rawUrl = `https://www.wikidata.org/wiki/${encodeURIComponent(item.id)}`;
    const safeUrl = sanitizeHttpUrl(rawUrl);
    if (!safeUrl) continue;
    sources.push({
      title: item.label ? `${item.label} (Wikidata)` : `${item.id} (Wikidata)`,
      url: safeUrl,
      domain: 'www.wikidata.org',
      snippet: item.description.trim().slice(0, 320),
      publicationDate: 'Not Available',
      reliabilityTier: 'Reference / Encyclopedia',
      stance: 'neutral',
      relevanceNote: 'Structured Wikidata entity description',
    });
  }
  return sources;
}

async function searchDuckDuckGoInstant(
  queryText: string,
  signal?: AbortSignal
): Promise<EvidenceSource | null> {
  if (!queryText) return null;
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
    queryText
  )}&format=json&no_html=1&skip_disambig=1`;
  const data = await fetchJsonWithTimeout<DdgInstantResponse>(url, 4500, signal);
  if (!data?.AbstractText?.trim() || !data.AbstractURL?.trim()) return null;
  const safeUrl = sanitizeHttpUrl(data.AbstractURL);
  if (!safeUrl) return null;

  let domain = 'duckduckgo.com';
  try {
    domain = new URL(safeUrl).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    // Keep fallback domain
  }
  return {
    title: data.Heading?.trim() || data.AbstractSource?.trim() || domain,
    url: safeUrl,
    domain,
    snippet: stripHtml(data.AbstractText).slice(0, 420),
    publicationDate: 'Not Available',
    reliabilityTier: 'Reference / Encyclopedia',
    stance: 'neutral',
    relevanceNote: data.AbstractSource ? `Retrieved via ${data.AbstractSource}` : '',
  };
}

export async function retrieveReferenceEvidence(
  claimAnalysis: ClaimAnalysisResult,
  fallbackText: string,
  signal?: AbortSignal
): Promise<{
  sources: EvidenceSource[];
  queriesUsed: string[];
  summaryText: string;
}> {
  const queries = buildReferenceQueries(claimAnalysis, fallbackText);
  if (queries.length === 0) {
    return { sources: [], queriesUsed: [], summaryText: '' };
  }

  const deadline = Math.min(STAGE_TIMEOUTS_MS.referenceSearch, 12_000);
  const { signal: combinedSignal, cleanup } = combineSignal(deadline, signal);

  try {
    const primaryEntity = (claimAnalysis.primarySubject || '').trim();
    const wikidataQueries = primaryEntity ? [primaryEntity] : queries;
    const [wikiSources, wikidataSources, ddgSource] = await Promise.all([
      searchWikipediaSources(queries, combinedSignal).catch(() => [] as EvidenceSource[]),
      searchWikidataSources(wikidataQueries, combinedSignal).catch(() => [] as EvidenceSource[]),
      searchDuckDuckGoInstant(primaryEntity || queries[0], combinedSignal).catch(() => null),
    ]);

    if (signal?.aborted) {
      const abortErr = new Error('Reference evidence retrieval was cancelled.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const entityTexts = [
      ...(primaryEntity ? [primaryEntity] : []),
      ...claimAnalysis.namedEntities.map((e) => e.text.trim()).filter((t) => t.length >= 2),
    ];
    const contextText = [
      claimAnalysis.normalizedClaim || '',
      claimAnalysis.preprocessedText || '',
      fallbackText || '',
      ...entityTexts,
      ...claimAnalysis.keywords,
    ].join(' ');
    const contextLower = contextText.toLowerCase();
    const contextTokens = tokenize(contextText);
    const primaryTokens = primaryEntity ? tokenize(primaryEntity) : [];

    const byUrl = new Map<string, EvidenceSource>();
    for (const s of [...wikiSources, ...(ddgSource ? [ddgSource] : []), ...wikidataSources]) {
      if (!byUrl.has(s.url)) {
        byUrl.set(s.url, s);
      }
    }

    const scored = Array.from(byUrl.values())
      .map((source) => {
        let score = scoreReferenceSource(source, entityTexts, contextTokens, contextLower);
        if (score > -50 && primaryTokens.length > 0) {
          const textLower = `${source.title} ${source.snippet}`.toLowerCase();
          const hasPrimary = primaryTokens.every((tok) => textLower.includes(tok));
          if (!hasPrimary) {
            score -= 28;
          } else {
            score += 20;
          }
        }
        if (/\b(wikimedia disambiguation page|disambiguation page)\b/i.test(source.snippet)) {
          score = -100;
        }
        return { source, score };
      })
      .filter((entry) => entry.score >= 20)
      .sort((a, b) => b.score - a.score);

    const sources = scored.slice(0, 8).map((e) => e.source);
    const summaryText = sources
      .map((s) => `${s.title} (${s.domain}): ${s.snippet}`)
      .join('\n');

    return { sources, queriesUsed: queries, summaryText };
  } finally {
    cleanup();
  }
}
