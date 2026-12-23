import {
  NO_SDK_RETRY_OPTIONS,
  STAGE_TIMEOUTS_MS,
  getGeminiClient,
  parseJsonSafely,
  runWithModelFallback,
} from '../config.ts';
import type {
  ClaimAnalysisResult,
  InputIntent,
  OcrResult,
  VisualAnalysisResult,
} from '../../src/types/verification.ts';

const CLAIM_SCHEMA = {
  type: 'object',
  properties: {
    preprocessedText: {
      type: 'string',
      description: 'Cleaned, normalized English version of the user input combining relevant OCR text if present.',
    },
    inputIntent: {
      type: 'string',
      enum: ['factual_question', 'factual_statement', 'opinion', 'ambiguous', 'visual_only'],
      description: 'Primary intent of the user submission.',
    },
    primarySubject: {
      type: 'string',
      description: 'The overarching canonical subject/work/topic that anchors the entire question (e.g., "Stranger Things" for "Is Eleven alive at the end of Stranger Things Season 5?", "Taj Mahal" for "Is Taj Mahal in UP?"). Empty string for pure opinions or ambiguous prompts.',
    },
    normalizedClaim: {
      type: 'string',
      description: 'A single clear, complete, verifiable English factual claim derived from the input (e.g., "The Taj Mahal is located in Uttar Pradesh, India."). Leave empty for pure opinions, ambiguous prompts, or image-only submissions with no textual claim.',
    },
    detectedLanguageNote: {
      type: 'string',
      description: 'Brief note if the input used non-English, transliterated/code-mixed phrasing, abbreviations, or informal shorthand (e.g., "Telugu-English transliteration normalized to English"). Empty string for standard English.',
    },
    needsClarification: {
      type: 'boolean',
      description: 'True ONLY when the intended meaning is genuinely too vague or ambiguous to verify (e.g., "is it true?", "did he win?"). False for clear short phrases, typos, abbreviations, or transliterated questions.',
    },
    clarificationQuestion: {
      type: 'string',
      description: 'A brief, helpful question asking the user to clarify what claim or entity they want verified. Empty string when needsClarification is false.',
    },
    factualClaims: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          claim: { type: 'string' },
          verifiable: { type: 'boolean' },
          category: {
            type: 'string',
            description: 'e.g., Science, Politics, Health, Event, Geography, Technology, Finance, History, General.',
          },
          keywords: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: ['claim', 'verifiable', 'category', 'keywords'],
      },
      description: 'Atomic, verifiable factual claims extracted from the text, OCR text, or image context.',
    },
    opinionsFiltered: {
      type: 'array',
      items: { type: 'string' },
      description: 'Subjective opinions, value judgments, preferences, or rhetorical remarks separated from verifiable claims.',
    },
    namedEntities: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          type: {
            type: 'string',
            description: 'PERSON, ORGANIZATION, LOCATION, DATE, EVENT, or PRODUCT.',
          },
        },
        required: ['text', 'type'],
      },
    },
    keywords: {
      type: 'array',
      items: { type: 'string' },
    },
    datesIdentified: {
      type: 'array',
      items: { type: 'string' },
    },
    locationsIdentified: {
      type: 'array',
      items: { type: 'string' },
    },
    searchQueries: {
      type: 'array',
      items: { type: 'string' },
      description: '2 to 4 concise, neutral, context-anchored English search queries. Always include primarySubject in multi-part queries (never emit an ambiguous character name, number, or season alone).',
    },
  },
  required: [
    'preprocessedText',
    'inputIntent',
    'primarySubject',
    'normalizedClaim',
    'detectedLanguageNote',
    'needsClarification',
    'clarificationQuestion',
    'factualClaims',
    'opinionsFiltered',
    'namedEntities',
    'keywords',
    'datesIdentified',
    'locationsIdentified',
    'searchQueries',
  ],
};

