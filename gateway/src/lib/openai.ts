import crypto from 'node:crypto';
import { z } from 'zod';
import type {
  ActionItem,
  ArtifactBundle,
  DecisionItem,
  EmailDraft,
  FollowUpItem,
  HighlightItem,
  HighlightLabel,
  MeetingMemoryRecord,
  RelatedMeeting,
  RiskItem,
  SectionSummary,
} from '../types.js';

const EXTRACTION_MODEL = 'gpt-4o-mini';
const SYNTHESIS_MODEL = 'gpt-4o-mini';
const PREMIUM_SYNTHESIS_MODEL = 'gpt-4o';
const EXTRACTION_PROMPT_VERSION = 'phase2-extraction-v2';
const SYNTHESIS_PROMPT_VERSION = 'phase4-synthesis-v1';
const EMBEDDING_VERSION = 'phase4-memory-v1';
const EMBEDDING_FALLBACK_MODEL = 'text-embedding-3-small';
const TRANSCRIPT_CHAR_LIMIT = 12000;
const TRANSCRIPT_REDUCE_LIMIT = 22000;
const SYNTHESIS_ESCALATION_CHAR_LIMIT = 9000;
const HIGH_PRIORITY_TAGS = new Set(['leadership', 'client', 'release']);
const FALLBACK_CHAT_MODELS = ['gpt-4o-mini', 'gpt-4o'];
const TOP_RELATED_MEETINGS = 5;
const TOP_CONTEXT_MEETINGS = 3;

const sectionSummarySchema = z.object({
  index: z.number().int().nonnegative(),
  heading: z.string().min(1),
  summary: z.string().min(1),
});

const highlightLabelSchema = z.enum([
  'important',
  'risk',
  'blocker',
  'follow_up',
  'decision',
]);

const highlightSchema = z.object({
  text: z.string().min(1),
  label: highlightLabelSchema,
});

const confidenceSchema = z.number().min(0).max(1);

const decisionSchema = z.object({
  text: z.string().min(1),
  confidence: confidenceSchema,
});

const actionItemSchema = z.object({
  description: z.string().min(1),
  assignee: z.string().nullable().optional().transform((value) => normalizeNullableString(value)),
  due_date: z.string().nullable().optional().transform((value) => normalizeNullableString(value)),
  confidence: confidenceSchema,
});

const riskSchema = z.object({
  text: z.string().min(1),
  confidence: confidenceSchema,
});

const followUpSchema = z.object({
  text: z.string().min(1),
  confidence: confidenceSchema,
});

const extractionResultSchema = z.object({
  summary_short: z.string().min(1),
  section_summaries: z.array(sectionSummarySchema),
  highlights: z.array(highlightSchema),
  decisions: z.array(decisionSchema),
  action_items: z.array(actionItemSchema),
  risks: z.array(riskSchema),
  follow_ups: z.array(followUpSchema),
  meta: z.object({
    model: z.string().min(1),
    prompt_version: z.string().min(1),
  }),
});

const emailDraftSchema = z.object({
  subject: z.string().min(1),
  body: z.string().min(1),
});

const synthesisResultSchema = z.object({
  summary_short: z.string().min(1),
  summary_full: z.string().min(1),
  executive_bullets: z.array(z.string().min(1)).min(1),
  email_draft: emailDraftSchema.nullable().optional(),
  meta: z.object({
    extraction_model: z.string().min(1),
    synthesis_model: z.string().min(1),
    prompt_version: z.string().min(1),
  }),
});

type ExtractionResult = z.infer<typeof extractionResultSchema>;
type SynthesisResult = z.infer<typeof synthesisResultSchema>;

export type ExtractionInput = {
  meetingId: string;
  transcriptHash: string;
  title: string;
  tags: string[];
  participants: string[];
  linkedMeetings?: RelatedMeeting[];
  startTime?: string | null;
  endTime?: string | null;
  transcriptText: string;
  chunkCount: number;
  speakerCount: number;
};

export type SynthesisContextMeeting = {
  meetingId: string;
  title: string;
  startTime?: string | null;
  similarityScore: number;
  matchReason: string;
  snippetSummary: string;
  snippetDecisions: string[];
  snippetRisks: string[];
  snippetFollowUps: string[];
};

