import { useEffect, useState } from 'react';
import { CampaignStats, Shell, Status, dateLabel, request } from '@/components/campaigns/CampaignStats';
import { summary } from '@/shared/campaigns';
import s from '@/components/campaigns/campaigns.module.css';

export default function CampaignReport() {
  const [campaign, setCampaign] = useState(null);
  const [message, setMessage] = useState('Loading report…');
  useEffect(() => {
    let current = 0;
    async function load() {
      const key = location.hash.slice(1);
      const seq = ++current;
      try {
        const data = await request('report', { key });
        if (current === seq) setCampaign(data);
      } catch (err) {
        if (current !== seq) return;
        // Keep the last stats through a failed refresh. Only a 404 means revoked.
        if (err.status !== 404) return setMessage('Unable to load the report. Trying again…');
        setCampaign(null);
        setMessage('Report unavailable. Check the link or ask for a new one.');
      }
    }
    const change = () => { setCampaign(null); load(); };
    const refresh = () => { if (!document.hidden) load(); };
    load();
    const timer = setInterval(refresh, 15000);
    window.addEventListener('hashchange', change);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      current++;
      clearInterval(timer);
      window.removeEventListener('hashchange', change);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  return <Shell report>
    {campaign ? <>
      <div className={s.heading}>
        <div><h1>{campaign.name}</h1>
          <p>{campaign.client} · {dateLabel(campaign.start, true)} – {dateLabel(campaign.end, true)}</p>
        </div>
        <Status c={campaign} stats={summary(campaign)} />
      </div>
      <CampaignStats c={campaign} />
    </> : <p className={s.empty}>{message}</p>}
  </Shell>;
}
