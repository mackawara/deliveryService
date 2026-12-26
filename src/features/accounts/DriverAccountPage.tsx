import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import { useParams } from 'react-router-dom';

import type { DriverAccount, DriverLedgerEntry, DriverPayoutMethod } from '@/api/dto/accounts';
import type { FoodCashEntry } from '@/api/dto/foodFinance';
import {
  useAdjustDriverAccountMutation,
  useGetDriverAccountQuery,
  usePayDriverCommissionMutation,
} from '@/api/endpoints/accounts';
import { useRecordRiderCashHandInMutation } from '@/api/endpoints/foodFinance';
import type { NormalizedApiError } from '@/api/errors';
import { POLLING, polled } from '@/api/polling';
import { useStaffSession } from '@/auth/useAuth';
import { ApiError } from '@/components/ApiError';
import { FormDialog } from '@/components/FormDialog';
import { KeyValue } from '@/components/KeyValue';
import { Money } from '@/components/Money';
import { MoneyField } from '@/components/MoneyField';
import { PageHeader } from '@/components/PageHeader';
import { ReasonField, isReasonValid } from '@/components/ReasonField';
import { ResourceTable, type Column } from '@/components/ResourceTable';
import { Section } from '@/components/Section';
import { formatRate } from '@/lib/commission';
import { formatDateTime } from '@/lib/datetime';
import { foodFinanceScopeKey } from '@/lib/foodSettlementAccess';
import { centsToInput, formatCents, parseUsdToCents } from '@/lib/money';
import { useFinancialAction } from '@/lib/useFinancialAction';

/** The API accepts at most this many collections in one hand-in. */
const MAX_HAND_IN = 200;

const METHOD_LABELS: Record<DriverPayoutMethod, string> = {
  CASH: 'Cash',
  ECOCASH: 'EcoCash',
  BANK_TRANSFER: 'Bank transfer',
};
const ENTRY_LABELS: Record<DriverLedgerEntry['entryType'], string> = {
  COMMISSION: 'Commission',
  PAYOUT: 'Paid to driver',
  ADJUSTMENT: 'Correction',
};

const kept = (entry: FoodCashEntry) =>
  (entry.amountReceivedCents ?? 0) - (entry.changeGivenCents ?? 0);

/** Null for a negative amount too: each form says in words which way the money goes. */
const parsedCents = (value: string): number | null => {
  const parsed = parseUsdToCents(value);
  return parsed.ok && parsed.cents >= 0 ? parsed.cents : null;
};

interface DialogProps {
  account: DriverAccount;
  scopeKey: string;
  refresh: () => void;
  onClose: () => void;
}

/** Counts in everything the driver holds; an amount that differs opens a discrepancy. */
function CashInDialog({
  account,
  scopeKey,
  refresh,
  onClose,
  collections,
}: DialogProps & { collections: FoodCashEntry[] }) {
  // Frozen when the dialog opens, so a job finished meanwhile is not counted in unseen.
  const [entries] = useState(collections);
  const expected = entries.reduce((sum, entry) => sum + kept(entry), 0);
  const [amount, setAmount] = useState(centsToInput(expected));
  const [receipt, setReceipt] = useState('');
  const [reason, setReason] = useState('');
  const [record] = useRecordRiderCashHandInMutation();
  const received = parsedCents(amount);
  const difference = received === null ? 0 : received - expected;
  const action = useFinancialAction({
    scopeKey,
    allowUnconfirmedRetry: true,
    run: (amountReceivedCents: number, idempotencyKey: string) =>
      record({
        scopeKey,
        driverId: account.driver.id,
        ledgerEntryIds: entries.map((entry) => entry._id),
        collectionVersions: Object.fromEntries(entries.map((entry) => [entry._id, entry.version])),
        amountReceivedCents,
        receiptReference: receipt.trim(),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        idempotencyKey,
      }).unwrap(),
    refresh,
    successMessage: 'Cash recorded. The driver gets a WhatsApp receipt.',
    onSuccess: onClose,
  });
  return (
    <FormDialog
      open
      title={`Record cash from ${account.driver.name}`}
      description={`Count the cash with the driver. They should have ${formatCents(expected)} from ${entries.length} ${entries.length === 1 ? 'job' : 'jobs'}.`}
      submitLabel="Record cash"
      pending={action.pending}
      closeDisabled={action.unconfirmed === 'retryable'}
      error={action.error}
      unconfirmed={action.unconfirmed}
      onRetryUnconfirmed={() => void action.retryUnconfirmed()}
      disabled={
        received === null || !receipt.trim() || (difference !== 0 && !isReasonValid(reason))
      }
      onClose={onClose}
      onSubmit={() => {
        if (received !== null) void action.submit(received);
      }}
    >
      <MoneyField label="Amount counted" value={amount} onChange={setAmount} required />
      <TextField
        label="Receipt number"
        value={receipt}
        onChange={(event) => setReceipt(event.target.value)}
        helperText="From the receipt you give the driver."
        required
        fullWidth
      />
      {difference !== 0 ? (
        <>
          <Typography color="warning.main" role="status">
            {difference < 0
              ? `Short by ${formatCents(-difference)}. The driver will still owe this.`
              : `Over by ${formatCents(difference)}. This stays open until someone resolves it.`}
          </Typography>
          <ReasonField label="Why it differs" value={reason} onChange={setReason} />
        </>
      ) : null}
    </FormDialog>
  );
}

