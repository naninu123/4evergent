import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api';
import { describeApiError } from '../apiErrors';
import { useApiResource } from '../useApiResource';
import type { AccountSettingsIntent, ContractCallIntent, SubmitPaymentIntent } from '../types';
import {
  isValidStellarAddress,
  validateAssetCodeField,
  validateStellarAddressField,
} from '../validation';

interface SubmitResult {
  agentId: string;
  activityId: string;
  approvalId?: string;
  status: string;
  intentType?: IntentKind;
}

interface SubmitFailure {
  message: string;
  agentId: string;
  activityId?: string;
  policyDecision?: {
    result: string;
    reason: string;
    rule: string;
  };
}

interface SubmitFieldErrors {
  assetCode?: string;
  issuer?: string;
  destination?: string;
  trustlineAssetCode?: string;
  trustlineIssuer?: string;
  settingValue?: string;
  contractId?: string;
  contractFunction?: string;
  contractArgs?: string;
}

type IntentKind = 'payment' | 'trustline' | 'contract_call' | 'account_settings';

// Activity statuses that mean the intent did not go through, even when the
// server answers 2xx (e.g. an idempotent replay of a denied record).
const NON_SUCCESS_STATUSES = new Set(['denied', 'failed', 'rejected']);

const ACCOUNT_SETTING_OPTIONS = [
  'home_domain',
  'inflation_destination',
  'signer',
  'thresholds',
  'set_flags',
  'clear_flags',
] as const;
type AccountSettingOption = (typeof ACCOUNT_SETTING_OPTIONS)[number];

