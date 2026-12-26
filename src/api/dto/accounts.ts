import type { Actor, IsoDateTime, WireDocument, WireVersioned } from '@/api/dto/common';
import type { DriverCashBalance } from '@/api/dto/foodFinance';

/** SHOP is a share of the food subtotal; DRIVER is a share of the delivery fee. */
export type CommissionRateKind = 'SHOP' | 'DRIVER';

export interface CommissionRateView {
  kind: CommissionRateKind;
  townId: string;
  /** Absent on a town's standard driver rate. */
  subjectId?: string;
  name: string;
  /** In force now; null when nothing has been set. */
  basisPoints: number | null;
  /** The driver has no rate of their own and follows the town's. */
  inherited: boolean;
  effectiveFrom: IsoDateTime | null;
  scheduled: { basisPoints: number | null; effectiveFrom: IsoDateTime } | null;
  version: number;
}
export interface CommissionRates {
  shops: CommissionRateView[];
  drivers: CommissionRateView[];
}
export interface CommissionRateChange extends WireDocument, WireVersioned {
  kind: CommissionRateKind;
  townId: string;
  subjectId?: string;
  basisPoints: number | null;
  previousBasisPoints: number | null;
  effectiveFrom: IsoDateTime;
  reason: string;
  recordedBy: Actor;
  informedCount: number;
}
export interface SetCommissionRateBody {
  kind: CommissionRateKind;
  townId?: string;
  subjectId?: string;
  /** Null returns a driver to the town's rate. */
  basisPoints: number | null;
  effectiveFrom?: IsoDateTime;
  reason: string;
  expectedVersion: number;
}

export type DriverPayoutMethod = 'CASH' | 'ECOCASH' | 'BANK_TRANSFER';
export interface DriverLedgerEntry extends WireDocument, WireVersioned {
  driverId: string;
  entryType: 'COMMISSION' | 'PAYOUT' | 'ADJUSTMENT';
  /** Signed: what the office owes the driver goes up or down by this. */
  amountCents: number;
  occurredAt: IsoDateTime;
  bookingId?: string;
  waybill?: string;
  deliveryFeeCents?: number;
  rate?: { basisPoints: number };
  method?: DriverPayoutMethod;
  reference?: string;
  reason?: string;
}
export interface DriverAccount {
  driver: { id: string; name: string; townId: string };
  cash: DriverCashBalance;
  commission: {
    earnedCents: number;
    adjustmentCents: number;
    paidCents: number;
    balanceCents: number;
  };
  rateBasisPoints: number | null;
  entries: DriverLedgerEntry[];
  cashIns: Array<{
    id: string;
    at: IsoDateTime;
    expectedCents: number;
    receivedCents: number;
    reference?: string;
  }>;
}

export type ReconciliationExceptionCode =
  'CASH_NOT_RECORDED' | 'CUSTOMER_PAID_SHORT' | 'ONLINE_PAYMENT_NOT_CONFIRMED';
export interface ReconciliationDriver {
  driverId: string;
  name: string;
  townId: string;
  collectedCents: number;
  handedInCents: number;
  commissionCents: number;
  holdingCents: number;
  /** Part of `holdingCents`: missing from cash already handed in. */
  shortCents: number;
  oldestCashAt: IsoDateTime | null;
  owedCommissionCents: number;
}
export interface ReconciliationShop {
  shopId: string;
  name: string;
  townId: string;
  salesCents: number;
  commissionCents: number;
  owedToShopCents: number;
  owedByShopCents: number;
  overLimit: boolean;
}
export interface ReconciliationException {
  code: ReconciliationExceptionCode;
  bookingId: string;
  waybill?: string;
  driverId?: string;
  amountCents: number;
}
export interface ReconciliationReport {
  from: IsoDateTime;
  to: IsoDateTime;
  generatedAt: IsoDateTime;
  sales: { deliveries: number; foodCents: number; deliveryFeeCents: number; totalCents: number };
  platform: {
    deliveryFeeCents: number;
    shopCommissionCents: number;
    driverCommissionCents: number;
    netCents: number;
  };
  cash: { collectedCents: number; handedInCents: number };
  now: {
    driversHoldCents: number;
    driversOverpaidCents: number;
    writtenOffCents: number;
    owedToDriversCents: number;
    owedToShopsCents: number;
    owedByShopsCents: number;
  };
  drivers: ReconciliationDriver[];
  shops: ReconciliationShop[];
  exceptions: ReconciliationException[];
}
