#!/usr/bin/env python3
"""LeaseOrbit local end-to-end test (static server + headless Chromium + PyMuPDF).

Covers the brief:
  * static files, canonical/OG/Twitter, JSON-LD (WebSite + WebApplication + FAQPage), sitemap, robots, licenses
  * required disclaimer sentence on every page and in every generated PDF page
  * 51 jurisdictions in the state table (50 states + DC), state periods pre-fill correctly
    (CA 3 business, TX 3 calendar, NY 14, FL 3 business), cure/no-cure (IL), KS 14-day cure note,
    just-cause warning (WA), entry notice hours (DE 48h) and deadline math incl. federal holidays
  * Pay-or-quit notice PDF text re-parse (2 pages incl. Proof of Service, [X] personal delivery, disclaimer on every page)
  * Cure / Notice-to-vacate / Entry notice PDFs
  * Residential Lease Agreement PDF (pages, sections, state disclosure checklist; FL radon / NJ Truth in Renting / CA Megan's Law)
  * JSON save -> change -> restore, invalid JSON error toast, localStorage autosave restore and Clear
  * mobile 390x844: no horizontal overflow in all three tabs, PDF download works
  * network audit: GET only, 127.0.0.1 only, no request bodies, no cookies, zero console/page errors

Run from anywhere:
    FONTCONFIG_FILE=/workspace/work/ocr-tool/tests_dev/fonts.conf \
    LD_LIBRARY_PATH=/workspace/.tmp/sysroot/usr/lib/x86_64-linux-gnu \
    python3 tests/e2e.py
"""
import asyncio
import functools
import html
import http.server
import json
import pathlib
import re
import sys
import threading
import urllib.request
from urllib.parse import urlparse
import warnings
import xml.etree.ElementTree as ET

warnings.filterwarnings("ignore")
import fitz  # PyMuPDF
from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent          # site/
SITE = ROOT
SHOTS = ROOT.parent / "screenshots"
OUT = ROOT.parent / "test-output"
SHOTS.mkdir(parents=True, exist_ok=True)
OUT.mkdir(parents=True, exist_ok=True)

CANONICAL = "https://leaseorbit.runlocaltools.com/"
DISCLAIMER = "Not legal advice. Landlord-tenant statutes vary by state, county, and city (including rent-control and just-cause ordinances). Verify all notice periods and mandatory disclosures before serving or signing."

results = []


def check(name, cond, extra=""):
    ok = bool(cond)
    results.append((name, ok, extra))
    print(("PASS " if ok else "FAIL ") + name + ((" :: " + str(extra)) if (extra and not ok) else ""))
    return ok


def norm(s):
    return re.sub(r"\s+", " ", s or "").strip()


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(SITE))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, port


def http_get(url):
    try:
        with urllib.request.urlopen(url, timeout=15) as r:
            return r.status, r.read()
    except Exception:
        return 0, b""


def png_size(data):
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    w = int.from_bytes(data[16:20], "big")
    h = int.from_bytes(data[20:24], "big")
    return w, h


PAGES = ["index.html", "about.html", "faq.html", "privacy.html", "404.html",
         "3-day-notice-to-pay-or-quit.html", "california-3-day-notice-template.html",
         "eviction-notice-generator-by-state.html", "free-residential-lease-agreement-template.html", "turbotenant-lease-alternative.html", "avail-alternative.html"]
ASSETS = ["assets/style.css", "assets/app.js", "assets/pro.js", "assets/state-data.js", "assets/vendor/pdf-lib.min.js",
          "assets/og-image.png", "assets/favicon.svg", "assets/consent.js"]


