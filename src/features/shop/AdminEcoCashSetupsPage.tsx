import {
  Alert,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Chip,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import {
  ECOCASH_SETUP_STATUSES,
  type EcoCashSetupStatus,
  type StaffEcoCashCommand,
  type StaffEcoCashSetup,
} from '@/api/dto/ecoCashSetup';
import {
  ECOCASH_SETUP_PAGE_SIZE,
  useGetStaffEcoCashSetupQuery,
  useListEcoCashSetupsQuery,
  useRunStaffEcoCashStepMutation,
} from '@/api/endpoints/ecoCashSetup';
import type { NormalizedApiError } from '@/api/errors';
import { useAuth } from '@/auth/useAuth';
import { ApiError } from '@/components/ApiError';
import { FormDialog } from '@/components/FormDialog';
import { KeyValue } from '@/components/KeyValue';
import { PageHeader } from '@/components/PageHeader';
import { appConfig } from '@/config';
import { formatDateTime } from '@/lib/datetime';
import { foodFinanceScopeKey } from '@/lib/foodSettlementAccess';
import { useFinancialAction } from '@/lib/useFinancialAction';
import { businessTypes, setupStatus } from './ecoCashSetupView';

type StaffStep = StaffEcoCashCommand['step'];

const ACTIONS: Record<StaffStep, { label: string; description: string; from: string[] }> = {
  'sent-to-ecocash': {
    label: 'Mark as sent to EcoCash',
    description: 'Record that the application was submitted on the EcoCash developer portal.',
    from: ['SUBMITTED'],
  },
  'api-credentials': {
    label: 'Save API login',
    description:
      'Enter the API login EcoCash issued for this shop. It is stored encrypted and never shown again.',
    from: ['WITH_ECOCASH', 'PIN_NEEDED', 'READY_TO_TEST'],
  },
  'needs-changes': {
    label: 'Ask for changes',
    description:
      'The owner sees your reason and can send corrected details. Any saved API login and PIN are erased.',
    from: ['SUBMITTED', 'WITH_ECOCASH', 'PIN_NEEDED', 'READY_TO_TEST'],
  },
};

const EMPTY = { reference: '', reason: '', username: '', password: '' };

function commandFor(step: StaffStep, form: typeof EMPTY, version: number): StaffEcoCashCommand {
  switch (step) {
    case 'sent-to-ecocash':
      return {
        step,
        body: {
          expectedVersion: version,
          ...(form.reference.trim() ? { applicationReference: form.reference.trim() } : {}),
        },
      };
    case 'needs-changes':
      return { step, body: { expectedVersion: version, reason: form.reason.trim() } };
    case 'api-credentials':
      return {
        step,
        body: {
          expectedVersion: version,
          apiUsername: form.username.trim(),
          apiPassword: form.password,
        },
      };
  }
}

function SetupDetail({ shopId, scopeKey }: { shopId: string; scopeKey: string }) {
  const query = useGetStaffEcoCashSetupQuery({ shopId, scopeKey });
  const [run, mutation] = useRunStaffEcoCashStepMutation();
  const [step, setStep] = useState<StaffStep | null>(null);
  const [form, setForm] = useState(EMPTY);
  const setup: StaffEcoCashSetup | undefined = query.error ? undefined : query.currentData;
  const close = () => {
    setStep(null);
    setForm(EMPTY);
  };
  const action = useFinancialAction({
    scopeKey: `${scopeKey}:ecocash-staff:${shopId}`,
    run: async (command: StaffEcoCashCommand, idempotencyKey: string) => {
      try {
        return await run({ shopId, scopeKey, command, idempotencyKey }).unwrap();
      } finally {
        // The mutation cache keeps its arguments, and one of them can be a password.
        mutation.reset();
      }
    },
    refresh: () => void query.refetch(),
    allowUnconfirmedRetry: true,
    successMessage: 'EcoCash setup updated.',
    onSuccess: close,
  });
  const locked = action.pending || Boolean(action.unconfirmed);
  const complete =
    step === 'sent-to-ecocash' ||
    (step === 'needs-changes' && form.reason.trim().length >= 3) ||
    (step === 'api-credentials' && form.username.trim().length > 0 && form.password.length > 0);
  const input = (name: keyof typeof EMPTY, label: string, extra: object = {}) => (
    <TextField
      label={label}
      value={form[name]}
      disabled={locked}
      onChange={(event) => setForm((current) => ({ ...current, [name]: event.target.value }))}
      slotProps={{ htmlInput: { autoComplete: 'off', maxLength: 500 } }}
      {...extra}
    />
  );

  return (
    <Card variant="outlined" sx={{ flex: 1, width: '100%' }}>
      <CardContent>
        <Stack spacing={2}>
          {query.isLoading ? <Typography role="status">Loading setup…</Typography> : null}
          <ApiError
            error={query.error as NormalizedApiError | undefined}
            onRetry={() => void query.refetch()}
          />
          {setup ? (
            <>
              <Typography variant="h6" component="h2">
                {setup.shopName}
                {setup.branchName ? ` · ${setup.branchName}` : ''}
              </Typography>
              {setup.consent && !setup.consent.current && setup.status !== 'WITHDRAWN' ? (
                <Alert severity="warning">
                  The owner must agree to the current terms before you can continue.
                </Alert>
              ) : null}
              <KeyValue
                columns={1}
                entries={[
                  { label: 'Status', value: setupStatus[setup.status].label },
                  {
                    label: 'Agreed by',
                    value: setup.consent
                      ? `${setup.consent.signatoryName}, ${setup.consent.signatoryPosition}, ${formatDateTime(setup.consent.acceptedAt)}`
                      : 'Not yet',
                  },
                  ...(setup.merchant
                    ? [
                        {
                          label: 'Business type',
                          value: businessTypes[setup.merchant.businessType],
                        },
                        { label: 'Registered name', value: setup.merchant.legalName },
                        { label: 'Merchant name', value: setup.merchant.merchantName },
                        { label: 'Merchant code', value: setup.merchant.merchantCode },
                        { label: 'Merchant number', value: setup.merchant.merchantNumber },
                      ]
                    : []),
                  { label: 'EcoCash reference', value: setup.applicationReference ?? '—' },
                  {
                    label: 'API login',
                    value: setup.saved.apiCredentials ? 'Saved' : 'Not saved',
                  },
                  {
                    label: 'Merchant PIN',
                    value: setup.saved.merchantPin ? 'Saved by the owner' : 'Not saved',
                  },
                ]}
              />
              <Stack direction="row" useFlexGap spacing={1} sx={{ flexWrap: 'wrap' }}>
                {(Object.keys(ACTIONS) as StaffStep[])
                  .filter((name) => ACTIONS[name].from.includes(setup.status))
                  .map((name) => (
                    <Button
                      key={name}
                      variant="outlined"
                      disabled={
                        name !== 'needs-changes' && (!setup.available || !setup.consent?.current)
                      }
                      onClick={() => {
                        action.reset();
                        setStep(name);
                      }}
                    >
                      {ACTIONS[name].label}
                    </Button>
                  ))}
              </Stack>
              <FormDialog
                open={step !== null}
                title={step ? ACTIONS[step].label : ''}
                description={step ? ACTIONS[step].description : undefined}
                submitLabel="Save"
                pending={action.pending}
                closeDisabled={Boolean(action.unconfirmed)}
                disabled={!complete || query.isFetching}
                error={action.error}
                unconfirmed={action.unconfirmed}
                onRetryUnconfirmed={() => void action.retryUnconfirmed()}
                onClose={close}
                onSubmit={() => {
                  if (step && complete) void action.submit(commandFor(step, form, setup.version));
                }}
              >
                {step === 'sent-to-ecocash'
                  ? input('reference', 'EcoCash reference (optional)')
                  : null}
                {step === 'needs-changes'
                  ? input('reason', 'What must the owner correct?', {
                      required: true,
                      multiline: true,
                      minRows: 2,
                    })
                  : null}
                {step === 'api-credentials' ? (
                  <>
                    {input('username', 'API username', { required: true })}
                    {input('password', 'API password', {
                      required: true,
                      type: 'password',
                      slotProps: { htmlInput: { autoComplete: 'new-password', maxLength: 500 } },
                    })}
                  </>
                ) : null}
              </FormDialog>
            </>
          ) : null}
        </Stack>
      </CardContent>
    </Card>
  );
}

export function AdminEcoCashSetupsPage() {
  const { session, signingOut } = useAuth();
  const scopeKey = foodFinanceScopeKey(session);
  const [status, setStatus] = useState<EcoCashSetupStatus | ''>('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const skip = !appConfig.enableShopEcoCashSetup || signingOut || !session;
  const list = useListEcoCashSetupsQuery(
    { scopeKey, skip: page * ECOCASH_SETUP_PAGE_SIZE, ...(status ? { status } : {}) },
    { skip },
  );
  if (!appConfig.enableShopEcoCashSetup) {
    return <Alert severity="info">EcoCash setup is not available yet.</Alert>;
  }
  const turnTo = (next: number) => {
    setPage(next);
    setSelected(null);
  };
  const items = list.error ? undefined : list.currentData;
  return (
    <Stack spacing={2}>
      <PageHeader
        title="Shop EcoCash setup"
        description="Shops connecting their own EcoCash merchant accounts, and what each one needs next."
      />
      <TextField
        select
        label="Status"
        value={status}
        onChange={(event) => {
          setStatus(event.target.value as EcoCashSetupStatus | '');
          setPage(0);
          setSelected(null);
        }}
        sx={{ maxWidth: 320 }}
      >
        <MenuItem value="">All</MenuItem>
        {ECOCASH_SETUP_STATUSES.map((value) => (
          <MenuItem key={value} value={value}>
            {setupStatus[value].label}
          </MenuItem>
        ))}
      </TextField>
      <ApiError
        error={list.error as NormalizedApiError | undefined}
        onRetry={() => void list.refetch()}
      />
      {items?.length === 0 ? <Typography>No shops at this step.</Typography> : null}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ alignItems: 'flex-start' }}>
        <Stack spacing={1} sx={{ width: { xs: '100%', md: 340 } }}>
          {items?.map((item) => (
            <Card
              key={item.shopId}
              variant="outlined"
              sx={{ borderColor: item.shopId === selected ? 'primary.main' : undefined }}
            >
              <CardActionArea onClick={() => setSelected(item.shopId)}>
                <CardContent>
                  <Typography variant="subtitle1">
                    {item.shopName}
                    {item.branchName ? ` · ${item.branchName}` : ''}
                  </Typography>
                  <Chip
                    size="small"
                    label={setupStatus[item.status].label}
                    color={setupStatus[item.status].color}
                  />
                  <Typography variant="caption" component="p" color="text.secondary">
                    Updated {formatDateTime(item.updatedAt)}
                  </Typography>
                </CardContent>
              </CardActionArea>
            </Card>
          ))}
          {page > 0 || items?.length === ECOCASH_SETUP_PAGE_SIZE ? (
            <Stack direction="row" spacing={1}>
              <Button disabled={page === 0} onClick={() => turnTo(page - 1)}>
                Previous page
              </Button>
              <Button
                disabled={items?.length !== ECOCASH_SETUP_PAGE_SIZE}
                onClick={() => turnTo(page + 1)}
              >
                Next page
              </Button>
            </Stack>
          ) : null}
        </Stack>
        {selected ? (
          <SetupDetail key={`${scopeKey}:${selected}`} shopId={selected} scopeKey={scopeKey} />
        ) : null}
      </Stack>
    </Stack>
  );
}
