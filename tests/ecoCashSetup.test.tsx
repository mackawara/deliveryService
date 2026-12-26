import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setCsrfToken, setShopCsrfToken } from '@/api/csrf';
import type { OwnerEcoCashSetup, StaffEcoCashSetup } from '@/api/dto/ecoCashSetup';
import type { WireShopMe } from '@/api/dto/shop';
import { AuthContext } from '@/auth/AuthProvider';
import { OwnerAuthContext } from '@/auth/OwnerAuthProvider';
import { appConfig } from '@/config';
import { AdminEcoCashSetupsPage } from '@/features/shop/AdminEcoCashSetupsPage';
import { ShopEcoCashPage } from '@/features/shop/ShopEcoCashPage';
import { mockServer } from '@/mocks/server';
import { renderRoutes } from './testUtils';

const OWNER_URL = '/api/v1/shop/shops/shop-1/ecocash-setup';
const STAFF_URL = '/api/v1/admin/food/shops/shop-1/ecocash-setup';
const window = { expiresAt: '2099-01-01T00:00:00Z', idleExpiresAt: '2099-01-01T00:00:00Z' };

const notStarted: OwnerEcoCashSetup = {
  shopId: 'shop-1',
  available: true,
  status: 'NOT_STARTED',
  version: 0,
  saved: { apiCredentials: false, merchantPin: false },
  canManage: true,
  agreement: {
    termsVersion: 'v1',
    termsText: 'Customers pay you directly.',
    permissionVersion: 'p1',
    permissions: [
      { code: 'SETUP', text: 'Set up EcoCash for me.' },
      { code: 'REFUND', text: 'Refund rejected orders.' },
    ],
  },
};
const consent = {
  current: true,
  signatoryName: 'Test Owner',
  signatoryPosition: 'Director',
  termsVersion: 'v1',
  permissionVersion: 'p1',
  acceptedAt: '2026-12-26T10:00:00Z',
};
const merchant = {
  businessType: 'SOLE_TRADER' as const,
  legalName: 'Pizza Trading',
  merchantName: 'Pizza Inn',
  merchantCode: '287164',
  merchantNumber: '+263778503033',
};
const owner: WireShopMe = {
  owner: { id: 'owner-1', phone: '+263772555010', version: 1 },
  memberships: [
    {
      _id: 'member-1',
      ownerId: 'owner-1',
      shopId: 'shop-1',
      townId: 'town-1',
      version: 1,
      createdAt: '2026-10-20T00:00:00Z',
      updatedAt: '2026-10-20T00:00:00Z',
      role: 'OWNER',
      status: 'ACTIVE',
    },
  ],
  capabilities: [],
  session: window,
};

let setup: OwnerEcoCashSetup;
let commands: Array<{ step: unknown; body: unknown; key: string | null; csrf: string | null }>;
const signOut = vi.fn(async () => {});

function ownerPage() {
  return renderRoutes({
    routes: [
      {
        path: '/shop/:shopId/ecocash',
        element: (
          <OwnerAuthContext.Provider
            value={{
              status: 'authenticated',
              session: owner,
              signingOut: false,
              error: undefined,
              signOut,
              refresh: vi.fn(),
            }}
          >
            <ShopEcoCashPage />
          </OwnerAuthContext.Provider>
        ),
      },
    ],
    initialEntries: ['/shop/shop-1/ecocash'],
  });
}

function answerSteps(next: (step: string) => OwnerEcoCashSetup | Response) {
  mockServer.use(
    http.get(OWNER_URL, () => HttpResponse.json({ setup })),
    http.post(`${OWNER_URL}/:step`, async ({ request, params }) => {
      commands.push({
        step: params.step,
        body: await request.json(),
        key: request.headers.get('idempotency-key'),
        csrf: request.headers.get('x-csrf-token'),
      });
      const result = next(String(params.step));
      if (result instanceof Response) return result;
      setup = result;
      return HttpResponse.json({ setup });
    }),
  );
}

