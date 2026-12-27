import { useEffect, useState } from 'react';
import { addApp, modStatus, startApp, turnOff, unlockWithApp } from '@/lib/modApi';
import QrCode from './ui/QrCode';
import dash from '../styles/modDashboard.module.css';
import styles from '../styles/modLock.module.css';

// Runs one step from a button and reports how it went.
function useStep(run, onDone) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const go = async (...args) => {
    setBusy(true); setError(null);
    try { onDone(await run(...args)); } catch (e) { setError(e.message); }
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

export function ModLock({ onUnlocked }) {
  return (
    <Screen>
      <h1 id="modLockTitle">Unlock the mod dashboard</h1>
      <CodeForm label="Enter the code from your authenticator app" button="Unlock" run={unlockWithApp} onDone={onUnlocked} />
    </Screen>
  );
}

/** Optional 2FA, from an open dashboard. */
export function TwoFactor() {
  const [status, setStatus] = useState(null); // hides the buttons until we know
  const [note, setNote] = useState(null);
  const [setup, setSetup] = useState(null);
  const refresh = () => modStatus().then(setStatus).catch(() => {});
  const done = (text) => { setSetup(null); setNote(text); refresh(); };
  const app = useStep(startApp, setSetup);
  const off = useStep(turnOff, () => done('2FA is off'));
  const busy = app.busy || off.busy;
  const start = (step) => { setNote(null); step.go(); };

  useEffect(() => { refresh(); }, []);

  if (!status) return null;
  return (
    <div className={styles.twoFactor}>
      {setup && <Screen><AppSetup setup={setup} onCancel={() => setSetup(null)} onDone={() => done('Authenticator app added')} /></Screen>}
      <span role="status">{note}</span>
      <ErrorText>{app.error || off.error}</ErrorText>
      {!status.enrolled ? (
        <>
          <span>2FA (optional)</span>
          <button className={dash.refreshBtn} onClick={() => start(app)} disabled={busy}>Add an authenticator app</button>
        </>
      ) : (
        <button
          className={dash.refreshBtn} disabled={busy}
          onClick={() => { if (window.confirm('Turn off 2FA and unlink your authenticator app from the mod dashboard?')) start(off); }}
        >
          Turn off 2FA
        </button>
      )}
    </div>
  );
}
