#!/usr/bin/env python3
"""LeaseOrbit live end-to-end test against https://leaseorbit.runlocaltools.com/ .

Verifies the deployed GitHub Pages site:
  * 2chil.github.io/LeaseOrbit/ -> 301 -> https://leaseorbit.runlocaltools.com/
  * all static pages/assets 200, canonical + JSON-LD + sitemap + robots live
  * load sample -> CA 3 business days -> deadline; TX 3 calendar days; WA just-cause warning
  * download pay-or-quit notice PDF (2 pages incl. Proof of Service, disclaimer on every page) and re-parse
  * download Residential Lease Agreement PDF (sections, FL radon disclosure) and re-parse
  * JSON backup / restore round trip
  * mobile 390x844 no overflow + notice PDF download
  * network audit: only leaseorbit.runlocaltools.com GETs, zero console/page errors, no cookies

Run:
    FONTCONFIG_FILE=/workspace/work/ocr-tool/tests_dev/fonts.conf \
    LD_LIBRARY_PATH=/workspace/.tmp/sysroot/usr/lib/x86_64-linux-gnu \
    python3 tests/test_live.py
"""
import asyncio
import json
import pathlib
import re
import sys
import urllib.request
import warnings
import xml.etree.ElementTree as ET

warnings.filterwarnings("ignore")
import fitz  # PyMuPDF
from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT.parent / "screenshots"
OUT = ROOT.parent / "test-output"
SHOTS.mkdir(parents=True, exist_ok=True)
OUT.mkdir(parents=True, exist_ok=True)

BASE = "https://leaseorbit.runlocaltools.com/"
HOST = "leaseorbit.runlocaltools.com"
DISCLAIMER = "Not legal advice. Landlord-tenant statutes vary by state, county, and city (including rent-control and just-cause ordinances). Verify all notice periods and mandatory disclosures before serving or signing."
results = []


def check(name, cond, extra=""):
    ok = bool(cond)
    results.append((name, ok, extra))
    print(("PASS " if ok else "FAIL ") + name + ((" :: " + str(extra)) if (extra and not ok) else ""))
    return ok


def norm(s):
    return re.sub(r"\s+", " ", s or "").strip()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(url, follow=True):
    if follow:
        try:
            with urllib.request.urlopen(url, timeout=25) as r:
                return r.status, r.read(), r.geturl()
        except Exception as e:
            return 0, b"", str(e)
    opener = urllib.request.build_opener(NoRedirect)
    try:
        with opener.open(url, timeout=25) as r:
            return r.status, r.read(), r.headers.get("Location", "")
    except urllib.error.HTTPError as e:
        return e.code, b"", e.headers.get("Location", "")
    except Exception as e:
        return 0, b"", str(e)


async def dl(page, selector, timeout=60000):
    async with page.expect_download(timeout=timeout) as info:
        await page.click(selector)
    return await info.value