const originalFlag = appConfig.enableShopEcoCashSetup;
beforeEach(() => {
  appConfig.enableShopEcoCashSetup = true;
  setShopCsrfToken('owner-csrf');
  setCsrfToken('staff-csrf');
  setup = notStarted;
  commands = [];
  signOut.mockClear();
});
afterEach(() => {
  appConfig.enableShopEcoCashSetup = originalFlag;
});

describe('shop owner EcoCash setup', () => {
  it('makes no request while the pages are switched off', () => {
    const read = vi.fn();
    mockServer.use(
      http.get(OWNER_URL, () => {
        read();
        return HttpResponse.json({ setup });
      }),
    );
    appConfig.enableShopEcoCashSetup = false;
    ownerPage();
    expect(screen.getByText('EcoCash setup is not available yet.')).toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
  });

  it('needs the terms, every permission, a name and authority before agreeing', async () => {
    const user = userEvent.setup();
    answerSteps(() => ({ ...notStarted, status: 'DRAFT', version: 1, consent }));
    ownerPage();
    expect(await screen.findByText('Customers pay you directly.')).toBeInTheDocument();
    const agree = screen.getByRole('button', { name: 'Agree and continue' });
    await user.click(screen.getByLabelText(/I have read and accept/));
    await user.click(screen.getByLabelText('Set up EcoCash for me.'));
    await user.type(screen.getByLabelText(/Your full name/), 'Test Owner');
    await user.type(screen.getByLabelText(/Your position/), 'Director');
    await user.click(screen.getByLabelText(/I am authorised/));
    expect(agree).toBeDisabled();
    await user.click(screen.getByLabelText('Refund rejected orders.'));
    await user.click(agree);
    expect(await screen.findByText('Your EcoCash merchant account')).toBeInTheDocument();
    expect(commands).toEqual([
      {
        step: 'consent',
        key: expect.any(String),
        csrf: 'owner-csrf',
        body: {
          expectedVersion: 0,
          termsVersion: 'v1',
          permissionVersion: 'p1',
          permissions: ['SETUP', 'REFUND'],
          acceptTerms: true,
          confirmAuthority: true,
          signatoryName: 'Test Owner',
          signatoryPosition: 'Director',
        },
      },
    ]);
  });

  it('shows why details were sent back and resends the corrected ones', async () => {
    const user = userEvent.setup();
    setup = {
      ...notStarted,
      status: 'NEEDS_CHANGES',
      version: 5,
      consent,
      merchant,
      changesReason: 'Wrong merchant code',
    };
    answerSteps(() => ({ ...setup, status: 'SUBMITTED', version: 6, changesReason: undefined }));
    ownerPage();
    expect(await screen.findByText(/Wrong merchant code/)).toBeInTheDocument();
    const code = screen.getByLabelText(/Merchant code/);
    await user.clear(code);
    await user.type(code, '555000');
    await user.click(screen.getByRole('button', { name: 'Send for checking' }));
    expect(await screen.findByText(/We are checking your details/)).toBeInTheDocument();
    expect(commands[0]!.body).toEqual({ ...merchant, merchantCode: '555000', expectedVersion: 5 });
  });

  it('asks for a new login before a PIN is saved and keeps no copy of the PIN', async () => {
    const user = userEvent.setup();
    setup = { ...notStarted, status: 'PIN_NEEDED', version: 4, consent, merchant };
    answerSteps(() =>
      HttpResponse.json(
        { code: 'RECENT_LOGIN_REQUIRED', message: 'Log in again first.' },
        { status: 403 },
      ),
    );
    const { store } = ownerPage();
    const pin = await screen.findByLabelText(/EcoCash merchant PIN/);
    expect(pin).toHaveAttribute('type', 'password');
    await user.type(pin, '48213');
    await user.click(screen.getByRole('button', { name: 'Save PIN securely' }));
    expect(await screen.findByText('Log in again first.')).toBeInTheDocument();
    expect(commands[0]!.body).toEqual({ expectedVersion: 4, merchantPin: '48213' });
    expect(pin).toHaveValue('');
    expect(JSON.stringify(store.getState())).not.toContain('48213');
    await user.click(screen.getByRole('button', { name: 'Sign out to log in again' }));
    expect(signOut).toHaveBeenCalledOnce();
  });

  it('withdraws permission only after confirmation', async () => {
    const user = userEvent.setup();
    setup = { ...notStarted, status: 'READY_TO_TEST', version: 5, consent, merchant };
    answerSteps(() => ({
      ...setup,
      status: 'WITHDRAWN',
      version: 6,
      consent: { ...consent, current: false },
    }));
    ownerPage();
    await user.click(await screen.findByRole('button', { name: 'Withdraw permission' }));
    expect(commands).toHaveLength(0);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Withdraw permission' }),
    );
    expect(await screen.findByText('Permission withdrawn')).toBeInTheDocument();
    expect(commands).toMatchObject([{ step: 'withdraw', body: { expectedVersion: 5 } }]);
  });

  it('shows a manager progress without any form', async () => {
    setup = { ...notStarted, canManage: false };
    answerSteps(() => setup);
    ownerPage();
    expect(await screen.findByText(/Only the shop owner can complete/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

function staffPage() {
  return renderRoutes({
    routes: [
      {
        path: '/',
        element: (
          <AuthContext.Provider
            value={{
              status: 'authenticated',
              session: {
                user: { id: 'admin-1', name: 'Admin', maskedPhone: '••••0010' },
                roles: ['admin'],
                capabilities: [],
                townAccess: { allTowns: true, towns: [] },
                session: window,
              },
              signingOut: false,
              error: undefined,
              signOut: async () => {},
              refresh: vi.fn(),
            }}
          >
            <AdminEcoCashSetupsPage />
          </AuthContext.Provider>
        ),
      },
    ],
  });
}

describe('staff EcoCash setup', () => {
  it('reaches shops beyond the first page', async () => {
    const user = userEvent.setup();
    const names = Array.from({ length: 101 }, (_, index) => `Shop number ${index + 1}`);
    mockServer.use(
      http.get('/api/v1/admin/food/ecocash-setups', ({ request }) => {
        const skip = Number(new URL(request.url).searchParams.get('skip'));
        return HttpResponse.json({
          items: names.slice(skip, skip + 100).map((shopName) => ({
            shopId: shopName,
            shopName,
            townId: 'town-1',
            status: 'SUBMITTED',
            updatedAt: '2026-12-26T10:00:00Z',
          })),
        });
      }),
    );
    staffPage();
    await user.click(await screen.findByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('Shop number 101')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeEnabled();
  });

  it('opens a shop, saves its API login and keeps no copy of it', async () => {
    const user = userEvent.setup();
    let staff: StaffEcoCashSetup = {
      shopId: 'shop-1',
      shopName: 'Pizza Inn Hwange',
      townId: 'town-1',
      available: true,
      status: 'WITH_ECOCASH',
      version: 3,
      consent,
      merchant,
      saved: { apiCredentials: false, merchantPin: false },
    };
    const bodies: unknown[] = [];
    mockServer.use(
      http.get('/api/v1/admin/food/ecocash-setups', () =>
        HttpResponse.json({ items: [{ ...staff, updatedAt: '2026-12-26T10:00:00Z' }] }),
      ),
      http.get(STAFF_URL, () => HttpResponse.json({ setup: staff })),
      http.post(`${STAFF_URL}/api-credentials`, async ({ request }) => {
        bodies.push(await request.json());
        staff = {
          ...staff,
          status: 'PIN_NEEDED',
          version: 4,
          saved: { apiCredentials: true, merchantPin: false },
        };
        return HttpResponse.json({ setup: staff });
      }),
    );
    const { store } = staffPage();
    await user.click(await screen.findByRole('button', { name: /Pizza Inn Hwange/ }));
    await user.click(await screen.findByRole('button', { name: 'Save API login' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/API username/), 'shop_user');
    await user.type(dialog.getByLabelText(/API password/), 'issued-secret');
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(bodies).toEqual([
      { expectedVersion: 3, apiUsername: 'shop_user', apiPassword: 'issued-secret' },
    ]);
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(JSON.stringify(store.getState())).not.toContain('issued-secret');
  });
});
