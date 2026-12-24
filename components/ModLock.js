import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { addApp, addKey, modStatus, startApp, unlock, unlockWithApp } from '@/lib/modApi';
import dash from '../styles/modDashboard.module.css';
import styles from '../styles/modLock.module.css';

const message = (error) => {
  if (error.name === 'NotAllowedError') return 'Cancelled or timed out. Try again.';
  if (error.name === 'InvalidStateError') return 'That key is already added.';
  return error.message;
};

// Runs one step from a button and reports how it went.
function useStep(run, onDone) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const go = async (...args) => {
    setBusy(true); setError(null);
    try { onDone(await run(...args)); } catch (e) { setError(message(e)); }
    setBusy(false);
  };
  return { busy, error, go };
}

const ErrorText = ({ children }) => (children ? <p className={styles.error} role="alert">{children}</p> : null);

function CodeForm({ label, button, run, onDone }) {
  const [code, setCode] = useState('');
  const { busy, error, go } = useStep(run, onDone);
  return (
    <form className={styles.codeForm} onSubmit={(e) => { e.preventDefault(); go(code); setCode(''); }}>
      <label htmlFor="modCode">{label}</label>
      <div className={styles.codeRow}>
        <input
          id="modCode" className={styles.code} value={code} autoComplete="one-time-code" inputMode="numeric" placeholder="000000"
          onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        />
        <button className={dash.approveBtn} disabled={busy || code.length !== 6}>{busy ? 'Checking...' : button}</button>
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

// setup: what startApp returned, plus the QR image
function AppSetup({ setup, onDone, onCancel }) {
  return (
    <>
      <h1 id="modLockTitle">Set up an authenticator app</h1>
      <p>Scan this with an app like Google Authenticator, Authy or 1Password.</p>
      <img className={styles.qr} src={setup.qr} alt="QR code for your authenticator app" width={200} height={200} />
      <p className={styles.small}>Can&apos;t scan it? Enter this key: <code>{setup.secret.match(/.{4}/g).join(' ')}</code></p>
      <CodeForm label="Then enter the 6-digit code it shows" button="Confirm" run={code => addApp(setup.challengeId, code)} onDone={onDone} />
      <button className={styles.link} onClick={onCancel}>Cancel</button>
    </>
  );
}

const beginApp = async () => {
  const setup = await startApp();
  return { ...setup, qr: await QRCode.toDataURL(setup.uri, { width: 400, margin: 2 }) };
};

const Screen = ({ children }) => (
  <div className={styles.screen} role="dialog" aria-modal="true" aria-labelledby="modLockTitle">
    <div className={styles.card}>{children}</div>
  </div>
);

/** Covers the mod dashboard until a passkey, security key or authenticator app unlocks it. */
export function ModLock({ status, onUnlocked }) {
  const [setup, setSetup] = useState(null);
  const { enrolled } = status;
  // An API from before authenticator apps only sends enrolled.
  const hasKey = status.hasKey ?? enrolled;
  const key = useStep(enrolled ? unlock : addKey, onUnlocked);
  const app = useStep(beginApp, setSetup);

  if (setup) return <Screen><AppSetup setup={setup} onDone={onUnlocked} onCancel={() => setSetup(null)} /></Screen>;
  if (!enrolled) {
    return (
      <Screen>
        <h1 id="modLockTitle">Protect the mod dashboard</h1>
        <p>Add a passkey, security key or authenticator app to continue. You will need it each time you open the dashboard.</p>
        <div className={styles.choices}>
          <button className={dash.approveBtn} onClick={() => key.go()} disabled={key.busy || app.busy} autoFocus>
            {key.busy ? 'Waiting for your key...' : 'Add a passkey or security key'}
          </button>
          <button className={dash.refreshBtn} onClick={() => app.go()} disabled={key.busy || app.busy}>Use an authenticator app</button>
        </div>
        <ErrorText>{key.error || app.error}</ErrorText>
      </Screen>
    );
  }
  return (
    <Screen>
      <h1 id="modLockTitle">Unlock the mod dashboard</h1>
      {hasKey && (
        <>
          <p>Use your passkey or security key.</p>
          <button className={dash.approveBtn} onClick={() => key.go()} disabled={key.busy} autoFocus>
            {key.busy ? 'Waiting for your key...' : 'Unlock'}
          </button>
          <ErrorText>{key.error}</ErrorText>
        </>
      )}
      {hasKey && status.hasApp && <div className={styles.or}>or</div>}
      {status.hasApp && <CodeForm label="Enter the code from your authenticator app" button="Unlock" run={unlockWithApp} onDone={onUnlocked} />}
    </Screen>
  );
}

/** Adds another key, or an authenticator app, from an unlocked dashboard. */
export function AddBackup() {
  const [added, setAdded] = useState(null);
  const [hasApp, setHasApp] = useState(true); // hides the button until we know
  const [setup, setSetup] = useState(null);
  const key = useStep(addKey, () => setAdded('Backup key added'));
  const app = useStep(beginApp, setSetup);

  useEffect(() => { modStatus().then(s => setHasApp(s.hasApp ?? true)).catch(() => {}); }, []);

  return (
    <div className={styles.addKey}>
      {setup && (
        <Screen>
          <AppSetup setup={setup} onCancel={() => setSetup(null)} onDone={() => { setSetup(null); setHasApp(true); setAdded('Authenticator app added'); }} />
        </Screen>
      )}
      <span role="status">{added}</span>
      <ErrorText>{key.error || app.error}</ErrorText>
      {!hasApp && (
        <button className={dash.refreshBtn} onClick={() => { setAdded(null); app.go(); }} disabled={app.busy}>Add an authenticator app</button>
      )}
      <button className={dash.refreshBtn} onClick={() => { setAdded(null); key.go(); }} disabled={key.busy}>
        {key.busy ? 'Waiting for your key...' : 'Add a backup key'}
      </button>
    </div>
  );
}
