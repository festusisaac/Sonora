# SONORA

> **Your voice. Your money. Your control.**

SONORA is a voice-first Stellar wallet for **blind and visually impaired people**. You talk to it the way you would talk to a friend: *"What's my balance?"*, *"Send 30 XLM to Amina"*, *"Show my QR code"*. It talks back, guides you through every step, and never moves money until you say **"confirm payment"** and approve with your fingerprint.

It runs on Android and uses the **Stellar testnet**, so no real money is involved.

---

## Who we are building for

There are over 40 million blind people and around 300 million people with moderate to severe vision loss worldwide, many of them in Africa and other places where mobile money is how daily life gets paid for.

Today's crypto wallets are built for the eye: dense dashboards, long addresses, tiny confirmation buttons, and QR codes you have to aim at. A screen reader can read the buttons out loud, but it cannot tell you whether the 56-character address you are about to pay is the right one. So blind people either depend on someone else to handle their money, or stay out of digital finance altogether.

SONORA is designed around how a blind person actually uses a phone:

- **Voice is the main interface, not an add-on.** Every screen can be used by talking, and every result is spoken back.
- **It works with TalkBack.** When Android's screen reader is on, SONORA speaks through it (one voice, not two) and the microphone becomes push-to-talk.
- **It protects people from the mistakes a sighted user would catch with their eyes.** Every payment is read back in full with the last characters of the address spelled out, first-time recipients get a warning, and nothing is sent without a deliberate spoken confirmation plus fingerprint or PIN.
- **It speaks the user's language.** English, and a Nigerian Pidgin mode (*"talk pidgin"*).

---

## Try it: install on Android

**Download page:** <https://expo.dev/accounts/festusisaac/projects/sonora/builds/16dffdc9-1cad-4e28-b874-ffbcdaca121f>

1. Open the link **on your Android phone** and tap **Install**. On a computer, scan the QR code on that page with your phone instead.
2. When Android asks, allow your browser to **install unknown apps**. If Play Protect warns that the app is unknown, tap **Install anyway** (normal for apps that are not from the Play Store).
3. Open SONORA and follow the spoken setup. It creates a testnet wallet and funds it with free test XLM.
4. **Close SONORA completely and open it again once.** The app downloads the latest fixes in the background and applies them on the next start.

Requirements: Android 7 or newer, a microphone, and a screen lock (fingerprint or PIN). Payments cannot be signed on a phone with no screen lock, by design. Earphones give the best voice recognition.

> The download link is hosted by Expo and expires on **15 December 2026**.

### Things to say

Tap the big voice button (or double tap it with TalkBack) and try:

| Say | What happens |
|---|---|
| "What's my balance?" | Reads your XLM and USDC balances |
| "Send 30 XLM to Amina" | Prepares a payment to a saved contact and reads the review |
| "Change it to Daniel" / "Make it 20" | Changes the payment while it is waiting for confirmation |
| "Confirm payment" | Opens fingerprint or PIN approval, then sends |
| "Add a contact" | Asks for the name, then lets you scan, paste, or use "last sender" for the address |
| "Show my QR code" | Opens your receive QR code for a sighted sender |
| "Request 20 XLM for lunch" | Creates a shareable payment request (SEP-0007 link and QR) |
| "Scan a QR code" | Opens the audio-guided scanner: light taps while searching, a strong vibration when found |
| "Show my history" / "Share receipt" | Recent payments, and a plain-text receipt with an explorer link |
| "Enable USDC" | Sets up the USDC trustline |
| "Talk pidgin" | Switches SONORA to Nigerian Pidgin |
| "Stop" / "Cancel" | Always work, even while SONORA is still thinking |

