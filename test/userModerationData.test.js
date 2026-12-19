import { afterEach, expect, it, vi } from 'vitest';
import handler from '../api/userModerationData.js';
import User from '../models/User.js';
import UserStats from '../models/UserStats.js';
import ModerationLog from '../models/ModerationLog.js';
import Report from '../models/Report.js';

afterEach(() => vi.restoreAllMocks());

it('counts all submitted reports when a new report pushes an actioned one off the recent list', async () => {
  vi.spyOn(User, 'findOne').mockResolvedValue({ _id: 'reporter' });
  vi.spyOn(UserStats, 'aggregate').mockResolvedValue([{ recent: [], totals: [] }]);
  vi.spyOn(ModerationLog, 'find').mockReturnValue({
    sort: () => ({ limit: () => ({ lean: async () => [] }) })
  });

  const reports = Array.from({ length: 60 }, (_, index) => ({
    _id: index + 1,
    reportedUser: { username: 'Player' },
    status: index < 10 || index === 58 ? 'dismissed' : index === 59 ? 'reviewed' : 'action_taken'
  })).reverse();
  vi.spyOn(Report, 'find').mockReturnValue({
    sort: () => ({ limit: limit => ({ lean: async () => reports.slice(0, limit) }) })
  });
  vi.spyOn(Report, 'aggregate').mockImplementation(async pipeline => {
    expect(pipeline).toEqual([
      { $match: { 'reportedBy.accountId': 'reporter' } },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]);
    return ['pending', 'reviewed', 'dismissed', 'action_taken'].map(status => ({
      _id: status,
      count: reports.filter(report => report.status === status).length
    }));
  });

  async function readModerationData() {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    await handler({ method: 'POST', body: { secret: 'test-secret' } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    return res.json.mock.calls[0][0];
  }

  const before = await readModerationData();
  expect(before.submittedReports).toHaveLength(50);
  expect(before.submittedReports.at(-1).id).toBe(11);

  reports.unshift({ _id: 61, reportedUser: { username: 'Another player' }, status: 'pending' });
  const pending = await readModerationData();
  expect(pending.submittedReports).toHaveLength(50);
  expect(pending.submittedReports[0]).toMatchObject({ id: 61, status: 'open' });
  expect(pending.submittedReports.at(-1).id).toBe(12);

  reports[0].status = 'action_taken';
  const actioned = await readModerationData();
  expect([before.reportStats, pending.reportStats, actioned.reportStats]).toEqual([
    { total: 60, open: 1, ignored: 11, actionTaken: 48 },
    { total: 61, open: 2, ignored: 11, actionTaken: 48 },
    { total: 61, open: 1, ignored: 11, actionTaken: 49 }
  ]);
});
