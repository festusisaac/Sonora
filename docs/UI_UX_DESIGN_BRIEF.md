# SONORA — Complete Product, System & UI/UX Design Brief

> **Intended Use:** Complete reference specification for **Claude Design** (and UI/UX designers) to design and refine SONORA's mobile UI/UX for the **Stellar Buildathon** without breaking accessibility or non-custodial security invariants.

---

## 1. Product Identity & Mission

**SONORA** is a **voice-first, AI-operated non-custodial Stellar wallet** built with **React Native (Expo SDK 58 / Expo Router)** for **blind, low-vision, and hands-free users**.

- **Core Tagline:** *Your voice. Your money. Your control.*
- **Blockchain Network:** Stellar Testnet (`https://horizon-testnet.stellar.org`), supporting **XLM** (Lumens) and **USDC** (Testnet issued asset).
- **Primary Voice Pipeline:** Always-on standby speech recognition (`expo-speech-recognition`) + Google Gemini (`gemini-flash-lite-latest`) context-aware AI Gateway + natural neural voice output (ElevenLabs TTS with instant on-device `expo-speech` fallback).
- **Target Platform:** Mobile portrait (`android` / `ios`), high-contrast accessible UI with `>= 48dp` touch targets.

---

## 2. Target Audience & Design Philosophy

### Primary Users: Blind & Low-Vision Users
- **Voice-First Canvas:** Users should accomplish every core workflow (wallet creation, 24-word backup & verification, balance checks, contact management, receiving, sending, and biometric confirmation) through natural speech without hunting for tiny buttons.
- **Zero Voice Conflicts:** SONORA runs its own neural TTS voice pipeline (ElevenLabs / `expo-speech`). `ScreenReaderAnnouncement` renders with `importantForAccessibility="no-hide-descendants"` and the Home spoken transcription card uses `importantForAccessibility="no"` so Android TalkBack does not talk over SONORA's own voice.
- **Tactile & Gesture Affordances:** Every state change is paired with haptic feedback (`HapticsService`) and large gesture zones (e.g., long-press anywhere on the Home center canvas to toggle listening).
- **Low-Vision Readability:** Large, bold typography, clear separation between surfaces, zero reliance on color alone (icons + text labels + borders), and high-contrast ratio targets (WCAG AAA where possible).

### Secondary Users: Sighted Companions, Merchants & Buildathon Judges
- Clean visual hierarchy on every screen so a sighted friend or merchant can immediately scan a high-contrast **SEP-0007 QR code** or verify a transaction receipt, and Buildathon judges can visually follow the live AI conversation, draft review card, and ledger confirmation.

---

## 3. Current Brand & Design System Tokens

Defined in `src/theme/colors.ts`, `src/theme/spacing.ts`, and `src/theme/typography.ts`:

### Color Palette ("Milky, Black & Yellow")
| Token | Hex | Role & Contrast Notes |
| :--- | :--- | :--- |
| `milky` / `background` | `#F5F1E6` | Warm cream main screen canvas |
| `white` / `surface` | `#FFFFFF` | Elevated cards and containers |
| `black` / `textPrimary` | `#171717` | Primary text & dark surfaces (`> 14:1` contrast on milky) |
| `yellow` / `primary` | `#F5C842` | Primary CTAs, active orb accents (`#171717` text on `#F5C842` is `> 10:1` contrast) |
| `primaryHover` | `#E5B832` | Pressed yellow accent |
| `secondary` / `textSecondary` | `#77736A` | Supporting captions/subtitles (`> 4.5:1` contrast on milky) |
| `border` | `#E5E0D5` | Card & button outlines |
| `success` / `successBackground` | `#15803D` / `#DCFCE7` | Confirmed ledger status & incoming payments |
| `warning` / `warningBackground` | `#B45309` / `#FEF3C7` | Security notices, unverified backup alerts |
| `danger` / `dangerBackground` | `#B91C1C` / `#FEE2E2` | Errors, cancel/disconnect actions |

### Spacing & Touch Targets (`src/theme/spacing.ts`)
- Scale: `xs: 4`, `sm: 8`, `md: 16`, `lg: 24`, `xl: 32`, `xxl: 48`
- **Minimum Touch Target:** `48dp` (`touchTargetMin: 48`)
- **Comfortable Primary Target:** `56dp` (`touchTargetComfortable: 56`)

