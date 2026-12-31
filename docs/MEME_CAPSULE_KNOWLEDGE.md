# MEME CAPSULE — MASTER KNOWLEDGE DOCUMENT & CANONICAL SYSTEM SPECIFICATION
### The Definitive System Reference for Developers, AI Coding Agents, Curators, Product Teams & Marketers

> **Document Type:** Canonical Master Architecture, Technical & Product Specification  
> **Classification:** Living Project Context & Reusable AI Operating Reference Across All Codebases  
> **App / System Name:** Meme Capsule  
> **Android Package Identifier:** `com.meme.capsule`  
> **Mobile App Version:** `v3.9` (`versionCode 31`) — Built APKs and AABs in `builds/` (`meme-capsule-v3.9.apk`, `meme-capsule-v3.9.aab`, `app-release.apk`) and `android/app/build/outputs/`  
> **Official Web Platform:** [https://memecapsule.wtf](https://memecapsule.wtf) (Vite / React Multi-Page Static Prerendered)  
> **Serverless Edge Backend:** [https://meme-capsule-eww.pages.dev](https://meme-capsule-eww.pages.dev) (Cloudflare Pages, D1 SQLite, R2 CDN)  
> **Project Team & Engineering Leadership:**  
> - **Anmol Verma** (`editorav010-dev`): Lead Backend Developer — Full backend engineering, serverless architecture, core algorithms, AI tools implementation, security, curation systems, and all internal backend workbenches.  
> - **Pratham Pandey** (`bbethical010-glitch`): Lead Frontend Developer & Original Ideator — Founding concept, frontend landing pages, Android APK development, app theme, typography, UI/UX, Java Android bridge, and client-side integrations.  
> - **Faraz Ahmed**: Social Media & Marketing Lead — Social media management, content planning, niche analysis, scripting, and marketing campaigns.  
> **Official App Email (User Support & Marketing):** `support@memecapsule.wtf`  
> **Official Social Media:**  
> Instagram: https://www.instagram.com/capsule.meme/ | X: https://x.com/memecapsule_ | Threads: https://www.threads.com/@capsule.meme  
> **Last Master Synchronization:** December 13, 2026   

---

## TABLE OF CONTENTS

1. [Meme Capsule — Core Product Questions (Stand-Alone FAQ)](#1-meme-capsule--core-product-questions-stand-alone-faq)
2. [Executive System Summary: Three Distinct Codebases](#2-executive-system-summary-three-distinct-codebases)
   - 2.1 [Collaborative Development & Engineering Division](#21-collaborative-development--engineering-division)
   - 2.2 [The Three Decoupled Codebases](#22-the-three-decoupled-codebases)
3. [PART A: PUBLIC MOBILE APPLICATION (`com.meme.capsule`)](#3-part-a-public-mobile-application-commemecapsule)
   - 3.1 [Product Identity, Philosophy & Vision](#31-product-identity-philosophy--vision)
   - 3.2 [Target Users, Personas & Core Scenarios](#32-target-users-personas--core-scenarios)
   - 3.3 [Complete End-User Feature Inventory (v2.7 / VersionCode 18)](#33-complete-end-user-feature-inventory-v27--versioncode-18)
   - 3.4 [Card Deck, Gestures & Instant-Touch Overlay Architecture](#34-card-deck-gestures--instant-touch-overlay-architecture)
   - 3.5 [Neo-Brutalist Viral Share Bottom Sheet & Social Dispatch System](#35-neo-brutalist-viral-share-bottom-sheet--social-dispatch-system)
   - 3.6 [Native Android Bridge & Scoped MediaStore Storage (`MainActivity.java`)](#36-native-android-bridge--scoped-mediastore-storage-mainactivityjava)
   - 3.7 [Meme Vault, Mood Boards ("Pinned Energy") & Offline Collections](#37-meme-vault-mood-boards-pinned-energy--offline-collections)
   - 3.8 [Mobile Monetization (AdMob + Google Play In-App Purchases & Neo-Brutalist Store)](#38-mobile-monetization-admob--google-play-in-app-purchases--neo-brutalist-store)
   - 3.10 [Mobile Safety, Age Verification (DOB) & Content Reporting](#310-mobile-safety-age-verification-dob--content-reporting)
   - 3.11 [Google Play Store In-App Rating & Review Engine (`RatingModal.tsx`)](#311-google-play-store-in-app-rating--review-engine-ratingmodaltsx)
   - 3.12 [Critical Engineering Guardrails & Styling Gotchas (Tailwind v4)](#312-critical-engineering-guardrails--styling-gotchas-tailwind-v4)
   - 3.13 [Phase 1 Android Analytics Instrumentation (Offline SQLite Queue, Consent & Diagnostics)](#313-phase-1-android-analytics-instrumentation-offline-sqlite-queue-consent--diagnostics)
   - 3.14 [First-Class Settings Tab Architecture & Redesign (v3.8)](#314-first-class-settings-tab-architecture--redesign-v38)
   - 3.15 [Firebase Cloud Messaging (FCM) Push Notifications Integration (`com.meme.capsule`)](#315-firebase-cloud-messaging-fcm-push-notifications-integration-commemecapsule)
   - 3.15.1 [Card Stack Physics, Dynamic Aspect-Ratio Morphing & Brag Launch Media](#3151-card-stack-physics-dynamic-aspect-ratio-morphing--brag-launch-media)
   - 3.16 [Navigation Dock, CTA Icon Symmetry & Reaction Picker Repositioning (`src/App.tsx`)](#316-navigation-dock-cta-icon-symmetry--reaction-picker-repositioning-srcapptsx)
   - 3.17 [Mobile Phone Gallery UI Transformation for Meme Vault (`src/App.tsx`)](#317-mobile-phone-gallery-ui-transformation-for-meme-vault-srcapptsx)
   - 3.18 [Reaction Dock Animations, Custom Emoji Support & Pin Bottom Sheet (`src/App.tsx`, `src/index.css`)](#318-reaction-dock-animations-custom-emoji-support--pin-bottom-sheet-srcapptsx-srcindexcss)
   - 3.19 [Vault Non-Blocking Toast, Lightbox Safe-Area & Swipe Navigation Overhaul (v3.9 / VersionCode 31)](#319-vault-non-blocking-toast-lightbox-safe-area--swipe-navigation-overhaul-v39--versioncode-31)
   - 3.20 [On-Demand Mood Board Ad Reward Flow & Full-Page Settings Redesign (v3.9 / VersionCode 31)](#320-on-demand-mood-board-ad-reward-flow--full-page-settings-redesign-v39--versioncode-31)
   - 3.21 [Gallery Lightbox Layout Optimization & Custom Reactions Redesign (v3.9 / VersionCode 31)](#321-gallery-lightbox-layout-optimization--custom-reactions-redesign-v39--versioncode-31)
   - 3.22 [Meme Vault Gallery-Style Preview Bottom Sheet (`VaultPreviewSheet.tsx`)](#322-meme-vault-gallery-style-preview-bottom-sheet-vaultpreviewsheettsx)
   - 3.23 [Reddit Vector Logo, Report Comment Reset, Global Anton Typography, Double-Tap Rewind Conflict Fix & Dynamic Tab Headers](#323-reddit-vector-logo-report-comment-reset-global-anton-typography-double-tap-rewind-conflict-fix--dynamic-tab-headers)
   - 3.24 [Multi-Device Feed Randomization, Salted Seeding & Reddit Circuit Breaker (`src/App.tsx`)](#324-multi-device-feed-randomization-salted-seeding--reddit-circuit-breaker-srcapptsx)
   - 3.25 [Tab Subheader & Meme Vault Chrome Cleanup (`src/App.tsx`)](#325-tab-subheader--meme-vault-chrome-cleanup-srcapptsx)
   - 3.26 [Pin Auto-Assign, Top-Right Circular Reddit Badge, Element-by-Element Back Navigation & Hidden Pin Limit Countdown](#326-pin-auto-assign-top-right-circular-reddit-badge-element-by-element-back-navigation--hidden-pin-limit-countdown)
   - 3.27 [v3.9 Narrated Launch Video (`/brag`, 2026-12-06)](#327-v39-narrated-launch-video-brag-2026-12-06)
   - 3.28 [Negative-Space Rewind Fix, Subtle Top-Header Share Branding & Full-Screen Safe-Area Fix](#328-negative-space-rewind-fix-subtle-top-header-share-branding--full-screen-safe-area-fix)
4. [PART B: PROMOTIONAL, PRESS & WEB PLATFORM (`memecapsule.wtf`)](#4-part-b-promotional-press--web-platform-memecapsulewtf)
   - 4.1 [Platform Architecture, Modernized Stack & Static HTML Prerendering](#41-platform-architecture-modernized-stack--static-html-prerendering)
   - 4.2 [Interactive Live Drop Preview Simulator, Upfront 10-Meme FIFO Buffer & Quota Lockout Bumper](#42-interactive-live-drop-preview-simulator-upfront-10-meme-fifo-buffer--quota-lockout-bumper)
   - 4.3 [3D Interactive Device Mockups with Authentic WebP Screenshots & Lightbox](#43-3d-interactive-device-mockups-with-authentic-webp-screenshots--lightbox)
   - 4.4 [Kage-Inspired Atmospheric Web UI](#44-kage-inspired-atmospheric-web-ui)
   - 4.5 [Complete Removal of Acid Glitch UI Mode](#45-complete-removal-of-acid-glitch-ui-mode)
   - 4.6 [Technical Transparency & "How It Works" Section](#46-technical-transparency--how-it-works-section)
   - 4.7 [Multi-Page Web Routing & Dedicated Pages](#47-multi-page-web-routing--dedicated-pages)
   - 4.8 [Serverless Contact API via Resend Edge Function](#48-serverless-contact-api-via-resend-edge-function)
   - 4.9 [Web Monetization: Google AdSense Unit `meme1`](#49-web-monetization-google-adsense-unit-meme1)
   - 4.10 [Search, Generative & AI Engine Optimization (SEO, GEO & AEO)](#410-search-generative--ai-engine-optimization-seo-geo--aeo)
5. [PART C: DEVELOPER / INTERNAL BACKEND & EDGE INFRASTRUCTURE](#5-part-c-developer--internal-backend--edge-infrastructure)
   - 5.1 [Serverless Edge Infrastructure (Cloudflare Pages Functions)](#51-serverless-edge-infrastructure-cloudflare-pages-functions)
   - 5.2 [Cloudflare D1 Database Schemas & 3-Tier Partitioning Architecture (Migration 012)](#52-cloudflare-d1-database-schemas--3-tier-partitioning-architecture-migration-012)
   - 5.3 [Object Storage & Media Delivery (Cloudflare R2 Bucket `memes`)](#53-object-storage--media-delivery-cloudflare-r2-bucket-memes)
   - 5.4 [Multi-Judge Consensus & Layer 0 Keyboard Curation (`/curate`, `/categorise`)](#54-multi-judge-consensus--layer-0-keyboard-curation-curate-categorise)
   - 5.5 [SuperAdmin Arbitration & Authoritative Active Synchronization](#55-superadmin-arbitration--authoritative-active-synchronization)
   - 5.6 [Admin Console, 5-Metric Status Bar & SQL Runner (`/admin`)](#56-admin-console-5-metric-status-bar--sql-runner-admin)
   - 5.7 [Token-Gated Safety Moderation & Blacklisting (`/reports`)](#57-token-gated-safety-moderation--blacklisting-reports)
   - 5.8 [Multimodal AI Pre-Curator Loop (`/ai-judge` & NVIDIA NIM Llama 3.2 Vision)](#58-multimodal-ai-pre-curator-loop-ai-judge--nvidia-nim-llama-32-vision)
   - 5.9 [Telemetry Pipeline & Edge Ranking Recalculation Engine](#59-telemetry-pipeline--edge-ranking-recalculation-engine)
6. [Unified Neo-Brutalist Design System & Design Tokens](#6-unified-neo-brutalist-design-system--design-tokens)
7. [Comprehensive Implementation Status Audit Matrix](#7-comprehensive-implementation-status-audit-matrix)
8. [Discrepancy Reconciliation, Known Limitations & Resolved Issues](#8-discrepancy-reconciliation-known-limitations--resolved-issues)
9. [Project Terminology & Master Glossary](#9-project-terminology--master-glossary)
10. [Content Strategy, One-Liners & Copy Kit](#10-content-strategy-one-liners--copy-kit)
11. [AI Agent Portable Handoff Prompt](#11-ai-agent-portable-handoff-prompt)

---

## 1. MEME CAPSULE — CORE PRODUCT QUESTIONS (STAND-ALONE FAQ)

> [!TIP]
> This section is self-contained and formatted for instant extraction. It can be copied directly into prompts for other AI models, marketing assistants, or new developers to provide the canonical answers regarding Meme Capsule.

```text
================================================================================
          MEME CAPSULE — CORE PRODUCT QUESTIONS & AUTHORITATIVE ANSWERS
================================================================================
```

### Q1: What is Meme Capsule?
**Meme Capsule** is an anti-algorithm, single-action meme delivery platform engineered for immediate entertainment without feeds, doomscrolling, or social clutter.
- **Public Mobile Product:** A native Android application (`com.meme.capsule`, current version `v3.7` / `versionCode 28`) available on Google Play. Built with React 19, Vite 6, Tailwind CSS v4, and Capacitor 8, it operates like a digital arcade vending machine: tapping the **`HIT ME`** button dispenses exactly one hand-screened, high-variance meme onto a 4-card 3D perspective spring stack.
- **Public Web Platform:** A multi-page, statically prerendered web platform at [https://memecapsule.wtf](https://memecapsule.wtf) featuring a live interactive drop preview simulator (with an upfront 10-meme FIFO prefetch buffer and Google Play install bumper), 3D interactive phone mockups with authentic WebP screenshots, Section 04.5 "Under the Hood" technical transparency, a dedicated `/about` page (entity definition, quick facts, and official channels), and Google AdSense monetization (`meme1`).
- **Developer / Serverless Edge Backend:** A serverless edge architecture on Cloudflare Pages (`https://meme-capsule-eww.pages.dev`), Cloudflare D1 (SQLite database), and Cloudflare R2 (media bucket), coupled with Neo-Brutalist internal tools for human multi-judge curation (`/curate`), admin database syncing (`/admin`), user safety moderation (`/reports`), and AI-assisted pre-evaluation (`/ai-judge`).

### Q2: Why does Meme Capsule exist?
Modern internet culture is trapped inside social media feeds (Instagram, TikTok, X, Reddit) controlled by recommendation algorithms that optimize for watch time, outrage, repetitive trends, and sponsored posts. Users spend 45 minutes doomscrolling just to encounter two genuinely funny memes. Meme Capsule was created to restore the original magic of internet humor: instant, surprise-driven, zero-friction entertainment with no tracking, no accounts, and no algorithmic manipulation.

### Q3: What problem is it trying to solve?
1. **Algorithmic Fatigue & Doomscrolling:** Eliminates feed-induced sensory overload and screen addiction by replacing continuous vertical scroll with deliberate, discrete single-capsule drops.
2. **Quality Dilution & Repost Slop:** Fixes the low-effort repost problem by curating memes through a multi-stage pipeline: staging via Google Drive, automated multimodal AI pre-judging (Gemini Vision and NVIDIA NIM Llama 3.2 Vision), human multi-judge consensus, SuperAdmin arbitration, and community reporting.
3. **Saving & Sharing Friction:** Cleanly saving a meme on Android usually requires taking a screenshot, cropping black bars, or dealing with intrusive app watermarks. Meme Capsule features native Android MediaStore integration for instant, lossless 1-tap gallery saving without permission prompts, alongside a custom Neo-Brutalist Share Sheet with 6 animated social media dispatch buttons.
4. **Friction & Privacy Intrusion:** Eliminates logins, passwords, tracking cookies, and profile creation. The user opens the app or website and is instantly one tap away from humor.

### Q4: Who is Meme Capsule for?
- **Digital Natives & Group Chat Instigators (Gen Z & Millennials, Ages 18–28):** Users whose primary goal is finding fresh, non-stale memes to share directly into WhatsApp, Telegram, Discord, and Instagram group chats before anyone else sees them.
- **Micro-Break Seekers (Ages 18–35):** Students, commuters, and software engineers who want a quick, punchy 30-second dopamine reset during code builds, transit rides, or study breaks without falling into a 45-minute doomscroll trap.
- **Meme Collectors & Curators:** Users who organize personal collections into categorized, color-coded **Mood Boards** ("Pinned Energy") for situational deployment.
- **Casual Android & Web Users:** Anyone seeking clean, ad-light humor with zero personal data extraction.

### Q5: How does Meme Capsule work?
1. **Public Mobile Flow:**
   - The user opens the app and sees an arcade-inspired neo-brutalist interface with a prominent central button: **HIT ME**.
   - Tapping `HIT ME` pops the next meme instantly from a 7-meme FIFO prefetch buffer while showing an arcade hacker decryption sequence.
   - The meme is presented on an interactive 4-card 3D perspective spring stack (`@react-spring/web` & `@use-gesture/react`). The user can Swipe Right (`keep`), Swipe Left (`skip`), Swipe Up (`save`), Double-Tap (`DANK!` shake + reaction stamp), or Long-Press for 600ms to download to their gallery.
   - Instant-touch overlay buttons (`38px × 38px` Download & Share on top-right, `34px × 34px` Report on bottom-right) and a 4-button CTA bar (**LIKE**, **VAULT**, **PIN**, **SHARE**) provide immediate one-tap utility.
   - Tapping **SHARE** opens the Neo-Brutalist Share Bottom Sheet with live thumbnail preview, an auto-attached promotional message with Google Play Store download link, and 6 animated social media SVG dispatch buttons (WhatsApp, Instagram, Facebook, X, Telegram, Discord).
2. **Public Web Flow (`memecapsule.wtf`):**
   - Visitors explore an authentic live drop preview simulator powered by an upfront 10-meme FIFO prefetch buffer. After 10 drops, a conversion lockout bumper prompts Google Play app installation with UTM campaign tracking.
   - Visitors can tilt 3D interactive phone mockups showcasing real WebP screenshots, open a full-resolution lightbox zoom modal, review technical breakdowns under Section 04.5 "Under the Hood", explore the brand overview and official channels on `/about`, and consult the FAQ.
3. **Internal Backend Flow:**
   - Newly ingested memes enter via `intakeMeme()` into Cloudflare R2 and D1 as `corpus_status = 'draft'` (`is_active = 0`).
   - Verified `draft` memes are pre-evaluated by the sole active AI Judge (`ai-judge` / `user-judge4`; Judge 5 retired in Migration 027) and promoted via `transitionMeme()` into `corpus_status = 'archive'` (`human_ready`), awaiting human review.
   - Human Judges (Judges 1–3) independently vote in `/curate`; `2:1`/`3:0` consensus or SuperAdmin arbitration settles memes into `active` (`is_active = 1`, eligible for public Capsule drops), `excluded` (7-day grace period before R2+D1 purge), or `conflict` (1:1:1 splits routed to SuperAdmin).

### Q6: What are all of its major features?
- **Single-Tap Capsule Dispenser:** Discrete random meme delivery with zero feed or scroll.
- **4-Card 3D Perspective Stack:** Spring-physics gesture deck supporting Swipe Left/Right/Up, Double-Tap haptics, and Long-Press downloads.
- **7-Meme FIFO Background Prefetch Buffer:** Maintains 7 preloaded memes in memory for zero loading delay.
- **Hybrid Content Sourcing:** Cloudflare D1/R2 repository alternating every 3rd fetch (`totalMemesViewed % 3 === 0`) with Reddit (`meme-api.com/gimme`), strictly filtered for SFW non-spoiler media.
- **Instant-Touch Overlay Buttons:** `38px × 38px` Download & Share buttons executing on `onPointerDown`/`onTouchStart` with debounce guards to prevent gesture conflicts.
- **Neo-Brutalist Viral Share Bottom Sheet:** Custom bottom sheet featuring live thumbnail preview, auto-attached Play Store download message, 6 animated social media SVG logos, QuickShare, More Options (#FF8C00 native chooser), and clipboard copy.
- **Native MediaStore Downloader:** Custom Java bridge saving memes into `Pictures/Meme Capsule` with zero runtime storage permissions on Android 10+.
- **Targeted Social Share Intent Bridge:** `shareImageToApp()` targeting specific package names with automatic fallback to native chooser.
- **Meme Vault & Mood Boards:** Local offline favorites gallery (free tier limit 20, Pro unlimited) and color-coded themed binders ("Pinned Energy") with synchronized pinboard/favorites storage.
- **Arcade Hacker Decryption Console:** Terminal animations, erratic countdowns, and diagnostic logs (`CHECKING REDDIT RELAY...`, `HARVESTING D1 SHARDS...`).
- **Interactive Web Live Preview:** Web simulator on `memecapsule.wtf` with an upfront 10-meme FIFO prefetch buffer, automated fallback recovery, zero loading screen transitions, and Google Play install bumper.
- **3D Interactive Phone Mockups:** 5 authentic Android app screenshots in modern WebP + JPEG format with mouse-tilt 3D physics and fullscreen lightbox zoom.
- **Kage-Inspired Atmospheric Web UI:** Preloader animation, magnetic circular cursor, GPU-accelerated film grain overlay, vignette shading, and desktop scroll rail.
- **Cyberpunk Acid Glitch Mode:** High-saturation chromatic aberration theme toggle with CRT scanlines.
- **Section 04.5 Under the Hood:** Technical transparency section detailing the 5,000+ meme library, Reddit feed safety mechanics, and zero-tracking privacy architecture.
- **Expanded 15-Question FAQ:** Search-optimized accordion backed by `FAQPage` Schema.org JSON-LD markup.
- **Dedicated About Page (`/about`):** Entity definition, quick facts grid, official verified social channels (`AboutOfficialChannels`), and download CTA (Press Kit copy/asset section removed for future redesign).
- **Google AdMob & AdSense Monetization:** Mobile interstitial ads on natural screen transitions (shifting between Vault, Settings, Mood Boards, Home with 30s cooldown) + rewarded ads for bonus drops; web banner ad unit `meme1` (`slot 6291908699`, `ca-pub-2093403233028868`).
- **Pro Tier In-App Purchase:** One-time upgrade (`remove_ads_forever` via `@capgo/native-purchases`) unlocking Zero Ads, Unlimited Vault, and permanent Triple Drop access.
- **Multi-Judge Consensus & SuperAdmin Arbitration:** Three-human majority consensus (`Judges 1–3`) in `/curate` backed by sole advisory AI Judge (`ai-judge` / `user-judge4`), inspectable `/curate/failures` retry modal, and binding SuperAdmin arbitration on splits.
- **5-State Corpus Restructure v2 (Migrations 029–033):** Strictly enforced mutually exclusive lifecycle (`draft`, `archive`, `active`, `conflict`, `excluded`) governed by `functions/_shared/corpus.ts::transitionMeme()` and `functions/_shared/intake.ts::intakeMeme()`, plus Machine 7 R2 ghost-row reconciliation.
- **Admin Control Panel & SQL Runner (`/admin`):** Grouped Collection/Curation/Operations navigation, unified 5-state corpus breakdown cards (`CorpusCategoryCards`), dedicated `[EXCLUDED]` filter tab, R2-to-D1 pagination sync, SQL Playground, Push Notifications, rolling 1,000-meme batch Google Drive intake & AI Curator controls (**currently globally hard-paused via `AUTOMATIONS_GLOBALLY_PAUSED = true`**), and Live Notifications & Automation Logs.
- **Token-Gated Safety Moderation (`/reports`):** Ingestion of user-flagged content (`POST /api/report`) with moderator review, NSFW marking and explicit permanent removal.
- **Multimodal AI Pre-Curator Loop (`/ai-judge`):** Gemini Vision and Python NVIDIA NIM Llama 3.2 11B Vision pipeline categorizing humor mechanisms, topics, and safety.

### Q7: How is it technically built?
- **Mobile Native Wrapper:** Android app built with **Capacitor 8** wrapping a Vite 6 / React 19 SPA, extended with a custom Java native bridge (`MainActivity.java`).
- **Mobile Frontend:** React 19, TypeScript 5.8, Vite 6.2, Tailwind CSS v4 (`@tailwindcss/vite`), `@react-spring/web`, `@use-gesture/react`.
- **Web Platform & Pre-rendering:** React 18, Vite 5, Tailwind CSS v3, React Router DOM v6, static HTML pre-rendering via `vite-plugin-prerender` with deterministic `ReactSSRRenderer` for GitHub Actions CI.
- **Edge Backend:** **Cloudflare Pages Functions** running on V8 isolates with zero cold-start latency (`functions/api/*`, `functions/reports.ts`).
- **Database:** **Cloudflare D1** (serverless SQLite at the edge) with additive repository migrations through `025`; migration `025` is the local durable-intake foundation pending production rollout.
- **Media Storage:** **Cloudflare R2** (S3-compatible object storage with **$0.00 egress fees**).
- **AI Evaluation Pipeline:** Multimodal Gemini Vision (`@google/genai`) on Cloudflare Functions and an offline Python runner executing **NVIDIA NIM Llama 3.2 11B Vision Instruct**.
- **SEO / GEO / AEO:** 4 linked Schema.org JSON-LD entities (`WebSite`, `Organization`, `MobileApplication`, `FAQPage`), `llms.txt` and `llms-full.txt` protocols for frontier AI crawlers, and XML Sitemap.

### Q8: How does its backend work?
The backend is completely serverless. When a client calls `GET /api/random-meme`, a Cloudflare Pages Function queries Cloudflare D1 with an inner join on `meme_curation_final`:
```sql
SELECT m.* FROM memes m
INNER JOIN meme_curation_final f ON m.id = f.meme_id
WHERE m.is_active = 1 AND m.status = 'active' AND f.corpus_status = 'keep'
  AND m.random_key >= ?
ORDER BY m.random_key ASC LIMIT 5;
```
The random endpoint samples from a candidate window and accepts up to 50
recent IDs through `exclude`, preventing short-session repetition. It combines
wrap-around candidates when the window reaches the end, falls back without the
exclusion list only when every eligible meme is excluded, and returns explicit
no-store cache headers. Any meme that is unfinalized, in judging, or excluded
is mathematically impossible to retrieve via `/api/random-meme` or
`/api/daily-meme`. Media assets are served directly from Cloudflare R2 via an
edge CDN URL with global caching and zero egress charges.

### Q9: How does its AI system work?
- **Public Product:** **ZERO AI RECOMMENDATION ALGORITHMS.** Content delivery is randomized serendipity.
- **Internal Backend Pipeline:**
  1. Multimodal Gemini Vision (`gemini-1.5-flash`) powers `/api/ai-judge/classify.ts` for rapid in-dashboard pre-evaluation.
  2. An asynchronous Python pipeline (`categorise.py`) inspects raw memes in R2 using **NVIDIA NIM (Llama 3.2 11B Vision Instruct)**. It performs multimodal OCR, evaluates humor mechanisms (irony, absurdity, relatability), assigns topics and tone, flags NSFW or low-effort content, and outputs structured metadata that populates D1 for human superadmin approval.

### Q10: What makes the application different?
1. **Discrete Consumption vs. Infinite Loop:** One button and one capsule at a time. The deliberate absence of a feed forces focus onto a single punchline and gives users total control over their time.
2. **Neo-Brutalist Arcade Visuals:** Pitch-dark `#131313` background, high-voltage purple (`#9b30ff`), arcade gold (`#f4c300`), hot magenta pink (`#dd0061`), 2-4px solid black borders, and hard geometric offset drop shadows.
3. **Lossless Native Android Integration:** Custom Java bridge to `MediaStore` saving memes directly into `Pictures/Meme Capsule` without browser download prompts or watermarks, plus targeted intent sharing to WhatsApp, Instagram, Telegram, and Discord.
4. **Radical Technical Transparency:** Explains exactly how memes are fetched, curated, and stored directly on the website with zero corporate obfuscation.
5. **Zero-Account Privacy:** No user accounts, passwords, or tracking cookies.

---

## 2. EXECUTIVE SYSTEM SUMMARY: THREE DISTINCT CODEBASES

### 2.1 Collaborative Development & Engineering Division

Meme Capsule is a three-person collaborative project with a clear division of architectural, consumer-facing, and marketing responsibilities:

- **Anmol Verma** (Lead Backend Developer — GitHub: [`editorav010-dev`](https://github.com/editorav010-dev)):
  - Full backend engineering & Cloudflare Pages Functions serverless architecture
  - Backend architecture and systems implementation
  - Core algorithms: randomization, deduplication, 3-tier curation status partitioning, and edge ranking
  - Application logic, workflows, multi-judge consensus, and SuperAdmin arbitration systems
  - AI tools implementation: Gemini Vision pipeline and NVIDIA NIM Llama 3.2 Vision pre-curation runner
  - Security, privacy architecture, token-gated auth, and SHA-256 session management
  - Admin, SuperAdmin, and all internal backend workbenches (/admin, /curate, /categorise, /reports, /ai-judge)
  - The underlying technical and mathematical logic behind the Meme Capsule delivery engine

- **Pratham Pandey** (Lead Frontend Developer & Original Ideator — GitHub: [`bbethical010-glitch`](https://github.com/bbethical010-glitch)):
  - **Original concept, initial vision, and founding idea behind Meme Capsule**
  - Frontend landing pages and promotional web platform (memecapsule.wtf)
  - Public Android mobile application development (`com.meme.capsule` via Capacitor 8, React 19, Tailwind CSS v4)
  - App theme, typography, visual identity, and implementing new UI/UX elements across consumer-facing surfaces
  - Client-side API call integrations and frontend request handling
  - Java Android bridge (`MainActivity.java`) and Android MediaStore integrations
  - Consumer-facing frontend engineering, animations, and client build setup

- **Faraz Ahmed** (Social Media & Marketing Lead):
  - Management of all official Meme Capsule social media handles
  - Content planning, niche analysis, and editorial quality control of all social content
  - Scripting, brand voice, and campaign copywriting
  - Marketing strategy, audience growth, and platform-specific distribution
  - **Official Handles Managed:**
    - Instagram: https://www.instagram.com/capsule.meme/
    - X: https://x.com/memecapsule_
    - Threads: https://www.threads.com/@capsule.meme

**Official App Email (User Support & Marketing):** `support@memecapsule.wtf`  
*(This is the app's public-facing contact email — not a personal developer address.)*

### 2.2 The Three Decoupled Codebases

The Meme Capsule engineering ecosystem is organized into **three distinct, decoupled codebases**:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                                  MEME CAPSULE ECOSYSTEM                                │
│                               One Tap. One Meme. Zero Fluff.                           │
└───────────────────────────────────────────┬────────────────────────────────────────────┘
                                            │
        ┌───────────────────────────────────┼───────────────────────────────────┐
        ▼                                   ▼                                   ▼
┌───────────────────────────────┐ ┌───────────────────────────────┐ ┌───────────────────────────────┐
│  1. PUBLIC MOBILE APP (APK)   │ │ 2. PROMO & PRESS WEB PLATFORM │ │ 3. SERVERLESS EDGE & BACKEND  │
│  Package: com.meme.capsule    │ │ Domain: memecapsule.wtf       │ │ Domain: meme-capsule-eww.     │
│  Tech: Capacitor 8, React 19, │ │ Tech: React 18, Vite 5,       │ │         pages.dev             │
│        Tailwind CSS v4, Java  │ │        Tailwind v3, SSR-Prerender│ Tech: Cloudflare Pages, D1 SQL,│
│  Target: Android Google Play  │ │ Target: Desktop/Mobile Web    │ │        R2 CDN, React 19 Tools │
│  Version: v2.7 (code 18)      │ │ Focus: Conversion & Brand     │ │ Target: Curators, Admins, API │
└───────────────────────────────┘ └───────────────────────────────┘ └───────────────────────────────┘
```

1. **Public Android Mobile Application (`com.meme.capsule`):**
   - Companion repository containing the mobile client.
   - Built with Capacitor 8, React 19, Vite 6, Tailwind CSS v4, and custom Java bridges (`MainActivity.java`).
   - Focus: 4-card 3D perspective spring stack, 7-meme FIFO prefetch buffer, instant-touch overlay buttons, Neo-Brutalist Share Sheet with 6 animated social SVGs, MediaStore native downloads, local Meme Vault, Mood Boards, AdMob, and Google Play In-App Purchases.
2. **Promotional, Press & Web Platform (`memecapsule.wtf`):**
   - Multi-page web repository deployed on GitHub Pages with custom domain DNS routing.
   - Built with React 18, Vite 5, Tailwind CSS v3, and static HTML prerendering via `vite-plugin-prerender`.
   - Focus: Live interactive drop preview simulator (upfront 10-meme FIFO prefetch buffer + lockout bumper), 3D phone mockups with authentic WebP screenshots and lightbox zoom, Kage-inspired atmospheric UI, Section 04.5 Under the Hood, `/about` brand overview & official channels, accordion FAQ, Resend edge contact form, and Google AdSense monetization (`meme1`).
3. **Serverless Edge Backend, Database & Internal Workbenches (This Repository):**
   - Deployed on Cloudflare Pages (`https://meme-capsule-eww.pages.dev`).
   - Built with Cloudflare Pages Functions, Cloudflare D1 (SQLite), Cloudflare R2 (media bucket), and internal React 19 Neo-Brutalist workbenches.
   - Focus: High-throughput edge APIs (`/api/random-meme`, `/api/daily-meme`), 3-tier status partitioning (Migration 012), multi-judge consensus curation (`/curate`), SuperAdmin arbitration, admin database synchronization and SQL runner (`/admin`), token-gated content moderation (`/reports`), and multimodal AI pre-judging (`/ai-judge`).

---

## 3. PART A: PUBLIC MOBILE APPLICATION (`com.meme.capsule`)

### 3.1 Product Identity, Philosophy & Vision
The mobile app rejects infinite feed algorithms. It is designed as an **Arcade Vending Machine for Internet Humor**:
- **One Interaction:** Tapping `HIT ME` dispenses one curated meme.
- **Finite Gratification:** Enjoy a discrete laugh, react, share, and exit.
- **Anti-Algorithm:** Random serendipity replaces recommendation algorithms.
- **Privacy by Default:** Zero tracking, zero profiles, zero mandatory accounts.

### 3.2 Target Users, Personas & Core Scenarios
1. **The Group Chat Instigator (18–28 yrs):** Needs fresh meme ammunition for WhatsApp, Telegram, Discord, or Instagram group chats. Uses instant-touch buttons, auto-attached Play Store share links, and native targeted social sharing.
2. **The Micro-Breaker (18–35 yrs):** Takes a 30-second break between tasks. Opens Meme Capsule, pops 3 capsules, laughs, and locks the phone.
3. **The Meme Collector:** Organizes top gems into themed Mood Boards ("Tech Pain", "Workplace Chaos") for quick situational replies.

### 3.3 Complete End-User Feature Inventory (v2.7 / VersionCode 18)

| Feature Category | Feature | Implementation Component | Technical Description & Behavior |
| :--- | :--- | :--- | :--- |
| **Core Dispenser** | **Hero Landing (`HIT ME`)** | `src/App.tsx` | Dominant Neo-Brutalist `HIT ME` button with pulsing glow aura, compact secondary actions (`BONUS DROP` & `TRIPLE DROP`), and header Streak & Settings shortcut badges. |
| **Feed Pipeline** | **7-Meme FIFO Prefetch Buffer** | `src/App.tsx` | Maintains an in-memory queue of 7 preloaded memes (`PIPELINE_TARGET_SIZE = 7`) for instant card swiping with zero delay. |
| **Feed Sourcing** | **Hybrid D1/R2 + SFW Reddit** | `src/App.tsx` | Fetches curated memes from Cloudflare D1/R2 (`/api/random-meme`) and alternates every 3rd fetch (`totalMemesViewed % 3 === 0`) with Reddit (`meme-api.com/gimme`), strictly dropping NSFW and spoilers. |
| **Card Deck** | **4-Card 3D Perspective Stack** | `src/components/MemeStack.tsx` & `MemeCard.tsx` | Spring-physics 4-card stack powered by `@react-spring/web` and `@use-gesture/react`. Supports Swipe Right (`keep`), Swipe Left (`skip`), Swipe Up (`save`), Double-Tap (`DANK!` shake), and Long-Press (600ms gallery download). |
| **Card Overlay** | **Instant-Touch Overlay Buttons** | `src/components/MemeCard.tsx` | Top-right `38px × 38px` Download & Share buttons executing on `onPointerDown`/`onTouchStart` with debounce timestamp guard and `pointer-events-none` on SVG icons; bottom-right `34px × 34px` Report button. |
| **Card Actions** | **4-Button Neo-Brutalist CTA Bar** | `src/App.tsx` | Main action bar below card: **LIKE**, **VAULT**, **PIN**, and **SHARE**. |
| **Viral Sharing** | **Neo-Brutalist Share Bottom Sheet** | `src/ShareModal.tsx` & `MainActivity.java` | Custom bottom sheet with live thumbnail preview (`PAYLOAD ATTACHED`), **Auto-Attached Promotional Message** with Google Play link, **6 Animated Social Media SVG Logos**, **`QUICKSHARE`**, **`MORE OPTIONS`** (#FF8C00 native chooser), and **`COPY TO CLIPBOARD`**. |
| **Native Storage** | **Scoped MediaStore Image Saving** | `MainActivity.java` | Streams media directly to `Pictures/Meme Capsule` via Android 10+ `MediaStore.Images.Media` (`IS_PENDING` atomic write, zero runtime permissions). |
| **Targeted Sharing** | **Direct Social Intent Bridge** | `MainActivity.java` | `shareImageToApp()` targets specific package names (WhatsApp, Instagram, Facebook, X, Telegram, Discord) with automatic fallback to `Intent.createChooser`. |
| **Collections** | **Meme Vault (Favorites)** | `src/App.tsx` | Searchable local gallery of saved memes with viewed/fetched/liked counters. Free tier limit: 20 memes (`FREE_VAULT_LIMIT = 20`); Pro tier: unlimited. |
| **Themed Binders** | **Mood Boards ("Pinned Energy")** | `src/App.tsx`, `CreateBoardModal.tsx`, `UnpinModal.tsx` | Custom color-coded mood boards (`primary`, `secondary`, `tertiary`) with synchronized `meme_pinboard` + `meme_favorites` storage for reliable thumbnail rendering. |
| **Settings & Privacy** | **Settings & Legal Page** | `src/App.tsx` (`activeTab === 'settings'`) | 4th bottom navigation tab & header gear shortcut consolidating **Direct Privacy Policy Link (`https://memecapsule.wtf/privacy`)**, **Website CTA Button (`https://memecapsule.wtf`)**, **Official Support Email (`support@memecapsule.wtf`)** (creator name and social handles removed from UI), **Verified 18+ Age Badge**, **Play Store Rating Trigger**, **Local Device Footprint KPIs**, **Clear Past Viewing History & Stats**, **Empty Vault & Mood Boards**, **Unblock Reported Memes**, **Delete All App History & Data** (2-step confirmation), **Capsule Feed Toggles**, **Store & Theme Equipper**, and **Replay Gesture Tour**. |
| **Age Verification** | **First-Launch Date of Birth Gate (18+)** | `src/components/DateOfBirthModal.tsx` | Non-bypassable mandatory modal (`z-[2000]`) presented immediately **after the Onboarding Guide** on first app launch before entering the deck. DD/MM/YYYY numeric inputs + native DatePicker, strict 18+ age validation, locked to `localStorage('meme_capsule_user_dob')`. |
| **Play Store Rating** | **In-App Rating & Review Engine** | `src/components/RatingModal.tsx` & `src/App.tsx` | Neo-Brutalist 5-star reaction popup (`GOD-TIER DANKNESS!`, `CERTIFIED BANGERS!`) triggered after viewed meme intervals. Redirects to Google Play Store listing (`market://details?id=com.meme.capsule` / `openPlayStoreListing`), provides **24-hour snooze deferral**, and permanently suppresses once submitted. |
| **Safety & UGC** | **Content Reporting & Blocklist** | `src/ReportModal.tsx` & `src/App.tsx` | Store-compliant reporting modal (`POST /api/report`). Reported memes are written to `localStorage('reported_memes')` and permanently filtered out of rotation. |
| **Monetization & Store** | **In-App Capsule Store & AdMob** | `src/components/store/`, `billing.ts`, `entitlements.ts` | Clash of Clans horizontal snap-scrolling store (`snap-x snap-mandatory`), sticky category tabs, 11 single unlocks + 5 bundles, live dynamic savings badges, 8s theme preview, celebratory slam animation, and **QA Testing Mode** (fallback reference pricing, simulated test purchase, and 1-tap entitlement reset). Non-intrusive AdMob interstitial shown on screen shifts between Vault, Settings, Mood Boards, and Home with a 30s frequency cooldown (zero ad interruptions during meme scrolling; suppressed permanently if `hasAdsRemoved()`). |

### 3.4 Card Deck, Gestures & Instant-Touch Overlay Architecture
The card deck is orchestrated by `MemeStack.tsx` using `@react-spring/web` and `@use-gesture/react`:
- **3D Perspective Deck:** Renders up to 4 stacked cards with dynamic scale, z-index, and perspective offsets.
- **Swipe Gestures:**
  - *Swipe Right:* Casts a `keep` vote and triggers the next card.
  - *Swipe Left:* Casts a `skip` vote.
  - *Swipe Up:* Saves the meme directly to the user's Meme Vault.
- **Double-Tap Reaction:** Double-tapping anywhere on the active card triggers a haptic recoil shake (`.animate-shake`) and stamps a visual reaction tag (`DANK!`, `CRINGE!`, `SO REAL`).
- **600ms Long-Press:** Holding down on the card executes a direct gallery download via the native Java bridge.
- **Instant-Touch Overlay Buttons (`MemeCard.tsx`):**
  - Because `MemeStack` attaches gesture handlers to the card with `touch-action: none`, standard click events can be swallowed during drag initiation.
  - The top-right `38px × 38px` Download & Share buttons and the bottom-right `34px × 34px` Report button execute on `onPointerDown` / `onTouchStart` with a `useRef` timestamp guard (250ms debounce) and `pointer-events-none` on inner SVG icons so touches register on the very first contact.

### 3.4.1 Zero-Repetition Feed & Persistent Cross-Session Deduplication Engine (`src/App.tsx`)
To permanently eliminate meme repetition across the ~700–800 active curated catalog without degrading swipe responsiveness:
1. **Dual Persistent Cross-Session Seen Registries (`SEEN_MEMES_STORAGE_KEY` & `SEEN_MEME_IDS_STORAGE_KEY`):**
   - Tracks seen meme image URLs in `localStorage` under `meme_capsule_seen_urls_v2` (with automatic backward compatibility migration from legacy `v1`).
   - Tracks seen database UUIDs in `localStorage` under `meme_capsule_seen_ids_v2`.
   - **Zero Premature Eviction**: No arbitrary size capping or halfway eviction (previous 650 cap removed). All viewed memes are retained across cold restarts, app updates, and background kills to mathematically guarantee 0% repetition until the user consumes 100% of the active catalog.
   - Fully purged only when users deliberately trigger "Clear Past Viewing History & Stats" or "Delete All App History & Data" from the Settings tab.
2. **Dynamic Server Exclusion Window (`getExcludeIdsForServer`):**
   - Passes the last 50 seen database UUIDs (`?exclude=...`) to Cloudflare Pages `/api/random-meme`, allowing SQL-level exclusion (`m.id NOT IN (...)`) on the edge server.
   - Dynamically appends any duplicate candidate IDs rejected during the active retry cycle so subsequent retries steer the database away from already-seen records.
3. **Dual In-Flight Concurrency Locks (`inFlightUrlsRef` & `inFlightIdsRef`):**
   - Pre-allocates in-flight lock sets for both URLs and UUIDs during the parallel 3-stream prefetch waves so concurrent background workers never fetch or preload duplicate cards.
4. **Adaptive Retry Loop (`maxRetries = 35`) with Cycle Reset**:
   - `fetchValidMeme()` validates each candidate against: (a) blocked/reported list, (b) active card, (c) live FIFO queue, (d) in-flight parallel fetches, and (e) persistent seen history by both image URL and unique database `id`.
   - Expanded retry budget (up to 35 attempts) guarantees fresh memes even when >80% of the active catalog has been consumed.
   - **Continuous Swiping & Catalog Exhaustion Fallback**: If a user consumes 100% of all active memes in the D1 database, the engine resets the seen history for Cycle 2, ensuring swiping is never blocked and the capsule is never depleted.
5. **Hybrid Reddit Auxiliary Stream Integration (`pref_reddit_stream` enabled by default):**
   - Enabled by default (`pref_reddit_stream !== 'false'`), interleaving fresh SFW Reddit drops every 3rd card alongside the curated D1 vault while allowing users to toggle to curated-only mode anytime in Settings.
6. **Edge Cache-Busting Nonces (`fetchBackendMemePayload`):**
   - Appends timestamps (`_ts`) and cryptographic random nonces (`_nonce`) to bypass Android OkHttp and Cloudflare edge caches.

### 3.4.2 Reddit Attribution & On-Demand Info Pop-up Modal (`src/RedditInfoModal.tsx`, `MemeCard.tsx`)
To keep meme artwork completely clean and unobstructed while preserving full attribution and community context:
1. **Uncluttered Meme Card Surface:** Removed burned-in bottom text overlay (`title`, `author`, `subreddit`) from the active card deck.
2. **Interactive Reddit Tag Badge (`MemeCard.tsx`):**
   - When viewing Reddit stream drops, a cyber-yellow neo-brutalist badge (`[ REDDIT ℹ ]`) is rendered in the bottom right corner.
   - Equipped with instant single-tap gesture recognition (`createTapProps`) and debounced touch handler, with drag-cancellation guard in `MemeStack` so tapping never triggers accidental card swiping.
3. **Neo-Brutalist Reddit Info Pop-up (`RedditInfoModal.tsx`):**
   - Tapping the Reddit tag launches an accessible modal displaying:
     - Framed thumbnail preview of the drop.
     - Unabridged original post title with dynamic line wrapping.
     - Origin community subreddit (`r/{subreddit}`).
     - Author attribution (`u/{author}`).
     - Upvote counter / community reception (`▲ {likes}`).
     - Source tag (`REDDIT AUXILIARY RELAY`).
     - "OPEN ON REDDIT" direct external link and prominent "CLOSE" CTA.
   - Also integrated directly into the Favorites list so users can inspect Reddit drop intel from their saved vault.
4. **Streamlined Vault Save Feedback:** Removed the numeric storage count (`(X/100)`) from the toast notification when saving memes to the vault, cleanly presenting `SECURED IN VAULT!`.

### 3.5 Neo-Brutalist Viral Share Bottom Sheet & Social Dispatch System
When the user taps Share (from the card overlay, bottom CTA bar, Meme Vault, or Mood Boards), the app opens `ShareModal.tsx`:
1. **Payload & Promotional Message Preview:**
   - Displays a live meme thumbnail, `1 Image + Invite Link` tag, `HD` stamp, and a dedicated preview box showing the exact message and Play Store link:
     ```text
     💊 Caught this wild drop on MEME CAPSULE! 🔥
     "<Meme Title>"

     📲 Download Meme Capsule on Google Play:
     https://play.google.com/store/apps/details?id=com.meme.capsule
     ```
2. **6 Animated Social Media Dispatch Buttons (`QUICK DISPATCH`):**
   - **WhatsApp** (`com.whatsapp`) — Animated ringing/pulsing SVG logo (`mc-anim-whatsapp`).
   - **Instagram** (`com.instagram.android`) — Animated rotating/glowing camera SVG logo (`mc-anim-insta`).
   - **Facebook** (`com.facebook.katana`) — Animated floating emblem SVG logo (`mc-anim-fb`).
   - **X (Twitter)** (`com.twitter.android`) — Animated kinetic slash SVG logo (`mc-anim-x`).
   - **Telegram** (`org.telegram.messenger`) — Animated soaring paper-plane SVG logo (`mc-anim-tg`).
   - **Discord** (`com.discord`) — Animated wobbling Clyde controller SVG logo (`mc-anim-discord`).
3. **QuickShare & More Options (`MORE OPTIONS`):**
   - Features a prominent `#FF8C00` tangerine button with an animated dots icon that immediately opens the native Android system share sheet (`Intent.createChooser`).
4. **Copy to Clipboard:**
   - Copies the promotional text, Play Store link, and image URL to the clipboard with tactile visual confirmation (`COPIED TO CLIPBOARD! ⚡`).

### 3.6 Native Android Bridge & Scoped MediaStore Storage (`MainActivity.java`)
Registered on the Android WebView as `window.MemeCapsuleAndroid`:
- **`downloadImage(String url, String fileName)`**:
  - Streams the image on a background thread into `Pictures/Meme Capsule` via Android 10+ `MediaStore.Images.Media` (`IS_PENDING` atomic write), eliminating the need for legacy storage permissions on modern Android devices.
- **`shareImage(String url, String fileName, String title)`**:
  - Formats `title` using `buildShareMessage(title)` so the Play Store link is always included, caches the image in `getCacheDir()/shared_images/` via `FileProvider`, and opens the native share chooser.
- **`shareImageToApp(String url, String fileName, String shareText, String targetPackage)`**:
  - Downloads the meme image into `FileProvider` cache (`content://com.meme.capsule.fileprovider/...`), attaches both `Intent.EXTRA_STREAM` (image URI + `ClipData`) and `Intent.EXTRA_TEXT` (promotional message + Play Store link).
  - Attempts to launch the target app directly via `targetedIntent.setPackage(targetPackage)`. If the target app is not installed on the device, it seamlessly falls back to `Intent.createChooser` so sharing never fails.
  - Supported package queries are declared in `AndroidManifest.xml` (`<queries>` for WhatsApp, Instagram, Facebook, Twitter, Telegram, Discord).

### 3.7 Meme Vault, Mood Boards ("Pinned Energy") & Offline Collections
- **Meme Vault:** Persistent offline favorites list stored in `localStorage('meme_favorites')` with instant client-side search. Free tier users can save up to 20 memes (`FREE_VAULT_LIMIT = 20`); Pro users have unlimited storage.
- **Mood Boards ("Pinned Energy"):** Color-coded thematic binders (`primary`, `secondary`, `tertiary`) created via `CreateBoardModal.tsx`.
- **Pinboard Synchronization:** When a meme is pinned to a board, the system synchronizes both `meme_pinboard` and `meme_favorites` records to guarantee that pinned meme thumbnails always render reliably even if the meme was not previously saved to the main vault.

- **Gallery-Style Preview Bottom Sheet (`VaultPreviewSheet.tsx`):**
  - **Docking Physics & Peeking Scrim:** Anchored flush at bottom (`bottom: 0`, `paddingBottom: max(env(safe-area-inset-bottom, 0px), 12px)`) with an explicit top anchor (`top: max(calc(env(safe-area-inset-top, 0px) + 90px), 104px)`) and inner sheet `height: 100%`, completely eliminating stage collapse and guaranteeing a huge ~485px uncollapsible stage for Section B while leaving the top ~12% (~104px) of the Meme Vault screen visible behind a dimmed/blurred scrim (`bg-black/70 backdrop-blur-[4px]`).
  - **Header Row (Section A):** Neo-Brutalist counter box `[active / total]`, Reddit info CTA (orange) or Curated report CTA (red), and pink close button `×`.
  - **Main Meme Preview Stage (Section B):** Zero-text stage where the meme is the hero (no title, author, or subreddit clutter). The purple border frame (`border-[3px] border-[#9b30ff] shadow-[4px_4px_0px_#f4c300]`) tightly hugs the meme's natural aspect ratio, completely eliminating pillarboxes and letterboxes.
  - **3-Slot Virtualized Sliding Carousel:** Native smartphone gallery horizontal swiping (`[prev, current, next]`) with 1:1 finger tracking, 0.28x boundary rubber-banding, velocity commit (`|vx| > 0.4px/ms`), and strict gesture axis-locking between horizontal swipe and vertical sheet dismissal.
  - **4-Button Neo-Brutalist CTA Row (Section C):** 100% Home Feed parity featuring `LIKE` (#FF2A85), `REMOVE` (#A855F7), `PIN` (#FACC15), and `MORE` (#00E5FF) with upward popover (`SHARE`, `DOWNLOAD`, `REPORT`), tactile press physics, and the full 3-layer ink-burst (`.ink-ripple`, 6-tick radial SVG burst, and icon bounce).
  - **Horizontal Thumbnail Filmstrip (Section D):** Auto-centering horizontal thumbnail tray with active 54px yellow-bordered thumbnail and indicator bar, inactive 48px thumbnails, and bottom gesture bar.
  - **Sub-Modal Stacking:** Root modals (`BoardPicker`, `RedditInfoModal`, `ReportModal`) elevated to `z-[1070]` so they seamlessly display on top of the preview sheet without collisions.

### 3.8 Mobile Monetization (AdMob + Google Play In-App Purchases & Neo-Brutalist Store)
- **Google AdMob:**
  - Non-intrusive full-screen interstitial ad displayed when shifting between different app screens (Vault, Settings, Mood Boards, and Home) with a 30-second cooldown via `@capacitor-community/admob` (purged from middle-of-meme scrolling for uninterrupted viewing flow). Suppressed permanently if `hasAdsRemoved()` or during active ad-free reward windows.
  - Rewarded ads allow users to unlock optional bonus drops or temporary +1 session Mood Board slots. Rewarded ads remain fully optional even for users who purchased No Ads.
- **Neo-Brutalist In-App Capsule Store (`src/components/store/`):**
  - Full-screen game-style overlay opened via `openStore({ focus?: ProductId })`.
  - **Streamlined 3-Pack Neo-Brutalist Vertical Layout (`StoreScreen.tsx`):**
    - Streamlined store presentation replacing earlier multi-category horizontal carousels with a high-conversion, compact vertical deck. Eliminates excessive negative space by employing full-width (`w-full`), compact cards (~150px height) styled with bold borders and Neo-Brutalist drop shadows.
    - Offers exactly 3 focused packs:
      1. **COMBO PACK (`meme_capsule_pro` - ₹199):** Flagship value bundle granting both No Ads and Unlimited Mood Boards. Highlights "BEST VALUE" and "SAVE 20%" badges with gold drop shadow styling.
      2. **REMOVE ADS (`remove_ads_forever` - ₹199):** Permanent pass stripping all screen-transition interstitials across Vault, Settings, and Boards.
      3. **UNLIMITED MOOD BOARDS (`unlimited_mood_boards` - ₹49):** Permanent creator pass removing the 3-board limit.
  - **Production Google Play Billing Mode:**
    - Live purchase flows route exclusively through `@capgo/native-purchases` Google Play Billing sheet.
    - All testing toggles and simulated unlock strips are purged from the production Store UI.
    - Reference pricing fallback (`FALLBACK_PRODUCTS` in `billing.ts`): ensures prices are always formatted and displayed (`₹199`, `₹49`, etc.) while mapping live Play Console products to enforce the app's official catalog pricing.
    - Rewarded ad fallback in `App.tsx`: ensures testing the free Mood Board +1 session slot works reliably even if native AdMob test video fill is unavailable.
  - **Catalog (`src/monetization/catalog.ts`):** Single source of truth containing the 3 active store packs: `remove_ads_forever` (REMOVE ADS - ₹199), `unlimited_mood_boards` (UNLIMITED MOOD BOARDS - ₹49), and `meme_capsule_pro` (COMBO PACK - ₹199), preserving underlying type safety for legacy/future expansion.
  - **Billing Engine (`@capgo/native-purchases` v8.8.1):**
    - Displays live formatted prices from Google Play (`priceString`) with catalog reference fallback (`FALLBACK_PRODUCTS`) on test builds.
    - Live savings badge computed dynamically: `1 - (bundlePrice / sum(componentPrices))`. Hidden if any component price is missing.
    - Automatic purchase acknowledgement for all one-time non-consumable products to prevent Google Play 3-day refunds.
    - Silent cancellation handling (zero intrusive error toasts on cancel).
    - Pending payment tracking (UPI/cash delays show `PAYMENT PENDING` and reconcile on app resume / foreground).
    - `restorePurchases()` re-queries Google Play INAPP purchases directly with `PURCHASES RESTORED` or `NOTHING TO RESTORE` toasts.
  - **Entitlements System (`src/monetization/entitlements.ts`):**
    - Single source of truth: `useEntitlements()` hook backed by `EntitlementsContext` and cached in `localStorage`.
    - Union-based grants model: owning a bundle automatically expands to grant all component product IDs and entitlement keys.
    - Direct grant/revoke/reset helpers: `grantProductDirectly`, `revokeProductDirectly`, `resetAllEntitlements` for seamless QA toggling.
    - Offline resilience: persists last verified ownership snapshot; only revokes if an online Play query confirms refund/revocation.
    - Auto-reverts equipped cosmetics (themes, FX) to classic defaults if access is revoked.
  - **Interactive Features:**
    - 8-second temporary theme preview with countdown banner and auto-revert.
    - Neo-Brutalist celebratory slam animation (`PurchaseCelebration.tsx`) on purchase confirmation.
    - Honest bundle partial ownership warnings: "YOU ALREADY OWN N OF M ITEMS".
    - 4 selectable Arcade FX styles: Classic, Retro Slam, Neon Glitch, Cassette Pop.

### 3.9 App Experience, Segmented Settings & Landing Page Architecture
- **Restructured 3-Tab Settings Panel (`App.tsx`):**
  - Replaces the previous 1500px vertical scroll container with a 3-tab segmented control (`[⚡ EXPERIENCE]`, `[👑 MEMBERSHIP]`, `[🛡️ PRIVACY & DATA]`) to eliminate clutter and provide instant navigation without scrolling.
  - **Experience Tab:** Hybrid Reddit relay stream toggle, 7-meme turbo prefetch buffer toggle, card recoil & shake toggle, 4 arcade FX pills, and app color themes (`ThemePicker`).
  - **Membership Tab:** Capsule Store hero CTA, Restore Purchases button, Google Play rating modal trigger, gesture tour replay, and live entitlement status.
  - **Privacy & Data Tab:** Local device footprint counters, granular erasure (Clear Viewing History, Empty Vault & Mood Boards, Unblock Reported Memes, Master Wipe), Age Verification (DOB) locked badge, official Privacy Policy & Terms link, and build version.
- **Landing Page Header & Dynamic Dismissal:**
  - Displays a dedicated Neo-Brutalist top header on the initial landing screen (`activeTab === 'home' && screen === 'waiting'`) featuring Settings quick-access, centered branding, and Store CTA.
  - Automatically unmounts and disappears the moment the user taps "HIT ME", giving the 4-card perspective deck 100% full-screen immersive view.
  - Temporary category filters removed from the landing page pending backend category endpoint rollout.

### 3.10 Mobile Safety, Age Verification (DOB) & Content Reporting
- **First-Launch Date of Birth (DOB) Verification Modal (`DateOfBirthModal.tsx`):**
  - Integrated into the app flow and presented immediately **after the Onboarding Guide** on first download/install before entering the main card deck.
  - Mandatory full-screen modal (`z-[2000]`) non-bypassable: cannot be closed, skipped, or dismissed via backdrop click, Escape key, or Android hardware back navigation.
  - Auto-advancing Neo-Brutalist DD / MM / YYYY numerical inputs with numeric keypad, coupled with an optional native Android DatePicker calendar dialog.
  - Strict 18+ age validation: users under 18 years of age are blocked from entering.
  - Single-entry locked: once submitted, the DOB is saved to `localStorage('meme_capsule_user_dob')` alongside `meme_capsule_dob_confirmed_at` and can never be re-input or edited.
  - Displayed as a verified, locked badge in App Settings under "PRIVACY, LEGAL & ABOUT".
  - Canonical initial onboarding sequence: `Privacy Policy Consent -> Onboarding Guide -> Date of Birth Modal (18+) -> Main Home Deck`.
- **Reporting Modal (Phase 5, local)** offers offensive author, hate speech or harassment, NSFW, violent or dangerous content and other violations. The feed hides matching URLs and stable IDs immediately, including legacy URL blocks. Reporting removes the matching favorite. Unblocking only affects local visibility.
- **Delivery** uses the installation hash and up to 20 pending reports in local storage. The foreground app retries temporary errors up to eight total attempts within 24 hours and honors Retry-After. A positive server receipt confirms delivery. Duplicates are shown separately. Privacy settings can cancel outstanding retries. Clearing all app data also removes the queue. Expired comments are discarded on the next run if the app was closed.

### 3.11 Google Play Store In-App Rating & Review Engine (`RatingModal.tsx`)
To drive organic Google Play Store reviews while honoring the app's Neo-Brutalist design language and respectful UX philosophy:
- **Eligibility & Periodic Trigger Logic (`checkRatingPromptEligibility` in `src/App.tsx`):**
  - Evaluated on card deck transitions (`totalMemesViewed`).
  - **Suppression Gates:** Suppressed permanently if feedback was already registered (`localStorage('meme_capsule_rating_completed') === 'true'`).
  - **Active Session Safety:** Never opens while other modals are active (Onboarding, DOB gate, Report modal, Unpin dialog, Mood board composer, Store overlay, or active Rewarded Ad).
  - **Snooze Check:** Suppressed if the user deferred within the past 24 hours (`localStorage('meme_capsule_rating_deferred_until') > Date.now()`).
  - Triggers after an initial viewing threshold (e.g. 15 memes) and periodically re-checks at spaced intervals.
- **Neo-Brutalist Visual Design:**
  - Strict palette adherence: background `#1c1b1b` / `#131313`, gold border `#f4c300`, solid offset shadow (`shadow-[8px_8px_0px_0px_#f4c300]`), zero border radius, Anton & Oswald typography.
  - Interactive 5-star reaction selector with dynamic feedback badges:
    - 5 Stars: `GOD-TIER DANKNESS! 🔥` (`#FACC15`)
    - 4 Stars: `CERTIFIED BANGERS! ⚡` (`#00E5FF`)
    - 3 Stars: `SOLID CHUCKLES 👌` (`#34C759`)
    - 2 Stars: `NEEDS MORE SPICE 🫠` (`#FF9800`)
    - 1 Star: `MID CORP SLOP 💀` (`#FF3B30`)
- **Direct Play Store Dispatch (`redirectToPlayStore`):**
  - First attempts to call the native Java bridge: `window.MemeCapsuleAndroid.openPlayStoreListing()`.
  - Automatically falls back to opening `https://play.google.com/store/apps/details?id=com.meme.capsule` via `window.open` with `noopener,noreferrer`.
- **24-Hour Snooze Deferral:**
  - Clicking `[X]` or `SNOOZE 24H (REMIND ME LATER)` invokes `handleDeferRating()`, setting `meme_capsule_rating_deferred_until = Date.now() + 86400000` and displaying a Neo-Brutalist confirmation toast (`RATING SNOOZED FOR 24 HOURS ⏰`).
- **Permanent Dismissal:**
  - Once the user rates the app or registers feedback, `meme_capsule_rating_completed` is set to `'true'` in `localStorage`. The rating prompt will NEVER display automatically again.
- **On-Demand Settings Action:**
  - Users can manually access the rating modal at any time via the "RATE ON PLAY STORE" button on the Settings screen.

### 3.11.1 Force Update & Remote Version Gate (`ForceUpdateModal.tsx` & `src/services/appUpdate.ts`)
- **Native Version Bridge (`MainActivity.java`):** `MemeCapsuleDownloads` exposes `getVersionCode()` (`BuildConfig.VERSION_CODE`) and `getVersionName()` (`BuildConfig.VERSION_NAME`) to `window.MemeCapsuleAndroid`.
- **Remote Check (`src/services/appUpdate.ts`):** Queries `GET https://meme-capsule-eww.pages.dev/api/app-config` on app mount and foreground resume (`visibilitychange` / `focus`, throttled to 30s unless currently forced), with `CapacitorHttp.get` native fallback. Fails open (`null`) when offline or on web preview without the native bridge so users are never locked out by network failures.
- **Update Evaluation (`evaluateAndroidUpdate`):**
  - **Force (`mode: 'force'`):** Triggered when `installedVersionCode < minVersionCode` OR (`forceUpdate === true && installedVersionCode < latestVersionCode`). Renders a full-screen non-dismissible `ForceUpdateModal` (`z-[2000]`), traps `Escape`, suppresses `RatingModal`, and prevents dismissal via Android hardware Back (`__memeCapsuleHandleBack` returns `false` to let system exit/minimize without dismissing the gate).
  - **Optional (`mode: 'optional'`):** Triggered when `installedVersionCode >= minVersionCode` and `< latestVersionCode` with `forceUpdate: false`. Renders a dismissible prompt (`[X]`, `MAYBE LATER`, hardware Back).
  - **Store Dispatch:** Tapping `UPDATE ON GOOGLE PLAY` calls `openPlayStoreListing()` (`market://details?id=com.meme.capsule` with Play Store HTTPS fallback) or opens a sanitized custom HTTPS/market `storeUrl`.

### 3.11.2 Continuous 10-Meme Sliding-Window Prefetch Buffer (`src/utils/prefetchPolicy.ts` & `src/App.tsx`)
- Replaced the legacy 60%-consumption refill threshold (`FIFO_REFILL_TRIGGER_SIZE = 4`) and blocking `Promise.allSettled` wave runner with a continuous sliding-window refill engine capped strictly at `PIPELINE_TARGET_SIZE = STACK_BATCH_SIZE = 10` ready unseen memes ahead of the active card.
- Every single consumed meme (`10 -> 9`) immediately triggers 1 replacement fetch (`queueLength + activeWorkers <= 10`). Fast scrolling scales smoothly up to `MAX_PREFETCH_CONCURRENCY = 4` independent workers with zero wave barrier (as soon as any worker finishes, it immediately updates `memeQueueRef.current` synchronously and tops up the next slot).
- Includes a `MAX_CONSECUTIVE_PREFETCH_FAILURES = 4` circuit breaker (reset on user swipe or foreground return) and skips burning duplicates / overflow candidates in `seenMemeUrlsRef`. Settings label updated to `10-MEME ROLLING PREFETCH BUFFER`. Unit tested in `tests/prefetchPolicy.test.ts`.

### 3.12 Critical Engineering Guardrails & Styling Gotchas (Tailwind v4)
1. **Tailwind CSS v4 `@theme` Spacing Token Gotcha (`src/index.css`):**
   - `src/index.css` defines custom spacing tokens (`--spacing-xs: 8px`, `--spacing-sm: 16px`, `--spacing-md: 24px`, `--spacing-lg: 40px`, `--spacing-xl: 64px`).
   - In Tailwind CSS v4, utility classes like `max-w-md` or `max-w-sm` resolve to `var(--spacing-md)` (`24px`) and `var(--spacing-sm)` (`16px`).
   - **MANDATORY RULE:** Always use explicit pixel values (e.g., `max-w-[460px]`, `max-w-[500px]`, or inline `style={{ width: '100%', maxWidth: '460px' }}`) for modal and container widths rather than `max-w-md` or `max-w-sm`.
2. **Touch Events in Draggable Cards:** Always use `onPointerDown`/`onTouchStart` with debounce timestamp guards and `pointer-events-none` on SVG icons for overlay action buttons.
3. **Android Build Commands:** Run `npm run lint` (`tsc --noEmit`), then `npm run build:android`, followed by `cd android && ./gradlew assembleDebug`.

### 3.13 Phase 1 Android Analytics Instrumentation (Offline SQLite Queue, Consent & Diagnostics)
Implemented full Phase 1 behavioral telemetry pipeline adhering to strict privacy guardrails:
1. **Consent Management (`ConsentManager.java` & `PrivacyConsentModal.tsx`):**
   - Explicitly records `analytics_consent`, `advertising_consent`, `consent_version` (1), and `consent_timestamp_utc`.
   - Accessible and editable anytime via **Settings Tab 3 (Privacy & Data)**.
   - If `analytics_consent` is denied or not granted, event creation and transmission are strictly blocked.
2. **Anonymous Identity (`IdentityManager.java` & `deviceId.ts`):**
   - On first launch, generates a persistent cryptographically random UUID (`anon_install_id`).
   - Generates `user_hash` as a 64-character lowercase SHA-256 hash (`user_hash = sha256(anon_install_id)`).
   - Strictly zero collection of PII (email, phone, contacts, IMEI, MAC address, GPS coordinates, or local gallery files).
3. **Event Contract & Schema Version 1:**
   - 19 allowlisted event names: `app_open`, `app_background`, `session_start`, `session_end`, `meme_view`, `meme_like`, `meme_share`, `meme_save`, `meme_scroll`, `category_click`, `onboarding_complete`, `profile_open`, `subscription_click`, `screen_view`, `feed_refresh`, `meme_reported`, `ad_impression`, `ad_reward_viewed`, `retention_checkin`.
   - Standard payload: `schema_version` (1), `event_id` (UUID), `event_name`, `user_hash`, `session_id`, `timestamp_utc` (ISO-8601), `platform: "android"`, `app_version` ("3.7"), `os_version`, optional dimensions, sanitized `properties`, and `consent_status: "granted"`.
4. **Local Offline SQLite Queue (`AnalyticsDbHelper.java`):**
   - Backed by SQLite (`meme_capsule_analytics.db`) in Android native storage; thread-safe background execution.
   - Bounded maximum queue capacity: 1,000 events. Oldest events are evicted via FIFO when capacity is reached, incrementing a local dropped events counter.
   - Flush triggers: queue threshold reaching 50 events, periodic 30s timer, app backgrounding (`onPause`), and app exit / session destruction (`onDestroy`).
5. **Network Delivery & Exponential Backoff (`AnalyticsUploader.java` & `analyticsFlush.ts`):**
   - Delivers POST batches (max 200 events) to `https://meme-capsule-eww.pages.dev/api/analytics/events`.
   - Authenticated via build-configured `X-Analytics-App-Token` header.
   - Distinct HTTP status handling:
     - `200 OK`: Atomically removes accepted events from queue.
     - `400 Bad Request`: Discards invalid events to prevent indefinite retry loops.
     - `401 Unauthorized`: Disables transmission and records configuration error.
     - `429 Too Many Requests`: Retains events and applies exponential backoff with jitter.
     - `5xx / Network Failures`: Retains events and schedules backoff retry (up to 120s).
   - Strict logging protection: Payload contents, user hashes, and authorization tokens are NEVER printed to logs.
6. **Native Android Bridge (`MemeCapsuleAnalyticsBridge.java`):**
   - Registered on Android WebView as `window.MemeCapsuleAnalytics`.
   - Bridges `trackEvent()`, `setConsent()`, `getConsentStatus()`, `flushQueue()`, and `getDiagnostics()`.
7. **Debug-Only Analytics Inspector:**
   - Visible in development builds in Settings Tab 3 (`PRIVACY & DATA`) via `import.meta.env.DEV` gating; completely removed from production release bundles.
   - Displays real-time queue count, last flush timestamp, accepted / rejected / dropped event counters, and sanitized last error message without exposing hashes, tokens, or raw payloads.
8. **Authentication Hardening & Abstraction (`AnalyticsAuthProvider`):**
   - Decoupled network delivery from static credentials via pluggable `AnalyticsAuthProvider` interface (`com.meme.capsule.analytics.auth` and `src/analytics/analyticsAuth.ts`).
   - Active provider: `StaticTokenAuthProvider` supporting environment-injected `X-Analytics-App-Token`.
   - Security classification: Any APK-compiled token is public and recoverable by reverse engineering; it functions strictly as temporary coarse abuse throttling, not as proof of app identity or durable secret.
   - Future attestation: `PlayIntegrityAuthProvider` architecture stub prepared for hardware-backed attestation / short-lived session token exchange once backend attestation is deployed. It is explicitly unsupported and never claimed as active, and does not silently fall back to static tokens in release builds.
   - Strict build enforcement: Gradle release tasks (`assembleRelease`, `bundleRelease`) strictly require a valid, non-placeholder `ANALYTICS_APP_TOKEN`. The `ALLOW_EMPTY_ANALYTICS_TOKEN` bypass is strictly prohibited and forbidden for release packaging (`assembleRelease`, `bundleRelease`).
   - Web bundle security: `VITE_ANALYTICS_APP_TOKEN` removed entirely; no tokens embedded in production web assets or source maps; browser analytics remains disabled on non-native web runtimes without configured credentials.
   - Zero token leakage & release diagnostics: Tokens, user hashes, and payloads are strictly excluded from logs, error diagnostics, and production bundles. All bridge and manager exception logs are guarded behind `BuildConfig.DEBUG`.
9. **Phase 4 Consent Lineage Implementation:**
   - Contract adherence: `consent_version` is included in every analytics event payload across Android Java (`AnalyticsEvent.java`) and TypeScript (`analyticsTypes.ts`).
   - Current policy version: Default and initial consent version is `"v1"`.
   - Dynamic policy version updates: When policy updates occur, version persists as string (e.g. `"v2"`) and attaches to all subsequent event payloads.
   - Backward compatibility: Legacy SharedPreferences integer storage and numeric strings (e.g. `1`, `"1"`) automatically normalize to `"v1"`. Deserialization of payloads lacking `consent_version` safely defaults to `"v1"`.
   - Consent enforcement: Behavioral events are strictly blocked when `analytics_consent` is denied or revoked. Consent denial or revocation is NEVER logged or transmitted as a behavioral analytics event.
   - Immediate queue purging: Revoking analytics consent immediately purges all pending events from the SQLite queue and in-memory diagnostics without transmission.
   - Privacy protection: Zero logging of consent values, `user_hash`, auth tokens, or raw payloads across all release and debug channels.
10. **Backend Contract Integration & Client Hardening (Phases 1–7):**
   - Full contract adherence: Every emitted event contains `schema_version: 1`, `platform: "android"`, `consent_status: "granted"`, and a normalized `consent_version` string (`"v1"`, `"v2"`, etc.).
   - Recursive sanitization: `AnalyticsEvent.java` and `deviceId.ts` recursively sanitize nested JSON objects and arrays, stripping prohibited PII (`email`, `phone`, `imei`, `mac`, `latitude`, `longitude`, `gallery`, `raw_name`) and secret keys (`token`, `auth`, `authorization`, `secret`, `password`, `api_key`, `app_token`, `device_id`, `bearer`).
   - Request size & batch limits: Enforces $\le 200$ events per batch and $\le 2\text{ MiB}$ request body size limit with automatic chunking before transmission.
   - Non-infinite error recovery: HTTP 401 & 403 trigger auth failure notifications and disable transmission; HTTP 404 & 405 disable transmission on endpoint configuration errors; HTTP 400 permanently drops invalid batches; HTTP 429 & 500 apply exponential backoff capped at 120s.
   - Atomic revocation: Revoking consent purges SQLite and in-memory queues immediately and blocks both pending and future uploads.
   - Idempotent retries: Event IDs are immutable and stable across retry attempts and process restarts.
   - Release configuration security: Packaging strictly fails if `ANALYTICS_APP_TOKEN` is missing, placeholder, or points to local/unencrypted endpoints (`localhost`, `127.0.0.1`, `http://`).
   - BuildConfig literal escaping: In `build.gradle`, environment-injected tokens and endpoints are sanitized with backslash and quote escaping (`replace('\\', '\\\\').replace('"', '\\"')`) so complex tokens containing quotes, symbols, and special characters generate valid Java string literals in `BuildConfig.java` without compiler errors.
11. **Phase 5 Real-Time Dashboard Compatibility & Ingestion Hardening (v3.8 / versionCode 29):**
    - **Flush Cadence Optimization:**
      - Session start: Flushes immediately after the first event of a session (`session_start`) once consent is granted.
      - Foreground cadence: Flushes every 20 s (+0 to 5 s jitter) if the queue is non-empty. Automatically debounces 2 s when $\ge 10$ events are queued to coalesce rapid user bursts.
      - Backgrounding / Exit: Flushes immediately on background transition and enqueues Android `WorkManager` one-time background work (`AnalyticsUploadWorker`, network-constrained; expedited when allowed, otherwise standard). Consent is verified at execution time.
      - Single-flight concurrency: At most one flush in flight enforced via atomic locks (`AtomicBoolean` / `isFlushInFlight`).
      - Chunking: Large queues are split into sequential chunks of at most 100 events and 1 MiB, sent with $\ge 1$ s pacing between chunks.
      - Idle efficiency: Zero timers or wake-ups when the queue is empty or the app is in the background.
    - **Resilient Upload & Poison-Batch Bisection:**
      - `2xx`: Deletes accepted events and resets consecutive error counts.
      - `400` / `422`: Never retried as-is. Recursively bisects batches into halves to isolate offending event(s), confirms with a single-event send, drops and counts only the poison event, and delivers valid events. Poison events never block the queue.
      - `401` / `403`: Token rejection pauses uploads for 6 hours (doubling to 24 hours), retaining events up to the queue cap without hot loops.
      - `413`: Halves current chunk limit (100 -> 50 -> 25 -> ...).
      - `429`: Honours `Retry-After` header (integer seconds or RFC 1123 HTTP-date); defaults to 60 s if missing. Zero retry attempts before cooldown expires.
      - `5xx` / Network Errors: Exponential backoff (5 s, 10 s, 20 s, 40 s ... capped at 15 min with jitter); resets on success.
    - **Queue Caps, Expiry & Rate Limits:**
      - Stale drop: Drops events older than 23 hours prior to sending and increments local dropped counter.
      - Queue cap: Expanded to 5,000 events with oldest-first (FIFO) eviction on overflow.
      - Hourly rate limiter: Client-side sliding-window cap of 600 events per hour (`HourlyRateLimiter`) prevents runaway loops from reaching the server 1,500/hr quota.
    - **Clock Skew Detection & Timestamp Clamping:**
      - Inspects HTTP `Date` header on every successful response: computes `offset = serverTime - deviceTime`.
      - If $\|offset\| > 60\text{ s}$, persists offset and applies to subsequent event generation.
      - Clamps any event timestamped $> 60\text{ s}$ ahead of `(device now + offset)` to that threshold before transmission.
      - Adds `X-Client-Sent-At` header (corrected UTC now) to all upload requests.
    - **Input Hygiene & Allowlist Enforcement:**
      - `app_version`: Sanitized from `BuildConfig.VERSION_NAME` to strictly match `^[0-9A-Za-z.+_-]{1,32}$` (disallowed characters replaced with "-", truncated to 32 chars).
      - Property validation: Strictly validates event names and property keys against ONE local constant allowlist (`ALLOWED_EVENTS` and `ALLOWED_PROPERTY_KEYS`). Unknown keys/events are dropped and counted locally. Values must be scalars truncated to 256 characters. No nested objects or arrays.
    - **Session Continuity & Deduplication:**
      - Sessions persist across brief backgrounding (such as share sheet handoffs). A new session starts only after 30 minutes in the background.
      - `meme_view` events are deduplicated to fire once per displayed meme card, preventing duplicate fires on React component re-renders.
    - **Missing Role Proposals:**
      - Missing roles documented in `ANALYTICS_BACKEND_REQUEST.md` (`meme_pin`, `ad_reward_offered`, `client_error`, `meme_download`) without emitting unapproved names.

### 3.14 First-Class Settings Tab Architecture & Redesign (v3.8)
Settings was refactored from an ephemeral popup modal into an authentic first-class tab matching the design and layout of Meme Vault and Mood Boards:
1. **Removal of Modal Overlay Behaviors:**
   - Deleted the full-screen dimmed backdrop overlay (`fixed inset-0 bg-black/55 z-20`) that previously caught taps outside the card and dismissed settings.
   - Removed the header close (`[X]`) dismiss button, replacing it with a Neo-Brutalist `CONFIG` badge featuring an animated gear indicator (`Settings size={17}`).
   - Removed modal dialog history trapping (`window.history.pushState({ memeCapsuleSettings: true })`) and Escape key / popstate auto-dismiss listeners.
   - Removed `closeSettings()` and `toggleSettings()`; switching tabs is now purely direct and declarative via `setActiveTab('settings')`.
2. **First-Class Tab Layout:**
   - Container updated to `w-full max-w-[700px] flex flex-col gap-md animate-in slide-in-from-bottom-6 duration-200`, sitting directly in `<main>` with standard tab padding and z-index.
   - Bottom navigation bar Settings icon button now functions symmetrically to Home, Vault, and Mood Boards: direct navigation to `'settings'` with active tab highlight (`bg-primary text-on-primary shadow-[3px_3px_0px_0px_var(--color-secondary-container)]`).
   - Home landing page top-left Settings button directly navigates to `setActiveTab('settings')`.
   - Category segmented control (`EXPERIENCE`, `MEMBERSHIP`, `PRIVACY`) acts as clean sub-navigation within the tab, preserving all feed customization toggles, Store & entitlement checks, footprint KPIs, data wiping modals, and analytics consent management.

### 3.15 Firebase Cloud Messaging (FCM) Push Notifications Integration (`com.meme.capsule`)
- **Plugin & Native Bridge:**
  - Integrated `@capacitor/push-notifications` (v8.1.3) with Capacitor 8 container.
  - Added Android 13+ runtime permission: `<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />` in `android/app/src/main/AndroidManifest.xml`.
  - Created Android high-importance notification channel `meme_capsule_drops` (importance 4, sound, badge, vibration).
  - Configured `google-services.json` in `android/app/google-services.json` and root, activating the Google Services Gradle plugin (`com.google.gms.google-services:4.4.4`).
- **Push Notification Service & Deep-Link Payload Engine (`src/services/pushNotifications.ts` & `src/App.tsx`):**
  - Manages permission requests, token acquisition, and error handling with native platform detection guard (`Capacitor.isNativePlatform()`).
  - Utilizes `CapacitorHttp` native networking to register tokens directly with `POST /api/notifications/register`, avoiding WebView CORS preflight issues.
  - Proactively resyncs cached tokens from `localStorage` on application startup.
  - Comprehensive action listener (`pushNotificationActionPerformed`) routing:
    - `screen: 'favorites'` -> `setActiveTab('favorites')`
    - `screen: 'boards'` -> `setActiveTab('boards')`
    - `screen: 'settings'` -> `setActiveTab('settings')`
    - `screen: 'store' | 'pro' | 'premium'` -> `openStore()`
    - `screen: 'drop' | action: 'drop'` -> switches to `'home'` tab and immediately triggers `fetchMeme()` to dispense a fresh drop.
    - `screen: 'home'` -> `setActiveTab('home')`
  - In-app foreground reception (`pushNotificationReceived`): displays non-intrusive arcade toast alert (`showToast`) and emits window event `meme_capsule_push_received`.
- **Production Build Artifacts (v3.8 / versionCode 30):** Production Release AAB (`builds/app-release.aab` / `builds/meme-capsule-v3.8.aab`, 7.7MB, v2 signed), Release APK (`builds/app-release.apk` / `builds/meme-capsule-latest.apk` / `builds/meme-capsule-v3.8.apk`, 5.8MB), and Debug APK (`builds/meme-capsule-debug.apk`, 12MB) compiled and verified with Phone Gallery UI for Vault.

### 3.15.1 Card Stack Physics, Dynamic Aspect-Ratio Morphing & Brag Launch Media
- **Frontend Swiping & Morphing Architecture (`stack_card_machenism.md`):**
  - Documented complete mathematical physics of the 4-card 3D perspective spring stack (`@use-gesture/react` + `@react-spring/web`).
  - Outlined zero-jank image dimension pre-sniffing (`sniffImageDimensions`) with memory LRU cache and 220ms cubic-bezier dynamic canvas morphing without clipping or letterbox distortion.
  - Added mobile resilience patterns including background resume hydration via `visibilitychange` and 2.5s decryption shimmer watchdogs.
- **Product Launch Assets & Brag Workflow (`brag/`, `screenshots/`, `brag-final.mp4`):**
  - Produced 30s 1080x1920 launch showcase video (`brag-final.mp4`) with synced cyberpunk music and 9-page visual asset documentation.

### 3.16 Navigation Dock, CTA Icon Symmetry & Reaction Picker Repositioning (`src/App.tsx`)
- **Vault Symbol Harmonization:** The bottom navigation dock's Vault button symbol was updated from `<Flame size={22} strokeWidth={2.5} />` to `<Bookmark size={22} strokeWidth={2.5} />`, creating 100% visual symmetry with the canvas `SAVED` CTA button bookmark icon while preserving the neo-brutalist outline aesthetic across all 4 dock buttons (`Home`, `Vault / Favorites`, `Moodboards`, `Settings`).
- **Reaction Picker Positioning:** Repositioned the reaction picker popup from the top of the canvas (`top-4`) down to just above the 4 CTA buttons (`bottom-4`), featuring a dismiss backdrop and native pointer/long-press detection on the LIKE button without accidental Like state toggling.
- **Long-Press Reaction Picker Glitch & Oscillation Fix:**
  - Resolved race condition and double-toggle oscillation where long-pressing the LIKE button caused the reaction picker to rapidly glitch, opening and immediately closing:
    1. Replaced boolean toggle `setShowReactionPicker((prev) => !prev)` in long-press timer (450ms) and `onContextMenu` with explicit idempotent activation `setShowReactionPicker(true)`. Previously, Android's native long-press threshold (~500ms) fired a `contextmenu` event 50ms after the 450ms timer opened the picker, inverting `prev` and immediately slamming the reaction picker shut.
    2. Added distance drag threshold check (`dist > 10px`) in `onPointerMove` and `onPointerLeave` cancellation so finger movement or drag gestures cancel the pending long-press timer.
    3. Filtered `onPointerDown` to primary pointer/button only (`e.button === 0`).
    4. Guarded synthetic click after long-press release via `isLikeLongPressRef` with a 250ms cooldown window to prevent accidental Like state toggling.
    5. Supported tap-to-dismiss on the LIKE button when the reaction picker is already active.
    6. Added `onPointerDown` event containment on the dismiss backdrop (`e.stopPropagation()`).
    7. Ensured tapping VAULT dismisses any active reaction or board pickers.
  - **Build Artifacts Recompiled:** Release APK (`builds/app-release.apk` / `builds/meme-capsule-latest.apk` / `builds/meme-capsule-v3.8.apk`, 6.1MB), Debug APK (`builds/meme-capsule-debug.apk`, 12.5MB), and Release AAB (`builds/app-release.aab` / `builds/meme-capsule-v3.8.aab`, 8.0MB) recompiled and synced.

### 3.17 Mobile Phone Gallery UI Transformation for Meme Vault (`src/App.tsx`)
- **Native Phone Album / Gallery Architecture:**
  - Redesigned the Vault tab from a rigid vertical card list into an authentic mobile photo gallery layout modeled after iOS Photos and Android Google Photos.
  - **Dynamic Multi-Column Grid:** Square photo tiles (`aspect-square`) with edge-to-edge mobile presentation, customizable column switcher (`[2 | 3 | 4]` columns), and subtle status indicators (liked heart, Reddit tag).
  - **Fullscreen Media Viewer (Lightbox):** Tapping any photo tile immediately launches an immersive full-screen viewer with next/previous image navigation, image counter (`{index} / {total}`), and a 5-action mobile gallery toolbar (Like toggle, Native Share, MediaStore Gallery Download, Mood Board Pinning, and Vault Deletion with auto-advance).
  - **Multi-Selection & Batch Actions:** "SELECT" mode allows tapping photo tiles with interactive circular checkboxes, accompanied by a sticky batch action bar for bulk Camera Roll saving, bulk Pinning, and bulk Deletion.
  - **Album Filter Pills & Live Search:** Instant client-side search with clear action and quick category filter tabs (`ALL`, `❤️ LIKED`, `REDDIT`, `CURATED`).

### 3.18 Reaction Dock Animations, Custom Emoji Support & Pin Bottom Sheet (`src/App.tsx`, `src/index.css`)
- **Smooth Popover & Dock Animations:**
  - Added spring slide-in and scale entrance animations for the reaction dock (`.animate-reaction-dock` with `@keyframes reaction-dock-in`, `0.26s cubic-bezier(0.16, 1, 0.3, 1)`), `#moreMenu` popover (`.animate-more-menu` with `@keyframes more-menu-slide-in`, `0.24s cubic-bezier(0.16, 1, 0.3, 1)`), and bottom sheets (`.animate-pin-sheet`).
  - Added smooth fade-in transitions (`.animate-fadeIn`) to dimmed overlay backdrops.
- **WhatsApp-Style Horizontal Reaction Scroll & Custom Emoji Additions:**
  - Expanded reaction picker into a horizontally scrollable bar (`overflow-x-auto`, `scrollbar-none`, `touch-pan-x`) supporting default meme reactions (`💀`, `🔥`, `😂`, `🗿`, `❤️`, `👑`, `😭`, `🤡`, `🤯`, `💩`, `💯`, `🫡`) and user custom additions.
  - Integrated a dedicated `+` button at the right end of the reaction bar opening an "ADD CUSTOM REACTION" bottom sheet with text input for native mobile emoji keyboard input plus a 32-sticker quick-pick preset grid.
  - Custom emojis persist in `localStorage` under `meme_capsule_user_custom_reactions` and auto-apply reactions to the active meme.
- **Clean-Slate Mood Boards Initialization (0 Default Boards):**
  - Added clean-slate initialization check (`meme_capsule_boards_clean_slate_v39`) ensuring fresh installs and updates start with strictly 0 mood boards, letting users build and name their own custom boards from scratch.
  - Purged legacy pre-populated/test boards while maintaining custom user boards.
- **Mood Boards Pin Bottom Sheet & Scroll Optimization:**
  - Converted the Pin to Mood Board picker from a static, cramped top overlay into a native Neo-Brutalist bottom sheet drawer (matching the Share Sheet) positioned at `bottom-0`.
  - Added smooth vertical scrolling (`max-h-[48vh]`, `overflow-y-auto`, `overscroll-contain`, `WebkitOverflowScrolling: touch`) with touch isolation so scrolling boards never triggers card swiping or page dragging.
  - Included a compact thumbnail preview row, "+ NEW BOARD" header shortcut, and an engaging empty state ("NO MOOD BOARDS YET") with "+ CREATE FIRST BOARD" action button.
- **Production Build Artifacts:**
  - Release APK (`builds/app-release.apk`, `builds/meme-capsule-latest.apk`, `builds/meme-capsule-v3.8.apk`, 5.8MB) and Release AAB (`builds/app-release.aab`, `builds/meme-capsule-v3.8.aab`, 7.7MB) recompiled and verified.

### 3.19 Vault Non-Blocking Toast, Lightbox Safe-Area & Swipe Navigation Overhaul (v3.9 / VersionCode 31)
- **Non-Blocking Vault Toast & Zero Swipe Delay (`src/App.tsx`):**
  - Added `pointer-events-none select-none` to the `toastText` container in `src/App.tsx`, preventing toast alerts from intercepting drag/swipe touch gestures or blocking CTA button taps.
  - Shortened notification toast auto-dismiss duration from 2500ms to 1500ms and added `toastTimeoutRef` cancellation so consecutive saves clear instantly without touch lockout or swipe delays.
- **Android Status Bar & Notification Tray Safe-Area Optimization:**
  - Resolved status bar clipping on mobile devices by adding `paddingTop: calc(env(safe-area-inset-top, 0px) + 12px)` and solid high-contrast styling (`bg-[#0d0c14]/95`, `border-b-[2px] border-white/20`) to the Vault Lightbox header.
  - Replaced cramped close controls with a high-contrast Neo-Brutalist `BACK` button, centered photo index badge, and a dedicated high-visibility close (`✕`) button (`bg-[#FF2A85] text-white border-[2px] border-black shadow-[2px_2px_0px_#000]`), completely eliminating interference from Android notification icons and status bar elements.
- **Touch & Pointer Swipe Navigation for Vault Gallery:**
  - Removed chevron arrow buttons (`<ChevronLeft>` / `<ChevronRight>`) on photo sides.
  - Implemented responsive horizontal touch & pointer swipe listeners (`onTouchStart`, `onTouchMove`, `onTouchEnd`, `onPointer*`) with real-time translation tracking, boundary resistance damping, and snap-to-advance logic (`dx > 36px` to navigate previous, `dx < -36px` to navigate next).
- **Dedicated Gallery CTA Toolbar (SAVE, SHARE, REMOVE):**
  - Added a prominent 3-column Neo-Brutalist primary action bar directly below the meme canvas and metadata:
    - `SAVE`: Downloads meme directly to native Android MediaStore / device gallery.
    - `SHARE`: Triggers native Android share sheet with viral share message.
    - `REMOVE`: Removes the meme from the Vault with immediate visual feedback.
  - Positioned secondary actions (`LIKE` toggle, swipe instruction hint, and `PIN TO BOARD`) beneath the primary CTAs with safe bottom insets (`calc(env(safe-area-inset-bottom, 0px) + 16px)`).
- **Meme Canvas Border in Lightbox Gallery:**
  - Added a signature Neo-Brutalist border (`border-[3px] border-secondary-container shadow-[6px_6px_0px_#000000] bg-black`) around the active meme canvas in the vault lightbox.
- **Top Branded Header for Gallery Section:**
  - Extended the signature Neo-Brutalist top header (`MEME CAPSULE` title with Settings shortcut and Store button) to display on the Gallery section (`activeTab === 'favorites'`), creating unified visual branding across both the landing page and photo gallery.
  - Implemented mobile safe-area insets (`paddingTop: calc(env(safe-area-inset-top, 0px) + 8px)`) and adaptive content top spacing (`pt-2`) to avoid notch collision and prevent double-padding.
- **Hidden Rewind Easter Egg Mechanism:**
  - Added an invisible double-click and double-tap hit area in the negative space directly above the meme canvas (`src/App.tsx`).
  - Double-clicking/double-tapping reverts to the previous meme from `memeHistory`, while preserving the active meme at the head of `memeQueue` so users can swipe forward again.
  - Features an animated reel slide-down entrance (`from: { y: -220, scale: 0.92, opacity: 0.4 }, to: { y: 0, scale: 1.0, opacity: 1.0 }`) via `MemeStackRef.triggerRevert` and subtle haptic feedback. Completely hidden and unmentioned across all user-facing UI.
- **Production Binaries:**
  - Bumped version to `v3.9` (`versionCode 31`).
  - Generated and verified `builds/app-release.apk`, `builds/meme-capsule-latest.apk`, `builds/meme-capsule-v3.9.apk` (5.8MB), `builds/meme-capsule-debug.apk` (12MB), and `builds/app-release.aab`, `builds/meme-capsule-v3.9.aab` (7.7MB).

### 3.20 On-Demand Mood Board Ad Reward Flow & Full-Page Settings Redesign (v3.9 / VersionCode 31)
- **On-Demand Mood Board Ad Flow (`src/App.tsx`):**
  - Completely removed the static inline "WATCH AD FOR +1 BOARD" banner block from the Mood Boards tab.
  - Implemented on-demand board limit interception (`isBoardLimitModalOpen`): when a free-tier user reaches their mood board limit and taps `+ NEW BOARD`, a dedicated modal is presented rather than cluttering the tab UI.
  - Watching a rewarded video ad grants `+1` bonus board slot (`grantBonusBoard`), increments the user's quota, and automatically opens the board creation composer.
  - Integrated direct CTA to unlock unlimited boards via the Neo-Brutalist Store.
- **Full-Page Settings Architecture (`src/App.tsx`):**
  - Transformed Settings from an enclosed modal card with heavy drop-shadows into a first-class, full-width page layout matching Mood Boards and Vault Gallery (`max-w-[840px] px-1 sm:px-2 pb-16`).
  - Maintained sticky top header (`MEME CAPSULE` with toggle back to Home) and smooth segmented category navigation (`EXPERIENCE`, `MEMBERSHIP`, `PRIVACY`).
  - Updated the Settings footer metadata label to `MEME CAPSULE v3.9 (BUILD 31)`.
- **Production Binaries:**
  - Generated and verified `builds/app-release.apk`, `builds/meme-capsule-latest.apk`, `builds/meme-capsule-v3.9.apk` (5.8MB), `builds/meme-capsule-debug.apk` (12MB), and `builds/app-release.aab`, `builds/meme-capsule-v3.9.aab` (7.7MB).

### 3.21 Gallery Lightbox Layout Optimization & Custom Reactions Redesign (v3.9 / VersionCode 31)
- **Vault Lightbox CTA Placement & Revert Button Styling (`src/App.tsx`):**
  - Relocated the primary CTAs (`SAVE`, `SHARE`, `REMOVE`) and secondary controls (`LIKE`, `SWIPE TO BROWSE`, `PIN TO BOARD`) directly into the center content stack, placing them **just below the meme canvas and metadata**.
  - Completely removed the separated bottom toolbar, eliminating the awkward vertical gap on tall phone screens.
  - Upgraded the `< ALBUM` back button with signature Neo-Brutalist styling (`bg-[#f4c300] text-black border-[2px] border-black shadow-[3px_3px_0px_#000] font-label-xl font-black text-[12px] uppercase tracking-wider`).
  - Redesigned the photo index badge with high-contrast arcade styling (`font-mono text-[12px] bg-[#1c1c1e] text-white border-[2px] border-black px-3 py-1 shadow-[2.5px_2.5px_0px_#000]`) and the close button (`bg-[#FF2A85] text-white border-[2px] border-black shadow-[3px_3px_0px_#000]`).
  - Elevated Lightbox z-index to `z-[1050]` for an unobstructed full-screen viewing experience over the navigation dock.
- **Reaction Picker Dock & Custom Reactions Tab Redesign (`src/App.tsx`):**
  - Anchored the floating Reaction Picker Dock directly above `ctaRow` (`bottom-full mb-3 left-1/2 -translate-x-1/2 w-full max-w-[356px]`), positioning it exactly above the 4 primary CTA buttons on the home feed.
  - Standardized all reaction buttons as uniform Neo-Brutalist tactile tiles (`w-[46px] h-[52px]` with `border-[2px] border-black shadow-[2px_2px_0px_#000]`, yellow labels, and hot-pink active states) alongside an identically dimensioned `(+) ADD` button.
  - Redesigned the Custom Reactions modal as a high-fidelity Neo-Brutalist bottom sheet (`isAddEmojiModalOpen`):
    - Branded yellow header banner with `Smile` icon and bold `CUSTOM REACTIONS` title.
    - Custom emoji input field with `+ ADD` submit action.
    - Interactive "YOUR CUSTOM EMOJIS" chip row with individual delete (`✕`) controls and `CLEAR ALL` option.
    - Responsive 8-column grid of 32 popular meme presets (`PRESET_EMOJIS_GRID`).
- **Production Binaries:**
  - Recompiled and verified `builds/app-release.apk`, `builds/meme-capsule-latest.apk`, `builds/meme-capsule-v3.9.apk` (5.8MB), `builds/meme-capsule-debug.apk` (12MB), and `builds/app-release.aab`, `builds/meme-capsule-v3.9.aab` (7.7MB).

### 3.22 Meme Vault Gallery-Style Preview Bottom Sheet (`VaultPreviewSheet.tsx`)
- **Native Photo-Gallery Architecture (`src/components/VaultPreviewSheet.tsx`):**
  - Replaced the legacy inline modal lightbox in `activeTab === 'favorites'` with a dedicated, gesture-driven photo gallery bottom sheet (`z-[1050]`).
  - **3-Slot Virtualized Pager (`[prev, current, next]`):** High-performance horizontal swiping with finger-tracking lerp, velocity flicking, and dampening overscroll resistance at boundaries (`0.3x`). Smooth 0.22s spring transitions between memes, updating counter badge and active index seamlessly.
  - **Gesture Isolation:** Strict gesture segmentation via `touch-action: pan-y` on viewport and `touch-action: pan-x` on filmstrip preventing conflicting parent scroll handlers.
  - **Dynamic Aspect Ratio Framing:** Pre-computes and caches natural image dimensions (`sniffImageDimensions` / `memeDimensionCache`), applying tight aspect-ratio neon purple/yellow border cards (`computeCanvasDimensions`) without layout jump or black sidebars.
- **Ink-Burst Micro-Interactions (`src/components/CtaInkBurst.tsx`):**
  - Shared `useCtaInkBurst` hook and `<CtaInkBurstOverlay />` providing 450ms particle bursts on button presses.
- **Identical 4-Button Home-Screen CTA Toolbar:**
  - Standardized `.mc-cta-btn` buttons (`SAVE`, `SHARE`, `REMOVE`, `MORE`) with exact fonts, SVG stroke widths, and active press states matching the Home Feed.
  - `#moreMenu` popover providing access to `LIKE / UNLIKE`, `PIN TO BOARD`, `REDDIT INFO`, and `REPORT MEME`.
- **Interactive Bottom Filmstrip:**
  - High-contrast Neo-Brutalist thumbnail strip (`w-14 h-14` tiles) with active indicator, smooth horizontal scroll, and auto-scroll centering on active meme.
- **Modal Stack Elevation & Report Sync:**
  - Lifted `BoardPicker` bottom sheet to root level with `z-[1065]`.
  - Elevated `RedditInfoModal` and `ReportModal` to `z-[1070]`.
  - Elevated `CreateBoardModal` to `z-[1075]`.
  - Elevated `ShareModal` backdrop (`z-[1060]`), sheet (`z-[1065]`), and toast (`z-[1090]`).
  - Fixed `handleSubmitReport` to support `reportTargetMeme || meme` and automatically remove reported memes from favorites.
  - Hides `ShareModal` ribbon during gallery preview (`showRibbon={activeTab !== 'settings' && vaultLightboxIndex === null}`).
- **Production Binaries:**
  - Recompiled and verified `builds/app-release.apk`, `builds/meme-capsule-latest.apk`, `builds/meme-capsule-v3.9.apk` (5.8MB), `builds/meme-capsule-debug.apk` (12MB), and `builds/app-release.aab`, `builds/meme-capsule-v3.9.aab` (7.7MB).

### 3.23 Reddit Vector Logo, Report Comment Reset, Global Anton Typography, Double-Tap Rewind Conflict Fix & Dynamic Tab Headers
- **Reddit Vector Logo Replacement (`RedditIcon.tsx`, `MemeCard.tsx`, `VaultPreviewSheet.tsx`, `RedditInfoModal.tsx`, `App.tsx`):**
  - Replaced raw "REDDIT" text strings across the interface with an official vector Snoo `RedditIcon` (`#FF4500`).
  - Styled with signature `#FF4500` accents on MemeCard auxiliary badges, Vault photo gallery grid tiles, VaultPreviewSheet source buttons, and RedditInfoModal headers.
- **Report Modal Comment Reset Fix (`ReportModal.tsx`):**
  - Added an active `useEffect` listener on `[isOpen, meme?.url, meme?.id]` that resets `details`, `selectedReason`, and `errorMsg` to clean empty state whenever the modal is launched.
  - Added reset handlers on modal submit and cancel/close, preventing old report comments from leaking into subsequent meme reports.
- **Global Anton Typography Standardization (`index.html`, `src/index.css`, `ShareModal.tsx`, `main.tsx`):**
  - Unified font hierarchy across the entire application by enforcing **Anton** (the font from the primary header) everywhere.
  - Updated Tailwind `@theme` font tokens (`--font-headline-lg`, `--font-label-md`, `--font-label-xl`, `--font-body-md`, `--font-sans`, etc.) to `Anton, sans-serif`.
  - Replaced hardcoded Oswald/monospace declarations with Anton and applied `* { font-family: 'Anton', sans-serif !important; }` in `index.html`.
- **Double-Tap Rewind Conflict Elimination (`App.tsx`):**
  - Removed conflicting `onDoubleClick` handler from the outer viewing `<section>` that was capturing double-taps on the meme card and accidentally rewinding to the previous meme instead of triggering the like reaction.
  - Isolated the rewind trigger exclusively to the invisible top negative-space element above the meme canvas (`handleTopNegativeSpaceTap` / `handleTopNegativeSpaceTouch`) with `e.stopPropagation()`. Double-tapping the meme card now exclusively triggers the card shake, heart reaction, and neon feedback.
- **Dynamic Persistent Top Header per Tab (`App.tsx`):**
  - Replaced the hardcoded static `MEME CAPSULE` title on persistent top headers with dynamic tab context:
    - **Meme Vault Tab (`activeTab === 'favorites'`):** Header displays `MEME VAULT`.
    - **Mood Boards Tab (`activeTab === 'boards'`):** Header displays `MOOD BOARDS`.
    - **Settings Tab (`activeTab === 'settings'`):** Header displays `APP SETTINGS`.
    - **Home Tab (`activeTab === 'home'`):** Header displays `MEME CAPSULE`.
- **Updated Binaries:**
  - Rebuilt debug APK: `builds/meme-capsule-debug.apk` (12.3MB).

### 3.24 Multi-Device Feed Randomization, Salted Seeding & Reddit Circuit Breaker (`src/App.tsx`)
- **Per-Device Cryptographic Salt (`meme_capsule_device_salt`):**
  - Added `getCryptoRandomInt()` and `getOrCreateDeviceFeedSalt()` (persisted in `localStorage`) to generate unique per-device entropy (`1000..999999`) instead of initializing `fetchSeedCursorRef` at `0` on fresh installs.
  - Updated initial card fetch (`fetchMeme`) and inline advance (`advanceInlineWithoutLoadingScreen`) to consume salted seeds (`nextViewed + fetchSeedCursorRef.current + randomJitter`) and pass `salt` + crypto `_nonce` on `/api/random-meme` requests.
- **Non-Deterministic Fallback Shuffle:**
  - Replaced deterministic `seed % 4` fallback indexing with a Fisher-Yates crypto-shuffled `SHUFFLED_FALLBACK_MEMES` pool and random unseen selection in `getCuratedFallbackMeme()`, eliminating identical 4-meme sequences across devices.
- **Exclusion Window (`MAX_SERVER_EXCLUDE_IDS = 50` + In-Flight Deduplication):**
  - Uses a 50-ID server exclusion window (matching proven D1 query size while staying safely below Cloudflare D1's 100-bind-parameter limit alongside `OFFSET ?` and NSFW query bindings) and includes active card ID, queued FIFO IDs, and `inFlightIdsRef` IDs so parallel wave requests do not collide on identical memes.
- **Emergency Fallback Protection (`isEmergencyFallbackMeme` in `src/App.tsx`):**
  - Added `isEmergencyFallbackMeme()` so backend starter-pack SVGs (`original-starter-pack`, `meme-001`..`meme-009`, `vault-drop-*`, `data:image/svg+xml`) are never recorded in `seenMemeUrlsRef` / `seenMemeIdsRef`, are scrubbed on session/history hydration, never consume `exclude` slots, break retry loops after 3 hits instead of 35, and never wipe real user seen-history.
- **Chromium Primary API Transport & R2 Image Preload Rescue (`src/App.tsx`, `src/utils/nativeImage.ts`, `MemeCard.tsx`, `VaultPreviewSheet.tsx`, `MainActivity.java`):**
  - Updated `fetchJson()` via `fetchWithTimeout()` so Android WebView tries Chromium `fetch(..., { cache: 'no-store' })` (`12000ms` timeout, HTTP/3 Happy Eyeballs + Chrome UA) as the primary transport for `/api/random-meme`, falling back to `CapacitorHttp.get` (`12000ms` connect/read timeout) on network/WebView failures while failing fast on HTTP `429` (never issuing a duplicate D1 request).
  - Extracted shared native HTTP binary image rescue into `src/utils/nativeImage.ts` (`fetchNativeImageDataUrl`, `fetchNativeImageBlob`, `verifyDataUrlLoads`), stripping `Base64.DEFAULT` whitespace/newlines and inferring MIME type for `application/octet-stream` / `binary/octet-stream` R2 blobs. Wired into `preloadImageWithFallback()` in `src/App.tsx`, render-time `<img onError>` recovery in `src/components/MemeCard.tsx`, and native-platform `downloadMeme()` fallback to bypass `pub-*.r2.dev` CORS restrictions when `window.MemeCapsuleAndroid` is unavailable.
  - Added `referrerPolicy="no-referrer"` across `src/components/MemeCard.tsx` and `src/components/VaultPreviewSheet.tsx`, raised shimmer safety timeout to `5000ms`, wrapped `preloadImageWithFallback()` in `try/finally` for guaranteed `inFlight` release, and added `preferBackendFirst` (`fetchValidMeme(baseSeed, 35, true)`) so Card 1 on `HIT ME` queries the curated D1/R2 backend first.
  - Added `openImageSource` + `decodeBase64DataUri` in `MainActivity.java` so Gallery download (`downloadImage`) and native sharing (`shareImageToApp`) seamlessly handle both `https://` URLs and `data:` URIs.
- **Startup Concurrency & D1 Quota Protection (`src/App.tsx`):**
  - Removed redundant 3-worker `Promise.all` burst in `fetchMeme()` that previously raced concurrently with the `screen === 'viewing'` auto-fill `useEffect`, coordinating initial refill through a single `fillPipeline()` runner (`batchConcurrency = 3`) to avoid duplicate D1 reads on launch.
  - Added a `BACKEND_QUOTA_COOLDOWN_MS = 60s` circuit breaker on HTTP `429` inside `fetchMixedMeme()` plus a `consecutiveNetworkFailures >= 3` early-exit guard in `fetchValidMeme()` so quota exhaustion or offline states cannot trigger 35-attempt retry storms.
- **Reddit Relay Circuit Breaker (`REDDIT_COOLDOWN_MS = 5m`):**
  - Added `SESSION_REDDIT_PHASE_OFFSET` (`0..2`) to randomize Reddit slot cadence across devices and a 5-minute session cooldown (`redditRelayCooldownUntil`) when `meme-api.com/gimme` fails (e.g., Cloudflare Error 1033), avoiding repeated retry stalls and premature fallback loops.
- **Updated Binaries:**
  - Rebuilt debug and release APKs (`./gradlew assembleDebug assembleRelease`): `builds/meme-capsule-debug.apk` (12,538,363 bytes), `builds/app-release.apk` (6,076,025 bytes), and `builds/meme-capsule-latest.apk` (6,076,025 bytes).

### 3.25 Tab Subheader & Meme Vault Chrome Cleanup (`src/App.tsx`)
- **Meme Vault Header Simplification (`activeTab === 'favorites'`):**
  - Hid the top-left Settings gear shortcut button and top-right `STORE` button exclusively on the Meme Vault tab (`activeTab !== 'favorites'`) while preserving centered `MEME VAULT` header sizing (`min-h-[38px]`) and keeping both buttons visible on Home, Mood Boards, and App Settings.
  - Removed the redundant Vault card title (`📁 MEME VAULT`), `X/100` limit badge, and `PHOTO GALLERY • X MEMES SAVED` subtitle inside the Vault card, keeping the `[2 | 3 | 4]` column density switcher and `[SELECT]` batch-mode button in a clean top controls row.
- **Mood Boards Header Cleanup (`activeTab === 'boards'`):**
  - Removed the redundant `YOUR PERSONAL ARCHIVE` / `MOOD BOARDS` subheading and inline `+ ADD` chip, combining the horizontally scrollable board selector tabs with the `+ NEW BOARD` action button on a single row.
- **App Settings Header Cleanup (`activeTab === 'settings'`):**
  - Removed the redundant `SYSTEM CONTROL & PRIVACY` / `APP SETTINGS` / `CONFIG` subheader block so the settings page opens directly into the `EXPERIENCE | MEMBERSHIP | PRIVACY` segmented control.

### 3.26 Pin Auto-Assign, Top-Right Circular Reddit Badge, Element-by-Element Back Navigation & Hidden Pin Limit Countdown
- **Auto-Pin on New Board Creation from PIN CTA (`src/App.tsx`):**
  - Added `pendingBoardPinMeme` state captured whenever `+ NEW BOARD` or `+ CREATE FIRST BOARD` is triggered from the Pin-to-Mood-Board picker sheet (including across the ad-reward board-slot modal flow). Submitting `CreateBoardModal` automatically pins the target meme into the newly created board and synchronizes `meme_mood_boards` + `meme_pinboard`.
- **Top-Right Circular Reddit Badge (`src/components/MemeCard.tsx`, `src/App.tsx`):**
  - Moved the Reddit indicator on Home feed cards (`MemeCard.tsx`) from the bottom strip to `top-[10px] right-[10px]` inside a circular `rounded-full` button (`w-7 h-7 bg-white border-[2px] border-black`) and offset `reactionEmoji` (`right-[48px]`) to avoid collisions.
  - Updated Vault gallery thumbnails (`src/App.tsx`) from bottom-right square badges to `top-1 right-1` circular Reddit badges (`w-5 h-5 rounded-full bg-white border border-black`).
- **Element-by-Element Android Back Navigation (`MainActivity.java`, `src/App.tsx`, `src/components/VaultPreviewSheet.tsx`, `src/components/store/StoreScreen.tsx`):**
  - Registered an `OnBackPressedCallback` on `getOnBackPressedDispatcher()` in `MainActivity.java` calling `window.__memeCapsuleHandleBack()`.
  - Implemented deterministic step-by-step back traversal closing topmost popups/alerts, modals (`PrivacyPolicy`, `DebugInspector`, `AddEmoji`, `Report`, `RedditInfo`, `Unpin`, `CreateBoard` returning to `BoardPicker`, `BoardLimit`, `BoardPicker`, `Rating`, `Onboarding`, `ShareModal`, `StoreScreen` celebration/store), `VaultPreviewSheet` (`showMoreMenu` -> sheet close), Home menus (`showMoreMenu` -> `showReactionPicker` -> `viewing` back to `waiting`), Vault `SELECT`/search -> `tabHistoryRef` stack -> Home `waiting` before allowing root app exit.
- **Hidden Pin/Vault `/100` Limit & 90+ Countdown Warning (`src/App.tsx`, `src/components/store/StoreScreen.tsx`):**
  - Removed `/${FREE_VAULT_LIMIT}` (`/100`) from Settings -> Privacy `Saved` counter, replaced `FREE CAP (3)` with `STANDARD` in Settings -> Membership, and removed explicit `3-board limit` copy from `StoreScreen.tsx`.
  - Enforced `FREE_PINNED_LIMIT = 100` on mood board pinning (`toggleMemeOnBoard`, `createMoodBoard` auto-pin, `handleBatchPin`) and `FREE_VAULT_LIMIT = 100` on Vault saves (`toggleFavorite`) with a small Neo-Brutalist countdown warning popup (`pinLimitWarning`) appearing once the user reaches `PIN_WARNING_THRESHOLD = 90` (`10 LEFT` down to `1 LEFT`, and `LIMIT HIT` at `100`).

### 3.27 v3.9 Narrated Launch Video (`/brag`, 2026-12-06)
- **Output:** `brag-output-2026-12-06-141311/` — `brag.mp4` (1920x1080, 60s, 30fps), `brag.jpg` poster (baked as frame 0), `share-copy.txt`, `brag-plan.md`, `composition-brief.md`, Hyperframes project in `composition/`.
- **Source UI:** Fresh Playwright captures of the current React build (`capture-product.mjs`, system Chrome, frozen `/api/random-meme` responses, external writes intercepted): Home/HIT ME, drop + CTA row (LIKE/SAVED/PIN/MORE), reactions dock, share sheet, Vault 3-column grid, `VaultPreviewSheet` (1/3 counter + filmstrip), Pin-to-Mood-Board sheet, "3 AM THOUGHTS" board, Capsule Store.
- **Capture gotchas:** the DOB gate needs `meme_capsule_user_dob` + `meme_capsule_dob_confirmed_at` in `localStorage`; the Vault tab only renders the gallery when navigated to from the waiting screen (before any HIT ME) in headless runs.
- **Narration:** 10 Kokoro `af_heart` lines (`generate-voice.sh`). Claims deliberately avoid library-size numbers (active corpus is small) and "no ads" (AdMob is live); uses "screened by humans / zero algorithms / zero accounts".

### 3.28 Negative-Space Rewind Fix, Subtle Top-Header Share Branding & Full-Screen Safe-Area Fix
- **Full Upper Negative-Space Rewind & Queue/Spring Sync Fix (`src/App.tsx`, `src/components/MemeStack.tsx`):**
  - Replaced the narrow `h-8 sm:h-12` hit bar and conflicting `onClick`/`onDoubleClick`/`onTouchEnd` listeners with a full-width `<button type="button" data-testid="top-negative-space-rewind">` spanning the entire flex negative space strictly above the meme canvas (`flex-1 min-h-[48px]`, balanced by a `pointer-events-none flex-1` bottom spacer so card + CTA alignment stays vertically centered).
  - Introduced synchronous `memeRef`, `memeHistoryRef`, `historyIndexRef`, and `advanceHistoryWithMeme()` alongside synchronous `memeQueueRef.current` updates inside `triggerRevertPreviousMeme()` so clicking the top negative space steps cleanly back across previously viewed memes without stale closures, queue desync on forward swipe, or duplicate history entries.
  - Updated `MemeStack.tsx` to use a `pendingRevertRef` + `useLayoutEffect([activeMeme?.url])` + `dismissTimerRef` cancellation so the top card's downward reel rewind spring runs cleanly after React commits `prevMeme` without colliding with `POS_CONFIG` resets or single-frame flashes.
- **Subtle Top-Only Branded Header on Shared Meme Images (`src/utils/shareBrandedImage.ts`, `src/App.tsx`, `MainActivity.java`):**
  - Updated `src/utils/shareBrandedImage.ts` (`composeBrandedMemeDataUrl`, `paintBrandedMemeOnCanvas`, `computeBrandedFrameLayout`, `dataUrlToShareFile`) so every shared meme renders a slim, subtle matte dark `#131313` top header (`0.08 * width`) containing the rounded app logo (`/assets/meme_capsule_app_icon_design.png`), clean `MEME CAPSULE` lettering (`#e5e2e1` in `Anton`), and a `2px` muted purple hairline divider (`rgba(155, 48, 255, 0.55)`) — removing the footer, website badge, and loud neon borders entirely.
  - Wired into `dispatchAndroidShare` / `executeNativeShare` / `executeAppShare` (`src/App.tsx`) using `fetchNativeImageDataUrl` on Capacitor for CORS-free composition and `navigator.share({ files })` on Web.
  - Updated `MainActivity.java` (`shareBrandedImageToApp` + `applyBrandFrameToBytes`) to load `public/assets/meme_capsule_app_icon_design.png` from Android assets and apply the matching subtle top-only Brand Kit header as native fallback.
- **Edge-to-Edge Full-Screen Coverage & Double Top Inset Fix (`src/index.css`, `src/App.tsx`, `styles.xml`, `MainActivity.java`):**
  - Removed duplicate `padding-top: var(--safe-top)` and `padding-bottom: var(--safe-bottom)` from `.app-container` (`src/index.css`), switched root heights from `min-h-screen` to `min-h-[100dvh]`, and tightened `<header>` safe-area top padding (`calc(env(safe-area-inset-top, 0px) + 4px)`) so Android 15/16 edge-to-edge no longer renders a blank black gap below the status bar.
  - Expanded Meme Vault (`activeTab === 'favorites'`) and Mood Boards (`activeTab === 'boards'`) sections/cards (`flex-grow flex flex-col`) so the panels fill available viewport height down to the Share ribbon and navigation dock cleanly.
  - Updated `styles.xml` (`AppTheme.NoActionBar` / `AppTheme.NoActionBarLaunch` with `android:fitsSystemWindows="false"` and `windowDrawsSystemBarBackgrounds="true"`) and `MainActivity.java` (`layoutInDisplayCutoutMode` `ALWAYS` / `SHORT_EDGES` on API 28+) for full-display cutout coverage.
- **Updated Binaries (`builds/`):**
  - Rebuilt debug APK, release APK, and release AAB (`meme-capsule-debug.apk`, `app-release.apk`, `meme-capsule-latest.apk`, `meme-capsule-v3.9.apk`, `app-release.aab`, `meme-capsule-v3.9.aab`).

### 3.29 Google Play Store Listing Images & Feature Graphic (`design/play-store/`)
- **Deliverables:**
  - `design/play-store/upload/`: 8 RGB PNG phone screenshots (`1080 × 1920`, zero transparency) + `banner-1024x500.png` (`1024 × 500`, RGB PNG, zero transparency) built deterministically via HTML/SVG + headless Chrome using `Anton` headlines and `Space Grotesk` subtitles on rotating app-palette flat backgrounds (`#9B30FF`, `#F4C300`, `#DD0061`, `#00E5FF`, `#131313`, `#ADFF2F`, `#FFB1C0`, `#FF5722`).
  - `design/play-store/app-screens/`: 11 real app captures (`1170 × 2400`, `390 × 800 @ 3×`) taken from the unmodified Vite dev server with mocked endpoints and 12 original copyright-free vector meme fixtures (Meme card, `HIT ME` home, reactions dock, Meme Vault grid, Vault Preview Sheet, Mood Boards `ALL PINS (9)`, Create Mood Board modal, Settings themes, Cyber Cyan home, Acid Green card, Share sheet).
  - `design/play-store/source/`: Reproducible scripts (`generate-sample-memes.mjs`, `capture-screens.mjs`, `render-store-assets.mjs`), local font files (`Anton-Regular.ttf`, `SpaceGrotesk.ttf`), `sample-memes/`, and `contact-sheet-200px.png`.
- **Store set order:** (1) `ONE TAP. ONE MEME.`, (2) `TAP FOR A DROP`, (3) `REACT YOUR WAY`, (4) `SAVE YOUR FAVORITES`, (5) `SWIPE YOUR VAULT`, (6) `GROUP BY MOOD`, (7) `PICK ANY COLOR`, (8) `SWITCH YOUR THEME` (showing the live Cyber Cyan theme; all 5 color kits are free in `ThemePicker.tsx`). No third-party logos, prices, store badges, or invented features. Zero app source files modified.

### 3.30 Client Performance Pass: App-Config Caching & Image Lazy-Loading
- **Caching rarely-changing remote config (`src/services/appUpdate.ts`, `src/App.tsx`, `tests/appUpdate.test.ts`):** Added a 15-minute `localStorage` TTL cache (`meme_capsule_app_config_cache_v1`, keyed by endpoint) inside `checkAndroidAppUpdate()` with `clearAppConfigCache()` and `{ forceRefresh }` bypass. Cached `force` states are never reused so lifting a force-update gate takes effect immediately. `App.tsx` passes `forceRefresh: forceNow || isCurrentlyForced`.
- **Lazy-loading & async decoding across images (`src/components/VaultPreviewSheet.tsx`, `src/components/RewardPacks.tsx`, `src/RedditInfoModal.tsx`, `src/UnpinModal.tsx`, `src/ShareModal.tsx`, `src/components/MemeCard.tsx`, `src/App.tsx`):** Updated `VaultPreviewSheet` filmstrip thumbnails to `loading={Math.abs(idx - activeIndex) <= 3 ? 'eager' : 'lazy'}` so up to 100 saved items no longer load all at once; added `loading="lazy" decoding="async"` to `RewardPacks`, `RedditInfoModal`, `UnpinModal`, and `ShareModal` previews; added `decoding="async"` to Vault grid, Mood Boards masonry, `MemeCard`, pin target thumbnail, and active deck preloader.
- **Optimistic UI audit:** Confirmed `toggleLike`, `toggleFavorite`, `toggleMemeOnBoard`, `removeMoodBoard`, `handleReaction`, and content reporting (`ReportModal.tsx` + `reportDelivery.ts`) already update UI state locally before background network delivery.
- **Verification:** `npm run lint` passed, `npm run test:monetization` passed (7 files, 109 tests including new cache/bypass test), `npm run build` succeeded in 1.73s.

---

## 4. PART B: PROMOTIONAL, PRESS & WEB PLATFORM (`memecapsule.wtf`)

### 4.1 Platform Architecture, Modernized Stack & Static HTML Prerendering
- **Hosting & Domain:** Deployed on GitHub Pages (`bbethical010-glitch.github.io`) with custom domain DNS routing to `https://memecapsule.wtf`.
- **Modernized Tech Stack:** 
  - React 19 (`^19.2.8`) & React DOM 19 (`^19.2.8`)
  - Vite 8 (`^8.2.0`) with build target set to `es2019` for broad device compatibility
  - React Router DOM v7 (`^7.18.2`)
  - Motion v13 (`^13.4.0`) for fluid micro-interactions
  - Tailwind CSS v3.4 (`^3.4.19`) with PostCSS & Autoprefixer
  - TypeScript 6 (`~6.0.2`) with strict type checking
- **Deterministic Static Prerendering (`ReactSSRRenderer`):** 
  Uses `vite-plugin-prerender` with an in-process headless `ReactSSRRenderer` (leveraging `react-dom/server` and `react-router-dom/server`'s `StaticRouter`) to produce fully-baked, SEO-ready static HTML files for all 9 active public routes (`/`, `/live-drop`, `/about`, `/team`, `/faq`, `/how-it-works`, `/privacy`, `/terms`, `/guidelines`). (Note: `/editorial` is preserved in draft status and excluded from active prerender routes).
- **Dynamic Route-Specific SEO Metadata Injection:** 
  During build-time prerendering, `ReactSSRRenderer` reads route configurations (`ROUTE_SEO`) and surgically injects route-specific `<title>`, `<meta name="description">`, `<link rel="canonical">`, Open Graph tags (`og:title`, `og:description`, `og:url`), and Twitter card metadata directly into each route's generated `index.html`. This ensures 100% crawl fidelity without relying on JavaScript hydration or client-side redirects (`404.html`).

### 4.2 Dedicated `/live-drop` Interactive App Demo, 4-Card 3D Spring Stack & Sandbox Quotas
Located in `src/pages/LiveDropPage.tsx`, `src/components/demo/DemoAppShell.tsx`, `src/components/demo/DemoModals.tsx`, `src/constants/demoConfig.ts`, `src/components/MemeStack.tsx`, `src/components/MemeCard.tsx`, and `src/components/GestureTeachingHand.tsx` (`src/components/MemePreview.tsx` remains preserved in codebase; decoupled from `Home.tsx`):
- **Dedicated Route & Homepage Entry:**
  - Removed `<MemePreview />` (`#see-it-in-action`) from `Home.tsx`, `ScrollRail.tsx`, and `useNavbarScroll.ts`.
  - Updated Hero `SEE IT IN ACTION` CTA (`src/components/Hero.tsx`) to `<Link to="/live-drop">`, sending visitors directly to the dedicated demo experience.
- **Full 4-Tab Interactive App Sandbox (`DemoAppShell.tsx`) & Enforced Limits (`DEMO_LIMITS`):**
  - Replicates the core Android app (`com.meme.capsule`) inside a Neo-Brutalist web frame: `Home` (`HIT ME` capsule waiting screen, 4-card swipe deck with `SKIP` / `VAULT & NEXT` / `NEXT DROP` + 4-column `LIKE` [double-tap stamp + 12-reaction dock] / `VAULT` / `PIN` / `MORE` [`SHARE`, `DOWNLOAD`, `REPORT`] bar), `Vault` (search, `All`/`Liked` filters, `2x`/`3x` grid toggle, full lightbox, item actions), `Mood Boards` (`Main Vault` + custom board creation and meme pinning), and `Settings` (`Experience` FX/toggle preferences, `Membership` store pack previews, `Privacy` data reset). Bonus Drop and Triple Drop buttons are omitted from the web demo to keep the experience focused.
  - Enforces web demo quotas in memory: **10** drops (`maxDrops`), **5** Vault saves (`maxVaultSaves`), **2** Mood Boards (`maxMoodBoards`), and **2** downloads (`maxDownloads`) with `DemoLimitModal` prompting Google Play install upon reaching any cap.
  - Presents a stripped-down, clutter-free stage (`LiveDropPage.tsx`) centering `<DemoAppShell />` above the fold without extra external telemetry HUDs, guide blocks, or comparison walls, followed directly by a Google Play install CTA and Back to Home link.
- **Streamlined App Highlights & Primary CTA:**
  - Inscribed primary CTA button with "HIT ME" replacing "OPEN CAPSULE" for direct arcade-action consistency with the mobile application.
  - Streamlined App Highlights in footer to four focused truths: Android Only, Free to use, No Sign up required, and Occasional Ads.
- **Copy Refresh & Sectional Microcopy Alignment:**
  - Hero Subtitle: "Experience the internet the way it was supposed to be: Chaotic, Fun & random. No AI. No algorithm. Just pure memes and the people who actually get them."
  - Preview Sealed Capsule Copy (`MemePreview.tsx`): "Unhinged memes primed in memory. Tap below to dispense your first drop." (omits numeric batch count).
  - Feature Cards: ONE BUTTON ("Just one button. One tap. Teleports you into internet chaos."), CURATED CHAOS ("Handpicked memes served with pinch of randomness."), MEME VAULT with Lucide `Bookmark` icon matching the Android app ("Save memes into Vault: Your personal offline Kuber ka Khazana."), and ZERO SIGN-UP REQUIRED ("No sign-up required to start. Open the app and dive straight into the drops.").
  - Section 03 Screenshots Subtext: Updated to "Peek-a-boo!".
- **Rolling Updates Timeline (`src/constants/changelog.ts`):**
  - Updated with official v3.8 (Build 30) milestones: "PHONE GALLERY & DOCKED REACTIONS" (Vault photo gallery overhaul, docked reaction picker above action bar, Reddit community attribution) and "ZERO-REPEAT ENGINE & PUSH DROPS" (dual-registry deduplication engine, FCM push notification deep-linking, resilient sharing lifecycle retention), alongside v3.6 – v3.7 ratings and prior releases.
- **4-Card 3D Perspective Spring Stack (`@react-spring/web` & `@use-gesture/react`):**
  - Maintains a 4-card physical stack with realistic depth perspective (z-distance, y-offset, scale scaling, and shadow layering).
  - Dedicated spring physics per card with zero drag recoil or side-page pulling during swipe flings.
  - Includes `GestureTeachingHand` animated tutorial overlay on the first card guiding users through Right (Keep), Left (Skip), and Up (Vault) interactions.
- **Dynamic Canvas Sizing & Natural Aspect-Ratio Adaptation:**
  - Pre-sniffs image dimensions (`sniffImageDimensions`) and dynamically morphs the stack container with a smooth 0.22s cubic-bezier transition matching each meme's exact proportions without cropping or distortion.
- **Conversion Lockout Bumper:** Upon completing the 10th meme swipe, a Neo-Brutalist completion state and Play Store redirect bridge (`web_preview_full_swipe_complete`) invite users to download the full Android app.

### 4.3 Interactive Device Mockups, Flagship Hero Phone & Zero-Lag Architecture
- **Flagship Hero Phone Mockup (`src/components/HeroPhoneMockup.tsx` — DRAFT STATUS):**
  > **STATUS: DRAFT / INACTIVE (Preserved in Codebase, Decoupled from Live Hero)**  
  > *Context & Decision:* Implemented in commit `12f001a` as a flagship interactive phone frame showcasing real Android captures. To streamline the landing hero experience and eliminate competing visual distractions above the fold, it has been decoupled from `src/components/Hero.tsx`. The full component code, tilt mathematics, and carousel mechanics are 100% preserved in `src/components/HeroPhoneMockup.tsx` as a draft module.  
  > *Reactivation:* To restore, simply uncomment `import { HeroPhoneMockup } from './HeroPhoneMockup'` and `<HeroPhoneMockup />` in `src/components/Hero.tsx`.
  - **Component Specifications (Preserved):**
    - **Hardware Chassis:** High-fidelity obsidian Android chassis with 52px corner radius, Dynamic Island notch with camera lens aperture, hardware button cutouts, and diagonal specular glass sheen.
    - **Atmospheric Violet Bleed Glow:** Soft radial gradient (`rgba(155, 48, 255, 0.45)`) with an ambient pulse animation (`animate-glow-pulse`) bleeding into the background canvas.
    - **Floating Elevation Shadow:** Layered spread elevation shadow (`0 25px 70px -15px rgba(0, 0, 0, 0.9), 0 9px 46px 0px rgba(155, 48, 255, 0.32)`) with subtle floating keyframe physics (`animate-mockup-float`).
    - **Authentic App Screen Carousel:** Auto-cycling showcase cycling through authentic WebP captures (Home Drop, Meme Loaded, Liked Reaction, Offline Vault, Mood Boards) with pause-on-hover, direct switcher chips (`01` through `05`), and play/pause controls.
    - **Zero-Lag RAF Parallax Tilt:** Compositor-driven `requestAnimationFrame` lerp loop manipulating `mockupRef.current.style.transform` directly, generating buttery smooth 60fps/120fps 3D mouse parallax with zero React re-renders on mousemove.
- **Screenshot Carousel & Lightbox (`src/components/Screenshots.tsx`):**
  - **7 Authentic v3.9 Android App Screenshots (`public/screenshots/`):** Curated `1080x2220` WebP + JPEG captures (`aspect-[1080/2220]`, EXIF/XMP/ICC metadata stripped) cropped to remove the Android top notification bar (`y=0..87`), bottom 3-button / gesture navigation bar (`y=2679..2800` and `10_vault_preview` gesture pill), and right-edge Smart Sidebar handle from live ADB captures of `com.meme.capsule` v3.9 (clean cropped `1080x2220` PNGs stored in gitignored `uploads/v3.9-captures/` as `01_home.png`–`07_moodboards.png`), showcasing Home Screen, Meme Loaded, Share Meme, Pin to Mood Board, Meme Vault, Vault Gallery Viewer, and Mood Boards. `PhoneMockup` places the camera punch-hole in a dedicated `#131313` top bezel strip above the screen so app headers stay unobstructed.
  - **Zero-Lag Direct DOM Tilt:** Optimized `PhoneMockup` to update transform via DOM ref directly rather than triggering component state updates on every mousemove, ensuring zero lag, zero frame drops, and rapid responsiveness across all devices.
  - **Fullscreen Lightbox Zoom:** Clicking any mockup opens a fullscreen lightbox zoom modal with keyboard arrow navigation, escape-key dismiss, and backdrop blur.

### 4.4 Kage-Inspired Atmospheric Web UI
- **Preloader (`Preloader.tsx`):** Animated entrance splash screen displaying the official brand emblem and `.pre-bar` progress bar.
- **Custom Magnetic Cursor (`CustomCursor.tsx`):** Fluid circular cursor (`.cur-dot`) with magnetic hover expansion (`.cur-dot.act`) over interactive elements.
- **Film Grain & Vignette (`GrainOverlay.tsx` & `Vignette.tsx`):** GPU-accelerated CRT arcade grain texture optimized for smooth Interaction to Next Paint (INP) with automatic disabling for users with `prefers-reduced-motion`.
- **Desktop Scroll Rail (`ScrollRail.tsx`):** Fixed vertical navigation indicator reflecting active page sections.

### 4.5 Complete Removal of Acid Glitch UI Mode
- **Navigation Cleanup (`Navbar.tsx`):** Completely removed the desktop and mobile Acid Glitch toggle buttons, `Zap` icon, and state management (`isGlitch`, `toggleGlitch`).
- **CSS Purge (`src/index.css`):** Purged all acid scanline overlays, 115° hue rotation filters, and keyframe skew animations (`html.theme-glitch`, `glitch-anim`, `@keyframes scanlines`) to eliminate visual clutter and ensure a focused, high-contrast Neo-Brutalist presentation.
- **Client Cache Sanitation:** Automatically clears any legacy `theme-glitch` entries from client `localStorage` and cleanses the `html` root class upon page mount to ensure existing visitors receive the clean interface.

### 4.6 Technical Transparency & "How It Works" Section
- **Homepage Summary (`src/components/HowItWorks.tsx`):** High-level 3-step explanation of the single-tap delivery mechanism, local FIFO prefetch, and zero-algorithm philosophy.
- **Dedicated Deep-Dive (`src/pages/HowItWorksPage.tsx` & `src/components/HowItWorksDetail.tsx`):** Detailed breakdown covering the curated catalog, edge delivery, Reddit auxiliary feed SFW filtering, and the zero-account, in-app privacy erasure architecture.

### 4.7 Multi-Page Web Routing & Dedicated Pages
The platform implements full client-side routing and static build prerendering across 9 distinct pages, organized across `Navbar.tsx` (desktop dropdowns `lg:flex` & mobile/tablet accordions `lg:hidden`) and `Footer.tsx`: top-level **1. Home** (`/` in `Navbar.tsx` and brand title in `Footer.tsx`), top-level **2. Live Drop** (`/live-drop` in `Navbar.tsx` desktop/drawer and under `For Nerds` in `Footer.tsx`), **3. For Nerds** (`Features` `/#features`, `How It Works` `/how-it-works`, plus `Live Drop` in `Footer.tsx`), **4. About** (`About Us` `/about`, `Team` `/team`), **5. Support** (`FAQ` `/faq`, `Contact` `/#contact`), and **6. Policies** (`Terms of Service` `/terms`, `Privacy Policy` `/privacy`, `Content Guidelines` `/guidelines`):
- **Home (`/`):** Streamlined landing experience featuring hero (with Hero CTA `SEE IT IN ACTION` linking to `/live-drop`), 3D screenshots, features grid, How It Works summary, changelog, FAQ preview, contact form, and download CTAs.
- **Live Meme Drop (`/live-drop`):** Dedicated streamlined interactive demo (`LiveDropPage.tsx` + `DemoAppShell.tsx`) centering the 4-tab mobile app sandbox (`Home`, `Vault`, `Mood Boards`, `Settings` with in-app limits of `10 drops`, `5 Vault saves`, `2 Mood Boards`, `2 downloads`) without extra first-time information overload or Bonus/Triple controls, paired with a clean Google Play CTA.
- **Meme Culture & Editorial Hub (`/editorial` — DRAFT STATUS):** 
  > **STATUS: DRAFT / INACTIVE (Preserved in Codebase, Decoupled from Live Site)**  
  > *Context & Decision:* Implemented in commit `e1293fe` to satisfy AdSense publisher depth standards with 4 long-form cultural essays. However, because core team consensus was not established prior to live deployment, the feature has been placed into **Draft Status**. The source component (`src/pages/Editorial.tsx`), essays, and styling are 100% preserved in the codebase, but the public route, navigation tabs (Desktop & Mobile Navbar, Footer), sitemap entry, and prerendering are deactivated.  
  > *Reactivation Checklist:* To restore this page to the public site, follow the 6-step checklist in `AGENT_RULES.md`: (1) uncomment route in `src/App.tsx`, (2) uncomment links in `Navbar.tsx` desktop and mobile, (3) uncomment link in `Footer.tsx`, (4) add `'/editorial'` to `routes` in `vite.config.ts`, (5) uncomment in `public/sitemap.xml`, and (6) restore CTA target in `src/pages/ContentGuidelines.tsx`.
- **Content Guidelines (`/guidelines`):** Transparent editorial guidelines defining core principles, zero-tolerance prohibitions (hate speech, harassment, doxxing, non-consensual imagery), comedic taxonomy, and expedited DMCA takedown procedures.
- **How It Works (`/how-it-works`):** Standalone route featuring detailed system architecture and anti-algorithm delivery philosophy.
- **FAQ (`/faq`):** Standalone route housing an accordion grid (`src/constants/faq.ts`) with quick back-navigation and direct app download banners. Streamlined to remove the internal algorithm philosophy and rolling FIFO prefetch engine items.
- **About (`/about`):** Dedicated route titled *"About Us — The Chaos. The App. The Tale."*, structured into responsive Neo-Brutalist hierarchy blocks (`01` two-column desktop / stacked mobile Origin Story & Core Loop cards with the `"Pratham, Faraz & Anmol"` founders credit linked to `/team`, `02` *"THERE'S MORE TO THIS THAN MEMES."* pink manifesto card, `03` *"THAT'S ABOUT IT. FOR NOW."* banner + *"Information for NERDS:"* 6-card spec grid, `04` `AboutOfficialChannels`, framed Google Play CTA, and bottom nav). Global `:root` color tokens in `src/index.css` drive `.channel-card` and footer `.chaos-btn` accents consistently across all routes. The Press Kit section remains completely removed for future redesign.
- **Meet the Team (`/team`):** Implemented in `src/pages/Team.tsx` using a portrait-first responsive Neo-Brutalist grid (`1/2/3` columns for founders & co-founders, `1/2/4` columns for future contributors) with square portrait/initials frames, centered identity & social icon strip, expandable `<details>` dossiers (keeping full responsibilities, built highlights, story, background, skills, fun facts, favourite meme, and quotes inside prerendered HTML), and `motion/react` (`MotionConfig reducedMotion="user"`) entrance motion. Backed by `src/constants/team.ts` (`approved: boolean` per member; all three founder/co-founder profiles — **Pratham Pandey**, **Faraz Ahmad**, and **Anmol Verma** — are approved and live, with Anmol's city, education, social links, and personal email strictly omitted and defaulting to `support@memecapsule.wtf`). Unapproved future additions render only in `import.meta.env.DEV` and are pruned at build/prerender time via `teamApprovalGatePlugin` in `vite.config.ts` from production HTML, JS bundles, JSON-LD, and `llms.txt` / `llms-full.txt` (`TEAM_REVIEW.md` tracks verification items, omitted/private fields, and the `"How Meme Capsule started"` section; `team/process-photos.sh` handles EXIF-stripped 800x800 and 400x400 square WebP portrait exports). `Team.tsx` initializes `useScrollReveal()` for Footer `[data-rv]` visibility, memoizes `visibleMembers`, and restricts `window.scrollTo(0, 0)` to initial mount so `useNavbarScroll` re-renders never reset scroll position. Footer `FOLLOW THE CHAOS` label (`src/components/SocialConnect.tsx`) uses `<p>` for sequential heading order across pages.
- **Terms of Service (`/terms`):** Store and ad-network compliant terms governing web usage, intellectual property, digital folklore fair use, disclaimers, liability limits, and dispute resolution.
- **Privacy Policy (`/privacy`):** Store-compliant disclosures covering Google Analytics 4, mandatory Google AdSense and DoubleClick cookie disclosures (including opt-outs via `google.com/settings/ads` and `aboutads.info`), AdMob identifiers, zero personal data collection, and local storage data deletion. Includes a canonical link referencing `https://memecapsule.wtf/privacy` to prevent crawler duplicate URL warnings against `public/privacy.html`.

### 4.8 Serverless Contact API via Resend Edge Function
Located in `functions/api/contact.ts` and `src/components/ContactForm.tsx`:
- **Cloudflare Pages Functions + Resend API:** Replaced external Formspree dependency with a custom serverless edge endpoint using the Resend API (`RESEND_API_KEY`).
- **Security & Spam Protection:** Implements invisible honeypot field (`_hp`), strict email regex validation, mandatory privacy consent verification, and HTML character escaping.
- **Structured Notifications:** Delivers formatted dark-mode HTML email notifications to `support@memecapsule.wtf` with sender details and message categorization.
- **CORS & Reliability:** Full preflight CORS headers (`POST, OPTIONS`) and friendly client-side error handling.

### 4.9 Web Monetization: Google AdSense Unit `meme1` & Low-Value Content Policy Resolution
- Integrated via `src/components/AdBanner.tsx`.
- Client ID: `ca-pub-2093403233028868`, Ad Slot: `6291908699` (`meme1`).
- **Policy Compliance & Placement Optimization:**
  - Removed ad unit from interactive client canvas in `MemePreview.tsx` to eliminate low-text/empty canvas ad serving violations.
  - Placed ad unit in content-dense editorial context (`src/pages/Editorial.tsx`) where substantial original long-form articles maintain a >90% content-to-ad ratio (preserved in draft status pending team review).
  - Added required Google AdSense and DoubleClick cookie disclosures with opt-out mechanisms in `Privacy.tsx` (v3.5).
  - Launched comprehensive Terms of Service (`/terms`) and Content Guidelines (`/guidelines`) to resolve thin-content classifications, with Editorial Hub preserved in draft state.

### 4.10 Search, Generative & AI Engine Optimization (SEO, GEO & AEO)
1. **Schema.org Structured Data (JSON-LD):**
   - `WebSite` (`@id: #website`): Canonical entity definition and site search actions.
   - `Organization` (`@id: #organization`): Canonical organization entity linking dynamically to approved founders (`founder`) when published.
   - `Person` (`/team#<member-id>`): Emitted dynamically on `/team` for approved members (`name`, `jobTitle`, `description`, `sameAs`, `worksFor -> #organization`; never includes emails).
   - `MobileApplication` (`@id: #app`): Directly linked to Google Play package `com.meme.capsule`, `softwareVersion: "3.9"`, free price rating ($0), Android OS, and the 7 public v3.9 `screenshot` URLs (`https://memecapsule.wtf/screenshots/page_*.jpg`).
   - `FAQPage`: Formats all 15 FAQ questions into Google SERP rich snippet expandable accordions.
2. **Generative Engine Optimization (GEO):**
   - `public/llms.txt`: Concise executive summary, manifest, and dynamically synced `## Team` section for AI engines.
   - `public/llms-full.txt`: Deep architectural context and dynamically synced `## Team` section for AI search engines (ChatGPT Search, Perplexity, Claude, Gemini).
   - `public/robots.txt`: Explicitly whitelists frontier AI scrapers (`GPTBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`).
3. **Google Search Console & Indexing Hygiene:**
   - `public/sitemap.xml`: Cleaned of fragment URLs (e.g. `/#features`), listing exclusively 200 OK standalone prerendered URLs (`/`, `/how-it-works`, `/faq`, `/about`, `/team`, `/privacy`) with accurate `<lastmod>` timestamps.
   - Elimination of SPA 404 redirect dependency through comprehensive static prerender files for all routes.

### 4.11 v3.9 Vertical Reels Promo ("One meme's day", 2026-12-12)
- **Output:** `reel-v39-2026-12-12/`: `reel.mp4` (1080x1920, 19.4s, 30fps, -13.6 LUFS, cover baked as frame 0), `cover.jpg`, `share-copy.txt` (Reels caption listing the v3.9 features), editable film `film/index.html` (motionmaxxing runtime), `film/NOTE.md` (gates + sources), `film/build-audio.sh`.
- **Concept:** a fast-scrolling feed jams on the HIT ME slab; the press turns the slab into the meme card; one real meme then shows the v3.9 features: the reaction dock (💀), the Vault phone gallery + swipe preview/filmstrip, MORE → SHARE → WhatsApp, and the new slim branded share header (3.28), which grows into the end lockup ("FREE ON GOOGLE PLAY").
- **Sources:** real memes from `/api/random-meme` (2 crude ones excluded); UI rebuilt in HTML from the APK's `App.tsx`, `ShareModal.tsx` (icons/colours), `VaultPreviewSheet.tsx` and `shareBrandedImage.ts` tokens, cross-checked against the 2026-12-06 captures; Anton throughout. Music: bundled ende.app "Business Moves vol. 9". One Kokoro `af_heart` VO line on the hook: "Your feed never ends. This one does." ("does" lands on the HIT ME press).
- **Claims:** no library-size numbers, no "no ads", no version text on screen; "what's new" lives in the caption.

### 4.12 Targeted Frontend Performance Pass (2026-12-28)
- **Lazy-Loading & Explicit Dimensions Across All 9 Routes:**
  - Verified all `<img>` / `<picture>` tags across `/`, `/live-drop/`, `/about/`, `/team/`, `/faq/`, `/how-it-works/`, `/privacy/`, `/terms/`, and `/guidelines/` (zero missing `width`/`height` attributes in prerendered `dist/` HTML).
  - Kept above-the-fold logo/preloader/hero badge eager (`decoding="async"` added to `Hero.tsx` Play Store badge); added explicit `loading={isFirst ? 'eager' : 'lazy'}` + `fetchPriority={isFirst ? 'high' : undefined}` to `Team.tsx` portraits.
  - Added explicit `width`/`height` to `MemeCard.tsx` and all three dynamic `<img>` renders inside `DemoAppShell.tsx` (Vault grid, Mood Boards grid, and lightbox preview).
- **Caching & Freshness (`public/_headers`, `src/utils/memeDimensions.ts`):**
  - Confirmed immutable 1-year caching on Vite hashed `/assets/*` and `/*.woff2`, and 30-day SWR caching on `/screenshots/*` and static media; added `/live-drop/` trailing-slash Early Hints rule in `public/_headers`.
  - Upgraded `memeDimensionCache` in `src/utils/memeDimensions.ts` to persist valid sniffed dimensions in `sessionStorage` (`mc_meme_dims_cache_v1`) with a 30-minute TTL and 200-entry cap (never caching timeout/error fallbacks).
  - Explicitly passed `{ cache: 'no-store' }` to `/api/random-meme` in both `DemoAppShell.tsx` and `MemePreview.tsx` so random drops remain fresh.
- **Eliminating Duplicate / N+1 Image Fetches (`DemoAppShell.tsx`, `MemePreview.tsx`, `MemeCard.tsx`):**
  - Removed the eager 10-fallback `new Image()` preload storm on mount and the duplicate post-`Promise.all` `new Image()` preload loop (dimension sniffing already warms each chosen image once), plus skipped `sniffImageDimensions` when API payloads include `width`/`height`.
  - Added `AbortController` cleanup on unmount (ignoring `AbortError` instead of triggering fallback fetches) and deduplicated fallback selection via `seenIds`.
  - Removed duplicate `new Image()` probing in `MemeCard.tsx` (relying on the card `<img>` element's `onLoad`/`onError` and existing watchdog timer).
- **Optimistic UI & Failure Safety (`DemoAppShell.tsx`, `ContactForm.tsx`):**
  - Fixed stale-closure & double-click race in `DemoAppShell.tsx` `handleDownloadMeme` using `downloadsUsedRef`/`downloadingRef`, immediate `DOWNLOADING...` toast feedback, and rollback when both `fetch` and tab-open fallback fail.
  - Hardened `ContactForm.tsx` with a 12s `AbortController` timeout, `aria-busy`, and `role="alert" aria-live="assertive"` error rollback banner while preserving user input.
- **Verification:** `oxlint src` passed (0 errors, 3 pre-existing warnings in untouched files), `tsc --noEmit` passed, `npm run build` (including static SSR prerendering for all 9 routes) succeeded in 801ms.

---

## 5. PART C: DEVELOPER / INTERNAL BACKEND & EDGE INFRASTRUCTURE

### 5.1 Serverless Edge Infrastructure (Cloudflare Pages Functions)
The backend is completely serverless, deployed on Cloudflare Pages (`https://meme-capsule-eww.pages.dev`):
- **`GET /api/random-meme`** & **`GET /api/memes/random`**: Fetch a random approved meme record from D1 with strict CORS headers (`Access-Control-Allow-Origin: *`) and `Cache-Control: no-store, no-cache, must-revalidate`.
- **`GET /api/daily-meme`**: Deterministically selects the curated daily meme based on the current UTC date via KV read-through cache (`corpusCache.ts`) with `Cache-Control: public, max-age=300, s-maxage=900`.
- **`GET /api/app-config`**: Public remote Android version-gate configuration (`minVersionCode`, `latestVersionCode`, `latestVersionName`, `forceUpdate`, `title`, `message`, `storeUrl`) returning `Cache-Control: no-store, no-cache, must-revalidate` and standard CORS headers (`GET, OPTIONS`). Reads through `ANALYTICS_KV` (`public:app_config:v1`, 300s TTL, 0 D1 reads when warm, invalidated/written-through on admin update) backed by D1 `app_config` with a fail-open fallback to `versionCode: 31` / `"3.9"` if the table is missing or D1 is unavailable.
- **`POST /api/like`**: Atomically increments `likes_count` for a given meme ID in D1.
- **`POST /api/events`**: Retired/terminal stub (`no-store`).
- **`POST /api/report`**: Receives user safety reports and logs them in `meme_reports`.
- **`/reports`**: Serves the standalone HTML/CSS moderation dashboard for reviewing flagged content, with lazy thumbnails and optimistic status/quarantine updates with rollback on server rejection.
- **`/api/cat/*` & `/api/curate/*`**: Authenticated endpoints serving the multi-judge curation system, using batched D1 reads (`env.DB.batch` / `Promise.all`) and chunked `WHERE meme_id IN (...)` lookups.
- **`/api/admin/*`**: Token-protected administrative endpoints for storage syncing, SQL execution, and durable bulk intake (`/api/admin/ingestion/*`), with batched D1 writes (`verify`, `backfill`, `run-ai`) and bounded R2 ghost scans (`ghosts.ts`).

### 5.2 Cloudflare D1 Database Schemas & 5-State Mutually Exclusive Corpus (Migrations 000–047)
Meme Capsule uses Cloudflare D1 (serverless SQLite). The repository schema has evolved through additive migrations up to `047` (`000_complete_setup.sql` through `047_performance_indexes.sql`), establishing a strictly mutually exclusive **5-State Corpus Architecture** (`Migration 029`), Single-AI-Judge transition (`Migration 027`), durable rolling batch ingestion (`Migrations 025, 028, 031–033`), retired app analytics tables (`Migrations 015–021`, `040`), notification Control Room tables (`Migrations 021–024, 026, 030, 043`), `app_config` (`Migrations 044–045`), and covering performance indexes (`Migrations 046–047`: `memes`, `meme_analytics`, `meme_events`, `meme_reports`, `cat_decisions`, `cat_consensus`).

#### The 5-State Mutually Exclusive Corpus (`corpus_status`):
All transitions must execute through the single authoritative state writer (`functions/_shared/corpus.ts::transitionMeme`) and intake entrypoint (`functions/_shared/intake.ts::intakeMeme`), statically verified by `scripts/check-state-writers.ts` (`TOTAL = draft + archive + active + conflict + excluded`):

- **`draft`**: Newly uploaded/synced memes awaiting verified hashing and `ai-judge` pre-evaluation (`is_active = 0`).
- **`archive`**: Verified memes that completed AI evaluation (`human_ready`), awaiting Human Judges 1–3 (`is_active = 0`).
- **`active`**: Memes approved by human majority (`2:1` / `3:0` Keep) or SuperAdmin resolution (`is_active = 1`, eligible for public Capsule drops).
- **`conflict`**: True `1:1:1` human splits or diverging duplicate targets routed exclusively to SuperAdmin arbitration (`is_active = 0`).
- **`excluded`**: Rejected or majority-excluded memes held for a 7-day grace period (`purge_at`) before R2+D1 purge (`is_active = 0`).

#### Core Database Tables:
1. **`memes` (Core Media Catalog):**
   - `id` (TEXT PRIMARY KEY), `image_url`, `storage_path`, `source_link`, `category`, `tags`, `rarity` (`Common`, `Rare`, `Legendary`), `status`, `corpus_status` (`draft`, `archive`, `active`, `conflict`, `excluded`), `content_hash`, `excluded_at`, `purge_at`, `exclusion_reason`, `is_nsfw`, `nsfw_flagged_by`, `is_active`, `random_key`.
2. **`meme_curation` (Judge Consensus Votes):**
   - `id`, `meme_id`, `user_id`, `corpus_status` (`keep`, `excluded`, `duplicate`), `duplicate_of`, `topics` (JSON), `tone`, `humour_mechanisms` (JSON), `curator_note`, `reviewed_at`.
3. **`meme_curation_final` (SuperAdmin / Majority Authoritative Resolutions):**
   - `meme_id` (TEXT PRIMARY KEY), `corpus_status` (`keep` or `excluded`), `resolved_by`, `resolved_at`. Public delivery endpoints require `corpus_status = 'active'`, `is_active = 1`, and `f.corpus_status = 'keep'`.
4. **`cat_users` & `cat_sessions` (Curator Accounts & 8h Sessions):**
   - Stores Human Judges (`user-judge1`, `user-judge2`, `user-judge3`), sole active AI Judge (`user-judge4` / username `ai-judge`; `user-judge5` retired in Migration 027), and `superadmin`.
5. **`ingestion_batches`, `ingestion_jobs`, `ingestion_ai_evaluations` (Durable Rolling Batches & AI Queue):**
   - Tracks idempotent uploads, rolling `1,000`-meme Drive batches (`batch_kind = 'rolling_drive'`, `max_items = 1000`, `batch_sealed`), single-AI `judge4` evaluation results/errors, and `human_ready` promotion.
6. **`drive_ingestion_config`, `drive_file_ledger`, `bot_schedules`, `admin_notifications`, `system_event_logs` (Migrations 026, 031–033):**
   - Stores Drive source folder config, shortcode/SHA-256 ledger (`_Uploaded_Memes` / `_Duplicates_Skipped`), non-overlapping bot lease locks & countdowns, and structured admin alerts. (**Note:** Automated intake, Drive bridge, and AI Curator triggers are currently globally hard-paused via `AUTOMATIONS_GLOBALLY_PAUSED = true` so pollers consume `0` D1 reads/writes until re-enabled by the owner.)
7. **`meme_force_removals`, `meme_purge_log`, `meme_state_log`, `corpus_maintenance_runs` (Immutable Audit & Purge Logs):**
   - Records every state transition, irreversible Force Remove / Machine 7 R2 ghost purge, and scheduled maintenance run.
8. **`meme_reports` & `content_blacklist` (Safety Moderation):**
   - User-reported memes (`pending`, `resolved`, `dismissed`) and banned content registry.
9. **`android_analytics_events`, `android_analytics_daily_summary`, `android_live_minute`, `android_live_hourly`, `android_live_presence`, `notification_tokens`, `notification_schedules`, `notification_content_files`, `notification_delivery_runs`:**
   - Isolated consented Android telemetry, index-optimized rollups (PR #24 / `a72d600`), deletion audits, and timezone-aware FCM push scheduling with non-repeating R2 content rotation.
10. **`app_config` (Migrations `044_app_config.sql`, `045_app_config_play_sync.sql`):**
   - Stores remote Android Force Update / Optional Update gate settings (`id = 'android'`, seeded at `min_version_code = 31`, `latest_version_code = 31`, `latest_version_name = '3.9'`, `force_update = 0`) read by `GET /api/app-config`, plus Play Console auto-sync settings (`buffer_hours = 24`, `auto_enforce_min_version = 0`, `auto_notify_enabled = 1`), 24h stability buffer tracking (`pending_version_code`, `pending_observed_at`), and once-per-version FCM deduplication (`last_notified_version_code`) managed via `GET/PUT/POST /api/admin/app-config` and `POST /api/admin/app-config/sync-play`.

### 5.3 Object Storage & Media Delivery (Cloudflare R2 Bucket `memes`)
- Media assets (WebP, JPEG, PNG, GIF, MP4) reside in Cloudflare R2 bucket `memes`.
- Serves content publicly with **zero egress bandwidth charges**, edge caching, and high availability.

### 5.4 Multi-Judge Consensus, Single-AI Advisory Review & Layer 0 Keyboard Curation (`/curate`, `/categorise`)
Designed for rapid, high-volume evaluation. Human curators (Judges 1, 2, 3) review `archive` memes pre-evaluated by the sole active AI Judge (`ai-judge` / `user-judge4`; Judge 5 permanently retired in Migration 027):

**AI-Judgement Advisory Workflow for Human Judges (Judges 1, 2, 3):**
- **Unified AI Advisory Adoption:** When `judge4` (`ai-judge`) has pre-evaluated an `archive` meme, human judges press `Space` / `Enter` on desktop (or swipe left/right on mobile) to adopt the recommendation, or press `O` / `[OVERRIDE]` to enter manual Layer 0 classification.
- **Strict Role Division:** `ai-judge` provides advisory pre-evaluations on `draft` queues only (`Draft Queue` & `Batches Queue`) and promotes passing memes cleanly into `archive`. It **never** pushes conflicts or blockers onto the SuperAdmin dashboard. Failed AI evaluations are captured in `ingestion_ai_evaluations` and inspected/retried via `GET/POST /api/curate/failures`.
- **Three-Human Majority Consensus (`POST /api/curate/approve`):** Human Judges 1–3 cast blind independent ballots; `2:1` / `3:0` consensus finalizes into `meme_curation_final` and transitions `memes.corpus_status` to `active` or `excluded` via `transitionMeme()`. True `1:1:1` splits transition to `conflict` for SuperAdmin resolution.
- **Force Remove (`Shift+Delete` / `Shift+X` / `POST /api/curate/force-remove`):** Permanently purges the R2 object, cascades deletions across dependent D1 child tables via `purgeMeme()`, and logs an immutable audit row in `meme_force_removals` and `meme_purge_log`.
- **Layer 0 Keyboard Curation (Override Mode `[O]`):**
  - `K`: **Keep** (Approve for consensus).
  - `X` / `E`: **Exclude** (Reject for consensus).
  - `D`: **Duplicate** (Flag as duplicate with target ID).
  - `1-9, 0, -, =`: Toggle topic taxonomy (Max 3).
  - `Q, W, E, A, S, F`: Select humor tone (1 dominant).
  - `Z, C, V, B, N, M, J, P, O`: Select humor mechanisms (Max 2).
  - `Space / Enter`: Adopt / Save & Advance (guarded by keyset cursoring & `pendingApprovalIdsRef` non-repeat protection).
  - `Esc`: Return from manual override to AI review view.
  - `Cmd/Ctrl + Z` or `U`: Instant undo last curation decision.

### 5.5 SuperAdmin Arbitration & Authoritative Active Synchronization
When Judges 1–3 reach a `1:1:1` split or diverging duplicate targets, the meme surfaces in the **SuperAdmin Command Center** (`corpus_status = 'conflict'`):
- **Shared Canonical Counters (`CorpusCategoryCards` / `useCorpusSummary`):** Displays identical live 5-state counts (`DRAFT`, `ARCHIVE`, `ACTIVE`, `CONFLICT`, `EXCLUDED`) across both Admin Console and SuperAdmin Dashboard, tracking all 4 configured judges (`Judges 1–3` + `ai-judge`), Exclude votes, and Force Removals.
- **Public Spawn Gating:** Public delivery APIs (`/api/random-meme`, `/api/memes/random`, `/api/daily-meme`, `/api/catalog`) strictly enforce `corpus_status = 'active'`, `is_active = 1`, and `INNER JOIN meme_curation_final f ON m.id = f.meme_id WHERE f.corpus_status = 'keep'`.

### 5.6 Admin Console, Unified Corpus Summary & Drive Control (`/admin`)

**Backend KV usage · 2026-12-31 local candidate.** Migration 049 enables D1 cache revisions and shared UTC budgets. Judge activity invalidates private memory entries without KV writes. Public catalogue, daily and Android config entries expire after one hour and are checked against D1. Bot status polling reuses schedule flags. Existing privacy, moderation, notification and automation controls remain in place. See the backend repository's `docs/DATABASE.md` and `docs/CLOUDFLARE_RESOURCE_AUDIT.md` for rollout and limits. Local verification only.

**Push Notifications · 2026-12-30 local candidate.** Send now handles confirmed manual and test broadcasts. Automation uses Schedules, Collections, Special dates and History. Migration 048 adds calendar exceptions to the existing 043 notification system. Only explicit edits are fixed to an occurrence. Exclusive IST event dates suppress regular sends without advancing their rotations. The five-minute Worker must be updated before enabling calendar controls in Pages. Existing FCM, quiet hours, routine cap, stop and reconciliation protections remain. Local verification only. Remote D1 returned 7403. See `docs/NOTIFICATION_CONTROL_ROOM.md` in the backend repository.

Token-protected control center (`ADMIN_API_TOKEN`):
- **Grouped Navigation:** Collection (`Meme Vault`, `Add Memes`), Curation links (`Human Curation`, `AI Judge Workflow`, `Reports / Moderation`), and Operations (`Notifications & Logs`, `Push Notifications`, `App Version Gate`, `SQL Playground`, local drafts, and R2 sync).
- **App Version Gate (`AppConfigPanel.tsx`, `GET/PUT /api/admin/app-config`, `POST /api/admin/app-config/sync-play`):** Token-protected panel to inspect and update `app_config` (`minVersionCode`, `latestVersionCode`, `latestVersionName`, `forceUpdate`, modal copy, and `storeUrl`), immediately refreshing `ANALYTICS_KV` (`public:app_config:v1`). Also supports Google Play Console `production` track auto-sync (`.github/workflows/play-console-sync.yml` every 30m via `GOOGLE_PLAY_SERVICE_ACCOUNT`) with a 24-hour crash-testing stability buffer (`bufferHours = 24`, auto-cancelled if `halted`) before sending a once-per-version FCM update push via the existing `getFcmAuth`/`sendFcmMessage`/`notification_tokens` pipeline.
- **Add Memes — Drive Automation Control & Manual Bulk Intake (`DriveAutomationPanel.tsx`, `BulkIngestionWorkspace.tsx`):**
  - Supports automated Google Drive collection via Google Apps Script Bridge (`drive-bridge.ts`) packing validated new memes into rolling `1,000`-meme batches (`rollingBatch.ts`) and GitHub Actions AI Judge runner (`autonomous-curator.yml`), plus manual drag/drop bulk upload (up to 50 files per browser batch, IndexedDB blob recovery).
  - **Currently Hard-Paused:** Scheduled cron, Apps Script bridge uploads, and automatic AI Curator triggers are globally hard-paused (`AUTOMATIONS_GLOBALLY_PAUSED = true`, returning `paused: true` / `HTTP 423` before touching D1) until explicitly re-enabled by the owner.
- **Machine 7 Ghost Row Purge & Paginated R2 Sync:** Full R2 cursor pagination (`/api/admin/sync-r2`) with unhashed draft verification and `[🔥 PURGE GHOST ROWS]` (`/api/admin/corpus/reconcile-r2`) to cascade-clean missing-media rows cleanly.
- **SQL Runner & Live Telemetry Logs:** Token-protected raw SQLite execution (`POST /api/admin/sql`) plus centralized `system_event_logs` and `admin_notifications` tabs.

### 5.7 Token-Gated Safety Moderation & Blacklisting (`/reports`)
**Report release fixes verified locally on 2026-12-21.** All twelve release checks now pass under `npm test`. Removal and blacklisting require individual media review, reject public URL and storage conflicts, preserve prior judge evidence by refusing the purge and check the stored version on cleanup. New Drive writes and bulk retry uploads allocate fresh keys. See the backend `docs/REPORTS_PREDEPLOYMENT_AUDIT.md` and `docs/DATABASE.md`. Verify live D1, matching `R2_PUBLIC_URL` on Pages and the maintenance Worker, external writer behavior and staging recovery before deployment. No production change occurred.

- Phase 6 keeps the desk token in memory, removes the legacy session-storage entry and locks on reload, page exit, unauthorized responses or 15 idle minutes. A fresh CSP nonce protects the desk. Queue summaries include the oldest pending time and counts aged at least 24 hours and seven days. Structured ingestion and moderation logs use fixed outcomes and HTTP status.
- Redaction review requires a resolved or dismissed report at least 24 hours past creation and last update with no active meme hold. General search excludes device IDs. Admins can filter the privacy view by exact X-Report-Device-Hash header. Explicit confirmation and the displayed updated_at guard each irreversible redaction. Submitted metadata is cleared and a decision appended in the same transaction. The category, report and meme IDs, status, timestamps and immutable history remain. There is no automatic deletion or migration beyond 038.

- Phase 5 accepts and filters all five Android report categories, including Violent or Dangerous Content. Release the handler and desk before the client. This change reuses the Phase 3 receipt and duplicate window and requires no additional schema changes.

- Phase 4 opens the authenticated report desk on pending cases grouped by meme ID. Reports without a target stay separate. A case shows matching report and device counts, reasons, time range and hold state. Most devices sorts by distinct submitted IDs, volume and recency. Device IDs are self-reported. This order never triggers an automatic moderation action.
- Review case opens all linked submissions with one canonical preview. Status changes and notes still target the selected report. The desk masks device IDs and retains the individual reports, quarantine and cleanup views.
- Migration 038 adds status/time and meme/time indexes on existing columns. The desk requests 25 cases or reports per page with server-side filters and a continuation cursor. Refresh includes new arrivals. Status totals span all pages for the current search and reason.

- Phase 3 hardens public `POST /api/report`. Send JSON up to 8 KiB with an absolute HTTP(S) `meme_url`, `author`, a supported `reason` and a 64-hex `device_id`. The server hashes legacy UUIDv4 identifiers and canonicalizes older reason labels. It uses server receipt time regardless of the optional client timestamp.
- Migration 037 indexes reports by device and creation time. For 24 hours, retries with the same device, target and category return the original `report_id` and `duplicate: true`. Use the normalized URL for reports without an ID. D1 allows 10 new reports per device in a rolling hour. Per-isolate burst caps are 60 requests per edge IP and 30 valid attempts per device per minute. Respect HTTP 429 and `Retry-After`. Individual devices are self-identified.
- The admin-token protected desk uses the linked catalog preview. Unlinked reports allow status changes only.
- Permanent removal retains reports and resolves pending siblings in the D1 purge transaction. R2 cleanup follows. HTTP 202 with `cleanup_pending` means the database decision committed and storage cleanup remains outstanding.
- Migration 035 supplies the report and typed blacklist tables and indexes. Blacklisting records the meme ID and available content hash. Unified intake checks hash bans.
- Mark NSFW resolves the selected report and invalidates delivery caches. Random, daily and catalog delivery exclude flagged memes by default.
- Migration 036 adds reversible `moderation_holds`, append-only `moderation_actions` and leased `moderation_jobs`. Verify 035 and 036 before deploying Pages and the standalone curation maintenance worker. The desk blocks writes if it cannot verify the new tables.
- Quarantine hides the meme from all public selection queries, including NSFW-inclusive requests. Restore releases only the hold. Neither operation changes curation, the report status or R2 objects. Existing direct links and downloads can still work. Daily and catalog caches check a D1 moderation revision on every read.
- The desk sends the displayed report timestamp and hold ID for conflict detection. A decision and its history commit together. History records the shared admin role and optional notes, without individual identity claims.
- The hourly worker retries up to three due cleanup jobs. The Storage cleanup queue supports manual retries with the same reference and R2 version checks. Five failed attempts, shared keys or unverified objects require review. Unfinished receipts survive pruning.

### 5.8 Multimodal AI Pre-Curator Loop (`/ai-judge` & NVIDIA NIM Llama 3.2 Vision)
1. **Gemini Vision Pipeline (`/api/ai-judge/classify.ts`):** Multimodal Google Gemini Vision (`gemini-1.5-flash`) analyzes uploaded memes, extracting captions, evaluating humor mechanisms, and proposing tags.
2. **NVIDIA NIM Python Runner (`categorise.py`):** An asynchronous worker passing images to **NVIDIA NIM (Llama 3.2 11B Vision Instruct)** to extract OCR text, score humor mechanisms (irony, absurdity, relatability), assign tone and topic, rate rarity, and perform automated toxicity/NSFW screening before staging in D1.

### 5.9 Telemetry Pipeline & Edge Ranking Recalculation Engine
- **Client Side:** Client actions (`view`, `skip`, `like`, `share`, `download`) are enqueued into a local circular buffer and flushed every 30 seconds to `POST /api/events`.
- **Edge Side:** Events are written into `meme_events` with timestamps and session identifiers.
- **Android KPI Contract:** Consent-granted Android events use `POST /api/analytics/events` and are stored separately in `android_analytics_events`. Migration 016 requires `schema_version: 1`; the server validates event IDs, anonymous SHA-256 user hashes, UTC timestamps, event names, and consent before idempotent insertion. Curator-session-protected aggregate readers power the internal analytics dashboard without returning hashes or raw properties.
- **Recalculation:** The recalculation worker aggregates events across time windows, computing:
  - *Engagement Score:* Weighted combination of likes, shares, and downloads against views.
  - *Virality Score:* Ratio of external shares to total views.
  - *Skip Rate:* Percentage of views lasting under 1.5 seconds.
  - *Percentile Rankings:* Normalized scoring used for internal editorial insight.

---

## 6. UNIFIED NEO-BRUTALIST DESIGN SYSTEM & DESIGN TOKENS

All three codebases share a unified **Neo-Brutalist Cyber-Arcade** design language:

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                       UNIFIED NEO-BRUTALIST TOKENS                         │
├───────────────────┬────────────────────────────────────────────────────────┤
│ Background Canvas │ Pitch Black #121212 / #131313                          │
│ Card Surfaces     │ Dark Panel #1a1a1a / #1c1b1b                           │
│ Surface High      │ Slate Container #2a2a2a                                │
│ Primary Purple    │ High-Voltage Purple #9b30ff                            │
│ Secondary Gold    │ Arcade Gold #f4c300                                    │
│ Tertiary Pink     │ Cyber Hot Pink #dd0061                                 │
│ Terminal Green    │ Terminal Green #34c759 (Success / Active Status)       │
│ Danger Red        │ High-Voltage Red #ff3b30 / #ff2a2a (Excluded / Report) │
│ Accent Tangerine  │ More Options Tangerine #ff8c00                         │
│ Primary Font      │ Anton (Uppercase, Heavy Impact H1–H3)                  │
│ Body Font         │ Oswald / Chivo (High Legibility sans-serif)            │
│ Borders           │ Solid 2px to 4px Black or High-Voltage Accent          │
│ Box Shadows       │ Hard Offset 4px to 6px Geometric Block (No Blur)       │
└───────────────────┴────────────────────────────────────────────────────────┘
```

- **Hard Contrast:** Eliminates subtle gradients and soft blurs in favor of stark, aggressive contrast.
- **Tactile Feedback:** Buttons physically shift (`translate-x-1 translate-y-1`) and shed their hard offset box shadows on active press, simulating a physical arcade button depress.
- **Typography:** Heavy uppercase `Anton` headings convey bold authority, supported by condensed `Oswald` body copy.

---

## 7. COMPREHENSIVE IMPLEMENTATION STATUS AUDIT MATRIX

| System / Codebase | Specific Module | Status | Verification Evidence & Location |
|---|---|---|---|
| **Mobile App (APK)** | Capacitor 8 Container & React 19 UI | `[IMPLEMENTED]` | `com.meme.capsule`, `v3.7` (`versionCode 28`) |
| **Mobile App (APK)** | 4-Card 3D Perspective Spring Deck | `[IMPLEMENTED]` | `MemeStack.tsx` (`@react-spring/web` & `@use-gesture/react`) |
| **Mobile App (APK)** | 7-Meme FIFO Background Prefetch Buffer| `[IMPLEMENTED]` | `src/App.tsx` (`PIPELINE_TARGET_SIZE = 7`) |
| **Mobile App (APK)** | Instant-Touch Overlay Buttons | `[IMPLEMENTED]` | `MemeCard.tsx` (`onPointerDown` with debounce guard) |
| **Mobile App (APK)** | Neo-Brutalist Share Sheet with 6 SVGs | `[IMPLEMENTED]` | `ShareModal.tsx` (WhatsApp, Insta, FB, X, TG, Discord) |
| **Mobile App (APK)** | Scoped MediaStore Native Java Bridge | `[IMPLEMENTED]` | `MainActivity.java` (`Pictures/Meme Capsule`) |
| **Mobile App (APK)** | Targeted Social Share Intent Bridge | `[IMPLEMENTED]` | `MainActivity.java` (`shareImageToApp`) |
| **Mobile App (APK)** | Meme Vault (Favorites) & Mood Boards | `[IMPLEMENTED]` | `src/App.tsx`, `CreateBoardModal.tsx`, `UnpinModal.tsx` |
| **Mobile App (APK)** | Settings, Privacy & History Erasure Page| `[IMPLEMENTED]` | `src/App.tsx` (`activeTab === 'settings'`, full history wipe) |
| **Mobile App (APK)** | AdMob Interstitials & Rewarded Drops | `[IMPLEMENTED]` | `@capacitor-community/admob` |
| **Mobile App (APK)** | In-App Purchases (3 Packs: Ads ₹199, Boards ₹49, Combo ₹199) | `[IMPLEMENTED]` | `@capgo/native-purchases` (`StoreScreen.tsx`) |
| **Mobile App (APK)** | UGC Reporting & Local Blocklist | `[IMPLEMENTED]` | `ReportModal.tsx` + `localStorage('reported_memes')` |
| **Promo Web (`.wtf`)** | Official Multi-Page Site (`memecapsule.wtf`)| `[IMPLEMENTED]` | React 19, Vite 8, React Router v7, GitHub Pages |
| **Promo Web (`.wtf`)** | Interactive Live Drop Preview Simulator | `[IMPLEMENTED]` | `MemePreview.tsx` (upfront 10-meme FIFO prefetch buffer) |
| **Promo Web (`.wtf`)** | Conversion Lockout Bumper | `[IMPLEMENTED]` | Bumper overlay with Play Store UTM tracking |
| **Promo Web (`.wtf`)** | 3D Interactive Phone Mockups (WebP) | `[IMPLEMENTED]` | `Screenshots.tsx` (5 authentic WebP captures + lightbox) |
| **Promo Web (`.wtf`)** | Kage Atmospheric UI (Preloader, Cursor) | `[IMPLEMENTED]` | `Preloader.tsx`, `CustomCursor.tsx`, `ScrollRail.tsx` |
| **Promo Web (`.wtf`)** | How It Works & Transparency (`/how-it-works`)| `[IMPLEMENTED]` | `HowItWorksPage.tsx` & `HowItWorksDetail.tsx` |
| **Promo Web (`.wtf`)** | Dedicated About & Team Pages | `[IMPLEMENTED]` | `/about` (entity overview, quick facts, official channels; Press Kit removed for future redesign), `/team` |
| **Promo Web (`.wtf`)** | Standalone 15-Question FAQ Route (`/faq`) | `[IMPLEMENTED]` | `FAQPage.tsx`, `faq.ts` (Rich snippet accordions) |
| **Promo Web (`.wtf`)** | Resend Edge API Contact Function | `[IMPLEMENTED]` | `functions/api/contact.ts` + `ContactForm.tsx` |
| **Promo Web (`.wtf`)** | Google AdSense Unit `meme1` | `[IMPLEMENTED]` | `AdBanner.tsx` (`slot 6291908699`, deferred load) |
| **Promo Web (`.wtf`)** | Deterministic Static Prerender (6 Routes) | `[IMPLEMENTED]` | `vite-plugin-prerender` + per-route SEO injection |
| **Edge Backend** | Serverless Edge API on Cloudflare Pages | `[IMPLEMENTED]` | `functions/api/random-meme.ts`, `daily-meme.ts`, `app-config.ts`, etc. |
| **Edge Backend** | Remote Android App Version Gate & Play Console 24h Sync | `[IMPLEMENTED]` | `functions/api/app-config.ts`, `functions/api/admin/app-config.ts`, `functions/api/admin/app-config/sync-play.ts`, `functions/_shared/appConfig.ts`, `functions/_shared/playConsole.ts`, `d1/migrations/044_app_config.sql`, `d1/migrations/045_app_config_play_sync.sql`, `.github/workflows/play-console-sync.yml`, `src/admin/AppConfigPanel.tsx` |
| **Edge Backend** | Cloudflare D1 SQLite Database (`000`–`033` migrations) | `[IMPLEMENTED]` | `d1/migrations/` (5-state corpus, single AI judge, rolling batches, Drive ledger, analytics) |
| **Edge Backend** | 5-State Mutually Exclusive Corpus & Single Writer | `[IMPLEMENTED]` | `functions/_shared/corpus.ts`, `intake.ts`, `scripts/check-state-writers.ts` |
| **Edge Backend** | Cloudflare R2 Media Bucket (`env.MEMES_BUCKET`) | `[IMPLEMENTED]` | `wrangler.toml`, zero egress public CDN |
| **Edge Backend** | Multi-Judge Consensus Portal (`/curate`) | `[IMPLEMENTED]` | `src/curate/CurateApp.tsx` (3 Human Judges + 1 AI Judge `ai-judge`) |
| **Edge Backend** | SuperAdmin Arbitration Dashboard | `[IMPLEMENTED]` | `src/curate/super/CurateSuperDashboard.tsx` |
| **Edge Backend** | Admin Console, Shared 5-State Cards & Notifications (`/admin`)| `[IMPLEMENTED]` | `src/admin/AdminApp.tsx`, `CorpusCategoryCards.tsx`, `AutomationLogsTab.tsx` |
| **Edge Backend** | Durable Rolling 1k Batches, Drive Bridge & AI Bot | `[PAUSED BY OWNER]` | `drive-bridge.ts`, `bot-status.ts`, `autonomous-curator.yml` (`AUTOMATIONS_GLOBALLY_PAUSED = true`) |
| **Edge Backend** | Analytics D1 Read Budget Optimization (PR #24) | `[IMPLEMENTED]` | Direct `received_at` indexes, rollup today totals, 300s `ANALYTICS_KV` TTL |
| **Edge Backend** | Token-Gated Moderation Dashboard (`/reports`)| `[IMPLEMENTED]` | `functions/reports.ts` (permanent removal and blacklist actions) |
| **Edge Backend** | Multimodal AI Pre-Curator Loop (`/ai-judge` & `/curate`)| `[IMPLEMENTED]` | Gemini / NVIDIA NIM Vision via `judge4` + `/api/curate/failures` retry modal |
| **Edge Backend** | Telemetry Recalculation Engine | `[IMPLEMENTED]` | `functions/api/admin/analytics/recalculate.ts` |
| **Discontinued UI** | Legacy Pastel Landing UI (`App.tsx`) | `[REMOVED]` | Removed from backend repo; default route `/` is `/curate` |
| **Discontinued Web** | Giscus / Formspree Contact Dependencies | `[REMOVED]` | Migrated to Cloudflare Pages Functions + Resend API |
| **Discontinued Web** | Stacking Card Scroll Animation | `[REVERTED]` | Replaced with authentic Kage scroll reveal |

---

## 8. DISCREPANCY RECONCILIATION, KNOWN LIMITATIONS & RESOLVED ISSUES

### 8.1 Resolved Architectural Issues
1. **The 164 vs 111 SuperAdmin Discrepancy (RESOLVED):**
   - *Previous state:* Superadmin showed `AUTHORITATIVE RESOLVED (164)` summing both keep (111) and excluded (53), while `/admin` showed `111 Active`.
   - *Resolution:* Superadmin KPI card now displays `111` (in `#34C759` green) matching `/admin Active`, with a dedicated `53 EXCL` badge.
2. **Archived vs Excluded Ambiguity (RESOLVED - Migration 012):**
   - *Previous state:* Both excluded memes (53) and uncurated backlog items (4,947) were lumped together into `status = 'archived'`.
   - *Resolution:* Added `curation_status` column to `memes`. Backfilled `curation_status = 'keep'` (111), `'excluded'` (53), and `NULL` (4,947). Added dedicated `[EXCLUDED]` filter tab and red badge to `/admin`.
3. **Drift Between `status` and `is_active` (RESOLVED - Migration 011):**
   - *Previous state:* 11 rows had mismatched `status` and `is_active` flags.
   - *Resolution:* Enforced $\text{status} = \text{'active'} \iff \text{is\_active} = 1$ across all 5,111 memes.
4. **Placeholder Screenshots on `memecapsule.wtf` (RESOLVED):**
   - *Previous state:* External placeholder generator URLs (`via.placeholder.com`).
   - *Resolution:* Replaced with 5 authentic Android app screenshots in modern WebP + JPEG format with 3D tilt and lightbox zoom.
5. **SPA Subpage 404 Routing on GitHub Pages (RESOLVED):**
   - *Previous state:* Reloading `/about` or `/privacy` returned 404 errors.
   - *Resolution:* Added `vite-plugin-prerender` with deterministic `ReactSSRRenderer` and a fallback `privacy.html`.
6. **Card Touch Responsiveness During Gestures (RESOLVED):**
   - *Previous state:* Touch clicks on card buttons were swallowed by `@use-gesture/react`.
   - *Resolution:* Switched overlay buttons to `onPointerDown`/`onTouchStart` with debounce timestamp guards and `pointer-events-none` on SVG icons.
7. **Service Worker Clashing in Android WebView (RESOLVED):**
   - *Previous state:* Old `sw.js` caused `Failed to fetch` errors inside Capacitor WebViews.
   - *Resolution:* Service worker registration was explicitly disabled in the mobile client.

### 8.2 Critical Engineering Constraints
1. **Tailwind CSS v4 Spacing Token Collision:**
   - In Tailwind CSS v4, custom `--spacing-*` tokens cause classes like `max-w-md` to resolve to `24px` instead of `28rem`. Always use explicit pixel widths (e.g. `max-w-[460px]`).
2. **Public Spawn Inner Join Requirement:**
   - Public APIs (`/api/random-meme`, `/api/daily-meme`) MUST enforce `INNER JOIN meme_curation_final f ON m.id = f.meme_id WHERE f.corpus_status = 'keep'`. Never bypass this gate.
3. **Zero Runtime Permissions on Android 10+:**
   - Media downloads must continue using Android `MediaStore.Images.Media` via the native Java bridge. Do not request legacy `WRITE_EXTERNAL_STORAGE` permissions.

---

## 9. PROJECT TERMINOLOGY & MASTER GLOSSARY

- **Capsule:** The conceptual unit of content delivery in Meme Capsule — a sealed container that must be opened.
- **Spawn / Drop:** The act of dispensing a single meme from the cloud library.
- **HIT ME:** The primary arcade action button.
- **Meme Vault:** The user's offline collection of favorited memes stored on their device.
- **Mood Board ("Pinned Energy"):** A user-created thematic binder (e.g., "Workplace Chaos") grouping selected memes.
- **4-Card 3D Spring Stack:** The interactive physical card deck powered by `@react-spring/web` and `@use-gesture/react`.
- **FIFO Prefetch Buffer:** An in-memory queue maintaining 7 pre-validated memes for zero-latency swiping.
- **Instant-Touch Overlay:** Action buttons executing on `onPointerDown`/`onTouchStart` with debounce guards.
- **Neo-Brutalist Share Sheet:** Custom bottom sheet featuring live thumbnail preview, auto-attached Play Store link, and 6 animated social media SVGs.
- **MediaStore Bridge:** The native Android Java interface `window.MemeCapsuleAndroid` in `MainActivity.java` streaming media directly into `Pictures/Meme Capsule`.
- **Layer 0 Curation:** High-speed, keyboard-driven human screening (`K`, `E`, `D`, `L`) of raw meme corpora.
- **SuperAdmin Arbitration:** The process where a senior curator resolves diverging multi-judge votes into an authoritative consensus record in `meme_curation_final`.
- **3-Tier Partitioning:** The database architecture segregating memes into `Active (Keep)` (111), `Superadmin Excluded` (53), and `Uncurated Backlog` (4,947) via `curation_status`.
- **Content Blacklist:** Permanent platform ban table (`content_blacklist`) used by moderators to suppress unsafe media.
- **Under the Hood:** Section 04.5 on the website providing honest architectural transparency.
- **Bumper:** The modal locking web preview after 10 drops to encourage Google Play app downloads.
- **Acid / Glitch Theme:** The alternative CRT scanline and high-saturation website theme (`html.theme-glitch`).

---

## 10. CONTENT STRATEGY, ONE-LINERS & COPY KIT

### 10.1 Short & Punchy One-Liners
- **Under 10 Words:** Random memes. One tap. Zero algorithms.
- **Under 30 Words:** Meme Capsule is a free Android app that delivers hand-curated random memes with one tap. No feed, no algorithm, just pure meme chaos.
- **Under 80 Words:** Meme Capsule is an anti-algorithm entertainment app for Android that delivers hand-curated memes from a library of thousands of vetted images, supplemented by an auxiliary Reddit stream. Users tap one button to open a capsule — there is no algorithm, no tracking, and no endless scrolling. Memes can be saved to a personal offline vault, organized into mood boards, shared to any messaging app, or downloaded directly to the phone gallery.

### 10.2 Technical Pitch (For Developers / AI Agents)
> *Meme Capsule is a cross-platform content delivery ecosystem combining a Capacitor 8 native Android application (featuring a zero-permission Java MediaStore bridge and 4-card 3D perspective spring stack), a Cloudflare Pages serverless edge backend querying Cloudflare D1 SQLite and R2 object storage with zero egress fees and 3-tier status partitioning, a multimodal vision AI pre-judging pipeline (Gemini Vision and NVIDIA NIM Llama 3.2 11B Vision), and a multi-page neo-brutalist React web presence with deterministic static prerendering.*

---

## 11. AI AGENT PORTABLE HANDOFF PROMPT

> [!NOTE]
> Copy and paste this block into any prompt to give a new AI coding agent complete, unhallucinated operating context for Meme Capsule across all three codebases.

```text
=== PORTABLE CONTEXT: MEME CAPSULE (ALL THREE CODEBASES) ===
APP NAME: Meme Capsule
PACKAGE ID: com.meme.capsule
CURRENT ANDROID VERSION: v3.7 (versionCode 28)
OFFICIAL WEBSITES: https://memecapsule.wtf (Web Platform) | https://meme-capsule-eww.pages.dev (Edge Backend)
DEVELOPERS & LEADERSHIP:
- Anmol Verma (GitHub: editorav010-dev)
  Lead Backend Developer: Full backend engineering, serverless architecture, core algorithms, AI tools, security, curation, and all admin systems.
- Pratham Pandey (GitHub: bbethical010-glitch)
  Lead Frontend Developer & Original Ideator: Founding concept, APK, web platform (memecapsule.wtf), app theme, typography, UI/UX, Java Android bridge, MediaStore integrations, client build setup.
- Faraz Ahmed
  Social Media & Marketing Lead: Social handles, content planning, niche analysis, scripting, quality control, and marketing campaigns.
Official App Email (User Support & Marketing): support@memecapsule.wtf
Social Media:
  Instagram: https://www.instagram.com/capsule.meme/
  X: https://x.com/memecapsule_
  Threads: https://www.threads.com/@capsule.meme

ECOSYSTEM STRUCTURE:
1. PUBLIC MOBILE APP (com.meme.capsule - v3.7 / versionCode 28):
   - Tech: React 19, TypeScript, Vite 6, Tailwind CSS v4, Capacitor 8 Android container.
   - Core UX: 4-card 3D perspective spring deck (@react-spring/web, @use-gesture/react), 12-meme rolling FIFO prefetch buffer (STACK_BATCH_SIZE = 10, PIPELINE_TARGET_SIZE = 12) with 60%-70% stack consumption prefetch trigger (STACK_PREFETCH_CONSUMPTION_RATIO = 0.6 / FIFO_REFILL_TRIGGER_SIZE = 4) and streaming per-meme enqueueing (enqueueMemeToFifo + advanceInlineWithoutLoadingScreen so viewing flow never breaks with a full-screen loading screen), zero floating action buttons over the Meme Box, and horizontal 4-column CTA row (nav#ctaRow, max-w-[356px] w-full mt-3.5) directly below the Meme Box: LIKE (#FF2A85) -> VAULT (#A855F7) -> PIN (#FACC15) -> MORE (⋮) (#00E5FF) with translate(3px, 3px) active press, ink-spread ripple (@keyframes inkSpread), 6-tick radial shockwave bursts (@keyframes burstSparks), and pop icon animations (@keyframes neoBurst). Tapping MORE opens #moreMenu (w-48 bg-white border-4 border-black) containing SHARE (#A855F7), DOWNLOAD (#FACC15), and REPORT (#FF2A85).
   - Google Play Rating Feature (RatingModal.tsx - v3.6): Interval-based rating prompt (first triggers at >= 8 memes viewed, then every 15 memes). Features a Neo-Brutalist 5-star interactive rating deck with dynamic reaction labels ("GOD-TIER DANKNESS!", "CERTIFIED BANGERS!", etc.). Redirects to Google Play Store via native bridge `openPlayStoreListing()` (`market://details?id=com.meme.capsule` with fallback to `https://play.google.com/store/apps/details?id=com.meme.capsule`) and sets `meme_capsule_rating_completed = 'true'` so it permanently never pops up again once feedback is registered. Provides a 24-hour deferral option (`REMIND ME IN 24 HOURS`) setting `meme_capsule_rating_deferred_until`. Also includes a manual trigger button in App Settings under "MEMBERSHIP & APP GUIDE".
   - Smart Session Lifecycle (Background App-Switch Retention vs Cold-Start Homepage Reset - v3.2): Uses `sessionStorage` (`meme_capsule_active_session_v1`), a short-lived 2-minute external share handoff token (`meme_capsule_share_handoff_v1`), and native Android process/task state detection (`window.MemeCapsuleAndroid.shouldRestoreRunningSession()` + `meme-capsule-reset-to-home` in `MainActivity.java`). Switching between running apps or sharing to external apps preserves the exact loaded meme and 12-meme FIFO queue, whereas removing/closing the app from running background applications in Android Recents and reopening it starts fresh on the Homepage (`screen = 'waiting'`, `activeTab = 'home'`).
   - Top-Left Header & Settings Dismissal: Removed the leaf/seed badge (🌱 1) from the top-left header and replaced it with a redesigned Neo-Brutalist Settings icon button (#1c1c1e / #A855F7, 2px solid #000, 2.5px 2.5px 0px #000). Replaced the redundant large gear square on the top right of APP SETTINGS with a Neo-Brutalist [X] Close Button, and enabled top-left header re-tap toggle, backdrop tap-to-dismiss, and Android hardware back dismissal.
   - Viral Sharing: Persistent Share Sheet Ribbon sits 100% flush (0px breathing space) on the top border of the 3-tab bottom navigation dock (bottom: calc(60px + max(env(safe-area-inset-bottom, 0px), 16px))). Expands smoothly over 320ms cubic-bezier(0.16, 1, 0.3, 1) from behind the dock, supports Instagram-style 0-latency 1:1 finger drag-to-dismiss (26% height / 0.5px/ms velocity threshold), and removes both the 5 technical/debug labels and the visible dark promotional text preview box from the frontend while preserving 100% of the promotional message + Play Store link payload on clipboard and share intents.
   - Native Java: MainActivity.java injects "window.MemeCapsuleAndroid" for Scoped MediaStore gallery saving (Pictures/Meme Capsule), Play Store listing intent (openPlayStoreListing), and targeted intent sharing (shareImageToApp).
   - Collections, Settings & Monetization: Meme Vault (free limit 20, Pro unlimited), Mood Boards, dedicated Settings & History page (Privacy Policy v1.1, 4 granular history/data erasure controls, feed/buffer/shake toggles), AdMob screen transition interstitials (30s cooldown between Vault, Settings, Boards, Home; zero interruptions during meme scrolling), In-App Purchase (3 focused packs: Remove Ads ₹199, Unlimited Mood Boards ₹49, Combo Pack ₹199).

2. PUBLIC WEB PLATFORM (memecapsule.wtf):
   - Tech: React 18, Vite 5, Tailwind CSS v3, React Router DOM v6, static HTML prerendering (vite-plugin-prerender with ReactSSRRenderer) on GitHub Pages.
   - Core Features: Live Drop Simulator (upfront 10-meme FIFO prefetch buffer + lockout bumper with Play Store UTM tracking), 3D interactive phone mockups (5 authentic WebP captures + lightbox zoom), Kage atmospheric UI (Preloader, CustomCursor, GrainOverlay, Vignette, ScrollRail), Section 04.5 Under the Hood, /about (entity overview, quick facts & official channels; Press Kit removed), /privacy policy, Resend edge contact form, Google AdSense unit meme1 (slot 6291908699, ca-pub-2093403233028868), and SEO/GEO (llms.txt, Schema.org).

3. SERVERLESS EDGE BACKEND & INTERNAL WORKBENCHES (meme-capsule-eww.pages.dev - This Repo):
   - Tech: Cloudflare Pages Functions + Standalone Cron Workers (`workers/`) + Google Apps Script Bridge + GitHub Actions Curator, Cloudflare D1 (SQLite with additive migrations through 033), Cloudflare R2 (bucket memes bound as `MEMES_BUCKET`, $0.00 egress).
   - 5-State Mutually Exclusive Corpus (`draft`, `archive`, `active`, `conflict`, `excluded`):
     * Strictly managed through single authoritative state writer (`functions/_shared/corpus.ts::transitionMeme`) and single intake entry (`functions/_shared/intake.ts::intakeMeme`). Judge 5 permanently retired in Migration 027; 3 Human Judges + 1 active AI Judge (`ai-judge` / `user-judge4`).
   - Autonomous Apps Script + GitHub Actions Pipeline (CURRENTLY HARD-PAUSED BY OWNER):
     * `functions/_shared/rollingBatch.ts`, `driveDedup.ts`, `aiVisionEvaluator.ts`, `drive-bridge.ts`, `bot-status.ts`, `scripts/apps-script/meme-capsule-drive-sync.gs`, `.github/workflows/autonomous-curator.yml`.
     * HARD PAUSE ACTIVE (`AUTOMATIONS_GLOBALLY_PAUSED = true`): Scheduled cron (`autonomous-curator.yml` `if: false`), Apps Script bridge (`423`), and auto AI loops short-circuit BEFORE any D1 query (0 D1 reads/writes) until explicitly re-enabled by the owner.
   - Analytics D1 Read Budget Optimization (PR #24):
     * Live analytics endpoints filter directly on indexed `received_at` and read today's totals from `android_live_minute` / `android_live_presence`; `ANDROID_ANALYTICS_TTL` raised to `300s` and `workers/analyticsAggregator.ts` skips unchanged legacy `meme_events` full scans (max 6h staleness).
   - Internal Tools (Neo-Brutalist dark theme #121212, Anton/Oswald fonts):
     * /curate & /categorise: Multi-judge consensus curation (3 Human Judges govern consensus; sole active AI Judge `judge4` runs advisory pre-evaluations and Inspectable Failures Modal `/api/curate/failures`), keyset cursors, Layer 0 keyboard shortcuts, and SuperAdmin conflict arbitration.
     * /admin: Grouped Collection/Curation/Operations navigation, 5-state `CorpusCategoryCards`, Add Memes (Drive Automation Control Panel + Manual Bulk Upload), paginated R2 sync + Machine 7 ghost purge (`reconcile-r2`), SQL runner, Push Notifications, and Live Notifications & Automation Logs. Legacy Admin Analytics UI remains retired while Android analytics backend/cron remain active.
     * /reports: Token-gated moderation dashboard for user-flagged memes (permanent removal / blacklist / mark NSFW).
     * /ai-judge: Multimodal vision loop for pre-curation recommendations.
   - Note: Old pastel root landing UI (App.tsx, styles.css) has been REMOVED. Default route / serves <CurateApp />.

CRITICAL RULES & CONSTRAINTS:
1. STRICT INTEGRITY: The public spawn query strictly requires INNER JOIN on meme_curation_final WHERE corpus_status = 'keep'. Unfinalized or excluded memes must never spawn.
2. NO ALGORITHMS: The public delivery philosophy is anti-algorithmic serendipity. Never add recommendation algorithms.
3. TAILWIND V4 GOTCHA: In Tailwind v4, custom --spacing-* tokens cause max-w-md to resolve to 24px. Always use explicit pixel widths (e.g. max-w-[460px]).
4. CLEAR CODEBASE BOUNDARIES: Maintain strict separation between Mobile APK, Promo Web, and Edge Backend.
=========================================================
```
