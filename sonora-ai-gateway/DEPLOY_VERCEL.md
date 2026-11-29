# Deploy the SONORA AI Gateway to Vercel

The gateway runs on Vercel as one serverless function (`api/index.ts`), with a free Neon
Postgres database for recovery-PIN backups. About 20 minutes.

## 1. Push the code to GitHub

The gateway lives in the `sonora-ai-gateway/` folder of the `festusisaac/Sonora` repository.
Vercel deploys from GitHub, so commit and push first. Never commit `sonora-ai-gateway/.env`
(it is already ignored by `.gitignore`).

## 2. Create the Vercel project

1. Go to <https://vercel.com/new> and import the `Sonora` repository.
2. **Root Directory:** click *Edit* and choose `sonora-ai-gateway`. This is required.
3. **Framework Preset:** leave it as *Other*. `vercel.json` already configures everything.
4. Name the project `sonora-ai-gateway` so the address is `https://sonora-ai-gateway.vercel.app`.
   If that name is taken, note the address Vercel gives you — you will need it in step 6.
5. Do not deploy yet: add the environment variables first (step 4).

## 3. Add the database (for recovery PIN backups)

1. In the project, open **Storage** → **Create Database** → choose **Neon** (Postgres) → free plan.
2. Connect it to the project for *Production* and *Preview*.
3. Make sure an environment variable named **`DATABASE_URL`** exists and holds the **pooled**
   connection string (its host contains `-pooler`). If the integration created it under another
   name only (for example `POSTGRES_URL`), add `DATABASE_URL` yourself with that value.

The table is created automatically on the first request.

## 4. Environment variables

**Settings → Environment Variables**, for *Production* (and *Preview* if you use it):

| Name | Value |
| --- | --- |
| `GATEWAY_AUTH_TOKEN` | A long random secret (see below). The app must use the same value. |
| `BACKUP_PEPPER` | A different long random secret. **Never change it** once PIN backups exist. |
| `GEMINI_API_KEY` | Your Google AI Studio key |
| `GEMINI_MODEL` | `gemini-flash-lite-latest` |
| `ELEVENLABS_API_KEY` | Your ElevenLabs key |
| `ELEVENLABS_VOICE_ID` | `EXAVITQu4vr4xnSDxMaL` (or your chosen voice) |
| `ANDROID_PACKAGE_NAME` | `com.sonora.wallet` |
| `ANDROID_CERT_SHA256` | SHA-256 of your app signing certificate(s), comma-separated (step 5) |
| `APPLE_APP_ID` | Optional, for iPhone passkeys: `<TEAM_ID>.com.sonora.wallet` |
| `DATABASE_URL` | From step 3 |

Generate each secret on your computer with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

The gateway refuses production traffic while `GATEWAY_AUTH_TOKEN` is still the public
development default.

## 5. Android signing fingerprint (for passkeys)

```bash
npx eas-cli@latest credentials
```

Choose Android → your build profile → copy the **SHA-256 fingerprint**
(looks like `AB:CD:...`). If you also test debug builds, add the debug keystore's SHA-256 too,
separated by a comma.

## 6. Deploy and check

Click **Deploy**, then open in a browser:

- `https://<your-address>/v1/health` → `{"status":"ok", ...}`
- `https://<your-address>/.well-known/assetlinks.json` → shows `com.sonora.wallet` and your fingerprint

## 7. Point the app at the gateway

In the app's environment (for EAS builds: `eas env:create` or the `env` block of a build profile):

```
EXPO_PUBLIC_AI_GATEWAY_URL=https://<your-address>
EXPO_PUBLIC_AI_GATEWAY_TOKEN=<the same GATEWAY_AUTH_TOKEN>
EXPO_PUBLIC_PASSKEY_RP_ID=<your-address without https://>
```

If your address is not `sonora-ai-gateway.vercel.app`, also update
`ios.associatedDomains` in `app.json` to `webcredentials:<your-address>`.

Then make a new development build. Android caches `assetlinks.json` for up to 24 hours —
reinstall the app after changing it.

## Notes

- **Speed:** Vercel functions start in about a second, so SONORA's AI and ElevenLabs voice
  answer quickly even after the app has been idle.
- **Limits (Hobby plan):** up to 300 s per request (this project uses 60 s), 4.5 MB per request
  and response — far above what SONORA needs. The Hobby plan is for non-commercial use.
- **Rate limiting:** the per-IP request limit is kept in memory, so on serverless it applies per
  running instance. The recovery-PIN lockout (5 wrong → 15 minutes, 10 wrong → 24 hours) is stored
  in the database and is fully enforced.
- `render.yaml` is kept, so you can move to Render later without code changes.
