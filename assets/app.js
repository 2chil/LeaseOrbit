/* LeaseOrbit — state-aware landlord notices & residential lease drafts.
   100% browser-local: no upload; optional Google Analytics 4 only after consent. */
(function () {
  "use strict";

  var DATA = window.LEASE_STATE;
  var STATES = DATA.states;
  var BY_CODE = {};
  STATES.forEach(function (s) { BY_CODE[s.code] = s; });

  /* GA4 event helper — Consent Mode v2 default is set in <head>; gtag drops
   * storage (cookieless) until the visitor accepts in the consent banner. */
  function track(name, params) {
    try {
      if (typeof window.rltTrack === 'function') window.rltTrack(name, params || {});
      else if (typeof window.gtag === 'function') window.gtag('event', name, params || {});
    } catch (e) { /* analytics must never break the tool */ }
  }

  var APP_NAME = "LeaseOrbit";
  var STORAGE_KEY = "leaseorbit_draft_v1";
  var PRO_PROFILES_KEY = "leaseorbit_profiles_v1";
  var PRO_BRAND_KEY = "leaseorbit_brand_v1";
  var DISCLAIMER = "Not legal advice. Landlord-tenant statutes vary by state, county, and city (including rent-control and just-cause ordinances). Verify all notice periods and mandatory disclosures before serving or signing.";
  var FEDERAL_DISCLOSURES = [
    "Lead-Based Paint Disclosure — required for housing built before 1978 (42 U.S.C. § 4852d) with the EPA pamphlet.",
    "Fair Housing Act — no discriminatory terms, statements or advertising (42 U.S.C. § 3604).",
    "Smoke and carbon-monoxide alarm disclosure/acknowledgment — where required by state or local law."
  ];

  var NOTICE_TYPES = ["pay", "cure", "terminate", "entry"];
  var NOTICE_LABELS = {
    pay: "Pay or Quit",
    cure: "Cure or Quit",
    terminate: "Notice to Vacate / Lease Termination",
    entry: "Notice of Entry"
  };

  // ---------- DOM helpers ----------
  function $(id) { return document.getElementById(id); }
  function val(id) {
    var el = $(id);
    return el ? String(el.value || "").trim() : "";
  }
  function numVal(id) {
    var v = val(id);
    if (v === "") return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function nl2br(s) { return esc(s).replace(/\n/g, "<br>"); }
  function fmtMoney(n) {
    if (n === null || !isFinite(n)) return "";
    return "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function ordinal(n) {
    var s = ["th", "st", "nd", "rd"], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }
  function toast(msg) {
    var t = $("toast");
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.hidden = true; }, 3200);
  }

  // ---------- Dates & federal holidays ----------
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function isoOf(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function parseISO(s) {
    if (!s) return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return isNaN(d.getTime()) ? null : d;
  }
  function addDays(d, n) {
    var x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() + n);
    return x;
  }
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  function fmtDateLong(d) {
    if (!d) return "";
    return MONTHS[d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear();
  }
  function fmtDateShort(d) {
    if (!d) return "";
    return MONTHS[d.getMonth()].slice(0, 3) + " " + d.getDate() + ", " + d.getFullYear();
  }
  function fmtDateWithDay(d) {
    if (!d) return "";
    return WEEKDAYS[d.getDay()] + ", " + fmtDateLong(d);
  }

  function nthWeekday(year, month, weekday, n) {
    // month is 0-based; weekday 0=Sun..6=Sat; n>=1
    var first = new Date(year, month, 1);
    var offset = (weekday - first.getDay() + 7) % 7;
    return new Date(year, month, 1 + offset + (n - 1) * 7);
  }
  function lastWeekday(year, month, weekday) {
    var last = new Date(year, month + 1, 0);
    var offset = (last.getDay() - weekday + 7) % 7;
    return new Date(year, month, last.getDate() - offset);
  }
  function observedDate(d) {
    var day = d.getDay();
    if (day === 6) return addDays(d, -1); // Saturday -> Friday
    if (day === 0) return addDays(d, 1);  // Sunday -> Monday
    return d;
  }
  var holidayCache = {};
  function holidaysForYear(y) {
    if (holidayCache[y]) return holidayCache[y];
    var map = {};
    function add(d, name) { map[isoOf(observedDate(d))] = name; }
    add(new Date(y, 0, 1), "New Year's Day");
    add(nthWeekday(y, 0, 1, 3), "Martin Luther King Jr. Day");
    add(nthWeekday(y, 1, 1, 3), "Washington's Birthday");
    add(lastWeekday(y, 4, 1), "Memorial Day");
    add(new Date(y, 5, 19), "Juneteenth");
    add(new Date(y, 6, 4), "Independence Day");
    add(nthWeekday(y, 8, 1, 1), "Labor Day");
    add(nthWeekday(y, 9, 1, 2), "Columbus Day");
    add(new Date(y, 10, 11), "Veterans Day");
    add(nthWeekday(y, 10, 4, 4), "Thanksgiving Day");
    add(new Date(y, 11, 25), "Christmas Day");
    holidayCache[y] = map;
    return map;
  }
  function holidayName(d) {
    var y = d.getFullYear();
    var m = holidaysForYear(y);
    var key = isoOf(d);
    if (m[key]) return m[key];
    // observed New Year's Day of next year can fall on Dec 31
    var m2 = holidaysForYear(y + 1);
    return m2[key] || "";
  }
  function isWeekend(d) { var w = d.getDay(); return w === 0 || w === 6; }
  function isFederalHoliday(d) { return !!holidayName(d); }
  function isBusinessDay(d) { return !isWeekend(d) && !isFederalHoliday(d); }
  function addBusinessDays(start, n) {
    var d = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    var added = 0;
    while (added < n) {
      d = addDays(d, 1);
      if (isBusinessDay(d)) added++;
    }
    return d;
  }
  function nextBusinessDay(d) {
    var x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    while (!isBusinessDay(x)) x = addDays(x, 1);
    return x;
  }

  function computeDeadline(serviceISO, days, unit) {
    var start = parseISO(serviceISO);
    if (!start || days === null || !(days > 0)) return null;
    var expires = unit === "business" ? addBusinessDays(start, days) : addDays(start, days);
    var earliest = addDays(expires, 1);
    if (unit === "business") earliest = nextBusinessDay(earliest);
    return {
      start: start,
      days: days,
      unit: unit,
      expires: expires,
      earliest: earliest,
      earliestNote: (unit === "business")
        ? "next business day (skip weekends & federal holidays)"
        : (isBusinessDay(earliest) ? "next day" : "next day; court filing may move to the next business day")
    };
  }

  // ---------- State selects, reference boxes, table ----------
  function fillStateSelect(sel) {
    if (!sel) return;
    var html = "";
    STATES.forEach(function (s) {
      html += '<option value="' + s.code + '">' + esc(s.name) + " (" + s.code + ")</option>";
    });
    sel.innerHTML = html;
  }

  function unitLabel(u) { return u === "business" ? "business days (skip weekends & federal holidays)" : "calendar days"; }

  function daysText(obj) {
    if (!obj || obj.days === null || obj.days === undefined) return "No statutory period";
    return obj.days + " " + (obj.unit === "business" ? "business" : "calendar") + " days";
  }

  function stateRefHtml(code, type) {
    var st = BY_CODE[code];
    if (!st) return "";
    var lines = [];
    if (type === "pay") {
      lines.push('<span class="cite">' + esc(st.pay.name) + "</span> — " + esc(daysText(st.pay)) + " · " + esc(st.pay.cite));
      if (st.pay.note) lines.push('<span class="warn">' + esc(st.pay.note) + "</span>");
    } else if (type === "cure") {
      if (st.cure.days === null) {
        lines.push('<span class="cite">No statutory cure period</span> — ' + esc(st.cure.cite || "the lease governs"));
      } else {
        lines.push('<span class="cite">Cure or quit</span> — ' + esc(daysText(st.cure)) + (st.cure.cureAllowed === false ? " (no cure right)" : "") + " · " + esc(st.cure.cite));
      }
      if (st.cure.note) lines.push('<span class="warn">' + esc(st.cure.note) + "</span>");
    } else if (type === "terminate") {
      if (st.mtm.days === null) {
        lines.push('<span class="cite">No no-cause statutory period</span> — ' + esc(st.mtm.cite));
      } else {
        lines.push('<span class="cite">Month-to-month termination</span> — landlord ' + st.mtm.days + " days" + (st.mtm.tenantDays ? " · tenant " + st.mtm.tenantDays + " days" : "") + " · " + esc(st.mtm.cite));
      }
      if (st.mtm.note) lines.push('<span class="warn">' + esc(st.mtm.note) + "</span>");
      if (st.mtm.reason) lines.push('<span class="warn">Just-cause / for-cause rule: a no-cause termination may not be allowed in ' + esc(st.name) + ".</span>");
    } else if (type === "entry") {
      lines.push('<span class="cite">Entry notice</span> — ' + (st.entry.hours ? st.entry.hours + " hours" : "no set hours") + " · " + esc(st.entry.cite));
      if (st.entry.text) lines.push(esc(st.entry.text));
    }
    lines.push("Verify the current statute, service method and any county or city ordinance (rent control, just cause, federal CARES Act 30-day notice for federally backed properties).");
    return '<h4>State reference — ' + esc(st.name) + "</h4><p>" + lines.join("</p><p>") + "</p>";
  }

  function leaseStateRefHtml(code) {
    var st = BY_CODE[code];
    if (!st) return "";
    var items = [];
    items.push("Entry: " + (st.entry.hours ? st.entry.hours + " hours" : "no set statutory hours") + " — " + esc(st.entry.cite) + ". " + esc(st.entry.text));
    items.push("Nonpayment: " + esc(st.pay.name) + " — " + esc(daysText(st.pay)) + " · " + esc(st.pay.cite));
    items.push("Month-to-month: landlord " + (st.mtm.days === null ? "just cause only" : st.mtm.days + " days") + " · tenant " + (st.mtm.tenantDays || "—") + " days · " + esc(st.mtm.cite));
    if (st.mtm.note) items.push(st.mtm.note);
    (st.disclosures || []).forEach(function (d) { items.push(d); });
    return '<h4>State reference — ' + esc(st.name) + '</h4><ul><li>' + items.map(esc).join("</li><li>") + "</li></ul>";
  }

  function renderStateTable(filterText) {
    var tbody = $("state-table-body");
    if (!tbody) return;
    var q = (filterText || "").trim().toLowerCase();
    var rows = "";
    STATES.forEach(function (st) {
      if (q && st.name.toLowerCase().indexOf(q) === -1 && st.code.toLowerCase().indexOf(q) === -1) return;
      var pay = st.pay.days === null ? '<span class="tag-none">No statutory period</span>' : st.pay.days + (st.pay.unit === "business" ? " business" : "") + " days";
      var cure = st.cure.days === null ? '<span class="tag-none">No statutory period</span>' : st.cure.days + (st.cure.unit === "business" ? " business" : "") + " days" + (st.cure.cureAllowed === false ? ' <span class="tag-none">(no cure)</span>' : "");
      var mtm = st.mtm.days === null ? '<span class="tag-just">Just cause only</span>' : st.mtm.days + " days";
      var entry = st.entry.hours ? st.entry.hours + " h" : '<span class="tag-none">No set period</span>';
      var cites = [];
      cites.push(st.pay.cite); if (st.cure.cite) cites.push(st.cure.cite); cites.push(st.mtm.cite); cites.push(st.entry.cite);
      var seen = {};
      var citeText = cites.filter(function (c) { if (!c || seen[c]) return false; seen[c] = true; return true; }).join(" · ");
      rows += '<tr data-code="' + st.code + '">' +
        '<td><strong>' + st.code + "</strong> · " + esc(st.name) + "</td>" +
        '<td class="num">' + pay + "</td>" +
        '<td class="num">' + cure + "</td>" +
        '<td class="num">' + mtm + "</td>" +
        '<td class="num">' + entry + "</td>" +
        '<td class="cite">' + esc(citeText) + "</td>" +
        '<td><button type="button" class="btn-mini use-btn" data-use-state="' + st.code + '">Use</button></td>' +
        "</tr>";
    });
    tbody.innerHTML = rows || '<tr><td colspan="7" class="muted">No state matches that filter.</td></tr>';
    Array.prototype.forEach.call(tbody.querySelectorAll("[data-use-state]"), function (btn) {
      btn.addEventListener("click", function () {
        var code = btn.getAttribute("data-use-state");
        $("notice-state").value = code;
        $("lease-state").value = code;
        applyNoticeDefaults();
        refreshAll();
        switchTab("notice");
        window.scrollTo({ top: $("tool").offsetTop - 70, behavior: "smooth" });
      });
    });
  }

  // ---------- Tabs ----------
  var activeTab = "notice";
  function switchTab(name) {
    activeTab = name;
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (t) {
      var on = t.getAttribute("data-tab") === name;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
    });
    Array.prototype.forEach.call(document.querySelectorAll(".tab-panel"), function (p) {
      p.hidden = p.id !== "panel-" + name;
    });
    updateProgress();
  }

  // ---------- Notice form ----------
  function currentNoticeType() { return $("notice-type").value || "pay"; }

  function applyNoticeDefaults() {
    var st = BY_CODE[$("notice-state").value];
    if (!st) return;
    var type = currentNoticeType();
    var days = "";
    var unit = "calendar";
    var hours = 24;
    if (type === "pay") { days = st.pay.days === null ? "" : String(st.pay.days); unit = st.pay.unit || "calendar"; }
    else if (type === "cure") { days = st.cure.days === null ? "" : String(st.cure.days); unit = st.cure.unit || "calendar"; }
    else if (type === "terminate") { days = st.mtm.days === null ? "" : String(st.mtm.days); unit = "calendar"; }
    else if (type === "entry") { hours = st.entry.hours === null ? 24 : st.entry.hours; }

    if (type !== "entry") {
      $("notice-days").value = days;
      $("notice-days").placeholder = days === "" ? "no statutory period" : "";
      $("notice-unit-text").textContent = days === "" ? "Statute sets no fixed period — check the lease or local rules" : unitLabel(unit);
    }
    $("notice-hours").value = String(hours);
    $("notice-unit").value = unit; // hidden field carrying the counting unit
  }

  function toggleNoticeGroups() {
    var type = currentNoticeType();
    Array.prototype.forEach.call(document.querySelectorAll("#panel-notice [data-for]"), function (el) {
      var list = el.getAttribute("data-for").split(/\s+/);
      el.hidden = list.indexOf(type) === -1;
    });
    Array.prototype.forEach.call(document.querySelectorAll(".type-pill"), function (p) {
      var on = p.getAttribute("data-type") === type;
      p.classList.toggle("active", on);
      p.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function buildNoticeModel() {
    var code = $("notice-state").value;
    var st = BY_CODE[code];
    var type = currentNoticeType();
    var unit = $("notice-unit").value || "calendar";
    var m = {
      code: code,
      st: st,
      type: type,
      typeLabel: NOTICE_LABELS[type],
      unit: unit,
      serviceDate: val("notice-service-date"),
      days: numVal("notice-days"),
      hours: numVal("notice-hours"),
      landlord: val("notice-landlord"),
      landlordAddr: val("notice-landlord-addr"),
      landlordContact: val("notice-landlord-contact"),
      tenant: val("notice-tenant"),
      premises: val("notice-premises"),
      city: val("notice-city"),
      zip: val("notice-zip"),
      amount: numVal("notice-amount"),
      rentPeriod: val("notice-rent-period"),
      cureDesc: val("notice-cure-desc"),
      clause: val("notice-clause"),
      reason: val("notice-reason"),
      entryDate: val("notice-entry-date"),
      entryFrom: val("notice-entry-from"),
      entryTo: val("notice-entry-to"),
      entryPurpose: val("notice-entry-purpose"),
      delivery: val("notice-delivery"),
      server: val("notice-server"),
      pos: !!($("notice-pos") && $("notice-pos").checked)
    };
    m.deadline = (type === "entry") ? null : computeDeadline(m.serviceDate, m.days, unit);
    m.premisesFull = m.premises + (m.premises && (m.city || m.zip) ? ", " + [m.city, m.zip].filter(Boolean).join(" ") : "");
    if (m.premisesFull) m.premisesFull += ", " + st.name;
    return m;
  }

  function noticeTitle(m) {
    if (m.type === "pay") return "NOTICE TO PAY OR QUIT";
    if (m.type === "cure") return "NOTICE TO CURE OR QUIT";
    if (m.type === "terminate") return "NOTICE TO VACATE / TERMINATION OF TENANCY";
    return "NOTICE OF ENTRY";
  }
  function noticeSubtitle(m) {
    if (m.type === "pay") return m.st.pay.name;
    if (m.type === "cure") return m.st.cure.days === null ? "Lease violation" : (m.st.cure.cureAllowed === false ? "Notice to quit (no cure period)" : "Lease violation — cure or quit");
    if (m.type === "terminate") return "End of tenancy / non-renewal";
    return m.st.name + " — landlord entry";
  }

  function proofBlocks(m) {
    var methods = [
      ["personal", "Personal delivery to the tenant named above."],
      ["substituted", "Substituted service: left with a person of suitable age and discretion at the residence and mailed a copy by first-class mail."],
      ["posting", "Posting a copy on the premises and mailing a copy by first-class mail."],
      ["certified", "Certified mail, return receipt requested."]
    ];
    var blocks = [
      { t: "pagebreak", text: "PROOF OF SERVICE" },
      { t: "title", text: "PROOF OF SERVICE" },
      { t: "center", text: m.st.name.toUpperCase() },
      { t: "p", text: "I, " + (m.server || "____________________") + ", declare that on " + (fmtDateLong(parseISO(m.serviceDate)) || "________________") + " I served the foregoing " + noticeTitle(m) + " on " + (m.tenant || "____________________") + " at " + (m.premisesFull || "____________________") + "." },
      { t: "h2", text: "Method of service" }
    ];
    methods.forEach(function (mm) {
      blocks.push({ t: "check", text: mm[1], checked: m.delivery === mm[0] });
    });
    blocks.push({ t: "p", text: "I declare under penalty of perjury under the laws of the State of " + m.st.name + " that the foregoing is true and correct." });
    blocks.push({ t: "sig", lines: [["Signature of server", "Date"]] });
    return blocks;
  }

  function buildNoticeBlocks(m) {
    var blocks = [];
    var d = m.deadline;
    blocks.push({ t: "title", text: noticeTitle(m) });
    blocks.push({ t: "center", text: m.st.name + " — " + noticeSubtitle(m) });
    blocks.push({ t: "p", text: "TO: " + (m.tenant || "__________________________") + "\nAND TO ALL OTHER PERSONS IN POSSESSION OF THE PREMISES" });
    blocks.push({ t: "p", text: "PREMISES: " + (m.premisesFull || "__________________________") });
    blocks.push({ t: "p", text: "DATE OF SERVICE: " + (fmtDateLong(parseISO(m.serviceDate)) || "________________") });

    if (m.type === "pay") {
      blocks.push({ t: "h2", text: "Notice" });
      blocks.push({ t: "p", text: "PLEASE TAKE NOTICE that rent for the above-described Premises is past due and owing in the amount of " + (fmtMoney(m.amount) || "________________") + " for the rental period " + (m.rentPeriod || "________________") + "." });
      var periodTxt = d ? m.days + " " + (m.unit === "business" ? "business" : "calendar") + " days" : "the time required by the lease";
      blocks.push({ t: "p", text: "YOU ARE HEREBY REQUIRED, within " + periodTxt + " after service of this notice upon you, to PAY the full amount of " + (fmtMoney(m.amount) || "the rent due") + " OR QUIT AND DELIVER POSSESSION of the Premises to the Landlord." });
      if (m.st.pay.note) blocks.push({ t: "p", text: "Note: " + m.st.pay.note });
      blocks.push({ t: "p", text: "If you fail to pay the amount due or vacate the Premises within the time required, the Landlord may file an action for possession (eviction) against you and may seek other remedies allowed by law." });
      blocks.push({ t: "statute", text: "Statute reference: " + m.st.pay.cite + " — " + m.st.pay.name + ". This document is a template for reference only; verify the current statute, counting method, service method and any local ordinance before serving." });
    } else if (m.type === "cure") {
      blocks.push({ t: "h2", text: "Notice of lease violation" });
      blocks.push({ t: "p", text: "PLEASE TAKE NOTICE that you are in violation of the rental agreement for the Premises as follows:" });
      blocks.push({ t: "p", text: "Violation: " + (m.cureDesc || "________________________________________") });
      if (m.clause) blocks.push({ t: "p", text: "Lease provision: " + m.clause });
      var cureTxt = d ? m.days + " " + (m.unit === "business" ? "business" : "calendar") + " days" : "the time required by the lease";
      if (m.st.cure.cureAllowed === false) {
        blocks.push({ t: "p", text: "Under " + m.st.name + " law the Landlord may terminate the tenancy without a cure period for this violation. YOU ARE HEREBY REQUIRED to QUIT AND DELIVER POSSESSION of the Premises to the Landlord on or before " + (d ? fmtDateLong(d.expires) : "the date stated in the lease") + (d ? " (" + cureTxt + " after service)" : "") + "." });
      } else if (m.st.cure.days === null) {
        blocks.push({ t: "p", text: "The statute sets no fixed period for this violation; the notice period stated in the lease governs. YOU ARE HEREBY REQUIRED, within " + cureTxt + " after service of this notice upon you, to CURE the violation described above OR QUIT AND DELIVER POSSESSION of the Premises to the Landlord." });
      } else {
        blocks.push({ t: "p", text: "YOU ARE HEREBY REQUIRED, within " + cureTxt + " after service of this notice upon you, to CURE the violation described above OR QUIT AND DELIVER POSSESSION of the Premises to the Landlord." });
      }
      if (m.st.cure.note) blocks.push({ t: "p", text: "Note: " + m.st.cure.note });
      blocks.push({ t: "p", text: "If the violation is not cured or possession is not delivered within the time stated, the Landlord may file an action for possession (eviction) against you and may seek other remedies allowed by law." });
      blocks.push({ t: "statute", text: "Statute reference: " + (m.st.cure.cite || "check your state's residential landlord-tenant act") + ". This document is a template for reference only; verify the current statute, service method and any local ordinance before serving." });
    } else if (m.type === "terminate") {
      blocks.push({ t: "h2", text: "Notice to vacate" });
      blocks.push({ t: "p", text: "PLEASE TAKE NOTICE that the tenancy for the Premises will terminate and you are required to VACATE and deliver possession of the Premises to the Landlord on or before " + (d ? fmtDateLong(d.expires) : "________________") + (d ? " (at least " + m.days + " calendar days after service of this notice)" : "") + "." });
      if (m.reason) blocks.push({ t: "p", text: "Basis for termination: " + m.reason });
      if (m.st.mtm.reason) blocks.push({ t: "p", text: "WARNING: " + m.st.name + " law limits no-cause terminations (just-cause / for-cause rule). A no-cause termination may not be permitted — state a legal reason or check the local ordinance before serving." });
      if (m.st.mtm.note) blocks.push({ t: "p", text: "Note: " + m.st.mtm.note });
      blocks.push({ t: "p", text: "This notice ends the tenancy (for example, a month-to-month tenancy or a lease that is not being renewed). All rent and charges due through the move-out date remain payable." });
      blocks.push({ t: "statute", text: "Statute reference: " + m.st.mtm.cite + ". This document is a template for reference only; verify the current statute, notice period, service method and any local ordinance before serving." });
    } else if (m.type === "entry") {
      blocks.push({ t: "h2", text: "Notice of entry" });
      var entryDate = parseISO(m.entryDate);
      blocks.push({ t: "p", text: "PLEASE TAKE NOTICE that the Landlord or the Landlord's agent intends to enter the Premises on " + (fmtDateWithDay(entryDate) || "________________") + " between " + (m.entryFrom || "________") + " and " + (m.entryTo || "________") + " for the following purpose: " + (m.entryPurpose || "inspection / repairs / showing") + "." });
      blocks.push({ t: "p", text: "This notice is given on " + (fmtDateLong(parseISO(m.serviceDate)) || "________________") + " and provides approximately " + (m.hours || "____") + " hours' advance notice." });
      blocks.push({ t: "p", text: "Entry will be made at reasonable times and for a lawful purpose. In an emergency, or where the tenant requests or consents to entry, the Landlord may enter without this notice as allowed by law." });
      blocks.push({ t: "statute", text: "Statute reference: " + m.st.entry.cite + ". " + m.st.entry.text });
    }

    blocks.push({ t: "p", text: "Landlord / Agent: " + (m.landlord || "__________________________") + (m.landlordAddr ? ", " + m.landlordAddr : "") + (m.landlordContact ? " · " + m.landlordContact : "") });
    blocks.push({ t: "sig", lines: [["Landlord / Agent signature", "Date"]] });
    blocks.push({ t: "disclaimer", text: DISCLAIMER });
    if (m.pos) blocks = blocks.concat(proofBlocks(m));
    return blocks;
  }

  function blocksToNoticeHtml(blocks) {
    var out = "";
    blocks.forEach(function (b) {
      if (b.t === "title") out += "<h1>" + esc(b.text) + "</h1>";
      else if (b.t === "center") out += '<p class="center small-print"><strong>' + esc(b.text) + "</strong></p>";
      else if (b.t === "h2") out += "<h2>" + esc(b.text) + "</h2>";
      else if (b.t === "p") out += "<p>" + nl2br(b.text) + "</p>";
      else if (b.t === "statute") out += '<div class="statute">' + esc(b.text) + "</div>";
      else if (b.t === "check") out += '<p class="checkline">' + (b.checked ? "☑" : "☐") + " " + esc(b.text) + "</p>";
      else if (b.t === "sig") out += sigHtml(b.lines);
      else if (b.t === "disclaimer") out += '<div class="disclaimer">' + esc(b.text) + "</div>";
      else if (b.t === "pagebreak") out += '<div class="page-break">' + esc(b.text) + "</div>";
    });
    return out;
  }
  function sigHtml(lines) {
    var cells = lines.map(function (l) {
      return '<p style="margin:14px 0 4px"><span class="sig-line"></span> &nbsp; <span class="sig-line" style="min-width:110px"></span></p>' +
        '<p class="small-print" style="margin:0 0 6px">' + esc(l[0]) + " &nbsp;&nbsp;&nbsp;&nbsp;&nbsp; " + esc(l[1]) + "</p>";
    }).join("");
    return cells;
  }

  function paperHeader() {
    var head = '<div class="doc-brand"><span>LeaseOrbit — ' + APP_NAME + "</span><span>Template · not legal advice</span></div>";
    var b = activeBrand();
    if (!b.logo && !b.letterhead) return head;
    return '<div class="doc-brand-pro">' + (b.logo ? '<img src="' + b.logo + '" alt="Logo" />' : '') + (b.letterhead ? '<span>' + esc(b.letterhead) + '</span>' : '') + '</div>' + head;
  }

  function renderNoticePreview(m) {
    var blocks = buildNoticeBlocks(m);
    var html = paperHeader() + blocksToNoticeHtml(blocks);
    $("notice-preview").innerHTML = html;
  }

  function renderNoticeDeadline(m) {
    var el = $("notice-deadline");
    if (!el) return;
    if (m.type === "entry") {
      var entryDate = parseISO(m.entryDate);
      var sd = parseISO(m.serviceDate);
      var hours = m.hours || 0;
      var entryStart = null, meets = null;
      if (entryDate && m.entryFrom) {
        var parts = m.entryFrom.split(":");
        entryStart = new Date(entryDate.getFullYear(), entryDate.getMonth(), entryDate.getDate(), Number(parts[0]), Number(parts[1]));
      }
      if (sd && entryStart && hours > 0) {
        // service assumed at 9:00 AM when no time is given
        var serviceAt = new Date(sd.getFullYear(), sd.getMonth(), sd.getDate(), 9, 0);
        meets = (entryStart.getTime() - serviceAt.getTime()) >= hours * 3600 * 1000;
      }
      var html = "";
      html += stat("Service date", sd ? fmtDateShort(sd) : "—");
      html += stat("Advance notice", hours ? hours + " hours" : "—");
      html += stat("Proposed entry", entryStart ? fmtDateShort(entryStart) + " " + m.entryFrom + "–" + (m.entryTo || "") : "—");
      html += stat("Notice period check", meets === null ? "—" : (meets ? "Meets " + hours + "h" : "Less than " + hours + "h"), meets === false ? "bad" : "");
      el.innerHTML = html;
      return;
    }
    if (!m.deadline) {
      el.innerHTML = '<div class="deadline-stat"><span>Deadline</span><strong>Enter a service date and notice period</strong></div>' +
        (m.days === null ? '<div class="deadline-stat bad"><span>Statute note</span><strong>No fixed statutory period — set the period in the lease</strong></div>' : "");
      return;
    }
    var d = m.deadline;
    var exp = fmtDateShort(d.expires) + " (" + WEEKDAYS[d.expires.getDay()].slice(0, 3) + ")";
    var earliestLabel = m.type === "terminate" ? "Vacate date (ends)" : "Earliest next step";
    var html2 = "";
    html2 += stat("Service date", fmtDateShort(d.start));
    html2 += stat("Notice period", d.days + " " + (d.unit === "business" ? "business" : "calendar") + " days");
    html2 += stat(m.type === "terminate" ? "Vacate on or before" : "Expires (last day)", exp);
    html2 += stat(earliestLabel, fmtDateShort(d.earliest) + (d.unit === "business" ? " (next business day)" : ""));
    if (isFederalHoliday(d.expires)) html2 += stat("Holiday", holidayName(d.expires));
    el.innerHTML = html2;
  }
  function stat(label, value, cls) {
    return '<div class="deadline-stat' + (cls ? " " + cls : "") + '"><span>' + esc(label) + "</span><strong>" + esc(value) + "</strong></div>";
  }

  // ---------- Lease form ----------
  function toggleLeaseGroups() {
    var term = $("lease-term-type").value;
    Array.prototype.forEach.call(document.querySelectorAll("#panel-lease [data-term]"), function (el) {
      el.hidden = el.getAttribute("data-term").split(/\s+/).indexOf(term) === -1;
    });
  }

  function buildLeaseModel() {
    var code = $("lease-state").value;
    var st = BY_CODE[code];
    function checked(id) { var el = $(id); return !!(el && el.checked); }
    var utils = [];
    if (checked("lease-util-water")) utils.push("water");
    if (checked("lease-util-gas")) utils.push("natural gas");
    if (checked("lease-util-electric")) utils.push("electricity");
    if (checked("lease-util-internet")) utils.push("internet");
    if (checked("lease-util-trash")) utils.push("trash");
    var otherUtil = val("lease-util-other");
    if (otherUtil) utils.push(otherUtil);
    return {
      code: code,
      st: st,
      landlord: val("lease-landlord"),
      landlordAddr: val("lease-landlord-addr"),
      landlordContact: val("lease-landlord-contact"),
      tenant: val("lease-tenant"),
      premises: val("lease-premises"),
      termType: $("lease-term-type").value,
      start: val("lease-start"),
      end: val("lease-end"),
      rent: numVal("lease-rent"),
      dueDay: numVal("lease-due-day"),
      paymentTo: val("lease-payment-to"),
      grace: numVal("lease-grace"),
      lateFee: val("lease-late-fee"),
      deposit: numVal("lease-deposit"),
      depositDays: numVal("lease-deposit-days"),
      utilities: utils,
      pets: $("lease-pets").value,
      petDetail: val("lease-pet-detail"),
      petRent: numVal("lease-pet-rent"),
      sublet: $("lease-sublet").value,
      earlyTerm: val("lease-early-term"),
      extra: val("lease-extra"),
      signingDate: val("lease-signing-date"),
      // disclosure checkboxes
      discLead: checked("lease-disc-lead"),
      discRadon: checked("lease-disc-radon"),
      discState: checked("lease-disc-state")
    };
  }

  function disclosureItems(l) {
    var items = FEDERAL_DISCLOSURES.slice();
    (l.st.disclosures || []).forEach(function (x) { items.push(l.st.name + ": " + x); });
    items.push(l.st.name + " security-deposit return deadline and itemization (deposit return: " + (l.depositDays ? l.depositDays + " days" : "check state statute") + ").");
    items.push(l.st.name + " notice of landlord/tenant rights or ordinance summary, if required by state or city.");
    items.push("Rent control / just-cause / rent-increase notice and caps — check the state statute and the city or county ordinance.");
    items.push("Mold, bed bug, flood, smoke/CO alarm or other property-condition disclosure required by state or local law.");
    return items;
  }

  function buildLeaseBlocks(l) {
    var b = [];
    var st = l.st;
    b.push({ t: "title", text: "RESIDENTIAL LEASE AGREEMENT" });
    b.push({ t: "center", text: st.name + " · draft for review" });
    b.push({ t: "p", text: 'This Residential Lease Agreement ("Lease") is made on ' + (fmtDateLong(parseISO(l.signingDate)) || "________________") + " between:" });
    b.push({ t: "p", text: "LANDLORD: " + (l.landlord || "__________________________") + (l.landlordAddr ? ", " + l.landlordAddr : "") + (l.landlordContact ? " · " + l.landlordContact : "") });
    b.push({ t: "p", text: "TENANT(S): " + (l.tenant || "__________________________") });

    b.push({ t: "h2", text: "1. Premises" });
    b.push({ t: "p", text: "Landlord leases to Tenant the residential premises described as " + (l.premises || "__________________________") + ', ' + st.name + ' ("Premises"), for residential use only, together with the following included items: ________________________________________.' });

    b.push({ t: "h2", text: "2. Term" });
    if (l.termType === "fixed") {
      b.push({ t: "p", text: "This Lease begins on " + (fmtDateLong(parseISO(l.start)) || "________________") + " and ends on " + (fmtDateLong(parseISO(l.end)) || "________________") + ", unless terminated earlier as provided in this Lease or by law." });
    } else {
      b.push({ t: "p", text: "This is a month-to-month tenancy beginning on " + (fmtDateLong(parseISO(l.start)) || "________________") + " and continuing until terminated by either party as provided by " + st.name + " law (" + (st.mtm.days === null ? "just-cause rules apply" : st.mtm.days + " days' notice by the Landlord") + "; " + st.mtm.cite + ")." });
      if (st.mtm.note) b.push({ t: "p", text: "Note: " + st.mtm.note });
    }

    b.push({ t: "h2", text: "3. Rent" });
    b.push({ t: "p", text: "Tenant shall pay rent of " + (fmtMoney(l.rent) || "________") + " per month, due on the " + (l.dueDay ? ordinal(l.dueDay) : "____") + " day of each month, without demand, at " + (l.paymentTo || l.landlordAddr || "the Landlord's address above") + "." });
    if (l.grace !== null) b.push({ t: "p", text: "Grace period: " + l.grace + " days. " + (l.grace === 0 ? "No grace period." : "Rent is late if not received within the grace period.") });
    if (l.lateFee) b.push({ t: "p", text: "Late fee: " + l.lateFee + ". A late fee will be charged as stated here subject to the maximum allowed by " + st.name + " law and any local ordinance." });
    b.push({ t: "statute", text: "Late-fee limits and grace-period rules vary by state and city. Confirm the maximum permitted late fee under " + st.name + " law before signing; a fee above the statutory cap may not be enforceable." });
    b.push({ t: "p", text: "Nonpayment of rent: " + st.pay.name + " — " + daysText(st.pay) + " (" + st.pay.cite + ")." });

    b.push({ t: "h2", text: "4. Security Deposit" });
    b.push({ t: "p", text: "Tenant shall pay a security deposit of " + (fmtMoney(l.deposit) || "$________") + " on signing." + (l.depositDays !== null ? " The Landlord shall return the deposit, with an itemized statement of any deductions, within " + l.depositDays + " days after the tenancy ends, as required by " + st.name + " law." : "") });
    b.push({ t: "statute", text: "Security-deposit deadlines, itemization rules and interest requirements vary by state. Confirm the deadline and permitted deductions under " + st.name + " law before signing." });

    b.push({ t: "h2", text: "5. Utilities and Services" });
    b.push({ t: "p", text: l.utilities.length
      ? "Tenant pays for: " + l.utilities.join(", ") + ". All other utilities and services are the Landlord's responsibility unless otherwise stated in this Lease."
      : "Tenant pays for the following utilities and services: ________________________________________. All others are the Landlord's responsibility unless otherwise stated in this Lease." });

    b.push({ t: "h2", text: "6. Pets" });
    if (l.pets === "none") b.push({ t: "p", text: "No pets are permitted on the Premises except as required for a service or assistance animal by law." });
    else if (l.pets === "case") b.push({ t: "p", text: "Pets are permitted only with the Landlord's prior written approval, which may be withheld in the Landlord's discretion. Approved pets: " + (l.petDetail || "as approved in writing") + "." + (l.petRent !== null ? " Pet rent: " + fmtMoney(l.petRent) + " per month." : "") });
    else b.push({ t: "p", text: (l.pets === "cats" ? "Cats" : "Dogs") + " are permitted, subject to the Landlord's reasonable rules and any applicable pet deposit or pet rent" + (l.petRent !== null ? " (" + fmtMoney(l.petRent) + " per month)" : "") + ". Details: " + (l.petDetail || "________________________________________") + "." });

    b.push({ t: "h2", text: "7. Subletting and Assignment" });
    if (l.sublet === "forbidden") b.push({ t: "p", text: "Tenant shall not sublet the Premises or assign this Lease without the Landlord's prior written consent." });
    else if (l.sublet === "consent") b.push({ t: "p", text: "Tenant may sublet the Premises or assign this Lease only with the Landlord's prior written consent, which shall not be unreasonably withheld." });
    else b.push({ t: "p", text: "Tenant may sublet the Premises or assign this Lease with prior written notice to the Landlord, subject to the Landlord's reasonable approval and applicable law." });

    b.push({ t: "h2", text: "8. Early Termination" });
    b.push({ t: "p", text: l.earlyTerm || "Tenant may terminate this Lease early only as allowed by law or with the Landlord's written consent. An early-termination fee may apply as stated here: ________________________________________." });
    b.push({ t: "p", text: "Landlord entry: Landlord may enter the Premises at reasonable times with notice as required by " + st.name + " law" + (st.entry.hours ? " (" + st.entry.hours + " hours)" : "") + " — " + st.entry.cite + ". " + st.entry.text });

    b.push({ t: "h2", text: "9. Notices and Default" });
    b.push({ t: "p", text: "Notices to Tenant: " + (l.premises || "the Premises") + ". Notices to Landlord: " + (l.landlordAddr || "the Landlord's address above") + "." });
    b.push({ t: "p", text: "If rent is not paid when due, or Tenant breaches this Lease, Landlord may terminate the tenancy as provided by " + st.name + " law (" + st.pay.cite + ")." });

    b.push({ t: "h2", text: "10. Additional Terms" });
    b.push({ t: "p", text: l.extra || "None." });

    b.push({ t: "pagebreak", text: "Disclosure checklist & signatures" });
    b.push({ t: "h2", text: "11. State Disclosure Checklist — verify before signing" });
    b.push({ t: "p", text: "Check each item required for this property in " + st.name + " and in the city or county where the Premises is located:" });
    disclosureItems(l).forEach(function (item) {
      b.push({ t: "check", text: item, checked: false });
    });

    b.push({ t: "h2", text: "12. Signatures" });
    b.push({ t: "p", text: "Landlord: " + (l.landlord || "__________________________") });
    b.push({ t: "sig", lines: [["Landlord signature", "Date"]] });
    b.push({ t: "p", text: "Tenant: " + (l.tenant || "__________________________") });
    b.push({ t: "sig", lines: [["Tenant signature", "Date"]] });
    b.push({ t: "disclaimer", text: DISCLAIMER });
    return b;
  }

  function renderLeasePreview(l) {
    var blocks = buildLeaseBlocks(l);
    $("lease-preview").innerHTML = paperHeader() + blocksToNoticeHtml(blocks);
    // disclosures list beside form
    var items = disclosureItems(l);
    var html = "<h4>Disclosure checklist for " + esc(l.st.name) + "</h4><ul>";
    html += '<li><label class="check-opt"><input type="checkbox" id="lease-disc-lead"' + (l.discLead ? " checked" : "") + "> Lead-based paint disclosure (pre-1978 housing)</label></li>";
    html += '<li><label class="check-opt"><input type="checkbox" id="lease-disc-radon"' + (l.discRadon ? " checked" : "") + "> Radon / property-condition disclosure (if required in this state)</label></li>";
    html += '<li><label class="check-opt"><input type="checkbox" id="lease-disc-state"' + (l.discState ? " checked" : "") + "> State or city tenant-rights / ordinance summary attached</label></li>";
    html += "</ul><ul>" + items.slice(3).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>";
    $("lease-disclosures").innerHTML = html;
    // re-bind disclosure checkboxes (they are re-rendered)
    ["lease-disc-lead", "lease-disc-radon", "lease-disc-state"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("change", onFormChanged);
    });
  }

  // ---------- Preview rendering dispatch ----------
  function refreshNotice() {
    var m = buildNoticeModel();
    if (m.type !== "entry") {
      $("notice-unit-text").textContent = (m.days === null)
        ? "Statute sets no fixed period — check the lease or local rules"
        : unitLabel(m.unit);
    }
    $("notice-ref").innerHTML = stateRefHtml(m.code, m.type);
    renderNoticeDeadline(m);
    renderNoticePreview(m);
  }
  function refreshLease() {
    var l = buildLeaseModel();
    $("lease-ref").innerHTML = leaseStateRefHtml(l.code);
    var disc1 = l.discLead, disc2 = l.discRadon, disc3 = l.discState;
    renderLeasePreview(l);
    // restore checkbox state after rerender
    if ($("lease-disc-lead")) $("lease-disc-lead").checked = disc1;
    if ($("lease-disc-radon")) $("lease-disc-radon").checked = disc2;
    if ($("lease-disc-state")) $("lease-disc-state").checked = disc3;
  }
  function refreshAll() {
    toggleNoticeGroups();
    toggleLeaseGroups();
    refreshNotice();
    refreshLease();
    updateProgress();
  }

  function updateProgress() {
    var el = $("progress-text"), bar = $("progress-bar");
    if (!el) return;
    var m = buildNoticeModel();
    var need = [m.code, m.tenant, m.premises, m.serviceDate];
    if (m.type === "pay") need.push(m.amount !== null, m.days);
    else if (m.type === "cure") need.push(m.cureDesc, m.days);
    else if (m.type === "terminate") need.push(m.days);
    else need.push(m.entryDate, m.entryFrom, m.entryTo, m.entryPurpose);
    var have = need.filter(function (x) { return x !== null && x !== undefined && String(x).trim() !== ""; }).length;
    el.textContent = "Notice fields complete: " + have + " of " + need.length + " · " + m.st.code + " · " + NOTICE_LABELS[m.type];
    if (bar) bar.style.width = Math.round((have / need.length) * 100) + "%";
  }

  // ---------- PDF (pdf-lib) ----------
  function winAnsiSafe(str) {
    var s = String(str == null ? "" : str);
    var out = "";
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      var code = ch.charCodeAt(0);
      if (code === 9) { out += " "; continue; }
      if (code === 10) { out += "\n"; continue; }
      if (code >= 32 && code <= 126) { out += ch; continue; }
      if (ch === "–" || ch === "—") { out += "-"; continue; }
      if (ch === "‘" || ch === "’") { out += "'"; continue; }
      if (ch === "“" || ch === "”") { out += '"'; continue; }
      if (ch === "•") { out += "*"; continue; }
      if (ch === "…") { out += "..."; continue; }
      if (code >= 160 && code <= 255) { out += ch; continue; }
      out += "";
    }
    return out;
  }

  function Flow(doc, fonts) {
    this.doc = doc;
    this.fonts = fonts;
    this.page = null;
    this.y = 0;
    this.pages = [];
    this.marginX = 54;
    this.top = 792 - 54;
    this.bottom = 96; // reserve for footer
    this.width = 612 - 108;
    this.newPage();
  }
  Flow.prototype.newPage = function () {
    this.page = this.doc.addPage([612, 792]);
    this.pages.push(this.page);
    this.y = this.top;
  };
  Flow.prototype.ensure = function (h) {
    if (this.y - h < this.bottom) this.newPage();
  };
  Flow.prototype.wrap = function (text, size, font) {
    var paragraphs = winAnsiSafe(text).split("\n");
    var lines = [];
    var maxW = this.width;
    for (var p = 0; p < paragraphs.length; p++) {
      var words = paragraphs[p].split(/\s+/).filter(function (w) { return w.length; });
      if (!words.length) { lines.push(""); continue; }
      var line = "";
      for (var i = 0; i < words.length; i++) {
        var test = line ? line + " " + words[i] : words[i];
        if (font.widthOfTextAtSize(test, size) <= maxW) { line = test; }
        else {
          if (line) lines.push(line);
          // break a very long word
          var w = words[i];
          while (font.widthOfTextAtSize(w, size) > maxW) {
            var cut = w.length;
            while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > maxW) cut--;
            lines.push(w.slice(0, cut));
            w = w.slice(cut);
          }
          line = w;
        }
      }
      if (line) lines.push(line);
    }
    return lines;
  };
  Flow.prototype.para = function (text, opts) {
    opts = opts || {};
    var size = opts.size || 10;
    var font = opts.bold ? this.fonts.bold : (opts.font || this.fonts.regular);
    var lh = opts.lineHeight || size * 1.42;
    var indent = opts.indent || 0;
    var maxW = this.width - indent;
    var lines = this.wrap(text, size, font);
    for (var i = 0; i < lines.length; i++) {
      this.ensure(lh);
      if (lines[i] !== "") {
        // wrap again with reduced width if indented
        var w = font.widthOfTextAtSize(lines[i], size);
        if (w > maxW) {
          var sub = this.wrap(lines[i], size, font);
          for (var j = 0; j < sub.length; j++) {
            this.ensure(lh);
            this.page.drawText(sub[j], { x: this.marginX + indent, y: this.y - size, size: size, font: font, color: opts.color || PDFLib.rgb(0.09, 0.12, 0.17) });
            this.y -= lh;
          }
          continue;
        }
        this.page.drawText(lines[i], { x: this.marginX + indent, y: this.y - size, size: size, font: font, color: opts.color || PDFLib.rgb(0.09, 0.12, 0.17) });
      }
      this.y -= lh;
    }
    if (opts.spaceAfter) this.y -= opts.spaceAfter;
  };
  Flow.prototype.rule = function (gapBefore, gapAfter) {
    this.ensure((gapBefore || 0) + (gapAfter || 0) + 4);
    this.y -= (gapBefore || 0);
    this.page.drawLine({ start: { x: this.marginX, y: this.y }, end: { x: 612 - this.marginX, y: this.y }, thickness: 0.7, color: PDFLib.rgb(0.6, 0.66, 0.74) });
    this.y -= (gapAfter || 0);
  };
  Flow.prototype.checkedBox = function (text, size, checked) {
    var s = size || 9.5;
    var box = winAnsiSafe(text);
    this.para((checked ? "[X]  " : "[  ]  ") + box, { size: s, spaceAfter: 1 });
  };

  async function downloadPdf(blocks, filename, footerTitle) {
    var bytes = await renderPdfBytes(blocks, footerTitle);
    saveBlob(new Blob([bytes], { type: "application/pdf" }), filename);
    return bytes;
  }

  async function renderPdfBytes(blocks, footerTitle) {
    var PDFLib = window.PDFLib;
    var doc = await PDFLib.PDFDocument.create();
    doc.setTitle(footerTitle);
    doc.setAuthor("LeaseOrbit");
    doc.setSubject("Template — not legal advice");
    doc.setProducer("LeaseOrbit (pdf-lib)");
    var regular = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
    var bold = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
    var fonts = { regular: regular, bold: bold };
    var flow = new Flow(doc, fonts);

    /* Pro: logo + letterhead band above the document title */
    var brand = activeBrand();
    var logoImg = brand.logo ? await embedLogoImage(doc, brand.logo) : null;
    if (logoImg || brand.letterhead) {
      var lh = 0, lw = 0;
      if (logoImg) {
        var lsc = Math.min(120 / (logoImg.width || 200), 26 / (logoImg.height || 60));
        lw = (logoImg.width || 200) * lsc; lh = (logoImg.height || 60) * lsc;
        flow.page.drawImage(logoImg, { x: flow.marginX, y: flow.top - lh + 2, width: lw, height: lh });
      }
      if (brand.letterhead) {
        var avail = flow.width - (logoImg ? lw + 14 : 0);
        var le = winAnsiSafe(brand.letterhead).slice(0, 120);
        var lsz = 9;
        while (lsz > 6 && bold.widthOfTextAtSize(le, lsz) > avail) lsz -= 0.5;
        if (bold.widthOfTextAtSize(le, lsz) > avail) {
          while (le.length > 3 && bold.widthOfTextAtSize(le + "\u2026", lsz) > avail) le = le.slice(0, -1);
          le = le + "\u2026";
        }
        var ltw = bold.widthOfTextAtSize(le, lsz);
        flow.page.drawText(le, { x: 612 - flow.marginX - ltw, y: flow.top - Math.max(lh, 12) + 4, size: lsz, font: bold, color: PDFLib.rgb(0.05, 0.1, 0.16) });
      }
      flow.y = flow.top - (Math.max(lh, 12) + 8);
    }

    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (b.t === "title") {
        flow.ensure(30);
        flow.para(b.text, { size: 15, bold: true, color: PDFLib.rgb(0.05, 0.1, 0.16) });
        flow.y -= 2;
      } else if (b.t === "center") {
        flow.para(b.text, { size: 9.5, bold: true, color: PDFLib.rgb(0.25, 0.32, 0.42) });
        flow.y -= 4;
      } else if (b.t === "h2") {
        flow.ensure(24);
        flow.y -= 4;
        flow.para(b.text.toUpperCase(), { size: 9.5, bold: true, color: PDFLib.rgb(0.05, 0.35, 0.28) });
        flow.rule(1, 4);
      } else if (b.t === "p") {
        flow.para(b.text, { size: 9.8, spaceAfter: 5 });
      } else if (b.t === "statute") {
        flow.ensure(30);
        flow.y -= 2;
        flow.para(b.text, { size: 8.4, color: PDFLib.rgb(0.25, 0.32, 0.42), spaceAfter: 6 });
      } else if (b.t === "check") {
        flow.checkedBox(b.text, 9, !!b.checked);
      } else if (b.t === "sig") {
        flow.ensure(40);
        flow.y -= 16;
        flow.page.drawLine({ start: { x: flow.marginX, y: flow.y }, end: { x: flow.marginX + 230, y: flow.y }, thickness: 0.8, color: PDFLib.rgb(0.2, 0.26, 0.34) });
        flow.page.drawLine({ start: { x: flow.marginX + 260, y: flow.y }, end: { x: flow.marginX + 380, y: flow.y }, thickness: 0.8, color: PDFLib.rgb(0.2, 0.26, 0.34) });
        flow.y -= 10;
        var labels = (b.lines && b.lines[0]) || ["Signature", "Date"];
        flow.page.drawText(winAnsiSafe(labels[0]), { x: flow.marginX, y: flow.y - 8, size: 8, font: regular, color: PDFLib.rgb(0.3, 0.36, 0.45) });
        flow.page.drawText(winAnsiSafe(labels[1]), { x: flow.marginX + 260, y: flow.y - 8, size: 8, font: regular, color: PDFLib.rgb(0.3, 0.36, 0.45) });
        flow.y -= 22;
      } else if (b.t === "disclaimer") {
        flow.ensure(54);
        flow.y -= 6;
        // 3-line orange notice box
        flow.page.drawRectangle({ x: flow.marginX - 4, y: flow.y - 46, width: flow.width + 8, height: 48, color: PDFLib.rgb(1, 0.976, 0.94), borderColor: PDFLib.rgb(0.99, 0.75, 0.45), borderWidth: 0.6 });
        flow.para(b.text, { size: 7.4, color: PDFLib.rgb(0.5, 0.2, 0.07) });
        flow.y -= 10;
      } else if (b.t === "pagebreak") {
        flow.newPage();
        flow.y -= 4;
      }
    }

    // Footers on every page with the full disclaimer
    var total = flow.pages.length;
    for (var p = 0; p < total; p++) {
      var page = flow.pages[p];
      page.drawLine({ start: { x: 54, y: 74 }, end: { x: 558, y: 74 }, thickness: 0.5, color: PDFLib.rgb(0.72, 0.76, 0.82) });
      var discLines = flow.wrap(DISCLAIMER, 6.9, regular);
      var fy = 66;
      for (var dl = 0; dl < Math.min(discLines.length, 3); dl++) {
        page.drawText(discLines[dl], { x: 54, y: fy, size: 6.9, font: regular, color: PDFLib.rgb(0.45, 0.5, 0.58) });
        fy -= 8.4;
      }
      page.drawText(winAnsiSafe("LeaseOrbit | Template, not legal advice | Page " + (p + 1) + " of " + total), { x: 54, y: 30, size: 7, font: regular, color: PDFLib.rgb(0.45, 0.5, 0.58) });
    }

    var bytes = await doc.save();
    return bytes;
  }

  function saveBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 500);
  }

  async function downloadNotice() {
    var m = buildNoticeModel();
    if (!m.tenant || !m.premises) { toast("Add the tenant name and premises address first."); return; }
    if (!m.serviceDate) { toast("Add the date of service first."); return; }
    if (m.type !== "entry" && m.days === null) { toast("Enter the notice period in days (the statute sets no fixed period)."); return; }
    var blocks = buildNoticeBlocks(m);
    var fn = "leaseorbit-notice-" + m.type + "-" + m.code + "-" + (m.serviceDate || "undated") + ".pdf";
    try {
      await downloadPdf(blocks, fn, noticeTitle(m) + " — " + m.st.name);
      track("pdf_export", { kind: "notice", pro: isPro() });
      toast("Notice PDF downloaded (" + fn + ")");
    } catch (e) {
      console.error(e);
      toast("Could not build the PDF: " + e.message);
    }
  }

  async function downloadLease() {
    var l = buildLeaseModel();
    if (!l.landlord || !l.tenant || !l.premises) { toast("Add the landlord, tenant and premises first."); return; }
    var blocks = buildLeaseBlocks(l);
    var fn = "leaseorbit-residential-lease-" + l.code + ".pdf";
    try {
      await downloadPdf(blocks, fn, "Residential Lease Agreement — " + l.st.name);
      track("pdf_export", { kind: "residential_lease", pro: isPro() });
      toast("Lease PDF downloaded (" + fn + ")");
    } catch (e) {
      console.error(e);
      toast("Could not build the PDF: " + e.message);
    }
  }

  // ---------- Print ----------
  function printPreview(previewId, title) {
    var html = $(previewId).innerHTML;
    var frame = document.createElement("iframe");
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    document.body.appendChild(frame);
    var doc = frame.contentDocument || frame.contentWindow.document;
    var css = "body{font-family:Georgia,'Times New Roman',serif;color:#17202c;margin:34px;font-size:12.5px;line-height:1.55}" +
      "h1{font-size:17px;text-align:center;margin:0 0 4px}h2{font-size:12.5px;text-transform:uppercase;letter-spacing:.04em;border-bottom:1px solid #94a3b8;margin:16px 0 4px;padding-bottom:2px}" +
      "p{margin:0 0 9px}.center{text-align:center}.small-print{font-size:10px;color:#475569}" +
      ".statute{font-size:10.5px;color:#334155;background:#f1f5f9;border-left:3px solid #0f766e;padding:7px 10px;margin:10px 0;font-family:Arial,sans-serif}" +
      ".disclaimer{font-family:Arial,sans-serif;font-size:9.5px;color:#7c2d12;background:#fff7ed;border:1px solid #fdba74;padding:6px 8px;border-radius:4px;margin-top:14px}" +
      ".doc-brand{font-family:Arial,sans-serif;font-size:9px;letter-spacing:.14em;text-transform:uppercase;color:#6b7a8c;border-bottom:1px solid #cbd5e1;padding-bottom:6px;margin-bottom:14px;display:flex;justify-content:space-between}" +
      ".sig-line{display:inline-block;border-bottom:1px solid #334155;min-width:200px;height:22px}.checkline{margin:2px 0}.page-break{page-break-before:always;border:0;color:transparent;margin:0}" +
      "@page{margin:16mm}";
    doc.open();
    doc.write("<!doctype html><html><head><meta charset='utf-8'><title>" + esc(title) + "</title><style>" + css + "</style></head><body>" + html + "</body></html>");
    doc.close();
    setTimeout(function () {
      try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (e) { console.error(e); }
      setTimeout(function () { if (frame.parentNode) frame.parentNode.removeChild(frame); }, 1500);
    }, 120);
  }

  // ---------- Capture / apply form / JSON / autosave ----------
  var FIELD_SCOPE = "#panel-notice input[id], #panel-notice select[id], #panel-notice textarea[id], #panel-lease input[id], #panel-lease select[id], #panel-lease textarea[id]";

  function captureForm() {
    var out = {};
    Array.prototype.forEach.call(document.querySelectorAll(FIELD_SCOPE), function (el) {
      if (el.type === "file") return;
      if (el.type === "checkbox") out[el.id] = el.checked;
      else out[el.id] = el.value;
    });
    return out;
  }

  function applyForm(fields) {
    if (!fields) return;
    Object.keys(fields).forEach(function (id) {
      var el = $(id);
      if (!el) return;
      if (el.type === "checkbox") el.checked = !!fields[id];
      else el.value = fields[id];
    });
    // state selects may carry codes that exist; default to CA otherwise
    if (!BY_CODE[$("notice-state").value]) $("notice-state").value = "CA";
    if (!BY_CODE[$("lease-state").value]) $("lease-state").value = "CA";
    refreshAll();
    autosave();
  }

  function saveJson() {
    var payload = {
      app: APP_NAME,
      version: 1,
      savedAt: new Date().toISOString(),
      disclaimer: DISCLAIMER,
      fields: captureForm()
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    saveBlob(blob, "leaseorbit-backup.json");
    toast("JSON backup downloaded");
  }

  function loadJsonFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(String(reader.result));
        if (!data || data.app !== APP_NAME || !data.fields) throw new Error("Not a LeaseOrbit backup");
        applyForm(data.fields);
        toast("Backup loaded");
      } catch (e) {
        toast("Could not load that JSON: " + e.message);
      }
    };
    reader.readAsText(file);
  }

  var autosaveTimer = null;
  function autosave() {
    var box = $("autosave");
    if (!box || !box.checked) return;
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(function () {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ app: APP_NAME, version: 1, savedAt: new Date().toISOString(), fields: captureForm() }));
      } catch (e) { /* storage full or blocked */ }
    }, 120);
  }

  function clearAll() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    document.querySelectorAll(FIELD_SCOPE).forEach(function (el) {
      if (el.type === "checkbox") el.checked = el.defaultChecked;
      else el.value = el.defaultValue;
    });
    $("notice-type").value = "pay";
    $("notice-state").value = "CA";
    $("lease-state").value = "CA";
    $("lease-term-type").value = "fixed";
    $("lease-pets").value = "none";
    $("lease-sublet").value = "forbidden";
    $("notice-delivery").value = "personal";
    $("notice-pos").checked = true;
    $("autosave").checked = true;
    applyNoticeDefaults();
    refreshAll();
    toast("Cleared");
  }

  // ---------- Sample data ----------
  function isoPlus(days) { return isoOf(addDays(new Date(), days || 0)); }

  function loadSample() {
    var F = {
      "notice-state": "CA",
      "notice-type": "pay",
      "notice-service-date": isoPlus(0),
      "notice-landlord": "Maria Hernandez",
      "notice-landlord-addr": "1420 Sunset Ave, Apt 3, Los Angeles, CA 90026",
      "notice-landlord-contact": "(213) 555-0142 · maria@example.com",
      "notice-tenant": "Jordan A. Rivera",
      "notice-premises": "1420 Sunset Ave, Apt 3",
      "notice-city": "Los Angeles",
      "notice-zip": "90026",
      "notice-amount": "1850",
      "notice-rent-period": "December 2026",
      "notice-cure-desc": "Unauthorized dog kept on the Premises in violation of the pet policy, and loud noise after 10 p.m.",
      "notice-clause": "Section 6 (Pets) and Section 10 (Quiet enjoyment)",
      "notice-reason": "End of month-to-month tenancy (non-renewal)",
      "notice-entry-date": isoPlus(3),
      "notice-entry-from": "10:00",
      "notice-entry-to": "12:00",
      "notice-entry-purpose": "Annual inspection and smoke-alarm test",
      "notice-delivery": "personal",
      "notice-server": "Maria Hernandez",
      "notice-pos": true,
      "notice-days": "3",
      "notice-hours": "24",
      "notice-unit": "business",
      // lease
      "lease-state": "CA",
      "lease-landlord": "Maria Hernandez",
      "lease-landlord-addr": "1420 Sunset Ave, Apt 3, Los Angeles, CA 90026",
      "lease-landlord-contact": "(213) 555-0142 · maria@example.com",
      "lease-tenant": "Jordan A. Rivera",
      "lease-premises": "1420 Sunset Ave, Apt 3, Los Angeles, CA 90026",
      "lease-term-type": "fixed",
      "lease-start": isoPlus(10),
      "lease-end": isoPlus(375),
      "lease-rent": "1850",
      "lease-due-day": "1",
      "lease-payment-to": "Maria Hernandez, 1420 Sunset Ave, Apt 3, Los Angeles, CA 90026",
      "lease-grace": "3",
      "lease-late-fee": "$75 if rent is not received within the grace period",
      "lease-deposit": "2775",
      "lease-deposit-days": "21",
      "lease-util-water": false,
      "lease-util-gas": false,
      "lease-util-electric": true,
      "lease-util-internet": true,
      "lease-util-trash": false,
      "lease-util-other": "Water and trash",
      "lease-pets": "none",
      "lease-pet-detail": "",
      "lease-pet-rent": "",
      "lease-sublet": "consent",
      "lease-early-term": "Tenant may terminate early with 30 days' written notice and payment of a $1,850 early-termination fee, in addition to rent due through the move-out date.",
      "lease-extra": "Tenant shall keep the Premises clean and promptly report any needed repairs. No smoking inside the Premises.",
      "lease-signing-date": isoPlus(0),
      "lease-disc-lead": false, "lease-disc-radon": false, "lease-disc-state": false
    };
    applyForm(F);
    toast("Sample loaded — edit any field");
  }

  // ---------- Events ----------
  var changeBound = false;
  function onFormChanged(e) {
    var t = e && e.target;
    if (t && (t.id === "notice-state" || t.id === "notice-type")) {
      if (t.id === "notice-type") { toggleNoticeGroups(); }
      applyNoticeDefaults();
    }
    if (t && t.id === "lease-state" && !BY_CODE[t.value]) t.value = "CA";
    if (t && t.id === "lease-term-type") toggleLeaseGroups();
    if (t && t.id === "autosave" && t.checked) autosave();
    refreshAll();
    autosave();
  }

  function bindEvents() {
    if (changeBound) return;
    changeBound = true;
    var scope = document.querySelector(".tool-shell");
    scope.addEventListener("input", onFormChanged);
    scope.addEventListener("change", onFormChanged);

    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (t) {
      t.addEventListener("click", function () { switchTab(t.getAttribute("data-tab")); });
    });
    Array.prototype.forEach.call(document.querySelectorAll(".type-pill"), function (p) {
      p.addEventListener("click", function () {
        $("notice-type").value = p.getAttribute("data-type");
        toggleNoticeGroups();
        applyNoticeDefaults();
        refreshAll();
        autosave();
      });
    });
    $("state-filter").addEventListener("input", function () { renderStateTable($("state-filter").value); });
    $("download-notice").addEventListener("click", downloadNotice);
    $("download-lease").addEventListener("click", downloadLease);
    $("print-notice").addEventListener("click", function () { printPreview("notice-preview", "LeaseOrbit Notice"); });
    $("print-lease").addEventListener("click", function () { printPreview("lease-preview", "LeaseOrbit Lease Agreement"); });
    $("load-sample").addEventListener("click", loadSample);
    $("save-json").addEventListener("click", saveJson);
    $("load-json-btn").addEventListener("click", function () { $("load-json-file").click(); });
    $("load-json-file").addEventListener("change", function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) loadJsonFile(f);
      e.target.value = "";
    });
    $("clear-all").addEventListener("click", clearAll);

    // Pro: unit profiles, logo/letterhead, bulk notice ZIP
    if ($("proSaveProfileBtn")) $("proSaveProfileBtn").addEventListener("click", saveUnitProfile);
    if ($("proProfileList")) $("proProfileList").addEventListener("click", function (e) {
      var t = e.target && e.target.closest ? e.target.closest("[data-unit-load],[data-unit-del]") : null;
      if (!t) return;
      if (t.getAttribute("data-unit-load")) loadUnitProfile(t.getAttribute("data-unit-load"));
      else if (t.getAttribute("data-unit-del")) deleteUnitProfile(t.getAttribute("data-unit-del"));
    });
    if ($("proBatchZipBtn")) $("proBatchZipBtn").addEventListener("click", buildBulkNoticeZip);
    if ($("proLogoBtn")) $("proLogoBtn").addEventListener("click", function () {
      if (!isPro()) { toast("Logo is a Pro feature. Activate a license to use it."); track("pro_gate_click", { feature: "logo" }); if (window.LeasePro) window.LeasePro.openModal(); return; }
      $("proLogoInput").click();
    });
    if ($("proLogoInput")) $("proLogoInput").addEventListener("change", function (e) {
      var f = e.target.files && e.target.files[0];
      setProLogoFromFile(f);
      e.target.value = "";
    });
    if ($("proLogoClearBtn")) $("proLogoClearBtn").addEventListener("click", clearProLogo);
    if ($("proLetterheadSaveBtn")) $("proLetterheadSaveBtn").addEventListener("click", saveProLetterhead);
  }

  // ---------- Pro: unit profiles, logo/letterhead, bulk notice ZIP ----------
  function isPro() {
    return !!(window.LeasePro && window.LeasePro.isActive());
  }
  function readJson(key, fallback) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  }
  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }
  function slug(s) {
    return String(s || "unit").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "unit";
  }

  /* local ZIP writer (Store/Deflate) */
  var CRC_TABLE = null;
  function crcTable() {
    if (CRC_TABLE) return CRC_TABLE;
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    CRC_TABLE = table;
    return table;
  }
  function crc32(bytes) {
    var table = crcTable();
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 0xFF];
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function dosDateTime(d) {
    var time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((Math.floor(d.getSeconds() / 2)) & 31);
    var date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
    return { time: time, date: date };
  }
  async function deflateRaw(bytes) {
    if (typeof CompressionStream === "undefined" || typeof Response === "undefined") return null;
    try {
      var stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch (e) { return null; }
  }
  async function buildZip(entries) {
    var encoder = new TextEncoder();
    var stamp = dosDateTime(new Date());
    var parts = [], central = [], offset = 0;
    for (var i = 0; i < entries.length; i++) {
      var nameBytes = encoder.encode(entries[i].name);
      var raw = entries[i].data;
      var crc = crc32(raw);
      var method = 0, payload = raw;
      if (raw.length > 512) {
        var deflated = await deflateRaw(raw);
        if (deflated && deflated.length < raw.length) { method = 8; payload = deflated; }
      }
      var local = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, method, true); lv.setUint16(10, stamp.time, true); lv.setUint16(12, stamp.date, true);
      lv.setUint32(14, crc, true); lv.setUint32(18, payload.length, true); lv.setUint32(22, raw.length, true);
      lv.setUint16(26, nameBytes.length, true); lv.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      parts.push(local, payload);
      var cd = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, method, true); cv.setUint16(12, stamp.time, true); cv.setUint16(14, stamp.date, true);
      cv.setUint32(16, crc, true); cv.setUint32(20, payload.length, true); cv.setUint32(24, raw.length, true);
      cv.setUint16(28, nameBytes.length, true); cv.setUint16(30, 0, true); cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true); cv.setUint16(36, 0, true); cv.setUint32(38, 0, true); cv.setUint32(42, offset, true);
      cd.set(nameBytes, 46);
      central.push(cd);
      offset += local.length + payload.length;
    }
    var centralSize = 0;
    for (var j = 0; j < central.length; j++) centralSize += central[j].length;
    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true); ev.setUint16(20, 0, true);
    var total = offset + centralSize + eocd.length;
    var out = new Uint8Array(total), pos = 0;
    for (var a = 0; a < parts.length; a++) { out.set(parts[a], pos); pos += parts[a].length; }
    for (var b = 0; b < central.length; b++) { out.set(central[b], pos); pos += central[b].length; }
    out.set(eocd, pos);
    return out;
  }

  /* brand (logo + letterhead) */
  function proBrand() {
    var b = readJson(PRO_BRAND_KEY, null);
    if (b && typeof b.logo === "string" && /^data:image\/(png|jpe?g);base64,/i.test(b.logo)) {
      return { logo: b.logo, w: Number(b.w) || 2, h: Number(b.h) || 1, letterhead: typeof b.letterhead === "string" ? b.letterhead : "" };
    }
    return { logo: "", w: 2, h: 1, letterhead: b && typeof b.letterhead === "string" ? b.letterhead : "" };
  }
  function activeBrand() {
    if (!isPro()) return { logo: "", w: 2, h: 1, letterhead: "" };
    return proBrand();
  }
  function dataUrlToBytes(dataUrl) {
    var m = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/.exec(String(dataUrl || ""));
    if (!m) return null;
    try {
      var bin = atob(m[1]);
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    } catch (e) { return null; }
  }
  async function embedLogoImage(pdfDoc, dataUrl) {
    var bytes = dataUrlToBytes(dataUrl);
    if (!bytes) return null;
    try {
      return /^data:image\/png/i.test(dataUrl) ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
    } catch (e) { return null; }
  }
  function renderBrandPreview() {
    var img = $("proLogoPreview");
    var hint = $("proLogoHint");
    var lhint = $("proLetterheadHint");
    var li = $("proLetterheadInput");
    var b = proBrand();
    if (img) {
      if (b.logo) { img.src = b.logo; img.hidden = false; } else { img.removeAttribute("src"); img.hidden = true; }
    }
    if (li && document.activeElement !== li) li.value = isPro() ? (b.letterhead || "") : "";
    if (hint) {
      hint.textContent = !isPro()
        ? "Logo and letterhead are part of Pro — activate a license to use them on notices and lease PDFs."
        : (b.logo ? "Logo saved in this browser. It is drawn at the top of notice and lease PDFs." : "Upload a PNG or JPG logo (max 1 MB).");
    }
    if (lhint) {
      lhint.textContent = !isPro()
        ? "Add a letterhead line next to the logo on PDFs (Pro)."
        : (b.letterhead ? "Letterhead saved in this browser: \"" + b.letterhead + "\"" : "Add a letterhead line (e.g. property name and phone) and press Save letterhead.");
    }
  }
  function setProLogoFromFile(file) {
    if (!file) return;
    if (!isPro()) { toast("Logo is a Pro feature. Activate a license to use it."); track("pro_gate_click", { feature: "logo" }); if (window.LeasePro) window.LeasePro.openModal(); return; }
    if (!/^image\/(png|jpeg)$/i.test(file.type) || file.size > 1024 * 1024) { toast("Use a PNG or JPG logo under 1 MB."); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var dataUrl = String(reader.result || "");
      var tmp = new Image();
      tmp.onload = function () {
        var b = proBrand();
        writeJson(PRO_BRAND_KEY, { logo: dataUrl, w: tmp.naturalWidth || 2, h: tmp.naturalHeight || 1, letterhead: b.letterhead || "" });
        renderBrandPreview();
        refreshAll();
        toast("Logo saved in this browser.");
      };
      tmp.onerror = function () { toast("Could not read that image."); };
      tmp.src = dataUrl;
    };
    reader.onerror = function () { toast("Could not read that image."); };
    reader.readAsDataURL(file);
  }
  function clearProLogo() {
    var b = proBrand();
    writeJson(PRO_BRAND_KEY, { logo: "", w: 2, h: 1, letterhead: b.letterhead || "" });
    renderBrandPreview();
    refreshAll();
    toast("Logo removed.");
  }
  function saveProLetterhead() {
    if (!isPro()) { toast("Letterhead is a Pro feature. Activate a license to use it."); track("pro_gate_click", { feature: "letterhead" }); if (window.LeasePro) window.LeasePro.openModal(); return; }
    var li = $("proLetterheadInput");
    var text = li ? String(li.value || "").trim().slice(0, 120) : "";
    var b = proBrand();
    writeJson(PRO_BRAND_KEY, { logo: b.logo, w: b.w, h: b.h, letterhead: text });
    renderBrandPreview();
    refreshAll();
    toast(text ? "Letterhead saved in this browser." : "Letterhead removed.");
  }

  /* unit profile library */
  function readProfiles() {
    var arr = readJson(PRO_PROFILES_KEY, []);
    return Array.isArray(arr) ? arr.filter(function (e) { return e && e.id && e.fields; }) : [];
  }
  function renderProfiles() {
    var host = $("proProfileList");
    var list = readProfiles();
    if (host) {
      host.innerHTML = list.map(function (e) {
        var f = e.fields || {};
        var summary = [f["notice-tenant"], f["notice-premises"], f["notice-state"]].filter(Boolean).join(" · ");
        return '<div class="pro-item" data-unit-id="' + esc(e.id) + '"><div><strong>' + esc(e.name || "Untitled unit") +
          '</strong><br><span class="muted small">' + esc(summary) + '</span></div><div class="tool-actions">' +
          '<button type="button" class="btn-secondary btn-sm" data-unit-load="' + esc(e.id) + '">Load</button>' +
          '<button type="button" class="btn-ghost btn-sm" data-unit-del="' + esc(e.id) + '">Delete</button></div></div>';
      }).join("");
    }
    var empty = $("proProfileEmpty");
    if (empty) empty.hidden = list.length > 0;
    var hint = $("proProfileHint");
    if (hint) {
      hint.textContent = isPro()
        ? "Pro active — unlimited saved unit profiles (" + list.length + " saved)."
        : "Free saves 1 unit slot (" + list.length + " of 1 used). Pro unlocks unlimited units and the annual bulk notice ZIP.";
    }
  }
  function saveUnitProfile() {
    var list = readProfiles();
    if (!isPro() && list.length >= 1) {
      toast("Free saves 1 unit profile slot. Unlock Pro for unlimited units and the bulk notice ZIP.");
      track("pro_gate_click", { feature: "unit_profiles" });
      if (window.LeasePro) window.LeasePro.openModal();
      return;
    }
    var name = ($("proProfileName") && $("proProfileName").value || "").trim() || val("notice-premises") || "Untitled unit";
    list.unshift({ id: "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name, savedAt: new Date().toISOString(), fields: captureForm() });
    if (list.length > 200) list = list.slice(0, 200);
    writeJson(PRO_PROFILES_KEY, list);
    if ($("proProfileName")) $("proProfileName").value = "";
    renderProfiles();
    toast("Unit profile saved: " + name);
  }
  function loadUnitProfile(id) {
    var list = readProfiles(), e = null;
    for (var i = 0; i < list.length; i++) { if (list[i].id === id) { e = list[i]; break; } }
    if (!e) return;
    applyForm(e.fields);
    toast("Unit profile loaded: " + (e.name || "Untitled") + ".");
  }
  function deleteUnitProfile(id) {
    var list = readProfiles().filter(function (e) { return e.id !== id; });
    writeJson(PRO_PROFILES_KEY, list);
    renderProfiles();
    toast("Saved unit profile removed.");
  }

  /* annual bulk notice ZIP */
  async function buildBulkNoticeZip() {
    if (!isPro()) {
      toast("Annual bulk notice ZIP is a Pro feature. Activate a license to use it.");
      track("pro_gate_click", { feature: "bulk_notice_zip" });
      if (window.LeasePro) window.LeasePro.openModal();
      return;
    }
    var list = readProfiles();
    if (!list.length) { toast("Save at least one unit profile first."); return; }
    var type = ($("proBatchType") && $("proBatchType").value) || "pay";
    var svc = ($("proBatchDate") && $("proBatchDate").value) || isoPlus(0);
    var orig = captureForm();
    var btn = $("proBatchZipBtn");
    if (btn) btn.disabled = true;
    try {
      var entries = [];
      var errors = [];
      var manifest = ["LeaseOrbit annual bulk notice ZIP", "Generated: " + new Date().toISOString(), "Notice type: " + type, "Date of service: " + svc, ""];
      for (var i = 0; i < list.length; i++) {
        var e = list[i];
        applyForm(e.fields);
        $("notice-type").value = type;
        toggleNoticeGroups();
        applyNoticeDefaults();
        $("notice-service-date").value = svc;
        var m = buildNoticeModel();
        if (!m.tenant || !m.premises) { errors.push((e.name || "unit") + ": missing tenant or premises"); continue; }
        if (m.type !== "entry" && m.days === null) { errors.push((e.name || "unit") + ": no notice period for this state/type"); continue; }
        var blocks = buildNoticeBlocks(m);
        var bytes = await renderPdfBytes(blocks, noticeTitle(m) + " — " + m.st.name);
        var code = $("notice-state").value || "CA";
        var fn = "notice-" + slug(e.name) + "-" + type + "-" + code + ".pdf";
        entries.push({ name: fn, data: bytes });
        manifest.push("- " + (e.name || "unit") + " -> " + fn);
      }
      if (errors.length) manifest.push("", "Skipped:", errors.map(function (x) { return "- " + x; }).join("\n"));
      manifest.push("", "Each notice was generated locally in the browser with that unit's saved profile. Not legal advice — verify notice periods, service rules and disclosures before serving.");
      if (!entries.length) {
        toast("No notices could be built: " + (errors[0] || "check saved unit profiles"));
        return;
      }
      entries.push({ name: "manifest.txt", data: new TextEncoder().encode(manifest.join("\n")) });
      var zipBytes = await buildZip(entries);
      saveBlob(new Blob([zipBytes], { type: "application/zip" }), "leaseorbit-notices.zip");
      toast("Notice ZIP downloaded — " + entries.length + " notice(s)" + (errors.length ? " (" + errors.length + " skipped)" : "") + ".");
    } catch (err) {
      console.error(err);
      toast("Could not build the notice ZIP: " + (err && err.message ? err.message : "unknown error"));
    } finally {
      applyForm(orig);
      refreshAll();
      if (btn) btn.disabled = false;
    }
  }

  function applyProFeatures() {
    renderProfiles();
    renderBrandPreview();
    refreshAll();
    var bh = $("proBatchHint");
    if (bh) bh.textContent = isPro()
      ? "Pro active — one notice PDF per saved unit in one ZIP with the notice type and date of service chosen here."
      : "Bulk notice ZIP is part of Pro — free keeps unlimited single notices and lease drafts.";
  }

  // ---------- Init ----------
  function init() {
    fillStateSelect($("notice-state"));
    fillStateSelect($("lease-state"));
    $("notice-state").value = "CA";
    $("lease-state").value = "CA";
    $("notice-type").value = "pay";
    $("notice-unit").value = "business";
    // default dates
    if ($("notice-service-date") && !$("notice-service-date").value) $("notice-service-date").value = isoPlus(0);
    if ($("notice-entry-date") && !$("notice-entry-date").value) $("notice-entry-date").value = isoPlus(3);
    if ($("lease-start") && !$("lease-start").value) $("lease-start").value = isoPlus(10);
    if ($("lease-end") && !$("lease-end").value) $("lease-end").value = isoPlus(375);
    if ($("lease-signing-date") && !$("lease-signing-date").value) $("lease-signing-date").value = isoPlus(0);

    renderStateTable("");
    bindEvents();

    // restore autosave
    var restored = false;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var data = JSON.parse(raw);
        if (data && data.app === APP_NAME && data.fields) {
          Object.keys(data.fields).forEach(function (id) {
            var el = $(id);
            if (!el) return;
            if (el.type === "checkbox") el.checked = !!data.fields[id];
            else el.value = data.fields[id];
          });
          restored = true;
        }
      }
    } catch (e) { /* ignore corrupted backup */ }

    if (!BY_CODE[$("notice-state").value]) $("notice-state").value = "CA";
    if (!BY_CODE[$("lease-state").value]) $("lease-state").value = "CA";
    if (!restored) applyNoticeDefaults();
    if ($("proBatchDate") && !$("proBatchDate").value) $("proBatchDate").value = isoPlus(0);
    window.__toast = toast;
    if (window.LeasePro) window.LeasePro.onChange(applyProFeatures);
    refreshAll();
    switchTab("notice");
    // Deep link a tab (e.g. /#states from the "State rules table" links on sub-pages)
    function applyHashTab() {
      var h = (location.hash || "").replace("#", "");
      if (!h || document.getElementById(h)) return;
      var btn = document.querySelector('.tab[data-tab="' + h + '"]');
      if (!btn) return;
      switchTab(h);
      var shell = document.getElementById("tool");
      if (shell) shell.scrollIntoView();
    }
    applyHashTab();
    window.addEventListener("hashchange", applyHashTab);
    applyProFeatures();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
