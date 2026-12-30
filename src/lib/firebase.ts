import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  GoogleAuthProvider,
  signInWithCredential,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

// Browser tests run against local emulators; the production build drops every E2E branch.
export const E2E = typeof import.meta.env !== 'undefined' && import.meta.env.VITE_E2E === '1';

export const app = initializeApp(E2E ? { ...firebaseConfig, projectId: 'demo-vorkei' } : firebaseConfig);
export const { firestoreDatabaseId } = firebaseConfig;
export const auth = getAuth(app);
if (E2E) {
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
