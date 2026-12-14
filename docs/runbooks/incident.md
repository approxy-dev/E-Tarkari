# Runbook: incident response

T11.09. When something is wrong in production: how bad it is, where
to look first, which lever to pull, and what to tell people.
Companions: `observability.md` §8 (first look), `deploy.md` §6
(rollback), `data-protection.md` (restore/deletion),
`providers.md` (provider kill switches), `redis-jobs.md` §5,
`storage.md` §9, `docs/ops-jobs.md` (job inventory).

**Contacts (owner fills before launch — placeholders, not people):**

| Role                   | Name                                                    | Phone     | Backup                                |
| ---------------------- | ------------------------------------------------------- | --------- | ------------------------------------- |
| Incident lead          | `<owner>`                                               | `<phone>` | `<name/phone>`                        |
| Database/hosting       | `<name>`                                                | `<phone>` | provider support `<url/ticket route>` |
| Support phone (public) | `<staffed number from platform_settings.support_phone>` | —         | —                                     |
| Store/rider liaison    | `<name>`                                                | `<phone>` | —                                     |

## 1. Severity

| Sev  | Meaning                                      | Examples                                                                                                                       | Response                                                                               |
| ---- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| SEV1 | Money, identity or the whole service at risk | Suspected data breach or admin compromise; database down/corrupt; payments taken but not recorded; OTP/login down for everyone | Wake the incident lead now. Maintenance mode first, diagnose second. Comms within 1 h. |
| SEV2 | A core flow broken for many users            | Order placement failing; dispatch not offering; SMS OTP failing for one provider; Redis down (jobs/rate limits degraded)       | Incident lead engaged same hour. Comms if > 1 h or user-visible.                       |
| SEV3 | Degraded but working                         | Push delayed; one store/rider affected; stale-ready/drift alert with a known cause; low-stock alert storm                      | Fix in working hours; alert acknowledgement in the ops log.                            |
| SEV4 | Noise / cosmetic                             | Single failed notification; dashboard cosmetic bug                                                                             | Ticket it; no incident.                                                                |

When unsure, declare the higher severity; downgrading is free.

## 2. First look (5 minutes, in order)

1. **Admin dashboard "Operations today"** (`GET /admin/ops/summary`):
   which signal fired, since when, readiness state, job health,
   alert routing state. (`observability.md` §8 is the full map.)
2. **`/health` vs `/ready`** on the API: process-down vs
   dependency-down (database/Redis). Web/admin `/` for the clients.
3. **What changed?** Last deploy tag/time, last migration, last
   settings change (audit log), provider status pages. Most SEV1/2
   start at a change.
4. **Sentry** (if configured): new issue since the change,
   `requestId` → structured logs. **Logs:** `job <name> failed`,
   error-rate by code. Never paste secrets/PII into tickets —
   ids, counts, codes only.
5. Decide: **stop the bleeding before root-causing** (§3 levers),
   then diagnose.

## 3. Levers (fastest first)

| Lever                | How                                                                                                                    | Effect / limits                                                                                                                                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maintenance mode     | Admin console platform settings → `maintenance_mode = true` (audited)                                                  | Apps show the maintenance screen; **new order placement refused** `503 MAINTENANCE_MODE`; in-flight orders, rider delivery, console and reads keep working so work drains. It does not stop logins, payments on existing orders, or jobs. |
| Provider kill switch | `ESEWA_ENABLED=false` / `KHALTI_ENABLED=false`, or switch `SMS_PROVIDER`/`PUSH_PROVIDER`, restart API (`providers.md`) | Disables that provider without a deploy. COD/wallet unaffected. In-flight pending payments stay pending for manual reconciliation — never auto-failed.                                                                                    |
| Stop the worker      | Scale `worker` (`RUN_JOBS=true`) to 0                                                                                  | Pauses all 16 maintenance jobs (dispatch offers, expiry, alerts, retention). Use when a job is the incident; remember offers/orders then age without expiry — restart it as soon as safe and watch the first runs.                        |
| Rollback image       | Previous `IMAGE_TAG` + compose up (`deploy.md` §6)                                                                     | Code rollback only; migrations are not rolled back (expand-first keeps the old image compatible).                                                                                                                                         |
| Stop writers         | Scale api+worker to 0, Caddy maintenance page                                                                          | Full stop for database restore/corruption. Owner decision (SEV1).                                                                                                                                                                         |
| PITR restore         | `data-protection.md` §1                                                                                                | Data rollback to a chosen instant; everything after it is lost and reconciled by hand. Owner decision, never improvised.                                                                                                                  |

