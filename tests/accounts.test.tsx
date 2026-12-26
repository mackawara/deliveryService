import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthContext } from '@/auth/AuthProvider';
import { CommissionRatesPage } from '@/features/accounts/CommissionRatesPage';
import { DriverAccountPage } from '@/features/accounts/DriverAccountPage';
import { ReconciliationPage } from '@/features/accounts/ReconciliationPage';
import { formatRate, parseRate } from '@/lib/commission';
import type { StaffSession } from '@/lib/permissions';
import * as fixtures from '@/mocks/fixtures';
import { resetMockState } from '@/mocks/handlers';
import { mockServer } from '@/mocks/server';
import { renderRoutes } from './testUtils';

const session = (roles: StaffSession['roles']): StaffSession => ({
  user: { id: 'staff-1', name: 'Staff', maskedPhone: '…0101' },
  roles,
  capabilities: [],
  townAccess: { allTowns: false, towns: [{ id: 'town-hwange', name: 'Hwange' }] },
  session: { expiresAt: '2030-01-01T00:00:00Z', idleExpiresAt: '2030-01-01T00:00:00Z' },
});

function open(path: string, roles: StaffSession['roles'] = ['finance']) {
  const page = (element: React.ReactNode) => (
    <AuthContext.Provider
      value={{
        status: 'authenticated',
        session: session(roles),
        error: undefined,
        refresh: vi.fn(),
        signOut: async () => {},
        signingOut: false,
      }}
    >
      {element}
    </AuthContext.Provider>
  );
  return renderRoutes({
    routes: [
      { path: '/finance/reconciliation', element: page(<ReconciliationPage />) },
      { path: '/finance/commission-rates', element: page(<CommissionRatesPage />) },
      { path: '/finance/drivers/:driverId', element: page(<DriverAccountPage />) },
    ],
    initialEntries: [path],
  });
}

/** Records every body and key sent to one POST route, answering each with `reply`. */
function capture(path: string, reply: () => Response) {
  const sent: Array<{ body: unknown; key: string | null }> = [];
  mockServer.use(
    http.post(`/api/v1${path}`, async ({ request }) => {
      sent.push({ body: await request.json(), key: request.headers.get('idempotency-key') });
      return reply();
    }),
  );
  return sent;
}

beforeEach(() => resetMockState({ authenticated: true }));

describe('commission percentages', () => {
  it('converts between percentages and basis points exactly', () => {
    expect(['15', '12.5', '0', '100', '0.07'].map(parseRate)).toEqual([1500, 1250, 0, 10_000, 7]);
    expect(['', '-1', '100.01', '1.234', 'abc'].map(parseRate)).toEqual(Array(5).fill(null));
    expect([1500, 1250, 0, null].map(formatRate)).toEqual(['15%', '12.5%', '0%', 'Not set']);
  });
});

describe('reconciliation page', () => {
  it('shows the figures and asks for whole Harare days', async () => {
    let query = new URLSearchParams();
    mockServer.use(
      http.get('/api/v1/admin/reconciliation', ({ request }) => {
        query = new URL(request.url).searchParams;
        return HttpResponse.json({ ...fixtures.reconciliation, from: '', to: '' });
      }),
    );
    open('/finance/reconciliation?from=2026-12-01&to=2026-12-02');
    expect(await screen.findByLabelText('Kept by the platform: $17.40')).toBeInTheDocument();
    expect(screen.getByLabelText('Cash drivers still hold: $4.00')).toBeInTheDocument();
    expect(query.get('from')).toBe('2026-11-30T22:00:00.000Z');
    expect(query.get('to')).toBe('2026-12-02T22:00:00.000Z');
    expect(screen.getByText('Delivered for cash, but no cash was recorded')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Blessing Ncube' })).toHaveAttribute(
      'href',
      '/finance/drivers/driver-1',
    );
  });

  it('does not ask for a period that ends before it starts', async () => {
    open('/finance/reconciliation?from=2026-12-02&to=2026-12-01');
    expect(await screen.findByText(/Choose a period of 1 to 93 days/)).toBeInTheDocument();
    expect(screen.queryByText('Earned in this period')).not.toBeInTheDocument();
  });
});

