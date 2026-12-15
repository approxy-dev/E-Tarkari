# Nepali copy review packet (T11.08)

**Status: NOT REVIEWED.** Every Nepali string in this project was
machine-written. The automated audit below proves objective
properties (parity, placeholders, no untranslated leftovers,
glossary consistency); it cannot judge whether a sentence reads
naturally, uses the right register, or would confuse a customer in
Kathmandu. That judgement needs a native speaker. This packet is
everything that reviewer needs, in priority order, so the review
can happen in sittings and merge incrementally. Roadmap §13
T11.08 acceptance ("signed-off copy merged") stays open until the
sign-off checklist at the bottom is complete.

Date prepared: 2026-12-14. Dictionary size at preparation:
**3,176 keys** in each of
`packages/shared/src/i18n/locales/{en,ne}.json` (3,109 before the
T11.08 legal pages added 67), plus the OTP SMS templates in
`apps/api/src/sms/sms.templates.ts` and the store-listing copy in
`docs/store-listing.md`.

## 1. What the automated audit already proved

Run it any time: `pnpm shared:audit-i18n` (also in CI;
`packages/shared/scripts/audit-i18n.mjs`, tests in
`packages/shared/src/i18n/audit-i18n.test.ts`). At preparation:

- Key parity en ↔ ne: **3,176 = 3,176**, no empty strings, no
  double spaces, placeholder sets identical on every key.
- Devanagari coverage: **3,156** Nepali strings contain
  Devanagari; the other **20** are allowlisted with reasons in
  the script (language names, `eSewa`/`Khalti`, format
  placeholders like `YYYY-MM-DD`, pure-interpolation lines).
  There are **zero untranslated English leftovers** by that
  definition — but a string can be Devanagari and still be wrong,
  which is the reviewer's job.
- Notification templates: **34** templates, each with title +
  body in both languages; param names are pinned to the API
  catalog (`apps/api/src/common/notifications/notification-catalog.ts`)
  by its unit test.
- Defects found and fixed in T11.08 (19): `स्टोर` → `पसल` (1,
  the only non-`पसल` store), currency mark `रू {amount}` →
  `रु {amount}` (9 notification bodies; `रू` is the plural
  suffix, the wallet copy already used `रु`), English `Rs.` →
  `Rs` (9, matching `formatMoney`). The audit now fails CI if
  any of these variants returns.
- Formatting consistency fix: notification bodies rendered
  numeric params (amount, order number, distance, quantity) in
  ASCII digits inside Nepali sentences — the one surface that
  did. `renderNotification` now localises those digits (and the
  distance unit: `km` → `किमि`, `m` → `मिटर`) for Nepali.
  Stored params stay ASCII.

## 2. Review order (highest risk first)

Review in this order; each sitting can merge on its own. Counts
are dictionary keys unless noted.

1. **OTP + sign-in** (~25 keys + 2 SMS templates). A confusing
   OTP message locks every customer out. The SMS bodies are in
   `apps/api/src/sms/sms.templates.ts` — Nepali must stay under
   **70 UTF-16 code units** or every login SMS bills double
   (the test enforces it; current body is 66–68 with a 6-digit
   code). Dictionary: `auth.*`, `web.auth.*`, `console.auth.*`,
   `mobile.*` sign-in strings, `validation.*`.
2. **Money** (~395 keys mention Rs/refund/wallet/commission/
   fees/COD/payout/settlement). Wrong money copy is a trust and
   dispute problem. Especially: `notifications.*` money bodies
   (9), `web.checkout.*`, `web.account.wallet.*`,
   `web.orders.*` refund/return lines, `console.platform.settings.*`
   commission/tolerance help, rider earnings/payout copy.
3. **Legal pages** (65 keys, `web.legal.*` — terms, privacy,
   refund/COD, added T11.08, also unreviewed). Review together
   with Boss/legal sign-off (`docs/policy-signoff.md`); the
   Nepali must say the same thing as the English, especially
   the 5% weighing tolerance, refund destinations and account
   deletion consequences.
4. **Errors** (91 keys, `errors.*`). Seen at failure moments;
   check each says what happened and what to do next, in the
   same register as the rest of the app.
5. **Notifications** (68 keys, 34 templates). Short, pushed to
   lock screens; check titles stand alone and bodies read well
   with real values substituted (order number, amount, store
   name). Remember numeric params now render in Devanagari
   digits in Nepali.
6. **Customer web + mobile** (`web.*` remainder, `mobile.*`):
   home, stores, catalog, cart, checkout, orders, account,
   rider flows. This is the pilot's first impression.
7. **Console** (`console.*`, ~1,700 keys): store-owner, staff
   and admin screens. Lower risk, highest volume; review last,
   and skim for anything a store owner would misread about
   money, stock or order state.
8. **Store listing** (`docs/store-listing.md` Nepali copy) and
   seeded category/store/product names if they will ship as
   production reference data.

## 3. Glossary — canonical terms and open questions

Counts are strings containing the term, from the audit. The
canonical column is what the dictionary overwhelmingly uses;
the reviewer confirms or overrules, and any change must be
applied everywhere (the audit counts make that verifiable).

