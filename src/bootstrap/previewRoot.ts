/**
 * @file previewRoot
 * @description The composition root used by the browser preview. It answers
 * the same contract as the native root, backed by memory instead of SQLite, so
 * the interface needs no preview branch of its own.
 *
 * Responsibilities:
 * - Seed one memory state: the fixture information library, the fixture resumes,
 *   the scripted conversations and their recorded tool calls
 * - Assemble the conversation, library and resume services over that same state,
 *   so a tool call the assistant makes is visible to both panels
 * - Answer the library's reference question from the in-memory resumes
 * - Measure with the fixture measurer, never the bundled fonts
 *
 * Constraints:
 * - Only loaded when the window is served in development with `?preview`; the
 *   production bundle does not contain this module.
 * - `?script=slow|failure` chooses the replay the scripted model uses; the
 *   default replay is the end-to-end tool chain.
 */

import type { AppSettingsRepository } from '../domain/settings/ports/AppSettingsRepository'
import type { SecretStore } from '../domain/generation/ports/SecretStore'
import type { CompositionRoot, ProviderService } from './capabilities'
import { MemoryStudioStore } from '../infrastructure/workspace/StudioStore'
import { WorkspaceSession } from '../application/workspace/directory'
import { createWorkspaceService } from './wiring/workspace'
import { InMemoryEditionStore } from '../infrastructure/preview/InMemoryEditionStore'
import { RandomIdGenerator } from '../infrastructure/platform/randomIdGenerator'
import { scopeEntries, scopeModules, scopeChanges } from '../application/workspace/scopeLibrary'
import { scopeResumes, scopeChat } from './wiring/workspaceScope'
import type { ConversationRepositories, ConversationLibrary } from './wiring/conversation'
import { createPreviewConversationState } from './previewConversation'
import { ResumeEntryReferences } from '../infrastructure/persistence/resume/ResumeEntryReferences'
import { describeAppInfo } from './buildInfo'
import { createAppSettingsService, createBackupService } from './wiring/appSettings'
import { createSeedDataService } from './wiring/seed'
import { createResumeService } from './wiring/resume'
import { createExportService } from './wiring/export'
import { createLibraryCore } from './wiring/library'
import { createProviderService } from './wiring/providers'
import {
  InMemoryAppSettingsRepository,
  InMemoryLastOpenedConversationStore,
  InMemoryProviderConfigRepository,
  InMemorySecretStore,
} from '../infrastructure/preview/inMemoryRepositories'
import {
  FakeClock,
  SequentialIdGenerator,
} from '../infrastructure/preview/deterministicEnvironment'
import {
  PREVIEW_PROBE_SCRIPT,
  PREVIEW_PROVIDER_CREDENTIAL,
  PREVIEW_PROVIDERS,
  PREVIEW_SETTINGS,
} from '../infrastructure/preview/fixtures'
import {
  PREVIEW_CONVERSATION_ID,
  PREVIEW_CONVERSATION_SCRIPT,
  PREVIEW_FAILURE_MESSAGE,
  PREVIEW_FAILURE_SCRIPT,
  PREVIEW_SLOW_SCRIPT,
  PREVIEW_TOOL_CHAIN_TURNS,
} from '../infrastructure/preview/fixtures.conversation'
import { ScriptedModelProvider } from '../infrastructure/preview/ScriptedModelProvider'
import { createPreviewConversationService } from './previewConversation'
import type { PreviewConversationOptions, PreviewConversationState } from './previewConversation'

/** The replay selected by `?script=`; the default replay is the tool chain. */
function readReplay(): PreviewConversationOptions {
  if (typeof window === 'undefined') return { turns: PREVIEW_TOOL_CHAIN_TURNS }
  const script = new URLSearchParams(window.location.search).get('script')
  switch (script) {
    case 'slow':
      return { script: PREVIEW_SLOW_SCRIPT, pauseMs: 420 }
    case 'failure':
      return {
        script: PREVIEW_FAILURE_SCRIPT,
        pauseMs: 160,
        failure: {
          message: PREVIEW_FAILURE_MESSAGE,
          retryable: true,
          status: 503,
          afterChunks: PREVIEW_FAILURE_SCRIPT.length,
        },
      }
    case 'plain':
      return { script: PREVIEW_CONVERSATION_SCRIPT }
    // The tool chain at a human pace, so the panels can be watched while the
    // assistant writes; the default replay runs the same chain without pauses.
    case 'tools':
      return { turns: PREVIEW_TOOL_CHAIN_TURNS, pauseMs: 500 }
    default:
      return { turns: PREVIEW_TOOL_CHAIN_TURNS }
  }
}

