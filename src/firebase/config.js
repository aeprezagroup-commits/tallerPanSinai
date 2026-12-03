import { initializeApp } from 'firebase/app';
import { initializeFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getAuth } from 'firebase/auth';

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
  firebaseConfig.projectId &&
  firebaseConfig.apiKey !== 'TU_API_KEY_AQUI'
);

let app = null;
let db = null;
let storage = null;
let auth = null;

if (isFirebaseConfigured) {
  try {
    app = initializeApp(firebaseConfig);
    // En redes con proxy o antivirus el streaming de WebChannel se corta:
    // sale "Listen/channel 400" y "transport errored" en consola y los
    // cambios en vivo no llegan. Long polling es el mecanismo indicado
    // para ese caso (documentado por Firebase); cuesta unos ms más al
    // conectar pero evita cortes.
    db = initializeFirestore(app, { experimentalForceLongPolling: true });
    storage = getStorage(app);
    auth = getAuth(app);
  } catch (err) {
    console.warn('Error inicializando Firebase:', err);
  }
}

export { app, db, storage, auth };
export default app;