To get testnet money from someone else, share your address from the Receive screen, or create a second test account and send yourself XLM from [Stellar Laboratory](https://lab.stellar.org) (switch it to Testnet).

**Copied an address?** If you copy a Stellar address in WhatsApp, email or a website and then open SONORA, it offers to send money to it.

---

## Safety: how SONORA protects blind users' money

- **Nothing is sent without two deliberate steps:** saying "confirm payment" (not "yes", "OK" or a number) *and* fingerprint or device PIN.
- **Spoken checksums:** every review spells the last characters of the address and warns when you have never paid that address before.
- **Keys stay on the phone.** The secret key is kept in Android Keystore-backed secure storage, never in app state, plain storage, logs, or any server. The AI never sees or holds keys and cannot send money: it can only *prepare* a payment for the user to review.
- **Backup without 24 words:** the wallet can be backed up with a **passkey** saved in the phone's password manager or a **recovery PIN** encrypted on our server. The classic 24-word recovery phrase is still available, and is only shown or spoken after fingerprint or PIN.
- **No silent overwrite:** creating or restoring a wallet never replaces an existing one without confirmation and authentication.
- **Never silent:** if the premium voice fails, device speech takes over immediately, so the user is never left in silence.

---

## Features

**Voice and accessibility**
- Natural-language voice assistant (Gemini) with a fast on-device intent parser for common commands, so the basics work offline
- Natural ElevenLabs voice, with automatic fallback to TalkBack or on-device speech
- Continuous conversation (keeps listening after each reply) or push-to-talk
- Corrects common mishearings of wallet words ("thirty excellent" becomes "30 XLM") and tells the recogniser to expect "XLM", "USDC" and your contact names
- Haptic cues for listening, success, warnings and errors
- High-contrast mode, adjustable speech speed, large touch targets, screen-reader labels throughout
- "Speak money aloud" privacy setting: always, ask first, or screen only

**Stellar**
- XLM and testnet USDC payments with exact stroop arithmetic and reserve-aware validation
- USDC trustline setup by voice
- SEP-0007 payment requests and an audio-guided QR scanner
- Federation addresses (SEP-0002, `name*domain.com`)
- Cash-out to a bank account with Stellar's test anchor (SEP-0010 and SEP-0024), with spoken step-by-step guidance
- Contacts, including "save the last sender as Amina"
- Live spoken alerts for incoming payments
- SEP-0005 key derivation and Friendbot onboarding

---

## How it works

```text
 Phone (Expo / React Native)                         SONORA AI Gateway (Vercel)
 ┌──────────────────────────────────────┐            ┌──────────────────────────────┐
 │ Voice loop: Android speech recogniser │            │ Fastify serverless function  │
 │  → intent parser (on device)          │──text────▶ │  /v1/ai   → Gemini           │
 │  → AI orchestrator ──────────────────────────────▶ │  /v1/tts  → ElevenLabs       │
 │  → wallet tools (on device)           │ ◀─audio─── │  /v1/backup → Neon Postgres  │
 │  → review → "confirm payment"         │            │  passkey assetlinks.json     │
 │  → fingerprint/PIN → sign on device   │            └──────────────────────────────┘
 │              │                        │
 │              ▼                        │
 │     Stellar Horizon (testnet)         │
 └──────────────────────────────────────┘
```

- **The phone owns the money.** Payment preparation, validation, signing and submission all happen on the device.
- **The gateway holds the API keys** (Gemini, ElevenLabs), rate-limits requests, and stores encrypted PIN backups. It only ever receives text, never keys.
- If the gateway or the internet is unavailable, SONORA falls back to its on-device intent parser and on-device speech.

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/SECURITY.md](docs/SECURITY.md).

### Tech stack

React Native 0.88, Expo SDK 58, Expo Router, TypeScript (strict), Zustand, TanStack Query, `@stellar/stellar-sdk` 17, `expo-speech-recognition`, `expo-audio`, `expo-speech`, `expo-secure-store`, `expo-local-authentication`, `expo-camera`, `expo-updates`, EAS Build and EAS Update. Gateway: Fastify on Vercel, Gemini, ElevenLabs, Neon Postgres.

---

## Developer setup

