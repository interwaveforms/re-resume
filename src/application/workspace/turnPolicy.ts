/** @file turnPolicy Preserve scope and mode across retries without storing user text. */
import { z } from 'zod'
import type { RunAgentTurnInput } from '../generation/runAgentTurn'
import type { MessageId } from '../../domain/shared/branded-id'
import type { WorkspaceSession } from './directory'

const schema = z.object({
  editMode: z.enum(['auto', 'review', 'apply', 'read']),
  instruction: z.string().max(100).optional(),
})
export function policyFor(session: WorkspaceSession) {
  const key = (id: MessageId) => `policy:${session.require(id)}`
  return {
    async rememberTurn(id: MessageId, input: RunAgentTurnInput) {
      if (input.existingUserMessageId) return
      const policy = schema.parse({
        editMode: input.editMode ?? 'auto',
        instruction: input.instruction,
      })
      await session.store.save(key(id), 0, JSON.stringify(policy))
    },
    async retryPolicy(id: MessageId) {
      const saved = await session.store.read(key(id))
      if (!saved) return { editMode: 'read' as const }
      return schema.parse(JSON.parse(saved.body))
    },
  }
}
