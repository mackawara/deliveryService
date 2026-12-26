# Shop EcoCash setup pages

Shop owners connect their own EcoCash merchant account at `/shop/:shopId/ecocash`.
Administrators follow and complete each application at `/admin/food/ecocash`. The
API contract, steps, safeguards and draft terms are in the API repository's
`docs/shop-ecocash-setup.md`.

These pages never take a payment. They end at "Ready for a test payment", and
customer checkout does not use them yet.

- `VITE_ENABLE_SHOP_ECOCASH_SETUP=false` is the default. Turn it on only after the
  matching API is live; the API also has its own switch.
- Terms and permission wording come from the API. The pages show exactly what the
  API records, and ask again when either version changes.
- A PIN or API password lives only in the open form and its pending request. It is
  cleared from the form and from the query cache, and the API never returns it.
- Only a branch `OWNER` sees the forms. A manager sees progress.
