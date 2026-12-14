# Store listing draft — E-Tarkari mobile (T10.10, payment copy T11.06)

Drafted 2026-12-14 for the Android pilot (Google Play first; App Store
copy reuses the same text). Nothing here is submitted: every
`OWNER ACTION` must be supplied by the account owner before a listing
can be created. No URLs, accounts or contacts are invented — where a
store requires one, the placeholder says so. Nepali copy is
machine-written and unreviewed, like the app dictionaries (T11.08
reviews both together).

App identity (from `apps/mobile/app.json`, do not diverge):
name **E-Tarkari**, Android package / iOS bundle id
**`np.etarkari.app`**, version **1.0.0**, icon
`apps/mobile/assets/icon.png` (1024×1024).

## Listing copy — English

- **App name (30 chars max):** `E-Tarkari — Fresh Vegetables` (28)
- **Short description (80 chars max):**
  `Fresh vegetables from nearby stores, delivered to your door. Pay cash on delivery.` — trim to
  `Fresh vegetables from nearby stores, delivered. Cash on delivery.` (66)
- **Full description:**

  > E-Tarkari brings fresh vegetables from stores near you to your
  > door. Browse nearby stores, see today's prices and offers, order
  > by weight, and pay cash on delivery or from your wallet.
  >
  > • Stores that actually deliver to your area, with delivery fees
  > shown before you order
  > • Order by weight with clear per-unit prices — no surprises at
  > the door
  > • Cash on delivery or wallet payment, with a delivery code only
  > you know
  > • Track your order from confirmation to handover
  > • Favourites, saved addresses, order history, easy reordering
  > • Returns and reviews when something is not right
  > • Full English and Nepali — switch any time
  >
  > Riders: the same app carries the rider flow — apply with your
  > documents, go online when you are ready, accept deliveries,
  > collect cash on delivery, and track earnings and payouts.
  >
  > Freshness, delivered daily.

- **Keywords / tags:** vegetables, tarkari, grocery, fresh produce,
  delivery, Nepal, cash on delivery, local stores, rider
- **Category:** Shopping (Play) / Shopping (App Store); secondary
  Food & Drink is not used — this is grocery retail, not prepared food.
- **Content rating:** everyone / 4+ expected (no user-generated public
  content, no gambling, no ads). OWNER ACTION: complete the store
  questionnaires; answers below feed them.

## Listing copy — नेपाली (Nepali)

- **एपको नाम:** `E-Tarkari — ताजा तरकारी`
- **छोटो विवरण:**
  `नजिकका पसलबाट ताजा तरकारी, घरमै डेलिभरी। सामान पाएपछि नगद तिर्नुहोस्।`
- **विस्तृत विवरण:**

  > E-Tarkari ले तपाईंको नजिकका पसलका ताजा तरकारी तपाईंको ढोकासम्म
  > ल्याउँछ। नजिकका पसल हेर्नुहोस्, आजको मूल्य र अफर थाहा पाउनुहोस्,
  > तौलअनुसार अर्डर गर्नुहोस्, र सामान पाएपछि नगद वा वालेटबाट
  > तिर्नुहोस्।
  >
  > • तपाईंको क्षेत्रमा साँच्चै डेलिभरी गर्ने पसलहरू, अर्डर गर्नुअघि नै
  > डेलिभरी शुल्कसहित
  > • तौलअनुसार अर्डर, स्पष्ट एकाइ मूल्य — ढोकामा कुनै अचम्म छैन
  > • सामान पाएपछि नगद वा वालेट भुक्तानी, तपाईंलाई मात्र थाहा हुने
  > डेलिभरी कोडसहित
  > • अर्डर पुष्टिदेखि हस्तान्तरणसम्म ट्र्याकिङ
  > • मनपर्ने सामान, सुरक्षित ठेगाना, अर्डर इतिहास, सजिलो पुनःअर्डर
  > • केही नमिलेमा फिर्ता र समीक्षा
  > • पूर्ण अङ्ग्रेजी र नेपाली — जुनसुकै बेला बदल्नुहोस्
  >
  > राइडरहरूका लागि: यही एपमा राइडर प्रवाह पनि छ — कागजातसहित आवेदन
  > दिनुहोस्, तयार हुँदा अनलाइन जानुहोस्, डेलिभरी स्वीकार्नुहोस्,
  > सामान पाएपछि नगद उठाउनुहोस्, र आम्दानी तथा भुक्तानी हेर्नुहोस्।
  >
  > ताजगी, हरेक दिन डेलिभरी।

