const crypto = require('crypto');
const env = require('../../config/env');

/**
 * Generates a 2048-bit RSA keypair for DKIM email signing.
 * Returns PEM private key and DNS-ready base64 public key.
 */
function generateDkimKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const base64Pub = publicKey
    .replace('-----BEGIN PUBLIC KEY-----', '')
    .replace('-----END PUBLIC KEY-----', '')
    .replace(/\s+/g, '');

  return { publicKeyBase64: base64Pub, privateKeyPem: privateKey };
}

/**
 * Builds the DNS records needed to run this domain as a standalone mail server.
 */
function buildDnsInstructions(domainDoc) {
  const publicIp = env.serverPublicIp || '<YOUR_VPS_PUBLIC_IP>';
  const sharedMxHost = env.smtpSharedMxHost;
  const isSharedHost = Boolean(sharedMxHost && domainDoc.mailHost === sharedMxHost);
  const selector = domainDoc.dkimSelector || 'default';
  return [
    {
      type: 'A',
      host: domainDoc.mailHost,
      value: publicIp,
      purpose: isSharedHost
        ? `Shared mail server A record (set once on ${domainDoc.mailHost})`
        : 'Points mail server hostname to your VPS IP',
    },
    {
      type: 'MX',
      host: domainDoc.domain,
      value: `10 ${domainDoc.mailHost}`,
      purpose: 'Routes incoming internet emails to your server (Port 25)',
    },
    {
      type: 'TXT (SPF)',
      host: domainDoc.domain,
      value: `v=spf1 ip4:${publicIp} ~all`,
      purpose: 'Authorizes your server IP to send mail for this domain',
    },
    {
      type: 'TXT (DKIM)',
      host: `${selector}._domainkey.${domainDoc.domain}`,
      value: `v=DKIM1; k=rsa; p=${domainDoc.dkimPublicKey}`,
      purpose: 'Cryptographic public key used by Gmail/Outlook to verify your signature',
    },
    {
      type: 'TXT (DMARC)',
      host: `_dmarc.${domainDoc.domain}`,
      value: `v=DMARC1; p=quarantine; rua=mailto:dmarc@${domainDoc.domain}`,
      purpose: 'Policy telling receivers how to handle spoofed emails',
    },
  ];
}

module.exports = { generateDkimKeyPair, buildDnsInstructions };
