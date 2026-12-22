/**
 * @file workspace
 * @description The local workspace surface. Source files are parsed only on the
 * device; job analysis calls the configured provider only on explicit request.
 */
import { asJobPostingId } from '../../domain/shared/branded-id'
import type { ResumeId } from '../../domain/shared/branded-id'
import type { Clock } from '../../domain/shared/Clock'
import type { JobPosting } from '../../domain/generation/JobPosting'
import type { InfoEntryRepository } from '../../domain/info/ports/InfoEntryRepository'
import type { ResumeRepository } from '../../domain/resume/ports/ResumeRepository'
import type { JobPostingRepository } from '../../domain/generation/ports/JobPostingRepository'
import { readMaterial } from '../../infrastructure/workspace/readMaterial'
import { spaceOf } from '../../domain/workspace/Workspace'
import type { WorkspaceSession } from '../../application/workspace/directory'
import { ReviewDesk } from '../../application/workspace/review'
import type { ModelProvider } from '../../domain/generation/ports/ModelProvider'
import { extractSource } from '../../application/workspace/extractSource'
import type { ExtractionRequest } from '../../application/workspace/extractSource'

export function createWorkspaceService(
  session: WorkspaceSession,
  jobs: JobPostingRepository,
  entries: InfoEntryRepository,
  resumes: ResumeRepository,
  clock: Clock,
  getModel?: () => Promise<ModelProvider>,
) {
  const desk = new ReviewDesk(session, resumes, clock)
  return {
    session,
    desk,
    readMaterial,
    extractSource: (request: ExtractionRequest) => extractSource(session, getModel, request),
    async profileEntries() {
      const spaces = session
        .snapshot()
        .spaces.filter((s) => s.profileId === session.profile.id && s.sharing !== 'independent')
      return (await entries.listAll()).filter(
        (e) =>
          session.owns(e.id) ||
          (spaces.some((s) => s.id === spaceOf(e.id)) &&
            !session.snapshot().privateEntries.includes(e.id)),
      )
    },
    async inspect(id: ResumeId) {
      const resume = await resumes.findById(id)
      if (!resume) throw new Error('请选择当前空间中的简历。')
      return { resume, view: await desk.inspect(resume) }
    },
    listJobs: () => jobs.listRecent(500),
    async saveJob(title: string, description: string, company: string) {
      const rawText = description.trim()
      if (!rawText || rawText.length > 20000) throw new Error('请填写不超过 20,000 字的岗位描述。')
      const job: JobPosting = {
        id: asJobPostingId(session.ids.next()),
        rawText: [title.trim(), company.trim() ? `公司：${company.trim()}` : '', rawText]
          .filter(Boolean)
          .join('\n'),
        source: 'manual',
        imageAttachmentIds: [],
        conversationId: null,
        resumeId: null,
        parsed: null,
        parsedAt: null,
        parsedByRunId: null,
        createdAt: clock.now(),
      }
      if (job.rawText.length > 20000) throw new Error('岗位信息总长度不能超过 20,000 字。')
      await jobs.insert(job)
      return job
    },
    async addSource(title: string, body: string) {
      const text = body.trim()
      if (!text || text.length > 100000) throw new Error('素材正文应在 1 至 100,000 字之间。')
      const lines = [
        ...new Set(
          text
            .split(/[\n。；]+/u)
            .map((s) => s.trim())
            .filter((s) => s.length > 1 && s.length <= 1200),
        ),
      ]
      const id = session.ids.next()
      await session.change((directory) =>
        directory.materials.unshift({
          id,
          spaceId: session.id,
          title: title.trim().slice(0, 80) || text.slice(0, 22),
          body: text,
          created: clock.now(),
          facts: lines.slice(0, 100).map((line) => ({
            id: session.ids.next(),
            text: line,
            status: 'pending',
            entry: null,
          })),
        }),
      )
      return id
    },
  }
}
export type WorkspaceService = ReturnType<typeof createWorkspaceService>