export type RelatedMeetingCandidate = {
  memory: MeetingMemoryRecord;
  artifact: ArtifactBundle;
};

type OpenAiApiError = Error & {
  code?: string | null;
  status?: number;
};

type ModelResult<T> = {
  result: T;
  model: string;
};

export type EmbeddingResult = {
  model: string;
  vector: number[];
  tokenEstimate: number;
};

export type PreparedMeetingMemory = {
  artifactHash: string;
  memoryDocument: string;
  memorySummary: string;
};

function normalizeNullableString(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function approximateTokenCount(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function configuredChatModels(): string[] {
  const raw = process.env.ALLOWED_CHAT_MODELS?.trim();
  if (!raw) {
    return [];
  }

  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function configuredEmbeddingModels(): string[] {
  const raw = process.env.ALLOWED_EMBEDDING_MODELS?.trim();
  if (!raw) {
    return [EMBEDDING_FALLBACK_MODEL];
  }

  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function uniqueModels(models: string[]): string[] {
  return models.filter((model, index, list) => Boolean(model) && list.indexOf(model) === index);
}

function candidateChatModels(): string[] {
  return uniqueModels([...configuredChatModels(), ...FALLBACK_CHAT_MODELS]);
}

function candidateSynthesisModels(input: ExtractionInput): string[] {
  const configured = candidateChatModels();
  const wantsPremium =
    input.transcriptText.length > SYNTHESIS_ESCALATION_CHAR_LIMIT ||
    input.tags.some((tag) => HIGH_PRIORITY_TAGS.has(tag.trim().toLowerCase()));

  if (!wantsPremium) {
    return uniqueModels([
      SYNTHESIS_MODEL,
      'gpt-4o-mini',
      ...configured.filter((model) => model !== PREMIUM_SYNTHESIS_MODEL),
      PREMIUM_SYNTHESIS_MODEL,
    ]);
  }

  return uniqueModels([PREMIUM_SYNTHESIS_MODEL, SYNTHESIS_MODEL, ...configured]);
}

function candidateEmbeddingModels(): string[] {
  return uniqueModels([configuredEmbeddingModels()[0] ?? EMBEDDING_FALLBACK_MODEL, EMBEDDING_FALLBACK_MODEL]);
}

export function isOpenAiConfigured(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

function normalizeTranscriptLines(transcriptText: string): string[] {
  const lines = transcriptText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const merged: string[] = [];

  for (const line of lines) {
    const match = line.match(/^([^:]{1,80}):\s*(.+)$/);
    if (!match) {
      if (merged.length > 0) {
        merged[merged.length - 1] = `${merged[merged.length - 1]} ${line}`.trim();
      } else {
        merged.push(`Speaker: ${line}`);
      }
      continue;
    }

    const speaker = match[1].trim();
    const content = match[2].trim();
    if (!content) {
      continue;
    }

    const previous = merged[merged.length - 1];
    const previousMatch = previous?.match(/^([^:]{1,80}):\s*(.+)$/);
    if (
      previousMatch &&
      previousMatch[1].trim() === speaker &&
      previousMatch[2].trim().length < 48 &&
      content.length < 160
    ) {
      merged[merged.length - 1] = `${speaker}: ${previousMatch[2].trim()} ${content}`.trim();
      continue;
    }

    merged.push(`${speaker}: ${content}`);
  }

  return merged;
}

function normalizeTranscriptText(transcriptText: string): string {
  return normalizeTranscriptLines(transcriptText).join('\n');
}

function splitTranscriptIntoChunks(transcriptText: string, maxChars: number): string[] {
  const lines = normalizeTranscriptLines(transcriptText);
  const chunks: string[] = [];
  let current = '';

  for (const line of lines) {
    const next = current ? `${current}\n${line}` : line;
    if (next.length <= maxChars || !current) {
      current = next;
      continue;
    }

    chunks.push(current);
    current = line;
  }

  if (current) {
    chunks.push(current);
  }

  return chunks;
}

function buildMetadataHeader(input: ExtractionInput, chunkLabel?: string): string {
  const parts = [
    `Meeting Title: ${input.title}`,
    `Tags: ${input.tags.length ? input.tags.join(', ') : 'None'}`,
    `Participants: ${input.participants.length ? input.participants.join(', ') : 'Unknown'}`,
    `Start Time: ${input.startTime ?? 'Unknown'}`,
    `End Time: ${input.endTime ?? 'Unknown'}`,
    `Chunk Count: ${input.chunkCount}`,
    `Speaker Count: ${input.speakerCount}`,
  ];

  if (chunkLabel) {
    parts.push(`Transcript Window: ${chunkLabel}`);
  }

  return parts.join('\n');
}

function extractionSystemPrompt(model: string) {
  return [
    'You are an extraction engine for meeting intelligence.',
    'Return strict JSON only.',
    'Do not include markdown fences or commentary.',
    'Use concise, faithful outputs based only on the transcript.',
    'If an assignee or due date is not explicit, return null.',
    'Confidence values must be between 0 and 1.',
    `Always set meta.model to ${model} and meta.prompt_version to ${EXTRACTION_PROMPT_VERSION}.`,
  ].join(' ');
}

function extractionPrompt(transcript: string, metadataHeader: string): string {
  return `
Extract post-meeting intelligence from this meeting transcript.

${metadataHeader}

Return JSON with this exact shape:
{
  "summary_short": string,
  "section_summaries": [{ "index": number, "heading": string, "summary": string }],
  "highlights": [{ "text": string, "label": "important" | "risk" | "blocker" | "follow_up" | "decision" }],
  "decisions": [{ "text": string, "confidence": number }],
  "action_items": [{ "description": string, "assignee": string | null, "due_date": string | null, "confidence": number }],
  "risks": [{ "text": string, "confidence": number }],
  "follow_ups": [{ "text": string, "confidence": number }],
  "meta": { "model": string, "prompt_version": string }
}

Rules:
- section_summaries should describe the main conversation phases in order.
- highlights should be short, specific, and valuable.
- use "follow_up" for future work or next-meeting context.
- decisions should contain only actual choices made.
- action_items should capture tasks, owners, and due dates when explicit.
- risks should include blockers, concerns, and dependencies.
- follow_ups should include explicit next steps or follow-on topics.
- If an array has no items, return [].

Transcript:
${transcript}
`.trim();
}

function reductionPrompt(partials: ExtractionResult[]): string {
  return `
Merge these per-window extraction outputs from the same meeting into one final JSON result.

Keep only unique, non-contradictory items.
Preserve strong decisions and action items.
Return strict JSON with the same schema as before.

Partial extraction results:
${JSON.stringify(partials)}
`.trim();
}

function synthesisSystemPrompt(model: string) {
  return [
    'You are a meeting synthesis engine.',
    'Return strict JSON only.',
    'Write polished but faithful summaries grounded only in the supplied extraction data.',
    'Do not invent owners, due dates, or commitments.',
    'Preserve uncertainty when extraction confidence is low.',
    'Executive bullets should be leadership-readable and concrete.',
    `Always set meta.synthesis_model to ${model} and meta.prompt_version to ${SYNTHESIS_PROMPT_VERSION}.`,
  ].join(' ');
}

function buildMemoryContextBlock(relatedMeetings: SynthesisContextMeeting[]): string {
  if (relatedMeetings.length === 0) {
    return 'No prior related meeting context is available.';
  }

  const rendered = relatedMeetings
    .map((meeting, index) => {
      const parts = [
        `Related Meeting ${index + 1}: ${meeting.title}`,
        `Date: ${meeting.startTime ?? 'Unknown'}`,
        `Similarity: ${meeting.similarityScore.toFixed(2)}`,
        `Why it matched: ${meeting.matchReason}`,
        `Summary: ${meeting.snippetSummary || 'None'}`,
      ];

      if (meeting.snippetDecisions.length > 0) {
        parts.push(`Decisions: ${meeting.snippetDecisions.join(' | ')}`);
      }
      if (meeting.snippetRisks.length > 0) {
        parts.push(`Risks: ${meeting.snippetRisks.join(' | ')}`);
      }
      if (meeting.snippetFollowUps.length > 0) {
        parts.push(`Follow-ups: ${meeting.snippetFollowUps.join(' | ')}`);
      }

      return parts.join('\n');
    })
    .join('\n\n');

  return `Related prior meeting context:\n${rendered}`;
}

function synthesisPrompt(
  input: ExtractionInput,
  extraction: ExtractionResult,
  extractionModel: string,
  includeEmailDraft: boolean,
  relatedMeetings: SynthesisContextMeeting[],
): string {
  return `
Create a polished post-meeting synthesis from the extracted meeting intelligence below.

Meeting metadata:
${buildMetadataHeader(input)}

Extraction model used: ${extractionModel}

${buildMemoryContextBlock(relatedMeetings)}

Return JSON with this exact shape:
{
  "summary_short": string,
  "summary_full": string,
  "executive_bullets": [string],
  "email_draft": { "subject": string, "body": string } | null,
  "meta": { "extraction_model": string, "synthesis_model": string, "prompt_version": string }
}

Rules:
- summary_short must be a crisp 1-3 sentence synthesis.
- summary_full must be a polished meeting recap with clear structure.
- executive_bullets must be concise and useful for leaders.
- if the meeting content is minimal, still produce a truthful short and full summary without inventing material.
- use related prior meetings only to add continuity when it is clearly relevant; never override the current meeting facts.
- email_draft must be ${includeEmailDraft ? 'included when useful' : 'null'}.
- if email_draft is present, write a concise professional follow-up email with a subject and body.
- never contradict the extraction data.

Extraction data:
${JSON.stringify(extraction)}
`.trim();
}

async function callOpenAiStructured<T>(
  model: string,
  prompt: string,
  systemPrompt: string,
  schema: z.ZodType<T>,
): Promise<T> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is required');
  }

  const requestBody = {
    model,
    temperature: 0.1,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: prompt },
    ],
  };

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const body = await response.text();
    let errorCode: string | null = null;
    try {
      const parsed = JSON.parse(body) as { error?: { code?: string | null } };
      errorCode = parsed.error?.code ?? null;
    } catch {}

    const error = new Error(`OpenAI extraction failed (${response.status}): ${body}`) as OpenAiApiError;
    error.code = errorCode;
    error.status = response.status;
    throw error;
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = payload.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error('OpenAI returned an empty extraction payload');
  }

  return schema.parse(JSON.parse(content));
}

