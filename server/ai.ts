import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { config } from './config.js';
import { getSupabaseAdmin } from './supabase.js';

export interface GroundedAiResult {
  inKnowledgeBase: boolean;
  answer: string;
  matchedEntryIds: string[];
  reason: string;
}

export interface AiContextSnapshot {
  activeEntries: Array<{
    id: string;
    category: string;
    title: string;
    content: string;
    keywords?: string[] | null;
  }>;
  customInstructions: string;
}

const AI_CONTEXT_CACHE_TTL_MS = 30_000;
let cachedAiContext: { data: AiContextSnapshot; expiresAt: number } | null = null;

export function invalidateAiContextCache() {
  cachedAiContext = null;
}

export async function loadAiContext(): Promise<AiContextSnapshot> {
  if (cachedAiContext && Date.now() < cachedAiContext.expiresAt) {
    return cachedAiContext.data;
  }

  const supabase = getSupabaseAdmin();
  const [{ data: kbEntries, error: kbError }, { data: instrRow }] = await Promise.all([
    supabase
      .from('ai_knowledge_base')
      .select('id, category, title, content, keywords')
      .eq('is_active', true)
      .order('sort_order', { ascending: true }),
    supabase
      .from('ai_instructions')
      .select('system_instructions')
      .eq('instruction_key', 'default')
      .eq('is_active', true)
      .maybeSingle(),
  ]);

  if (kbError) {
    throw new Error(`Failed to load knowledge base: ${kbError.message}`);
  }

  const snapshot: AiContextSnapshot = {
    activeEntries: kbEntries || [],
    customInstructions: instrRow?.system_instructions?.trim() || '',
  };
  cachedAiContext = {
    data: snapshot,
    expiresAt: Date.now() + AI_CONTEXT_CACHE_TTL_MS,
  };
  return snapshot;
}

let aiClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  if (!config.geminiApiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey: config.geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiClient;
}

export class AiServiceError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = 'AiServiceError';
    this.statusCode = statusCode;
  }
}

export interface ParsedGeminiError {
  httpStatus: number;
  apiStatus?: string;
  retryable: boolean;
  userMessage: string;
}

