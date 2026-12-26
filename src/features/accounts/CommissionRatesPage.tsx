import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import InputAdornment from '@mui/material/InputAdornment';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useState } from 'react';

import type {
  CommissionRateChange,
  CommissionRateView,
  SetCommissionRateBody,
} from '@/api/dto/accounts';
import {
  useListCommissionRateHistoryQuery,
  useListCommissionRatesQuery,
  useSetCommissionRateMutation,
} from '@/api/endpoints/accounts';
import type { NormalizedApiError } from '@/api/errors';
import { useTownScope } from '@/app/useTownScope';
import { useStaffSession } from '@/auth/useAuth';
import { FormDialog } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { ReasonField, isReasonValid } from '@/components/ReasonField';
import { ResourceTable, type Column } from '@/components/ResourceTable';
import { Section } from '@/components/Section';
import { hararePeriodInstant } from '@/features/finance/foodFinanceTime';
import { formatRate, parseRate } from '@/lib/commission';
import { formatDateTime } from '@/lib/datetime';
import { hasAnyRole } from '@/lib/permissions';
import { useGuardedAction } from '@/lib/useGuardedAction';

const rateId = (rate: CommissionRateView) => `${rate.kind}:${rate.townId}:${rate.subjectId ?? '*'}`;

/** A returned-to-town revision has no percentage of its own. */
const describeRate = (basisPoints: number | null, ownRate: boolean) =>
  basisPoints === null && ownRate ? 'Town rate' : formatRate(basisPoints);

function ChangeRateDialog({
  rate,
  refresh,
  onClose,
}: {
  rate: CommissionRateView;
  refresh: () => void;
  onClose: () => void;
}) {
  const [percent, setPercent] = useState('');
  const [useTownRate, setUseTownRate] = useState(false);
  const [starts, setStarts] = useState<'now' | 'date'>('now');
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [setRate] = useSetCommissionRateMutation();
  const basisPoints = parseRate(percent);
  const effectiveFrom = hararePeriodInstant(date);
  const ownDriverRate = rate.kind === 'DRIVER' && Boolean(rate.subjectId);
  const action = useGuardedAction({
    run: (body: SetCommissionRateBody) => setRate(body).unwrap(),
    refresh,
    successMessage: (change: CommissionRateChange) =>
      `Rate saved. ${change.informedCount} ${change.informedCount === 1 ? 'person' : 'people'} will be told on WhatsApp.`,
    onSuccess: onClose,
  });
  return (
    <FormDialog
      open
      title={`Change commission: ${rate.name}`}
      description={
        rate.kind === 'SHOP'
          ? 'A percentage of the food total on each order.'
          : 'A percentage of the delivery fee on each job.'
      }
      submitLabel="Save rate"
      pending={action.pending}
      error={action.error}
      unconfirmed={action.unconfirmed}
      disabled={
        (!useTownRate && basisPoints === null) ||
        (starts === 'date' && !effectiveFrom) ||
        !isReasonValid(reason)
      }
      onClose={onClose}
      onSubmit={() =>
        void action.submit({
          kind: rate.kind,
          ...(rate.subjectId ? { subjectId: rate.subjectId } : { townId: rate.townId }),
          basisPoints: useTownRate ? null : basisPoints,
          ...(starts === 'date' && effectiveFrom ? { effectiveFrom } : {}),
          reason: reason.trim(),
          expectedVersion: rate.version,
        })
      }
    >
      <Alert severity="info">
        Orders the customer confirms before the change keep the old rate, even if they are delivered
        later. Everyone affected is told on WhatsApp.
      </Alert>
      {ownDriverRate ? (
        <TextField
          select
          label="Rate type"
          value={useTownRate ? 'town' : 'own'}
          onChange={(event) => setUseTownRate(event.target.value === 'town')}
        >
          <MenuItem value="own">This driver’s own rate</MenuItem>
          <MenuItem value="town">Same as the town</MenuItem>
        </TextField>
      ) : null}
      {useTownRate ? null : (
        <TextField
          label="New rate"
          value={percent}
          onChange={(event) => setPercent(event.target.value)}
          error={percent !== '' && basisPoints === null}
          helperText={`Now ${formatRate(rate.basisPoints)}. Enter 0 to 100, such as 12.5.`}
          inputMode="decimal"
          required
          slotProps={{
            input: { endAdornment: <InputAdornment position="end">%</InputAdornment> },
          }}
        />
      )}
      <TextField
        select
        label="Starts"
        value={starts}
        onChange={(event) => setStarts(event.target.value as 'now' | 'date')}
      >
        <MenuItem value="now">As soon as I save</MenuItem>
        <MenuItem value="date">On a later date</MenuItem>
      </TextField>
      {starts === 'date' ? (
        <TextField
          type="date"
          label="Start date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
          helperText="Starts at midnight, Harare time."
          required
          slotProps={{ inputLabel: { shrink: true } }}
        />
      ) : null}
      <ReasonField value={reason} onChange={setReason} />
    </FormDialog>
  );
}

