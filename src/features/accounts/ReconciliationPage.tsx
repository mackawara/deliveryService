import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type {
  ReconciliationDriver,
  ReconciliationException,
  ReconciliationExceptionCode,
  ReconciliationReport,
  ReconciliationShop,
} from '@/api/dto/accounts';
import { useGetReconciliationQuery } from '@/api/endpoints/accounts';
import type { NormalizedApiError } from '@/api/errors';
import { POLLING, polled } from '@/api/polling';
import { useTownScope } from '@/app/useTownScope';
import { ApiError } from '@/components/ApiError';
import { Money } from '@/components/Money';
import { PageHeader } from '@/components/PageHeader';
import { ResourceTable, type Column } from '@/components/ResourceTable';
import { hararePeriodInstant } from '@/features/finance/foodFinanceTime';
import { formatAge, formatDateTime } from '@/lib/datetime';

const DAY = 24 * 60 * 60 * 1000;
const HARARE_OFFSET = 2 * 60 * 60 * 1000;
const MAX_DAYS = 93;

const EXCEPTION_LABELS: Record<ReconciliationExceptionCode, string> = {
  CASH_NOT_RECORDED: 'Delivered for cash, but no cash was recorded',
  CUSTOMER_PAID_SHORT: 'Customer paid less than the amount due',
  ONLINE_PAYMENT_NOT_CONFIRMED: 'Delivered, but the online payment was never confirmed',
};

/** The date in Harare, `daysAgo` days back, as yyyy-mm-dd. */
const harareDate = (daysAgo = 0) =>
  new Date(Date.now() + HARARE_OFFSET - daysAgo * DAY).toISOString().slice(0, 10);

function Figure({ label, cents, note }: { label: string; cents: number; note?: string }) {
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography component="p" variant="h5">
        <Money cents={cents} emphasis srLabel={label} />
      </Typography>
      {note ? (
        <Typography variant="caption" color="text.secondary">
          {note}
        </Typography>
      ) : null}
    </Paper>
  );
}

function Figures({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box component="section" aria-label={title}>
      <Typography component="h2" variant="h6" sx={{ mb: 1 }}>
        {title}
      </Typography>
      <Box
        sx={{
          display: 'grid',
          gap: 2,
          gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' },
        }}
      >
        {children}
      </Box>
    </Box>
  );
}

const driverColumns: Array<Column<ReconciliationDriver>> = [
  {
    id: 'driver',
    header: 'Driver',
    render: (row) => (
      <Link component={RouterLink} to={`/finance/drivers/${encodeURIComponent(row.driverId)}`}>
        {row.name}
      </Link>
    ),
  },
  {
    id: 'collected',
    header: 'Cash collected',
    align: 'right',
    render: (row) => <Money cents={row.collectedCents} />,
  },
  {
    id: 'handedIn',
    header: 'Handed in',
    align: 'right',
    render: (row) => <Money cents={row.handedInCents} />,
  },
  {
    id: 'holding',
    header: 'Holding now',
    align: 'right',
    render: (row) => (
      <Stack sx={{ alignItems: 'flex-end' }}>
        <Money cents={row.holdingCents} emphasis />
        {row.shortCents > 0 ? (
          <Typography variant="caption" color="error.main">
            includes <Money cents={row.shortCents} /> short
          </Typography>
        ) : null}
      </Stack>
    ),
  },
  {
    id: 'oldest',
    header: 'Oldest cash',
    render: (row) => (row.oldestCashAt ? formatAge(row.oldestCashAt) : '—'),
  },
  {
    id: 'commission',
    header: 'Commission earned',
    align: 'right',
    render: (row) => <Money cents={row.commissionCents} />,
  },
  {
    id: 'owed',
    header: 'Commission owed now',
    align: 'right',
    render: (row) => <Money cents={row.owedCommissionCents} />,
  },
];

const shopColumns: Array<Column<ReconciliationShop>> = [
  { id: 'shop', header: 'Shop', render: (row) => row.name },
  {
    id: 'sales',
    header: 'Food sales',
    align: 'right',
    render: (row) => <Money cents={row.salesCents} />,
  },
  {
    id: 'commission',
    header: 'Our commission',
    align: 'right',
    render: (row) => <Money cents={row.commissionCents} />,
  },
  {
    id: 'owedTo',
    header: 'We owe the shop',
    align: 'right',
    render: (row) => <Money cents={row.owedToShopCents} />,
  },
  {
    id: 'owedBy',
    header: 'The shop owes us',
    align: 'right',
    render: (row) => (
      <Stack sx={{ alignItems: 'flex-end' }}>
        <Money cents={row.owedByShopCents} />
        {row.overLimit ? (
          <Typography variant="caption" color="error.main">
            over the limit
          </Typography>
        ) : null}
      </Stack>
    ),
  },
];

