import {
  MODEL_CHAIN,
  NO_SDK_RETRY_OPTIONS,
  STAGE_TIMEOUTS_MS,
  getGeminiClient,
  getSearchProvider,
  isAbortError,
  isModelCoolingDown,
  isSearchGroundingCoolingDown,
  markSearchGroundingRateLimited,
  runWithModelFallback,
  sanitizeHttpUrl,
} from '../config.ts';
import { retrieveReferenceEvidence } from './referenceEvidence.ts';
import type {
  ClaimAnalysisResult,
  EvidenceSource,
  SourceReliabilityTier,
  WebEvidenceResult,
} from '../../src/types/verification.ts';

const OFFICIAL_GOV_PATTERNS = [
  '.gov',
  '.gov.',
  '.mil',
  'who.int',
  'un.org',
  'unesco.org',
  'europa.eu',
  'nasa.gov',
  'cdc.gov',
  'nih.gov',
  'noaa.gov',
  'usgs.gov',
  'isro.gov.in',
  'pib.gov.in',
  'worldbank.org',
  'imf.org',
  'oecd.org',
];

const ACADEMIC_PATTERNS = [
  '.edu',
  '.ac.',
  'nature.com',
  'science.org',
  'sciencedirect.com',
  'springer.com',
  'arxiv.org',
  'pubmed.ncbi.nlm.nih.gov',
  'thelancet.com',
  'nejm.org',
  'ieee.org',
  'acm.org',
  'pnas.org',
  'britannica.com',
];

const FACT_CHECK_PATTERNS = [
  'reuters.com/fact-check',
  'apnews.com/hub/ap-fact-check',
  'factcheck.org',
  'snopes.com',
  'politifact.com',
  'fullfact.org',
  'boomlive.in',
  'altnews.in',
  'afp.com',
  'factcheck.afp.com',
  'leadstories.com',
];

const ESTABLISHED_NEWS_DOMAINS = [
  'reuters.com',
  'apnews.com',
  'bbc.com',
  'bbc.co.uk',
  'npr.org',
  'pbs.org',
  'nytimes.com',
  'washingtonpost.com',
  'theguardian.com',
  'economist.com',
  'ft.com',
  'wsj.com',
  'bloomberg.com',
  'cnbc.com',
  'thehindu.com',
  'indianexpress.com',
  'ndtv.com',
  'aljazeera.com',
  'dw.com',
  'france24.com',
  'abcnews.go.com',
  'cbsnews.com',
  'nbcnews.com',
  'cnn.com',
  'scientificamerican.com',
  'nationalgeographic.com',
  'space.com',
  'wikipedia.org',
];

export function classifyDomainReliability(url: string): {
  domain: string;
  tier: SourceReliabilityTier;
} {
  let domain = '';
  try {
    const parsed = new URL(url);
    domain = parsed.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return { domain: 'unknown', tier: 'General Web Source' };
  }

  const full = url.toLowerCase();

  if (FACT_CHECK_PATTERNS.some((p) => full.includes(p))) {
    return { domain, tier: 'Fact-Check Organization' };
  }
  if (
    OFFICIAL_GOV_PATTERNS.some((p) =>
      p.startsWith('.') ? domain.endsWith(p) || domain.includes(p) : domain === p || domain.endsWith(`.${p}`)
    )
  ) {
    return { domain, tier: 'Government / Official' };
  }
  if (
    ACADEMIC_PATTERNS.some((p) =>
      p.startsWith('.') ? domain.endsWith(p) || domain.includes(p) : domain === p || domain.endsWith(`.${p}`)
    )
  ) {
    return { domain, tier: 'Academic / Research' };
  }
  if (
    ESTABLISHED_NEWS_DOMAINS.some(
      (d) => domain === d || domain.endsWith(`.${d}`)
    )
  ) {
    return { domain, tier: 'Established News' };
  }
  return { domain, tier: 'General Web Source' };
}

function tierRank(tier: SourceReliabilityTier): number {
  switch (tier) {
    case 'Government / Official':
      return 0;
    case 'Academic / Research':
      return 1;
    case 'Fact-Check Organization':
      return 2;
    case 'Reference / Encyclopedia':
      return 3;
    case 'Established News':
      return 4;
    default:
      return 5;
  }
}

