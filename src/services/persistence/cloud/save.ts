import { Bytes, doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from '../../../lib/firestore';
import { handleFirestoreError, isQuotaExceededError, OperationType } from '../../../lib/firestoreError';
import { MAX_MESSAGE_CONTENT_LENGTH, MAX_VERSION_NOTE_LENGTH } from '../../../../shared/contracts';
import type { StoredSnapshot } from '../db';
import { withSeq } from '../messageOrder';
import { encodeVersionBody, VERSION_BODY_MAX_BYTES, type VersionBody } from '../versionBody';
import { FIRESTORE_LIMITS, type CloudMessageRecord } from './types';
import { clampString, isSafeDocId, isNotFoundError, isPermissionDeniedError } from './common';
import {
  syncedDocKeys,
  syncedProjectIds,
  syncedProjectMeta,
  fullyKnownProjects,
  draftStateCache,
  rememberSyncedKey,
  rememberSyncedProject,
  projectMetaSignature,
  writeCachedSnapshotBody,
  invalidateRecentProjects,
  syncedKey,
  projectCacheKey,
  clearProjectSyncCache,
} from './syncCache';
import { loadCloudSnapshotBody, loadCompleteCloudProject } from './load';
import { isDeletedCloudProject } from './deleteProject';

/** The shared fields exactly as `saveCloudProjectBundle` stores them. */
export function toCloudMeta(title: string, isPublic: boolean, liveSnapshotId: string | null) {
  return {
    title: clampString(title.trim() || 'Nový projekt', FIRESTORE_LIMITS.TITLE_MAX),
    isPublic: Boolean(isPublic),
    liveSnapshotId: liveSnapshotId && isSafeDocId(liveSnapshotId) ? liveSnapshotId : null,
  };
}

interface PendingBatchOp {
  apply: (batch: ReturnType<typeof writeBatch>) => void;
  cacheKey?: string;
  bytes?: number;
}

async function commitChunkedOps(ops: PendingBatchOp[]): Promise<void> {
  const chunks: PendingBatchOp[][] = [];
  let bytes = 0;
  for (const op of ops) {
    const current = chunks[chunks.length - 1];
    bytes += op.bytes ?? 0;
    if (!current || current.length >= FIRESTORE_LIMITS.BATCH_MAX_OPS || bytes > FIRESTORE_LIMITS.BATCH_MAX_BYTES) {
      chunks.push([op]);
      bytes = op.bytes ?? 0;
    } else {
      current.push(op);
    }
  }
  for (const chunk of chunks) {
    const batch = writeBatch(db);
    for (const op of chunk) {
      op.apply(batch);
    }
    await batch.commit();
    for (const op of chunk) {
      if (op.cacheKey) rememberSyncedKey(op.cacheKey);
    }
  }
}

/**
 * Saves project metadata plus any unsynced messages and split snapshot metadata/body docs
 * in atomic chunked writeBatches. Avoids re-reading existing project docs after first sync.
 */
export async function saveCloudProjectBundle(
  uid: string,
  payload: {
    projectId: string;
    title: string;
    isPublic: boolean;
    liveSnapshotId: string | null;
    messages: CloudMessageRecord[];
    snapshots: StoredSnapshot[];
    clearHomeDraft?: boolean;
  },
  repeated = false,
): Promise<{ ok: true } | { ok: false; quotaExceeded?: boolean; deleted?: boolean; message: string }> {
  if (!isSafeDocId(uid) || !isSafeDocId(payload.projectId)) {
    return { ok: false, message: 'Neplatný identifikátor projektu alebo účtu.' };
  }

  const projectRef = doc(db, 'users', uid, 'projects', payload.projectId);
  const projectPath = `users/${uid}/projects/${payload.projectId}`;
  const pCacheKey = projectCacheKey(uid, payload.projectId);
  const deletedElsewhere = {
    ok: false,
    deleted: true,
    message: 'Tento projekt bol vymazaný na inom zariadení.',
  } as const;

  try {
    let projectExists = syncedProjectIds.has(pCacheKey);
    if (!projectExists) {
      const existingProject = await getDoc(projectRef);
      if (existingProject.exists()) {
        projectExists = true;
        const d = existingProject.data();
        const existingSig = projectMetaSignature(
          String(d.title ?? 'Nový projekt'),
          Boolean(d.isPublic),
          typeof d.liveSnapshotId === 'string' ? d.liveSnapshotId : null,
        );
        rememberSyncedProject(uid, payload.projectId, existingSig);
      } else if (await isDeletedCloudProject(uid, payload.projectId)) {
        return deletedElsewhere;
      }
    }

    if (!projectExists) {
      fullyKnownProjects.add(pCacheKey);
    } else if (
      !fullyKnownProjects.has(pCacheKey) &&
      (payload.messages.some(m => !syncedDocKeys.has(syncedKey(uid, payload.projectId, 'msg', m.id))) ||
        payload.snapshots.some(s => !syncedDocKeys.has(syncedKey(uid, payload.projectId, 'snap', s.id))))
    ) {
      // Rewriting an existing immutable doc is refused by the rules and would fail the whole batch,
      // so learn which ids the cloud already has first.
      await loadCompleteCloudProject(uid, payload.projectId);
    }

    // What Firestore cannot hold stays on this device and is reported, never shortened.
    const tooBig: string[] = [];
    const bodies = new Map<string, NonNullable<Awaited<ReturnType<typeof encodeVersionBody>>>>();
    const skipped = new Set<string>();
    for (const snap of payload.snapshots) {
      if (!isSafeDocId(snap.id)) continue;
      const bodyKey = syncedKey(uid, payload.projectId, 'body', snap.id);
      // Metadata came from the cloud but the body was never opened here: check before writing it again.
      if (snap.html && !syncedDocKeys.has(bodyKey) && syncedDocKeys.has(syncedKey(uid, payload.projectId, 'snap', snap.id))) {
        await loadCloudSnapshotBody(uid, payload.projectId, snap.id);
      }
      if (!snap.html || syncedDocKeys.has(bodyKey)) continue;
      const encoded = snap.prompt.trim().length <= MAX_VERSION_NOTE_LENGTH ? await encodeVersionBody(snap) : null;
      if (encoded) {
        bodies.set(snap.id, encoded);
      } else {
        tooBig.push(`verzia v${snap.v}`);
        skipped.add(snap.id);
      }
    }

    const { title, liveSnapshotId } = toCloudMeta(payload.title, payload.isPublic, payload.liveSnapshotId);
    const liveSnapId = liveSnapshotId && !skipped.has(liveSnapshotId) ? liveSnapshotId : null;
    const nextMetaSig = projectMetaSignature(title, Boolean(payload.isPublic), liveSnapId);
    const metadataChanged = !projectExists || syncedProjectMeta.get(pCacheKey) !== nextMetaSig;
    const ops: PendingBatchOp[] = [];

    if (!projectExists) {
      ops.push({
        apply: batch =>
          batch.set(projectRef, {
            id: payload.projectId,
            ownerId: uid,
            title,
            isPublic: Boolean(payload.isPublic),
            ...(liveSnapId ? { liveSnapshotId: liveSnapId } : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
      });
    }

    for (const msg of withSeq(payload.messages)) {
      if (!isSafeDocId(msg.id)) continue;
      const key = syncedKey(uid, payload.projectId, 'msg', msg.id);
      if (syncedDocKeys.has(key)) continue;
      const content = msg.text.trim();
      if (!content) continue;
      if (content.length > MAX_MESSAGE_CONTENT_LENGTH) {
        tooBig.push('jedna správa');
        continue;
      }
      const msgRef = doc(db, 'users', uid, 'projects', payload.projectId, 'messages', msg.id);
      ops.push({
        cacheKey: key,
        apply: batch =>
          batch.set(msgRef, {
            id: msg.id,
            projectId: payload.projectId,
            ownerId: uid,
            role: msg.role,
            content,
            seq: msg.seq,
            createdAt: serverTimestamp(),
          }),
      });
    }

    // Filter unsynced snapshots and write compact metadata + separate immutable HTML body.
    const writtenBodies: Array<{ key: string; body: VersionBody }> = [];
    for (const snap of payload.snapshots) {
      if (!isSafeDocId(snap.id) || skipped.has(snap.id)) continue;
      const metaKey = syncedKey(uid, payload.projectId, 'snap', snap.id);
      const bodyKey = syncedKey(uid, payload.projectId, 'body', snap.id);

      const metaInCloud = syncedDocKeys.has(metaKey);
      if (!metaInCloud) {
        const prompt = snap.prompt.trim() || 'Návrh projektu';
        const kind = clampString(snap.kind.trim() || 'saas', 64);
        const time = clampString(snap.time.trim() || '00:00', 32);
        const snapRef = doc(db, 'users', uid, 'projects', payload.projectId, 'snapshots', snap.id);
        ops.push({
          cacheKey: metaKey,
          apply: batch =>
            batch.set(snapRef, {
              id: snap.id,
              projectId: payload.projectId,
              ownerId: uid,
              v: Math.max(1, Math.min(10000, Math.round(snap.v))),
              prompt,
              kind,
              time,
              pinned: Boolean(snap.pinned),
              ...(snap.parentId && isSafeDocId(snap.parentId) ? { parentId: snap.parentId } : {}),
              createdAt: serverTimestamp(),
            }),
        });
      }

      const encoded = bodies.get(snap.id);
      if (encoded) {
        const bodyRef = doc(db, 'users', uid, 'projects', payload.projectId, 'snapshotBodies', snap.id);
        writtenBodies.push({ key: bodyKey, body: { html: snap.html, sourceFiles: snap.sourceFiles } });
        ops.push({
          cacheKey: bodyKey,
          bytes: VERSION_BODY_MAX_BYTES,
          apply: batch =>
            batch.set(bodyRef, {
              id: snap.id,
              projectId: payload.projectId,
              ownerId: uid,
              ...('gz' in encoded ? { html: '', gz: Bytes.fromUint8Array(encoded.gz) } : encoded),
              createdAt: serverTimestamp(),
            }),
        });
      }
    }

    // Only update project metadata when it actually changed or new child writes occurred (avoids no-op writes).
    if (projectExists && (metadataChanged || ops.length > 0)) {
      ops.unshift({
        apply: batch =>
          batch.update(projectRef, {
            title,
            isPublic: Boolean(payload.isPublic),
            ...(liveSnapId ? { liveSnapshotId: liveSnapId } : {}),
            updatedAt: serverTimestamp(),
          }),
      });
    }

    // Optionally remove the consumed Home draft inside the same atomic batch.
    if (payload.clearHomeDraft && draftStateCache.get(uid)?.exists !== false) {
      const draftRef = doc(db, 'users', uid, 'drafts', 'current');
      ops.push({
        apply: batch => batch.delete(draftRef),
      });
    }

    const result = (): { ok: true } | { ok: false; message: string } =>
      tooBig.length === 0
        ? { ok: true }
        : {
            ok: false,
            message: `Do cloudu sa nezmestí ${tooBig.join(', ')}. Ostáva len v tomto zariadení, zálohuj si projekt cez Export.`,
          };
    if (ops.length === 0) {
      return result();
    }

    await commitChunkedOps(ops);
    rememberSyncedProject(uid, payload.projectId, nextMetaSig);
    invalidateRecentProjects(uid);
    for (const item of writtenBodies) {
      writeCachedSnapshotBody(item.key, item.body);
    }
    if (payload.clearHomeDraft) {
      draftStateCache.set(uid, { exists: false, signature: '' });
    }
    return result();
  } catch (error) {
    if (isQuotaExceededError(error)) {
      return {
        ok: false,
        quotaExceeded: true,
        message: 'Denná kvóta databázy bola prekročená. Skúste to znova po resete (polnoc Pacific).',
      };
    }
    if (isNotFoundError(error) || isPermissionDeniedError(error)) {
      clearProjectSyncCache(uid, payload.projectId);
      if (await isDeletedCloudProject(uid, payload.projectId).catch(() => false)) return deletedElsewhere;
      if (!repeated && isPermissionDeniedError(error)) {
        // See refusedButGone: put the batch together again from what the cloud really has, usually nothing is left.
        if (payload.clearHomeDraft) {
          const draft = await getDoc(doc(db, 'users', uid, 'drafts', 'current')).catch(() => null);
          if (draft) draftStateCache.set(uid, { exists: draft.exists(), signature: '' });
        }
        return saveCloudProjectBundle(uid, payload, true);
      }
    }
    handleFirestoreError(error, OperationType.WRITE, projectPath);
  }
}
