import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  FormControlLabel,
  Link,
  MenuItem,
  Stack,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { useParams } from 'react-router-dom';

import type {
  EcoCashBusinessType,
  EcoCashMerchantDetails,
  EcoCashSetupStatus,
  OwnerEcoCashCommand,
  OwnerEcoCashSetup,
} from '@/api/dto/ecoCashSetup';
import {
  useGetOwnerEcoCashSetupQuery,
  useRunOwnerEcoCashStepMutation,
} from '@/api/endpoints/ecoCashSetup';
import { fieldErrorMap, type NormalizedApiError } from '@/api/errors';
import { useOwnerAuth } from '@/auth/useOwnerAuth';
import { ApiError } from '@/components/ApiError';
import { FormDialog } from '@/components/FormDialog';
import { KeyValue } from '@/components/KeyValue';
import { PageHeader } from '@/components/PageHeader';
import { appConfig } from '@/config';
import { formatDateTime } from '@/lib/datetime';
import { useFinancialAction } from '@/lib/useFinancialAction';
import type { GuardedAction } from '@/lib/useGuardedAction';
import { businessTypes, setupStatus } from './ecoCashSetupView';

const STEPS = ['Agree', 'Merchant details', 'EcoCash approval', 'Merchant PIN', 'Test payment'];
const ACTIVE_STEP: Record<EcoCashSetupStatus, number> = {
  NOT_STARTED: 0,
  WITHDRAWN: 0,
  DRAFT: 1,
  NEEDS_CHANGES: 1,
  SUBMITTED: 2,
  WITH_ECOCASH: 2,
  PIN_NEEDED: 3,
  READY_TO_TEST: 4,
};

type StepAction = GuardedAction<OwnerEcoCashCommand>;

/** Shows a failed or uncertain step, and resends exactly the same request when asked. */
function StepOutcome({ action }: { action: StepAction }) {
  return (
    <>
      <ApiError error={action.error} />
      {action.unconfirmed ? (
        <Button variant="outlined" onClick={() => void action.retryUnconfirmed()}>
          Retry the same request
        </Button>
      ) : null}
    </>
  );
}

function Agreement({ setup, action }: { setup: OwnerEcoCashSetup; action: StepAction }) {
  const { agreement } = setup;
  const [given, setGiven] = useState<string[]>([]);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [confirmAuthority, setConfirmAuthority] = useState(false);
  const [signatoryName, setSignatoryName] = useState('');
  const [signatoryPosition, setSignatoryPosition] = useState('');
  const locked = action.pending || Boolean(action.unconfirmed);
  const complete =
    acceptTerms &&
    confirmAuthority &&
    agreement.permissions.every((permission) => given.includes(permission.code)) &&
    signatoryName.trim().length >= 2 &&
    signatoryPosition.trim().length >= 2;

  return (
    <Stack
      component="form"
      spacing={2}
      onSubmit={(event) => {
        event.preventDefault();
        if (!complete || locked) return;
        void action.submit({
          step: 'consent',
          body: {
            expectedVersion: setup.version,
            termsVersion: agreement.termsVersion!,
            permissionVersion: agreement.permissionVersion,
            permissions: given,
            acceptTerms: true,
            confirmAuthority: true,
            signatoryName: signatoryName.trim(),
            signatoryPosition: signatoryPosition.trim(),
          },
        });
      }}
    >
      <Typography variant="h6" component="h2">
        Terms and conditions
      </Typography>
      <Box
        tabIndex={0}
        role="region"
        aria-label="EcoCash terms and conditions"
        sx={{
          maxHeight: 320,
          overflowY: 'auto',
          whiteSpace: 'pre-wrap',
          border: 1,
          borderColor: 'divider',
          borderRadius: 1,
          p: 2,
          typography: 'body2',
        }}
      >
        {agreement.termsText}
      </Box>
      <Typography variant="caption" color="text.secondary">
        Terms version {agreement.termsVersion}
      </Typography>
      <FormControlLabel
        control={
          <Checkbox
            checked={acceptTerms}
            disabled={locked}
            onChange={(event) => setAcceptTerms(event.target.checked)}
          />
        }
        label="I have read and accept these terms and conditions"
      />
      <Typography variant="h6" component="h2">
        Permission form
      </Typography>
      <Typography variant="body2">
        Tick each permission you give us. All of them are needed to run EcoCash for your shop. You
        can withdraw them here at any time.
      </Typography>
      <Stack spacing={1}>
        {agreement.permissions.map((permission) => (
          <FormControlLabel
            key={permission.code}
            sx={{ alignItems: 'flex-start' }}
            control={
              <Checkbox
                sx={{ pt: 0 }}
                checked={given.includes(permission.code)}
                disabled={locked}
                onChange={(event) =>
                  setGiven((current) =>
                    event.target.checked
                      ? [...current, permission.code]
                      : current.filter((code) => code !== permission.code),
                  )
                }
              />
            }
            label={permission.text}
          />
        ))}
      </Stack>
      <TextField
        required
        label="Your full name"
        value={signatoryName}
        disabled={locked}
        onChange={(event) => setSignatoryName(event.target.value)}
        slotProps={{ htmlInput: { maxLength: 120, autoComplete: 'name' } }}
      />
      <TextField
        required
        label="Your position in the business"
        value={signatoryPosition}
        disabled={locked}
        onChange={(event) => setSignatoryPosition(event.target.value)}
        slotProps={{ htmlInput: { maxLength: 120 } }}
      />
      <FormControlLabel
        control={
          <Checkbox
            checked={confirmAuthority}
            disabled={locked}
            onChange={(event) => setConfirmAuthority(event.target.checked)}
          />
        }
        label="I am authorised to give these permissions for this business"
      />
      <StepOutcome action={action} />
      <Button type="submit" variant="contained" disabled={!complete || locked}>
        {action.pending ? 'Saving…' : 'Agree and continue'}
      </Button>
    </Stack>
  );
}

