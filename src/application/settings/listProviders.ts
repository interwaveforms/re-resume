/**
 * @file listProviders
 * @description Lists the configured model services for the model picker and the
 * settings list, together with the one currently serving requests.
 *
 * Constraints:
 * - The same active row drives both the picker and the runtime. A locked
 *   credential is not a usable selection, but its row remains editable.
 */

import type { ProviderConfigurationDeps, ListProvidersOutput } from './providerConfiguration'
import { canUseProvider, readProviderCredential } from './providerConfiguration'
import { resolveImageSupport } from '../../domain/settings/ProviderConfig'

export async function listProviders(
  deps: ProviderConfigurationDeps,
): Promise<ListProvidersOutput> {
  const configs = await deps.providers.listAll()
  const providers = []
  for (const config of configs) {
    providers.push({
      config,
      hasCredential: (await readProviderCredential(deps, config)) !== null,
      supportsImages: resolveImageSupport(config),
    })
  }
  const active = providers.find((entry) => entry.config.isActive && canUseProvider(entry))
  return { providers, activeProviderId: active?.config.id ?? null }
}
