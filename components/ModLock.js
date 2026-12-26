import { useEffect, useState } from 'react';
import { addApp, addKey, modStatus, startApp, turnOff, unlock, unlockWithApp } from '@/lib/modApi';
import QrCode from './ui/QrCode';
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

// setup: what startApp returned
function AppSetup({ setup, onDone, onCancel }) {
  return (
    <>
      <h1 id="modLockTitle">Set up an authenticator app</h1>
      <p>Scan this with an app like Google Authenticator, Authy or 1Password.</p>
      <QrCode className={styles.qr} value={setup.uri} label="QR code for your authenticator app" />
      <p className={styles.small}>Can&apos;t scan it? Enter this key: <code>{setup.secret.match(/.{4}/g).join(' ')}</code></p>
      <CodeForm label="Then enter the 6-digit code it shows" button="Confirm" run={code => addApp(setup.challengeId, code)} onDone={onDone} />
      <button className={styles.link} onClick={onCancel}>Cancel</button>
    </>
  );
}

const Screen = ({ children }) => (
  <div className={styles.screen} role="dialog" aria-modal="true" aria-labelledby="modLockTitle">
    <div className={styles.card}>{children}</div>
  </div>
);

/** For mods with 2FA on: covers the dashboard until a passkey, security key or authenticator app unlocks it. */
export function ModLock({ status, onUnlocked }) {
  // An API from before authenticator apps only sends enrolled.
  const hasKey = status.hasKey ?? status.enrolled;
  const key = useStep(unlock, onUnlocked);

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

/** Optional 2FA, from an open dashboard: turn it on, add a backup, or turn it off. */
export function TwoFactor() {
  const [status, setStatus] = useState(null); // hides the buttons until we know
  const [note, setNote] = useState(null);
  const [setup, setSetup] = useState(null);
  const refresh = () => modStatus().then(setStatus).catch(() => {});
  const done = (text) => { setSetup(null); setNote(text); refresh(); };
  const key = useStep(addKey, () => done('Key added'));
  const app = useStep(startApp, setSetup);
  const off = useStep(turnOff, () => done('2FA is off'));
  const busy = key.busy || app.busy || off.busy;
  const start = (step) => { setNote(null); step.go(); };

  useEffect(() => { refresh(); }, []);

  if (!status) return null;
  return (
    <div className={styles.addKey}>
      {setup && <Screen><AppSetup setup={setup} onCancel={() => setSetup(null)} onDone={() => done('Authenticator app added')} /></Screen>}
      <span role="status">{note}</span>
      <ErrorText>{key.error || app.error || off.error}</ErrorText>
      {!status.enrolled && <span>2FA (optional)</span>}
      {!status.hasApp && (
        <button className={dash.refreshBtn} onClick={() => start(app)} disabled={busy}>Add an authenticator app</button>
      )}
      <button className={dash.refreshBtn} onClick={() => start(key)} disabled={busy}>
        {key.busy ? 'Waiting for your key...' : status.enrolled ? 'Add a backup key' : 'Add a passkey or security key'}
      </button>
      {status.enrolled && (
        <button
          className={dash.refreshBtn} disabled={busy}
          onClick={() => { if (window.confirm('Turn off 2FA? This removes all your keys and your authenticator app.')) start(off); }}
        >
          Turn off 2FA
        </button>
      )}
    </div>
  );
}
