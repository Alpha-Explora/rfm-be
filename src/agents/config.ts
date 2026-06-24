// agents/config.ts
// Central model registry — assign any model from any provider to each agent.
// Edit this file to swap models. No agent code changes needed.

/**
 * Supported provider types.
 * - openai       → OpenAI API
 * - anthropic    → Anthropic API
 * - custom       → Any OpenAI-compatible endpoint (Ollama, vLLM, Groq, Together, Azure, etc.)
 */
export type ModelProvider = 'openai' | 'anthropic' | 'custom' | 'opencode';

export interface ModelConfig {
  provider: ModelProvider;
  model: string;
  options?: {
    temperature?: number;
    maxTokens?: number;
    /** Provider API base URL. OpenCode defaults to its hosted Zen API. */
    baseURL?: string;
    /** Per-model API key override. Falls back to env var if unset. */
    apiKey?: string;
  };
}

/**
 * Assign a model to each agent in the pipeline.
 *
 * To change an agent's model, just swap the entry below.
 * To add a new provider, add it to ModelProvider and handle it in llm.service.ts.
 */
export const AGENT_MODELS: Record<string, ModelConfig> = {
  director: {
    provider: 'opencode',
    model: 'deepseek-v4-flash-free',
    options: { temperature: 0.3 },
  },
  ingest: {
    provider: 'opencode',
    model: 'deepseek-v4-flash-free',
    options: { temperature: 0.1 },
  },
  analytics: {
    provider: 'opencode',
    model: 'deepseek-v4-flash-free',
    options: { temperature: 0 },
  },
  risk: {
    provider: 'opencode',
    model: 'deepseek-v4-flash-free',
    options: { temperature: 0 },
  },
  reporting: {
    provider: 'opencode',
    model: 'deepseek-v4-flash-free',
    options: { temperature: 0.2 },
  },
};

/**
 * Example alternative configurations (commented out):
 *
 *  // Use Anthropic for everything:
 *  director:  { provider: 'anthropic', model: 'claude-sonnet-4-20250514' },
 *
 *  // Use a local Ollama model:
 *  analytics: {
 *    provider: 'custom',
 *    model: 'llama3.1-70b',
 *    options: { baseURL: 'http://localhost:11434/v1', temperature: 0 }
 *  },
 *
 *  // Use Groq for fast inference:
 *  risk: {
 *    provider: 'custom',
 *    model: 'llama-3.3-70b-versatile',
 *    options: { baseURL: 'https://api.groq.com/openai/v1' }
 *  },
 *
 *  // Use Azure OpenAI:
 *  ingest: {
 *    provider: 'custom',
 *    model: 'gpt-4o',
 *    options: { baseURL: 'https://your-resource.openai.azure.com/openai/deployments/gpt-4o' }
 *  },
 */
