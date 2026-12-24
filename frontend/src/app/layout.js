import './globals.css';

export const metadata = {
  title: 'CC Mail Server',
  description: 'CC Mail Server — Standalone SMTP Mail Server & Webmail Workspace',
  icons: {
    icon: [{ url: '/favicon.svg', type: 'image/svg+xml' }],
    shortcut: '/favicon.svg',
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="antialiased selection:bg-[#d3e3fd] selection:text-[#041e49]">
        {children}
      </body>
    </html>
  );
}