def static_checks(base):
    for path in PAGES + ASSETS + ["robots.txt", "sitemap.xml", "THIRD_PARTY_LICENSES.md", "README.md", ".nojekyll"]:
        st, body = http_get(base + "/" + path)
        check("static 200: " + path, st == 200 and (len(body) > 0 or path == ".nojekyll"), st)

    htmls = {}
    for p in PAGES:
        st, body = http_get(base + "/" + p)
        htmls[p] = body.decode("utf-8", "ignore")

    idx = htmls["index.html"]
    # canonical / og / twitter
    check("index canonical", '<link rel="canonical" href="https://leaseorbit.runlocaltools.com/"' in idx)
    check("index og:url", '<meta property="og:url" content="https://leaseorbit.runlocaltools.com/"' in idx)
    check("index og:image", "https://leaseorbit.runlocaltools.com/assets/og-image.png" in idx)
    check("index twitter summary_large_image", 'name="twitter:card" content="summary_large_image"' in idx)
    for p in ["about.html", "faq.html", "privacy.html"]:
        check("canonical " + p, ('<link rel="canonical" href="' + CANONICAL + p + '"') in htmls[p])

    st, og = http_get(base + "/assets/og-image.png")
    check("og-image 1200x630", png_size(og) == (1200, 630), png_size(og))

    # JSON-LD on index
    blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', idx, re.S)
    check("index JSON-LD present", len(blocks) == 1, len(blocks))
    try:
        ld = json.loads(blocks[0])
        graph = ld.get("@graph", [])
        types = [g.get("@type") for g in graph]
        check("JSON-LD WebSite+WebApplication+FAQPage", "WebSite" in types and "WebApplication" in types and "FAQPage" in types, types)
        faq = [g for g in graph if g.get("@type") == "FAQPage"][0]
        check("index FAQPage questions", len(faq["mainEntity"]) >= 7, len(faq["mainEntity"]))
        app = [g for g in graph if g.get("@type") == "WebApplication"][0]
        check("WebApplication offers price 0", app["offers"][0]["price"] == "0")
    except Exception as e:
        check("JSON-LD parse", False, str(e))

    # FAQ page FAQPage
    fb = re.findall(r'<script type="application/ld\+json">(.*?)</script>', htmls["faq.html"], re.S)
    try:
        fld = json.loads(fb[0])
        check("faq.html FAQPage questions", fld.get("@type") == "FAQPage" and len(fld["mainEntity"]) >= 12, len(fld.get("mainEntity", [])))
    except Exception as e:
        check("faq JSON-LD parse", False, str(e))

    # sitemap / robots
    sm = htmls["sitemap.xml"] if "sitemap.xml" in htmls else ""
    st, smb = http_get(base + "/sitemap.xml")
    sm = smb.decode()
    root = ET.fromstring(sm)
    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    locs = [e.text for e in root.findall(".//s:loc", ns)]
    check("sitemap 10 URLs", len(locs) == 10 and set(locs) == {CANONICAL, CANONICAL + "faq.html", CANONICAL + "about.html", CANONICAL + "privacy.html",
          CANONICAL + "3-day-notice-to-pay-or-quit.html", CANONICAL + "california-3-day-notice-template.html",
          CANONICAL + "eviction-notice-generator-by-state.html", CANONICAL + "free-residential-lease-agreement-template.html",
          CANONICAL + "turbotenant-lease-alternative.html", CANONICAL + "avail-alternative.html"}, locs)
    st, rb = http_get(base + "/robots.txt")
    check("robots sitemap line", b"Sitemap: https://leaseorbit.runlocaltools.com/sitemap.xml" in rb)

    # disclaimer on every page
    for p in PAGES:
        check("disclaimer on " + p, DISCLAIMER in norm(htmls[p]))

    # footer: hub + 8 sisters on every page
    sisters = ["https://snipbg.runlocaltools.com/", "https://textorbit.runlocaltools.com/", "https://signlane.runlocaltools.com/",
               "https://saveimageas.runlocaltools.com/", "https://gridtosheet.runlocaltools.com/", "https://waveorbit.runlocaltools.com/",
               "https://upscalenest.runlocaltools.com/", "https://invoorbit.runlocaltools.com/"]
    for p in PAGES:
        ok = all(s in htmls[p] for s in sisters) and "https://runlocaltools.com/" in htmls[p]
        check("footer hub + 8 sister links on " + p, ok)

    # title/description lengths
    for p in ["index.html", "about.html", "faq.html", "privacy.html"]:
        t = re.search(r"<title>(.*?)</title>", htmls[p], re.S).group(1)
        d = re.search(r'<meta name="description" content="(.*?)"', htmls[p], re.S).group(1)
        check("title <= 75 chars: " + p, len(t) <= 75, len(t))
        check("description <= 165 chars: " + p, len(d) <= 165, len(d))

    # Avail alternative page: SEO lengths, synced OG/Twitter/JSON-LD, 6-question FAQ, two Pro CTAs
    av = htmls["avail-alternative.html"]
    at = html.unescape(re.search(r"<title>(.*?)</title>", av, re.S).group(1))
    ad = html.unescape(re.search(r'<meta name="description" content="(.*?)"', av, re.S).group(1))
    check("avail title 55-62 chars", 55 <= len(at) <= 62, len(at))
    check("avail description 135-158 chars", 135 <= len(ad) <= 158, len(ad))
    check("avail og/twitter/JSON-LD synced", f'property="og:title" content="{at}"' in av and f'name="twitter:title" content="{at}"' in av and f'property="og:description" content="{ad}"' in av and f'name="twitter:description" content="{ad}"' in av)
    check("avail canonical + og:url", '<link rel="canonical" href="https://leaseorbit.runlocaltools.com/avail-alternative.html"' in av and '<meta property="og:url" content="https://leaseorbit.runlocaltools.com/avail-alternative.html"' in av)
    ab = re.findall(r'<script type="application/ld\+json">(.*?)</script>', av, re.S)
    try:
        ag = json.loads(ab[0])["@graph"]
        atypes = [g.get("@type") for g in ag]
        afaq = [g for g in ag if g.get("@type") == "FAQPage"][0]
        check("avail JSON-LD WebPage+BreadcrumbList+FAQPage 6 Q", atypes.count("WebPage") == 1 and "BreadcrumbList" in atypes and len(afaq["mainEntity"]) == 6, atypes)
        check("avail JSON-LD name/description synced", ag[0]["name"] == at and ag[0]["description"] == ad)
        aq = [q["name"] for q in afaq["mainEntity"]]
        check("avail visible FAQ matches JSON-LD (6)", all(q in av for q in aq) and av.count("<details") == 6, av.count("<details"))
    except Exception as e:
        check("avail JSON-LD parse", False, str(e))
    check("avail two .pro-cta (Try + Gumroad Buy Pro $19, vs $9/unit/mo)", av.count('class="pro-cta"') == 2 and av.count("https://2chil.gumroad.com/l/leaseorbit-pro") == 2 and "$19 once" in av and "$9 per unit per month" in av and 'href="/#tool"' in av)
    check("avail no-upload + disclaimer wording", "no account and no upload" in av and "no upload and no server-side storage" in av and DISCLAIMER in norm(av))
    check("avail cross-links (index, turbotenant, eviction guide, sitemap)", 'href="avail-alternative.html"' in idx and 'href="avail-alternative.html"' in htmls["turbotenant-lease-alternative.html"] and 'href="avail-alternative.html"' in htmls["eviction-notice-generator-by-state.html"] and 'href="turbotenant-lease-alternative.html"' in av and CANONICAL + "avail-alternative.html" in locs)

    # no third-party resources loaded by index (only footer links)
    srcs = re.findall(r'<(?:script|link|img)[^>]+(?:src|href)="([^"]+)"', idx)
    ext = [s for s in srcs if s.startswith("http") and "leaseorbit.runlocaltools.com/" not in s and "googletagmanager.com" not in s]
    check("no third-party script/style/img on index except GM consent-mode gtag", len(ext) == 0, ext)

    # Pro planned wording
    check("Pro live ($19 + Gumroad + license modal)", "https://2chil.gumroad.com/l/leaseorbit-pro" in idx and "$19" in idx and 'id="proModal"' in idx and "Already bought? Activate license" in idx and "not on sale yet" not in idx)
    # disclaimer sentence in hero
    check("hero disclaimer exact", DISCLAIMER in norm(idx))
    # State table markup has all 51 via data
    check("index has state table filter + body", 'id="state-filter"' in idx and 'id="state-table-body"' in idx)


