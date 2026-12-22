#!/usr/bin/env python3
"""LeaseOrbit Pro E2E test (local static server + headless Chromium)."""
import asyncio
import functools
import http.server
import json
import pathlib
import sys
import threading
import warnings
import zipfile
from urllib.parse import parse_qs, quote

warnings.filterwarnings("ignore")
import fitz
from PIL import Image, ImageDraw
from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT.parent / "screenshots"
OUT = ROOT.parent / "test-output"
SHOTS.mkdir(parents=True, exist_ok=True)
OUT.mkdir(parents=True, exist_ok=True)

PRODUCT_URL = "https://2chil.gumroad.com/l/leaseorbit-pro"
PRODUCT_ID = "8MQfpz3RHKQnNP7edhxKTQ=="

results = []
BUCKET = {"page_errors": [], "console_errors": [], "verify_requests": []}


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail else ""), flush=True)


def attach(page):
    page.on("pageerror", lambda e: BUCKET["page_errors"].append(str(e)))
    page.on("console", lambda m: BUCKET["console_errors"].append(m.text) if m.type == "error" else None)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def make_logo(path):
    img = Image.new("RGB", (240, 80), (10, 60, 50))
    d = ImageDraw.Draw(img)
    d.rectangle((8, 8, 232, 72), outline=(52, 211, 153), width=4)
    d.text((30, 30), "OAK STREET PROPERTIES", fill=(255, 255, 255))
    img.save(path)
    return path


async def make_verify_route(route, request, valid_key):
    body = request.post_data or ""
    BUCKET["verify_requests"].append(body)
    q = parse_qs(body)
    key = (q.get("license_key") or [""])[0]
    pid = (q.get("product_id") or [""])[0]
    if key == valid_key and pid == PRODUCT_ID:
        await route.fulfill(status=200, content_type="application/json", body=json.dumps({
            "success": True,
            "purchase": {"email": "buyer@example.com", "product_id": PRODUCT_ID, "refunded": False, "chargebacked": False, "disputed": False}
        }))
    else:
        await route.fulfill(status=404, content_type="application/json", body=json.dumps({
            "success": False, "message": "That license does not exist for the provided product."
        }))


def pdf_info(path):
    doc = fitz.open(path)
    imgs = doc.get_page_images(0)
    txt = "".join(pg.get_text("text") for pg in doc)
    doc.close()
    return imgs, txt


async def text(page, sel):
    return (await page.text_content(sel)) or ""


async def download_via(page, selector, dest_name):
    async with page.expect_download(timeout=60000) as dl:
        await page.click(selector)
    d = await dl.value
    path = OUT / dest_name
    await d.save_as(str(path))
    return d.suggested_filename, path


async def close_modal(page):
    if await page.is_visible("#proModal"):
        await page.click("#btnProClose")
        await page.wait_for_timeout(150)


