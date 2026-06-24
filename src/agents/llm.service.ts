// agents/llm.service.ts
// Provider-agnostic LLM abstraction.
// Routes to OpenAI, Anthropic, or any OpenAI-compatible endpoint based on ModelConfig.

import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { ModelConfig } from './config';
import { currentAbortSignal, emitAgentEvent, throwIfAborted } from './orchestration-events';

export interface LLMCall {
  systemPrompt: string;
  userMessage: string;
  config: ModelConfig;
  /** Cancels the request. Falls back to the active pipeline abort signal when omitted. */
  signal?: AbortSignal;
}

/**
 * Returns the appropriate API key for a provider.
 * Checks per-model override first, then environment variable.
 */
function resolveApiKey(config: ModelConfig): string | undefined {
  if (config.options?.apiKey) return config.options.apiKey;

  switch (config.provider) {
    case 'openai':
      return process.env.OPENAI_API_KEY;
    case 'anthropic':
      return process.env.ANTHROPIC_API_KEY;
    case 'custom':
      return process.env.CUSTOM_API_KEY;
    case 'opencode':
      return process.env.OPENCODE_API_KEY;
  }
}

/**
 * Returns true if the provider has a usable API key configured.
 */
export function isLLMAvailable(config: ModelConfig): boolean {
  const key = resolveApiKey(config);
  return !!key && key.length > 0;
}

/**
 * Call an LLM with the given system prompt and user message.
 * Falls back to throwing if no API key is configured — callers should
 * check isLLMAvailable() first and use deterministic logic as fallback.
 */
export async function callLLM({ systemPrompt, userMessage, config, signal }: LLMCall): Promise<string> {
  const apiKey = resolveApiKey(config);
  if (!apiKey) {
    throw new Error(`No API key configured for provider '${config.provider}'. Set the appropriate env var.`);
  }

  const abortSignal = signal ?? currentAbortSignal();
  throwIfAborted();

  emitAgentEvent({ type: 'model_start', model: `${config.provider}/${config.model}` });
  try { switch (config.provider) {
    case 'openai':
      return callOpenAI(apiKey, config.model, systemPrompt, userMessage, config.options, abortSignal);
    case 'anthropic':
      return callAnthropic(apiKey, config.model, systemPrompt, userMessage, config.options, abortSignal);
    case 'custom':
      return callOpenAICompatible(
        apiKey,
        config.options?.baseURL || '',
        config.model,
        systemPrompt,
        userMessage,
        config.options,
        abortSignal,
      );
    case 'opencode':
      return callOpenAICompatibleStream(
        apiKey,
        config.options?.baseURL ?? process.env.OPENCODE_BASE_URL ?? 'https://opencode.ai/zen/v1',
        config.model,
        systemPrompt,
        userMessage,
        config.options,
        abortSignal,
      );
  }} catch (error) {
    emitAgentEvent({ type: 'fallback', content: error instanceof Error ? error.message : 'Model request failed' });
    throw error;
  }
}

async function callOpenAICompatibleStream(
  apiKey: string,
  baseURL: string,
  model: string,
  systemPrompt: string,
  userMessage: string,
  options?: ModelConfig['options'],
  signal?: AbortSignal,
): Promise<string> {
  const client = new OpenAI({ apiKey, baseURL });
  const stream = await client.chat.completions.create({
    model,
    temperature: options?.temperature ?? 0,
    max_tokens: options?.maxTokens,
    stream: true,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
  }, { signal });
  let result = '';
  for await (const chunk of stream) {
    const token = chunk.choices[0]?.delta?.content ?? '';
    if (token) {
      result += token;
      emitAgentEvent({ type: 'token', content: token });
    }
  }
  if (!result.trim()) throw new Error('OpenCode returned an empty token stream. Check the API base URL and model ID.');
  return result;
}

async function callOpenAI(
  apiKey: string,
  model: string,
  systemPrompt: string,
  userMessage: string,
  options?: ModelConfig['options'],
  signal?: AbortSignal,
): Promise<string> {
  const client = new OpenAI({ apiKey });
  const response = await client.chat.completions.create({
    model,
    temperature: options?.temperature ?? 0,
    max_tokens: options?.maxTokens,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
  }, { signal });
  return response.choices[0]?.message?.content ?? '';
}

async function callAnthropic(
  apiKey: string,
  model: string,
  systemPrompt: string,
  userMessage: string,
  options?: ModelConfig['options'],
  signal?: AbortSignal,
): Promise<string> {
  const client = new Anthropic({ apiKey });
  const response = await client.messages.create({
    model,
    max_tokens: options?.maxTokens ?? 4096,
    temperature: options?.temperature ?? 0,
    system: systemPrompt,
    messages: [{ role: 'user', content: userMessage }],
  }, { signal });
  // Anthropic returns content blocks; extract text
  const textBlock = response.content.find((block) => block.type === 'text');
  return textBlock && 'text' in textBlock ? textBlock.text : '';
}

async function callOpenAICompatible(
  apiKey: string,
  baseURL: string,
  model: string,
  systemPrompt: string,
  userMessage: string,
  options?: ModelConfig['options'],
  signal?: AbortSignal,
): Promise<string> {
  const client = new OpenAI({ apiKey, baseURL });
  const response = await client.chat.completions.create({
    model,
    temperature: options?.temperature ?? 0,
    max_tokens: options?.maxTokens,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
  }, { signal });
  return response.choices[0]?.message?.content ?? '';
}
