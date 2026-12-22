/**
 * @file ProviderForm
 * @description The password and key are write-only form fields. A preset fixes
 * the transport and remote address; switching destinations clears the typed key.
 * Only an explicit test may send a short message before saving.
 */

import { useState } from 'react'
import type { FormEvent } from 'react'
import type { ProviderListItem } from '../../../application/settings/providerConfiguration'
import type { SaveProviderInput } from '../../../application/settings/saveProvider'
import type { ProviderConnectionTestResult } from '../../../application/settings/testProviderConnection'
import {
  isLocalProviderEndpoint,
  providerKeyStorage,
  PROVIDER_PRESETS,
} from '../../../domain/settings/ProviderConfig'
import { useProviderVault, useServices } from '../ApplicationServicesProvider'
import { Button } from '../components/Button'
import { Notice } from '../components/Notice'
import { SelectField } from '../components/SelectField'
import { TextField } from '../components/TextField'
import { messageOf } from './settingsErrors'

const PRESET_OPTIONS = [
  ...PROVIDER_PRESETS.map((preset) => ({ value: preset.baseUrl, label: preset.name })),
  { value: 'local', label: '自定义本机服务（OpenAI 兼容）' },
]

const IMAGE_SUPPORT_OPTIONS = [
  { value: 'auto', label: '自动判断' },
  { value: 'supported', label: '支持图片' },
  { value: 'unsupported', label: '不支持图片' },
]

export interface ProviderFormProps {
  readonly editing: ProviderListItem | null
  readonly busy: boolean
  readonly error: string | null
  readonly onSubmit: (input: SaveProviderInput, password: string) => void
  readonly onCancel?: () => void
}

