'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function AdminsRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/administration?tab=admins');
  }, [router]);

  return (
    <div className="flex h-[100dvh] items-center justify-center bg-[#f6f8fc] text-sm text-[#444746]">
      Redirecting to Control Panel...
    </div>
  );
}