function MerchantDetails({ setup, action }: { setup: OwnerEcoCashSetup; action: StepAction }) {
  const [draft, setDraft] = useState<EcoCashMerchantDetails>(
    setup.merchant ?? {
      businessType: 'SOLE_TRADER',
      legalName: '',
      merchantName: '',
      merchantCode: '',
      merchantNumber: '',
    },
  );
  const locked = action.pending || Boolean(action.unconfirmed);
  const errors = fieldErrorMap(action.error);
  const complete =
    draft.legalName.trim().length >= 2 &&
    draft.merchantName.trim().length >= 2 &&
    /^\d{4,12}$/.test(draft.merchantCode.trim()) &&
    draft.merchantNumber.trim().length >= 7;
  const field = (name: keyof EcoCashMerchantDetails, label: string, help?: string) => (
    <TextField
      required
      label={label}
      value={draft[name]}
      disabled={locked}
      error={Boolean(errors[name])}
      helperText={errors[name] ?? help}
      onChange={(event) => setDraft((current) => ({ ...current, [name]: event.target.value }))}
      slotProps={{ htmlInput: { maxLength: 120, autoComplete: 'off' } }}
    />
  );

  return (
    <Stack
      component="form"
      spacing={2}
      onSubmit={(event) => {
        event.preventDefault();
        if (!complete || locked) return;
        void action.submit({
          step: 'details',
          body: { ...draft, expectedVersion: setup.version },
        });
      }}
    >
      <Typography variant="h6" component="h2">
        Your EcoCash merchant account
      </Typography>
      <Alert severity="info">
        No merchant account yet? Apply to EcoCash first, then come back.{' '}
        <Link href="https://ecocash.co.zw/merchants/" target="_blank" rel="noreferrer">
          See what EcoCash needs
        </Link>
        . Customers can pay you cash in the meantime.
      </Alert>
      <TextField
        select
        label="Business type"
        value={draft.businessType}
        disabled={locked}
        onChange={(event) =>
          setDraft((current) => ({
            ...current,
            businessType: event.target.value as EcoCashBusinessType,
          }))
        }
      >
        {Object.entries(businessTypes).map(([value, label]) => (
          <MenuItem key={value} value={value}>
            {label}
          </MenuItem>
        ))}
      </TextField>
      {field('legalName', 'Registered business or owner name')}
      {field('merchantName', 'Merchant name', 'The name on your EcoCash merchant account.')}
      {field('merchantCode', 'Merchant code', 'Digits only.')}
      {field('merchantNumber', 'Merchant phone number', 'For example 0771234567.')}
      <Typography variant="body2" color="text.secondary">
        Don’t enter your PIN yet. We ask for it only after EcoCash approves the application.
      </Typography>
      <StepOutcome action={action} />
      <Button type="submit" variant="contained" disabled={!complete || locked}>
        {action.pending ? 'Sending…' : 'Send for checking'}
      </Button>
    </Stack>
  );
}