async def main():
    srv, port = start_server()
    base = f"http://127.0.0.1:{port}/"
    valid_key = "VALID-KEY-1234-ABCD"
    logo_path = make_logo(OUT / "lease-pro-logo-test.png")

    idx = (ROOT / "index.html").read_text(encoding="utf-8")
    projs = (ROOT / "assets/pro.js").read_text(encoding="utf-8")
    check("static: index Pro section Gumroad URL", PRODUCT_URL in idx and "Buy LeaseOrbit Pro — $19" in idx)
    check("static: index Activate license + modal", 'id="proActivateBtn"' in idx and 'id="proModal"' in idx and "Already bought? Activate license" in idx and "Activate license</button>" in idx)
    check("static: pro.js PRODUCT_ID matches Gumroad", f"'{PRODUCT_ID}'" in projs)
    check("static: pro.js PRODUCT_URL", f"'{PRODUCT_URL}'" in projs)
    check("static: Gumroad verify endpoint", "https://api.gumroad.com/v2/licenses/verify" in projs)
    check("static: JSON-LD paid offer $19", '"price": "19"' in idx and PRODUCT_URL in idx)
    check("static: no 'not on sale' left in index", "not on sale yet" not in idx and "Planned —" not in idx)
    check("static: pro.js before app.js", idx.index('src="assets/pro.js"') < idx.index('src="assets/app.js"'))
    check("static: Pro tab + panel present", 'id="tab-pro"' in idx and 'id="panel-pro"' in idx and 'id="proBatchZipBtn"' in idx)

    async with async_playwright() as pw:
        browser = await pw.chromium.launch()
        ctx = await browser.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
        page = await ctx.new_page()
        attach(page)
        page.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
        await ctx.route("https://api.gumroad.com/v2/licenses/verify", lambda route, request: make_verify_route(route, request, valid_key))
        await page.goto(base + "index.html", wait_until="load")
        await page.wait_for_timeout(500)

        # ---------- free ----------
        check("free: pro inactive", await page.evaluate("window.LeasePro.isActive()") is False)
        check("free: proStateText inactive", "not active" in (await text(page, "#proStateText")))
        await page.click("#load-sample")
        await page.wait_for_timeout(300)
        await page.click("#tab-pro")
        await page.wait_for_timeout(200)
        check("free: Pro panel visible after tab click", await page.is_visible("#panel-pro"))
        check("free: profile hint mentions 1 slot", "1 unit slot" in (await text(page, "#proProfileHint")))
        await page.fill("#proProfileName", "Unit A")
        await page.click("#proSaveProfileBtn")
        await page.wait_for_timeout(200)
        check("free: first unit saved (1 item)", await page.locator("#proProfileList .pro-item").count() == 1)
        check("free: localStorage profiles = 1", await page.evaluate("JSON.parse(localStorage.getItem('leaseorbit_profiles_v1')||'[]').length") == 1)
        await page.fill("#proProfileName", "Unit B")
        await page.click("#proSaveProfileBtn")
        await page.wait_for_timeout(200)
        check("free: second unit opens Pro modal", await page.is_visible("#proModal"))
        check("free: still 1 unit", await page.evaluate("JSON.parse(localStorage.getItem('leaseorbit_profiles_v1')||'[]').length") == 1)
        await close_modal(page)

        await page.click("#proLogoBtn")
        await page.wait_for_timeout(200)
        check("free: logo button opens Pro modal", await page.is_visible("#proModal"))
        await close_modal(page)

        await page.fill("#proLetterheadInput", "My Letterhead")
        await page.click("#proLetterheadSaveBtn")
        await page.wait_for_timeout(200)
        check("free: letterhead save opens Pro modal", await page.is_visible("#proModal"))
        await close_modal(page)

        await page.click("#proBatchZipBtn")
        await page.wait_for_timeout(200)
        check("free: batch ZIP opens Pro modal", await page.is_visible("#proModal"))
        await close_modal(page)

        # ---------- license modal ----------
        await page.click("#proActivateBtn")
        await page.wait_for_timeout(200)
        check("modal: opens with key input", await page.is_visible("#licenseKeyInput"))
        await page.fill("#licenseKeyInput", "WRONG-KEY-0000-0000")
        await page.click("#btnActivate")
        await page.wait_for_timeout(400)
        status = await text(page, "#licenseStatus")
        check("modal: invalid key error", "recognized" in status, status)
        check("modal: verify request product_id + key", len(BUCKET["verify_requests"]) == 1 and ("product_id=" + quote(PRODUCT_ID, safe="")) in BUCKET["verify_requests"][0] and "increment_uses_count=false" in BUCKET["verify_requests"][0], str(BUCKET["verify_requests"][:1]))
        await page.fill("#licenseKeyInput", valid_key)
        await page.click("#btnActivate")
        await page.wait_for_timeout(500)
        check("activate: Pro active", await page.evaluate("window.LeasePro.isActive()") is True)
        check("activate: localStorage license + body class", await page.evaluate("JSON.parse(localStorage.getItem('leaseorbit_pro_license')||'null')?.productId") == PRODUCT_ID and await page.evaluate("document.body.classList.contains('pro-active')"))
        check("activate: masked key shown", "…" in (await text(page, "#proStateText")), await text(page, "#proStateText"))
        await page.screenshot(path=str(SHOTS / "e2e-pro-active.png"))
        await close_modal(page)

        # ---------- Pro: unit profiles ----------
        await page.click("#tab-pro")
        await page.wait_for_timeout(150)
        await page.fill("#proProfileName", "Unit B")
        await page.click("#proSaveProfileBtn")
        await page.wait_for_timeout(200)
        check("pro: second unit saved", await page.locator("#proProfileList .pro-item").count() == 2)
        check("pro: profile hint says unlimited", "unlimited" in (await text(page, "#proProfileHint")).lower())
        # modify the notice form, then load Unit A (index 1)
        await page.click("#tab-notice")
        await page.fill("#notice-tenant", "CHANGED TENANT")
        await page.dispatch_event("#notice-tenant", "input")
        await page.click("#tab-pro")
        await page.locator("#proProfileList [data-unit-load]").nth(1).click()
        await page.wait_for_timeout(250)
        await page.click("#tab-notice")
        check("pro: load restores tenant", (await page.input_value("#notice-tenant")) == "Jordan A. Rivera", await page.input_value("#notice-tenant"))
        check("pro: load restores premises", "1420 Sunset Ave" in (await page.input_value("#notice-premises")))
        await page.click("#tab-pro")
        await page.locator("#proProfileList [data-unit-del]").nth(0).click()
        await page.wait_for_timeout(200)
        check("pro: delete removes unit", await page.locator("#proProfileList .pro-item").count() == 1)

        # ---------- Pro: logo + letterhead ----------
        await page.set_input_files("#proLogoInput", str(logo_path))
        await page.wait_for_timeout(600)
        check("pro: logo preview visible", await page.is_visible("#proLogoPreview"))
        await page.fill("#proLetterheadInput", "Oak Street Properties · (555) 010-3300")
        await page.click("#proLetterheadSaveBtn")
        await page.wait_for_timeout(200)
        brand = await page.evaluate("JSON.parse(localStorage.getItem('leaseorbit_brand_v1')||'null')")
        check("pro: brand stored", bool(brand) and str(brand.get("logo", "")).startswith("data:image/png;base64,") and "Oak Street Properties" in brand.get("letterhead", ""), str(brand)[:80])
        await page.click("#tab-notice")
        await page.wait_for_timeout(200)
        notice_prev = await page.inner_html("#notice-preview")
        check("pro: notice preview shows logo + letterhead", 'class="doc-brand-pro"' in notice_prev and '<img' in notice_prev and "Oak Street Properties" in notice_prev)

        fn, npath = await download_via(page, "#download-notice", "pro-notice.pdf")
        nimgs, ntxt = pdf_info(npath)
        check("pro: notice PDF has logo image", len(nimgs) >= 1, str(len(nimgs)))
        check("pro: notice PDF has letterhead + title", "Oak Street Properties" in ntxt and "NOTICE TO PAY OR QUIT" in ntxt)

        await page.click("#tab-lease")
        await page.wait_for_timeout(200)
        fnl, lpath = await download_via(page, "#download-lease", "pro-lease.pdf")
        limgs, ltxt = pdf_info(lpath)
        check("pro: lease PDF has logo image", len(limgs) >= 1, str(len(limgs)))
        check("pro: lease PDF has letterhead + title", "Oak Street Properties" in ltxt and "RESIDENTIAL LEASE AGREEMENT" in ltxt.upper())

        # ---------- Pro: bulk notice ZIP ----------
        await page.click("#tab-notice")
        await page.fill("#notice-premises", "88 Pine Ave, Unit 4B")
        await page.fill("#notice-tenant", "Alex Kim")
        await page.dispatch_event("#notice-tenant", "input")
        await page.click("#tab-pro")
        await page.fill("#proProfileName", "Unit B — Alex Kim")
        await page.click("#proSaveProfileBtn")
        await page.wait_for_timeout(200)
        check("pro: 2 units for bulk", await page.locator("#proProfileList .pro-item").count() == 2)
        await page.select_option("#proBatchType", "pay")
        await page.fill("#proBatchDate", "2026-12-23")
        fnz, zpath = await download_via(page, "#proBatchZipBtn", "pro-notices.zip")
        check("pro: zip filename", fnz == "leaseorbit-notices.zip", fnz)
        zf = zipfile.ZipFile(zpath)
        names = zf.namelist()
        check("pro: zip has 2 notice PDFs + manifest", len([n for n in names if n.endswith(".pdf")]) == 2 and "manifest.txt" in names, str(names))
        pnames = [n for n in names if n.endswith(".pdf")]
        combined = ""
        all_imgs = 0
        for n in pnames:
            d = fitz.open(stream=zf.read(n), filetype="pdf")
            combined += "".join(pg.get_text("text") for pg in d)
            all_imgs += len(d.get_page_images(0))
            d.close()
        check("pro: notices contain both tenants + title", "Jordan A. Rivera" in combined and "Alex Kim" in combined and "NOTICE TO PAY OR QUIT" in combined)
        check("pro: notices include logo", all_imgs >= 2, str(all_imgs))
        check("pro: notices cite CA statute", "Cal. Code Civ. Proc." in combined)
        man = zf.read("manifest.txt").decode("utf-8")
        check("pro: manifest lists units + date", "Unit A" in man and "Unit B" in man and "2026-12-23" in man)
        zf.close()
        await page.click("#tab-notice")
        check("pro: form restored after batch", (await page.input_value("#notice-tenant")) == "Alex Kim", await page.input_value("#notice-tenant"))

        # ---------- deactivate ----------
        await page.click("#proActivateBtn")
        await page.wait_for_timeout(200)
        await page.click("#btnDeactivate")
        await page.wait_for_timeout(200)
        check("deactivate: Pro inactive + license removed", await page.evaluate("window.LeasePro.isActive()") is False and await page.evaluate("localStorage.getItem('leaseorbit_pro_license')") is None)
        await close_modal(page)
        check("deactivate: preview brand block removed", 'class="doc-brand-pro"' not in (await page.inner_html("#notice-preview")))
        fn2, n2 = await download_via(page, "#download-notice", "pro-notice-after-deactivate.pdf")
        imgs2, txt2 = pdf_info(n2)
        check("deactivate: PDF no logo or letterhead", len(imgs2) == 0 and "Oak Street Properties" not in txt2, str(len(imgs2)))

        await page.click("#tab-pro")
        await page.fill("#proProfileName", "Blocked unit")
        await page.click("#proSaveProfileBtn")
        await page.wait_for_timeout(200)
        check("deactivate: unit save opens Pro modal (limit)", await page.is_visible("#proModal"))
        check("deactivate: profile count still 2 (no new save)", await page.evaluate("JSON.parse(localStorage.getItem('leaseorbit_profiles_v1')||'[]').length") == 2)
        await close_modal(page)

        # reactivate + reload persistence
        await page.click("#proActivateBtn")
        await page.fill("#licenseKeyInput", valid_key)
        await page.click("#btnActivate")
        await page.wait_for_timeout(400)
        await page.reload(wait_until="load")
        await page.wait_for_timeout(500)
        check("reload: Pro persists", await page.evaluate("window.LeasePro.isActive()") is True)
        await page.click("#tab-notice")
        check("reload: logo + letterhead active again", 'class="doc-brand-pro"' in (await page.inner_html("#notice-preview")))

        left = [m for m in BUCKET["console_errors"] if "404" not in m and "Failed to load resource" not in m]
        check("zero page errors", not BUCKET["page_errors"], str(BUCKET["page_errors"][:3]))
        check("zero console errors (stubbed 404 allowed)", not left, str(left[:3]))
        await ctx.close()
        await browser.close()

    srv.shutdown()
    passed = sum(1 for r in results if r[1])
    print(f"\nLEASE PRO E2E SUMMARY: {passed}/{len(results)} checks passed")
    fails = [r for r in results if not r[1]]
    for name, _, detail in fails:
        print("FAILED:", name, "—", detail)
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