### Typography (`src/theme/typography.ts`)
- Sizes: `xs: 12`, `sm: 14`, `md: 16`, `lg: 20`, `xl: 24`, `xxl: 32`, `display: 40`
- Weights: `400`, `500`, `600`, `700`, `800`
- Line heights: `tight: 1.2`, `normal: 1.5`, `relaxed: 1.7`

---

## 4. Non-Negotiable Security & Accessibility Invariants

Any UI/UX design MUST preserve these technical rules:

1. **Strict Non-Custodial Keys:**
   - 24-word BIP-39 mnemonics and Ed25519 secret keys live exclusively in Android Keystore / iOS SecureStore (`WalletKeyStorage`).
   - Mnemonics and secret keys must **NEVER** appear in AI chat logs, `useAIStore`, `ConversationContextManager`, telemetry, or network payloads sent to Gemini.
   - When reading the 24 recovery words aloud in Private Mode, `SonoraAIOrchestrator.speak(..., { redactFromAIHistory: true })` redacts the displayed text and skips AI history.
2. **Explicit Biometric / PIN Authorization Gate:**
   - The AI can prepare unsigned Stellar XDR drafts (`preparePayment`), validate balances/reserves, and open the review screen, **but it NEVER signs or submits transactions autonomously**.
   - Signing always passes through `DeviceAuthenticationService` (Fingerprint / Face ID / Device PIN).
3. **Human-Readable Address Speech:**
   - 56-character Stellar `G...` addresses are never blasted raw in audio; `ProactiveGuidance.formatAddressForSpeech()` reads only the first 4 and last 4 characters spaced out (e.g., `"G A B C, ending in, W X Y Z"`), while the full address and QR code are shown visually on screen.
4. **Testnet Safety Guard:**
   - `StellarNetworkConfig.assertTestnet()` restricts all operations strictly to Stellar Testnet. UI badges should always clearly display `TESTNET`.

---

## 5. System Architecture Overview

```
[User Voice / Tap / Long-Press]
       │
       ▼
[NativeSpeechToTextAdapter (expo-speech-recognition singleton)]
       │  (Auto-paused via onSpeakingStart while TTS plays to prevent echo;
       │   auto-resumed via onSpeakingDone after speech finishes)
       ▼
[SonoraAIOrchestrator]
  ├─ Fast-path system controls: Stop, Cancel, Adjust Speech Speed
  ├─ Active VoiceBackupService: 4-word paced phrase dictation & 3-word quiz
  ├─ Active Payment Workflow: Disambiguation, Slot Filling, Review Confirm
  ├─ Live Gemini AI (via sonora-ai-gateway POST /v1/ai/chat with live context)
  └─ Offline Deterministic Fallback (IntentResolver)
       │
       ▼
[ToolDispatcher (Allowlisted Read-Only & Draft Tools Only)]
  ├─ createWallet (local 24-word generation + Friendbot 10,000 XLM funding)
  ├─ getBalances / getAccountDetails / getTransactionHistory / getNetworkStatus
  ├─ getReceivingAddress / createPaymentRequest
  ├─ listContacts / findContact / addContact
  ├─ preparePayment (builds unsigned XDR draft; opens review sheet/confirm)
  ├─ readRecoveryPhrase (biometric-gated private local voice readout)
  └─ navigateToScreen (routes Expo Router to any screen)
       │
       ▼
[TTSService]
  ├─ Tier 1: ElevenLabs neural voice stream (/v1/tts/stream)
  └─ Tier 2: On-device expo-speech fallback
```

---

## 6. Complete Screen Inventory & UX Specification (12 Routes)

### 1. Home Voice Hub — `/` (`app/index.tsx`)
The primary conversational screen—intentionally minimal so blind users are not overwhelmed.
- **Top Header:** `SONORA` title + `TESTNET` badge (left); `Settings` button (`>= 48dp` height, right).
- **Center Hero Canvas (Long-press anywhere to toggle microphone):**
  - **`VoiceOrb` (`src/components/assistant/VoiceOrb.tsx`):** Large animated circular audio centerpiece with 3 concentric pulsing ripples, equalizer wave bars, and distinct visual/accessibility states: `idle` (breathing), `listening` (active ripples), `thinking` (processing), `speaking` (active equalizer).
  - **Spoken Transcription Card (`lastSpokenMessage`):** Displays up to 3 lines of what SONORA just said (`SONORA` header + quoted text) + two `>= 48dp` buttons: `Repeat` and `Stop` (when `assistantState === 'speaking'`).
