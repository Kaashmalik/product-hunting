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