async function callWithRepair<T>(
  model: string,
  prompt: string,
  systemPrompt: string,
  schema: z.ZodType<T>,
): Promise<T> {
  try {
    return await callOpenAiStructured(model, prompt, systemPrompt, schema);
  } catch (error) {
    const repairPrompt = `${prompt}\n\nReminder: return strict JSON only and ensure all required keys are present.`;
    try {
      return await callOpenAiStructured(model, repairPrompt, systemPrompt, schema);
    } catch {
      throw error;
    }
  }
}

function isBlockedModelError(error: OpenAiApiError): boolean {
  return (
    error.status === 403 &&
    (error.code === 'model_not_found' || error.message.includes('does not have access to model'))
  );
}

async function runWithAvailableModel<T>(
  models: string[],
  buildPrompt: (model: string) => { prompt: string; systemPrompt: string },
  schema: z.ZodType<T>,
): Promise<ModelResult<T>> {
  let lastError: Error | null = null;

  for (const model of uniqueModels(models)) {
    try {
      const { prompt, systemPrompt } = buildPrompt(model);
      const result = await callWithRepair(model, prompt, systemPrompt, schema);
      return { result, model };
    } catch (error) {
      const typed = error as OpenAiApiError;
      if (isBlockedModelError(typed)) {
        lastError = typed;
        continue;
      }
      throw error;
    }
  }

  throw lastError ?? new Error('All configured models are unavailable');
}

