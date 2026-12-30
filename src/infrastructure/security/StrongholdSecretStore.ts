/**
 * @file StrongholdSecretStore
 * @description Routes non-secret references to window memory or to the Store
 * inside a password-encrypted Stronghold snapshot. The plugin's Vault cannot
 * return a record; only the encrypted Store supports loading API credentials.
 *
 * A separate path keeps legacy snapshots readable without using a legacy
 * empty password to encrypt any new keys. No failure falls back to plaintext.
 */

import type { Store, Stronghold as StrongholdInstance } from '@tauri-apps/plugin-stronghold'
import type { SecretStore } from '../../domain/generation/ports/SecretStore'
import { providerKeyStorage } from '../../domain/settings/ProviderConfig'

export interface StrongholdSecretStoreOptions {
  readonly snapshotPath: string
  /** Password of an existing snapshot, supplied on boot. */
  readonly password: string
  readonly clientName?: string
  /** Owned by one window, shared only across its composition-root rebuilds. */
  readonly sessionKeys?: Map<string, string>
  readonly protectedPassword?: () => string
}

interface StrongholdSession {
  readonly stronghold: StrongholdInstance
  readonly store: Store
}

export class StrongholdSecretStore implements SecretStore {
  readonly #options: StrongholdSecretStoreOptions
  readonly #keys: Map<string, string>
  readonly #sessions = new Map<string, { password: string; opened: Promise<StrongholdSession> }>()

  constructor(options: StrongholdSecretStoreOptions) {
    this.#options = options
    this.#keys = options.sessionKeys ?? new Map()
  }

  async store(ref: string, secret: string): Promise<void> {
    if (providerKeyStorage(ref) === 'session') {
      this.#keys.set(ref, secret)
      return
    }
    if (!this.#password(ref).trim()) throw new Error('请先设置凭据库密码。')
    const { store, stronghold } = await this.#open(ref)
    const bytes = Array.from(new TextEncoder().encode(secret))
    try {
      await store.insert(`secret:${ref}`, bytes)
      await stronghold.save()
    } catch {
      this.#sessions.delete(this.#path(ref))
      throw new Error('密钥未能写入本机凭据库，请检查文件权限。')
    } finally {
      bytes.fill(0)
    }
  }

  async load(ref: string): Promise<string | null> {
    const storage = providerKeyStorage(ref)
    if (storage === 'session') return this.#keys.get(ref) ?? null
    // A locked credential must not prevent offline work on resumes.
    if (storage === 'protected' && !this.#password(ref)) return null
    const { store } = await this.#open(ref)
    const bytes = await store.get(`secret:${ref}`)
    if (bytes === null) return null
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new Error('凭据库中的密钥记录损坏，请重新填写。')
    } finally {
      bytes.fill(0)
    }
  }

  async remove(ref: string): Promise<void> {
    if (providerKeyStorage(ref) === 'session') {
      this.#keys.delete(ref)
      return
    }
    const { store, stronghold } = await this.#open(ref)
    try {
      const removed = await store.remove(`secret:${ref}`)
      if (removed === null) return
      removed.fill(0)
      await stronghold.save()
    } catch {
      this.#sessions.delete(this.#path(ref))
      throw new Error('未能从本机凭据库删除密钥。')
    }
  }

  #path(ref: string): string {
    const path = this.#options.snapshotPath
    return providerKeyStorage(ref) === 'protected' ? `${path}.protected.hold` : path
  }

  #password(ref: string): string {
    return providerKeyStorage(ref) === 'protected'
      ? (this.#options.protectedPassword?.() ?? '')
      : this.#options.password
  }

  async #open(ref: string): Promise<StrongholdSession> {
    const path = this.#path(ref)
    const password = this.#password(ref)
    if (providerKeyStorage(ref) === 'protected' && !password.trim()) {
      throw new Error('请先解锁凭据库。')
    }
    const cached = this.#sessions.get(path)
    if (cached?.password === password) return cached.opened
    const opened = this.#openSession(path, password)
    this.#sessions.set(path, { password, opened })
    try {
      return await opened
    } catch {
      this.#sessions.delete(path)
      throw new Error('凭据库未能解锁，请核对密码或检查本机凭据文件。')
    }
  }

  async #openSession(path: string, password: string): Promise<StrongholdSession> {
    const { Stronghold } = await import('@tauri-apps/plugin-stronghold')
    const clientName = this.#options.clientName ?? 're-resume'
    const stronghold = await Stronghold.load(path, password)
    // The plugin resolves a missing client only by creating it on the loaded snapshot.
    const client = await stronghold.loadClient(clientName).catch(() => stronghold.createClient(clientName))
    return { stronghold, store: client.getStore() }
  }
}