function MerchantPin({ setup, action }: { setup: OwnerEcoCashSetup; action: StepAction }) {
  const [pin, setPin] = useState('');
  const { signOut } = useOwnerAuth();
  const locked = action.pending || Boolean(action.unconfirmed);
  const valid = /^\d{4,8}$/.test(pin);
  return (
    <Stack
      component="form"
      spacing={2}
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid || locked) return;
        void action.submit({
          step: 'pin',
          body: { expectedVersion: setup.version, merchantPin: pin },
        });
        setPin('');
      }}
    >
      <Typography variant="h6" component="h2">
        Merchant PIN
      </Typography>
      <Typography variant="body2">
        We store the PIN encrypted. Our staff cannot see it, and it is never shown again. Never send
        it by WhatsApp or give it to anyone who calls.
      </Typography>
      <TextField
        required
        type="password"
        label="EcoCash merchant PIN"
        value={pin}
        disabled={locked}
        onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))}
        slotProps={{
          htmlInput: { maxLength: 8, inputMode: 'numeric', autoComplete: 'one-time-code' },
        }}
      />
      <StepOutcome action={action} />
      {action.error?.code === 'RECENT_LOGIN_REQUIRED' ? (
        <Button variant="outlined" onClick={() => void signOut()}>
          Sign out to log in again
        </Button>
      ) : null}
      <Button type="submit" variant="contained" disabled={!valid || locked}>
        {action.pending ? 'Saving…' : 'Save PIN securely'}
      </Button>
    </Stack>
  );
}

const WAITING: Partial<Record<EcoCashSetupStatus, string>> = {
  SUBMITTED: 'We are checking your details. There is nothing for you to do yet.',
  WITH_ECOCASH: 'EcoCash is reviewing the application. There is nothing for you to do yet.',
  READY_TO_TEST:
    'Your account is connected. EcoCash starts at your checkout only after a test payment, which we will arrange with you. Until then your customers pay cash.',
};

function CurrentStep({ setup, action }: { setup: OwnerEcoCashSetup; action: StepAction }) {
  const { status } = setup;
  if (!setup.canManage) {
    return <Alert severity="info">Only the shop owner can complete these steps.</Alert>;
  }
  if (!setup.available) {
    return <Alert severity="info">EcoCash setup is not open yet. Please check again later.</Alert>;
  }
  if (status === 'NOT_STARTED' || status === 'WITHDRAWN' || !setup.consent?.current) {
    return (
      <>
        {setup.consent && status !== 'WITHDRAWN' ? (
          <Alert severity="warning">
            The terms or permissions changed. Please agree to the current version to continue.
          </Alert>
        ) : null}
        <Agreement setup={setup} action={action} />
      </>
    );
  }
  if (status === 'DRAFT' || status === 'NEEDS_CHANGES') {
    return <MerchantDetails setup={setup} action={action} />;
  }
  if (status === 'PIN_NEEDED') return <MerchantPin setup={setup} action={action} />;
  return <Alert severity="info">{WAITING[status]}</Alert>;
}

