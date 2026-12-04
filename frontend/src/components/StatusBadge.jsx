'use client';

export function DomainBadge({ domain = 'local.test', size = 'sm' }) {
  const sizeClass = size === 'xs' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-0.5 text-xs';
  return (
    <span
      className={`inline-flex items-center rounded-md bg-[#e8f0fe] font-medium text-[#1967d2] ${sizeClass}`}
    >
      @{domain}
    </span>
  );
}

const DELIVERY_META = {
  received: { label: 'Received', cls: 'bg-[#f1f3f4] text-[#444746]' },
  draft: { label: 'Draft', cls: 'bg-[#fce8e6] text-[#c5221f]' },
  local: { label: 'Local SMTP', cls: 'bg-[#e8f0fe] text-[#1967d2]' },
  queued: { label: 'Retrying', cls: 'bg-[#fef7e0] text-[#b06000]' },
  delivered: { label: 'Delivered', cls: 'bg-[#e6f4ea] text-[#137333]' },
  failed: { label: 'Failed', cls: 'bg-[#fce8e6] text-[#c5221f]' },
};

export function DeliveryBadge({ status }) {
  if (!status || status === 'received') return null;
  const meta = DELIVERY_META[status] || DELIVERY_META.local;
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ${meta.cls}`}
    >
      {meta.label}
    </span>
  );
}