async def main():
    # --- redirect + static ----------------------------------------------------
    st, _, loc = fetch("https://2chil.github.io/LeaseOrbit/", follow=False)
    check("2chil.github.io/LeaseOrbit/ -> 301", st == 301, st)
    if loc and loc.rstrip("/") != BASE.rstrip("/"):
        st2, _, loc2 = fetch(loc, follow=False)
        check("legacy runlocaltools.com/LeaseOrbit/ -> 301", st2 == 301, st2)
        loc = loc2
    check("redirect target is https leaseorbit.runlocaltools.com/", loc.rstrip("/") == BASE.rstrip("/"), loc)

    for path in ["", "about.html", "faq.html", "privacy.html", "robots.txt", "sitemap.xml",
                 "3-day-notice-to-pay-or-quit.html", "california-3-day-notice-template.html",
                 "eviction-notice-generator-by-state.html", "free-residential-lease-agreement-template.html",
                 "turbotenant-lease-alternative.html",
                 "avail-alternative.html",
                 "assets/consent.js", "assets/style.css", "assets/app.js", "assets/pro.js", "assets/state-data.js", "assets/vendor/pdf-lib.min.js",
                 "assets/og-image.png", "assets/favicon.svg", "404.html"]:
        st, body, _ = fetch(BASE + path)
        check("live 200: /" + path, st == 200 and len(body) > 0, st)

    st, idx, _ = fetch(BASE)
    idx = idx.decode("utf-8", "ignore")
    check("live canonical", '<link rel="canonical" href="https://leaseorbit.runlocaltools.com/"' in idx)
    check("live og:image", "https://leaseorbit.runlocaltools.com/assets/og-image.png" in idx)
    check("live disclaimer in html", DISCLAIMER in norm(idx))
    check("live JSON-LD WebApplication", '"@type": "WebApplication"' in idx and '"@type": "FAQPage"' in idx)
    st, sm, _ = fetch(BASE + "sitemap.xml")
    root = ET.fromstring(sm)
    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    locs = [e.text for e in root.findall(".//s:loc", ns)]
    check("live sitemap 10 URLs", len(locs) == 10 and locs[0] == BASE and BASE + "3-day-notice-to-pay-or-quit.html" in locs and BASE + "california-3-day-notice-template.html" in locs and BASE + "eviction-notice-generator-by-state.html" in locs and BASE + "free-residential-lease-agreement-template.html" in locs and BASE + "turbotenant-lease-alternative.html" in locs and BASE + "avail-alternative.html" in locs, locs)
    st, rb, _ = fetch(BASE + "robots.txt")
    check("live robots sitemap", b"Sitemap: https://leaseorbit.runlocaltools.com/sitemap.xml" in rb)
    st, og, _ = fetch(BASE + "assets/og-image.png")
    check("live og-image 1200x630 PNG", og[:8] == b"\x89PNG\r\n\x1a\n" and int.from_bytes(og[16:20], "big") == 1200 and int.from_bytes(og[20:24], "big") == 630)

    # --- browser flow ---------------------------------------------------------
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=["--disable-dev-shm-usage"])
        ctx = await browser.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
        page = await ctx.new_page()
        errs, reqs, hosts = [], [], set()
        page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errs.append(str(e)))

        async def on_route(route):
            req = route.request
            reqs.append({"url": req.url, "method": req.method, "post": req.post_data})
            await route.continue_()
        await ctx.route("**/*", on_route)

        await page.goto(BASE, wait_until="networkidle")
        check("live: no console errors on load", len(errs) == 0, errs[:3])
        check("live: title", "LeaseOrbit" in (await page.title()))
        rows = await page.eval_on_selector("#state-table-body", "el => el.querySelectorAll('tr').length")
        check("live: state table 51 rows", rows == 51, rows)
        opts = await page.eval_on_selector("#notice-state", "el => el.options.length")
        check("live: state select 51 options", opts == 51, opts)

        await page.click("#load-sample")
        await page.wait_for_timeout(300)
        await page.fill("#notice-service-date", "2026-12-01")
        await page.wait_for_timeout(150)
        dlt = norm(await page.inner_text("#notice-deadline"))
        check("live: CA 3 business days -> Dec 4 2026, earliest Dec 7", "Dec 4, 2026" in dlt and "Dec 7, 2026" in dlt, dlt)
        pv = norm(await page.inner_text("#notice-preview"))
        check("live: preview CA statute + tenant", "Cal. Code Civ. Proc. § 1161(2)" in pv and "Jordan A. Rivera" in pv)
        check("live: preview disclaimer", DISCLAIMER in pv)

        await page.select_option("#notice-state", "TX")
        await page.wait_for_timeout(150)
        check("live: TX pay 3 calendar days", (await page.input_value("#notice-days")) == "3" and "calendar days" in (await page.inner_text("#notice-unit-text")))
        await page.select_option("#notice-state", "CA")
        await page.wait_for_timeout(150)
        await page.fill("#notice-service-date", "2026-12-01")
        await page.wait_for_timeout(150)

        # notice PDF
        d = await dl(page, "#download-notice")
        np = OUT / "live-notice-pay-ca.pdf"
        await d.save_as(str(np))
        ndoc = fitz.open(str(np))
        ntext = norm(" ".join(p.get_text() for p in ndoc))
        check("live: notice PDF 2 pages (notice + POS)", ndoc.page_count == 2, ndoc.page_count)
        check("live: notice PDF Letter", abs(ndoc[0].rect.width - 612) < 1 and abs(ndoc[0].rect.height - 792) < 1)
        check("live: notice PDF title/tenant/amount", "NOTICE TO PAY OR QUIT" in ntext and "Jordan A. Rivera" in ntext and "$1,850.00" in ntext)
        check("live: notice PDF 3 business days + statute", "3 business days" in ntext and "Cal. Code Civ. Proc. § 1161(2)" in ntext)
        check("live: notice PDF disclaimer every page", all(DISCLAIMER in norm(p.get_text()) for p in ndoc))
        check("live: notice PDF POS checked personal", "[X] Personal delivery" in ntext)
        await page.screenshot(path=str(SHOTS / "live-desktop-notice.png"))

        # WA just-cause warning
        await page.click('.type-pill[data-type="terminate"]')
        await page.wait_for_timeout(150)
        await page.select_option("#notice-state", "WA")
        await page.wait_for_timeout(150)
        check("live: WA terminate just-cause warning", "just-cause" in norm(await page.inner_text("#notice-preview")).lower())
        await page.click('.type-pill[data-type="pay"]')
        await page.wait_for_timeout(150)
        await page.select_option("#notice-state", "CA")
        await page.wait_for_timeout(150)

        # lease
        await page.click("#load-sample")
        await page.wait_for_timeout(250)
        await page.click('.tab[data-tab="lease"]')
        await page.wait_for_timeout(200)
        await page.select_option("#lease-state", "FL")
        await page.wait_for_timeout(250)
        lpv = norm(await page.inner_text("#lease-preview"))
        check("live: FL lease radon disclosure", "Radon" in lpv)
        d = await dl(page, "#download-lease")
        lp = OUT / "live-lease-fl.pdf"
        await d.save_as(str(lp))
        ldoc = fitz.open(str(lp))
        ltext = norm(" ".join(p.get_text() for p in ldoc))
        check("live: lease PDF >= 3 pages", ldoc.page_count >= 3, ldoc.page_count)
        check("live: lease PDF title + parties + rent", "RESIDENTIAL LEASE AGREEMENT" in ltext and "Jordan A. Rivera" in ltext and "$1,850.00" in ltext)
        check("live: lease PDF sections + checklist", "11. STATE DISCLOSURE CHECKLIST" in ltext and "12. SIGNATURES" in ltext)
        check("live: lease PDF FL radon disclosure", "Radon" in ltext)
        check("live: lease PDF disclaimer every page", all(DISCLAIMER in norm(p.get_text()) for p in ldoc))
        await page.screenshot(path=str(SHOTS / "live-desktop-lease.png"))

        # JSON round trip
        await page.click('.tab[data-tab="notice"]')
        await page.wait_for_timeout(150)
        await page.fill("#notice-tenant", "Live Backup Tenant")
        await page.wait_for_timeout(120)
        d = await dl(page, "#save-json")
        jp = OUT / "live-backup.json"
        await d.save_as(str(jp))
        jd = json.loads(pathlib.Path(jp).read_text())
        check("live: JSON backup app + field", jd.get("app") == "LeaseOrbit" and jd["fields"].get("notice-tenant") == "Live Backup Tenant")
        await page.fill("#notice-tenant", "Changed")
        await page.wait_for_timeout(100)
        await page.set_input_files("#load-json-file", str(jp))
        await page.wait_for_timeout(300)
        check("live: JSON restore", (await page.input_value("#notice-tenant")) == "Live Backup Tenant")

        # network audit
        def _ga(u):
            return ("googletagmanager.com" in u) or ("google-analytics.com" in u) or ("analytics.google.com" in u)
        bad = []
        for r in reqs:
            if not r["url"].startswith("https://" + HOST + "/") and not _ga(r["url"]):
                bad.append(r["url"])
            if r["method"] != "GET" and not _ga(r["url"]):
                bad.append(r["method"])
            if r["post"] and not _ga(r["url"]):
                bad.append("body:" + r["url"])
        check("live: all requests are GET to leaseorbit.runlocaltools.com/ (or GA4, collect POST allowed)", len(bad) == 0, bad[:5])
        cookies = await ctx.cookies()
        check("live: no cookies", len(cookies) == 0, cookies)
        check("live: zero console/page errors", len(errs) == 0, errs[:5])
        await ctx.close()

        # mobile
        mctx = await browser.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
        mp = await mctx.new_page()
        merrs = []
        mp.on("console", lambda m: merrs.append(m.text) if m.type == "error" else None)
        mp.on("pageerror", lambda e: merrs.append(str(e)))
        await mp.goto(BASE, wait_until="networkidle")
        await mp.click("#load-sample")
        await mp.wait_for_timeout(300)
        over = await mp.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        check("live mobile: no horizontal overflow", over <= 1, over)
        await mp.screenshot(path=str(SHOTS / "live-mobile-notice.png"))
        d = await dl(mp, "#download-notice")
        mn = OUT / "live-mobile-notice.pdf"
        await d.save_as(str(mn))
        md = fitz.open(str(mn))
        check("live mobile: notice PDF valid", md.page_count == 2 and "NOTICE TO PAY OR QUIT" in md[0].get_text())
        await mp.click('.tab[data-tab="lease"]')
        await mp.wait_for_timeout(200)
        over2 = await mp.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        check("live mobile lease: no horizontal overflow", over2 <= 1, over2)
        await mp.click('.tab[data-tab="states"]')
        await mp.wait_for_timeout(200)
        over3 = await mp.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        check("live mobile states: no horizontal overflow", over3 <= 1, over3)
        check("live mobile: zero errors", len(merrs) == 0, merrs[:3])
        await mctx.close()
        await browser.close()

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print(f"\n===== LIVE E2E: {passed}/{total} passed =====")
    for n, ok, e in results:
        if not ok:
            print("FAILED:", n, "::", e)
    sys.exit(0 if passed == total else 1)


if __name__ == "__main__":
    asyncio.run(main())
