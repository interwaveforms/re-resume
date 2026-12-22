/** Navigation and the explicit write target; canvas selection never changes it. */
import { create } from 'zustand'
import type { JobPostingId, ResumeId } from '../../../domain/shared/branded-id'

export type WorkspaceTab = 'spaces' | 'jobs' | 'materials' | 'review'
export interface Focus {
  resume: ResumeId | null
  job: JobPostingId | null
  mode: 'auto' | 'review' | 'apply' | 'read'
  language: '中文' | 'English'
}
export const noFocus: Focus = { resume: null, job: null, mode: 'auto', language: '中文' }
interface WorkspacePanel {
  tab: WorkspaceTab | null
  focuses: Record<string, Focus>
  choose: (key: string, patch: Partial<Focus>) => void
}
export const useWorkspacePanel = create<WorkspacePanel>((set) => ({
  tab: null,
  focuses: {},
  choose: (key, patch) =>
    set((state) => ({
      focuses: {
        ...state.focuses,
        [key]: { ...(state.focuses[key] ?? noFocus), ...patch },
      },
    })),
}))
export function openWorkspacePanel(tab: WorkspaceTab | null): void {
  useWorkspacePanel.setState({ tab })
}
