# eBay Proxy (Local)

A small local proxy for the eBay Trading API using Auth'n'Auth. Run it on your
computer so the Expo app can call eBay without CORS/security issues.

## 1) Get your Auth'n'Auth token

1. Go to [developer.ebay.com](https://developer.ebay.com/) > My Account > User Tokens
2. Select environment (Sandbox first, then Production)
3. Select Auth'n'Auth and generate a token for your app
4. Copy the token

## 2) Configure

1. Copy `.env.example` to `.env`
2. Put your token in `EBAY_AUTH_TOKEN`
3. Adjust the other values if needed.

`PROXY_HOST` controls the bind address. The default `0.0.0.0` lets a phone on
your LAN connect. Set it to `127.0.0.1` if you only use an emulator/simulator.

`PROXY_ALLOWED_ORIGINS` is a comma-separated allowlist for browser (Expo web)
requests. Native apps are not affected by CORS.

## 3) Run

```bash
npm install
npm start
```

It runs on http://localhost:4000

## Endpoints

- `GET /api/ebay/listings` — get active listings from your account
- `GET /api/ebay/item/:itemId` — get item details
- `GET /api/ebay/orders` — completed sales orders from the last 90 days (eBay's limit)
- `POST /api/ebay/revise` — revise inventory status (body: `{itemId, quantity}`)
- `GET /api/debug` — check that your token and eBay endpoint work

## Security note

The proxy uses your seller token, so only run it while you need it. Keep the
default CORS allowlist instead of `*`, and avoid exposing the port to the public
internet.
