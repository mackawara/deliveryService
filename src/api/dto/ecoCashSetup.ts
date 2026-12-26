import type { IsoDateTime } from '@/api/dto/common';

export const ECOCASH_SETUP_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'NEEDS_CHANGES',
  'WITH_ECOCASH',
  'PIN_NEEDED',
  'READY_TO_TEST',
  'WITHDRAWN',
] as const;
export type EcoCashSetupStatus = 'NOT_STARTED' | (typeof ECOCASH_SETUP_STATUSES)[number];
export type EcoCashBusinessType = 'SOLE_TRADER' | 'COMPANY' | 'OTHER';

export interface EcoCashMerchantDetails {
  businessType: EcoCashBusinessType;
  legalName: string;
  merchantName: string;
  merchantCode: string;
  merchantNumber: string;
}

/** The API says only whether a credential is saved; it never returns one. */
export interface EcoCashSetup {
  shopId: string;
  available: boolean;
  blockedReason?: string;
  status: EcoCashSetupStatus;
  version: number;
  consent?: {
    current: boolean;
    signatoryName: string;
    signatoryPosition: string;
    termsVersion: string;
    permissionVersion: string;
    acceptedAt: IsoDateTime;
    withdrawnAt?: IsoDateTime;
  };
  merchant?: EcoCashMerchantDetails;
  changesReason?: string;
  applicationReference?: string;
  submittedAt?: IsoDateTime;
  saved: { apiCredentials: boolean; merchantPin: boolean };
}

export interface OwnerEcoCashSetup extends EcoCashSetup {
  canManage: boolean;
  agreement: {
    termsVersion: string | null;
    termsText: string | null;
    permissionVersion: string;
    permissions: Array<{ code: string; text: string }>;
  };
}

export interface StaffEcoCashSetup extends EcoCashSetup {
  shopName: string;
  branchName?: string;
  townId: string;
}

export interface EcoCashSetupSummary {
  shopId: string;
  shopName: string;
  branchName?: string;
  townId: string;
  status: EcoCashSetupStatus;
  submittedAt?: IsoDateTime;
  updatedAt: IsoDateTime;
}

interface Command {
  expectedVersion: number;
}

export type OwnerEcoCashCommand =
  | {
      step: 'consent';
      body: Command & {
        termsVersion: string;
        permissionVersion: string;
        permissions: string[];
        acceptTerms: true;
        confirmAuthority: true;
        signatoryName: string;
        signatoryPosition: string;
      };
    }
  | { step: 'details'; body: Command & EcoCashMerchantDetails }
  | { step: 'pin'; body: Command & { merchantPin: string } }
  | { step: 'withdraw'; body: Command };

export type StaffEcoCashCommand =
  | { step: 'sent-to-ecocash'; body: Command & { applicationReference?: string } }
  | { step: 'needs-changes'; body: Command & { reason: string } }
  | { step: 'api-credentials'; body: Command & { apiUsername: string; apiPassword: string } };