function preprocessInput(text: string): string {
  return text
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function sanitizeIntent(val: unknown, hasUserText: boolean, hasImage: boolean): InputIntent {
  if (
    val === 'factual_question' ||
    val === 'factual_statement' ||
    val === 'opinion' ||
    val === 'ambiguous' ||
    val === 'visual_only'
  ) {
    return val;
  }
  if (!hasUserText && hasImage) return 'visual_only';
  return 'factual_statement';
}

export async function analyzeClaims(
  userText: string,
  ocrResult: OcrResult | null,
  visualAnalysis: VisualAnalysisResult | null,
  signal?: AbortSignal
): Promise<{ analysis: ClaimAnalysisResult; modelUsed: string; fellBack: boolean }> {
  const ai = getGeminiClient();
  const cleanedUser = preprocessInput(userText);
  const cleanedOcr = ocrResult?.found ? preprocessInput(ocrResult.text) : '';
  const hasImage = visualAnalysis !== null;

  const contextParts: string[] = [];
  if (cleanedUser) {
    contextParts.push(`User-submitted text / caption:\n"""${cleanedUser}"""`);
  }
  if (cleanedOcr) {
    contextParts.push(`Embedded text extracted via OCR:\n"""${cleanedOcr}"""`);
  }
  if (visualAnalysis?.objectiveDescription) {
    contextParts.push(
      `Objective visual description of uploaded image:\n"""${visualAnalysis.objectiveDescription}"""`
    );
  }

  if (contextParts.length === 0) {
    return {
      analysis: {
        preprocessedText: '',
        inputIntent: hasImage ? 'visual_only' : 'ambiguous',
        normalizedClaim: '',
        detectedLanguageNote: '',
        needsClarification: !hasImage,
        clarificationQuestion: hasImage
          ? ''
          : 'Please enter a factual claim, question, or upload an image to verify.',
        factualClaims: [],
        opinionsFiltered: [],
        namedEntities: [],
        keywords: [],
        datesIdentified: [],
        locationsIdentified: [],
        searchQueries: [],
      },
      modelUsed: 'none',
      fellBack: false,
    };
  }

  const prompt = [
    'Perform intelligent intent understanding, normalization, NLP extraction, and claim formulation on the following submission.',
    '',
    ...contextParts,
    '',
    'Instructions:',
    '1. Understand informal English, spelling mistakes, grammar errors, incomplete sentences, short keyword phrases, abbreviations (e.g., "UP" -> "Uttar Pradesh", "UK" -> "United Kingdom", "US" -> "United States", "CM"/"PM" in clear context), and transliterated/code-mixed Indian or global languages (e.g., Telugu-English like "taj mahal up lo undha" meaning "Is the Taj Mahal in Uttar Pradesh?", Hindi-English like "taj mahal delhi mein hai kya").',
    '2. Do NOT require proper grammar or full sentences. Silently interpret the user’s clear intent and note any language/shorthand normalization in detectedLanguageNote.',
    '3. Classify inputIntent accurately:',
    '   - "factual_question": Any direct or indirect question or lookup phrase asking for an objective fact (e.g., "Is Taj Mahal in UP?", "taj mahal up lo undha", "taj mahal location", "taj mahal is in delhi?").',
    '   - "factual_statement": A declarative factual assertion or image caption to verify (e.g., "The Taj Mahal is in Delhi.", "Flooding hit Mumbai today.").',
    '   - "opinion": Pure value judgment, taste, preference, belief, or subjective statement with no verifiable factual core (e.g., "Pizza is the best food", "That movie was boring"). Put subjective text in opinionsFiltered and leave factualClaims empty.',
    '   - "ambiguous": Genuinely impossible to determine what entity, event, or fact the user means (e.g., "is it true?", "he won", "check this"). Set needsClarification=true and provide a brief, polite clarificationQuestion.',
    '   - "visual_only": Image uploaded with no user caption and no factual claim (though OCR claims may still be extracted if readable).',
    '4. For factual yes/no questions (including informal or transliterated ones), convert them into a clear, neutral English declarative claim in normalizedClaim and factualClaims (e.g., "taj mahal up lo undha" -> "The Taj Mahal is located in Uttar Pradesh, India.").',
    '5. For short open-ended factual lookup phrases (e.g., "taj mahal location"), set inputIntent="factual_question", set normalizedClaim to a clear statement of the subject being queried (e.g., "The location of the Taj Mahal"), extract the canonical entity ("Taj Mahal"), and generate clean search queries so external sources confirm the answer.',
    '6. Never classify an opinion or ambiguous question as a factual claim. Never invent assumptions that the user did not state.',
    '7. When an image is provided with a caption or OCR text, extract factual claims from BOTH the caption and any meaningful OCR text. If there is no caption and no meaningful OCR text, set inputIntent="visual_only" and extract search queries only for clearly identifiable public landmarks, labeled objects, or events.',
    '8. Extract primarySubject as the overarching entity, show, event, or monument that disambiguates everything else in the question (e.g., "Stranger Things" — NOT "Eleven" or "Season 5"; "Taj Mahal" — NOT "UP").',
    '9. Generate 2 to 4 neutral, context-anchored English search queries: ALWAYS include primarySubject when querying secondary entities, episodes, dates, or characters (e.g., ["Stranger Things season 5", "Stranger Things Eleven", "Stranger Things"] — NEVER emit a bare word like "Eleven", "11", or "Season 5" alone).',
  ].join('\n');

  const { result: interaction, modelUsed, fellBack } = await runWithModelFallback(
    'Claim analysis',
    STAGE_TIMEOUTS_MS.claim,
    signal,
    (model) =>
      ai.interactions.create(
        {
          model,
          system_instruction:
            'You are a precision multilingual NLP, intent-understanding, and fact-claim extraction engine. Return only structured JSON conforming strictly to the schema.',
          input: prompt,
          generation_config: { thinking_level: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: CLAIM_SCHEMA,
          },
          store: false,
        },
        NO_SDK_RETRY_OPTIONS
      )
  );

  const parsed = parseJsonSafely<Partial<ClaimAnalysisResult>>(interaction.output_text, {});
  const inputIntent = sanitizeIntent(parsed.inputIntent, Boolean(cleanedUser), hasImage);
  const needsClarification =
    inputIntent === 'ambiguous' ? true : Boolean(parsed.needsClarification);

  return {
    analysis: {
      preprocessedText:
        (typeof parsed.preprocessedText === 'string' && parsed.preprocessedText.trim()) ||
        cleanedUser ||
        cleanedOcr,
      inputIntent,
      primarySubject:
        typeof parsed.primarySubject === 'string' ? parsed.primarySubject.trim().slice(0, 120) : '',
      normalizedClaim:
        typeof parsed.normalizedClaim === 'string' ? parsed.normalizedClaim.trim().slice(0, 320) : '',
      detectedLanguageNote:
        typeof parsed.detectedLanguageNote === 'string'
          ? parsed.detectedLanguageNote.trim().slice(0, 200)
          : '',
      needsClarification,
      clarificationQuestion:
        needsClarification && typeof parsed.clarificationQuestion === 'string'
          ? parsed.clarificationQuestion.trim().slice(0, 280)
          : '',
      factualClaims: Array.isArray(parsed.factualClaims)
        ? parsed.factualClaims.slice(0, 12)
        : [],
      opinionsFiltered: Array.isArray(parsed.opinionsFiltered)
        ? parsed.opinionsFiltered.slice(0, 10)
        : [],
      namedEntities: Array.isArray(parsed.namedEntities)
        ? parsed.namedEntities.slice(0, 25)
        : [],
      keywords: Array.isArray(parsed.keywords) ? parsed.keywords.slice(0, 20) : [],
      datesIdentified: Array.isArray(parsed.datesIdentified)
        ? parsed.datesIdentified.slice(0, 15)
        : [],
      locationsIdentified: Array.isArray(parsed.locationsIdentified)
        ? parsed.locationsIdentified.slice(0, 15)
        : [],
      searchQueries: Array.isArray(parsed.searchQueries)
        ? parsed.searchQueries.filter((q) => typeof q === 'string' && q.trim().length > 0).slice(0, 4)
        : [],
    },
    modelUsed,
    fellBack,
  };
}