describe('driver account page', () => {
  const button = (name: string) => screen.findByRole('button', { name });

  it('records a short cash-in only with a reason', async () => {
    const user = userEvent.setup();
    const sent = capture('/admin/drivers/driver-1/cash-remittances', () =>
      HttpResponse.json({ entry: fixtures.cashEntries[0] }, { status: 201 }),
    );
    open('/finance/drivers/driver-1');
    await user.click(await button('Record cash handed in'));
    const dialog = within(screen.getByRole('dialog'));
    const amount = dialog.getByLabelText(/Amount counted/);
    expect(amount).toHaveValue('3.00');
    await user.type(dialog.getByLabelText(/Receipt number/), 'OFFICE-0042');
    await user.clear(amount);
    await user.type(amount, '2.50');
    expect(dialog.getByRole('status')).toHaveTextContent('Short by $0.50');
    expect(dialog.getByRole('button', { name: 'Record cash' })).toBeDisabled();
    await user.type(dialog.getByLabelText(/Why it differs/), 'Lost change');
    await user.click(dialog.getByRole('button', { name: 'Record cash' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent).toEqual([
      {
        key: expect.any(String),
        body: {
          ledgerEntryIds: ['cash-1'],
          collectionVersions: { 'cash-1': 1 },
          amountReceivedCents: 250,
          receiptReference: 'OFFICE-0042',
          reason: 'Lost change',
        },
      },
    ]);
  });

  it('refuses to record more commission than is owed', async () => {
    const user = userEvent.setup();
    open('/finance/drivers/driver-1');
    await user.click(await button('Record payment'));
    const dialog = within(screen.getByRole('dialog'));
    const amount = dialog.getByLabelText(/Amount paid/);
    await user.clear(amount);
    await user.type(amount, '0.61');
    expect(dialog.getByText('This is more than the driver is owed.')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Record payment' })).toBeDisabled();
  });

  it('retries an unconfirmed payment with the same key, so it cannot be recorded twice', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const sent = capture('/admin/drivers/driver-1/commission-payouts', () => {
      attempts += 1;
      return attempts === 1
        ? HttpResponse.json({ message: 'Unavailable' }, { status: 503 })
        : HttpResponse.json({ entry: fixtures.driverAccount.entries[1] }, { status: 201 });
    });
    open('/finance/drivers/driver-1');
    await user.click(await button('Record payment'));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Record payment' }));
    await user.click(await button('Retry the same request'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[0]!.body).toEqual({ amountCents: 60, method: 'CASH' });
  });

  it('sends a correction that takes money off as a negative amount', async () => {
    const user = userEvent.setup();
    const sent = capture('/admin/drivers/driver-1/account-adjustments', () =>
      HttpResponse.json({ entry: fixtures.driverAccount.entries[1] }, { status: 201 }),
    );
    open('/finance/drivers/driver-1');
    await user.click(await button('Correct'));
    await user.click(screen.getByRole('combobox', { name: 'Change' }));
    await user.click(await screen.findByRole('option', { name: 'Take off what we owe' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/Reason/), 'Counted twice');
    // A minus sign would silently reverse the chosen direction.
    await user.type(dialog.getByLabelText(/Amount/), '-0.20');
    expect(dialog.getByRole('button', { name: 'Record correction' })).toBeDisabled();
    await user.clear(dialog.getByLabelText(/Amount/));
    await user.type(dialog.getByLabelText(/Amount/), '0.20');
    await user.click(dialog.getByRole('button', { name: 'Record correction' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({ amountCents: -20, reason: 'Counted twice' });
  });
});

describe('commission rates page', () => {
  it('lets finance read rates but not change them', async () => {
    open('/finance/commission-rates');
    expect(await screen.findByText('Coal City Grill')).toBeInTheDocument();
    expect(screen.getByText(/^12% from/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Change rate/ })).not.toBeInTheDocument();
  });

  it('lets an administrator schedule a rate from a Harare midnight', async () => {
    const user = userEvent.setup();
    const sent = capture('/admin/commission-rates', () =>
      HttpResponse.json({ rate: fixtures.commissionRateHistory[0] }, { status: 201 }),
    );
    open('/finance/commission-rates', ['admin']);
    await user.click(
      await screen.findByRole('button', { name: 'Change rate for All drivers in Hwange' }),
    );
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/New rate/), '22.5');
    await user.click(dialog.getByRole('combobox', { name: 'Starts' }));
    await user.click(await screen.findByRole('option', { name: 'On a later date' }));
    await user.type(dialog.getByLabelText(/Start date/), '2027-02-01');
    await user.type(dialog.getByLabelText(/Reason/), 'Agreed with drivers');
    await user.click(dialog.getByRole('button', { name: 'Save rate' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      kind: 'DRIVER',
      townId: 'town-hwange',
      basisPoints: 2250,
      effectiveFrom: '2027-01-31T22:00:00.000Z',
      reason: 'Agreed with drivers',
      expectedVersion: 1,
    });
  });
});