- **Bottom Quick Action Bar:**
  - Two `>= 48dp` quick pills:
    - `Wallet: <amount> XLM` (or `Setup Wallet` if no wallet) → routes to `/wallet` or `/wallet/create`.
    - `Voice Guide` → routes to `/onboarding`.
  - Subtle guidance caption: *"Hold screen or tap orb to talk • Say 'Open wallet' or 'Help'"*.
- **Bottom Modal Sheet (Conditional):**
  - Slides up automatically when `workflowStep === 'awaiting_review'` and `activeDraft` exists.
  - Renders `TransactionReview` (recipient name/address, amount + asset, estimated fee in XLM, memo, status badge `"Awaiting Authorization"`) + `Authorize Payment` (routes to `/send/confirm`) and `Cancel` buttons.
- **Background Behaviors on Home:**
  - Hydrates saved wallet from Keystore (`initializeFromStorage`) on first mount.
  - Speaks welcome greeting once (`hasGreetedRef`), then automatically enters standby listening.
  - Syncs live Stellar Testnet balance and runs `StellarPaymentWatcher` (polls every 15s for newly arrived incoming payments, triggers `notificationSuccess` haptic + spoken alert).

---

### 2. Guided Voice Onboarding — `/onboarding` (`app/onboarding/index.tsx`)
Interactive 5-step accessible walkthrough explaining SONORA.
- **Progress Header:** `STEP X OF 5` pill badge + `Voice Onboarding Guide`.
- **5 Steps (each with a `Listen` / `Stop Audio` button + `Back` / `Next` controls):**
  1. **Welcome to SONORA:** Value proposition (*"Your voice. Your money. Your control."*).
  2. **Voice-First Interaction:** Natural conversation for balances, payments, and contacts.
  3. **Microphone & Accessibility Permissions:** Privacy reassurance + TalkBack compatibility.
  4. **Non-Custodial Security:** Keys stay on-device; AI never signs or sees private keys.
  5. **Setup Choice:** Two CTAs — `Create New Wallet` (`/wallet/create`) and `Restore Existing Wallet` (`/wallet/restore`).

---

### 3. Wallet Overview — `/wallet` (`app/wallet/index.tsx`)
Hub for account balances, backup status, and quick wallet utilities.
- **Empty State (`!publicKey`):** Prompts user to `Create New Wallet` or `Restore Existing Wallet`.
- **Active State:**
  - Account status & truncated/copyable public `G...` address.
  - Backup warning banner if `!isBackedUp` with shortcut to `/wallet/backup-verify`.
  - Balance cards (`XLM`, `USDC`) + `Speak Balance` button + `Refresh` + `Request 10,000 Testnet XLM (Friendbot)`.
  - Navigation actions to `/send`, `/receive`, `/wallet/history`, `/contacts`, and `Disconnect Wallet` (destructive confirmation dialog).

---

### 4. New Recovery Phrase (Backup Step 1 of 2) — `/wallet/create` (`app/wallet/create.tsx`)
Displays the 24-word mnemonic immediately after wallet creation (whether opened via voice onboarding or manual tap).
- **Header:** `New Recovery Phrase` + `Step 1 of 2: Write Down Your 24 Words`.
- **Critical Security Notice Card:**
  - Warning explaining the 24 words are the only recovery method.
  - `Read Privacy Notice` button.
  - **`Read 24 Words Aloud (Private Mode)`** button: prompts explicit confirmation dialog (*"Only proceed if you are alone or wearing headphones"*), runs device biometric/PIN gate, and speaks 4 words at a time (`Group 1 of 6` … `Group 6 of 6`) controlled by voice (`"next"`, `"repeat"`, `"previous"`, `"verify backup"`).
- **24-Word Grid:** 2-column grid of numbered cards (`1. word` … `24. word`), each individually labeled for TalkBack (`"Word number 1: ..."`).
- **Bottom CTAs:** `Copy Phrase to Clipboard` and `Verify Recovery Phrase` → `/wallet/backup-verify`.

---

