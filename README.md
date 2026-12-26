# LeaseOrbit

**State-aware landlord notices & residential lease drafts — 100% in your browser.**

Live: https://leaseorbit.runlocaltools.com/

LeaseOrbit is a free, static web tool for US small landlords and property managers. It generates four landlord notices for all 50 states and DC — with the state's statutory period and citation pre-filled and deadline math — plus a Residential Lease Agreement draft with a state disclosure checklist. Every byte of tenant and property data stays in the browser tab: no upload, no account; optional Google Analytics 4 only after you accept cookies.

> **Not legal advice.** Landlord-tenant statutes vary by state, county, and city (including rent-control and just-cause ordinances). Verify all notice periods and mandatory disclosures before serving or signing.

## What it does

- **Notice generator (4 types)**: Pay or Quit (nonpayment of rent), Cure or Quit (lease violation), Lease Termination / Notice to Vacate (end of tenancy or non-renewal), Notice of Entry (landlord access).
- **50 states + DC reference table**: pay-or-quit, cure-or-quit, month-to-month termination (landlord and tenant days, just-cause flag), entry notice hours, and statute citations. Filterable; "Use" loads the state into both forms.
- **Deadline calculator**: calendar-day or business-day counting (skips weekends and US federal holidays), expiration date and earliest next step; warnings for just-cause states.
- **Proof of Service**: optional second PDF page with service method checkboxes, server declaration and signature lines.
- **Residential Lease Agreement draft**: parties, premises, term (fixed or month-to-month), rent, due date, grace period, late fee with statutory-cap warning, security deposit and return deadline, utilities, pets, subletting, early termination, entry, notices/default, additional terms, state disclosure checklist and signature block.
- **Exports**: Letter-size vector PDF built locally with pdf-lib (no watermark, disclaimer printed on every page), print view, JSON backup/restore, optional localStorage autosave.
- **Pro ($19 one-time, live)**: Gumroad https://2chil.gumroad.com/l/leaseorbit-pro · product ID `8MQfpz3RHKQnNP7edhxKTQ==` · `assets/pro.js` (`window.LeasePro`): unlimited property/unit profiles (free: 1), annual bulk notice ZIP (one notice PDF per saved unit), custom logo and letterhead. Storage keys `leaseorbit_pro_license`, `leaseorbit_profiles_v1`, `leaseorbit_brand_v1`.

## Privacy

The page loads only its own static files (`index.html`, `assets/style.css`, `assets/app.js`, `assets/state-data.js`, `assets/vendor/pdf-lib.min.js`, `assets/pro.js`). There is no API, no upload endpoint and no third-party font. Optional Google Analytics 4 (`G-5N5G32S2T2`) runs under Consent Mode v2 (denied by default; cookie banner + footer Cookie settings, `leaseorbit_consent`) and after Accept sends only anonymous page views and button events (`pdf_export`, `pro_gate_click`, `pro_buy_click`, `pro_activate`) — never tenant, property or lease data. JSON backups and autosave stay on the device.

## Files

```
index.html                 landing + tool (4 tabs: Notice generator / Lease agreement / State rules / Pro tools)
about.html, faq.html, privacy.html, 404.html
3-day-notice-to-pay-or-quit.html / california-3-day-notice-template.html
eviction-notice-generator-by-state.html / free-residential-lease-agreement-template.html
turbotenant-lease-alternative.html / avail-alternative.html
assets/app.js              UI, deadline math, PDF builder, JSON save/load, autosave
assets/state-data.js       50 states + DC reference data with statute citations (compiled 2026-12-23)
assets/style.css
assets/consent.js           Cookie consent banner (Consent Mode v2)
assets/pro.js               Pro license activation (Gumroad)
assets/vendor/pdf-lib.min.js   pdf-lib 1.17.1 (MIT)
assets/og-image.png       1200x630 social card
robots.txt, sitemap.xml, .nojekyll
tests/e2e.py               local end-to-end test (headless Chromium + PyMuPDF)
tests/test_live.py         live end-to-end test against the deployed URL
THIRD_PARTY_LICENSES.md
```

## Tests

```bash
# local — static server + headless Chromium + PyMuPDF
FONTCONFIG_FILE=/workspace/work/ocr-tool/tests_dev/fonts.conf \
LD_LIBRARY_PATH=/workspace/.tmp/sysroot/usr/lib/x86_64-linux-gnu \
python3 tests/e2e.py

# live
FONTCONFIG_FILE=/workspace/work/ocr-tool/tests_dev/fonts.conf \
LD_LIBRARY_PATH=/workspace/.tmp/sysroot/usr/lib/x86_64-linux-gnu \
python3 tests/test_live.py
```

## Data sources

Statute numbers are cited on every row. Compiled 2026-12-23 from the state statutes, cross-checked against FormsByState ("Eviction Notice Periods by State (2026)", reviewed September 2026; "Month-to-Month Lease Termination Notice by State (2026)") and RentToolkit ("Landlord Notice to Enter by State (2026)", re-checked Nov–Dec 2026); Kansas cure from K.S.A. § 58-2564(a); Tennessee entry from Tenn. Code § 66-28-403. Statutes change — verify the current statute and local ordinances before relying on a figure.

## License

The site code and data are provided for use as this public repository. `pdf-lib` is MIT-licensed — see `THIRD_PARTY_LICENSES.md`.

LeaseOrbit is part of the [RunLocalTools](https://runlocaltools.com/) family of free browser-local tools.
