/**
 * @file saveProvider
 * @description Validates provider drafts for both a non-persistent probe and a
 * save. A saved credential is never reused for a different endpoint. Activation
 * is explicit after the first row; only the credential reference reaches SQL.
 */

import { isLocalProviderEndpoint, providerSecretRef } from '../../domain/settings/ProviderConfig'
import type { ProviderConfig, ProviderKeyStorage } from '../../domain/settings/ProviderConfig'
import { DomainError } from '../../domain/shared/DomainError'
import { setActiveProvider } from './setActiveProvider'
import {
  normaliseBaseUrl,
  normaliseModelId,
  normaliseProviderName,
  providerNotConfigured,
  providerNotFound,
  readProviderCredential,
  requireProviderKind,
} from './providerConfiguration'
import type { ProviderConfigurationDeps, SavedProvider } from './providerConfiguration'

export interface SaveProviderInput {
  readonly id?: string | null
  readonly name: string
  readonly kind: string
  readonly baseUrl: string
  readonly modelId: string
  /** Omitted keeps the current credential; the form never reads it back. */
  readonly apiKey?: string
  readonly storage?: ProviderKeyStorage
  readonly activate?: boolean
  readonly supportsImages?: boolean | null
}

/** The probe uses an ephemeral id; only a save consumes an actual row id. */
export async function prepareProviderDraft(
  deps: ProviderConfigurationDeps,
  input: SaveProviderInput,
  forProbe: boolean,
) {
  const name = normaliseProviderName(input.name)
  const kind = requireProviderKind(input.kind)
  const baseUrl = normaliseBaseUrl(input.baseUrl, kind)
  const modelId = normaliseModelId(input.modelId)
  const apiKey = input.apiKey?.trim() ?? ''
  if (apiKey && (!/^[!-~]+$/u.test(apiKey) || apiKey.length > 4096)) {
    throw new DomainError('invalidSettings', 'API Key 格式不正确，请只粘贴密钥本身。')
  }
  if (apiKey && (modelId.includes(apiKey) || name.includes(apiKey))) {
    throw new DomainError('invalidSettings', '名称和模型 ID 不能包含 API Key。')
  }
  const editingId = input.id ?? null
  const existing = editingId === null ? null : await deps.providers.findById(editingId)
  if (editingId !== null && existing === null) throw providerNotFound(editingId)
  if (existing && (existing.kind !== kind || normaliseBaseUrl(existing.baseUrl, kind) !== baseUrl)) {
    throw new DomainError('invalidSettings', '不能更换已保存服务的地址，请另行添加服务。')
  }
  const id = existing?.id ?? (forProbe ? 'probe' : deps.ids.next())
  const now = deps.clock.now()
  const config: ProviderConfig = {
    id, name, kind, baseUrl, modelId,
    secretRef: existing && !apiKey ? existing.secretRef : providerSecretRef(id, input.storage),
    supportsImages: input.supportsImages === undefined ? (existing?.supportsImages ?? null) : input.supportsImages,
    isActive: existing?.isActive ?? false,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
  const previousKey = existing ? await readProviderCredential(deps, existing) : null
  if (!apiKey && !previousKey && !isLocalProviderEndpoint(baseUrl) && (forProbe || input.activate)) {
    throw providerNotConfigured(id)
  }
  return { config, apiKey, existing, previousKey }
}

export async function saveProvider(
  deps: ProviderConfigurationDeps,
  input: SaveProviderInput,
): Promise<SavedProvider> {
  const { config, apiKey, existing, previousKey } = await prepareProviderDraft(deps, input, false)
  const usable = !!(apiKey || previousKey || isLocalProviderEndpoint(config.baseUrl))
  const autoActivate = usable && existing === null && (await deps.providers.findActive()) === null
  const shouldActivate = config.isActive || autoActivate || input.activate === true
  if (apiKey) await deps.secrets.store(config.secretRef, apiKey)
  let written = false
  try {
    await deps.providers.upsert(config)
    written = true
    if (shouldActivate && (!config.isActive || (await deps.settings.read())?.activeProviderId !== config.id)) {
      await setActiveProvider(deps, { id: config.id })
    }
  } catch (failure) {
    // A failed database write must not leave a replaced key serving the old row.
    if (written) {
      if (existing) await deps.providers.upsert(existing)
      else await deps.providers.delete(config.id)
    }
    if (apiKey) {
      if (previousKey && existing?.secretRef === config.secretRef) {
        await deps.secrets.store(config.secretRef, previousKey)
      } else await deps.secrets.remove(config.secretRef)
    }
    throw failure
  }
  if (existing && existing.secretRef !== config.secretRef) await deps.secrets.remove(existing.secretRef)
  return { config: { ...config, isActive: shouldActivate }, hasCredential: !!(apiKey || previousKey) }
}