export async function retrieveWebEvidence(
  claimAnalysis: ClaimAnalysisResult,
  fallbackText: string,
  signal?: AbortSignal
): Promise<WebEvidenceResult & { modelUsed?: string; fellBack?: boolean }> {
  const queriesUsed =
    claimAnalysis.searchQueries.length > 0
      ? claimAnalysis.searchQueries.slice(0, 4)
      : fallbackText.trim()
      ? [fallbackText.trim().slice(0, 140)]
      : [];

  if (queriesUsed.length === 0) {
    return {
      status: 'unavailable',
      message: 'No searchable factual claims or descriptive terms could be extracted for web verification.',
      queriesUsed: [],
      sources: [],
      groundingSummary: '',
    };
  }

  const providerMode = getSearchProvider();
  const sourcesByUrl = new Map<string, EvidenceSource>();
  const summaryParts: string[] = [];
  const technicalNotes: string[] = [];
  let googleModelUsed: string | undefined;
  let googleFellBack = false;
  let usedGoogle = false;
  let usedReference = false;

  const tryGoogleSearch = providerMode !== 'reference_api';
  const shouldAlsoTryReference =
    providerMode === 'reference_api' || providerMode === 'google_and_reference';

  if (tryGoogleSearch && isSearchGroundingCoolingDown()) {
    technicalNotes.push(
      'Google Search grounding recently hit HTTP 429 quota limit; temporarily using open reference sources.'
    );
  } else if (tryGoogleSearch) {
    const ai = getGeminiClient();

    const claimsList = claimAnalysis.factualClaims
      .slice(0, 6)
      .map((c, idx) => `${idx + 1}. ${c.claim}`)
      .join('\n');

    const searchPrompt = [
      'Use Google Search to retrieve reliable, current, primary external evidence to verify the following factual claims.',
      'Prefer government websites (.gov), official institutions, peer-reviewed research, fact-check organizations, and established news agencies.',
      '',
      claimsList ? `Factual claims to investigate:\n${claimsList}` : `Query context:\n${fallbackText.slice(0, 500)}`,
      '',
      `Suggested search queries:\n${queriesUsed.map((q) => `- ${q}`).join('\n')}`,
      '',
      'For each relevant real source you find, report:',
      '- What the source specifically states (supporting or contradicting the claim).',
      '- Any publication date explicitly present on the page.',
      '- Whether the evidence is sparse, conflicting, or unavailable.',
      'Never invent URLs, publication dates, or findings.',
    ].join('\n');

    try {
      const healthyFirst = MODEL_CHAIN.filter((m) => !isModelCoolingDown(m, 'general'));
      const searchModels = healthyFirst.length > 0 ? healthyFirst : MODEL_CHAIN;
      const { result: interaction, modelUsed, fellBack } = await runWithModelFallback(
        'Google Search grounding',
        STAGE_TIMEOUTS_MS.search,
        signal,
        (model) =>
          ai.interactions.create(
            {
              model,
              system_instruction:
                'You are a web evidence researcher using Google Search grounding. Only report facts directly supported by search results you retrieve. Prefer authoritative primary sources.',
              input: searchPrompt,
              tools: [{ type: 'google_search' }],
              generation_config: { thinking_level: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
              store: false,
            },
            NO_SDK_RETRY_OPTIONS
          ),
        {
          models: searchModels,
          scope: 'search_grounding',
          maxAttemptsPerModel: 1,
          stopOnRateLimit: true,
        }
      );

      googleModelUsed = modelUsed;
      googleFellBack = fellBack;
      const summaryText = (interaction.output_text || '').trim();
      if (summaryText) summaryParts.push(summaryText);

      for (const step of interaction.steps ?? []) {
        const stepRecord = step as unknown as Record<string, unknown>;

        if (stepRecord.type === 'google_search_result' && Array.isArray(stepRecord.result)) {
          for (const item of stepRecord.result as Array<Record<string, unknown>>) {
            const url = sanitizeHttpUrl(
              typeof item.url === 'string' ? item.url : typeof item.uri === 'string' ? item.uri : undefined
            );
            if (!url) continue;
            if (!sourcesByUrl.has(url)) {
              const { domain, tier } = classifyDomainReliability(url);
              sourcesByUrl.set(url, {
                title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : domain,
                url,
                domain,
                snippet:
                  typeof item.snippet === 'string' && item.snippet.trim()
                    ? item.snippet.trim().slice(0, 400)
                    : '',
                publicationDate:
                  typeof item.date === 'string' && item.date.trim()
                    ? item.date.trim()
                    : typeof item.publication_date === 'string' && item.publication_date.trim()
                    ? item.publication_date.trim()
                    : 'Not Available',
                reliabilityTier: tier,
                stance: 'neutral',
                relevanceNote: '',
              });
            }
          }
        }

        if (stepRecord.type === 'model_output' && Array.isArray(stepRecord.content)) {
          for (const block of stepRecord.content as Array<Record<string, unknown>>) {
            if (block.type === 'text' && Array.isArray(block.annotations)) {
              const blockText = typeof block.text === 'string' ? block.text : '';
              for (const ann of block.annotations as Array<Record<string, unknown>>) {
                if (ann.type === 'url_citation' && typeof ann.url === 'string') {
                  const url = sanitizeHttpUrl(ann.url);
                  if (!url) continue;
                  const { domain, tier } = classifyDomainReliability(url);
                  const startIdx = typeof ann.start_index === 'number' ? ann.start_index : -1;
                  const endIdx = typeof ann.end_index === 'number' ? ann.end_index : -1;
                  let snippet = '';
                  if (startIdx >= 0 && endIdx > startIdx && blockText) {
                    const ctxStart = Math.max(0, startIdx - 120);
                    const ctxEnd = Math.min(blockText.length, endIdx + 160);
                    snippet = blockText.slice(ctxStart, ctxEnd).replace(/\s+/g, ' ').trim();
                  }

                  const existing = sourcesByUrl.get(url);
                  if (!existing) {
                    sourcesByUrl.set(url, {
                      title:
                        typeof ann.title === 'string' && ann.title.trim()
                          ? ann.title.trim()
                          : domain,
                      url,
                      domain,
                      snippet: snippet.slice(0, 400),
                      publicationDate: 'Not Available',
                      reliabilityTier: tier,
                      stance: 'neutral',
                      relevanceNote: '',
                    });
                  } else if (!existing.snippet && snippet) {
                    existing.snippet = snippet.slice(0, 400);
                  }
                }
              }
            }
          }
        }
      }

      if (sourcesByUrl.size > 0) {
        usedGoogle = true;
      } else {
        technicalNotes.push('Google Search grounding returned no webpage citations for this query.');
      }
    } catch (error) {
      if (isAbortError(error)) throw error;
      const errMsg = error instanceof Error ? error.message : String(error);
      const lower = errMsg.toLowerCase();
      if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted') || lower.includes('too_many_requests')) {
        markSearchGroundingRateLimited(error);
        technicalNotes.push('Google Search grounding quota reached (HTTP 429); switched to open reference sources.');
      } else if (lower.includes('403') || lower.includes('api_key_invalid') || lower.includes('permission_denied')) {
        technicalNotes.push('Google Search grounding access denied (HTTP 403); switched to open reference sources.');
      } else if (lower.includes('timed out') || lower.includes('timeout')) {
        technicalNotes.push('Google Search grounding timed out; switched to open reference sources.');
      } else if (lower.includes('503') || lower.includes('high demand') || lower.includes('overloaded')) {
        technicalNotes.push('Google Search grounding temporarily unavailable (HTTP 503); switched to open reference sources.');
      } else {
        technicalNotes.push(`Google Search grounding error: ${errMsg.slice(0, 140)}`);
      }
    }
  }

  // Retrieve genuine free reference evidence (Wikipedia / Wikidata / DuckDuckGo Instant Answer)
  // when configured, or automatically in 'auto' mode whenever Google Search returned fewer than 2 sources.
  if (
    shouldAlsoTryReference ||
    (providerMode === 'auto' && sourcesByUrl.size < 2)
  ) {
    try {
      const refResult = await retrieveReferenceEvidence(claimAnalysis, fallbackText, signal);
      for (const src of refResult.sources) {
        if (!sourcesByUrl.has(src.url)) {
          sourcesByUrl.set(src.url, src);
        }
      }
      if (refResult.sources.length > 0) {
        usedReference = true;
        if (refResult.summaryText) {
          summaryParts.push(refResult.summaryText);
        }
      } else {
        technicalNotes.push('Open reference APIs returned no matching encyclopedia or entity entries.');
      }
    } catch (err) {
      if (isAbortError(err)) throw err;
      technicalNotes.push('Open reference lookup could not be completed.');
    }
  }

  const sortedSources = Array.from(sourcesByUrl.values())
    .sort((a, b) => tierRank(a.reliabilityTier) - tierRank(b.reliabilityTier))
    .slice(0, 12);

  const providerUsed =
    usedGoogle && usedReference
      ? 'Google Search + Open Reference APIs (Wikipedia / Wikidata / DuckDuckGo)'
      : usedGoogle
      ? 'Google Search Grounding'
      : usedReference
      ? 'Open Reference APIs (Wikipedia / Wikidata / DuckDuckGo)'
      : 'None available';

  if (sortedSources.length === 0) {
    return {
      status: 'unavailable',
      message: 'No verified external webpage citations could be retrieved for this claim.',
      queriesUsed,
      sources: [],
      groundingSummary: '',
      providerUsed,
      technicalNote: technicalNotes.join(' ') || undefined,
      modelUsed: googleModelUsed,
      fellBack: googleFellBack,
    };
  }

  return {
    status: sortedSources.length >= 2 ? 'available' : 'partial',
    message:
      sortedSources.length >= 2
        ? `Retrieved ${sortedSources.length} verified reference source${sortedSources.length === 1 ? '' : 's'}.`
        : 'Retrieved 1 verified external source.',
    queriesUsed,
    sources: sortedSources,
    groundingSummary: summaryParts.join('\n\n').slice(0, 4500),
    providerUsed,
    technicalNote: technicalNotes.length > 0 ? technicalNotes.join(' ') : undefined,
    modelUsed: googleModelUsed,
    fellBack: googleFellBack,
  };
}
