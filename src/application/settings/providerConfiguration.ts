/**
 * @file providerConfiguration
 * @description The dependencies and shared validation of the model-service use
 * cases. A provider is an endpoint plus a model name; its credential lives in
 * the secure store and the database row only names that reference.
 *
 * Responsibilities:
 * - Declare the ports and ambient sources the provider use cases receive
 * - Validate the endpoint, name and model name at the trust boundary
 * - Expose the derived status the interface renders for a provider
 *
 * Constraints:
 * - Only ports and Clock/IdGenerator appear in the dependency record: the use
 *   cases cannot construct an adapter or reach the network themselves.
 * - A key goes only to the SecretStore on save or to the injected adapter
 *   factory on a probe. It must never appear in row fields or diagnostics.
 */

import { DomainError } from '../../domain/shared/DomainError'
import type { Clock } from '../../domain/shared/Clock'
import type { IdGenerator } from '../../domain/shared/IdGenerator'
import type { SecretStore } from '../../domain/generation/ports/SecretStore'
import { isLocalProviderEndpoint, isProviderEndpointAllowed, isProviderKind } from '../../domain/settings/ProviderConfig'
import type { ProviderConfig, ProviderKind } from '../../domain/settings/ProviderConfig'
import type { AppSettingsRepository } from '../../domain/settings/ports/AppSettingsRepository'
import type { ProviderConfigRepository } from '../../domain/settings/ports/ProviderConfigRepository'

/** Longest accepted display name of a provider, in code points. */
export const PROVIDER_NAME_MAX_LENGTH = 40

/** Longest accepted model name, in code points. */
export const PROVIDER_MODEL_ID_MAX_LENGTH = 120

/** Longest accepted endpoint, in code points. */
export const PROVIDER_BASE_URL_MAX_LENGTH = 500

/** The whole connection test must settle inside this budget. */
export const PROVIDER_CONNECTION_TIMEOUT_MS = 20_000

/** Output ceiling of the probe request; the test verifies reachability, not quality. */
export const PROVIDER_PROBE_MAX_OUTPUT_TOKENS = 8

/** The form and the model picker must agree on whether a credential is required. */
export function canUseProvider(entry: ProviderListItem): boolean {
  return entry.hasCredential || isLocalProviderEndpoint(entry.config.baseUrl)
}

export interface ProviderConfigurationDeps {
  readonly providers: ProviderConfigRepository
  readonly settings: AppSettingsRepository
  readonly secrets: SecretStore
  readonly clock: Clock
  readonly ids: IdGenerator
}

/** One row of the provider list the interface shows. */
export interface ProviderListItem {
  readonly config: ProviderConfig
  /** True when the secure store holds a credential for this provider. */
  readonly hasCredential: boolean
  /**
   * Whether this service accepts image parts: the saved override when it has
   * one, otherwise the model-name heuristic the adapter factory also uses. The
   * composer reads it to warn before an image is sent, not to infer it again.
   */
  readonly supportsImages: boolean
}

export interface ListProvidersOutput {
  readonly providers: readonly ProviderListItem[]
  readonly activeProviderId: string | null
}

/**
 * The saved configuration: the row plus the two facts the interface needs to
 * label it — whether a credential is stored and whether it serves requests.
 */
export interface SavedProvider {
  readonly config: ProviderConfig
  readonly hasCredential: boolean
}

function invalidSettings(message: string): DomainError {
  return new DomainError('invalidSettings', message, {
    entity: 'providerConfig',
    id: '',
    blockers: [],
  })
}

function fieldTooLong(field: string, maximum: number): DomainError {
  return new DomainError('fieldTooLong', `${field}不能超过 ${maximum.toString()} 个字符。`, {
    entity: 'providerConfig',
    id: field,
    blockers: [field],
  })
}

function codePointLength(text: string): number {
  return [...text].length
}

/** Validates the display name and returns it without surrounding whitespace. */
export function normaliseProviderName(raw: string): string {
  const name = raw.trim()
  if (name === '') {
    throw new DomainError('blankRequiredField', '模型服务名称不能为空。', {
      entity: 'providerConfig',
      id: 'name',
      blockers: ['name'],
    })
  }
  if (codePointLength(name) > PROVIDER_NAME_MAX_LENGTH) {
    throw fieldTooLong('模型服务名称', PROVIDER_NAME_MAX_LENGTH)
  }
  return name
}

/** Validates the model name and returns it without surrounding whitespace. */
export function normaliseModelId(raw: string): string {
  const modelId = raw.trim()
  if (modelId === '') {
    throw new DomainError('blankRequiredField', '模型名称不能为空。', {
      entity: 'providerConfig',
      id: 'modelId',
      blockers: ['modelId'],
    })
  }
  if (codePointLength(modelId) > PROVIDER_MODEL_ID_MAX_LENGTH) {
    throw fieldTooLong('模型名称', PROVIDER_MODEL_ID_MAX_LENGTH)
  }
  return modelId
}

/**
 * Validates the endpoint. An API address either travels encrypted or names the
 * machine the window runs on; anything else could leak the credential in
 * cleartext, and an address carrying its own credentials would duplicate the
 * one stored in the secure store.
 */
export function normaliseBaseUrl(raw: string, kind: ProviderKind = 'openai-compatible'): string {
  const baseUrl = raw.trim()
  if (baseUrl === '') {
    throw new DomainError('blankRequiredField', 'API 地址不能为空。', {
      entity: 'providerConfig',
      id: 'baseUrl',
      blockers: ['baseUrl'],
    })
  }
  if (codePointLength(baseUrl) > PROVIDER_BASE_URL_MAX_LENGTH) {
    throw fieldTooLong('API 地址', PROVIDER_BASE_URL_MAX_LENGTH)
  }
  const root = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl
  if (!isProviderEndpointAllowed(kind, root)) {
    throw invalidSettings('请选择预设服务地址，或使用本机端口 11434、1234、8080 的 /v1 地址。')
  }
  return root
}

export function requireProviderKind(value: unknown): ProviderKind {
  if (!isProviderKind(value)) {
    throw invalidSettings('模型服务类型不是本版本支持的取值。')
  }
  return value
}

export function providerNotFound(id: string): DomainError {
  return new DomainError('providerNotFound', '找不到这个模型服务配置。', {
    entity: 'providerConfig',
    id,
    blockers: [id],
  })
}

export function providerNotConfigured(id: string): DomainError {
  return new DomainError('providerNotConfigured', '这个模型服务还没有保存 API Key。', {
    entity: 'providerConfig',
    id,
    blockers: [id],
  })
}

/** The credential value a saved row names, or null when none is stored yet. */
export async function readProviderCredential(
  deps: Pick<ProviderConfigurationDeps, 'secrets'>,
  config: ProviderConfig,
): Promise<string | null> {
  const secret = await deps.secrets.load(config.secretRef)
  return secret === null || secret === '' ? null : secret
}
