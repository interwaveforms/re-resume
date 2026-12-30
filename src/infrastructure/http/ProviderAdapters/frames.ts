/**
 * @file frames
 * @description The stream-frame vocabulary both provider adapters share: how a
 * failure is described, how a server-sent frame is parsed, and how a JSON
 * value is held to the object shape the event mappings read.
 *
 * Responsibilities:
 * - Parse one server-sent frame or refuse it with a model-readable error
 * - Release a rejected response without exposing untrusted diagnostics
 *
 * Constraints:
 * - Every failure here is a `ModelCallError` marked non-retryable: a malformed
 *   frame says the stream itself is wrong, and re-issuing the call would be
 *   reading the same stream twice.
 */

import type { ContentPart } from '../../../domain/generation/ports/ModelProvider'
import type { OutboundStream } from '../TauriHttpClient'
import { ModelCallError } from './errors'

/** Never display or persist an upstream error payload, even truncated. */
export async function responseDiagnostic(response: OutboundStream): Promise<string> {
  try {
    await response.close?.()
  } catch {
    return '服务拒绝了请求，响应已中断。'
  }
  switch (response.status) {
    case 401: return 'API Key 无效或已过期，请重新填写。'
    case 402: return '服务余额不足，请检查账户。'
    case 403: return '当前账户没有权限，请检查服务地域和模型授权。'
    case 404: return '未找到接口或模型，请检查模型 ID。'
    case 429: return '请求频率过高或配额不足。'
    case 400:
    case 422: return '模型不接受本次输入，请核对模型 ID、工具和图片支持。'
    default: return response.status >= 500 ? '服务暂时不可用，请稍后重试。' : '服务没有接受本次请求。'
  }
}

export function parseJsonFrame(data: string): unknown {
  try {
    return JSON.parse(data)
  } catch {
    throw new ModelCallError('模型流返回了不是合法 JSON 的帧。', {
      retryable: false,
      status: null,
    })
  }
}

export function requireRecord(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ModelCallError(`模型流返回的 ${what} 不是 JSON 对象。`, {
      retryable: false,
      status: null,
    })
  }
  return value as Record<string, unknown>
}

/** Tool results from older contexts may not carry enough data for native replay. */
export function isReplayableResult(part: ContentPart): part is Extract<ContentPart, { kind: 'toolResult' }> & { argsJson: string } {
  return part.kind === 'toolResult' && part.argsJson !== undefined
}
