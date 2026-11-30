import { useEffect, useState, useCallback } from 'react';
import dash from '../../styles/modDashboard.module.css';
import s from '../../styles/modPay.module.css';
import { REASONS } from '../../serverUtils/modPay/score.js';

// Mod dashboard "Earnings" tab. Mods see their own weekly amounts (amounts
// only, never work counts). Admins see the payouts page instead.

const money = c => `$${((c || 0) / 100).toFixed(2)}`;
const day = iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const monthName = key => {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};
const monthOf = iso => iso.slice(0, 7);
const share = sixths => ({ 6: '1', 3: '1/2', 2: '1/3' }[sixths] || `${sixths}/6`);
// '25', '25.5', '25.50' -> cents; anything else ('', '1,000', '$25', 'abc') -> null
const toCents = v => (/^\d+(\.\d{1,2})?$/.test(String(v).trim()) ? Math.round(Number(v) * 100) : null);

async function api(path, body) {
  const res = await fetch(window.cConfig.apiUrl + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.message || `Request failed (${res.status})`);
  return json;
}

// A button that needs a second click to act. Used for anything that moves money.
function ConfirmButton({ label, confirmLabel, onConfirm, primary, asLink }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!armed) { setArmed(true); return; }
    setBusy(true);
    await onConfirm();
    setBusy(false); setArmed(false);
  };
  const className = asLink ? s.link : armed && primary ? dash.approveBtn : dash.refreshBtn;
  return (
    <button className={className} onClick={go} onBlur={() => setArmed(false)} disabled={busy}>
      {busy ? 'Working...' : armed ? confirmLabel : label}
    </button>
  );
}

// ---------------------------------------------------------------- mod view

