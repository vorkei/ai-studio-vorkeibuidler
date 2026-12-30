import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import type { StoredProject, StoredSnapshot } from '../db';

export const FIRESTORE_LIMITS = {
  TITLE_MAX: 160,
  PROJECTS_PAGE: 15,
  MESSAGES_PAGE: 40,
  SNAPSHOTS_PAGE: 20,
  DELETE_CHUNK_DOCS: 150,
  BATCH_MAX_OPS: 400,
  /** Firestore accepts at most 10 MiB in one request. */
  BATCH_MAX_BYTES: 8 * 1024 * 1024,
} as const;

export type FirestoreCursor = QueryDocumentSnapshot<DocumentData>;

export interface CloudMessageRecord {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  done: boolean;
  /** Position in the conversation; old messages use the time they were saved. */
  seq?: number;
}

export interface CloudHomeDraft {
  ownerScope: string;
  projectId: string;
  projectTitle: string;
  promptDraft: string;
  savedAt: number;
  schemaVersion: number;
}

export interface CloudProjectsPage {
  projects: StoredProject[];
  lastDoc: FirestoreCursor | null;
  hasMore: boolean;
}

export interface CloudMessagesPage {
  messages: CloudMessageRecord[];
  lastDoc: FirestoreCursor | null;
  hasMore: boolean;
}

export interface CloudSnapshotsPage {
  snapshots: StoredSnapshot[];
  lastDoc: FirestoreCursor | null;
  hasMore: boolean;
}