## 4. Playbooks by failure

### Database down or corrupt (SEV1)

`/ready` database down → check provider status/host, disk, and
whether it is the database or the network/credentials (a rotated
password looks identical from the API). If corrupt or a bad
migration/write: maintenance mode, stop writers, PITR to just
before the event into a new branch, verify, cut over
(`data-protection.md` §1 steps 2–5). Do not hand-edit money/stock
rows to "fix" corruption — restore, then reconcile the gap.
Drift alert (`v_inventory_drift` non-zero) is the small version:
investigate before the next stock movement; never edit
`inventory` to silence it.

### Redis down (SEV2)

Measured behaviour (`redis-jobs.md` §4): API keeps serving;
maintenance jobs pause (scheduler registration error at boot is an
incident log line, not noise), rate limits and the session
deny-list degrade within their TTL bounds, caches miss. Restore
Redis (`noeviction` + AOF config, `redis-jobs.md` §2); schedulers
re-register within ~60 s; watch the first job runs and the
assignment-expiry/order-expiry catch-up. Total Redis loss
self-heals — no restore procedure.

### SMS provider outage (SEV2; SEV1 if login is fully down)

OTP and critical SMS stop; existing sessions keep working.
Check provider status/balance/credentials (`providers.md` §1);
the daily SMS budget guard and fail-loud stub behaviour mean
failures park visibly (`failed` notifications, `last_error`
codes), never silently. Options: wait, switch `SMS_PROVIDER`
(only to a contracted, proven adapter), or maintenance-mode
comms telling users login is paused. Never bypass OTP or accept
a universal code. After recovery, queued SMS retries with
backoff; expired OTPs are simply re-requested.

### Payment provider outage / mismatch (SEV2, SEV1 if money is wrong)

Disable the provider (kill switch); COD/wallet continue.
Pending payments are reconciled against the provider's
status/lookup before any manual state change — never mark paid
from a screenshot. Money-reconciliation findings (daily job +
`GET /admin/reports/payments`) are report-only by design:
investigate the cause, correct rows by hand with an audit note,
never auto-fix. Refunds pending > 48 h alert; process or explain
each one.

### Push outage (SEV3)

In-app inbox is the record and keeps working; push retries with
backoff (5 attempts), dead tokens prune on provider evidence.
Check Expo/provider status and `push-receipts` job health.
Rider assignment offers also surface in-app (polling), so
dispatch degrades, it does not stop. No user comms unless
prolonged.

### Object storage outage (SEV2/3)

Product images may fail to load; KYC document signed URLs fail;
uploads refuse. Orders/COD unaffected. Check bucket/provider
(`storage.md` §9); do not flip buckets to public as a workaround
— KYC documents live there. Unconfirmed-upload cleanup is
best-effort and self-heals when storage returns.

### Bad deploy (SEV1/2)

Maintenance mode if user-visible, rollback image (§3), smoke
checklist (`deploy.md` §8), watch worker heartbeat + error rate
for 15 min. If the deploy migrated incompatibly or corrupted
data, it is a database incident, not a rollback.

### Suspected data breach / credential compromise (SEV1)

1. **Contain:** revoke the suspected credential first
   (provider key, admin session — `data-protection.md` §5),
   maintenance mode if exfiltration may be ongoing. Preserve
   logs/audit rows; do not delete evidence.
2. **Scope:** `audit_logs` by actor/time, Sentry/log request
   ids, provider dashboards. What data, whose, how many, from
   when. Assume the widest scope the evidence allows.
3. **Rotate** every secret the compromised path could reach
   (`deploy.md` §3 inventory), including `ENCRYPTION_KEY`
   version-bump if key material is in scope.
4. **Notify:** owner immediately; affected users and any
   regulator as the owner/legal counsel directs (no statutory
   deadline is asserted here — that is a legal determination,
   recorded in the incident log). Use §5 templates; state facts,
   not speculation; never confirm details that help an attacker.
5. **Eradicate + recover** per the relevant playbook; force
   password/TOTP re-enrolment for affected console accounts;
   watch for re-registration abuse (suspension is the ban tool,
   ADR 0023).

