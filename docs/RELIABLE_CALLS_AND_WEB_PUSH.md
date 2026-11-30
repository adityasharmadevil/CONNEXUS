# CONNEXUS reliable calling, presence, and Web Push setup

This change adds ICE restart and signaling reconnect handling, WebSocket-based presence, an incoming-call ringtone, and browser Web Push subscription/delivery.

## 1. Configure Coturn (TURN)

STUN alone cannot establish peer-to-peer media on every NAT/firewall. If you already have a TURN provider/server, keep it and set its URL and credentials in the backend configuration below. The Coturn setup example is only for a self-hosted TURN server.

Example `/etc/turnserver.conf` (adapt the public IP, domain, TLS paths, and ports to your server):

```ini
listening-port=3478
tls-listening-port=5349
listening-ip=0.0.0.0
relay-ip=YOUR_PUBLIC_IP
external-ip=YOUR_PUBLIC_IP
realm=turn.example.com
fingerprint
lt-cred-mech
use-auth-secret
static-auth-secret=REPLACE_WITH_LONG_RANDOM_SECRET
no-cli
no-multicast-peers
no-loopback-peers
min-port=49160
max-port=49200
cert=/etc/letsencrypt/live/turn.example.com/fullchain.pem
pkey=/etc/letsencrypt/live/turn.example.com/privkey.pem
```

Open inbound UDP/TCP 3478, TLS TCP 5349, and the configured UDP relay range (49160-49200) in the host firewall and cloud firewall. Verify TLS certificate renewal and Coturn service restart after renewal.

The TURN shared secret must match `TURN_SHARED_SECRET` in the backend. The backend creates time-limited REST credentials (username contains expiry; password is HMAC-SHA1) for the authenticated user. Do not expose the shared secret in frontend variables.

Backend environment:

```bash
TURN_URLS='turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp,turns:turn.example.com:5349?transport=tcp'
TURN_SHARED_SECRET='same-long-secret-as-coturn'
TURN_CREDENTIAL_TTL_SECONDS=3600
# For providers that give fixed credentials instead of a shared secret:
# TURN_USERNAME='provider-issued-username'
# TURN_CREDENTIAL='provider-issued-password'
```

The frontend obtains the short-lived ICE server configuration from authenticated `GET /api/v1/ice-servers`.

## 2. Configure Web Push (VAPID)

Web Push requires HTTPS (localhost is allowed during development), browser notification permission, and a service worker.

Generate a VAPID key pair using the Node web-push CLI:

```bash
npx web-push generate-vapid-keys
```

Set the returned values as backend environment variables:

```bash
VAPID_PUBLIC_KEY='public-key-from-command'
VAPID_PRIVATE_KEY='private-key-from-command'
VAPID_SUBJECT='mailto:your-real-support-email@example.com'
```

Keep the private key only in backend secrets (Kubernetes Secret, secret manager, or protected environment). The public key is served to authenticated clients by `GET /api/v1/push/public-key`.

Push subscriptions are stored in the PostgreSQL `push_subscriptions` table. Hibernate creates it when `spring.jpa.hibernate.ddl-auto=update`; for production, use a reviewed migration instead of relying on schema auto-update.

## 3. Frontend and backend environment

Set the exact deployed frontend origins:

```bash
CORS_ALLOWED_ORIGINS='https://app.example.com'
```

For local development use the appropriate Vite origin, usually `http://localhost:5173`. Do not use wildcard origins with credentials.

The frontend registers `/sw.js`. Users must click **Enable call sounds** once to activate browser audio and **Enable notifications** to grant notification permission and save the push subscription. A push notification opens the dashboard; it does not auto-answer or start media.

## 4. Presence behavior

Successful login starts in `INACTIVE`. The authenticated signaling WebSocket sets the user to `ACTIVE`. A closed signaling session sets the user to `INACTIVE` after a 25-second grace period to tolerate short network changes. Explicit logout sets inactive and closes that user's signaling socket.

## 5. Verification checklist

- Test calls on two different networks, including mobile hotspot and a restrictive office/home NAT.
- Temporarily disable Wi-Fi during a call, restore it within the recovery window, and verify ICE restart/reconnect.
- Confirm calls can establish through TURN by temporarily disabling direct peer-to-peer paths or checking Coturn relay logs.
- Login, close the browser without logging out, and confirm the status becomes inactive after the grace period.
- Enable notifications, background the browser, send a call request, and confirm the notification opens the app.
- Confirm no VAPID private key or TURN shared secret appears in the frontend build, Git history, logs, or browser devtools.

## 6. Install and run CONNEXUS as a PWA

The frontend includes `/manifest.webmanifest`, app icons, standalone display metadata, and a service worker that caches the app shell. On a supported browser, users can select **Install CONNEXUS** from the dashboard or use the browser's install menu. On iOS/iPadOS, open CONNEXUS in Safari and use **Share → Add to Home Screen**.

For production:
- Serve the frontend over HTTPS from the same origin as the service worker, or configure the frontend and API origins explicitly.
- Keep `/sw.js` at the site root so it controls `/dashboard`.
- Do not cache `/api/*` or `/ws/*`; the service worker intentionally bypasses authenticated API and signaling traffic.
- Users must allow notifications and click **Enable notifications** while logged in; the subscription is tied to their authenticated account.
- Push alerts can notify the installed PWA while it is backgrounded/closed, but browsers/OSs may delay or suppress notifications under power-saving or permission policies. A notification click opens the dashboard; it does not automatically answer a call.
