import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addApplication, getApplicationPage, getApplications } from './applications';
import { productApiRequest } from './productApi';

vi.mock('./productApi', async (original) => ({
  ...(await original<typeof import('./productApi')>()),
  productApiRequest: vi.fn(),
}));
const opportunity = {
  id: 'opp-1',
  title: 'Fellowship',
  category: 'Scholarships',
};

describe('application persistence', () => {
  beforeEach(() => vi.clearAllMocks());

  it('keeps uncertain outcomes and absent submission dates visible in the tracker', async () => {
    const created_at = '2026-10-08';
    vi.mocked(productApiRequest).mockResolvedValue({
      items: [
        { status: 'under_review', created_at },
        { status: 'unexpected' },
        { created_at },
        { status: 'applied', submitted_at: '2026-10-10' },
      ],
      counts: { under_review: 1, unexpected: 1, unknown: 1, applied: 1 },
    });
    const { items, counts } = await getApplicationPage('user-1', 'token');
    expect(items.map(row => [row.status, row.applied_at])).toEqual([
      ['under_review', null], ['needs_confirmation', null],
      ['needs_confirmation', null], ['submitted', '2026-10-10'],
    ]);
    expect(counts).toEqual({ under_review: 1, needs_confirmation: 2, submitted: 1 });
  });

  it('preserves the server status when opening an already submitted application', async () => {
    vi.mocked(productApiRequest).mockResolvedValue({
      id: 'app-1',
      opportunity_id: 'opp-1',
      status: 'submitted',
    });
    expect(
      await addApplication('user-1', opportunity, { status: 'draft' }, 'token'),
    ).toMatchObject({ id: 'app-1', status: 'submitted' });
  });

  it('does not invent a saved application when the server returns no record', async () => {
    vi.mocked(productApiRequest).mockResolvedValue(null);
    await expect(
      addApplication('user-1', opportunity, {}, 'token'),
    ).rejects.toThrow();
  });

  it('reports a missing session instead of pretending the account has no applications', async () => {
    await expect(getApplications('user-1', null)).rejects.toThrow();
    expect(productApiRequest).not.toHaveBeenCalled();
  });
});