### 5. Backup Verification Quiz (Backup Step 2 of 2) — `/wallet/backup-verify` (`app/wallet/backup-verify.tsx`)
Accessible 3-question multiple-choice challenge (no typing required).
- **Header:** `Verify Backup` + `Step 2 of 2: Confirm 3 Random Words`.
- **Auto-Spoken Guidance:** Automatically speaks Question 1 of 3 and its 4 choices on load; listens for spoken `"Option 1..4"` or direct spoken words (e.g., `"apple river spark"`).
- **3 Question Cards:**
  - Title: `WHAT IS WORD #<index>?` + `Speak Options` button on each card.
  - 2x2 grid of 4 large choice buttons (`minHeight: 48dp`).
- **Submit CTA:** `Confirm Backup` (auto-submits when answered by voice, marks `isBackedUp = true`, routes to `/wallet`).

---

### 6. Restore Existing Wallet — `/wallet/restore` (`app/wallet/restore.tsx`)
Imports an existing 12-word or 24-word BIP-39 phrase.
- **Header:** `Restore Wallet` + subtitle.
- **Multiline Phrase Input Card:** Live word counter + `Paste from Clipboard` + `Clear` + inline validation errors (spoken aloud on failure).
- **CTA:** `Restore Wallet` → derives SEP-0005 keypair, saves to Keystore, syncs Testnet balance, navigates to `/wallet`.

---

### 7. Transaction History — `/wallet/history` (`app/wallet/history.tsx`)
Scrollable ledger activity feed from Stellar Testnet Horizon.
- **Top Actions:** `Speak History` (reads top 3 transactions aloud) + `Refresh`.
- **List Items:** Direction badge (`incoming` / `outgoing`), asset & amount (`+25.00 XLM` / `-10.00 USDC`), counterparty preview, timestamp, and `Load More` pagination.

---

### 8. Send Payment Form — `/send` (`app/send/index.tsx`)
Manual accessible alternative to voice payments.
- **Balance Summary Banner:** Shows available XLM after minimum account reserves.
- **Recipient Section:** Stellar `G...` address input + `Paste` button (plus contact label if chosen from Contacts).
- **Asset Toggle:** `XLM` vs `USDC` segmented buttons.
- **Amount Input:** Decimal keypad input with validation.
- **Memo Selector:** `None` / `Text` / `ID` / `Hash` / `Return` + up to 28-byte memo value.
- **CTA:** `Review Payment` → prepares unsigned transaction draft and navigates to `/send/confirm`.

---

