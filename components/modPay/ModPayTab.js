import { useEffect, useState, useCallback, useRef } from 'react';
import dash from '../../styles/modDashboard.module.css';
import s from '../../styles/modPay.module.css';
import { REASONS } from '../../serverUtils/modPay/score.js';
import { modFetch } from '@/lib/modApi';

// Mod dashboard "Earnings" tab. Mods see their own weekly amounts (amounts
// only, never work counts). Admins see the payouts page instead, and can open
// any mod's page as that mod sees it (read only).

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
  const res = await modFetch(window.cConfig.apiUrl + path, {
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

// readOnly: an admin is looking at this mod's page. Same controls, all off.
function DiscordLink({ secret, profile, onSaved, readOnly }) {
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

  return (
    <>
      <h3 className={s.title}>Discord</h3>
      {!editing ? (
        <div className={s.details}>
          <b>@{profile.discordUsername}</b>
          {profile.discordConfirmed ? <span className={s.ok}>Confirmed</span> : <span className={s.wait}>Waiting for an admin</span>}
          <button className={s.link} onClick={() => setEditing(true)} disabled={readOnly}>Edit</button>
        </div>
      ) : (
        <div className={s.form}>
          <input className={dash.usernameInput} value={discord} onChange={e => setDiscord(e.target.value)} placeholder="Discord username" maxLength={33} disabled={readOnly} />
          <button className={dash.searchBtn} onClick={save} disabled={readOnly || saving || !discord.trim()}>{saving ? 'Saving...' : 'Save'}</button>
          {error && <p className={s.error}>{error}</p>}
          <p className={s.wait}>Not linked. Appeals are not paid without it.</p>
        </div>
      )}
    </>
  );
}

const MONTH_STATUS = {
  paid: 'Paid',
  waiting: 'Waiting for approval',
  carried: 'Under $5, carried to next month',
};

function WeekCells({ week, estimated, inProgress }) {
  const { start, dashboardCents, appealsCents } = week;
  return (
    <>
      <td>
        Week of {day(start)}
        {estimated && dashboardCents != null && (
          <small className={s.estimate} title="Based on credited work so far. Final amounts can change.">
            {inProgress ? 'In progress estimate' : 'Estimate under review'}
          </small>
        )}
      </td>
      {dashboardCents == null
        ? <td colSpan={3} className={s.muted}>{inProgress ? 'In progress' : 'Not final yet'}</td>
        : <><td>{money(dashboardCents)}</td><td>{money(appealsCents)}</td><td>{money(dashboardCents + appealsCents)}</td></>}
    </>
  );
}

// Fetch on opening Earnings so decisions made since opening the dashboard count.
function MyEarnings({ secret, asUserId }) {
  const [me, setMe] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let stale = false;
    api('/api/mod/earnings', { secret, action: 'me', asUserId })
      .then(r => { if (!stale) setMe(r); })
      .catch(e => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [secret, asUserId]);
  if (error) return <p className={s.error}>{error}</p>;
  if (!me) return <div className={dash.loadingText}>Loading...</div>;
  if (!me.enabled) return <div className={dash.noReports}><p>Mod pay is off.</p></div>;

  const pending = me.estimates || [me.currentWeekStart, ...me.notFinalWeekStarts.slice().reverse()]
    .filter(Boolean).map(start => ({ start }));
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
      <DiscordLink secret={secret} profile={me.profile} readOnly={!!asUserId} onSaved={profile => setMe({
        ...me, profile, estimates: profile.discordConfirmed ? me.estimates : me.estimates?.map(w => ({ ...w, appealsCents: 0 })),
      })} />
      <h3 className={s.title}>Earnings</h3>
      {me.carriedCents > 0 && (
        <p className={`${s.muted} ${s.note}`}>{money(me.carriedCents)} carried over. Paid once your total reaches $5.</p>
      )}
      {me.months.length === 0 ? (
        <div className={dash.noReports}><p>No earnings yet.</p></div>
      ) : (
        <table className={`${dash.activityTable} ${s.table} ${s.grid}`}>
          <thead><tr><th>Week</th><th>Reports</th><th>Appeals</th><th>Total</th></tr></thead>
          <tbody>
            {me.months.map(m => {
              const weeks = weeksByMonth.get(m.month) || [];
              const estimates = pending.filter(w => monthOf(w.start) === m.month);
              const isEstimate = m.status === 'open' && estimates.length > 0 && !!me.estimates;
              const rows = [...weeks, ...estimates];
              const reports = rows.reduce((a, w) => a + (w.dashboardCents || 0), 0);
              const appeals = rows.reduce((a, w) => a + (w.appealsCents || 0), 0);
              return [
                <tr key={m.month} className={s.monthRow}>
                  <td>{monthName(m.month)}{isEstimate && <small className={s.estimate}>Estimated total</small>}</td>
                  {isEstimate ? <><td>{money(reports)}</td><td>{money(appeals)}</td></> : (
                    <td colSpan={2} className={s.status}>
                      {MONTH_STATUS[m.status] || ''}
                      {m.carriedInCents > 0 && <span className={s.muted}> (includes {money(m.carriedInCents)} carried)</span>}
                    </td>
                  )}
                  <td>{money(m.cents ?? (reports + appeals))}</td>
                </tr>,
                ...estimates.map(w => (
                  <tr key={w.start}><WeekCells week={w} estimated inProgress={w.start === me.currentWeekStart} /></tr>
                )),
                ...weeks.map(w => (
                  <tr key={w.weekKey}><WeekCells week={w} /></tr>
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
  const cur = data.settings.current;
  const editable = data.settings.appliesThisWeek ? cur : data.settings.next;
  const [dashboard, setDashboard] = useState((editable.dashboardCents / 100).toFixed(2));
  const [appeals, setAppeals] = useState((editable.appealsCents / 100).toFixed(2));
  const [campaign, setCampaign] = useState(data.settings.campaignId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const save = async () => {
    const dashboardCents = toCents(dashboard);
    const appealsCents = toCents(appeals);
    if (dashboardCents == null || appealsCents == null) { setError('Enter amounts like 25 or 25.50.'); return; }
    setSaving(true); setError(null);
    try {
      await api('/api/mod/payouts', { secret, action: 'settings', previous: data.settings, dashboardCents, appealsCents, campaignId: campaign.trim() });
      await onSaved();
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  };

  return (
    <div className={s.form}>
      <label className={s.field}>Reports per week<input className={dash.usernameInput} value={dashboard} onChange={e => setDashboard(e.target.value)} inputMode="decimal" /></label>
      <label className={s.field}>Appeals per week<input className={dash.usernameInput} value={appeals} onChange={e => setAppeals(e.target.value)} inputMode="decimal" /></label>
      <label className={s.field}>Tremendous campaign<input className={dash.usernameInput} value={campaign} onChange={e => setCampaign(e.target.value)} placeholder="Campaign ID" /></label>
      <button className={dash.searchBtn} onClick={save} disabled={saving}>{saving ? 'Saving...' : 'Save'}</button>
      {error && <p className={s.error}>{error}</p>}
      <p className={s.muted}>
        This week: {money(cur.dashboardCents)} reports, {money(cur.appealsCents)} appeals.{' '}
        {data.settings.appliesThisWeek ? 'Changes apply immediately.' : `New amounts start the week of ${day(data.settings.nextFrom)}.`}
      </p>
    </div>
  );
}

function PayoutAction({ payout, live, act }) {
  const held = payout.tremendousStatus && !['EXECUTED', 'SANDBOX'].includes(payout.tremendousStatus);
  const confirm = action => act(action, payout.id, { confirmation: payout.confirmation });
  const send = (label) => payout.email
    ? <ConfirmButton primary label={label} confirmLabel={`Send ${money(payout.cents)} to ${payout.email}`} onConfirm={() => confirm('approve')} />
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
        <ConfirmButton asLink label="No order in Tremendous?" confirmLabel="Yes, mark failed" onConfirm={() => confirm('markFailed')} />
      </>
    );
  }
  return send(payout.status === 'pending' ? `Approve ${money(payout.cents)}` : 'Retry');
}

function WeekRow({ secret, week, open, onToggle }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!open) return;
    let stale = false;
    api('/api/mod/payouts', { secret, action: 'week', weekKey: week.weekKey })
      .then(detail => {
        if (stale) return;
        setResult(detail.enabled === false ? { week, error: 'Mod pay is off.' } : { week, detail });
      })
      .catch(e => { if (!stale) setResult({ week, error: e.message }); });
    return () => { stale = true; };
  }, [secret, week, open]);

  // Details can arrive after new credits. Keep both totals on the same snapshot.
  const { detail, error } = result?.week === week ? result : {};
  const totals = detail && week.dashboardCents != null ? {
    start: week.start,
    dashboardCents: detail.rows.reduce((sum, row) => sum + row.dashboardCents, 0),
    appealsCents: detail.rows.reduce((sum, row) => sum + row.appealsCents, 0),
  } : week;
  return (
    <>
      <tr>
        <WeekCells week={totals} estimated={!(detail?.frozen ?? week.frozen)} inProgress={week.inProgress} />
        <td className={s.actions}>
          <button className={s.link} onClick={onToggle}>{open ? 'Hide' : 'Details'}</button>
        </td>
      </tr>
      {open && <tr><td colSpan={5}>
        {error ? <p className={s.error}>{error}</p> : detail ? <WeekDetail w={detail} estimated={week.dashboardCents != null} /> : <p className={s.muted}>Loading...</p>}
      </td></tr>}
    </>
  );
}

function WeekDetail({ w, estimated }) {
  const names = new Map(w.rows.map(r => [r.userId, r.username]));
  const skipped = w.detail.dashboard.filter(d => !d.counted);
  return (
    <div className={s.detail}>
      <h3 className={s.title}>{w.frozen ? 'Final earnings' : estimated ? 'Estimated earnings' : 'Current shares'}</h3>
      <table className={`${dash.activityTable} ${s.table}`}>
        <thead><tr><th>Mod</th><th>Reports</th><th>Appeals</th><th>Total</th></tr></thead>
        <tbody>
          {w.rows.length === 0 && <tr><td colSpan={4} className={s.muted}>Nobody earned this week.</td></tr>}
          {w.rows.map(r => (
            <tr key={r.userId}>
              <td>{r.username}</td>
              <td>{money(r.dashboardCents)} <span className={s.muted}>{r.dashboardPoints} of {w.totals.dashboardPoints} decisions</span></td>
              <td>{money(r.appealsCents)} <span className={s.muted}>{(r.appealSixths / 6).toFixed(2)} of {(w.totals.appealSixths / 6).toFixed(2)} tickets</span></td>
              <td>{money(r.dashboardCents + r.appealsCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {w.detail.appeals.length > 0 && (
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
      )}

      {skipped.length > 0 && (
        <details className={s.more}>
          <summary>Reports not counted ({skipped.length})</summary>
          {skipped.map(d => (
            <div key={d.logId} className={s.line}>
              <span>{d.modName}</span>
              <span className={s.muted}>{d.actionType.replace(/_/g, ' ')} on {d.target}</span>
              <span>{REASONS[d.reason] || d.reason}</span>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

// `picker` is the admin's "view as" select, shown at the end of the one bar.
function Payouts({ secret, picker }) {
  const [data, setData] = useState(null);
  const month = useRef();
  const request = useRef(0);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    const id = ++request.current;
    try {
      const overview = await api('/api/mod/payouts', { secret, action: 'overview', month: month.current });
      if (id === request.current) setData(overview);
    } catch (e) { if (id === request.current) setError(e.message); }
  }, [secret]);
  useEffect(() => { load(); }, [load]);

  const act = async (action, id, extra = {}) => {
    setError(null);
    try {
      const r = await api('/api/mod/payouts', { secret, action, ...(action === 'confirmLink' || action === 'unlink' ? { userId: id } : { payoutId: id }), ...extra });
      if (r.error) setError(r.error);
    } catch (e) { setError(e.message); }
    await load();
  };

  if (!data) return error ? <p className={s.error}>{error}</p> : <div className={dash.loadingText}>Loading...</div>;
  // The key was removed while this page was open.
  if (data.enabled === false) return <div className={dash.noReports}><p>Mod pay is off.</p></div>;

  return (
    <>
      <div className={`${dash.filterBar} ${s.viewBar}`}>
        <b>Admin view</b>
        <select className={dash.filterSelect} value={data.month || ''} onChange={e => { month.current = e.target.value; setOpen(null); load(); }} aria-label="Month">
          {data.months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
        {data.mode === 'sandbox' && <span className={s.muted}>Sandbox</span>}
        {picker}
      </div>
      {error && <p className={s.error}>{error}</p>}

      <h3 className={s.title}>Payouts</h3>
      <table className={`${dash.activityTable} ${s.table} ${s.grid}`}>
        <thead><tr><th>Mod</th><th>Reports</th><th>Appeals</th><th>Total</th><th></th></tr></thead>
        <tbody>
          {data.payouts.length === 0 && data.carried.length === 0 && (
            <tr><td colSpan={5} className={s.muted}>No payouts for this month yet.</td></tr>
          )}
          {data.payouts.map(p => (
            <tr key={p.id}>
              <td>{p.username}{!p.stillStaff && <span className={s.muted}> (no longer staff)</span>}</td>
              <td>{money(p.dashboardCents)}</td>
              <td>{money(p.appealsCents)}</td>
              <td>{money(p.cents)}{p.carriedCents > 0 && <span className={s.muted}> incl. {money(p.carriedCents)} carried</span>}</td>
              <td className={s.actions}>
                <PayoutAction key={p.confirmation} payout={p} live={data.mode === 'live'} act={act} />
                {p.error && <span className={s.error} title={p.error}>{p.status === 'unknown' ? 'Result unclear, retry is safe' : p.error}</span>}
              </td>
            </tr>
          ))}
          {data.carried.map(c => (
            <tr key={c.userId}>
              <td>{c.username}</td>
              <td colSpan={2}></td>
              <td>{money(c.cents)}</td>
              <td className={s.actions}><span className={s.muted}>Under {money(data.minPayoutCents)}, carried over</span></td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3 className={s.title}>Weeks</h3>
      <table className={`${dash.activityTable} ${s.table} ${s.grid}`}>
        <thead><tr><th>Week</th><th>Reports</th><th>Appeals</th><th>Total</th><th></th></tr></thead>
        <tbody>
          {data.weeks.map(w => (
            <WeekRow key={w.weekKey} secret={secret} week={w} open={open === w.weekKey}
              onToggle={() => setOpen(open === w.weekKey ? null : w.weekKey)} />
          ))}
        </tbody>
      </table>

      {data.links.length > 0 && <h3 className={s.title}>Discord links</h3>}
      {data.links.length > 0 && (
        <table className={`${dash.activityTable} ${s.table}`}>
          <thead><tr><th>Mod</th><th>Discord</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {data.links.map(l => (
              <tr key={l.userId}>
                <td>{l.username || <span className={s.muted}>no longer staff</span>}</td>
                <td>@{l.discordUsername}</td>
                <td>{l.confirmed ? <span className={s.ok}>Confirmed</span> : <span className={s.wait}>Waiting for you</span>}</td>
                <td className={s.actions}>
                  {!l.confirmed && <ConfirmButton primary label="Confirm" confirmLabel={`@${l.discordUsername} is ${l.username || 'this mod'}`} onConfirm={() => act('confirmLink', l.userId, { discordUsername: l.discordUsername })} />}
                  <ConfirmButton asLink label="Remove" confirmLabel="Yes, remove" onConfirm={() => act('unlink', l.userId)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <details className={s.settings}>
        <summary>Settings</summary>
        <Settings key={JSON.stringify(data.settings)} secret={secret} data={data} onSaved={load} />
      </details>
    </>
  );
}

// The admin's Earnings tab: a bar that says which page is on screen, then
// either the payouts page or one mod's own page (read only).
function AdminView({ secret }) {
  const [mods, setMods] = useState([]);
  const [asId, setAsId] = useState('');
  const [error, setError] = useState(null);

  useEffect(() => {
    api('/api/mod/earnings', { secret, action: 'mods' }).then(r => setMods(r.mods)).catch(e => setError(e.message));
  }, [secret]);

  const picker = (
    <select className={`${dash.filterSelect} ${s.picker}`} value={asId} onChange={e => setAsId(e.target.value)} aria-label="View as">
      <option value="">Admin view</option>
      {mods.map(m => <option key={m.userId} value={m.userId}>View as {m.username}</option>)}
    </select>
  );
  if (!asId) {
    return (
      <>
        {error && <p className={s.error}>{error}</p>}
        <Payouts secret={secret} picker={picker} />
      </>
    );
  }
  return (
    <>
      <div className={`${dash.filterBar} ${s.viewBar} ${s.viewBarMod}`}>
        <b>Viewing as {mods.find(m => m.userId === asId)?.username}</b>
        <span className={s.muted}>Read only</span>
        {picker}
      </div>
      {error && <p className={s.error}>{error}</p>}
      <MyEarnings key={asId} secret={secret} asUserId={asId} />
    </>
  );
}

export default function ModPayTab({ session, admin }) {
  const secret = session?.token?.secret;
  return (
    <div className={dash.reportsSection}>
      {admin ? <AdminView secret={secret} /> : <MyEarnings secret={secret} />}
    </div>
  );
}
