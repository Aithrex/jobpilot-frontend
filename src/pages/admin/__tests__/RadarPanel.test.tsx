import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RadarPanel, ageText } from '../RadarPanel';

const getAdminRadarOps = vi.fn();
vi.mock('@/lib/api', () => ({
  apiService: { getAdminRadarOps: (...args: unknown[]) => getAdminRadarOps(...args) },
}));

const ROW = {
  email: 'person@example.com', mode: 'on', day: '2026-11-27', batches: 1, sent: 173, boards: 10,
  unknown_boards: 0, last_at: '2026-11-27T20:30:35Z', created: 30, updated: 0, touched: 3,
  reopened: 0, held: 0, aged_out: 129, rejected: 0, recorded: 33,
};

beforeEach(() => getAdminRadarOps.mockReset());

describe('RadarPanel', () => {
  it('shows uploads per account', async () => {
    getAdminRadarOps.mockResolvedValue({
      data: { available: true, contributor_scope: 'all', ingest_mode: 'on', enabled: true, rows: [ROW], unknown_boards: [] },
    });
    render(<RadarPanel />);
    expect(await screen.findByText('person@example.com')).toBeInTheDocument();
    expect(screen.getByText('173')).toBeInTheDocument();
    expect(screen.getByText('129')).toBeInTheDocument();
    expect(screen.getByText('Every signed-in account can send.')).toBeInTheDocument();
  });

  it('shows the coverage figure with its age', async () => {
    getAdminRadarOps.mockResolvedValue({
      data: {
        available: true, rows: [],
        coverage: { available: true, tenants_total: 1257, tenants_refreshed: 17, age_hours: 0.2, stale: false, window_hours: 24 },
      },
    });
    render(<RadarPanel />);
    expect(await screen.findByText('17 of 1,257')).toBeInTheDocument();
    expect(screen.getByText(/Measured 12 minutes ago\./)).toBeInTheDocument();
  });

  it('says a stale figure is out of date', async () => {
    getAdminRadarOps.mockResolvedValue({
      data: {
        available: true, rows: [],
        coverage: { available: true, tenants_total: 1257, tenants_refreshed: 900, age_hours: 5, stale: true },
      },
    });
    render(<RadarPanel />);
    expect(await screen.findByText(/This figure is out of date\./)).toBeInTheDocument();
  });

  it('shows unknown coverage as unknown, never as zero', async () => {
    getAdminRadarOps.mockResolvedValue({ data: { available: true, rows: [], coverage: { available: false } } });
    render(<RadarPanel />);
    expect(await screen.findByText('Unknown. No measurement has been stored yet.')).toBeInTheDocument();
    expect(screen.queryByText(/0 of/)).not.toBeInTheDocument();
  });

  it('treats a response with no coverage block as unknown', async () => {
    getAdminRadarOps.mockResolvedValue({ data: { available: true, rows: [] } });
    render(<RadarPanel />);
    expect(await screen.findByText('Unknown. No measurement has been stored yet.')).toBeInTheDocument();
  });

  it('says so when uploads could not be read', async () => {
    getAdminRadarOps.mockResolvedValue({ data: { available: false } });
    render(<RadarPanel />);
    expect(await screen.findByText('Uploads could not be read. This is not zero.')).toBeInTheDocument();
  });

  it('shows the error with a retry', async () => {
    getAdminRadarOps.mockResolvedValue({ error: 'Something went wrong' });
    render(<RadarPanel />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('ageText', () => {
  it('reads minutes, hours and days', () => {
    expect(ageText(0.01)).toBe('1 minute ago');
    expect(ageText(0.5)).toBe('30 minutes ago');
    expect(ageText(1)).toBe('1 hour ago');
    expect(ageText(26)).toBe('26 hours ago');
    expect(ageText(72)).toBe('3 days ago');
  });
});