function EcoCashSetupPanel({ shopId, scopeKey }: { shopId: string; scopeKey: string }) {
  const query = useGetOwnerEcoCashSetupQuery({ shopId, scopeKey }, { pollingInterval: 30_000 });
  const [run, mutation] = useRunOwnerEcoCashStepMutation();
  const [withdrawing, setWithdrawing] = useState(false);
  const setup = query.error ? undefined : query.currentData;
  const options = {
    run: async (command: OwnerEcoCashCommand, idempotencyKey: string) => {
      try {
        return await run({ shopId, scopeKey, command, idempotencyKey }).unwrap();
      } finally {
        // The mutation cache keeps its arguments, and one of them can be a PIN.
        mutation.reset();
      }
    },
    refresh: () => void query.refetch(),
    allowUnconfirmedRetry: true,
  };
  const action = useFinancialAction({
    ...options,
    scopeKey: `${scopeKey}:ecocash:${shopId}`,
    successMessage: 'Saved.',
  });
  const withdraw = useFinancialAction({
    ...options,
    scopeKey: `${scopeKey}:ecocash-withdraw:${shopId}`,
    successMessage: 'Permission withdrawn. Your saved EcoCash credentials were erased.',
    onSuccess: () => setWithdrawing(false),
  });

  return (
    <Stack spacing={3} sx={{ maxWidth: 760 }}>
      <PageHeader
        title="EcoCash"
        description="Connect your own EcoCash merchant account so customers can pay you directly."
      />
      {query.isLoading ? <Typography role="status">Loading EcoCash setup…</Typography> : null}
      <ApiError
        error={query.error as NormalizedApiError | undefined}
        onRetry={() => void query.refetch()}
      />
      {setup ? (
        <>
          <Box>
            <Chip label={setupStatus[setup.status].label} color={setupStatus[setup.status].color} />
          </Box>
          <Stepper activeStep={ACTIVE_STEP[setup.status]} alternativeLabel>
            {STEPS.map((label) => (
              <Step key={label}>
                <StepLabel>{label}</StepLabel>
              </Step>
            ))}
          </Stepper>
          {setup.changesReason ? (
            <Alert severity="warning">Please correct this: {setup.changesReason}</Alert>
          ) : null}
          <Card variant="outlined">
            <CardContent>
              <CurrentStep
                key={`${setup.status}:${setup.agreement.termsVersion}:${setup.agreement.permissionVersion}`}
                setup={setup}
                action={action}
              />
            </CardContent>
          </Card>
          {setup.consent && setup.status !== 'WITHDRAWN' ? (
            <Card variant="outlined">
              <CardContent>
                <Stack spacing={2}>
                  <Typography variant="h6" component="h2">
                    Your agreement
                  </Typography>
                  <KeyValue
                    columns={1}
                    entries={[
                      {
                        label: 'Agreed by',
                        value: `${setup.consent.signatoryName}, ${setup.consent.signatoryPosition}`,
                      },
                      { label: 'Agreed on', value: formatDateTime(setup.consent.acceptedAt) },
                      { label: 'Terms version', value: setup.consent.termsVersion },
                    ]}
                  />
                  {setup.canManage ? (
                    <Button
                      color="error"
                      variant="outlined"
                      onClick={() => {
                        withdraw.reset();
                        setWithdrawing(true);
                      }}
                    >
                      Withdraw permission
                    </Button>
                  ) : null}
                </Stack>
              </CardContent>
            </Card>
          ) : null}
          <FormDialog
            open={withdrawing}
            title="Withdraw EcoCash permission?"
            description="We will stop this setup and erase your saved EcoCash credentials. Customers can still pay cash. To use EcoCash later, you will need to agree and apply again."
            submitLabel="Withdraw permission"
            pending={withdraw.pending}
            closeDisabled={Boolean(withdraw.unconfirmed)}
            error={withdraw.error}
            unconfirmed={withdraw.unconfirmed}
            onRetryUnconfirmed={() => void withdraw.retryUnconfirmed()}
            onClose={() => setWithdrawing(false)}
            onSubmit={() =>
              void withdraw.submit({ step: 'withdraw', body: { expectedVersion: setup.version } })
            }
          >
            {null}
          </FormDialog>
        </>
      ) : null}
    </Stack>
  );
}

export function ShopEcoCashPage() {
  const { shopId = '' } = useParams();
  const { session, signingOut } = useOwnerAuth();
  const member = session?.memberships.find(
    (entry) =>
      entry.shopId === shopId &&
      entry.status === 'ACTIVE' &&
      (entry.role === 'OWNER' || entry.role === 'MANAGER'),
  );
  if (!appConfig.enableShopEcoCashSetup) {
    return <Alert severity="info">EcoCash setup is not available yet.</Alert>;
  }
  if (signingOut || !session || !member) return null;
  const scopeKey = JSON.stringify([session.owner.id, session.session.expiresAt, member.role]);
  return <EcoCashSetupPanel key={`${scopeKey}:${shopId}`} shopId={shopId} scopeKey={scopeKey} />;
}
