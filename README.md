# Standalone Own MailServer (MERN + Next.js)

100% self-hosted, standalone **SMTP Mail Server + Unified Webmail Dashboard** built with **Node.js, Express, MongoDB, Socket.io, and Next.js**—with zero dependency on Gmail, Zoho, or Outlook.

## Features
- **Custom Domains & Unlimited Mailboxes:** Create your own domains (`local.test` locally, or `yourdomain.com` on a VPS) and unlimited mailboxes (`admin@`, `support@`, `sales@`) with optional Catch-All routing into one unified inbox.
- **Built-in Incoming SMTP Server (`smtp-server` + `mailparser`):** Listens on Port `2525` (local) / `25` (VPS), parses raw emails and attachments, saves to MongoDB, and pushes live via **Socket.io**.
- **Built-in Outgoing MTA (Direct-to-MX + 2048-bit RSA DKIM):** Resolves recipient MX records (`dns.resolveMx`) and delivers directly over Port `25` with automatic DKIM signing—or routes locally via `127.0.0.1:2525` for owned/local domains.
- **DNS Setup & Live Verifier:** Generates your `A`, `MX`, `SPF`, `DKIM`, and `DMARC` records and includes a 1-click **Verify Live DNS** checker inside the dashboard.
- **Security:** Short-lived access tokens + rotating HttpOnly refresh tokens, `helmet`, `express-rate-limit`, CRLF header-injection protection, `DOMPurify` + sandboxed `<iframe>` email viewer, and delete confirmation popups.

---

## Local Setup & Testing
1. Ensure MongoDB is running on `mongodb://127.0.0.1:27017/mailserver`.
2. Start Backend (`http://localhost:5000` + SMTP `localhost:2525`):
   ```powershell
   cd backend
   npm.cmd run dev
   ```
3. Start Frontend (`http://localhost:3000`):
   ```powershell
   cd frontend
   npm.cmd run dev
   ```
4. Open `http://localhost:3000`, create an account, click **Domains & DNS** to add mailboxes, and click **Test Incoming** or **Compose Email** to test local SMTP send & receive!

---

## Going Live on a Cloud VPS + Custom Domain
1. Deploy on a Linux VPS with **Port 25 inbound + outbound open** and set **Reverse DNS (PTR)** for your server IP to `mail.yourdomain.com`.
2. Update `backend/.env`:
   - `NODE_ENV=production`, `SMTP_PORT=25`, `MAIL_DOMAIN=yourdomain.com`, `SERVER_PUBLIC_IP=<VPS_IP>`, `STRICT_LOCAL_DOMAINS=true`
   - Strong random `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`, production `MONGO_URI`, and HTTPS `CLIENT_URL`
3. Add your domain in **Domains & DNS** and copy the generated `A`, `MX`, `SPF`, `DKIM`, and `DMARC` records into your domain registrar, then click **Verify Live DNS**.