export default function Submit() {
  const [selectedAgent, setSelectedAgent] = useState('');
  const [intentType, setIntentType] = useState<IntentKind>('payment');
  const [amount, setAmount] = useState('');
  const [destination, setDestination] = useState('');
  const [assetCode, setAssetCode] = useState<'XLM' | 'USDC' | 'BTC' | 'other'>('XLM');
  const [otherAssetCode, setOtherAssetCode] = useState('');
  const [issuer, setIssuer] = useState('');
  const [trustlineAssetCode, setTrustlineAssetCode] = useState('');
  const [trustlineIssuer, setTrustlineIssuer] = useState('');
  const [trustlineLimit, setTrustlineLimit] = useState('');
  const [setting, setSetting] = useState<AccountSettingOption>('home_domain');
  const [settingValue, setSettingValue] = useState('');
  const [contractId, setContractId] = useState('');
  const [contractFunction, setContractFunction] = useState('');
  const [contractArgs, setContractArgs] = useState('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<SubmitFieldErrors>({});
  const [failure, setFailure] = useState<SubmitFailure | null>(null);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const attemptRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const getOrCreateIdempotencyKey = (agentId: string, intent: unknown): string => {
    const fingerprint = JSON.stringify({ agentId, intent });
    if (attemptRef.current && attemptRef.current.fingerprint === fingerprint) {
      return attemptRef.current.key;
    }
    const key = crypto.randomUUID();
    attemptRef.current = { fingerprint, key };
    return key;
  };

  const { data: loadedAgents } = useApiResource<{ id: string; displayName: string }[]>(
    async () => {
      const a = await api.listAllAgents();
      const mapped = a.agents.map((x) => ({ id: x.id, displayName: x.displayName }));
      if (mapped.length > 0) setSelectedAgent((prev) => prev || mapped[0]!.id);
      return mapped;
    },
    [],
    {
      errorFallback: 'Failed to load agents',
      onError: (msg) => setError(msg),
    },
  );
  const agents = loadedAgents ?? [];

  const handleFailure = (agentId: string, e: any) => {
    if (e instanceof ApiError && e.responseBody && typeof e.responseBody === 'object') {
      const body = e.responseBody as any;
      if (body.activityId) {
        setFailure({
          message: describeApiError(e, 'Intent was rejected'),
          agentId,
          activityId: body.activityId,
          policyDecision: body.policyDecision,
        });
        return;
      }
    }
    setError(describeApiError(e, 'Failed to submit intent'));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setFieldErrors({});
    setFailure(null);
    setResult(null);
    if (!selectedAgent) return setError('Select an agent');
    if (!reason || reason.length < 3) return setError('Reason must be at least 3 characters');

    if (intentType === 'payment') {
      if (!amount || parseFloat(amount) <= 0) {
        return setError('Amount must be positive');
      }
      const nextErrors: SubmitFieldErrors = {};
      if (assetCode === 'other') {
        const assetErr = validateAssetCodeField(otherAssetCode, 'Custom asset code');
        if (assetErr) nextErrors.assetCode = assetErr;
      }
      if (assetCode !== 'XLM' && issuer.trim() !== '' && !isValidStellarAddress(issuer)) {
        nextErrors.issuer = 'Issuer must be a 56-character Stellar G... public key (base32 A-Z, 2-7)';
      }
      const destErr = validateStellarAddressField(destination, 'Destination');
      if (destErr) nextErrors.destination = destErr;

      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors);
        return;
      }

      setLoading(true);
      const isNativeXLM = assetCode === 'XLM';
      const actualAssetCode = assetCode === 'other' ? otherAssetCode.trim() : assetCode;
      const trimmedIssuer = issuer.trim();
      const intent: SubmitPaymentIntent = {
        type: 'payment',
        asset: actualAssetCode === 'XLM' ? 'XLM' : actualAssetCode,
        ...((!isNativeXLM && trimmedIssuer) ? { assetDetails: { code: actualAssetCode, issuer: trimmedIssuer } } : {}),
        destination: destination.trim(),
        amount,
        reason,
      };
      const idempotencyKey = getOrCreateIdempotencyKey(selectedAgent, intent);
      api.submitPayment(selectedAgent, intent, idempotencyKey)
        .then((r) => {
          attemptRef.current = null;
          setResult({ agentId: r.agentId || selectedAgent, activityId: r.activityId, approvalId: r.approvalId, status: r.status });
        })
        .catch((e: any) => handleFailure(selectedAgent, e))
        .finally(() => setLoading(false));
    } else if (intentType === 'trustline') {
      const nextErrors: SubmitFieldErrors = {};
      const tlCodeErr = validateAssetCodeField(trustlineAssetCode, 'Trustline asset code');
      if (tlCodeErr) {
        nextErrors.trustlineAssetCode = tlCodeErr;
      } else if (trustlineAssetCode.trim() === 'XLM') {
        nextErrors.trustlineAssetCode = 'XLM is native — use payment instead';
      }
      const tlIssuerErr = validateStellarAddressField(trustlineIssuer, 'Trustline issuer');
      if (tlIssuerErr) nextErrors.trustlineIssuer = tlIssuerErr;

      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors);
        return;
      }

      setLoading(true);
      const intent = {
        type: 'trustline' as const,
        assetCode: trustlineAssetCode.trim(),
        issuer: trustlineIssuer.trim(),
        limit: trustlineLimit || undefined,
        reason,
      };
      const idempotencyKey = getOrCreateIdempotencyKey(selectedAgent, intent);
      api.submitTrustline(selectedAgent, intent, idempotencyKey)
        .then((r) => {
          attemptRef.current = null;
          setResult({ agentId: r.agentId || selectedAgent, activityId: r.activityId, approvalId: r.approvalId, status: r.status });
        })
        .catch((e: any) => handleFailure(selectedAgent, e))
        .finally(() => setLoading(false));
    } else if (intentType === 'contract_call') {
      const nextErrors: SubmitFieldErrors = {};
      const trimmedContractId = contractId.trim();
      const trimmedFunction = contractFunction.trim();
      if (!trimmedContractId) nextErrors.contractId = 'Contract ID is required';
      if (!trimmedFunction) nextErrors.contractFunction = 'Function name is required';

      let parsedArgs: unknown[] = [];
      const trimmedArgs = contractArgs.trim();
      if (trimmedArgs) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmedArgs);
        } catch {
          nextErrors.contractArgs = 'Arguments must be valid JSON (e.g. ["arg1", 42])';
        }
        if (!nextErrors.contractArgs) {
          if (Array.isArray(parsed)) {
            parsedArgs = parsed;
          } else {
            nextErrors.contractArgs = 'Arguments must be a JSON array (e.g. ["arg1", 42])';
          }
        }
      }

      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors);
        return;
      }

      setLoading(true);
      const intent: ContractCallIntent = {
        type: 'contract_call',
        contractId: trimmedContractId,
        function: trimmedFunction,
        args: parsedArgs,
        reason,
      };
      const agentId = selectedAgent;
      const idempotencyKey = getOrCreateIdempotencyKey(agentId, intent);
      api.submitContractCall(agentId, intent, idempotencyKey)
        .then((r) => {
          attemptRef.current = null;
          const resolvedAgent = r.agentId || agentId;
          if (NON_SUCCESS_STATUSES.has(r.status)) {
            setFailure({
              message: r.error || `Contract call intent ${r.status}`,
              agentId: resolvedAgent,
              activityId: r.activityId,
              policyDecision: r.policyDecision ?? undefined,
            });
            return;
          }
          setResult({ agentId: resolvedAgent, activityId: r.activityId, approvalId: r.approvalId, status: r.status, intentType: 'contract_call' });
        })
        .catch((e: any) => handleFailure(agentId, e))
        .finally(() => setLoading(false));
    } else {
      const trimmedValue = settingValue.trim();
      if (!trimmedValue) {
        setFieldErrors({ settingValue: 'Value is required and must be valid JSON' });
        return;
      }
      let parsedValue: unknown;
      try {
        parsedValue = JSON.parse(trimmedValue);
      } catch {
        setFieldErrors({ settingValue: 'Value must be valid JSON (e.g. "example.com" or {"masterWeight": 1})' });
        return;
      }

      setLoading(true);
      const intent: AccountSettingsIntent = {
        type: 'account_settings',
        setting,
        value: parsedValue,
        reason,
      };
      const idempotencyKey = getOrCreateIdempotencyKey(selectedAgent, intent);
      api.submitAccountSettings(selectedAgent, intent, idempotencyKey)
        .then((r) => {
          attemptRef.current = null;
          setResult({ agentId: r.agentId || selectedAgent, activityId: r.activityId, approvalId: r.approvalId, status: r.status });
        })
        .catch((e: any) => handleFailure(selectedAgent, e))
        .finally(() => setLoading(false));
    }
  };

  return (
    <section>
      <div className="page-header">
        <div>
          <h1>Submit Intent</h1>
          <p className="muted">Create a new intent for an agent to execute.</p>
        </div>
      </div>

      {error && <div className="error-banner" role="alert">{error}</div>}
      {failure && (
        <div
          className="error-banner"
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-sm)',
            flexWrap: 'wrap',
          }}
        >
          <span>
            {failure.policyDecision?.reason || failure.message}
            {failure.activityId ? `. Activity: ${failure.activityId}` : ''}
          </span>
          {failure.activityId && (
            <Link
              to={`/agents/${encodeURIComponent(failure.agentId)}/activity/${encodeURIComponent(failure.activityId)}`}
              className="btn btn-ghost btn-sm"
              style={{ flex: '0 0 auto' }}
            >
              View activity
            </Link>
          )}
        </div>
      )}
      {result && (
        <div
          className="success-banner"
          role="status"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-sm)',
            flexWrap: 'wrap',
          }}
        >
          <span>
            Intent submitted. Activity: {result.activityId}
            {result.approvalId ? `, Approval: ${result.approvalId}` : ''}. Status: {result.status}
            {result.intentType === 'contract_call' && (
              <span className="muted" data-testid="contract-call-note">
                {' '}The intent was recorded; the pipeline does not invoke contracts, so no contract was executed.
              </span>
            )}
          </span>
          {result.activityId && (
            <Link
              to={`/agents/${encodeURIComponent(result.agentId)}/activity/${encodeURIComponent(result.activityId)}`}
              className="btn btn-ghost btn-sm"
              style={{ flex: '0 0 auto' }}
            >
              View activity
            </Link>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} onReset={() => { attemptRef.current = null; setFieldErrors({}); }} className="surface" style={{ maxWidth: 'var(--form-max-width)' }}>
        <div className="field">
          <label htmlFor="intent-type">Intent Type</label>
          <select id="intent-type" value={intentType} onChange={(e) => { setIntentType(e.target.value as any); setFieldErrors({}); }} className="select">
            <option value="payment">Payment</option>
            <option value="trustline">Trustline</option>
            <option value="contract_call">Contract Call</option>
            <option value="account_settings">Account Settings</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="agent-select">Agent</label>
          <select id="agent-select" value={selectedAgent} onChange={(e) => setSelectedAgent(e.target.value)} className="select">
            {agents.map((a) => <option key={a.id} value={a.id}>{a.displayName || a.id}</option>)}
          </select>
        </div>

        {intentType === 'payment' ? (
          <>
            <div className="field">
              <label htmlFor="asset">Asset</label>
              <select id="asset" value={assetCode} onChange={(e) => { setAssetCode(e.target.value as "XLM" | "USDC" | "BTC" | "other"); setFieldErrors((p) => ({ ...p, assetCode: undefined, issuer: undefined })); }} className="select">
                <option value="XLM">XLM (native)</option>
                <option value="USDC">USDC</option>
                <option value="BTC">BTC</option>
                <option value="other">Other (specify)</option>
              </select>
            </div>
            {assetCode === 'other' && (
              <div className="field">
                <label htmlFor="asset-code">Asset Code</label>
                <input id="asset-code" type="text" value={otherAssetCode} onChange={(e) => setOtherAssetCode(e.target.value)} placeholder="e.g. USDC" className="input" aria-describedby="asset-code-hint" aria-invalid={Boolean(fieldErrors.assetCode)} />
                <div id="asset-code-hint" className="field-hint">Enter the asset code (1-12 characters), e.g. USDC.</div>
                {fieldErrors.assetCode && <div className="field-error error" role="alert" data-testid="asset-code-error">{fieldErrors.assetCode}</div>}
              </div>
            )}
            {assetCode !== 'XLM' && (
              <div className="field">
                <label htmlFor="issuer">Issuer (Stellar G...)</label>
                <input id="issuer" type="text" value={issuer} onChange={(e) => setIssuer(e.target.value)} placeholder="G..." className="input" aria-invalid={Boolean(fieldErrors.issuer)} />
                {fieldErrors.issuer && <div className="field-error error" role="alert" data-testid="issuer-error">{fieldErrors.issuer}</div>}
              </div>
            )}
            <div className="field">
              <label htmlFor="amount">Amount</label>
              <input id="amount" type="number" step="0.0000001" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} className="input" />
            </div>
            <div className="field">
              <label htmlFor="destination">Destination (Stellar G...)</label>
              <input id="destination" type="text" value={destination} onChange={(e) => setDestination(e.target.value)} className="input" aria-invalid={Boolean(fieldErrors.destination)} />
              {fieldErrors.destination && <div className="field-error error" role="alert" data-testid="destination-error">{fieldErrors.destination}</div>}
            </div>
          </>
        ) : intentType === 'trustline' ? (
          <>
            <div className="field">
              <label htmlFor="tl-asset-code">Asset Code</label>
              <input id="tl-asset-code" type="text" value={trustlineAssetCode} onChange={(e) => setTrustlineAssetCode(e.target.value)} placeholder="e.g. USDC" className="input" aria-invalid={Boolean(fieldErrors.trustlineAssetCode)} />
              {fieldErrors.trustlineAssetCode && <div className="field-error error" role="alert" data-testid="tl-asset-code-error">{fieldErrors.trustlineAssetCode}</div>}
            </div>
            <div className="field">
              <label htmlFor="tl-issuer">Issuer (Stellar G...)</label>
              <input id="tl-issuer" type="text" value={trustlineIssuer} onChange={(e) => setTrustlineIssuer(e.target.value)} placeholder="G..." className="input" aria-invalid={Boolean(fieldErrors.trustlineIssuer)} />
              {fieldErrors.trustlineIssuer && <div className="field-error error" role="alert" data-testid="tl-issuer-error">{fieldErrors.trustlineIssuer}</div>}
            </div>
            <div className="field">
              <label htmlFor="tl-limit">Trustline Limit (optional)</label>
              <input id="tl-limit" type="number" step="0.0000001" min="0" value={trustlineLimit} onChange={(e) => setTrustlineLimit(e.target.value)} placeholder="No limit" className="input" />
            </div>
          </>
        ) : intentType === 'contract_call' ? (
          <>
            <div className="field">
              <label htmlFor="contract-id">Contract ID</label>
              <input id="contract-id" type="text" value={contractId} onChange={(e) => { setContractId(e.target.value); setFieldErrors((p) => ({ ...p, contractId: undefined })); }} placeholder="C..." className="input" aria-invalid={Boolean(fieldErrors.contractId)} />
              {fieldErrors.contractId && <div className="field-error error" role="alert" data-testid="contract-id-error">{fieldErrors.contractId}</div>}
            </div>
            <div className="field">
              <label htmlFor="contract-function">Function</label>
              <input id="contract-function" type="text" value={contractFunction} onChange={(e) => { setContractFunction(e.target.value); setFieldErrors((p) => ({ ...p, contractFunction: undefined })); }} placeholder="e.g. transfer" className="input" aria-invalid={Boolean(fieldErrors.contractFunction)} />
              {fieldErrors.contractFunction && <div className="field-error error" role="alert" data-testid="contract-function-error">{fieldErrors.contractFunction}</div>}
            </div>
            <div className="field">
              <label htmlFor="contract-args">Arguments (JSON array)</label>
              <textarea
                id="contract-args"
                rows={3}
                value={contractArgs}
                onChange={(e) => {
                  setContractArgs(e.target.value);
                  setFieldErrors((p) => ({ ...p, contractArgs: undefined }));
                }}
                placeholder='e.g. ["arg1", 42]'
                className="input"
                aria-describedby="contract-args-hint"
                aria-invalid={Boolean(fieldErrors.contractArgs)}
              />
              <div id="contract-args-hint" className="field-hint">A JSON array of arguments. Leave empty for no arguments. Contract calls are denied by policy by default and are not executed.</div>
              {fieldErrors.contractArgs && <div className="field-error error" role="alert" data-testid="contract-args-error">{fieldErrors.contractArgs}</div>}
            </div>
          </>
        ) : (
          <>
            <div className="field">
              <label htmlFor="account-setting">Setting</label>
              <select id="account-setting" value={setting} onChange={(e) => setSetting(e.target.value as AccountSettingOption)} className="select">
                {ACCOUNT_SETTING_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="setting-value">Value (JSON)</label>
              <textarea
                id="setting-value"
                rows={3}
                value={settingValue}
                onChange={(e) => {
                  setSettingValue(e.target.value);
                  setFieldErrors((p) => ({ ...p, settingValue: undefined }));
                }}
                placeholder='e.g. "example.com" or {"masterWeight": 1}'
                className="input"
                aria-describedby="setting-value-hint"
                aria-invalid={Boolean(fieldErrors.settingValue)}
              />
              <div id="setting-value-hint" className="field-hint">Enter a valid JSON value for the selected setting.</div>
              {fieldErrors.settingValue && <div className="field-error error" role="alert" data-testid="setting-value-error">{fieldErrors.settingValue}</div>}
            </div>
          </>
        )}

        <div className="field">
          <label htmlFor="reason">Reason</label>
          <input id="reason" type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Monthly payment" className="input" aria-describedby="reason-hint" />
          <div id="reason-hint" className="field-hint">Minimum 3 characters. Describes the purpose of this intent.</div>
        </div>

        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={loading}>{loading ? 'Submitting...' : 'Submit Intent'}</button>
        </div>
      </form>
    </section>
  );
}
