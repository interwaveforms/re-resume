/**
 * @file testProviderConnection
 * @description Probes a saved provider or a validated, unsaved draft. Only a
 * fixed ping is sent; no resume data, persistent writes or raw diagnostics are
 * involved. First content wins even if the upstream never closes the stream.
 */

import type { ModelProvider, ModelChunk } from '../../domain/generation/ports/ModelProvider'
import { readModelCallFailure } from '../../domain/generation/ports/ModelProvider'
import type { ProviderConfig } from '../../domain/settings/ProviderConfig'
import { isLocalProviderEndpoint } from '../../domain/settings/ProviderConfig'
import { DomainError } from '../../domain/shared/DomainError'
import { redactSecret } from '../generation/redactSecret'
import {
  PROVIDER_CONNECTION_TIMEOUT_MS,
  PROVIDER_PROBE_MAX_OUTPUT_TOKENS,
  normaliseBaseUrl,
  providerNotFound,
  providerNotConfigured,
  readProviderCredential,
} from './providerConfiguration'
import type { ProviderConfigurationDeps } from './providerConfiguration'
import { prepareProviderDraft } from './saveProvider'
import type { SaveProviderInput } from './saveProvider'

export interface ProviderConnectionTestResult {
  readonly ok: boolean
  readonly latencyMs: number
  readonly detail?: string
}

export type ProviderFactory = (config: ProviderConfig, apiKey: string) => ModelProvider

export interface TestProviderConnectionDeps extends ProviderConfigurationDeps {
  readonly createProvider: ProviderFactory
}

export type TestProviderConnectionInput =
  | { readonly id: string }
  | { readonly draft: SaveProviderInput }

async function probeTarget(deps: ProviderConfigurationDeps, input: TestProviderConnectionInput) {
  if ('draft' in input) {
    const { config, apiKey, previousKey } = await prepareProviderDraft(deps, input.draft, true)
    return { config, apiKey: apiKey || previousKey || '' }
  }
  const config = await deps.providers.findById(input.id)
  if (config === null) throw providerNotFound(input.id)
  normaliseBaseUrl(config.baseUrl, config.kind)
  const apiKey = await readProviderCredential(deps, config)
  if (!apiKey && !isLocalProviderEndpoint(config.baseUrl)) throw providerNotConfigured(input.id)
  return { config, apiKey: apiKey ?? '' }
}

async function receivedContent(iterator: AsyncIterator<ModelChunk>): Promise<boolean> {
  for (;;) {
    const next = await iterator.next()
    if (next.done) return false
    if (next.value.type === 'text' && next.value.textDelta.trim() !== '') return true
  }
}

export async function testProviderConnection(
  deps: TestProviderConnectionDeps,
  input: TestProviderConnectionInput,
): Promise<ProviderConnectionTestResult> {
  const { config, apiKey } = await probeTarget(deps, input)
  const controller = new AbortController()
  const startedAt = Date.parse(deps.clock.now())
  const elapsed = () => Math.max(0, Date.parse(deps.clock.now()) - startedAt)
  let timer: ReturnType<typeof setTimeout> | undefined
  let iterator: AsyncIterator<ModelChunk> | undefined
  try {
    const provider = deps.createProvider(config, apiKey)
    iterator = provider.stream({
      system: null,
      messages: [{ role: 'user', parts: [{ kind: 'text', text: 'Reply only: OK' }] }],
      maxOutputTokens: PROVIDER_PROBE_MAX_OUTPUT_TOKENS,
    }, [], controller.signal)[Symbol.asyncIterator]()
    const content = await Promise.race([
      receivedContent(iterator),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Probe deadline exceeded'))
          controller.abort()
        }, PROVIDER_CONNECTION_TIMEOUT_MS)
      }),
    ])
    return content
      ? { ok: true, latencyMs: elapsed() }
      : { ok: false, latencyMs: elapsed(), detail: '未收到文本，请检查模型是否支持流式对话。' }
  } catch (failure) {
    if (controller.signal.aborted) {
      return { ok: false, latencyMs: elapsed(), detail: '连接超时，请检查网络或本机模型加载状态。' }
    }
    const classified = readModelCallFailure(failure)
    if (classified === null) {
      throw new DomainError('modelCallFailed', '连接测试失败，请检查模型与网络设置。')
    }
    return { ok: false, latencyMs: elapsed(), detail: redactSecret(classified.detail, [apiKey]) }
  } finally {
    clearTimeout(timer)
    controller.abort()
    // An async iterator may queue return() behind a blocked next(). Never extend the deadline.
    if (iterator?.return) void iterator.return().catch(() => controller.abort())
  }
}