function PayoutDialog({ account, scopeKey, refresh, onClose }: DialogProps) {
  const owed = account.commission.balanceCents;
  const [amount, setAmount] = useState(centsToInput(owed));
  const [method, setMethod] = useState<DriverPayoutMethod>('CASH');
  const [reference, setReference] = useState('');
  const [pay] = usePayDriverCommissionMutation();
  const cents = parsedCents(amount);
  const tooMuch = cents !== null && cents > owed;
  const action = useFinancialAction({
    scopeKey,
    allowUnconfirmedRetry: true,
    run: (amountCents: number, idempotencyKey: string) =>
      pay({
        driverId: account.driver.id,
        amountCents,
        method,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        idempotencyKey,
      }).unwrap(),
    refresh,
    successMessage: 'Commission payment recorded. The driver gets a WhatsApp message.',
    onSuccess: onClose,
  });
  return (
    <FormDialog
      open
      title={`Record commission paid to ${account.driver.name}`}
      description={`Pay the driver first, then record it here. This does not send money. They are owed ${formatCents(owed)}.`}
      submitLabel="Record payment"
      pending={action.pending}
      closeDisabled={action.unconfirmed === 'retryable'}
      error={action.error}
      unconfirmed={action.unconfirmed}
      onRetryUnconfirmed={() => void action.retryUnconfirmed()}
      disabled={!cents || tooMuch || (method !== 'CASH' && !reference.trim())}
      onClose={onClose}
      onSubmit={() => {
        if (cents) void action.submit(cents);
      }}
    >
      <MoneyField
        label="Amount paid"
        value={amount}
        onChange={setAmount}
        error={tooMuch ? 'This is more than the driver is owed.' : undefined}
        required
      />
      <TextField
        select
        label="Paid by"
        value={method}
        onChange={(event) => setMethod(event.target.value as DriverPayoutMethod)}
      >
        {Object.entries(METHOD_LABELS).map(([value, label]) => (
          <MenuItem key={value} value={value}>
            {label}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label="Reference"
        value={reference}
        onChange={(event) => setReference(event.target.value)}
        required={method !== 'CASH'}
        helperText={
          method === 'CASH' ? 'Leave empty to get a receipt number.' : 'The transfer reference.'
        }
      />
    </FormDialog>
  );
}

function CorrectionDialog({ account, scopeKey, refresh, onClose }: DialogProps) {
  const [direction, setDirection] = useState<'add' | 'subtract'>('add');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [adjust] = useAdjustDriverAccountMutation();
  const cents = parsedCents(amount);
  const action = useFinancialAction({
    scopeKey,
    allowUnconfirmedRetry: true,
    run: (amountCents: number, idempotencyKey: string) =>
      adjust({
        driverId: account.driver.id,
        amountCents,
        reason: reason.trim(),
        idempotencyKey,
      }).unwrap(),
    refresh,
    successMessage: 'Correction recorded. The driver gets a WhatsApp message.',
    onSuccess: onClose,
  });
  return (
    <FormDialog
      open
      title={`Correct commission for ${account.driver.name}`}
      description="Changes only the commission owed, not the cash the driver holds."
      submitLabel="Record correction"
      pending={action.pending}
      closeDisabled={action.unconfirmed === 'retryable'}
      error={action.error}
      unconfirmed={action.unconfirmed}
      onRetryUnconfirmed={() => void action.retryUnconfirmed()}
      disabled={!cents || !isReasonValid(reason)}
      onClose={onClose}
      onSubmit={() => {
        if (cents) void action.submit(direction === 'add' ? cents : -cents);
      }}
    >
      <TextField
        select
        label="Change"
        value={direction}
        onChange={(event) => setDirection(event.target.value as 'add' | 'subtract')}
      >
        <MenuItem value="add">Add to what we owe</MenuItem>
        <MenuItem value="subtract">Take off what we owe</MenuItem>
      </TextField>
      <MoneyField label="Amount" value={amount} onChange={setAmount} required />
      <ReasonField value={reason} onChange={setReason} helperText="The driver sees this." />
    </FormDialog>
  );
}

const cashColumns: Array<Column<FoodCashEntry>> = [
  { id: 'when', header: 'Collected', render: (row) => formatDateTime(row.occurredAt) },
  { id: 'booking', header: 'Booking', render: (row) => row.bookingId.slice(-6) },
  { id: 'amount', header: 'Cash', align: 'right', render: (row) => <Money cents={kept(row)} /> },
];
const cashInColumns: Array<Column<DriverAccount['cashIns'][number]>> = [
  { id: 'when', header: 'Handed in', render: (row) => formatDateTime(row.at) },
  { id: 'receipt', header: 'Receipt', render: (row) => row.reference ?? '—' },
  {
    id: 'expected',
    header: 'Expected',
    align: 'right',
    render: (row) => <Money cents={row.expectedCents} />,
  },
  {
    id: 'received',
    header: 'Counted',
    align: 'right',
    render: (row) => <Money cents={row.receivedCents} />,
  },
];
const ledgerColumns: Array<Column<DriverLedgerEntry>> = [
  { id: 'when', header: 'Date', render: (row) => formatDateTime(row.occurredAt) },
  { id: 'type', header: 'Entry', render: (row) => ENTRY_LABELS[row.entryType] ?? row.entryType },
  {
    id: 'details',
    header: 'Details',
    render: (row) => {
      if (row.entryType === 'COMMISSION')
        return `${formatRate(row.rate?.basisPoints ?? null)} of ${formatCents(row.deliveryFeeCents)} delivery fee${row.waybill ? `, ${row.waybill}` : ''}`;
      if (row.entryType === 'PAYOUT')
        return [row.method ? METHOD_LABELS[row.method] : null, row.reference]
          .filter(Boolean)
          .join(', ');
      return row.reason ?? '—';
    },
  },
  {
    id: 'amount',
    header: 'Amount',
    align: 'right',
    render: (row) => <Money cents={row.amountCents} />,
  },
];

type OpenDialog = 'cash' | 'payout' | 'correction' | null;

/** One driver's two balances: customers' cash to hand in, and commission owed to them. */
export function DriverAccountPage() {
  const { driverId = '' } = useParams();
  const session = useStaffSession();
  const scopeKey = `${foodFinanceScopeKey(session)}:${driverId}`;
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const query = useGetDriverAccountQuery(driverId, polled(POLLING.finance));
  const account = query.currentData;
  const crumbs = [
    { label: 'Finance' },
    { label: 'Reconciliation', to: '/finance/reconciliation' },
    { label: account?.driver.name ?? 'Driver' },
  ];

  if (!account)
    return (
      <>
        <PageHeader title="Driver account" crumbs={crumbs} />
        {query.error ? (
          <ApiError
            error={query.error as NormalizedApiError}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <Box aria-busy="true" role="status" aria-label="Loading the account">
            <Skeleton height={160} />
          </Box>
        )}
      </>
    );

  const { cash, commission } = account;
  const collections = cash.entries.filter(
    (entry) => entry.entryType === 'COLLECTION' && !entry.handInId,
  );
  const stale = Boolean(query.error);
  const dialogProps: DialogProps = {
    account,
    scopeKey,
    refresh: () => void query.refetch(),
    onClose: () => setDialog(null),
  };
  return (
    <>
      <PageHeader
        title={account.driver.name}
        description="Customers' cash this driver holds, and the commission the office owes them."
        crumbs={crumbs}
      />
      <Stack spacing={3}>
        {stale ? (
          <ApiError
            error={query.error as NormalizedApiError}
            onRetry={() => void query.refetch()}
          />
        ) : null}
        <Section
          title="Cash to hand in"
          description="Drivers hand in everything they collected."
          actions={
            <Button
              variant="contained"
              disabled={stale || collections.length === 0}
              onClick={() => setDialog('cash')}
            >
              Record cash handed in
            </Button>
          }
        >
          <Stack spacing={2}>
            <KeyValue
              columns={3}
              entries={[
                {
                  label: 'Still owed',
                  value: <Money cents={cash.outstandingCents} emphasis srLabel="Still owed" />,
                },
                {
                  label: 'From jobs not handed in',
                  value: <Money cents={cash.unremittedCollectionCents} />,
                },
                {
                  label: 'Short on earlier hand-ins',
                  value: <Money cents={cash.unresolvedShortfallCents} />,
                },
              ]}
            />
            {collections.length > MAX_HAND_IN ? (
              <Typography variant="body2" color="text.secondary">
                One hand-in covers the oldest {MAX_HAND_IN} jobs. Record the rest separately.
              </Typography>
            ) : null}
            <ResourceTable
              caption="Cash collected and not handed in"
              columns={cashColumns}
              rows={collections}
              getRowId={(row) => row._id}
              emptyTitle="No cash waiting"
            />
          </Stack>
        </Section>
        <Section
          title="Commission"
          description={
            account.rateBasisPoints === null
              ? 'No rate has been set, so new sales earn no commission.'
              : `Current rate: ${formatRate(account.rateBasisPoints)} of the delivery fee.`
          }
          actions={
            <>
              <Button disabled={stale} onClick={() => setDialog('correction')}>
                Correct
              </Button>
              <Button
                variant="contained"
                disabled={stale || commission.balanceCents <= 0}
                onClick={() => setDialog('payout')}
              >
                Record payment
              </Button>
            </>
          }
        >
          <Stack spacing={2}>
            <KeyValue
              columns={3}
              entries={[
                {
                  label: 'Owed to driver',
                  value: (
                    <Money cents={commission.balanceCents} emphasis srLabel="Owed to driver" />
                  ),
                },
                {
                  label: 'Earned, with corrections',
                  value: <Money cents={commission.earnedCents + commission.adjustmentCents} />,
                },
                { label: 'Paid', value: <Money cents={commission.paidCents} /> },
              ]}
            />
            <ResourceTable
              caption="Commission entries"
              columns={ledgerColumns}
              rows={account.entries}
              getRowId={(row) => row._id}
              emptyTitle="No commission yet"
            />
          </Stack>
        </Section>
        <Section title="Cash handed in">
          <ResourceTable
            caption="Cash handed in at the office"
            columns={cashInColumns}
            rows={account.cashIns}
            getRowId={(row) => row.id}
            emptyTitle="No hand-ins yet"
          />
        </Section>
      </Stack>
      {dialog === 'cash' ? (
        <CashInDialog
          {...dialogProps}
          collections={collections
            .toSorted((a, b) => a.occurredAt.localeCompare(b.occurredAt))
            .slice(0, MAX_HAND_IN)}
        />
      ) : null}
      {dialog === 'payout' ? <PayoutDialog {...dialogProps} /> : null}
      {dialog === 'correction' ? <CorrectionDialog {...dialogProps} /> : null}
    </>
  );
}
