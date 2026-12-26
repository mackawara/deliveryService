import { baseApi } from '@/api/baseApi';
import type {
  EcoCashSetupStatus,
  EcoCashSetupSummary,
  OwnerEcoCashCommand,
  OwnerEcoCashSetup,
  StaffEcoCashCommand,
  StaffEcoCashSetup,
} from '@/api/dto/ecoCashSetup';

interface Scope {
  shopId: string;
  /** Separates cached setups by signed-in identity; never sent to the API. */
  scopeKey: string;
}

const ownerUrl = (shopId: string) => `/shop/shops/${encodeURIComponent(shopId)}/ecocash-setup`;
const staffUrl = (shopId: string) =>
  `/admin/food/shops/${encodeURIComponent(shopId)}/ecocash-setup`;
const tag = (shopId: string) => ({ type: 'EcoCashSetup' as const, id: shopId });
export const ECOCASH_SETUP_PAGE_SIZE = 100;
const LIST = { type: 'EcoCashSetup' as const, id: 'LIST' };

export const ecoCashSetupApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getOwnerEcoCashSetup: build.query<OwnerEcoCashSetup, Scope>({
      query: ({ shopId }) => ({ url: ownerUrl(shopId) }),
      transformResponse: (response: { setup: OwnerEcoCashSetup }) => response.setup,
      keepUnusedDataFor: 0,
      providesTags: (_result, _error, { shopId }) => [tag(shopId)],
    }),
    runOwnerEcoCashStep: build.mutation<
      OwnerEcoCashSetup,
      Scope & { command: OwnerEcoCashCommand; idempotencyKey: string }
    >({
      query: ({ shopId, command, idempotencyKey }) => ({
        url: `${ownerUrl(shopId)}/${command.step}`,
        method: 'POST',
        body: command.body,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
      transformResponse: (response: { setup: OwnerEcoCashSetup }) => response.setup,
      invalidatesTags: (_result, _error, { shopId }) => [tag(shopId)],
    }),
    listEcoCashSetups: build.query<
      EcoCashSetupSummary[],
      { scopeKey: string; status?: EcoCashSetupStatus; skip: number }
    >({
      query: ({ status, skip }) => ({
        url: '/admin/food/ecocash-setups',
        params: { limit: ECOCASH_SETUP_PAGE_SIZE, skip, ...(status ? { status } : {}) },
      }),
      transformResponse: (response: { items: EcoCashSetupSummary[] }) => response.items,
      keepUnusedDataFor: 0,
      providesTags: [LIST],
    }),
    getStaffEcoCashSetup: build.query<StaffEcoCashSetup, Scope>({
      query: ({ shopId }) => ({ url: staffUrl(shopId) }),
      transformResponse: (response: { setup: StaffEcoCashSetup }) => response.setup,
      keepUnusedDataFor: 0,
      providesTags: (_result, _error, { shopId }) => [tag(shopId)],
    }),
    runStaffEcoCashStep: build.mutation<
      StaffEcoCashSetup,
      Scope & { command: StaffEcoCashCommand; idempotencyKey: string }
    >({
      query: ({ shopId, command, idempotencyKey }) => ({
        url: `${staffUrl(shopId)}/${command.step}`,
        method: 'POST',
        body: command.body,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
      transformResponse: (response: { setup: StaffEcoCashSetup }) => response.setup,
      invalidatesTags: (_result, _error, { shopId }) => [tag(shopId), LIST],
    }),
  }),
});

export const {
  useGetOwnerEcoCashSetupQuery,
  useRunOwnerEcoCashStepMutation,
  useListEcoCashSetupsQuery,
  useGetStaffEcoCashSetupQuery,
  useRunStaffEcoCashStepMutation,
} = ecoCashSetupApi;
