# Security Spec — VORKEI Firestore Rules (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Owner Isolation**: Every path lives under `/users/{userId}/...` and requires `request.auth != null`, `request.auth.uid == userId`, and `request.auth.token.email_verified == true` — including projects with `isPublic: true`.
2. **PII Isolation**: User email, display name, and photoURL live strictly in `/users/{userId}/private/{docId}` with `allow list: if false;` and zero cross-user read access.
3. **Minimal Surface on Drafts**: `/users/{userId}/drafts/{draftId}` only allows direct operations on `current` (`allow list: if false;`).
4. **Master Gate**: Messages, snapshots, and snapshot bodies under `/users/{userId}/projects/{projectId}/...` require the parent project document to exist (in the same atomic batch via `existsAfter`/`getAfter`) and belong to `request.auth.uid`.
5. **Compact Snapshot Metadata**: New `snapshots` metadata documents (`create`) MUST NOT contain inline `html`; HTML bodies live strictly in immutable `snapshotBodies` (`allow update: if false;`).
6. **Immutable Ownership & Timestamps**: `ownerId`, `ownerScope`, `projectId`, and `createdAt` cannot change after create; `createdAt`, `updatedAt`, and `savedAt` must equal `request.time`.
7. **Bounded Sizes & Strict Keys**: Every string enforces `.size()`. Text limits are three times the character limits in `shared/contracts/schemas.ts`, so they hold for Slovak diacritics whether `size()` counts characters or UTF-8 bytes; `create` uses `hasAll` + `hasOnly` and `update` uses action-based `affectedKeys().hasOnly(...)` wrapped by `isValid[Entity](incoming())`.
8. **Denial-of-Wallet Evaluation Order**: Auth -> Static Validation (`isValidId`, `isValid[Entity]`) -> Relational Validation (`existsAfter`/`getAfter`).
9. **Deleted Projects Stay Deleted**: `/users/{userId}/deletedProjects/{projectId}` is written before a project is removed. While it exists, no project, message, snapshot or body with that id can be created or updated, so an old offline copy cannot bring the project back.

## 2. Adversarial Payloads (All MUST fail with PERMISSION_DENIED)
1. Unauthenticated read of `/users/u1/projects/p1`.
2. Cross-user read of `/users/u1/private/profile` by `u2`.
3. Unverified email (`email_verified: false`) writing `/users/u1/projects/p1`.
4. Identity spoofing: `u1` creating `/users/u1/projects/p1` with `ownerId: "u2"`.
5. Shadow field injection: creating project with extra `"isAdmin": true`.
6. Invalid ID poisoning: document ID containing spaces or > 128 chars.
7. Timestamp forgery: `createdAt` set to client date instead of `request.time`.
8. Immutable field update: changing `ownerId` or `createdAt` on an existing project.
9. Value poisoning: updating `title` to a 500-char string (exceeds `160`).
10. Orphaned message: creating message under nonexistent `projectId`.
11. Cross-user draft leak: `u2` reading or listing `/users/u1/drafts`.
12. Oversized snapshot body html (> 921600) or negative version `v: -1`.
13. Inline `html` field injected during `create` on `/users/u1/projects/p1/snapshots/s1`.
14. Collection `list` query on `/users/u1/drafts` even by owner `u1`.
15. Cross-user read/list of `/users/u1/projects/p1` when `isPublic: true`.
16. Any `update` mutation against immutable `/users/u1/projects/p1/snapshotBodies/s1`.
17. Creating or updating `/users/u1/projects/p1` or its children while `/users/u1/deletedProjects/p1` exists.
