# Security Spec — VORKEI Firestore Rules (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Owner Isolation**: Every path lives under `/users/{userId}/...` and requires `request.auth != null`, `request.auth.uid == userId`, and `request.auth.token.email_verified == true`.
2. **PII Isolation**: User email, display name, and photoURL live strictly in `/users/{userId}/private/{docId}` with zero cross-user read access.
3. **Master Gate**: Messages and snapshots under `/users/{userId}/projects/{projectId}/...` require the parent project document to exist and belong to `request.auth.uid`.
4. **Immutable Ownership & Timestamps**: `ownerId`, `ownerScope`, `projectId`, and `createdAt` cannot change after create; `createdAt`, `updatedAt`, and `savedAt` must equal `request.time`.
5. **Bounded Sizes & Strict Keys**: Every string enforces `.size()` matching `firebase-blueprint.json` and `shared/contracts/schemas.ts`; `create` uses `hasAll` + `hasOnly` and `update` uses action-based `affectedKeys().hasOnly(...)`.

## 2. Adversarial "Dirty Dozen" Payloads (All MUST fail with PERMISSION_DENIED)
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
12. Oversized snapshot html (> 500000 bytes) or negative version `v: -1`.
