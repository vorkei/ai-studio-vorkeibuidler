# Mapa súborov VORKEI pre AI Studio

Zdroj: produkčný server, verzia `5f9dc00`. Opravy z otvoreného PR #67 tu ešte nie sú.
Názvy v ľavom stĺpci sú zo zadania. Vpravo je skutočný súbor v projekte. Nové súbory s názvami zľava nevytváraj, uprav existujúce.

| Žiadané | Skutočný súbor |
|---|---|
| shared/contracts.ts | `shared/projectSchema.ts`, `shared/conversation.ts`, `shared/projectStorage.ts`, `shared/agentJobs.ts`, `shared/publish.ts` |
| shared/aiModels.ts | `shared/aiModels.ts`; ceny `server/usage/pricing.ts` |
| shared/vfs.ts | `src/lib/vfs/index.ts`, `src/lib/vfs/filesFor.ts`; kontrola ciest `server/security/pathGuard.ts` |
| server/index.ts | `server/index.ts` (Hono, nie Express), `server/production.ts`, `server/security/rateLimit.ts` |
| server/auth.ts, server/session.ts | `server/auth/routes.ts`, `server/auth/middleware.ts`, `server/auth/tokens.ts`, `server/security/sessionStore.ts` |
| server/ai/orchestrator.ts | `server/agent/run.ts`, `server/agent/worker.ts`, `server/agent/autofix.ts`, `server/agent/patches.ts` |
| server/ai/stream.ts | `server/index.ts` (SSE), `server/agent/jobs.ts`; klient `src/services/ai/client.ts`, `src/services/ai/streamRecovery.ts`, `src/services/ai/jobClient.ts` |
| server/ai/quota.ts | `server/security/quotaStore.ts`, `server/security/generationQuota.ts`, `server/usage/store.ts` |
| server/ai/prompts/ | `server/agent/prompts.ts`, `server/agent/schemas.ts` |
| server/sandbox/manager.ts | `server/sandbox/executor.ts`, `server/sandbox/dockerCompiler.ts`, `server/sandbox/queue.ts` |
| server/sandbox/fsSync.ts | NEEXISTUJE; súbory idú v požiadavke, overuje ich `server/sandbox/policy.ts` |
| server/sandbox/runner.ts | `server/sandbox/runner.ts`, `server/sandbox/builder.ts` (iba kompilácia cez esbuild, bez npm install a dev servera) |
| server/preview/proxy.ts | NEEXISTUJE; náhľad je iframe so `srcDoc` v `src/features/workspace/Workspace.tsx` |
| server/db/schema.ts | `server/migrations/` (SQL), `server/db/migrate.ts`, `server/db/pool.ts` |
| server/db/projectsRepo.ts | `server/projects/routes.ts`, `server/projects/schema.ts`, `server/projects/storage.ts` |
| projectStore.ts | `src/services/persistence/projectStore.ts`, `src/services/projects/client.ts`, `src/services/projects/workspace.ts` |
| recovery.ts | `src/services/persistence/recovery.ts` |
| useAppStore.ts | `src/stores/useAppStore.ts` |
| ChatContext.tsx, MessageList.tsx | NEEXISTUJÚ samostatne; chat je v `src/features/workspace/Workspace.tsx` |
| Composer.tsx | NEEXISTUJE samostatne; `src/features/workspace/Workspace.tsx`, `src/features/landing/LandingPage.tsx`, `src/components/AiModelMenu.tsx` |
| PreviewPane.tsx | `src/features/workspace/Workspace.tsx`, `src/features/workspace/previewCheck.ts`, `src/features/workspace/PreviewCheckNotice.tsx`, `src/components/MobileTabs.tsx` |
| CodeEditor.tsx, DiffViewer.tsx | `src/features/workspace/SourceEditor.tsx` (CodeMirror), `src/features/workspace/CodePane.tsx`, `src/features/editor/CodeEditorPane.tsx`, `src/features/workspace/ProjectDiff.tsx`, `src/features/workspace/ProposalDiff.tsx` |
| HistoryTimeline.tsx | NEEXISTUJE samostatne; `src/features/workspace/Workspace.tsx`, `src/features/editor/EditorDashboard.tsx` |
| server/integrations/github.ts | `server/integrations/github.ts`, `server/integrations/githubExporter.ts`, `server/integrations/githubImporter.ts`, `server/routes/githubCloud.ts` |
| server/deploy/publisher.ts | `server/publish/service.ts`, `server/publish/routes.ts`, `server/publish/router.ts`, `server/publish/rollback.ts` |
| AppShell.tsx | `src/app/AppShell.tsx` |
| ErrorBoundary.tsx | NEEXISTUJE |
| testy/ | `tests/unit/`, `tests/integration/`, `tests/e2e/`, `tests/helpers/` |

Nie je v balíku: `.env` súbory, `node_modules`, `apps/mobile`, `deploy`, `scripts`, `tests/fixtures/evals` a `tests/unit/share-link.test.tsx` (obsahuje adresu servera). Testy, ktoré tieto časti potrebujú, tu neprejdú.
