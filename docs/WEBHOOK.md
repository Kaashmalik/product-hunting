# Webhook for other CRMs

Add it under Settings > CRM connections. Each prospect you choose to send is one `POST` with JSON:

```json
{
  "event": "prospect.accepted",
  "id": "unique id of this send",
  "prospect": { "id": "", "name": "", "website": null, "phone": "+17135550142", "email": null, "industry": "", "city": "", "region": "", "country": "US", "source": "" },
  "score": { "opportunity": 82, "confidence": 95, "reasons": [], "unknowns": [] },
  "findings": [{ "id": "mobile", "label": "", "detail": "" }]
}
```

- **Check the signature.** `X-MTK-Signature: t=<seconds>,v1=<hex>`. `v1` is HMAC-SHA256 of `<t>.<raw body>` with the signing secret shown once when you add the connection. Refuse a `t` older than 5 minutes.
- **Do not save twice.** `Idempotency-Key` equals `id` and stays the same when we try again.
- **Answer** with any 2xx within 15 seconds. We try again after 429 or 5xx, up to 5 times. Other answers count as refused. Redirects are not followed.

## Reporting back

Your CRM can tell us what happened to a prospect we sent it. The address is under Settings > CRM connections: `POST https://YOUR-DOMAIN/api/crm/events/<connection id>`.

```json
{ "eventId": "unique id of this event", "prospectId": "prospect.id from our message", "stage": "meeting", "occurredAt": "2026-12-20T10:00:00Z" }
```

- **Stages:** `contacted`, `replied`, `meeting`, `proposal`, `negotiation`, `won`, `onboarding`, `lost`.
- **Sign it** the same way, with the same secret, in `X-MTK-Signature`.
- **Sending twice is safe.** The same `eventId` counts once. An event older than the newest one is kept but does not change the stage.
- **Answers:** 200 saved, 400 something is missing, 401 bad signature, 404 not a prospect we sent you, 429 slow down, 500 try again. At most 120 a minute.
- After the first event, the outcome can no longer be changed by hand here: your CRM decides.
