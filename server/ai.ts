import { GoogleGenAI, Type } from '@google/genai';
import { config } from './config.js';
import { getSupabaseAdmin } from './supabase.js';

export interface GroundedAiResult {
  inKnowledgeBase: boolean;
  answer: string;
  matchedEntryIds: string[];
  reason: string;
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

export async function generateGroundedResponse(params: {
  question: string;
  history: Array<{ sender_type: string; content: string }>;
}): Promise<GroundedAiResult> {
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

  const activeEntries = kbEntries || [];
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

  const customInstructions = instrRow?.system_instructions?.trim() || '';

  const recentHistory = params.history
    .slice(-8)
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
  const response = await ai.models.generateContent({
    model: config.llmModel,
    contents: prompt,
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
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
      },
    },
  });

  const rawText = (response.text || '').trim();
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