export function ProviderForm({ editing, busy, error, onSubmit, onCancel }: ProviderFormProps) {
  const services = useServices()
  const vault = useProviderVault()
  const preview = services.appInfo.runtime === 'browser'
  const initial = editing?.config ?? PROVIDER_PRESETS[0]
  const initialPreset = PROVIDER_PRESETS.find((entry) =>
    entry.baseUrl === initial.baseUrl || `${entry.baseUrl}/` === initial.baseUrl,
  )
  const [selected, setSelected] = useState<string>(initialPreset?.baseUrl ?? 'local')
  const [name, setName] = useState(initial.name)
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl)
  const [modelId, setModelId] = useState(initial.modelId)
  const [apiKey, setApiKey] = useState('')
  const [password, setPassword] = useState('')
  const [protect, setProtect] = useState(providerKeyStorage(editing?.config.secretRef ?? '') === 'protected')
  const [imageSupport, setImageSupport] = useState(
    editing?.config.supportsImages == null ? 'auto' : editing.config.supportsImages ? 'supported' : 'unsupported',
  )
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<ProviderConnectionTestResult | null>(null)
  const preset = PROVIDER_PRESETS.find((item) => item.baseUrl === selected)
  const local = isLocalProviderEndpoint(baseUrl)
  const disabled = busy || testing
  const keepKey = !!editing?.hasCredential && !apiKey.trim()
  const needsPassword = protect && !!apiKey.trim() && !vault.unlocked

  function selectPreset(value: string) {
    const next = PROVIDER_PRESETS.find((item) => item.baseUrl === value)
    setSelected(value)
    setBaseUrl(next?.baseUrl ?? 'http://127.0.0.1:1234/v1')
    setName(next?.name ?? '本机模型')
    setModelId(next?.modelId ?? '')
    setImageSupport('auto')
    setApiKey('')
    setPassword('')
    setProtect(false)
  }

  function draft(): SaveProviderInput {
    return {
      id: editing?.config.id ?? null,
      name,
      kind: editing?.config.kind ?? preset?.kind ?? 'openai-compatible',
      baseUrl,
      modelId,
      apiKey: apiKey.trim() || undefined,
      storage: protect && apiKey.trim() ? 'protected' : 'session',
      supportsImages: imageSupport === 'auto' ? null : imageSupport === 'supported',
      activate: true,
    }
  }

  async function test() {
    if (preview || disabled) return
    setTesting(true)
    setResult(null)
    try {
      setResult(await services.providers.testProviderConnection({ draft: draft() }))
    } catch (failure) {
      setResult({ ok: false, latencyMs: 0, detail: messageOf(failure) })
    } finally {
      setTesting(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (disabled || preview) return
    onSubmit(draft(), needsPassword ? password : '')
  }

  return (
    <form className="provider-form" onSubmit={submit} onChange={() => setResult(null)} autoComplete="off">
      {preview ? (
        <Notice tone="warning" title="浏览器预览不连接真实模型">
          <p>请在桌面应用中填写密钥并测试连接。这里仅展示设置选项。</p>
        </Notice>
      ) : null}
      <div className="settings-grid">
        <SelectField
          label="服务商" value={selected} options={PRESET_OPTIONS} disabled={disabled || !!editing}
          onChange={(event) => selectPreset(event.target.value)}
        />
        <TextField
          label="模型 ID" value={modelId} required disabled={disabled}
          placeholder="已加载的模型名称" spellCheck={false}
          onChange={(event) => setModelId(event.target.value)}
        />
      </div>
      {selected === 'local' ? (
        <TextField
          label="本机 API 地址" required value={baseUrl} disabled={disabled || !!editing}
          hint="仅限 http://127.0.0.1 或 localhost，端口 11434、1234、8080，路径 /v1。"
          onChange={(event) => { setBaseUrl(event.target.value); setApiKey('') }}
        />
      ) : <p className="provider-row-url">{baseUrl}</p>}
      <TextField
        label="API Key" type="password" value={apiKey} required={!local && !editing?.hasCredential}
        disabled={disabled || preview} autoComplete="off" spellCheck={false}
        placeholder={preview ? '预览模式不可填写' : editing?.hasCredential ? '已有密钥，留空不变' : local ? '本机服务可留空' : '粘贴所选服务商的 API Key'}
        hint={local ? '请先启动本机服务，确认模型已加载且支持工具调用。' : '对话与选用的简历资料会发送至所选服务商。'}
        onChange={(event) => setApiKey(event.target.value)}
      />
      {!keepKey && !preview && (!local || apiKey) ? (
        <label className="settings-note">
          <input
            type="checkbox" checked={protect} disabled={disabled}
            onChange={(event) => { setProtect(event.target.checked); setPassword('') }}
          />{' '}
          用 Stronghold 加密保存密钥（不勾选则仅本次使用，退出后清除）
        </label>
      ) : null}
      {needsPassword ? (
        <TextField
          label="凭据库密码" type="password" autoComplete="new-password" required minLength={8}
          value={password} disabled={disabled} placeholder="首次使用请设置至少 8 位密码"
          hint="已有凭据库请填原密码。密码仅保留至退出，重启后到模型服务页解锁。"
          onChange={(event) => setPassword(event.target.value)}
        />
      ) : null}
      <details>
        <summary className="settings-group-title">更多选项</summary>
        <div className="settings-grid">
          <TextField label="名称" value={name} disabled={disabled} onChange={(event) => setName(event.target.value)} />
          <SelectField
            label="图片输入" value={imageSupport} options={IMAGE_SUPPORT_OPTIONS} disabled={disabled}
            onChange={(event) => setImageSupport(event.target.value)}
          />
        </div>
      </details>
      {error ? <Notice tone="danger" title="没有保存"><p>{error}</p></Notice> : null}
      {result ? (
        <p role="status" className={result.ok ? 'provider-row-test-ok' : 'provider-row-test-failed'}>
          {result.ok ? `连接正常，${result.latencyMs} ms` : `连接失败：${result.detail ?? '未收到回复。'}`}
        </p>
      ) : null}
      <div className="settings-inline-actions">
        <Button type="submit" variant="primary" loading={busy} disabled={disabled || preview}>保存并使用</Button>
        <Button onClick={() => void test()} loading={testing} disabled={disabled || preview}>测试连接</Button>
        {onCancel ? <Button variant="ghost" onClick={onCancel} disabled={disabled}>取消</Button> : null}
      </div>
      {!preview ? <p className="settings-note">保存不会发送请求。测试仅发送一条短消息，服务商可能计费。</p> : null}
    </form>
  )
}
