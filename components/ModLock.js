import { useState } from 'react';
import { addKey, unlock } from '@/lib/modApi';
import dash from '../styles/modDashboard.module.css';
import styles from '../styles/modLock.module.css';

const message = (error) => {
  if (error.name === 'NotAllowedError') return 'Cancelled or timed out. Try again.';
  if (error.name === 'InvalidStateError') return 'That key is already added.';
  return error.message;
};

// Runs a passkey prompt from a button and reports how it went.
function useKeyPrompt(run, onDone) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const go = async () => {
    setBusy(true); setError(null);
    try { await run(); onDone(); } catch (e) { setError(message(e)); }
    setBusy(false);
  };
  return { busy, error, go };
}

/** Covers the mod dashboard until a passkey or security key unlocks it. */
export function ModLock({ enrolled, onUnlocked }) {
  const { busy, error, go } = useKeyPrompt(enrolled ? unlock : addKey, onUnlocked);
  return (
    <div className={styles.screen} role="dialog" aria-modal="true" aria-labelledby="modLockTitle">
      <div className={styles.card}>
        <h1 id="modLockTitle">{enrolled ? 'Unlock the mod dashboard' : 'Protect the mod dashboard'}</h1>
        <p>{enrolled
          ? 'Use your passkey or security key.'
          : 'Add a passkey or security key to continue. You will need it each time you open the dashboard.'}</p>
        <button className={dash.approveBtn} onClick={go} disabled={busy} autoFocus>
          {busy ? 'Waiting for your key...' : enrolled ? 'Unlock' : 'Add a key'}
        </button>
        {error && <p className={styles.error} role="alert">{error}</p>}
      </div>
    </div>
  );
}

/** Adds a backup key from an unlocked dashboard. */
export function AddKeyButton() {
  const [added, setAdded] = useState(false);
  const { busy, error, go } = useKeyPrompt(addKey, () => setAdded(true));
  return (
    <div className={styles.addKey}>
      {error && <span className={styles.error} role="alert">{error}</span>}
      <button className={dash.refreshBtn} onClick={() => { setAdded(false); go(); }} disabled={busy}>
        {busy ? 'Waiting for your key...' : added ? 'Backup key added' : 'Add a backup key'}
      </button>
    </div>
  );
}
