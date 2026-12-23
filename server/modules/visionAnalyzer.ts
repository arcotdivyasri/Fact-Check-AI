import {
  NO_SDK_RETRY_OPTIONS,
  STAGE_TIMEOUTS_MS,
  getGeminiClient,
  parseJsonSafely,
  runWithModelFallback,
} from '../config.ts';
import type { VisualAnalysisResult } from '../../src/types/verification.ts';

const VISUAL_SCHEMA = {
  type: 'object',
  properties: {
    objectiveDescription: {
      type: 'string',
      description: 'Neutral, objective description of what is visibly depicted in the image.',
    },
    objects: {
      type: 'array',
      items: { type: 'string' },
      description: 'Key visible objects, vehicles, signs, documents, or landmarks.',
    },
    peopleAndActivities: {
      type: 'array',
      items: { type: 'string' },
      description: 'Visible people (described objectively without guessing private identities) and activities.',
    },
    placesAndSurroundings: {
      type: 'array',
      items: { type: 'string' },
      description: 'Visible setting, weather, architecture, environment, lighting, and surroundings.',
    },
    relevantContextToCaption: {
      type: 'string',
      description: 'How the visible contents align with or diverge from the user-provided caption, if any.',
    },
    potentialInconsistencies: {
      type: 'array',
      items: { type: 'string' },
      description: 'Observable visual anomalies, mismatched signs/weather/architecture, or graphic overlays. Empty array if none are clearly visible.',
    },
    authenticityLimitation: {
      type: 'string',
      description: 'Clear statement noting limitations of visual inspection (e.g., cannot prove authenticity or exact capture date/location from pixels alone).',
    },
  },
  required: [
    'objectiveDescription',
    'objects',
    'peopleAndActivities',
    'placesAndSurroundings',
    'relevantContextToCaption',
    'potentialInconsistencies',
    'authenticityLimitation',
  ],
};

export async function analyzeImageContent(
  base64: string,
  mimeType: string,
  userCaption: string,
  signal?: AbortSignal
): Promise<{ analysis: VisualAnalysisResult; modelUsed: string; fellBack: boolean }> {
  const ai = getGeminiClient();

  const captionContext = userCaption.trim()
    ? `User-provided caption / claim for context comparison: "${userCaption.trim()}"`
    : 'No caption was provided by the user. Analyse the image independently.';

  const prompt = [
    'Analyze this uploaded image carefully for a fact-checking research report.',
    captionContext,
    'Rules:',
    '1. Describe strictly what is objectively visible (objects, people, activities, setting, signage, lighting, weather).',
    '2. Do NOT guess private individuals’ names unless unmistakably public figures on visible labeled signage/context.',
    '3. Do NOT claim the image is authentic, unedited, or real — and do NOT claim its capture date or exact location is confirmed — based solely on visual appearance.',
    '4. Do NOT claim you performed a reverse image search.',
    '5. Point out any concrete visual clues relevant to the caption, such as language on signs, architectural style, weather, season, uniforms, watermarks, or overlays.',
    '6. List potential visual inconsistencies only when genuinely observable.',
  ].join('\n');

  const { result: interaction, modelUsed, fellBack } = await runWithModelFallback(
    'Image visual analysis',
    STAGE_TIMEOUTS_MS.vision,
    signal,
    (model) =>
      ai.interactions.create(
        {
          model,
          system_instruction:
            'You are an objective computer vision forensic analyst for an academic fact-verification platform. Output concise, factual JSON strictly adhering to the schema.',
          input: [
            {
              type: 'image',
              mime_type: mimeType,
              data: base64,
            },
            {
              type: 'text',
              text: prompt,
            },
          ],
          generation_config: { thinking_level: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: VISUAL_SCHEMA,
          },
          store: false,
        },
        NO_SDK_RETRY_OPTIONS
      )
  );

  const fallback: VisualAnalysisResult = {
    objectiveDescription: 'Visual analysis returned an incomplete response.',
    objects: [],
    peopleAndActivities: [],
    placesAndSurroundings: [],
    relevantContextToCaption: userCaption.trim()
      ? 'Could not fully compare image content against the supplied caption.'
      : 'No caption supplied.',
    potentialInconsistencies: [],
    authenticityLimitation:
      'Visual inspection alone cannot confirm authenticity, original capture date, or exact location.',
  };

  const parsed = parseJsonSafely<Partial<VisualAnalysisResult>>(interaction.output_text, {});

  const rawLimitation =
    typeof parsed.authenticityLimitation === 'string' && parsed.authenticityLimitation.trim()
      ? parsed.authenticityLimitation.trim()
      : '';
  const hasCaveat =
    /cannot\s+(confirm|verify|prove)/i.test(rawLimitation) &&
    /authenticity/i.test(rawLimitation);
  const authenticityLimitation = hasCaveat ? rawLimitation : fallback.authenticityLimitation;

  return {
    analysis: {
      objectiveDescription: parsed.objectiveDescription || fallback.objectiveDescription,
      objects: Array.isArray(parsed.objects) ? parsed.objects.slice(0, 20) : [],
      peopleAndActivities: Array.isArray(parsed.peopleAndActivities)
        ? parsed.peopleAndActivities.slice(0, 15)
        : [],
      placesAndSurroundings: Array.isArray(parsed.placesAndSurroundings)
        ? parsed.placesAndSurroundings.slice(0, 15)
        : [],
      relevantContextToCaption: parsed.relevantContextToCaption || fallback.relevantContextToCaption,
      potentialInconsistencies: Array.isArray(parsed.potentialInconsistencies)
        ? parsed.potentialInconsistencies.slice(0, 10)
        : [],
      authenticityLimitation,
    },
    modelUsed,
    fellBack,
  };
}
