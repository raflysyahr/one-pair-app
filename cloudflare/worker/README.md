# OnePair FCM Worker

This Worker sends content-free incoming-call wake-ups through Firebase Cloud Messaging.
It is stateless: it does not use KV, Durable Objects, or a database.

## Deploy

From this directory:

```sh
npx wrangler login
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON
npx wrangler deploy
```

Paste the Firebase service-account JSON only into the Wrangler secret prompt. Never commit
that JSON or put its private key in the Android app. The Android `google-services.json`
is a separate public client configuration file.

The configured Firebase project is `one-pair-app`. The allowed Capacitor origins are
listed in `wrangler.toml`.

## Endpoints

- `GET /health` — basic health check.
- `POST /call` — send a high-priority FCM data message with a 30-second TTL.

Request body:

```json
{
  "pairId": "pair-id",
  "pairSecret": "base64-encoded-32-byte-pair-secret",
  "recipientDevice": "the-peer-device-id",
  "callerName": "Partner",
  "video": true
}
```

The Worker derives the topic using HKDF-SHA256 with salt `onepair/v1` and info
`fcm-topic:<recipientDevice>`. Each device subscribes only to the topic derived for its
own device ID, so a caller does not receive its own wake-up. The pair secret is never
returned to FCM and is not persisted by this Worker.

The service-account credentials remain in the Cloudflare Secret
`FIREBASE_SERVICE_ACCOUNT_JSON`. No KV binding is required.