/**
 * The preview variant without a configured model service. The empty-state
 * warning and its actions are taller than the configured welcome, so the layout
 * needs a fixture that exercises them; `?providers=none` selects it.
 */
function readUnconfiguredProviders(): boolean {
  if (typeof window === 'undefined') return false
  return new URLSearchParams(window.location.search).get('providers') === 'none'
}

/** The library and resume capabilities over the shared preview state. */
function createPreviewLibraryServices(
  state: Pick<PreviewConversationState, 'clock' | 'measurer' | 'pdfExporter' | 'pdfSaver'> &
    ConversationRepositories &
    ConversationLibrary,
  session: WorkspaceSession,
  editions: InMemoryEditionStore,
  desk: ReturnType<typeof createWorkspaceService>['desk'],
): {
  readonly info: CompositionRoot['info']
  readonly resume: CompositionRoot['resume']
  readonly libraryChanges: CompositionRoot['libraryChanges']
  readonly export: CompositionRoot['export']
} {
  const { info, libraryChanges } = createLibraryCore({
    entries: state.entries,
    customModules: state.customModules,
    resumes: state.resumes,
    changes: state.changes,
    clock: state.clock,
    ids: session.ids,
  })
  return {
    info,
    libraryChanges,
    resume: createResumeService({
      resumes: state.resumes,
      entries: state.entries,
      customModules: state.customModules,
      jobPostings: state.jobPostings,
      attachments: state.attachments,
      updateInfoEntry: info.updateEntry,
      measurer: state.measurer,
      clock: new FakeClock(),
      ids: session.ids,
      editions,
      desk,
    }),
    // The preview renders with the real bundled fonts (loaded on first use) and
    // saves through the browser's download list instead of a native dialog.
    export: createExportService({
      editions,
      clock: state.clock,
      ids: session.ids,
      resumes: state.resumes,
      entries: state.entries,
      customModules: state.customModules,
      measurer: state.measurer,
      exporter: state.pdfExporter,
      saver: state.pdfSaver,
      attachments: state.attachments,
      fileStore: state.fileStore,
    }),
  }
}

function createPreviewProviders(deps: {
  readonly settings: AppSettingsRepository
  readonly secrets: SecretStore
  readonly unconfigured: boolean
}): ProviderService {
  const providers = new InMemoryProviderConfigRepository(deps.unconfigured ? [] : PREVIEW_PROVIDERS)
  const clock = new FakeClock()
  const ids = new SequentialIdGenerator('preview-provider')
  return createProviderService({
    providers,
    settings: deps.settings,
    secrets: deps.secrets,
    clock,
    ids,
    // The preview has no network. The probe replays one frame, which is what a
    // reachable endpoint would deliver, so the connection state is rendered
    // truthfully for the harness even though no socket is opened.
    createProvider: () =>
      new ScriptedModelProvider({ id: 'preview-probe', script: PREVIEW_PROBE_SCRIPT }),
  })
}

/** The memory state a preview window keeps across a settings rebuild. */
interface PreviewState {
  readonly workspace: ReturnType<typeof createWorkspaceService>
  readonly data: PreviewConversationState
  readonly store: MemoryStudioStore
  readonly archives: Map<string, InMemoryEditionStore>
  readonly settings: InMemoryAppSettingsRepository
  readonly secrets: InMemorySecretStore
  readonly lastOpenedConversation: InMemoryLastOpenedConversationStore
  readonly conversation: CompositionRoot['conversation']
  readonly info: CompositionRoot['info']
  readonly resume: CompositionRoot['resume']
  readonly libraryChanges: CompositionRoot['libraryChanges']
  readonly export: CompositionRoot['export']
  readonly providers: ProviderService
  readonly seed: CompositionRoot['seed']
}

let windowState: PreviewState | null = null

