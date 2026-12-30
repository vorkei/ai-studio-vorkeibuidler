import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  GoogleAuthProvider,
  signInWithCredential,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDocFromServer,
  getFirestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

// Browser tests run against local emulators; the production build drops every E2E branch.
const E2E = typeof import.meta.env !== 'undefined' && import.meta.env.VITE_E2E === '1';

const app = initializeApp(E2E ? { ...firebaseConfig, projectId: 'demo-vorkei' } : firebaseConfig);
export const db = E2E ? getFirestore(app) : getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
if (E2E) {
  connectFirestoreEmulator(db, '127.0.0.1', 8085);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  Object.assign(window, {
    __signIn: (sub: string) =>
      signInWithCredential(
        auth,
        GoogleAuthProvider.credential(
          JSON.stringify({ sub, email: `${sub}@example.com`, email_verified: true, name: `${sub} Test` }),
        ),
      ),
  });
}
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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
