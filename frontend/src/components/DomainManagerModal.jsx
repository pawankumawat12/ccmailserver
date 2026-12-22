'use client';

import { X, Globe, MailPlus } from 'lucide-react';
import { DomainManagerPanel } from '@/components/DomainManagerPanel';

export function DomainManagerModal({
  isOpen,
  onClose,
  isAdmin = true,
  domains = [],
  mailboxes = [],
  onChanged,
}) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[1px] sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="flex shrink-0 items-center justify-between border-b border-[#eceff1] px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e8f0fe] text-[#0b57d0]">
              {isAdmin ? <Globe className="h-5 w-5" /> : <MailPlus className="h-5 w-5" />}
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#1f1f1f] sm:text-lg">
                {isAdmin ? 'Domains, Mailboxes & DNS' : 'Manage Mailboxes'}
              </h2>
              <p className="text-xs text-[#5f6368]">
                {isAdmin
                  ? 'Create unique mailboxes and manage DKIM / MX / SPF / DMARC records'
                  : 'Create and manage your assigned email mailboxes'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#444746] hover:bg-[#f1f3f4]"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto bg-[#f8fafd] p-4 sm:p-6">
          <DomainManagerPanel
            isActive={isOpen}
            isAdmin={isAdmin}
            domains={domains}
            mailboxes={mailboxes}
            onChanged={onChanged}
          />
        </div>
      </div>
    </div>
  );
}