### 9. Review, Biometric Authorization & Receipt — `/send/confirm` (`app/send/confirm.tsx`)
Handles both visual review and hands-free voice confirmation (`?autoAuthorize=1`).
- **Pre-Authorization State:**
  - `Identity & Security Notice` card (reminding user payments are irreversible).
  - Recipient card (`destinationAddress`, optional contact label, `New Account` activation badge if recipient doesn't exist yet).
  - Amount & Fee card (`amount`, `asset`, `Estimated Network Fee` in XLM, `Total Debit`, optional `Memo`, `Network: Stellar Testnet`).
  - `Speak Transaction Summary` button.
  - `Authorize & Sign Payment` (triggers biometric/PIN prompt) & `Cancel & Modify` buttons.
- **Processing State:** Spinner + step status message (`Authenticating...`, `Signing locally...`, `Submitting to Stellar...`).
- **Confirmed Receipt State (`isSuccessful`):**
  - Green confirmation banner (`✓ TRANSACTION CONFIRMED ON LEDGER` + Ledger `#`).
  - 64-character `Transaction Hash` + `Copy Transaction Hash` + `Done (Return to Wallet)`.

---

### 10. Receive Payments & QR Code — `/receive` (`app/receive/index.tsx`)
Displays the active wallet's receiving address and SEP-0007 QR generator.
- **No-Wallet Guard:** If no wallet is active, shows `No Active Wallet` card with `Create New Wallet` / `Restore Existing Wallet` buttons.
- **Public Address Card:**
  - High-contrast black-on-white scannable QR code (`QrCodeDisplay`) for the user's `G...` address.
  - Full public address text + `Speak Address`, `Copy`, `Share`, and `Explain Address vs Payment Request` buttons.
- **SEP-0007 Payment Request Generator Card:**
  - Requested Amount input, Asset toggle (`XLM` / `USDC`), Optional Memo (max 28 chars).
  - `Generate Payment Request` → renders a second scannable QR code for the `web+stellar:pay?destination=...` URI + `Share Payment Request` button.

---

### 11. Contacts / Address Book — `/contacts` (`app/contacts/index.tsx`)
Manages trusted nicknames mapped to verified 56-character Stellar `G...` addresses (so voice commands can say *"Send 5 XLM to David"*).
- **Add Contact Card:** Nickname input + Stellar `G...` address input (with live checksum validation) + `Add Contact` button.
- **Saved Contacts List:** Contact cards showing name, truncated address, quick `Send` action (pre-fills `/send`), and `Delete` with confirmation.

---

### 12. Settings & Accessibility — `/settings` (`app/settings/index.tsx`)
Controls voice pacing, contrast, privacy, and Testnet tools.
- **Speech Speed Control:** `Slower (0.8x)` / `Normal (1.0x)` / `Faster (1.2x)` (updates `TTSService` globally).
- **Display Contrast:** High contrast toggle (`ThemeProvider`).
- **Testnet Developer Utilities:** `Request 10,000 Testnet XLM (Friendbot)` button.
- **Privacy & Security:** `Clear Conversation History` button + links to Wallet / Backup Verification.

---

## 7. Known UI/UX Gaps & Design Opportunities for Claude Design

If **Claude Design** is redesigning/elevating the UI/UX to win the Stellar Buildathon, these are the highest-leverage areas to improve:

1. **Unify Two Component Libraries into One Polished System:**
   - Currently, the codebase has two parallel UI sets: `src/components/ui/SonoraButton`, `SonoraText`, `SonoraCard` (used on Home & Onboarding) and `src/components/common/AccessibleButton`, `AccessibleText`, `Card` (used on Wallet, Send, Receive, Contacts, Settings). Claude Design should unify these into a single cohesive visual language while preserving the `Milky / Black / Yellow` high-contrast palette.
2. **Elevate the Home Voice Hub (`/`):**
   - Design a richer, unmistakable visual difference between **Standby Listening** (calm radar pulse + glowing status pill), **Thinking** (stellar constellation/orbital loader), and **Speaking** (live audio waveform) — plus a subtle **Live Balance & Unbacked-Up Alert** pill so blind users hear alerts and sighted judges immediately understand wallet state at a glance.
   - Replace the plain bottom `spokenCard` with a sleek **Live Conversational Transcript Drawer** (scrollable last 2–3 exchanges + quick suggested voice chips like `"Check balance"`, `"Send 5 XLM"`, `"My address"`).
3. **Blind-First Tactile Sub-Screens (`Create`, `Backup Verify`, `Confirm`, `Receive`):**
   - Give `/wallet/create` a clear visual progress bar (`Step 1 of 2` → `Step 2 of 2`) and an interactive **Private Audio Player card** showing `"Group 1 of 6 (Words 1–4)"` with oversized `Previous / Repeat / Next` controls for fingers AND voice!
   - Give `/send/confirm` an iconic **"Slide or Biometric Hold" / Receipt Stamp** visual polish when verified on the Stellar Ledger (`Ledger #...`).
   - Give `/receive` a clean **Merchant / Friend Scan Card** layout framing the black-on-white `QrCodeDisplay` cleanly with contrast-safe border and quick currency chips (`5 XLM`, `10 XLM`, `25 XLM`).
4. **Screen Header Consistency & Navigation Bar:**
   - Standardize back navigation, screen titles, and a persistent subtle **Voice Mic Mini-Pill** across sub-screens (`/wallet`, `/send`, `/receive`, `/contacts`) so users visually know SONORA is still listening and ready to help on *every* screen, not just Home.
5. **Buildathon "Judge Demo / Empathy Mode" (Optional Toggle):**
   - A subtle toggle in `/settings` or `/onboarding` (*"Blind-Fold / Screen Veil Demo"*) that dims/veils visuals while keeping big subtitles & voice controls active—making live stage demos unforgettable for judges.

---

## 8. Technical Constraints for Implementation Handoff

- **Framework:** React Native (`0.88.1`), Expo SDK `~58.0.26`, `expo-router ~58.0.32`.
- **Styling:** React Native `StyleSheet.create` (no Tailwind/NativeWind installed).
- **Avoid Native Modules Without Rebuild:** Prefer built-in React Native primitives (`View`, `Animated`, `Pressable`, `Modal`, `ScrollView`, `TextInput`) and already-installed packages (`expo-haptics`, `expo-audio`, `expo-speech`, `expo-local-authentication`, `qrcode`) so updates work instantly over Metro without native Gradle rebuilds.