- **कुञ्जी शब्दहरू:** तरकारी, tarkari, किराना, ताजा उत्पादन, डेलिभरी,
  नेपाल, नगद भुक्तानी, स्थानीय पसल, राइडर

## Online-payment copy — conditional, do not use while disabled

The client handoff landed at T11.06: the app offers eSewa/Khalti
checkout and wallet top-up **only when the deployment enables the
provider** (public config flags). The listing copy above therefore
claims cash on delivery + wallet only, and must keep doing so for
the COD pilot — promising online payment the build cannot take is
a store-review and customer-trust failure. Only after a provider
is enabled in production (sandbox proof first,
`runbooks/providers.md`) may the owner swap in the lines below,
and only for the provider(s) actually enabled:

- EN short description becomes:
  `Fresh vegetables from nearby stores, delivered. Cash, wallet, eSewa or Khalti.`
  (name only the enabled provider if just one is live)
- EN full description: replace "pay cash on delivery or from your
  wallet" with "pay cash on delivery, from your wallet, or online
  with eSewa/Khalti", and the bullet "Cash on delivery or wallet
  payment" with "Cash on delivery, wallet, or online payment
  (eSewa/Khalti)".
- नेपाली: छोटो विवरणमा "सामान पाएपछि नगद, वालेट, eSewa वा Khalti
  बाट तिर्नुहोस्।" र विस्तृत विवरणमा सोहीअनुसार "सामान पाएपछि नगद,
  वालेट वा अनलाइन (eSewa/Khalti) भुक्तानी" — सक्रिय प्रदायकको नाम
  मात्र राख्ने।
- Keywords add `esewa, khalti` (नेपाली: `eSewa, Khalti`) only for
  enabled providers.
- Screenshot 4 (cart + checkout) is re-captured showing the
  enabled method selected; the COD screenshot stays valid while
  COD is offered.
- Data-safety: add the payment-provider sharing row below in the
  same submission that first claims online payment.

## Screenshots checklist (capture on the pilot device, Nepali first)

Play needs 2–8 phone screenshots (min 320px, 16:9 or 9:16); capture
the Nepali set first (pilot language), then the same screens in
English for the en listing. Use seeded/pilot data with no real
customer names, phone numbers or addresses visible.

1. Customer home — banners, categories, nearby stores (Nepali).
2. Store catalog — prices/offers, add-to-cart.
3. Product detail — weight stepper, price.
4. Cart + checkout — quote, delivery fee, COD selected.
5. Order confirmation/tracking — status timeline (delivery code
   hidden or a demo code, never a real one).
6. Orders list / wallet.
7. Rider home — online toggle, today's earnings, COD due.
8. Rider current delivery — pickup/drop steps (masked phone).

Also required by the stores, not yet produced:
feature graphic 1024×500 (Play) from the brand mark on cream
`#FAF7F0`; OWNER ACTION: approve the final artwork. The 512×512
Play icon can be downscaled from `assets/icon.png` (1024×1024).

## Data-safety / privacy answers (draft, from actual behaviour)

What the app collects and why — each row is a real flow in
`apps/mobile`, not boilerplate:

| Data                                                   | Collected                                                                                                                                         | Shared                                                                                                       | Purpose                                                    |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Phone number                                           | Yes (OTP login; stored masked in UI, last-4)                                                                                                      | No                                                                                                           | Account, order contact                                     |
| Name                                                   | Yes (signup/profile)                                                                                                                              | First name to the assigned rider at delivery                                                                 | Account, handover                                          |
| Delivery addresses                                     | Yes (customer-saved)                                                                                                                              | Drop address to assigned rider/store for the order                                                           | Delivery                                                   |
| Precise location                                       | Customer: only when they tap to set a pin. Rider: while online/on a delivery, app open (background streaming is a recorded gap, phase10-notes §7) | Rider position to the customer tracking that order; customer pin never shown to stores beyond serviceability | Nearby stores, dispatch, tracking                          |
| Order history, wallet ledger                           | Yes                                                                                                                                               | Store/rider see their own orders only                                                                        | Fulfilment, refunds                                        |
| Photos                                                 | Only user-picked return evidence / rider documents                                                                                                | No (rider documents are private; admin review only, signed URLs never reach the app)                         | Returns, rider KYC                                         |
| Government ID / licence numbers + document images      | Riders only, at onboarding; numbers masked after submit                                                                                           | No                                                                                                           | Rider verification (KYC)                                   |
| Payout account reference                               | Riders, per payout request; stored encrypted, shown masked                                                                                        | Payment provider only when a payout is processed (OWNER ACTION: confirm provider wording once chosen)        | Rider payouts                                              |
| Push token + platform                                  | Yes, after permission (asked after first order/assignment, never at install)                                                                      | Push provider (Expo/FCM/APNs) once credentials exist                                                         | Order/delivery notifications                               |
| Device/app info                                        | Platform, app version, language in the login `deviceInfo` string                                                                                  | No                                                                                                           | Support, force-update gate                                 |
| Payment provider data (only when eSewa/Khalti enabled) | Amount, payment/order reference sent to the provider the customer chooses at checkout/top-up; no card data ever touches the app or API            | eSewa and/or Khalti, only for the payment the customer starts                                                | Online payment; omit this row while providers are disabled |

- **No advertising, no analytics SDK, no data sale, no third-party
  tracking** in the current build. If T11 adds crash reporting
  (Sentry is validated-but-unused today), this table and both store
  forms must be updated in the same change.
- **Encryption in transit:** HTTPS to the API in preview/production
  (the development profile's `http://localhost:4000` never ships).
- **Account deletion:** in-app account deletion exists (profile →
  delete; sessions revoked, account anonymised). OWNER ACTION:
  Play also requires a web deletion-request URL — supply the real
  URL once the production site is live; do not invent one here.
- **Privacy policy URL:** the policy page exists since T11.08 at
  `/{en,ne}/privacy` on the web store (draft pending sign-off,
  `policy-signoff.md` §4; the table above is its factual basis).
  OWNER ACTION — once the production domain exists and the draft
  is signed off, paste the real URL into both listings. The app
  must not be submitted without it.
- **Support contact:** OWNER ACTION — support email (and phone if
  offered) for both listings; the in-app support copy reads the
  number from platform settings, so the listing and the app must be
  given the same value.
- **Target audience / age:** adults ordering groceries and riders
  applying to work; not directed at children. OWNER ACTION: confirm
  the rider minimum-age policy wording for the questionnaires.

## Submission placeholders (owner actions, in order)

1. Create/confirm the EAS account + project (`eas init` writes
   `extra.eas.projectId` and the owner slug — phase10-notes §10).
2. Set `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WEB_URL` (legal-page
   links, T11.08) in the EAS `preview` and `production`
   environments to the real API and web origins.
3. Google Play developer account + service-account key for
   `eas submit` (key file stays out of the repo); Apple Developer
   account + App Store Connect app for the iOS build when it stops
   being non-launch-blocking.
4. Privacy policy URL, support email, deletion-request URL (above).
5. Screenshots + feature graphic from the pilot device (above).
6. FCM `google-services.json` / APNs key for push, with the
   `expo-notifications` package + plugin (phase10-notes §2).