async function generateEmbeddingWithModel(model: string, text: string): Promise<EmbeddingResult> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is required');
  }

  const response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      input: text,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    let errorCode: string | null = null;
    try {
      const parsed = JSON.parse(body) as { error?: { code?: string | null } };
      errorCode = parsed.error?.code ?? null;
    } catch {}

    const error = new Error(`OpenAI embedding failed (${response.status}): ${body}`) as OpenAiApiError;
    error.code = errorCode;
    error.status = response.status;
    throw error;
  }

  const payload = (await response.json()) as {
    data?: Array<{ embedding?: number[] }>;
    usage?: { total_tokens?: number };
  };
  const vector = payload.data?.[0]?.embedding;
  if (!Array.isArray(vector) || vector.length === 0) {
    throw new Error('OpenAI returned an empty embedding vector');
  }

  return {
    model,
    vector,
    tokenEstimate: payload.usage?.total_tokens ?? approximateTokenCount(text),
  };
}

function dedupeByText<T extends { text?: string; description?: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const source = (item.text ?? item.description ?? '').trim().toLowerCase();
    if (!source || seen.has(source)) {
      return false;
    }
    seen.add(source);
    return true;
  });
}

function normalizeExtractionResult(result: ExtractionResult): ExtractionResult {
  return {
    ...result,
    summary_short: result.summary_short.trim(),
    section_summaries: result.section_summaries.map((item) => ({
      index: item.index,
      heading: item.heading.trim(),
      summary: item.summary.trim(),
    })),
    highlights: dedupeByText(result.highlights).map((item) => ({
      text: item.text.trim(),
      label: item.label,
    })),
    decisions: dedupeByText(result.decisions).map((item) => ({
      text: item.text.trim(),
      confidence: item.confidence,
    })),
    action_items: dedupeByText(result.action_items).map((item) => ({
      description: item.description.trim(),
      assignee: normalizeNullableString(item.assignee),
      due_date: normalizeNullableString(item.due_date),
      confidence: item.confidence,
    })),
    risks: dedupeByText(result.risks).map((item) => ({
      text: item.text.trim(),
      confidence: item.confidence,
    })),
    follow_ups: dedupeByText(result.follow_ups).map((item) => ({
      text: item.text.trim(),
      confidence: item.confidence,
    })),
    meta: result.meta,
  };
}

