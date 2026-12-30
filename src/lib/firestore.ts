import { connectFirestoreEmulator, doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { app, E2E, firestoreDatabaseId } from './firebase';

export const db = E2E ? getFirestore(app) : getFirestore(app, firestoreDatabaseId);
if (E2E) connectFirestoreEmulator(db, '127.0.0.1', 8085);

let connectionChecked = false;

export async function testConnection(): Promise<void> {
  if (connectionChecked) return;
  connectionChecked = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