function createPreviewState(previous?: PreviewState): PreviewState {
  const unconfigured = readUnconfiguredProviders()
  const settings =
    previous?.settings ??
    new InMemoryAppSettingsRepository(
      unconfigured ? { ...PREVIEW_SETTINGS, activeProviderId: null } : PREVIEW_SETTINGS,
    )
  const secrets =
    previous?.secrets ??
    new InMemorySecretStore(
      unconfigured
        ? []
        : PREVIEW_PROVIDERS.map(
            (config) => [config.secretRef, PREVIEW_PROVIDER_CREDENTIAL] as const,
          ),
    )
  const data = previous?.data ?? createPreviewConversationState()
  const store = previous?.store ?? new MemoryStudioStore()
  const directory = previous?.workspace.session.snapshot()
  const session = new WorkspaceSession(
    store,
    new RandomIdGenerator(),
    directory,
    store.version('directory'),
  )
  const archives = previous?.archives ?? new Map<string, InMemoryEditionStore>()
  const editions = archives.get(session.id) ?? new InMemoryEditionStore()
  archives.set(session.id, editions)
  const repositories = scopeChat(data, session)
  const resumes = scopeResumes(data.resumes, session)
  const workspace = createWorkspaceService(
    session,
    repositories.jobPostings,
    data.entries,
    resumes,
    data.clock,
  )
  const ports = {
    entries: scopeEntries(data.entries, session),
    customModules: scopeModules(data.customModules, session),
    changes: scopeChanges(data.changes, session),
    resumes,
    measurer: data.measurer,
    references: new ResumeEntryReferences(resumes),
  }
  const conversation = createPreviewConversationService({
    ...readReplay(),
    state: data,
    scoped: { repositories, library: ports, workspace, editions, ids: session.ids },
  })
  const library = createPreviewLibraryServices(
    { ...data, ...repositories, ...ports },
    session,
    editions,
    workspace.desk,
  )
  return {
    workspace,
    data,
    store,
    archives,
    settings,
    secrets,
    // The preview starts on the scripted session, the same way a returning
    // window starts on the session it opened last.
    lastOpenedConversation: new InMemoryLastOpenedConversationStore(PREVIEW_CONVERSATION_ID),
    conversation: conversation.service,
    info: library.info,
    resume: library.resume,
    libraryChanges: library.libraryChanges,
    export: library.export,
    providers: createPreviewProviders({ settings, secrets, unconfigured }),
    seed: createSeedDataService({
      settings,
      info: library.info,
      resume: library.resume,
      conversation: conversation.service,
      messages: conversation.state.messages,
      clock: conversation.state.clock,
    }),
  }
}

export interface PreviewRootOptions {
  /**
   * Keep the memory state across roots. The preview window sets this so a
   * settings rebuild behaves like the native window, whose database survives the
   * rebuild; a fresh call (a screenshot harness, a test) gets its own state.
   */
  readonly preserveState?: boolean
}

export function createPreviewRoot(options: PreviewRootOptions = {}): CompositionRoot {
  if (options.preserveState === true) {
    if (!windowState) windowState = createPreviewState()
    else if (windowState.workspace.session.id !== windowState.workspace.session.snapshot().active) {
      windowState = createPreviewState(windowState)
    }
  }
  const state = windowState ?? createPreviewState()
  return {
    workspace: state.workspace,
    appInfo: describeAppInfo({ runtime: 'browser', databaseFile: null }),
    settings: createAppSettingsService({ repository: state.settings }),
    // Memory data has no file to export and nothing to clear on disk. The
    // settings surface reads this flag and states the limitation instead of
    // showing an export button that cannot produce a backup.
    backup: createBackupService({
      canManageData: false,
      secrets: state.secrets,
      backup: {
        dumpTables: async () => ({}),
        replaceAll: async () => undefined,
        clearAll: async () => undefined,
        listOrphanAttachments: async () => [],
        deleteAttachments: async () => undefined,
        listAttachmentStorageNames: async () => [],
        listProviderSecretRefs: async () => [],
      },
      files: {
        write: async () => undefined,
        read: async () => new Uint8Array(),
        delete: async () => undefined,
        list: async () => [],
      },
      clock: new FakeClock(),
    }),
    seed: state.seed,
    info: state.info,
    resume: state.resume,
    conversation: state.conversation,
    lastOpenedConversation: state.lastOpenedConversation,
    providers: state.providers,
    libraryChanges: state.libraryChanges,
    export: state.export,
    secrets: state.secrets,
    shutdown: async (): Promise<void> => undefined,
  }
}
