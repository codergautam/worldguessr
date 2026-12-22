// Isolated demo API. Use a separate local mongod on port 27027 and start Next
// with NEXT_PUBLIC_CAMPAIGN_DEMO=true. Never connect this process to a shared DB.
import express from 'express';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import User from '../../models/User.js';
import Campaign from '../../models/Campaign.js';
import handler from '../../api/campaigns.js';
import { delivery } from '../../api/bannerDelivery.js';
import { dateKey } from '../../shared/campaigns.js';
import { createSimulator, examples } from './campaign.js';

await mongoose.connect('mongodb://127.0.0.1:27027/wg_campaign_demo');
const secret = randomUUID();
await User.updateOne({ username: 'demo-admin' }, { $set: { secret, admin: true } }, { upsert: true });
if (!await Campaign.exists({})) {
  for (const example of examples(dateKey(Date.now()))) await Campaign.create(example);
}
const app = express();
const simulate = createSimulator();
app.get(['/', '/report'], (req, res) => res.redirect('http://127.0.0.1:3000/campaigns'));
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (req.headers.host !== '127.0.0.1:4317' || !['http://127.0.0.1:3000', 'http://localhost:3000'].includes(origin)) return res.sendStatus(403);
  res.set('Access-Control-Allow-Origin', origin);
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  res.set('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.post('/api/bannerDelivery', express.json(), (req, res) => {
  req.headers['cf-ipcountry'] = req.body.demoCountry;
  return delivery(req, res).catch(() => res.sendStatus(500));
});
app.post('/api/campaigns', express.json({ limit: '2mb' }), async (req, res) => {
  try {
    const { action, id, token } = req.body;
    if (['show', 'impression', 'click', 'fill'].includes(action)) {
      const c = await Campaign.findById(id);
      if (c && c.delivery !== 'manual') return res.sendStatus(409);
      const result = c && simulate(c, action, token);
      if (!result) return res.status(409).json({ message: 'This placement is no longer available.' });
      if (action === 'show') return res.json({ token: result });
      await c.save();
      return res.json(c);
    }
    req.body.secret = secret;
    await handler(req, res);
  } catch {
    res.status(500).json({ message: 'Could not update the local campaign.' });
  }
});
app.listen(4317, '127.0.0.1', () => console.log('Campaign demo API ready'));