### Store/rider operational incidents

Stale-ready orders: manual assign or rider-coverage check
(alert repeats every 5 min while waiting). COD cash discrepancy:
rider balance view + money reconciliation; cash already collected
is real even if a row is missing — reconcile with the rider, do
not edit ledgers silently. Support phone procedures (lost
delivery code, COD refusal, refund target) live in
`policy-signoff.md` §5 once staffed.

## 5. Communications templates

Placeholders in `<…>`; Nepali is machine-drafted like the rest of
the copy and joins the native-speaker review queue
(`nepali-review.md`) before first real use. Send through the
support phone/WhatsApp, store/rider liaison, and in-app banner if
available; keep one incident lead as the only sender.

**Maintenance / outage notice**
EN: "E-Tarkari is temporarily unavailable due to a technical
problem. Orders already placed will be completed or refunded.
We will update you by <time>. Sorry for the trouble — support:
<phone>."
NE: "प्राविधिक समस्याका कारण ई-तरकारी केही समयका लागि बन्द छ।
पहिले नै राखिएका अर्डरहरू पूरा गरिनेछ वा रकम फिर्ता गरिनेछ।
<समय> सम्ममा हामी जानकारी दिनेछौं। असुविधाका लागि क्षमा
चाहन्छौं — सहयोग: <फोन>।"

**Order-affecting delay**
EN: "Your order <order number> is delayed by a technical
problem. It will arrive by <time>, or we will refund you in
full. Support: <phone>."
NE: "प्राविधिक समस्याका कारण तपाईंको अर्डर <अर्डर नम्बर> ढिलो
भएको छ। यो <समय> सम्ममा पुग्नेछ, नभए पूरा रकम फिर्ता
गरिनेछ। सहयोग: <फोन>।"

**Payment problem**
EN: "Payments through <provider> are temporarily unavailable.
Cash on delivery still works. If money left your account for an
order that did not complete, it will be refunded automatically
or by support: <phone>."
NE: "<प्रदायक> मार्फतको भुक्तानी केही समयका लागि बन्द छ।
सामान पाएपछि नगद तिर्ने सुविधा चलिरहेको छ। पूरा नभएको
अर्डरका लागि तपाईंको खाताबाट रकम काटिएको छ भने त्यो स्वतः
वा सहयोग मार्फत फिर्ता हुनेछ: <फोन>।"

**Data incident (owner/legal approved wording only)**
EN: "We found a security problem that may have exposed
<categories of data> for some accounts between <dates>. We have
<containment steps>. Please <user action, e.g. sign in again /
change your password>. We are sorry. Support: <phone>."
NE: "हामीले सुरक्षा समस्या फेला पारेका छौं, जसले <मिति> बीचमा
केही खाताहरूको <डेटाका प्रकार> खुला भएको हुन सक्छ। हामीले
<नियन्त्रणका कदम> चालिसकेका छौं। कृपया <प्रयोगकर्ताले गर्ने
काम> गर्नुहोस्। हामी क्षमा चाहन्छौं। सहयोग: <फोन>।"

**All-clear**
EN: "E-Tarkari is working normally again. Thank you for your
patience. If your order or payment is still wrong, contact
support: <phone>."
NE: "ई-तरकारी फेरि सामान्य रूपमा चलिरहेको छ। धैर्यका लागि
धन्यवाद। तपाईंको अर्डर वा भुक्तानी अझै मिलेको छैन भने
सहयोगमा सम्पर्क गर्नुहोस्: <फोन>।"

## 6. After the incident

Within two working days, the incident lead records in the phase
notes / ops log: timeline, severity, root cause, user/money
impact, what the alerts did and did not catch, follow-up tasks
with owners. Money discrepancies get a named reconciliation
owner until the money-reconciliation job is clean. If a runbook
step was wrong or missing, fix the runbook in the same change —
an incident that does not improve the runbook will repeat.

## 7. Owner actions

- [ ] Fill the contacts table; staff and publish the support
      phone (`policy-signoff.md` §5).
- [ ] Native-speaker review of the §5 Nepali templates.
- [ ] Rehearse once on staging: maintenance mode on/off, provider
      kill switch, image rollback, worker stop/start.
- [ ] Decide who may declare SEV1 and who approves user comms
      and any regulator notification.