function HistoryDialog({ rate, onClose }: { rate: CommissionRateView; onClose: () => void }) {
  const { kind, townId, subjectId } = rate;
  const query = useListCommissionRateHistoryQuery({ kind, townId, subjectId });
  const ownRate = kind === 'DRIVER' && Boolean(subjectId);
  const columns: Array<Column<CommissionRateChange>> = [
    { id: 'from', header: 'Applies from', render: (row) => formatDateTime(row.effectiveFrom) },
    {
      id: 'rate',
      header: 'Rate',
      render: (row) =>
        `${describeRate(row.previousBasisPoints, false)} to ${describeRate(row.basisPoints, ownRate)}`,
    },
    { id: 'reason', header: 'Reason', render: (row) => row.reason },
    { id: 'informed', header: 'People told', align: 'right', render: (row) => row.informedCount },
  ];
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>Rate history: {rate.name}</DialogTitle>
      <DialogContent>
        <ResourceTable
          caption="Rate changes"
          columns={columns}
          rows={query.currentData ?? []}
          getRowId={(row) => row._id}
          isLoading={query.isLoading}
          error={query.error as NormalizedApiError | undefined}
          onRetry={() => void query.refetch()}
          emptyTitle="No changes recorded"
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Shop and driver commission. Administrators set rates; finance can read them. */
export function CommissionRatesPage() {
  const session = useStaffSession();
  const canChange = hasAnyRole(session, ['admin']);
  const { townId } = useTownScope();
  const [open, setOpen] = useState<{ kind: 'change' | 'history'; rate: CommissionRateView }>();
  const query = useListCommissionRatesQuery();
  const inTown = (rates: CommissionRateView[] = []) =>
    rates.filter((rate) => !townId || rate.townId === townId);

  const columns: Array<Column<CommissionRateView>> = [
    { id: 'name', header: 'Name', render: (rate) => rate.name },
    {
      id: 'rate',
      header: 'Rate now',
      render: (rate) => (
        <Stack>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {formatRate(rate.basisPoints)}
          </Typography>
          {rate.inherited ? (
            <Typography variant="caption" color="text.secondary">
              Town rate
            </Typography>
          ) : null}
        </Stack>
      ),
    },
    {
      id: 'scheduled',
      header: 'Coming up',
      render: (rate) =>
        rate.scheduled
          ? `${describeRate(rate.scheduled.basisPoints, Boolean(rate.subjectId) && rate.kind === 'DRIVER')} from ${formatDateTime(rate.scheduled.effectiveFrom)}`
          : '—',
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      render: (rate) => (
        <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
          <Button
            size="small"
            aria-label={`History for ${rate.name}`}
            onClick={() => setOpen({ kind: 'history', rate })}
          >
            History
          </Button>
          {canChange ? (
            <Button
              size="small"
              variant="outlined"
              aria-label={`Change rate for ${rate.name}`}
              onClick={() => setOpen({ kind: 'change', rate })}
            >
              Change
            </Button>
          ) : null}
        </Stack>
      ),
    },
  ];
  const table = (caption: string, rates: CommissionRateView[], emptyTitle: string) => (
    <ResourceTable
      caption={caption}
      columns={columns}
      rows={rates}
      getRowId={rateId}
      isLoading={query.isLoading}
      isFetching={query.isFetching}
      error={query.error as NormalizedApiError | undefined}
      onRetry={() => void query.refetch()}
      emptyTitle={emptyTitle}
    />
  );
  return (
    <>
      <PageHeader
        title="Commission rates"
        description="What shops pay the platform and what drivers earn. A change never affects earlier sales."
        crumbs={[{ label: 'Finance' }, { label: 'Commission rates' }]}
      />
      <Stack spacing={3}>
        <Section title="Shops" description="The platform's share of the food total.">
          {table('Shop commission rates', inTown(query.data?.shops), 'No active shops')}
        </Section>
        <Section title="Drivers" description="The driver's share of the delivery fee.">
          {table('Driver commission rates', inTown(query.data?.drivers), 'No drivers')}
        </Section>
      </Stack>
      {open?.kind === 'change' ? (
        <ChangeRateDialog
          rate={open.rate}
          refresh={() => void query.refetch()}
          onClose={() => setOpen(undefined)}
        />
      ) : null}
      {open?.kind === 'history' ? (
        <HistoryDialog rate={open.rate} onClose={() => setOpen(undefined)} />
      ) : null}
    </>
  );
}
