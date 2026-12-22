/**
 * @file ProviderSection
 * @description Lists services, opens the initial preset form directly and applies
 * explicit changes by rebuilding the application root. The vault unlock path
 * checks the saved rows before switching roots and never reads a key into UI state.
 */

import { useState } from 'react'
import type { ProviderListItem } from '../../../application/settings/providerConfiguration'
import { canUseProvider } from '../../../application/settings/providerConfiguration'
import type { ProviderConnectionTestResult } from '../../../application/settings/testProviderConnection'
import type { SaveProviderInput } from '../../../application/settings/saveProvider'
import { providerKeyStorage } from '../../../domain/settings/ProviderConfig'
import { useApplicationRebuild, useProviderVault, useServices } from '../ApplicationServicesProvider'
import { Badge } from '../components/Badge'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { Notice } from '../components/Notice'
import { TextField } from '../components/TextField'
import { showToast } from '../stores/toastStore'
import { useResource } from '../useResource'
import { ProviderForm } from './ProviderForm'
import { messageOf } from './settingsErrors'

export function ProviderSection() {
  const services = useServices()
  const preview = services.appInfo.runtime === 'browser'
  const vault = useProviderVault()
  const rebuild = useApplicationRebuild()
  const listed = useResource(() => services.providers.listProviders(), [services.providers])
  const [form, setForm] = useState<ProviderListItem | 'create' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [password, setPassword] = useState('')
  const [results, setResults] = useState<Record<string, ProviderConnectionTestResult>>({})
  const [testing, setTesting] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ProviderListItem | null>(null)
  const providers = listed.data?.providers
  const disabled = busy || testing !== null

  async function apply(action: () => Promise<unknown>, success: string) {
    if (disabled || preview) return
    setBusy(true)
    setError(null)
    try {
      await action()
      showToast('success', success)
      rebuild()
    } catch (failure) {
      setError(messageOf(failure))
    } finally {
      setBusy(false)
    }
  }

  function save(input: SaveProviderInput, vaultPassword: string) {
    void apply(
      () => vault.withPassword(vaultPassword, () => services.providers.saveProvider(input)),
      `已保存并选择「${input.name}」`,
    )
  }

  async function test(id: string) {
    if (disabled || preview) return
    setTesting(id)
    setError(null)
    try {
      const result = await services.providers.testProviderConnection({ id })
      setResults((current) => ({ ...current, [id]: result }))
    } catch (failure) {
      setError(messageOf(failure))
    } finally {
      setTesting(null)
    }
  }

  if (!providers) {
    return listed.error ? (
      <Notice tone="danger" title="读取模型服务失败">
        <p>{listed.error.message}</p>
        <Button size="small" onClick={() => void listed.reload()}>重新读取</Button>
      </Notice>
    ) : <p className="settings-note">正在读取模型服务…</p>
  }

  if (form || providers.length === 0) {
    return (
      <section className="settings-group">
        <h3 className="settings-group-title">
          {!providers.length ? '模型服务未配置' : form === 'create' ? '添加模型服务' : '编辑模型服务'}
        </h3>
        <p className="settings-group-description">选择服务商，填写密钥即可开始。也可以不接入模型，直接整理资料和编辑简历。</p>
        <ProviderForm
          editing={form === 'create' ? null : form}
          busy={busy} error={error} onSubmit={save}
          onCancel={!providers.length ? undefined : () => { setForm(null); setError(null) }}
        />
      </section>
    )
  }

  const locked = !vault.unlocked && providers.some((item) => providerKeyStorage(item.config.secretRef) === 'protected')
  return (
    <div className="settings-section">
      <div className="settings-status-row">
        <span className="settings-status-label">已配置 {providers.length} 个服务</span>
        <Button size="small" disabled={disabled} onClick={() => { setError(null); setForm('create') }}>添加服务</Button>
      </div>
      {preview ? <Notice tone="warning" title="浏览器预览使用模拟回答">请在桌面应用中设置真实服务。</Notice> : null}
      {error ? <Notice tone="danger" title="操作未完成"><p>{error}</p></Notice> : null}
      {locked && !preview ? (
        <form className="settings-group" onSubmit={(event) => {
          event.preventDefault()
          if (!password.trim()) return
          void apply(
            () => vault.withPassword(password, () => services.providers.listProviders()),
            '凭据库已解锁',
          )
          setPassword('')
        }}>
          <TextField label="凭据库密码" type="password" required value={password} autoComplete="off"
            hint="解锁后可使用本机加密保存的密钥。不解锁也可以继续编辑简历。"
            onChange={(event) => setPassword(event.target.value)} />
          <div><Button type="submit" disabled={disabled}>解锁凭据库</Button></div>
        </form>
      ) : null}
      <ul className="provider-list">
        {providers.map((provider) => {
          const { config } = provider
          const active = listed.data?.activeProviderId === config.id
          const storage = providerKeyStorage(config.secretRef)
          const isLocked = locked && storage === 'protected'
          const result = results[config.id]
          return (
            <li className="provider-row" key={config.id}>
              <div className="provider-row-main">
                <div className="provider-row-title">
                  <span className="provider-row-name">{config.name}</span>
                  {active ? <Badge tone="success">当前使用</Badge> : null}
                  {isLocked ? <Badge tone="warning">待解锁</Badge> : !canUseProvider(provider) ? (
                    <Badge tone="warning">缺少密钥</Badge>
                  ) : null}
                  {provider.hasCredential && storage === 'session' ? <Badge>仅本次</Badge> : null}
                </div>
                <p className="provider-row-meta">
                  {config.kind === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容接口'} · {config.modelId}
                </p>
                <p className="provider-row-url">{config.baseUrl}</p>
                {testing === config.id ? <p className="provider-row-test">正在测试连接…</p> : result ? (
                  <p role="status" className={result.ok ? 'provider-row-test-ok' : 'provider-row-test-failed'}>
                    {result.ok ? `连接正常，${result.latencyMs} ms` : `连接失败：${result.detail ?? '服务未返回可用结果。'}`}
                  </p>
                ) : null}
              </div>
              <div className="provider-row-actions">
                <Button size="small" variant="ghost" disabled={preview || disabled || !canUseProvider(provider)}
                  loading={testing === config.id} onClick={() => void test(config.id)}>测试连接</Button>
                {!active && canUseProvider(provider) ? (
                  <Button size="small" disabled={preview || disabled || isLocked}
                    onClick={() => void apply(() => services.providers.setActiveProvider({ id: config.id }), `已切换到「${config.name}」`)}>
                    设为当前
                  </Button>
                ) : null}
                <Button size="small" variant="ghost" disabled={disabled || isLocked}
                  onClick={() => { setError(null); setForm(provider) }}>编辑</Button>
                <Button size="small" variant="ghost" disabled={preview || disabled || isLocked}
                  onClick={() => setDeleteTarget(provider)}>删除</Button>
              </div>
            </li>
          )
        })}
      </ul>
      <p className="settings-note">测试仅发送一条短消息，服务商可能计费。临时密钥退出后清除，点击编辑可重新填写。</p>
      <Dialog open={!!deleteTarget} title="删除模型服务" confirmLabel="删除" destructive
        description={deleteTarget ? `「${deleteTarget.config.name}」的地址、模型与密钥都会删除。` : ''}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return
          setDeleteTarget(null)
          void apply(() => services.providers.deleteProvider({ id: deleteTarget.config.id }), '模型服务已删除')
        }}>
        <p>不会删除简历与信息库内容。</p>
      </Dialog>
    </div>
  )
}
