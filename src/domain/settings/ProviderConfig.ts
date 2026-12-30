/**
 * @file ProviderConfig
 * @description One model service the assistant can talk through. The row holds
 * the endpoint and the model name; the credential itself lives in the system
 * secure store, referenced by `secretRef`.
 *
 * Constraints:
 * - This type is persisted as columns, not as an envelope: the provider list is
 *   queried individually (active provider, by id), so each field gets a column.
 * - The secret reference is not a secret; it names the record inside the
 *   secure store and never contains the key material.
 */

import type { DateTime } from '../shared/DateTime'

export const PROVIDER_KINDS = ['openai-compatible', 'anthropic'] as const

export type ProviderKind = (typeof PROVIDER_KINDS)[number]

/** The native HTTP scope grants only the matching chat routes, not whole origins. */
export const PROVIDER_PRESETS = [
  { name: 'DeepSeek', kind: 'openai-compatible', baseUrl: 'https://api.deepseek.com', modelId: 'deepseek-flash' },
  { name: '通义千问（北京）', kind: 'openai-compatible', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', modelId: 'qwen-plus' },
  { name: 'OpenAI', kind: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-4.1-mini' },
  { name: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', modelId: 'claude-sonnet-4-6' },
  { name: 'Ollama（本机）', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', modelId: 'qwen3:8b' },
] as const satisfies readonly Pick<ProviderConfig, 'kind' | 'name' | 'baseUrl' | 'modelId'>[]

const LOCAL_BASE_URL = /^http:\/\/(?:127\.0\.0\.1|localhost):(?:11434|1234|8080)\/v1\/?$/u

export function isLocalProviderEndpoint(baseUrl: string): boolean {
  return LOCAL_BASE_URL.test(baseUrl)
}

/** A local OpenAI-compatible server is the only permitted custom destination. */
export function isProviderEndpointAllowed(kind: ProviderKind, baseUrl: string): boolean {
  return (kind === 'openai-compatible' && isLocalProviderEndpoint(baseUrl)) ||
    PROVIDER_PRESETS.some((preset) => preset.kind === kind && preset.baseUrl === baseUrl)
}

export interface ProviderConfig {
  readonly id: string
  readonly name: string
  readonly kind: ProviderKind
  readonly baseUrl: string
  readonly modelId: string
  /** Opaque reference, never the underlying credential. */
  readonly secretRef: string
  /** null = infer from the kind and the model name. */
  readonly supportsImages: boolean | null
  readonly isActive: boolean
  readonly createdAt: DateTime
  readonly updatedAt: DateTime
}

export function isProviderKind(value: unknown): value is ProviderKind {
  return typeof value === 'string' && (PROVIDER_KINDS as readonly string[]).includes(value)
}

/**
 * Model-name prefixes of OpenAI-compatible models without image input. Used
 * only when the provider row leaves `supportsImages` null, which is the
 * "let the model name decide" setting in the form.
 */
const TEXT_ONLY_MODEL_PATTERN = /^(gpt-3\.5|text-|o1-mini|deepseek-(chat|reasoner|v4-pro)|qwen-(plus|turbo)|qwen3:)/i

/**
 * Whether a configured provider accepts image parts: the row's explicit answer,
 * or the model-name heuristic when it has none. Anthropic's message models all
 * accept images; the older OpenAI text models do not. The adapter factory and
 * the model-service list both read this one rule.
 */
export function resolveImageSupport(
  config: Pick<ProviderConfig, 'kind' | 'modelId' | 'supportsImages'>,
): boolean {
  if (config.supportsImages !== null) return config.supportsImages
  if (config.kind === 'anthropic') return true
  return !TEXT_ONLY_MODEL_PATTERN.test(config.modelId)
}

export type ProviderKeyStorage = 'session' | 'protected'

/** Untagged references still address the original Stronghold snapshot. */
export function providerSecretRef(providerId: string, storage?: ProviderKeyStorage): string {
  return `${storage === undefined ? '' : `${storage}:`}provider:${providerId}`
}

export function providerKeyStorage(ref: string): ProviderKeyStorage | undefined {
  if (ref.startsWith('session:provider:')) return 'session'
  if (ref.startsWith('protected:provider:')) return 'protected'
  return undefined
}