function Report({ report }: { report: ReconciliationReport }) {
  const { sales, platform, cash, now } = report;
  const names = new Map(report.drivers.map((driver) => [driver.driverId, driver.name]));
  const exceptionColumns: Array<Column<ReconciliationException>> = [
    { id: 'problem', header: 'Problem', render: (row) => EXCEPTION_LABELS[row.code] ?? row.code },
    { id: 'booking', header: 'Booking', render: (row) => row.waybill ?? row.bookingId.slice(-6) },
    {
      id: 'driver',
      header: 'Driver',
      render: (row) => (row.driverId ? (names.get(row.driverId) ?? row.driverId.slice(-6)) : '—'),
    },
    {
      id: 'amount',
      header: 'Missing',
      align: 'right',
      render: (row) => <Money cents={row.amountCents} />,
    },
  ];
  return (
    <Stack spacing={3}>
      <Figures title="Earned in this period">
        <Figure
          label="Delivery fees"
          cents={platform.deliveryFeeCents}
          note={`${sales.deliveries} deliveries`}
        />
        <Figure
          label="Shop commission"
          cents={platform.shopCommissionCents}
          note="From food sales"
        />
        <Figure
          label="Driver commission"
          cents={platform.driverCommissionCents}
          note="Drivers’ share of the fees"
        />
        <Figure
          label="Kept by the platform"
          cents={platform.netCents}
          note="Fees and shop commission, less driver commission"
        />
      </Figures>
      <Figures title="Cash in this period">
        <Figure label="Collected by drivers" cents={cash.collectedCents} />
        <Figure label="Handed in at the office" cents={cash.handedInCents} />
      </Figures>
      <Figures title="Right now">
        <Figure
          label="Cash drivers still hold"
          cents={now.driversHoldCents}
          note="Not yet handed in"
        />
        <Figure label="Commission owed to drivers" cents={now.owedToDriversCents} />
        <Figure label="Owed to shops" cents={now.owedToShopsCents} />
        <Figure label="Owed by shops" cents={now.owedByShopsCents} />
      </Figures>
      {now.writtenOffCents > 0 || now.driversOverpaidCents > 0 ? (
        <Alert severity="info">
          Drivers have handed in <Money cents={now.driversOverpaidCents} /> too much, and{' '}
          <Money cents={now.writtenOffCents} /> of missing cash has been written off.
        </Alert>
      ) : null}
      <Box component="section">
        <Typography component="h2" variant="h6" sx={{ mb: 1 }}>
          Needs checking
        </Typography>
        <ResourceTable
          caption="Deliveries with missing money"
          columns={exceptionColumns}
          rows={report.exceptions}
          getRowId={(row) => row.bookingId}
          emptyTitle="Nothing to check"
          emptyDescription="Every delivery in this period has its money recorded."
        />
      </Box>
      <Box component="section">
        <Typography component="h2" variant="h6" sx={{ mb: 1 }}>
          Drivers
        </Typography>
        <ResourceTable
          caption="Driver cash and commission"
          columns={driverColumns}
          rows={report.drivers}
          getRowId={(row) => row.driverId}
          emptyTitle="No drivers"
        />
      </Box>
      <Box component="section">
        <Typography component="h2" variant="h6" sx={{ mb: 1 }}>
          Shops
        </Typography>
        <ResourceTable
          caption="Shop sales and commission"
          columns={shopColumns}
          rows={report.shops}
          getRowId={(row) => row.shopId}
          emptyTitle="No shops"
        />
      </Box>
    </Stack>
  );
}

/** What the platform earned, what cash moved, and who is holding whose money. */
export function ReconciliationPage() {
  const { townId } = useTownScope();
  const [params, setParams] = useSearchParams();
  const today = harareDate();
  const fromDate = params.get('from') ?? today;
  const toDate = params.get('to') ?? today;
  const setPeriod = (from: string, to: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set('from', from);
        next.set('to', to);
        return next;
      },
      { replace: true },
    );

  const from = hararePeriodInstant(fromDate);
  const lastDay = hararePeriodInstant(toDate);
  // The last day is included, so the period ends at the following midnight.
  const to = lastDay ? new Date(Date.parse(lastDay) + DAY).toISOString() : null;
  const days = from && to ? (Date.parse(to) - Date.parse(from)) / DAY : 0;
  const valid = days >= 1 && days <= MAX_DAYS;
  const query = useGetReconciliationQuery(
    { from: from ?? '', to: to ?? '', townId },
    { ...polled(POLLING.finance), skip: !valid },
  );
  const report = valid ? query.currentData : undefined;

  return (
    <>
      <PageHeader
        title="Reconciliation"
        description="Fees, commission and cash for a period, and who is holding money now."
        crumbs={[{ label: 'Finance' }, { label: 'Reconciliation' }]}
        meta={
          report ? (
            <Typography variant="caption" color="text.secondary">
              Updated {formatDateTime(report.generatedAt)}
            </Typography>
          ) : null
        }
      />
      <Stack spacing={3}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: 'center' }}>
          <TextField
            type="date"
            size="small"
            label="From"
            value={fromDate}
            onChange={(event) => setPeriod(event.target.value, toDate)}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <TextField
            type="date"
            size="small"
            label="To"
            value={toDate}
            onChange={(event) => setPeriod(fromDate, event.target.value)}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <Stack direction="row" spacing={1}>
            <Button size="small" onClick={() => setPeriod(today, today)}>
              Today
            </Button>
            <Button size="small" onClick={() => setPeriod(harareDate(6), today)}>
              Last 7 days
            </Button>
            <Button size="small" onClick={() => setPeriod(`${today.slice(0, 7)}-01`, today)}>
              This month
            </Button>
          </Stack>
        </Stack>
        {valid ? null : (
          <Alert severity="warning">
            Choose a period of 1 to {MAX_DAYS} days that ends on or after its first day.
          </Alert>
        )}
        {valid && query.error ? (
          <ApiError
            error={query.error as NormalizedApiError}
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {report ? <Report report={report} /> : null}
        {valid && !report && !query.error ? (
          <Box aria-busy="true" role="status" aria-label="Loading the report">
            <Skeleton height={120} />
            <Skeleton height={120} />
          </Box>
        ) : null}
      </Stack>
    </>
  );
}