| Concept          | Canonical (count)     | Variants seen                                | Reviewer question                                                                           |
| ---------------- | --------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------- |
| store            | पसल (249)             | स्टोर 0 (fixed), दोकान 0                      | —                                                                                           |
| order            | अर्डर (321)            | आदेश 0                                        | —                                                                                           |
| delivery         | डेलिभरी (210)          | वितरण 0                                      | Is डेलिभरी fine everywhere, including formal/legal copy?                                     |
| rider            | राइडर (113)           | चालक only in सवारी चालक लाइसेन्स (7)           | —                                                                                           |
| wallet           | वालेट (42)             | वैलेट 0                                        | —                                                                                           |
| refund / return  | फिर्ता (169)           | रिफन्ड 0                                      | One word covers both money-back and goods-back; is that clear where both appear?            |
| support / help   | सहयोग (38)            | सहायता (13)                                  | सहायता is used for "Help" (page/queues), सहयोग for support contact. Keep both, or unify?    |
| customer         | ग्राहक (63)            | उपभोक्ता 0                                    | —                                                                                           |
| commission       | कमिसन (17)            | कमीशन 0                                      | —                                                                                           |
| cash on delivery | डेलिभरीमा नगद (26)     | COD (22, mostly console), सामान पाएपछि नगद 0 | The store listing uses सामान पाएपछि नगद; the app uses डेलिभरीमा नगद. Pick one for customers. |
| log in / sign in | लगइन (26, customer)   | साइन इन (13) + साइन-इन (3, console)          | Mirrors the English log-in/sign-in split. Keep, or one term everywhere?                     |
| account          | खाता (89)             | अकाउन्ट 0                                     | —                                                                                           |
| payment          | भुक्तानी (149)          | पेमेन्ट 0                                       | —                                                                                           |
| offer / discount | अफर (75) / छुट (43)    | —                                            | अफर = the promotion, छुट = the discount amount. Is the split consistent?                     |
| currency         | रु / Rs (no full stop) | रू, Rs. fixed in T11.08                       | Confirm रु (not रु.) is the house style.                                                      |
| digits           | Devanagari in prose   | ASCII in 37 strings (below)                  | Confirm the input-example exceptions.                                                       |

### Latin words left inside Nepali strings

From the audit, for the reviewer to confirm each is intended:
`KYC`×33, `COD`×24, `E-Tarkari`×14, `eSewa`×12, `Khalti`×12,
`JPEG/PNG/WebP`×10 each, `SMS`×5, `UUID`×5, `API`×4, `GPS`×3,
`MiB`×3, `CSV/GMV/Sentry`×2, plus singletons in examples and
admin copy (`SKU`, `URL`, `Redis`, `iOS`, `MRP`, …). Brand and
format names are expected; the question is whether customer-
facing ones (KYC, COD, SMS) should be spelled out in Nepali on
first use.

### ASCII digits inside Nepali strings (37)

Almost all are console input-format examples (`9812345678`,
`500.50`, `06:00`, `1.2.0`, `503`) where ASCII is what the user
types — deliberate. Customer/rider-facing exceptions to confirm:
`mobile.riderLicenseExpiryHint` (`2030-01-15`),
`mobile.riderVehicleNumberPlaceholder` (`SU 1 PA 1111`),
`mobile.riderPinRequired` (coordinate ranges, ASCII where the
web equivalent uses Devanagari). Full list:
`node packages/shared/scripts/audit-i18n.mjs --json`.

### Register and other subjective checks

- Formality: the dictionary uses तपाईं forms throughout.
  Confirm that is right for customers, riders and store staff
  alike, and that verb endings are consistent.
- `order.estimateNote`, weighing and tolerance copy: does a
  first-time customer understand they may pay up to 5% more on
  a weighed COD item?
- Delivery-code copy: clear that the code is given only at
  handover, never by phone beforehand?
- Any string that reads like a literal translation of the
  English word order.

## 4. How the reviewer edits and merges

1. Edit `packages/shared/src/i18n/locales/ne.json` directly
   (and `en.json` only if the English itself is wrong — flag
   meaning changes to Boss, since legal/money copy is also a
   policy statement). Keep every `{placeholder}` exactly as is;
   the audit and `i18n.test.ts` fail otherwise.
2. SMS templates: edit `apps/api/src/sms/sms.templates.ts`;
   keep the Nepali body ≤70 code units with a 6-digit code.
3. Store listing: edit `docs/store-listing.md`.
4. Run the gates: `pnpm shared:audit-i18n`,
   `pnpm shared:check-i18n`, shared tests, and the affected
   client tests (web/mobile/admin). If a glossary term changes,
   update the counts in §3 above and, for a forbidden variant,
   the audit script's `FORBIDDEN_VARIANTS`.
5. Merge in review-order sittings (§2), one commit per sitting,
   noting in the commit which sections were reviewed. Do not
   mark a section reviewed in the checklist below until the
   merged copy is the reviewed copy.

## 5. Sign-off checklist

- [ ] OTP + sign-in copy reviewed (dictionary + SMS templates)
- [ ] Money copy reviewed (checkout, wallet, refunds, payouts,
      commission/tolerance help)
- [ ] Legal pages reviewed in Nepali **and** signed off by
      Boss/legal (`docs/policy-signoff.md`)
- [ ] Error messages reviewed (91)
- [ ] Notification templates reviewed (34)
- [ ] Customer web + mobile copy reviewed
- [ ] Console copy reviewed (store owner / staff / admin)
- [ ] Store-listing Nepali copy reviewed
- [ ] Glossary questions in §3 decided and applied everywhere
- [ ] Reviewer name + date recorded here: ____________

Until every box is checked, no surface may claim the Nepali
copy is reviewed. The audit gate keeps objective defects out in
the meantime; it is not a substitute for this review.
