import type { EcoCashBusinessType, EcoCashSetupStatus } from '@/api/dto/ecoCashSetup';

type ChipColor = 'default' | 'info' | 'warning' | 'success';

export const setupStatus: Record<EcoCashSetupStatus, { label: string; color: ChipColor }> = {
  NOT_STARTED: { label: 'Not started', color: 'default' },
  DRAFT: { label: 'Merchant details needed', color: 'warning' },
  SUBMITTED: { label: 'Being checked', color: 'info' },
  NEEDS_CHANGES: { label: 'Changes needed', color: 'warning' },
  WITH_ECOCASH: { label: 'Waiting for EcoCash', color: 'info' },
  PIN_NEEDED: { label: 'Merchant PIN needed', color: 'warning' },
  READY_TO_TEST: { label: 'Ready for a test payment', color: 'success' },
  WITHDRAWN: { label: 'Permission withdrawn', color: 'default' },
};

export const businessTypes: Record<EcoCashBusinessType, string> = {
  SOLE_TRADER: 'Sole trader',
  COMPANY: 'Company',
  OTHER: 'Other organisation',
};