function buildArtifactBundle(
  input: ExtractionInput,
  extraction: ExtractionResult,
  extractionModel: string,
  synthesis: SynthesisResult,
  synthesisModel: string,
  cacheHit: boolean,
  relatedMeetings: SynthesisContextMeeting[],
): ArtifactBundle {
  const normalizedExtraction = normalizeExtractionResult(extraction);
  const summaryShort = synthesis.summary_short.trim();
  const summaryFull = synthesis.summary_full.trim();
  const executiveBullets = synthesis.executive_bullets.map((item) => item.trim()).filter(Boolean);
  const emailDraft = synthesis.email_draft
    ? {
        subject: synthesis.email_draft.subject.trim(),
        body: synthesis.email_draft.body.trim(),
      }
    : null;
  const extractionTokenEstimate = approximateTokenCount(input.transcriptText);
  const synthesisInput = JSON.stringify({
    summary_short: normalizedExtraction.summary_short,
    section_summaries: normalizedExtraction.section_summaries,
    decisions: normalizedExtraction.decisions,
    action_items: normalizedExtraction.action_items,
    risks: normalizedExtraction.risks,
    follow_ups: normalizedExtraction.follow_ups,
    related_meetings: relatedMeetings,
  });
  const synthesisOutput = JSON.stringify({
    summary_short: summaryShort,
    summary_full: summaryFull,
    executive_bullets: executiveBullets,
    email_draft: emailDraft,
  });
  const synthesisTokenEstimate =
    approximateTokenCount(synthesisInput) + approximateTokenCount(synthesisOutput);
  const costEstimate = estimateCost(extractionModel, extractionTokenEstimate) + estimateCost(synthesisModel, synthesisTokenEstimate);

  return {
    meetingId: input.meetingId,
    transcriptHash: input.transcriptHash,
    summaryShort: summaryShort || normalizedExtraction.summary_short,
    summaryFull: summaryFull || normalizedExtraction.summary_short,
    executiveBullets,
    sectionSummaries: normalizedExtraction.section_summaries.map((item): SectionSummary => ({
      index: item.index,
      heading: item.heading,
      summary: item.summary,
    })),
    highlights: normalizedExtraction.highlights.map((item): HighlightItem => ({
      text: item.text,
      label: item.label as HighlightLabel,
    })),
    decisions: normalizedExtraction.decisions.map((item): DecisionItem => ({
      text: item.text,
      confidence: item.confidence,
    })),
    actionItems: normalizedExtraction.action_items.map((item): ActionItem => ({
      description: item.description,
      assignee: item.assignee,
      dueDate: item.due_date,
      confidence: item.confidence,
    })),
    risks: normalizedExtraction.risks.map((item): RiskItem => ({
      text: item.text,
      confidence: item.confidence,
    })),
    followUps: normalizedExtraction.follow_ups.map((item): FollowUpItem => ({
      text: item.text,
      confidence: item.confidence,
    })),
    emailDraft: emailDraft as EmailDraft | null,
    extractionModel,
    synthesisModel,
    promptVersion: SYNTHESIS_PROMPT_VERSION,
    cacheHit,
    createdAt: new Date().toISOString(),
    tokenEstimate: extractionTokenEstimate + synthesisTokenEstimate,
    extractionTokenEstimate,
    synthesisTokenEstimate,
    costEstimate,
    memoryStatus: 'missing',
    embeddingModel: null,
    embeddingVersion: null,
    memoryLastUpdatedAt: null,
    relatedMeetings: relatedMeetings.map((item) => ({
      meetingId: item.meetingId,
      title: item.title,
      startTime: item.startTime,
      similarityScore: item.similarityScore,
      matchReason: item.matchReason,
      snippetSummary: item.snippetSummary,
      snippetDecisions: item.snippetDecisions,
      snippetRisks: item.snippetRisks,
      snippetFollowUps: item.snippetFollowUps,
    })),
    memoryContextUsedCount: relatedMeetings.length,
  };
}