export function parseGeminiError(err: unknown): ParsedGeminiError {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown AI error');
  let code =
    typeof (err as { status?: unknown })?.status === 'number'
      ? Number((err as { status: number }).status)
      : 503;
  let apiStatus: string | undefined;
  let innerMessage = raw;

  // @google/genai often passes raw JSON in Error.message
  const jsonStart = raw.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed?.error) {
        if (typeof parsed.error.code === 'number') code = parsed.error.code;
        if (typeof parsed.error.status === 'string') apiStatus = parsed.error.status;
        if (typeof parsed.error.message === 'string') innerMessage = parsed.error.message;
      }
    } catch {
      // keep raw text fallback
    }
  }

  const lower = `${innerMessage} ${apiStatus || ''}`.toLowerCase();
  const isOverloaded =
    code === 503 ||
    apiStatus === 'UNAVAILABLE' ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('unavailable');
  const isRateLimited = code === 429 || apiStatus === 'RESOURCE_EXHAUSTED' || lower.includes('quota');
  const isAuthError =
    code === 400 ||
    code === 401 ||
    code === 403 ||
    apiStatus === 'PERMISSION_DENIED' ||
    lower.includes('api key') ||
    lower.includes('api_key_invalid');
  const isNetwork =
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('fetch failed') ||
    lower.includes('network') ||
    lower.includes('timed out') ||
    lower.includes('timeout');

  if (isAuthError && !lower.includes('model')) {
    return {
      httpStatus: code === 403 ? 403 : 500,
      apiStatus,
      retryable: false,
      userMessage: 'AI assistant configuration needs attention. Please try again later.',
    };
  }

  if (isRateLimited) {
    return {
      httpStatus: 429,
      apiStatus,
      retryable: true,
      userMessage: 'The AI assistant is handling too many requests right now. Please try again in a moment.',
    };
  }

  if (isOverloaded || isNetwork || code >= 500) {
    return {
      httpStatus: 503,
      apiStatus,
      retryable: true,
      userMessage: 'The AI assistant is experiencing temporary high demand. Please try sending your message again in a few seconds.',
    };
  }

  return {
    httpStatus: code >= 400 && code < 600 ? code : 503,
    apiStatus,
    retryable: false,
    userMessage: innerMessage && !innerMessage.trim().startsWith('{')
      ? innerMessage
      : 'AI service is temporarily unavailable. Please try again shortly.',
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface GenerateModelInvoker {
  (args: {
    model: string;
    contents: string;
    config: {
      systemInstruction: string;
      responseMimeType: string;
      responseSchema: unknown;
      thinkingConfig: { thinkingLevel: ThinkingLevel };
    };
  }): Promise<{ text?: string }>;
}

function withAttemptTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`AI model request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function generateGroundedContentWithFallback(params: {
  invokeModel: GenerateModelInvoker;
  models: string[];
  contents: string;
  systemInstruction: string;
  responseSchema: unknown;
  baseDelayMs?: number;
  attemptTimeoutMs?: number;
}): Promise<string> {
  const baseDelayMs = params.baseDelayMs ?? 250;
  const attemptTimeoutMs = params.attemptTimeoutMs ?? 5500;
  let lastParsed: ParsedGeminiError | null = null;

  for (let mIdx = 0; mIdx < params.models.length; mIdx++) {
    const model = params.models[mIdx];
    const maxAttempts = mIdx === 0 ? 1 : 2;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await withAttemptTimeout(
          params.invokeModel({
            model,
            contents: params.contents,
            config: {
              systemInstruction: params.systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: params.responseSchema,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          }),
          attemptTimeoutMs
        );
        return (response.text || '').trim();
      } catch (err) {
        const parsed = parseGeminiError(err);
        lastParsed = parsed;

        if (!parsed.retryable) {
          throw new AiServiceError(parsed.userMessage, parsed.httpStatus);
        }

        if (attempt < maxAttempts && baseDelayMs > 0) {
          const jitter = Math.floor(Math.random() * 120);
          await sleep(baseDelayMs * attempt + jitter);
        }
      }
    }
  }

  throw new AiServiceError(
    lastParsed?.userMessage || 'The AI assistant is experiencing temporary high demand. Please try again in a few seconds.',
    lastParsed?.httpStatus || 503
  );
}

export async function generateGroundedResponse(params: {
  question: string;
  history: Array<{ sender_type: string; content: string }>;
  context?: AiContextSnapshot;
}): Promise<GroundedAiResult> {
  const { activeEntries, customInstructions } = params.context ?? (await loadAiContext());
  if (activeEntries.length === 0) {
    return {
      inKnowledgeBase: false,
      answer: '',
      matchedEntryIds: [],
      reason: 'Knowledge base has no active entries.',
    };
  }

  const kbContext = activeEntries
    .map(
      (entry) =>
        `[KB_ID: ${entry.id}] [Category: ${entry.category}] [Topic: ${entry.title}]${
          entry.keywords?.length ? ` [Keywords: ${entry.keywords.join(', ')}]` : ''
        }\n${entry.content}`
    )
    .join('\n\n---\n\n');

  const recentHistory = params.history
    .slice(-6)
    .map((m) => `${m.sender_type}: ${m.content}`)
    .join('\n');

  const systemInstruction = [
    "You are Yashwanth Gowda M's strict, knowledge-base-grounded portfolio AI assistant.",
    'CRITICAL RULES:',
    '1. You MUST answer ONLY using facts explicitly stated in the ACTIVE KNOWLEDGE BASE provided below.',
    '2. NEVER guess, infer unstated facts, assume, extrapolate, or fabricate ANY detail about Yashwanth (such as salary expectations, notice period, unlisted projects, personal opinions, availability dates, or unmentioned technologies) unless it is explicitly present in the ACTIVE KNOWLEDGE BASE.',
    '3. If the visitor asks a simple greeting (e.g., "hi", "hello") without asking an ungrounded factual question, you may greet them politely and explain what topics are in the Knowledge Base.',
    '4. If ANY part of the visitor question cannot be directly and accurately answered from the ACTIVE KNOWLEDGE BASE entries below, you MUST set inKnowledgeBase=false, answer="", and explain briefly in reason why it is outside the KB.',
    '5. When inKnowledgeBase=true, provide a clear, concise, professional answer grounded strictly in the matched KB entries, and list their KB_IDs in matchedEntryIds.',
    customInstructions ? `\nCUSTOM ADMIN INSTRUCTIONS:\n${customInstructions}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const prompt = [
    'ACTIVE KNOWLEDGE BASE:',
    kbContext,
    recentHistory ? `\nRECENT CONVERSATION:\n${recentHistory}` : '',
    `\nVISITOR QUESTION:\n${params.question}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const ai = getAiClient();
  const models = Array.from(new Set([config.llmModel, config.llmFallbackModel].filter(Boolean)));
  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      inKnowledgeBase: {
        type: Type.BOOLEAN,
        description: 'True ONLY if the question is completely supported by the Active Knowledge Base.',
      },
      answer: {
        type: Type.STRING,
        description: 'Grounded answer using only Active Knowledge Base facts. Empty string if inKnowledgeBase is false.',
      },
      matchedEntryIds: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'IDs of Knowledge Base entries used to answer.',
      },
      reason: {
        type: Type.STRING,
        description: 'Short explanation of grounding decision.',
      },
    },
    required: ['inKnowledgeBase', 'answer', 'matchedEntryIds', 'reason'],
  };

  const rawText = await generateGroundedContentWithFallback({
    invokeModel: (args) =>
      ai.models.generateContent({
        model: args.model,
        contents: args.contents,
        config: args.config,
      }),
    models,
    contents: prompt,
    systemInstruction,
    responseSchema,
  });

  if (!rawText) {
    return {
      inKnowledgeBase: false,
      answer: '',
      matchedEntryIds: [],
      reason: 'Empty model response.',
    };
  }

  const parsed = JSON.parse(rawText) as Partial<GroundedAiResult>;
  const inKnowledgeBase = Boolean(parsed.inKnowledgeBase && parsed.answer && parsed.answer.trim().length > 0);
  return {
    inKnowledgeBase,
    answer: inKnowledgeBase ? String(parsed.answer).trim() : '',
    matchedEntryIds: Array.isArray(parsed.matchedEntryIds) ? parsed.matchedEntryIds.map(String) : [],
    reason: String(parsed.reason || ''),
  };
}