### Requirements
- Node.js 20 or newer, npm 10 or newer
- An Android phone with USB debugging, or an emulator
- An [Expo](https://expo.dev) account for EAS builds

### Run the app

```bash
git clone https://github.com/festusisaac/Sonora.git
cd Sonora
npm install
cp .env.example .env      # then fill in the values (see below)
npx expo run:android      # builds and installs a development build
```

SONORA uses native modules (speech recognition, secure storage, biometrics, passkeys), so it needs a **development build**. It does not run in Expo Go.

App environment variables (`.env`):

| Variable | Purpose |
|---|---|
| `EXPO_PUBLIC_AI_GATEWAY_URL` | Your deployed gateway, e.g. `https://sonora-ai-gateway.vercel.app` |
| `EXPO_PUBLIC_AI_GATEWAY_TOKEN` | Must equal `GATEWAY_AUTH_TOKEN` on the gateway (bundled into the app, so not a real secret; the gateway also rate-limits) |
| `EXPO_PUBLIC_PASSKEY_RP_ID` | The gateway's domain, which serves `/.well-known/assetlinks.json` for passkeys |

Without a gateway, SONORA still works using the on-device intent parser and device speech.

### Run the AI gateway

The gateway lives in [`sonora-ai-gateway/`](sonora-ai-gateway). Copy `sonora-ai-gateway/.env.example` to `.env` and set `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, `GATEWAY_AUTH_TOKEN`, `DATABASE_URL` and `BACKUP_PEPPER`. Step-by-step Vercel deployment: [sonora-ai-gateway/DEPLOY_VERCEL.md](sonora-ai-gateway/DEPLOY_VERCEL.md).

> `BACKUP_PEPPER` must never change once PIN backups exist, or those backups can no longer be opened.

### Quality checks

```bash
npm run typecheck   # TypeScript
npm run lint        # ESLint
npm test            # Jest: 328 tests across wallet, Stellar, voice and UI
```

### Builds and updates

```bash
# A new installable APK (needed after native changes)
npx eas-cli@latest build --profile preview --platform android

# Ship JavaScript-only fixes to installed apps in about a minute, no new build
npm run update:preview -- --message "what changed"
```

Updates are matched by app version. Anything that changes native code (a new native package, permissions, icons, Expo SDK upgrade) needs the `version` in `app.json` raised and a new build.

### Project layout

```text
app/                      Screens (Expo Router): home assistant, onboarding, wallet,
                          send / confirm / scan, receive, contacts, cash-out, settings
src/services/ai/          Orchestrator, intent parser, tool dispatcher, Gemini provider
src/services/speech/      Voice loop (owns the microphone), speech recognition, TTS
src/services/stellar/     Accounts, balances, validation, building, signing, submission, SEPs
src/services/wallet/      Key storage, passkey backup, recovery phrase
src/services/security/    Fingerprint / PIN authentication
src/components/sonora/    Accessible UI kit and logo
sonora-ai-gateway/        Serverless gateway (Gemini, ElevenLabs, PIN backups, passkeys)
tests/                    Unit and component tests
docs/                     Architecture, security and phase notes
```

---

## Known limitations

- **Android only for now.** iOS is planned but not built or tested.
- **Testnet only.** Mainnet would need an external security review first.
- **Talking over SONORA is off by default.** Android's speech recogniser gives apps no echo cancellation, so SONORA's own voice could be mistaken for the user. Tap the voice button to interrupt her; *Settings → Interrupt by talking* turns on voice interrupts for "stop" and "wait".
- Voice recognition is best in a quiet room or with earphones.

## What's next

- **Live, full-duplex voice** through ElevenLabs Agents: echo cancellation, natural interruptions and better recognition, while payment confirmation and fingerprint approval stay on the phone.
- iOS release
- More local languages (Yoruba, Hausa, Igbo)
- Mainnet launch after a security audit, with local anchors for cash-in and cash-out

## License

MIT