function DiscordLink({ secret, profile, onSaved }) {
  const [editing, setEditing] = useState(!profile.discordUsername);
  const [discord, setDiscord] = useState(profile.discordUsername || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const save = async () => {
    setSaving(true); setError(null);
    try {
      const r = await api('/api/mod/earnings', { secret, action: 'link', discordUsername: discord });
      onSaved(r.profile);
      setEditing(false);
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  };

  if (!editing) {
    return (
      <div className={s.details}>
        <span>Discord <b>{profile.discordUsername}</b>{!profile.discordConfirmed && <span className={s.muted}> (waiting for an admin to confirm)</span>}</span>
        <button className={s.link} onClick={() => setEditing(true)}>Edit</button>
      </div>
    );
  }
  return (
    <div className={s.form}>
      <input className={dash.usernameInput} value={discord} onChange={e => setDiscord(e.target.value)} placeholder="Discord username" maxLength={33} />
      <button className={dash.searchBtn} onClick={save} disabled={saving || !discord.trim()}>{saving ? 'Saving...' : 'Save'}</button>
      {error && <p className={s.error}>{error}</p>}
      <p className={s.muted}>Link your Discord to get paid for appeal tickets.</p>
    </div>
  );
}

const MONTH_STATUS = {
  paid: 'Paid',
  waiting: 'Waiting for approval',
  carried: 'Under $5, carried to next month',
};

function MyEarnings({ secret, me, setMe }) {
  const weeksByMonth = new Map();
  for (const w of me.weeks) {
    const key = monthOf(w.start);
    if (!weeksByMonth.has(key)) weeksByMonth.set(key, []);
    weeksByMonth.get(key).push(w);
  }

  return (
    <>
      {!me.hasEmail && (
        <p className={s.warning}>{"Your account has no email address, so we can't send your payouts. Ask an admin to add one."}</p>
      )}
      <DiscordLink secret={secret} profile={me.profile} onSaved={profile => setMe({ ...me, profile })} />
      {me.carriedCents > 0 && (
        <p className={s.muted}>You have {money(me.carriedCents)} carried over. It is paid once your total reaches $5.</p>
      )}
      {me.months.length === 0 ? (
        <div className={dash.noReports}><p>No earnings yet.</p></div>
      ) : (
        <table className={`${dash.activityTable} ${s.table}`}>
          <thead><tr><th>Week</th><th>Dashboard</th><th>Appeals</th><th>Total</th></tr></thead>
          <tbody>
            {me.months.map(m => {
              const weeks = weeksByMonth.get(m.month) || [];
              const earned = weeks.reduce((a, w) => a + w.dashboardCents + w.appealsCents, 0);
              return [
                <tr key={m.month} className={s.monthRow}>
                  <td>{monthName(m.month)}</td>
                  <td colSpan={2} className={s.status}>
                    {MONTH_STATUS[m.status] || ''}
                    {m.carriedInCents > 0 && <span className={s.muted}> (includes {money(m.carriedInCents)} carried)</span>}
                  </td>
                  <td>{money(m.cents ?? earned)}</td>
                </tr>,
                me.currentWeekStart && monthOf(me.currentWeekStart) === m.month && (
                  <tr key={`${m.month}-now`}><td>Week of {day(me.currentWeekStart)}</td><td colSpan={3} className={s.muted}>In progress</td></tr>
                ),
                ...me.notFinalWeekStarts.filter(ws => monthOf(ws) === m.month).reverse().map(ws => (
                  <tr key={ws}><td>Week of {day(ws)}</td><td colSpan={3} className={s.muted}>Not final yet</td></tr>
                )),
                ...weeks.map(w => (
                  <tr key={w.weekKey}>
                    <td>Week of {day(w.start)}</td>
                    <td>{money(w.dashboardCents)}</td>
                    <td>{money(w.appealsCents)}</td>
                    <td>{money(w.dashboardCents + w.appealsCents)}</td>
                  </tr>
                )),
              ];
            })}
          </tbody>
        </table>
      )}
    </>
  );
}

// -------------------------------------------------------------- admin view

function Settings({ secret, data, onSaved }) {
  const [dashboard, setDashboard] = useState((data.settings.next.dashboardCents / 100).toFixed(2));
  const [appeals, setAppeals] = useState((data.settings.next.appealsCents / 100).toFixed(2));
  const [campaign, setCampaign] = useState(data.settings.campaignId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const cur = data.settings.current;
  const typed = [toCents(dashboard), toCents(appeals)];
  const changesNext = typed.every(c => c != null) && (typed[0] !== cur.dashboardCents || typed[1] !== cur.appealsCents);

  const save = async () => {
    const dashboardCents = toCents(dashboard);
    const appealsCents = toCents(appeals);
    if (dashboardCents == null || appealsCents == null) { setError('Enter amounts like 25 or 25.50.'); return; }
    setSaving(true); setError(null);
    try {
      await api('/api/mod/payouts', { secret, action: 'settings', dashboardCents, appealsCents, campaignId: campaign.trim() });
      await onSaved();
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  };

  return (
    <details className={s.settings}>
      <summary>Settings</summary>
      <div className={s.form}>
        <label className={s.field}>Dashboard per week<input className={dash.usernameInput} value={dashboard} onChange={e => setDashboard(e.target.value)} inputMode="decimal" /></label>
        <label className={s.field}>Appeals per week<input className={dash.usernameInput} value={appeals} onChange={e => setAppeals(e.target.value)} inputMode="decimal" /></label>
        <label className={s.field}>Tremendous campaign<input className={dash.usernameInput} value={campaign} onChange={e => setCampaign(e.target.value)} placeholder="Campaign ID" /></label>
        <button className={dash.searchBtn} onClick={save} disabled={saving}>{saving ? 'Saving...' : 'Save'}</button>
        {error && <p className={s.error}>{error}</p>}
        <p className={s.muted}>
          This week: {money(cur.dashboardCents)} dashboard, {money(cur.appealsCents)} appeals.
          {changesNext && ` New amounts start the week of ${day(data.settings.nextFrom)}.`}
        </p>
      </div>
    </details>
  );
}

function PayoutAction({ payout, live, act }) {
  const held = payout.tremendousStatus && !['EXECUTED', 'SANDBOX'].includes(payout.tremendousStatus);
  const send = (label) => payout.email
    ? <ConfirmButton primary label={label} confirmLabel={`Send ${money(payout.cents)} to ${payout.email}`} onConfirm={() => act('approve', payout.id)} />
    : <span className={s.error}>No email on account</span>;

  if (payout.status === 'sent' && payout.sandbox) {
    return live ? send(`Send ${money(payout.cents)} for real`) : <span className={s.muted}>Sent in sandbox</span>;
  }
  if (payout.status === 'sent') {
    return (
      <>
        <span className={s.ok}>Sent{held && <span className={s.muted}> ({payout.tremendousStatus.toLowerCase()} in Tremendous)</span>}</span>
        {held && <button className={s.link} onClick={() => act('refresh', payout.id)}>Check status</button>}
      </>
    );
  }
  if (payout.status === 'sending' && !payout.stale) return <span className={s.muted}>Sending...</span>;
  // Unclear result, or a send that crashed mid-request: Retry resends the identical order.
  if (payout.status === 'unknown' || payout.status === 'sending') {
    return (
      <>
        {send('Retry')}
        <ConfirmButton asLink label="No order in Tremendous?" confirmLabel="Yes, mark failed" onConfirm={() => act('markFailed', payout.id)} />
      </>
    );
  }
  return send(payout.status === 'pending' ? `Approve ${money(payout.cents)}` : 'Retry');
}

function WeekDetail({ secret, weekKey }) {
  const [w, setW] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    api('/api/mod/payouts', { secret, action: 'week', weekKey }).then(setW).catch(e => setError(e.message));
  }, [secret, weekKey]);
  if (error) return <p className={s.error}>{error}</p>;
  if (!w) return <p className={s.muted}>Loading...</p>;

  const names = new Map(w.rows.map(r => [r.userId, r.username]));
  const skipped = w.detail.dashboard.filter(d => !d.counted);
  return (
    <div className={s.detail}>
      {!w.frozen && <p className={s.muted}>Not final. These numbers change until the week is frozen.</p>}
      <table className={`${dash.activityTable} ${s.table}`}>
        <thead><tr><th>Mod</th><th>Decisions</th><th>Tickets</th><th>Dashboard</th><th>Appeals</th></tr></thead>
        <tbody>
          {w.rows.length === 0 && <tr><td colSpan={5} className={s.muted}>Nobody earned this week.</td></tr>}
          {w.rows.map(r => (
            <tr key={r.userId}>
              <td>{r.username}</td>
              <td>{r.dashboardPoints} of {w.totals.dashboardPoints}</td>
              <td>{(r.appealSixths / 6).toFixed(2)} of {(w.totals.appealSixths / 6).toFixed(2)}</td>
              <td>{money(r.dashboardCents)}</td>
              <td>{money(r.appealsCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={s.muted}>Pots this week: {money(w.pots.dashboardCents)} dashboard, {money(w.pots.appealsCents)} appeals. A mod gets their share of each pot, rounded down to the cent.</p>

      <details className={s.more}>
        <summary>Appeal tickets ({w.detail.appeals.length})</summary>
        {w.detail.appeals.map(t => (
          <div key={t.ticketId} className={s.line} title={t.note}>
            <span>{t.wgUsername || t.ticketId}</span>
            <span className={s.muted}>{t.outcome}</span>
            <span>{t.credits.length ? t.credits.map(c => `${c.userId ? names.get(c.userId) || c.discordUsername : c.discordUsername} ${share(c.sixths)}${c.reason ? ' (unpaid)' : ''}`).join(', ') : 'Nobody credited'}</span>
          </div>
        ))}
      </details>

      <details className={s.more}>
        <summary>Not counted ({skipped.length})</summary>
        {skipped.map(d => (
          <div key={d.logId} className={s.line}>
            <span>{d.modName}</span>
            <span className={s.muted}>{d.actionType.replace(/_/g, ' ')} on {d.target}</span>
            <span>{REASONS[d.reason] || d.reason}</span>
          </div>
        ))}
      </details>
    </div>
  );
}

function Payouts({ secret }) {
  const [data, setData] = useState(null);
  const [month, setMonth] = useState(null);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async (m) => {
    try { setData(await api('/api/mod/payouts', { secret, action: 'overview', month: m || undefined })); } catch (e) { setError(e.message); }
  }, [secret]);
  useEffect(() => { load(month); }, [load, month]);

  const act = async (action, id, extra = {}) => {
    setError(null);
    try {
      const r = await api('/api/mod/payouts', { secret, action, ...(action === 'confirmLink' || action === 'unlink' ? { userId: id } : { payoutId: id }), ...extra });
      if (r.error) setError(r.error);
    } catch (e) { setError(e.message); }
    await load(month);
  };

  if (!data) return error ? <p className={s.error}>{error}</p> : <div className={dash.loadingText}>Loading...</div>;
  // The key was removed while this page was open.
  if (data.enabled === false) return <div className={dash.noReports}><p>Mod pay is off.</p></div>;

  return (
    <>
      <div className={dash.filterBar}>
        <select className={dash.filterSelect} value={data.month || ''} onChange={e => { setMonth(e.target.value); setOpen(null); }}>
          {data.months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
        {data.mode === 'sandbox' && <span className={s.muted}>Sandbox: approving sends no money</span>}
      </div>
      {error && <p className={s.error}>{error}</p>}

      <table className={`${dash.activityTable} ${s.table}`}>
        <thead><tr><th>Mod</th><th>Discord</th><th>Amount</th><th></th></tr></thead>
        <tbody>
          {data.payouts.length === 0 && (
            <tr><td colSpan={4} className={s.muted}>Payouts appear here once every week of the month is final.</td></tr>
          )}
          {data.payouts.map(p => (
            <tr key={p.id}>
              <td>{p.username}{!p.stillStaff && <span className={s.muted}> (no longer staff)</span>}</td>
              <td>{p.discordUsername || <span className={s.muted}>none</span>}</td>
              <td>{money(p.cents)}{p.carriedCents > 0 && <span className={s.muted}> incl. {money(p.carriedCents)} carried</span>}</td>
              <td className={s.actions}>
                <PayoutAction payout={p} live={data.mode === 'live'} act={act} />
                {p.error && <span className={s.error} title={p.error}>{p.status === 'unknown' ? 'Result unclear, retry is safe' : p.error}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.carried.length > 0 && (
        <p className={s.muted}>Under {money(data.minPayoutCents)}, carried to next month: {data.carried.map(c => `${c.username} ${money(c.cents)}`).join(', ')}</p>
      )}

      <table className={`${dash.activityTable} ${s.table}`}>
        <thead><tr><th>Week</th><th>Spent</th><th></th></tr></thead>
        <tbody>
          {data.weeks.map(w => [
            <tr key={w.weekKey}>
              <td>Week of {day(w.start)}</td>
              <td>{w.frozen ? `${money(w.spentCents)} of ${money(w.potCents)}` : <span className={s.muted}>{w.inProgress ? 'In progress' : 'Not final yet'}</span>}</td>
              <td className={s.actions}>
                <button className={s.link} onClick={() => setOpen(open === w.weekKey ? null : w.weekKey)}>{open === w.weekKey ? 'Hide' : 'How it was calculated'}</button>
              </td>
            </tr>,
            open === w.weekKey && (
              <tr key={`${w.weekKey}-d`}><td colSpan={3}><WeekDetail secret={secret} weekKey={w.weekKey} /></td></tr>
            ),
          ])}
        </tbody>
      </table>

      {data.links.length > 0 && (
        <table className={`${dash.activityTable} ${s.table}`}>
          <thead><tr><th>Mod</th><th>Discord</th><th></th></tr></thead>
          <tbody>
            {data.links.map(l => (
              <tr key={l.userId}>
                <td>{l.username || <span className={s.muted}>no longer staff</span>}</td>
                <td>{l.discordUsername}</td>
                <td className={s.actions}>
                  {l.confirmed
                    ? <span className={s.ok}>Confirmed</span>
                    : <ConfirmButton primary label="Confirm" confirmLabel={`${l.discordUsername} is ${l.username || 'this mod'}`} onConfirm={() => act('confirmLink', l.userId, { discordUsername: l.discordUsername })} />}
                  <ConfirmButton asLink label="Remove" confirmLabel="Yes, remove" onConfirm={() => act('unlink', l.userId)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Settings key={JSON.stringify(data.settings)} secret={secret} data={data} onSaved={() => load(month)} />
    </>
  );
}

export default function ModPayTab({ session, me, setMe }) {
  const secret = session?.token?.secret;
  return (
    <div className={dash.reportsSection}>
      {me.admin ? <Payouts secret={secret} /> : <MyEarnings secret={secret} me={me} setMe={setMe} />}
    </div>
  );
}
