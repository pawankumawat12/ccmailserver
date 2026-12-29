'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2, XCircle, Loader2, ArrowLeft, AlertTriangle } from 'lucide-react';
import { closedCircuitBillingApi, getAccessToken, refreshSession } from '@/lib/api';

function formatMoney(amount, currency = 'INR') {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '';
  const symbol = currency === 'USD' ? '$' : '₹';
  const locale = currency === 'USD' ? 'en-US' : 'en-IN';
  return `${symbol}${num % 1 === 0 ? num.toLocaleString(locale) : num.toFixed(2)}`;
}

function formatDate(raw) {
  if (!raw) return '—';
  try {
    return new Date(raw).toLocaleDateString(undefined, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}

function BillingSuccessContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [state, setState] = useState('verifying'); // 'verifying' | 'success' | 'pending' | 'failed'
  const [message, setMessage] = useState('Confirming your plan with Closed Circuit...');
  const [details, setDetails] = useState(null);

  useEffect(() => {
    let active = true;

    async function verifyReturn() {
      const referenceId = searchParams.get('reference_id') || '';
      const paymentId = searchParams.get('payment_id') || '';
      const paymentLinkId = searchParams.get('payment_link_id') || '';
      const statusParam = String(searchParams.get('status') || '').toLowerCase();

      let token = getAccessToken();
      if (!token) {
        let session = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          session = await refreshSession();
          if (session?.token || !session?.networkError) break;
          await new Promise((resolve) => setTimeout(resolve, 800));
          if (!active) return;
        }
        if (session?.networkError) {
          if (active) {
            setState('failed');
            setMessage(
              'Unable to reach CC Mail Server API right now. Please ensure the backend is running and reload this page.'
            );
          }
          return;
        }
        token = session?.token || '';
      }

      if (!token) {
        if (active) router.replace('/login');
        return;
      }

      if (statusParam === 'failed' && !referenceId) {
        if (active) {
          setState('failed');
          setMessage('Payment was not completed or was cancelled.');
        }
        return;
      }

      try {
        if (referenceId) {
          const res = await closedCircuitBillingApi.getCheckoutStatus({
            reference_id: referenceId,
            payment_id: paymentId,
            payment_link_id: paymentLinkId,
            status: statusParam,
          });
          if (!active) return;
          const remote = res.data || {};
          const sub = res.subscription || remote.subscription || null;
          const resolvedStatus = String(remote.status || statusParam || '').toLowerCase();

          setDetails({
            referenceId: remote.reference_id || referenceId,
            paymentId: remote.payment_id || paymentId,
            amount: remote.amount,
            currency: remote.currency || 'INR',
            planName: sub?.plan?.name || searchParams.get('plan_id') || '',
            billingCycle: searchParams.get('billing_cycle') || '',
            planExpiresAt: sub?.planExpiresAt || null,
          });

          if (resolvedStatus === 'paid' || sub?.status === 'active') {
            setState('success');
            setMessage('Payment verified! Your storage plan is now active for your workspace.');
          } else if (resolvedStatus === 'failed') {
            setState('failed');
            setMessage('Payment failed or was cancelled. No changes were made to your plan.');
          } else {
            setState('pending');
            setMessage(
              'Your payment is still being confirmed by Closed Circuit. It will activate automatically in a moment.'
            );
          }
          return;
        }

        const synced = await closedCircuitBillingApi.syncStatus();
        if (!active) return;
        const sub = synced.subscription || null;
        if (sub && !sub.isBlocked) {
          setDetails({
            planName: sub.plan?.name || '',
            planExpiresAt: sub.planExpiresAt || null,
          });
          setState('success');
          setMessage('Your workspace subscription is synced and active.');
        } else {
          setState('pending');
          setMessage('Subscription status synced. Complete payment if your trial has expired.');
        }
      } catch (err) {
        if (!active) return;
        setState('failed');
        setMessage(err.message || 'Could not confirm your payment status.');
      }
    }

    verifyReturn();
    return () => {
      active = false;
    };
  }, [router, searchParams]);

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[#f0f4f9] px-4 py-10">
      <div className="w-full max-w-md rounded-3xl border border-[#e0e3eb] bg-white p-7 text-center shadow-sm">
        {state === 'verifying' && (
          <>
            <Loader2 className="mx-auto mb-3 h-10 w-10 animate-spin text-[#0b57d0]" />
            <h1 className="text-lg font-semibold text-[#1f1f1f]">Activating Your Plan</h1>
            <p className="mt-2 text-xs text-[#5f6368]">{message}</p>
          </>
        )}

        {state === 'success' && (
          <>
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#e6f4ea] text-[#137333]">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <h1 className="text-lg font-semibold text-[#1f1f1f]">Plan Activated!</h1>
            <p className="mt-1.5 text-xs text-[#444746]">{message}</p>
          </>
        )}

        {state === 'pending' && (
          <>
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#fef7e0] text-[#b06000]">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="text-lg font-semibold text-[#1f1f1f]">Payment Pending</h1>
            <p className="mt-2 text-xs text-[#5f6368]">{message}</p>
          </>
        )}

        {state === 'failed' && (
          <>
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#fce8e6] text-[#c5221f]">
              <XCircle className="h-7 w-7" />
            </div>
            <h1 className="text-lg font-semibold text-[#1f1f1f]">Verification Failed</h1>
            <p className="mt-2 text-xs text-[#c5221f]">{message}</p>
          </>
        )}

        {details && state !== 'verifying' && (
          <div className="mt-5 space-y-2 rounded-2xl border border-[#eceff1] bg-[#f8fafd] p-4 text-left text-xs">
            {details.planName && (
              <div className="flex justify-between">
                <span className="text-[#5f6368]">Plan</span>
                <span className="font-semibold text-[#1f1f1f]">{details.planName}</span>
              </div>
            )}
            {details.amount > 0 && (
              <div className="flex justify-between">
                <span className="text-[#5f6368]">Amount</span>
                <span className="font-bold text-[#137333]">
                  {formatMoney(details.amount, details.currency)}
                </span>
              </div>
            )}
            {details.planExpiresAt && (
              <div className="flex justify-between">
                <span className="text-[#5f6368]">Valid Till</span>
                <span className="font-medium text-[#1f1f1f]">
                  {formatDate(details.planExpiresAt)}
                </span>
              </div>
            )}
            {details.referenceId && (
              <div className="flex justify-between gap-2">
                <span className="text-[#5f6368]">Reference</span>
                <span className="truncate font-mono text-[11px] text-[#1f1f1f]">
                  {details.referenceId}
                </span>
              </div>
            )}
            {details.paymentId && (
              <div className="flex justify-between gap-2">
                <span className="text-[#5f6368]">Payment ID</span>
                <span className="truncate font-mono text-[11px] text-[#1f1f1f]">
                  {details.paymentId}
                </span>
              </div>
            )}
          </div>
        )}

        {state !== 'verifying' && (
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {(state === 'pending' || state === 'failed') && (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-full border border-[#dadce0] bg-white px-5 py-2 text-xs font-semibold text-[#1f1f1f] hover:bg-[#f1f3f4]"
              >
                Check Again
              </button>
            )}
            <button
              type="button"
              onClick={() => router.replace('/')}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0b57d0] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0842a0]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Mail
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function BillingSuccessPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[100dvh] items-center justify-center bg-[#f0f4f9] text-sm text-[#444746]">
          Confirming payment...
        </div>
      }
    >
      <BillingSuccessContent />
    </Suspense>
  );
}
