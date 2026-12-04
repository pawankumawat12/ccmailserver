import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-4 text-slate-200">
      <h1 className="text-2xl font-bold text-white">Page Not Found</h1>
      <p className="mt-2 text-sm text-slate-400">The requested mailbox route does not exist.</p>
      <Link
        href="/"
        className="mt-4 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
      >
        Back to Unified Inbox
      </Link>
    </div>
  );
}
