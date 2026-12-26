import { queryParams } from '@/api/adapters';
import { baseApi } from '@/api/baseApi';
import type {
  CommissionRateChange,
  CommissionRates,
  CommissionRateView,
  DriverAccount,
  DriverLedgerEntry,
  DriverPayoutMethod,
  ReconciliationReport,
  SetCommissionRateBody,
} from '@/api/dto/accounts';

const driverPath = (driverId: string) => `/admin/drivers/${encodeURIComponent(driverId)}`;

/** Commission rates, driver accounts and the reconciliation report. */
export const accountsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getReconciliation: build.query<
      ReconciliationReport,
      { from: string; to: string; townId?: string | null }
    >({
      query: ({ from, to, townId }) => ({
        url: '/admin/reconciliation',
        params: queryParams({ from, to, townId }),
      }),
      keepUnusedDataFor: 0,
      providesTags: ['Account', 'CashEntry', 'FoodBalance'],
    }),
    listCommissionRates: build.query<CommissionRates, void>({
      query: () => '/admin/commission-rates',
      providesTags: ['CommissionRate'],
    }),
    listCommissionRateHistory: build.query<
      CommissionRateChange[],
      Pick<CommissionRateView, 'kind' | 'townId' | 'subjectId'>
    >({
      query: ({ kind, townId, subjectId }) => ({
        url: '/admin/commission-rates/history',
        params: queryParams({ kind, townId, subjectId }),
      }),
      transformResponse: (response: { items: CommissionRateChange[] }) => response.items,
      providesTags: ['CommissionRate'],
    }),
    setCommissionRate: build.mutation<CommissionRateChange, SetCommissionRateBody>({
      query: (body) => ({ url: '/admin/commission-rates', method: 'POST', body }),
      transformResponse: (response: { rate: CommissionRateChange }) => response.rate,
      invalidatesTags: ['CommissionRate', 'Account', 'Shop'],
    }),
    getDriverAccount: build.query<DriverAccount, string>({
      query: (driverId) => `${driverPath(driverId)}/account`,
      keepUnusedDataFor: 0,
      providesTags: ['Account', 'CashEntry'],
    }),
    payDriverCommission: build.mutation<
      DriverLedgerEntry,
      {
        driverId: string;
        amountCents: number;
        method: DriverPayoutMethod;
        reference?: string;
        idempotencyKey: string;
      }
    >({
      query: ({ driverId, idempotencyKey, ...body }) => ({
        url: `${driverPath(driverId)}/commission-payouts`,
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
      transformResponse: (response: { entry: DriverLedgerEntry }) => response.entry,
      invalidatesTags: ['Account'],
    }),
    adjustDriverAccount: build.mutation<
      DriverLedgerEntry,
      { driverId: string; amountCents: number; reason: string; idempotencyKey: string }
    >({
      query: ({ driverId, idempotencyKey, ...body }) => ({
        url: `${driverPath(driverId)}/account-adjustments`,
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
      transformResponse: (response: { entry: DriverLedgerEntry }) => response.entry,
      invalidatesTags: ['Account'],
    }),
  }),
});

export const {
  useGetReconciliationQuery,
  useListCommissionRatesQuery,
  useListCommissionRateHistoryQuery,
  useSetCommissionRateMutation,
  useGetDriverAccountQuery,
  usePayDriverCommissionMutation,
  useAdjustDriverAccountMutation,
} = accountsApi;
