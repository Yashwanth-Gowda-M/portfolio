import test from 'node:test';
import assert from 'node:assert/strict';
import { ThinkingLevel, Type } from '@google/genai';
import { AiServiceError, generateGroundedContentWithFallback, parseGeminiError } from '../server/ai.js';

const RAW_503_ERROR =
  '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}';

test('parseGeminiError unwraps raw 503 JSON error into friendly retryable message', () => {
  const parsed = parseGeminiError(new Error(RAW_503_ERROR));
  assert.equal(parsed.httpStatus, 503);
  assert.equal(parsed.apiStatus, 'UNAVAILABLE');
  assert.equal(parsed.retryable, true);
  assert.ok(!parsed.userMessage.startsWith('{'));
  assert.match(parsed.userMessage, /high demand/i);
});

test('generateGroundedContentWithFallback passes ThinkingLevel.LOW and quickly falls back from overloaded primary model to gemini-3.1-flash-lite', async () => {
  const attemptedModels: string[] = [];
  let capturedThinkingLevel: ThinkingLevel | undefined;

  const result = await generateGroundedContentWithFallback({
    invokeModel: async ({ model, config }) => {
      attemptedModels.push(model);
      capturedThinkingLevel = config.thinkingConfig.thinkingLevel;
      if (model === 'gemini-4-hydrogen') {
        throw new Error(RAW_503_ERROR);
      }
      return {
        text: JSON.stringify({
          inKnowledgeBase: true,
          answer: 'Yashwanth has 3.8 years of experience.',
          matchedEntryIds: ['kb-1'],
          reason: 'Matched KB entry',
        }),
      };
    },
    models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
    contents: 'Total experience?',
    systemInstruction: 'Strict KB',
    responseSchema: { type: Type.OBJECT, properties: { answer: { type: Type.STRING } } },
    baseDelayMs: 0,
  });

  assert.equal(capturedThinkingLevel, ThinkingLevel.LOW);
  assert.deepEqual(attemptedModels, ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
  const parsed = JSON.parse(result);
  assert.equal(parsed.inKnowledgeBase, true);
});

test('generateGroundedContentWithFallback fails over quickly when primary model times out', async () => {
  const attemptedModels: string[] = [];
  const result = await generateGroundedContentWithFallback({
    invokeModel: async ({ model }) => {
      attemptedModels.push(model);
      if (model === 'gemini-4-hydrogen') {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return { text: '{}' };
      }
      return {
        text: JSON.stringify({
          inKnowledgeBase: true,
          answer: 'Fast fallback reply.',
          matchedEntryIds: ['kb-2'],
          reason: 'Fallback responded rapidly',
        }),
      };
    },
    models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
    contents: 'Certifications?',
    systemInstruction: 'Strict KB',
    responseSchema: { type: Type.OBJECT, properties: { answer: { type: Type.STRING } } },
    baseDelayMs: 0,
    attemptTimeoutMs: 25,
  });

  assert.deepEqual(attemptedModels, ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
  assert.equal(JSON.parse(result).answer, 'Fast fallback reply.');
});

test('generateGroundedContentWithFallback surfaces clean AiServiceError if all models return 503', async () => {
  await assert.rejects(
    () =>
      generateGroundedContentWithFallback({
        invokeModel: async () => {
          throw new Error(RAW_503_ERROR);
        },
        models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
        contents: 'Skills?',
        systemInstruction: 'Strict KB',
        responseSchema: { type: Type.OBJECT, properties: { answer: { type: Type.STRING } } },
        baseDelayMs: 0,
      }),
    (err: unknown) => {
      assert.ok(err instanceof AiServiceError);
      assert.equal(err.statusCode, 503);
      assert.ok(!err.message.startsWith('{'));
      return true;
    }
  );
});

test('generateGroundedContentWithFallback does not retry non-retryable auth/key errors', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      generateGroundedContentWithFallback({
        invokeModel: async () => {
          calls += 1;
          throw new Error('{"error":{"code":403,"message":"API_KEY_INVALID","status":"PERMISSION_DENIED"}}');
        },
        models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
        contents: 'Skills?',
        systemInstruction: 'Strict KB',
        responseSchema: { type: Type.OBJECT, properties: { answer: { type: Type.STRING } } },
        baseDelayMs: 0,
      }),
    (err: unknown) => err instanceof AiServiceError && err.statusCode === 403
  );
  assert.equal(calls, 1);
});