function estimateCost(model: string, tokenEstimate: number): number {
  const perToken =
    model === PREMIUM_SYNTHESIS_MODEL
      ? 0.00001
      : model === EMBEDDING_FALLBACK_MODEL
        ? 0.00000002
        : 0.00000075;
  return Number((tokenEstimate * perToken).toFixed(4));
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

export function prepareMeetingMemory(bundle: ArtifactBundle): PreparedMeetingMemory {
  const sections = [
    `Summary Short: ${bundle.summaryShort}`,
    `Summary Full: ${bundle.summaryFull}`,
    bundle.executiveBullets.length > 0 ? `Executive Bullets: ${bundle.executiveBullets.join(' | ')}` : '',
    bundle.decisions.length > 0
      ? `Decisions: ${bundle.decisions.map((item) => item.text).join(' | ')}`
      : '',
    bundle.actionItems.length > 0
      ? `Action Items: ${bundle.actionItems.map((item) => {
          const owner = item.assignee ? ` (Owner: ${item.assignee})` : '';
          const due = item.dueDate ? ` (Due: ${item.dueDate})` : '';
          return `${item.description}${owner}${due}`;
        }).join(' | ')}`
      : '',
    bundle.risks.length > 0 ? `Risks: ${bundle.risks.map((item) => item.text).join(' | ')}` : '',
    bundle.followUps.length > 0 ? `Follow-Ups: ${bundle.followUps.map((item) => item.text).join(' | ')}` : '',
    bundle.sectionSummaries.length > 0
      ? `Section Summaries: ${bundle.sectionSummaries.map((item) => `${item.heading}: ${item.summary}`).join(' | ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    artifactHash: sha256(sections),
    memoryDocument: sections,
    memorySummary: bundle.summaryShort || bundle.summaryFull,
  };
}

export async function generateMeetingEmbedding(memoryDocument: string): Promise<EmbeddingResult> {
  let lastError: Error | null = null;

  for (const model of candidateEmbeddingModels()) {
    try {
      return await generateEmbeddingWithModel(model, memoryDocument);
    } catch (error) {
      const typed = error as OpenAiApiError;
      if (isBlockedModelError(typed)) {
        lastError = typed;
        continue;
      }
      throw error;
    }
  }

  throw lastError ?? new Error('All configured embedding models are unavailable');
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) {
    return 0;
  }

  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let index = 0; index < a.length; index += 1) {
    dot += a[index] * b[index];
    magA += a[index] * a[index];
    magB += b[index] * b[index];
  }

  if (magA === 0 || magB === 0) {
    return 0;
  }

  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

function buildMatchReason(currentTags: string[], candidateTags: string[], artifact: ArtifactBundle): string {
  const sharedTags = currentTags.filter((tag) =>
    candidateTags.some((candidate) => candidate.toLowerCase() === tag.toLowerCase()),
  );

  if (sharedTags.length > 0) {
    return `Shared themes: ${sharedTags.join(', ')}`;
  }
  if (artifact.decisions.length > 0) {
    return 'Similar decision-making context';
  }
  if (artifact.risks.length > 0) {
    return 'Related risks and blockers';
  }
  if (artifact.followUps.length > 0) {
    return 'Similar follow-up work';
  }
  return 'Related summary and discussion themes';
}

export function findRelatedMeetings(
  currentMeetingId: string,
  currentVector: number[],
  currentTags: string[],
  candidates: RelatedMeetingCandidate[],
): RelatedMeeting[] {
  return candidates
    .filter((candidate) => candidate.memory.meetingId !== currentMeetingId)
    .map((candidate) => ({
      meetingId: candidate.memory.meetingId,
      title: candidate.memory.title,
      startTime: candidate.memory.startTime,
      similarityScore: cosineSimilarity(currentVector, candidate.memory.vector),
      matchReason: buildMatchReason(currentTags, candidate.memory.tags, candidate.artifact),
      snippetSummary: candidate.memory.memorySummary,
      snippetDecisions: candidate.artifact.decisions.slice(0, 3).map((item) => item.text),
      snippetRisks: candidate.artifact.risks.slice(0, 3).map((item) => item.text),
      snippetFollowUps: candidate.artifact.followUps.slice(0, 3).map((item) => item.text),
    }))
    .filter((item) => item.similarityScore > 0)
    .sort((left, right) => right.similarityScore - left.similarityScore)
    .slice(0, TOP_RELATED_MEETINGS);
}

export function buildSynthesisContextMeetings(related: RelatedMeeting[]): SynthesisContextMeeting[] {
  return related.slice(0, TOP_CONTEXT_MEETINGS).map((item) => ({
    meetingId: item.meetingId,
    title: item.title,
    startTime: item.startTime,
    similarityScore: item.similarityScore,
    matchReason: item.matchReason,
    snippetSummary: item.snippetSummary,
    snippetDecisions: item.snippetDecisions,
    snippetRisks: item.snippetRisks,
    snippetFollowUps: item.snippetFollowUps,
  }));
}

export async function runExtraction(input: ExtractionInput): Promise<ModelResult<ExtractionResult>> {
  const normalizedTranscript = normalizeTranscriptText(input.transcriptText);
  if (!normalizedTranscript.trim()) {
    throw new Error('Transcript is empty after normalization');
  }

  if (normalizedTranscript.length <= TRANSCRIPT_REDUCE_LIMIT) {
    return runWithAvailableModel(
      [EXTRACTION_MODEL, ...candidateChatModels()],
      (model) => ({
        prompt: extractionPrompt(normalizedTranscript, buildMetadataHeader(input)),
        systemPrompt: extractionSystemPrompt(model),
      }),
      extractionResultSchema,
    );
  }

  const transcriptWindows = splitTranscriptIntoChunks(normalizedTranscript, TRANSCRIPT_CHAR_LIMIT);
  const partials: ExtractionResult[] = [];
  let selectedModel = EXTRACTION_MODEL;

  for (let index = 0; index < transcriptWindows.length; index += 1) {
    const outcome = await runWithAvailableModel(
      [EXTRACTION_MODEL, ...candidateChatModels()],
      (model) => ({
        prompt: extractionPrompt(
          transcriptWindows[index],
          buildMetadataHeader(input, `${index + 1} of ${transcriptWindows.length}`),
        ),
        systemPrompt: extractionSystemPrompt(model),
      }),
      extractionResultSchema,
    );
    selectedModel = outcome.model;
    partials.push(outcome.result);
  }

  const reduced = await runWithAvailableModel(
    [EXTRACTION_MODEL, ...candidateChatModels()],
    (model) => ({
      prompt: reductionPrompt(partials),
      systemPrompt: extractionSystemPrompt(model),
    }),
    extractionResultSchema,
  );

  return {
    result: reduced.result,
    model: reduced.model || selectedModel,
  };
}

export async function runSynthesis(
  input: ExtractionInput,
  extraction: ExtractionResult,
  extractionModel: string,
  includeEmailDraft: boolean,
  relatedMeetings: SynthesisContextMeeting[] = [],
): Promise<ModelResult<SynthesisResult>> {
  return runWithAvailableModel(
    candidateSynthesisModels(input),
    (model) => ({
      prompt: synthesisPrompt(input, extraction, extractionModel, includeEmailDraft, relatedMeetings),
      systemPrompt: synthesisSystemPrompt(model),
    }),
    synthesisResultSchema,
  );
}

export function buildArtifactFromResults(
  input: ExtractionInput,
  extraction: ExtractionResult,
  extractionModel: string,
  synthesis: SynthesisResult,
  synthesisModel: string,
  cacheHit: boolean,
  relatedMeetings: SynthesisContextMeeting[] = [],
): ArtifactBundle {
  return buildArtifactBundle(input, extraction, extractionModel, synthesis, synthesisModel, cacheHit, relatedMeetings);
}

export async function extractMeetingArtifacts(input: ExtractionInput, cacheHit = false): Promise<ArtifactBundle> {
  const normalizedInput = {
    ...input,
    transcriptText: normalizeTranscriptText(input.transcriptText),
  };
  const extraction = await runExtraction(normalizedInput);
  const synthesis = await runSynthesis(normalizedInput, extraction.result, extraction.model, false, []);

  return buildArtifactBundle(
    normalizedInput,
    extraction.result,
    extraction.model,
    synthesis.result,
    synthesis.model,
    cacheHit,
    [],
  );
}

export async function generateMeetingEmailDraft(
  input: ExtractionInput,
  bundle: ArtifactBundle,
): Promise<{ emailDraft: EmailDraft; synthesisModel: string; synthesisTokenEstimate: number; costEstimate: number }> {
  if (bundle.emailDraft) {
    return {
      emailDraft: bundle.emailDraft,
      synthesisModel: bundle.synthesisModel,
      synthesisTokenEstimate: bundle.synthesisTokenEstimate,
      costEstimate: bundle.costEstimate,
    };
  }

  const extraction: ExtractionResult = {
    summary_short: bundle.summaryShort,
    section_summaries: bundle.sectionSummaries.map((item) => ({
      index: item.index,
      heading: item.heading,
      summary: item.summary,
    })),
    highlights: bundle.highlights.map((item) => ({
      text: item.text,
      label: item.label,
    })),
    decisions: bundle.decisions.map((item) => ({
      text: item.text,
      confidence: item.confidence,
    })),
    action_items: bundle.actionItems.map((item) => ({
      description: item.description,
      assignee: item.assignee,
      due_date: item.dueDate,
      confidence: item.confidence,
    })),
    risks: bundle.risks.map((item) => ({
      text: item.text,
      confidence: item.confidence,
    })),
    follow_ups: bundle.followUps.map((item) => ({
      text: item.text,
      confidence: item.confidence,
    })),
    meta: {
      model: bundle.extractionModel,
      prompt_version: EXTRACTION_PROMPT_VERSION,
    },
  };

  const synthesis = await runSynthesis(
    input,
    extraction,
    bundle.extractionModel,
    true,
    buildSynthesisContextMeetings(bundle.relatedMeetings ?? []),
  );
  const emailDraft = synthesis.result.email_draft;
  if (!emailDraft) {
    throw new Error('AI synthesis did not return an email draft');
  }

  const synthesisTokenEstimate =
    approximateTokenCount(JSON.stringify(extraction)) +
    approximateTokenCount(emailDraft.subject + emailDraft.body);
  const costEstimate = estimateCost(synthesis.model, synthesisTokenEstimate);

  return {
    emailDraft: {
      subject: emailDraft.subject.trim(),
      body: emailDraft.body.trim(),
    },
    synthesisModel: synthesis.model,
    synthesisTokenEstimate,
    costEstimate,
  };
}