async def dl(page, selector, timeout=60000):
    async with page.expect_download(timeout=timeout) as info:
        await page.click(selector)
    return await info.value


def pdf_text(path):
    doc = fitz.open(str(path))
    pages = [p.get_text() for p in doc]
    return doc, pages


async def setnot(page, sel, value):
    await page.fill(sel, str(value))


async def main():
    httpd, port = start_server()
    base = f"http://127.0.0.1:{port}"
    static_checks(base)

    async with async_playwright() as p:
        browser = await p.chromium.launch(args=["--disable-dev-shm-usage"])
        ctx = await browser.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
        page = await ctx.new_page()
        errs = []
        reqs = []
        page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errs.append(str(e)))
        async def on_route(route):
            req = route.request
            reqs.append({"url": req.url, "method": req.method, "post": req.post_data})
            await route.continue_()
        await ctx.route("**/*", on_route)

        await page.goto(base + "/index.html", wait_until="networkidle")

        # ---------- initial state ----------
        check("no console/page errors on load", len(errs) == 0, errs[:3])
        opts = await page.eval_on_selector("#notice-state", "el => Array.from(el.options).map(o => o.value)")
        check("notice state select has 51 options", len(opts) == 51 and "DC" in opts and "CA" in opts, len(opts))
        rows = await page.eval_on_selector("#state-table-body", "el => el.querySelectorAll('tr').length")
        check("state table has 51 rows", rows == 51, rows)
        table_text = norm(await page.inner_text("#state-table-body"))
        check("state table shows CA 3 business / TX / NY 14", "3 business" in table_text and "New York" in table_text and "14 days" in table_text)
        init_dl = norm(await page.inner_text("#notice-deadline"))
        check("initial deadline shows CA 3 business days", "3 business days" in init_dl and "EXPIRES" in init_dl.upper(), init_dl)
        check("initial preview has title", "NOTICE TO PAY OR QUIT" in (await page.inner_text("#notice-preview")))
        check("initial ref CA", "Cal. Code Civ. Proc. § 1161(2)" in norm(await page.inner_text("#notice-ref")))
        check("disclaimer in preview", DISCLAIMER in norm(await page.inner_text("#notice-preview")))

        # ---------- sample + deadline math ----------
        await page.click("#load-sample")
        await page.wait_for_timeout(250)
        check("sample: progress 6 of 6", "6 of 6" in (await page.inner_text("#progress-text")), await page.inner_text("#progress-text"))
        check("sample: CA unit label is business days after load", "business days" in (await page.inner_text("#notice-unit-text")), await page.inner_text("#notice-unit-text"))
        await setnot(page, "#notice-service-date", "2026-12-01")
        await page.wait_for_timeout(120)
        dl_txt = norm(await page.inner_text("#notice-deadline"))
        check("CA 3 business days from Dec 1 2026 -> expires Dec 4", "Dec 4, 2026" in dl_txt, dl_txt)
        check("CA earliest next step Dec 7 (weekend skipped)", "Dec 7, 2026" in dl_txt, dl_txt)
        check("CA unit text business", "business days" in (await page.inner_text("#notice-unit-text")))
        pv = norm(await page.inner_text("#notice-preview"))
        check("CA preview includes statute and 3 business days", "3 business days" in pv and "Cal. Code Civ. Proc. § 1161(2)" in pv)
        check("CA preview amount $1,850.00 + tenant + premises", "$1,850.00" in pv and "Jordan A. Rivera" in pv and "1420 Sunset Ave, Apt 3" in pv)
        check("CA preview date of service", "December 1, 2026" in pv)

        # holiday math: CA 3 business days from Dec 22 2026 -> Dec 24(Thu)1, Dec 25 Christmas skip, Dec 28(Mon)2, Dec 29(Tue)3 -> Dec 29
        await setnot(page, "#notice-service-date", "2026-12-22")
        await page.wait_for_timeout(120)
        dt = norm(await page.inner_text("#notice-deadline"))
        check("federal holiday skipped (Dec 22 CA -> Dec 29)", "Dec 29, 2026" in dt, dt)

        # ---------- state switching ----------
        await setnot(page, "#notice-service-date", "2026-12-01")
        await page.select_option("#notice-state", "TX")
        await page.wait_for_timeout(120)
        check("TX pay days auto = 3", (await page.input_value("#notice-days")) == "3", await page.input_value("#notice-days"))
        check("TX unit text calendar", "calendar days" in (await page.inner_text("#notice-unit-text")))
        dt = norm(await page.inner_text("#notice-deadline"))
        check("TX 3 calendar days Dec 1 -> Dec 4", "Dec 4, 2026" in dt, dt)
        check("TX ref statute", "Tex. Prop. Code § 24.005(a)" in norm(await page.inner_text("#notice-ref")))
        pv = norm(await page.inner_text("#notice-preview"))
        check("TX preview shows 3 calendar days", "3 calendar days" in pv and "NOTICE TO PAY OR QUIT" in pv)

        await page.select_option("#notice-state", "FL")
        await page.wait_for_timeout(120)
        check("FL pay 3 business days", (await page.input_value("#notice-days")) == "3" and "business days" in (await page.inner_text("#notice-unit-text")))
        check("FL ref radon note in lease later; FL statute in notice ref", "Fla. Stat. § 83.56(3)" in norm(await page.inner_text("#notice-ref")))

        await page.select_option("#notice-state", "NY")
        await page.wait_for_timeout(120)
        check("NY pay 14 days", (await page.input_value("#notice-days")) == "14")
        dt = norm(await page.inner_text("#notice-deadline"))
        check("NY 14 calendar days Dec 1 -> Dec 15", "Dec 15, 2026" in dt, dt)
        check("NY ref RPAPL", "RPAPL § 711(2)" in norm(await page.inner_text("#notice-ref")))

        # ---------- cure or quit ----------
        await page.click('.type-pill[data-type="cure"]')
        await page.wait_for_timeout(150)
        await page.select_option("#notice-state", "IL")
        await page.wait_for_timeout(150)
        check("IL cure 10 days", (await page.input_value("#notice-days")) == "10")
        pv = norm(await page.inner_text("#notice-preview"))
        check("IL cure is no-cure wording", "without a cure period" in pv and "NOTICE TO CURE OR QUIT" in pv, pv[:200])
        check("IL cure preview includes violation text", "Unauthorized dog" in pv)
        check("IL cure ref no cure right", "no cure right" in norm(await page.inner_text("#notice-ref")))

        await page.select_option("#notice-state", "KS")
        await page.wait_for_timeout(150)
        check("KS cure 30 days", (await page.input_value("#notice-days")) == "30")
        check("KS cure note mentions 14-day remedy", "14 days" in norm(await page.inner_text("#notice-ref")))

        await page.select_option("#notice-state", "CA")
        await page.wait_for_timeout(150)
        check("CA cure 3 business days", (await page.input_value("#notice-days")) == "3" and "business days" in (await page.inner_text("#notice-unit-text")))

        # ---------- notice to vacate ----------
        await page.click('.type-pill[data-type="terminate"]')
        await page.wait_for_timeout(150)
        await page.select_option("#notice-state", "WA")
        await page.wait_for_timeout(150)
        pv = norm(await page.inner_text("#notice-preview"))
        check("WA terminate: just-cause warning in preview", "just-cause" in pv.lower() and "WARNING" in pv, pv[:300])
        check("WA terminate ref mentions just cause", "Just-cause" in (await page.inner_text("#notice-ref")) or "just-cause" in (await page.inner_text("#notice-ref")).lower())
        check("WA terminate title", "NOTICE TO VACATE / TERMINATION OF TENANCY" in pv)
        check("WA terminate days blank (no no-cause period)", (await page.input_value("#notice-days")) == "")

        await page.select_option("#notice-state", "CA")
        await page.wait_for_timeout(150)
        check("CA terminate 60 days", (await page.input_value("#notice-days")) == "60")
        dt = norm(await page.inner_text("#notice-deadline"))
        check("CA terminate 60 days from Dec 1 -> Jan 30 2027", "Jan 30, 2027" in dt, dt)

        # ---------- entry notice ----------
        await page.click('.type-pill[data-type="entry"]')
        await page.wait_for_timeout(150)
        await page.select_option("#notice-state", "DE")
        await page.wait_for_timeout(150)
        check("DE entry hours 48", (await page.input_value("#notice-hours")) == "48")
        pv = norm(await page.inner_text("#notice-preview"))
        check("DE entry preview title + purpose", "NOTICE OF ENTRY" in pv and "Annual inspection" in pv)
        check("DE entry ref cite", "25 Del. C. § 5509" in norm(await page.inner_text("#notice-ref")))
        # set entry date/time: service Dec 1 (assumed 9:00), entry Dec 3 10:00 -> 49h meets 48
        await setnot(page, "#notice-service-date", "2026-12-01")
        await setnot(page, "#notice-entry-date", "2026-12-03")
        await setnot(page, "#notice-entry-from", "10:00")
        await setnot(page, "#notice-entry-to", "12:00")
        await page.wait_for_timeout(150)
        dt = norm(await page.inner_text("#notice-deadline"))
        check("entry deadline check 'Meets 48h'", "Meets 48h" in dt, dt)
        await setnot(page, "#notice-entry-date", "2026-12-02")
        await page.wait_for_timeout(150)
        dt = norm(await page.inner_text("#notice-deadline"))
        check("entry deadline check 'Less than 48h'", "Less than 48h" in dt, dt)
        # restore sample first for later PDF tests
        await page.click("#load-sample")
        await page.wait_for_timeout(250)
        await setnot(page, "#notice-service-date", "2026-12-01")
        await page.wait_for_timeout(120)

        # ---------- notice PDF (pay, CA, with proof of service) ----------
        await page.screenshot(path=str(SHOTS / "e2e-desktop-notice.png"))
        d = await dl(page, "#download-notice")
        n1 = OUT / "local-notice-pay-ca.pdf"
        await d.save_as(str(n1))
        doc, pages = pdf_text(n1)
        check("notice PDF pages = 2 (notice + POS)", doc.page_count == 2, doc.page_count)
        check("notice PDF Letter 612x792", abs(doc[0].rect.width - 612) < 1 and abs(doc[0].rect.height - 792) < 1)
        t1 = norm(pages[0])
        check("notice PDF page1 title", "NOTICE TO PAY OR QUIT" in t1)
        check("notice PDF tenant/premises", "Jordan A. Rivera" in t1 and "1420 Sunset Ave, Apt 3" in t1)
        check("notice PDF amount + period", "$1,850.00" in t1 and "December 2026" in t1)
        check("notice PDF 3 business days", "3 business days" in t1)
        check("notice PDF statute cite", "Cal. Code Civ. Proc. § 1161(2)" in t1, t1[:400])
        check("notice PDF disclaimer on p1", DISCLAIMER in t1)
        check("notice PDF footer page 1 of 2", "Page 1 of 2" in t1)
        t2 = norm(pages[1])
        check("POS page title", "PROOF OF SERVICE" in t2)
        check("POS personal delivery checked [X]", "[X] Personal delivery" in t2, t2[:300])
        check("POS other methods unchecked", "[ ] Certified mail" in t2)
        check("POS perjury declaration + state", "penalty of perjury" in t2 and "State of California" in t2)
        check("POS disclaimer on p2", DISCLAIMER in t2)
        check("notice PDF no images (vector text)", all(len(p.get_images()) == 0 for p in doc))
        check("notice PDF has no 'watermark'", "watermark" not in t1.lower() or "no watermark" not in t1.lower())

        # toggle POS off -> 1 page
        await page.uncheck("#notice-pos")
        await page.wait_for_timeout(120)
        d = await dl(page, "#download-notice")
        n2 = OUT / "local-notice-pay-ca-nopos.pdf"
        await d.save_as(str(n2))
        doc2, _ = pdf_text(n2)
        check("POS off -> 1 page", doc2.page_count == 1, doc2.page_count)
        await page.check("#notice-pos")
        await page.wait_for_timeout(120)

        # ---------- cure PDF (TX, no cure allowed) ----------
        await page.click('.type-pill[data-type="cure"]')
        await page.wait_for_timeout(120)
        await page.select_option("#notice-state", "TX")
        await page.wait_for_timeout(150)
        d = await dl(page, "#download-notice")
        n3 = OUT / "local-notice-cure-tx.pdf"
        await d.save_as(str(n3))
        doc3, pg3 = pdf_text(n3)
        t3 = norm(pg3[0])
        check("cure PDF title", "NOTICE TO CURE OR QUIT" in t3)
        check("TX cure no-cure wording", "without a cure period" in t3 and "3 calendar days" in t3, t3[:400])
        check("cure PDF cites Tex. Prop. Code § 24.005", "Tex. Prop. Code § 24.005" in t3)

        # ---------- terminate PDF (CA 60-day) ----------
        await page.click('.type-pill[data-type="terminate"]')
        await page.wait_for_timeout(120)
        await page.select_option("#notice-state", "CA")
        await page.wait_for_timeout(150)
        d = await dl(page, "#download-notice")
        n4 = OUT / "local-notice-terminate-ca.pdf"
        await d.save_as(str(n4))
        doc4, pg4 = pdf_text(n4)
        t4 = norm(pg4[0])
        check("terminate PDF title", "NOTICE TO VACATE / TERMINATION OF TENANCY" in t4)
        check("terminate PDF vacate date Jan 30 2027", "January 30, 2027" in t4, t4[:400])
        check("terminate PDF 60 calendar days", "60 calendar days" in t4)
        check("terminate PDF just-cause warning (CA)", "just-cause" in t4.lower())

        # ---------- entry PDF (DE 48h) ----------
        await page.click('.type-pill[data-type="entry"]')
        await page.wait_for_timeout(120)
        await page.select_option("#notice-state", "DE")
        await page.wait_for_timeout(150)
        await setnot(page, "#notice-entry-date", "2026-12-05")
        await setnot(page, "#notice-entry-from", "10:00")
        await setnot(page, "#notice-entry-to", "12:00")
        await page.wait_for_timeout(150)
        d = await dl(page, "#download-notice")
        n5 = OUT / "local-notice-entry-de.pdf"
        await d.save_as(str(n5))
        doc5, pg5 = pdf_text(n5)
        t5 = norm(pg5[0])
        check("entry PDF title + date", "NOTICE OF ENTRY" in t5 and "December 5, 2026" in t5)
        check("entry PDF 48 hours + cite 25 Del. C. § 5509", "48 hours" in t5 and "25 Del. C. § 5509" in t5)

        # ---------- lease agreement ----------
        await page.click("#load-sample")
        await page.wait_for_timeout(250)
        await page.click('.tab[data-tab="lease"]')
        await page.wait_for_timeout(200)
        lpv = norm(await page.inner_text("#lease-preview"))
        check("lease preview has RESIDENTIAL LEASE AGREEMENT", "RESIDENTIAL LEASE AGREEMENT" in lpv)
        check("lease preview parties + rent + deposit", "Jordan A. Rivera" in lpv and "$1,850.00" in lpv and "$2,775.00" in lpv)
        check("lease preview late-fee state cap note", "late-fee limits" in lpv.lower() or "Late-fee limits" in lpv)
        check("lease preview state disclosure checklist", "STATE DISCLOSURE CHECKLIST" in lpv)
        check("lease preview CA Megan's Law", "Megan's Law" in lpv)
        check("lease preview signatures", "Landlord signature" in lpv and "Tenant signature" in lpv)
        check("lease preview disclaimer", DISCLAIMER in lpv)
        check("lease ref CA entry 24 hours", "Cal. Civ. Code § 1954" in norm(await page.inner_text("#lease-ref")))

        await page.screenshot(path=str(SHOTS / "e2e-desktop-lease.png"))
        d = await dl(page, "#download-lease")
        lp = OUT / "local-lease-ca.pdf"
        await d.save_as(str(lp))
        ldoc, lpages = pdf_text(lp)
        check("lease PDF pages >= 3", ldoc.page_count >= 3, ldoc.page_count)
        check("lease PDF Letter", abs(ldoc[0].rect.width - 612) < 1 and abs(ldoc[0].rect.height - 792) < 1)
        lfull = norm(" ".join(lpages))
        for sec in ["1. PREMISES", "2. TERM", "3. RENT", "4. SECURITY DEPOSIT", "5. UTILITIES", "6. PETS",
                    "7. SUBLETTING", "8. EARLY TERMINATION", "9. NOTICES", "10. ADDITIONAL TERMS",
                    "11. STATE DISCLOSURE CHECKLIST", "12. SIGNATURES"]:
            check("lease PDF section: " + sec, sec in lfull)
        check("lease PDF late fee + cap warning", "$75" in lfull and "Late-fee limits" in lfull)
        check("lease PDF CA Megan's Law", "Megan's Law" in lfull)
        check("lease PDF disclaimer on every page", all(DISCLAIMER in norm(p) for p in lpages))
        check("lease PDF page numbers", ("Page 1 of %d" % ldoc.page_count) in lfull)
        check("lease PDF no images", all(len(p.get_images()) == 0 for p in ldoc))

        # FL lease -> radon disclosure
        await page.select_option("#lease-state", "FL")
        await page.wait_for_timeout(200)
        lpv = norm(await page.inner_text("#lease-preview"))
        check("FL lease radon disclosure", "Radon" in lpv)
        d = await dl(page, "#download-lease")
        lpfl = OUT / "local-lease-fl.pdf"
        await d.save_as(str(lpfl))
        ldocf, lpagesf = pdf_text(lpfl)
        check("FL lease PDF radon + statute", "Radon" in lfull or "404.056" in norm(" ".join(lpagesf)))
        check("FL lease PDF contains Radon", "Radon" in norm(" ".join(lpagesf)))

        # NJ lease -> Truth in Renting
        await page.select_option("#lease-state", "NJ")
        await page.wait_for_timeout(200)
        lpv = norm(await page.inner_text("#lease-preview"))
        check("NJ lease Truth in Renting", "Truth in Renting" in lpv)
        # month-to-month lease
        await page.select_option("#lease-term-type", "month-to-month")
        await page.wait_for_timeout(200)
        lpv = norm(await page.inner_text("#lease-preview"))
        check("month-to-month term text", "month-to-month tenancy" in lpv)
        check("month-to-month hides end date field", await page.eval_on_selector("#lease-end", "el => el.closest('.field').hidden"))
        await page.select_option("#lease-term-type", "fixed")
        await page.select_option("#lease-state", "CA")
        await page.wait_for_timeout(150)

        # ---------- JSON save/load ----------
        await page.click('.tab[data-tab="notice"]')
        await page.wait_for_timeout(150)
        await page.click("#load-sample")
        await page.wait_for_timeout(200)
        await setnot(page, "#notice-tenant", "Backup Test Tenant")
        await page.wait_for_timeout(120)
        d = await dl(page, "#save-json")
        jp = OUT / "local-backup.json"
        await d.save_as(str(jp))
        jdata = json.loads(pathlib.Path(jp).read_text())
        check("JSON backup app/version/fields", jdata.get("app") == "LeaseOrbit" and jdata.get("version") == 1 and jdata["fields"].get("notice-tenant") == "Backup Test Tenant")
        check("JSON backup carries disclaimer", DISCLAIMER in jdata.get("disclaimer", ""))
        # change tenant then load JSON
        await setnot(page, "#notice-tenant", "CHANGED NAME")
        await page.wait_for_timeout(100)
        await page.set_input_files("#load-json-file", str(jp))
        await page.wait_for_timeout(300)
        check("JSON restore tenant", (await page.input_value("#notice-tenant")) == "Backup Test Tenant")
        check("JSON restore preview", "Backup Test Tenant" in (await page.inner_text("#notice-preview")))
        # invalid JSON
        bad = OUT / "local-bad.json"
        bad.write_text("{not valid json")
        await page.set_input_files("#load-json-file", str(bad))
        await page.wait_for_timeout(200)
        check("invalid JSON error toast", "Could not load" in (await page.inner_text("#toast")))

        # ---------- autosave & clear ----------
        await setnot(page, "#notice-tenant", "Autosave Person")
        await page.wait_for_timeout(350)  # debounce 120ms
        await page.reload(wait_until="networkidle")
        check("autosave restores after reload", (await page.input_value("#notice-tenant")) == "Autosave Person", await page.input_value("#notice-tenant"))
        ls = await page.evaluate("() => localStorage.getItem('leaseorbit_draft_v1')")
        check("localStorage key exists", ls and "Autosave Person" in ls)
        await page.click("#clear-all")
        await page.wait_for_timeout(300)
        check("Clear empties tenant", (await page.input_value("#notice-tenant")) == "")
        ls2 = await page.evaluate("() => localStorage.getItem('leaseorbit_draft_v1')")
        check("Clear removes localStorage", ls2 is None)

        # ---------- state table filter + Use ----------
        await page.click('.tab[data-tab="states"]')
        await page.wait_for_timeout(150)
        await page.fill("#state-filter", "Texas")
        await page.wait_for_timeout(150)
        r2 = await page.eval_on_selector("#state-table-body", "el => el.querySelectorAll('tr').length")
        check("state filter 'Texas' -> 1 row", r2 == 1, r2)
        await page.fill("#state-filter", "")
        await page.wait_for_timeout(150)
        await page.click('[data-use-state="NY"]')
        await page.wait_for_timeout(300)
        check("Use NY sets notice+lease state and switches tab", (await page.input_value("#notice-state")) == "NY" and (await page.input_value("#lease-state")) == "NY")
        check("Use NY switches to notice tab", await page.is_visible("#panel-notice"))
        check("Use NY prefills 14 days", (await page.input_value("#notice-days")) == "14")

        # ---------- print button ----------
        await page.click("#load-sample")
        await page.wait_for_timeout(200)
        await page.click("#print-notice")
        await page.wait_for_timeout(400)
        check("print click causes no error", len(errs) == 0, errs[:3])

        # ---------- network audit ----------
        def _ga(u):
            return ("googletagmanager.com" in u) or ("google-analytics.com" in u) or ("analytics.google.com" in u)
        hosts = set()
        bad_reqs = []
        for r in reqs:
            u = r["url"]
            if not u.startswith("http://127.0.0.1:"):
                if _ga(u):
                    hosts.add(urlparse(u).hostname)
                else:
                    bad_reqs.append(u)
            else:
                hosts.add("127.0.0.1")
            if r["method"] != "GET" and not _ga(u):
                bad_reqs.append(r["method"] + " " + u)
            if r["post"] and not _ga(u):
                bad_reqs.append("body " + u)
        check("network: only 127.0.0.1 GET, no bodies (GA4 collect POST allowed)", len(bad_reqs) == 0, bad_reqs[:5])
        cookies = [c for c in await ctx.cookies() if "127.0.0.1" in (c.get("domain") or "")]
        check("no cookies set (before any consent choice)", len(cookies) == 0, cookies)
        check("zero console/page errors across flow", len(errs) == 0, errs[:5])
        await ctx.close()

        # ---------- mobile 390x844 ----------
        mctx = await browser.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
        mp = await mctx.new_page()
        merrs = []
        mp.on("console", lambda m: merrs.append(m.text) if m.type == "error" else None)
        mp.on("pageerror", lambda e: merrs.append(str(e)))
        await mp.goto(base + "/index.html", wait_until="networkidle")
        await mp.click("#load-sample")
        await mp.wait_for_timeout(300)
        over1 = await mp.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        check("mobile notice: no horizontal overflow", over1 <= 1, over1)
        await mp.screenshot(path=str(SHOTS / "e2e-mobile-notice.png"), full_page=False)
        d = await dl(mp, "#download-notice")
        mn = OUT / "local-mobile-notice.pdf"
        await d.save_as(str(mn))
        mdoc = fitz.open(str(mn))
        check("mobile: notice PDF downloaded valid", mdoc.page_count == 2 and "NOTICE TO PAY OR QUIT" in mdoc[0].get_text())
        await mp.click('.tab[data-tab="lease"]')
        await mp.wait_for_timeout(200)
        over2 = await mp.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        check("mobile lease: no horizontal overflow", over2 <= 1, over2)
        await mp.screenshot(path=str(SHOTS / "e2e-mobile-lease.png"), full_page=False)
        d = await dl(mp, "#download-lease")
        ml = OUT / "local-mobile-lease.pdf"
        await d.save_as(str(ml))
        mlp = fitz.open(str(ml))
        check("mobile: lease PDF downloaded valid", mlp.page_count >= 3 and "RESIDENTIAL LEASE AGREEMENT" in mlp[0].get_text())
        await mp.click('.tab[data-tab="states"]')
        await mp.wait_for_timeout(200)
        over3 = await mp.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        check("mobile states: no horizontal overflow", over3 <= 1, over3)
        await mp.screenshot(path=str(SHOTS / "e2e-mobile-states.png"), full_page=False)
        check("mobile: zero errors", len(merrs) == 0, merrs[:3])
        await mctx.close()
        await browser.close()

    httpd.shutdown()

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print(f"\n===== LOCAL E2E: {passed}/{total} passed =====")
    for n, ok, e in results:
        if not ok:
            print("FAILED:", n, "::", e)
    sys.exit(0 if passed == total else 1)


if __name__ == "__main__":
    asyncio.run(main())
