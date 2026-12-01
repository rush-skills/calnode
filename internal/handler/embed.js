/* Calnode embeddable booking widget.
 *
 * A dependency-free Web Component that renders the booking flow into a Shadow DOM —
 * real HTML in the host page (no iframe), styles encapsulated. It reuses the SAME
 * stylesheet and class names as the server-rendered /book page (loaded via
 * <link href="<base>/booking.css">) so the two never drift; only the responsive
 * pane layout (container-query driven) and a :host reset are widget-specific.
 *
 * Calls the instance's public, CORS-enabled endpoints: /public, /slots, /questions,
 * POST /bookings.
 *
 * Usage:
 *   <script src="https://booking.example.com/embed.js" async></script>
 *   <calnode-booking slug="intro-call"></calnode-booking>        <!-- inline -->
 *   <button data-calnode-popup="intro-call">Book a call</button>  <!-- popup  -->
 *
 * Picker mode (inside the host site's own form; see docs/embed-in-form.md):
 *   <form>
 *     <input name="email">
 *     <calnode-booking slug="intro-call" mode="picker" compact required name="meeting"></calnode-booking>
 *   </form>
 * Only the calendar + time slots render; picking a time selects it (does not book). The
 * element is form-associated: it submits <name> (slot start, RFC3339 UTC), <name>_end and
 * <name>_timezone, blocks submit when `required` and empty, and exposes .value,
 * .selectedSlot, .reset(), .refresh() and .book({name, email, ...}).
 *
 * Optional identity prefill (#255): when the host page already knows the booker, pass
 * name/email and the form opens with those fields filled and read-only.
 *
 *   <calnode-booking slug="intro-call" name="John Doe" email="john@doe.com"></calnode-booking>
 *
 * Read-only is a convenience, not a guarantee: the booking endpoint still accepts
 * whatever a request sends, so this does not prove who booked.
 *
 * fork: in picker mode `name` is the form field's name, not the booker's. The identity
 * form never renders there (a time click only selects), so the prefill above does not apply.
 */
(function () {
  'use strict';
  if (window.customElements && customElements.get('calnode-booking')) return;

  var SELF = document.currentScript;
  var BASE = SELF ? new URL(SELF.src).origin : window.location.origin;

  var TZ = (Intl.DateTimeFormat().resolvedOptions().timeZone) || 'UTC';
  // Max host faces drawn in the info panel; mirrors maxHostFaces in book.go.
  var MAX_HOST_FACES = 3;
  var STEP_BP = 560; // below this width → step-flow (one view at a time)

  // i18n — the server resolves locale from the browser's own Accept-Language header
  // automatically (fetch() always sends it; not CORS-blocked), so no client-side
  // detection is needed for the default auto-detect path. An explicit lang="" attribute
  // on <calnode-booking> (a host page choosing to force a language) is sent as ?lang= on
  // the /public call, matching the ?lang= override semantics on book.html/manage.html.
  // /public returns the resolved {locale, i18n} once; cached on the instance and reused
  // by every subsequent render, not refetched per-request.
  // The attribute is sent whole: the server tries the exact code first and then the
  // primary language (i18n.getOverride), so lang="de-DE" still selects de while
  // lang="fr-CA" and lang="de-x-neutral" select their own catalogues. Trimming to the
  // primary subtag here made those two unreachable from the widget.
  function langOverride(el) {
    return el.getAttribute('lang') || '';
  }
  // t: pure lookup, not a method — mirrors internal/i18n.Locale.T (falls back to the
  // key itself if the string table hasn't loaded yet or the key is missing).
  function t(i18n, key) { return (i18n && i18n[key]) || key; }
  // fmt: argument substitution for the translated strings that carry one — %s in order,
  // plus the indexed %[n]s a translation may use to reorder. Mirrors BookingLogic.fmt in
  // internal/handler/assets/booking-logic.js; this widget does NOT load that module (see
  // dowLabels below), so the two must be kept in step. Deliberately not a printf: the keys
  // substituted here carry %s only.
  function fmt(template, args) {
    var list = args || [];
    var next = 0;
    return String(template).replace(/%(?:\[(\d+)\])?s/g, function (_match, index) {
      var pick = index ? Number(index) - 1 : next++;
      var value = list[pick];
      return value === undefined || value === null ? '' : String(value);
    });
  }
  // dowLabels: Monday-first weekday header labels via Intl, matching
  // BookingLogic.dowLabels in booking-logic.js (not literally shared code — this widget
  // doesn't import that module — but the same approach, replacing what used to be a
  // hardcoded English DOW array).
  function dowLabels(locale) {
    var out = [];
    var monday = new Date(Date.UTC(2024, 0, 1));
    for (var i = 0; i < 7; i++) {
      var day = new Date(monday.getTime() + i * 86400000);
      out.push(new Intl.DateTimeFormat(locale || [], { weekday: 'short', timeZone: 'UTC' }).format(day).slice(0, 2));
    }
    return out;
  }

  // ── Timezones: the searchable switcher under the calendar ─────────────────────
  // book.html and manage.html let the visitor change the timezone with a <select>; the
  // widget used to fix it to the browser's zone. It now has a switcher too, as a search
  // box over every zone the browser knows, since a 400-entry <select> is not searchable
  // on a host page. Each zone is findable by its IANA name, its city, its English name
  // ("India Standard Time"), its abbreviation (IST, CEST, PST) and its offset (GMT+5:30,
  // UTC+5:30, +05:30).
  //
  // Browsers list some zones under the old canonical names ICU still uses (Chrome lists
  // Asia/Calcutta, not Asia/Kolkata). Show and send the current name when this browser
  // accepts it; both names resolve to the same zone server-side.
  var TZ_RENAMED = {
    'Asia/Calcutta': 'Asia/Kolkata', 'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Asia/Katmandu': 'Asia/Kathmandu',
    'Asia/Rangoon': 'Asia/Yangon', 'Asia/Ulan_Bator': 'Asia/Ulaanbaatar', 'Asia/Dacca': 'Asia/Dhaka',
    'Asia/Thimbu': 'Asia/Thimphu', 'Asia/Ujung_Pandang': 'Asia/Makassar', 'Asia/Macao': 'Asia/Macau',
    'Europe/Kiev': 'Europe/Kyiv', 'Europe/Uzhgorod': 'Europe/Kyiv', 'Europe/Zaporozhye': 'Europe/Kyiv',
    'America/Godthab': 'America/Nuuk', 'Atlantic/Faeroe': 'Atlantic/Faroe',
    'Pacific/Truk': 'Pacific/Chuuk', 'Pacific/Ponape': 'Pacific/Pohnpei', 'Pacific/Enderbury': 'Pacific/Kanton',
    'America/Buenos_Aires': 'America/Argentina/Buenos_Aires', 'America/Catamarca': 'America/Argentina/Catamarca',
    'America/Cordoba': 'America/Argentina/Cordoba', 'America/Jujuy': 'America/Argentina/Jujuy',
    'America/Mendoza': 'America/Argentina/Mendoza', 'America/Indianapolis': 'America/Indiana/Indianapolis',
    'America/Louisville': 'America/Kentucky/Louisville', 'America/Coral_Harbour': 'America/Atikokan',
  };
  function validTz(zone) {
    if (!zone) return false;
    try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch (e) { return false; }
  }
  function canonicalTz(zone) {
    var renamed = TZ_RENAMED[zone];
    return renamed && validTz(renamed) ? renamed : zone;
  }
  // tzPart: one timeZoneName style of a zone at a moment ('' where the browser lacks it).
  function tzPart(zone, style, at) {
    try {
      var parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: style }).formatToParts(at);
      for (var i = 0; i < parts.length; i++) if (parts[i].type === 'timeZoneName') return parts[i].value;
    } catch (e) { /* style unsupported in this browser */ }
    return '';
  }
  // "GMT+5:30" → 330; "GMT" → 0.
  function offsetMinutes(gmt) {
    var m = /([+-])(\d{1,2})(?::?(\d{2}))?/.exec(gmt || '');
    return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0)) : 0;
  }
  // "Central European Summer Time" → "cest": the abbreviation people type.
  function initials(name) {
    return /\s/.test(name || '') ? name.split(/\s+/).map(function (w) { return w.charAt(0); }).join('') : '';
  }
  var TZ_LIST = null;
  // tzList: every zone this browser knows, once per page, sorted by offset then name.
  // Offsets and names are taken at page load, so a zone shows its current (DST) offset.
  function tzList() {
    if (TZ_LIST) return TZ_LIST;
    var raw = [];
    try { if (Intl.supportedValuesOf) raw = Intl.supportedValuesOf('timeZone'); } catch (e) { raw = []; }
    raw = raw.concat(['UTC', TZ]);
    var now = new Date(), seen = {}, out = [];
    raw.forEach(function (listed) {
      var id = canonicalTz(listed);
      if (seen[id] || !validTz(id)) return;
      seen[id] = true;
      var gmt = tzPart(id, 'shortOffset', now) || 'GMT';
      var mins = offsetMinutes(gmt);
      var abs = Math.abs(mins), hh = Math.floor(abs / 60), mm = abs % 60, sign = mins < 0 ? '-' : '+';
      var numeric = sign + (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
      var long = tzPart(id, 'long', now), generic = tzPart(id, 'longGeneric', now), short = tzPart(id, 'short', now);
      var keys = [
        id, id.replace(/[\/_]/g, ' '), listed, listed.replace(/[\/_]/g, ' '),
        long, generic, short, initials(long), initials(generic),
        gmt, gmt.replace('GMT', 'UTC'), numeric, sign + hh + ':' + (mm < 10 ? '0' : '') + mm,
      ].join(' | ').toLowerCase();
      out.push({ id: id, city: id.split('/').pop().replace(/_/g, ' ').toLowerCase(), gmt: gmt, mins: mins, keys: keys });
    });
    out.sort(function (a, b) { return a.mins - b.mins || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
    TZ_LIST = out;
    return out;
  }
  // Abbreviations people type, pinned to the zone they usually mean. Browsers do not give
  // these reliably (en-US names India "GMT+5:30" and spells out the rest), so initials of
  // the long names alone send "IST" to Istanbul and "PST" nowhere in October. Other zones
  // that match still follow the pinned one.
  var TZ_ABBR = {
    ist: ['Asia/Kolkata'], india: ['Asia/Kolkata'], pst: ['America/Los_Angeles'], pdt: ['America/Los_Angeles'], pt: ['America/Los_Angeles'],
    mst: ['America/Denver', 'America/Phoenix'], mdt: ['America/Denver'], mt: ['America/Denver'],
    cst: ['America/Chicago'], cdt: ['America/Chicago'], ct: ['America/Chicago'],
    est: ['America/New_York'], edt: ['America/New_York'], et: ['America/New_York'],
    akst: ['America/Anchorage'], hst: ['Pacific/Honolulu'], brt: ['America/Sao_Paulo'], art: ['America/Argentina/Buenos_Aires'],
    utc: ['UTC'], gmt: ['Europe/London', 'UTC'], bst: ['Europe/London'], wet: ['Europe/Lisbon'],
    cet: ['Europe/Berlin', 'Europe/Paris'], cest: ['Europe/Berlin', 'Europe/Paris'],
    eet: ['Europe/Athens', 'Africa/Cairo'], eest: ['Europe/Athens'], msk: ['Europe/Moscow'],
    gst: ['Asia/Dubai'], pkt: ['Asia/Karachi'], npt: ['Asia/Kathmandu'], ict: ['Asia/Bangkok'], wib: ['Asia/Jakarta'],
    sgt: ['Asia/Singapore'], hkt: ['Asia/Hong_Kong'], pht: ['Asia/Manila'], kst: ['Asia/Seoul'], jst: ['Asia/Tokyo'],
    awst: ['Australia/Perth'], acst: ['Australia/Adelaide'], aest: ['Australia/Sydney'], aedt: ['Australia/Sydney'],
    nzst: ['Pacific/Auckland'], nzdt: ['Pacific/Auckland'],
    wat: ['Africa/Lagos'], cat: ['Africa/Maputo'], eat: ['Africa/Nairobi'], sast: ['Africa/Johannesburg'],
  };
  // tzMatches: zones holding every word of the query, best first: a pinned abbreviation,
  // an exact name or abbreviation, a whole word of a name, a city that starts with the
  // query, a zone ID that starts with it, a word that starts with it, then any substring;
  // offset order within. Mirrors tzMatches in booking-logic.js (tested there) — keep in step.
  function tzMatches(query) {
    var list = tzList(), q = String(query || '').trim().toLowerCase();
    if (!q) return list;
    var words = q.split(/\s+/), pinned = TZ_ABBR[q] || [];
    var hits = [];
    list.forEach(function (z) {
      var pin = pinned.indexOf(z.id);
      if (pin === -1) for (var i = 0; i < words.length; i++) if (z.keys.indexOf(words[i]) === -1) return;
      var keyWords = ' ' + z.keys.replace(/[^a-z0-9+:-]+/g, ' ') + ' ', simple = !/\W/.test(q);
      var rank = pin !== -1 ? pin - 100
        : (' | ' + z.keys + ' | ').indexOf(' | ' + q + ' | ') !== -1 ? 0
        : simple && keyWords.indexOf(' ' + q + ' ') !== -1 ? 1
        : z.city.indexOf(q) === 0 ? 2
        : z.id.toLowerCase().indexOf(q) === 0 ? 3
        : simple && keyWords.indexOf(' ' + words[0]) !== -1 ? 4 : 5;
      hits.push({ rank: rank, z: z });
    });
    hits.sort(function (a, b) { return a.rank - b.rank || a.z.mins - b.z.mins || (a.z.id < b.z.id ? -1 : 1); });
    return hits.map(function (h) { return h.z; });
  }
  function tzDisplay(zone) { return zone.replace(/_/g, ' '); }

  var SVG_CLOCK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>';
  var SVG_PIN = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
  var SVG_CARD = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>';
  var SVG_PREV = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>';
  var SVG_NEXT = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>';
  var SVG_BACK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>';
  var SVG_CHECK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  var SVG_X = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>';
  var SVG_CLEAR = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>';
  var SVG_SPARK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 4.8L18.7 9.7l-4.8 1.9L12 16.4l-1.9-4.8L5.3 9.7l4.8-1.9L12 3z"/></svg>';
  var SVG_CHEV2 = '<svg class="asst-link-arrow" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="13 17 18 12 13 7"/><polyline points="6 17 11 12 6 7"/></svg>';

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (k === 'html') n.innerHTML = attrs[k];
      else n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  function dayKey(iso, tz) { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)); }
  // locale is the resolved server-side locale (this.locale), not the browser's own
  // ([]) — see the matching fix/comment in book.html / internal-docs/i18n-plan.md.
  function timeLabel(iso, locale, tz) { return new Intl.DateTimeFormat(locale || [], { timeZone: tz || TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(iso)); }
  function shortDay(iso, locale, tz) { return new Intl.DateTimeFormat(locale || [], { timeZone: tz || TZ, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(iso)); }
  // utcISO: a slot's start/end (which /slots renders with the booker's offset) as
  // RFC3339 UTC without fractional seconds, e.g. 2026-10-07T14:00:00Z: the form value.
  function utcISO(iso) { return new Date(iso).toISOString().replace(/\.\d{3}Z$/, 'Z'); }
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
  function endOfMonth(d) { return new Date(d.getFullYear(), d.getMonth() + 1, 0); }
  function addMonths(d, n) { return new Date(d.getFullYear(), d.getMonth() + n, 1); }
  function mondayIndex(d) { return (d.getDay() + 6) % 7; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  // Group host label: "Alex", "Alex & Sam", "Alex, Sam & Jo", "A, B, C & 2 others" — or
  // "Alex, Sam y 2 más" in Spanish. Separator and conjunction come from the locale, not
  // hardcoded punctuation; translating only the trailing noun gives a half-English
  // "Alex, Sam & 2 otros". Mirrors hostsLabel in book.go — keep the two in step.
  function hostsLabel(hosts, i18n) {
    function fn(h) { return String(h.name || '').split(' ')[0]; }
    var sep = t(i18n, 'list_separator'), and = t(i18n, 'list_conjunction');
    var n = hosts.length;
    if (n === 0) return '';
    if (n === 1) return hosts[0].name || '';
    if (n === 2) return fn(hosts[0]) + and + fn(hosts[1]);
    if (n === 3) return fn(hosts[0]) + sep + fn(hosts[1]) + and + fn(hosts[2]);
    return fn(hosts[0]) + sep + fn(hosts[1]) + sep + fn(hosts[2]) + and + (n - 3) + ' ' + (n - 3 === 1 ? t(i18n, 'other') : t(i18n, 'others'));
  }
  function money(cents, cur) {
    var amt = (cents / 100).toFixed(2);
    var c = (cur || 'usd').toUpperCase();
    var sym = { USD: '$', EUR: '€', GBP: '£', AUD: 'A$', CAD: 'C$', NZD: 'NZ$' }[c];
    return sym ? sym + amt : amt + ' ' + c;
  }

  // Widget-only layer: :host reset, container-query responsive layout (3-pane →
  // letterbox banner → stacked), step-flow visibility. The visual primitives all
  // come from the shared booking.css <link>.
  var STYLE = '' +
    ':host{all:initial;display:block;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#111827;line-height:1.5;}' +
    '.wrap{container-type:inline-size;}' +
    '.card{box-shadow:0 1px 3px rgba(0,0,0,.06);}' +
    // Constrained widths: info becomes a compact horizontal header bar (avatar left,
    // host name + event + inline meta right) spanning the top; calendar + right below.
    '@container (max-width:719px){' +
      '.card{flex-wrap:wrap;}' +
      // min-width:0 lets the info pane shrink to the card width so its text wraps
      // instead of overflowing to the right.
      '.info{width:100%;flex-basis:100%;min-width:0;border-right:none;border-bottom:1px solid #e5e7eb;}' +
      '.info-head{display:flex;align-items:center;gap:14px;}' +
      '.info .host-faces{margin-bottom:0;flex-shrink:0;}' +
      '.info .avatar-img,.info .avatar-initials{width:46px;height:46px;margin-bottom:0;font-size:1.05rem;}' +
      '.titlewrap{min-width:0;}' +
      '.info .host-name{margin-bottom:1px;}' +
      '.info .event-name{margin-bottom:0;}' +
      // meta + description align to the pane's left edge (under the avatar). The
      // 2-line clamp is applied by JS (the shared .clamp class) only when overflowing.
      '.info .meta{flex-direction:row;flex-wrap:wrap;gap:5px 14px;margin-top:12px;}' +
      '.info .description{margin-top:6px;overflow-wrap:break-word;}' +
      '.cal-col{border-right:1px solid #e5e7eb;}' +
    '}' +
    // Narrow / mobile: stack the panes; JS shows one at a time (step-flow). The info
    // header stays the horizontal bar (flex-basis reset so it sizes to content).
    '@container (max-width:559px){' +
      '.card{flex-direction:column;flex-wrap:nowrap;}' +
      '.info{flex-basis:auto;}' +
      '.cal-col{border-right:none;border-bottom:1px solid #e5e7eb;}' +
      '.cal-grid{grid-template-columns:repeat(7,1fr);width:100%;}' +
      '.ch,.cd{width:100%;}' +
    '}' +
    // Step-flow: when narrow, show one step at a time. Calendar step keeps the info
    // banner (so you see what you are booking); the slot/form/confirm step shows just
    // the right pane with a back button.
    '.card.step-cal .right-col{display:none;}' +
    '.card.step-right .cal-col{display:none;}' +
    '.card.step-right .info{display:none;}' +
    '.loading{padding:48px 24px;color:#6b7280;font-size:.875rem;text-align:center;}' +
    '.infotext{display:block;}' +
    '@media (max-width:560px){:host([data-modal]) .card{min-height:100dvh;border-radius:0;}}' +
    // Picker mode: the selected-time summary row (with its clear button).
    '.picked{display:flex;align-items:center;gap:8px;margin-top:12px;padding:8px 10px;border-radius:8px;background:#f3f4f6;font-size:.8125rem;font-weight:500;color:#111827;}' +
    '.picked svg{flex-shrink:0;}' +
    '.picked-clear{margin-left:auto;display:flex;align-items:center;justify-content:center;width:26px;height:26px;border:none;border-radius:6px;background:none;color:#6b7280;cursor:pointer;}' +
    '.picked-clear:hover{background:#e5e7eb;color:#111827;}' +
    '.picked-clear:focus-visible{outline:2px solid #111827;outline-offset:1px;}' +
    '.pick-error{margin-top:8px;color:#b91c1c;}' +
    // compact: a small, stacked picker for lead forms (no info pane, calendar above the
    // slots, tighter type). Scoped to :host([compact]) so the default widget, book.html
    // and manage.html (which share booking.css) are untouched. Specificity beats the
    // @container rules above, which target the full layout.
    ':host([compact]){font-size:14px;}' +
    ':host([compact]) .card{flex-direction:column;flex-wrap:nowrap;max-width:none;border:1px solid #e5e7eb;border-radius:10px;box-shadow:none;}' +
    ':host([compact]) .cal-col{padding:12px 12px 10px;border-right:none;border-bottom:1px solid #e5e7eb;}' +
    ':host([compact]) .cal-nav{margin-bottom:6px;}' +
    ':host([compact]) .cal-nav button{width:26px;height:26px;}' +
    ':host([compact]) .month-label{font-size:.875rem;}' +
    ':host([compact]) .cal-grid{grid-template-columns:repeat(7,1fr);width:100%;}' +
    ':host([compact]) .ch{width:100%;height:22px;}' +
    ':host([compact]) .cd{width:100%;height:32px;font-size:.8125rem;border-radius:6px;}' +
    ':host([compact]) .cd.today::after{bottom:3px;}' +
    ':host([compact]) .tz-label{margin-top:6px;}' +
    ':host([compact]) .right-col{padding:10px 12px 12px;}' +
    ':host([compact]) .slots-header{font-size:.8125rem;margin-bottom:.5rem;}' +
    ':host([compact]) .slots-list{gap:.375rem;}' +
    ':host([compact]) .time-periods button{padding:6px 4px;font-size:11.5px;}' +
    ':host([compact]) .time-grid{grid-template-columns:repeat(auto-fill,minmax(64px,1fr));gap:6px;}' +
    ':host([compact]) .time-grid .slot-btn{padding:7px 2px;font-size:.8125rem;border-radius:6px;}' +
    ':host([compact]) .hint{font-size:.75rem;}' +
    ':host([compact]) .picked{margin-top:10px;padding:6px 8px;}' +
    ':host([compact]) .loading{padding:24px 12px;}' +
    // Timezone switcher: the zone in the "Times shown in" line is a button that opens a
    // search box and a list below it, in the flow (no popover to clip on a host page).
    '.tz-label{display:flex;flex-wrap:wrap;align-items:center;gap:2px;}' +
    '.tz-btn{display:inline-flex;align-items:center;gap:2px;margin:-2px 0;padding:2px 4px;border:none;border-radius:4px;background:none;font:inherit;color:inherit;cursor:pointer;text-decoration:underline dotted;text-underline-offset:2px;}' +
    '.tz-btn:hover{background:#f3f4f6;color:#374151;}' +
    '.tz-btn:focus-visible{outline:2px solid #111827;outline-offset:1px;}' +
    '.tz-pop{margin-top:6px;border:1px solid #e5e7eb;border-radius:8px;background:#fff;overflow:hidden;}' +
    '.tz-search{display:block;width:100%;box-sizing:border-box;margin:0;padding:8px 10px;border:none;border-bottom:1px solid #e5e7eb;font:inherit;font-size:.8125rem;color:#111827;background:#fff;outline:none;}' +
    '.tz-search:focus{background:#f9fafb;}' +
    '.tz-list{position:relative;list-style:none;margin:0;padding:4px 0;max-height:220px;overflow-y:auto;}' +
    '.tz-opt{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:6px 10px;font-size:.8125rem;color:#111827;cursor:pointer;}' +
    '.tz-opt .tz-sub{flex-shrink:0;font-size:.75rem;color:#6b7280;white-space:nowrap;}' +
    '.tz-opt.active{background:#f3f4f6;}' +
    '.tz-opt[aria-selected="true"]{font-weight:600;}' +
    '.tz-empty{padding:8px 10px;font-size:.8125rem;color:#6b7280;}';

  function api(path) {
    return fetch(BASE + path, { headers: { 'Accept': 'application/json' } }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  var DEFAULT_FIELD = 'calnode_slot';

  class CalnodeBooking extends HTMLElement {
    // Form-associated so mode="picker" can sit inside a host <form> as a real field
    // (value, required validation, reset). Harmless in the default and popup modes,
    // which never set a value.
    static get formAssociated() { return true; }
    static get observedAttributes() { return ['required', 'timezone']; }

    constructor() {
      super();
      this._internals = null;
      try { if (this.attachInternals) this._internals = this.attachInternals(); } catch (e) { this._internals = null; }
      this._sel = null;
    }

    attributeChangedCallback(name, _old, value) {
      if (!this._mounted) return;
      // A host page can drive the zone itself (its own picker, a saved preference).
      if (name === 'timezone') { if (value && this.info) this.setTimezone(value); return; }
      if (this.picker) this._syncForm();
    }

    connectedCallback() {
      if (this._mounted) return;
      this._mounted = true;
      this.slug = this.getAttribute('slug');
      this.picker = this.getAttribute('mode') === 'picker';
      this.compact = this.hasAttribute('compact');
      this.showTz = this.getAttribute('show-timezone') !== 'false';
      // timezone="Area/City" overrides the browser's zone; an unknown value is ignored.
      var wantTz = canonicalTz(this.getAttribute('timezone') || '');
      this.tz = validTz(wantTz) ? wantTz : canonicalTz(TZ);
      this.tzOpen = false;
      this.tzQuery = '';
      if (this.picker && !this._internals) this._installFallback();
      // Validity is set before the first fetch so a `required` picker blocks a submit
      // that races the load.
      if (this.picker) this._syncForm();
      // Optional identity prefill (#255). Trimmed; empty means "leave the field editable".
      this.prefillName = (this.getAttribute('name') || '').trim();
      this.prefillEmail = (this.getAttribute('email') || '').trim();
      // fork: in picker mode `name` names the form field (fieldName); the form view that
      // reads prefillName never renders there, so the two meanings do not meet.
      this.root = this.attachShadow({ mode: 'open' });
      var cssLink = el('link', { rel: 'stylesheet', href: BASE + '/booking.css' });
      // .clamp styling arrives with the stylesheet, so re-measure the description
      // overflow once it loads.
      cssLink.addEventListener('load', this.syncDesc.bind(this));
      this.root.appendChild(cssLink);
      this.root.appendChild(el('style', { text: STYLE }));
      this.wrap = el('div', { class: 'wrap' });
      this.root.appendChild(this.wrap);
      this.state = { month: startOfMonth(new Date()), slotsByDay: {}, noticeDates: [], degraded: false, day: null, view: 'pick', slot: null };
      this.narrow = false;
      this.cw = 9999;
      this.descExpanded = false;
      // Drive step-flow + description clamp off the widget's own width (not viewport).
      if (window.ResizeObserver) {
        this._ro = new ResizeObserver(function (entries) {
          this.cw = entries[0].contentRect.width;
          var n = this.cw < STEP_BP;
          if (n !== this.narrow) { this.narrow = n; this.applyStep(); }
          this.syncDesc();
        }.bind(this));
        this._ro.observe(this.wrap);
      }
      this.load();
    }
    disconnectedCallback() { if (this._ro) this._ro.disconnect(); }

    async load() {
      this.wrap.innerHTML = '';
      // Not translated: no string table exists yet until /public resolves below — the
      // widget can't know the language before its first network request completes.
      this.wrap.appendChild(el('div', { class: 'loading', text: 'Loading…' }));
      try {
        var lang = langOverride(this);
        var publicPath = '/v1/event-types/' + encodeURIComponent(this.slug) + '/public' + (lang ? '?lang=' + encodeURIComponent(lang) : '');
        var r = await Promise.all([
          api(publicPath),
          api('/v1/event-types/' + encodeURIComponent(this.slug) + '/questions'),
        ]);
        this.info = r[0];
        this.style.setProperty('--booking-accent', this.info.booking_accent || '#111827');
        this.style.setProperty('--booking-accent-text', this.info.booking_accent_foreground || '#ffffff');
        this.locale = this.info.locale || '';
        this.i18n = this.info.i18n || {};
        this.dow = dowLabels(this.locale);
        this.setAttribute('lang', this.locale || 'en'); // accessibility: announce the resolved language
        this.questions = (r[1] && r[1].items) || [];
        this.ensureAsstDrawer();
        await this.loadMonth();
        this._autoDay();
        this.render();
      } catch (e) {
        this.wrap.innerHTML = '';
        // Same bootstrapping limitation as the "Loading…" text above — if /public itself
        // failed, there's no string table to translate this with.
        this.wrap.appendChild(el('div', { class: 'loading', text: 'Could not load this booking page.' }));
      }
    }

    async loadMonth() {
      var first = this.state.month, last = endOfMonth(first);
      var today = new Date(); today.setHours(0, 0, 0, 0);
      var from = first < today ? today : first;
      var tz = this.tz;
      try {
        var r = await api('/v1/event-types/' + encodeURIComponent(this.slug) + '/slots?from=' + ymd(from) + '&to=' + ymd(last) + '&tz=' + encodeURIComponent(tz));
        // `taken` is present only when the event type opts into showing booked times.
        // Tag on the way in so the renderer needs no second lookup, and so a taken entry
        // can never be mistaken for a bookable one further down.
        var by = {};
        (r.slots || []).forEach(function (s) {
          s.taken = false;
          (by[dayKey(s.start, tz)] = by[dayKey(s.start, tz)] || []).push(s);
        });
        (r.taken || []).forEach(function (s) {
          s.taken = true;
          (by[dayKey(s.start, tz)] = by[dayKey(s.start, tz)] || []).push(s);
        });
        this.state.slotsByDay = by;
        // Days the minimum-notice policy took starts away from, so an empty or thin day
        // can say why instead of leaving the visitor to guess (#20). Server-side these are
        // already in tz, so they match dayKey's output.
        this.state.noticeDates = (r.min_notice && r.min_notice.dates) || [];
        // An external calendar check failed: busy data is incomplete, so offered
        // times may be unbookable (booking stays fail-closed at commit time).
        if (r.degraded) this.state.degraded = true;
        // Capture the id→host map so the header can narrow to a slot's actual host once
        // one is picked. Avatar URLs come back relative; make them absolute (the widget
        // runs cross-origin to the Calnode instance).
        this.hostMeta = this.hostMeta || {};
        var hm = this.hostMeta;
        Object.keys(r.hosts || {}).forEach(function (id) {
          var m = r.hosts[id] || {}, av = m.avatar_url || '';
          hm[id] = { name: m.name || '', avatar_url: av && av.charAt(0) === '/' ? BASE + av : av };
        });
      } catch (e) { this.state.slotsByDay = {}; this.state.noticeDates = []; }
    }

    infoPane() {
      // Default: show every host the endpoint returns (round-robin: the whole rotation
      // team; fixed/group: the required set), stacked via .face + z-index — same as the
      // native page. Showing only hosts[0] surfaced one person (often one with no
      // availability) over slots that belong to someone else. Once a slot is picked,
      // narrow to that slot's actual assigned host(s), resolved from the id→host map.
      //
      // An empty `hosts` on the public payload means the workspace hides host names
      // (Settings → Branding): the server then also sends an empty /slots host map, so
      // there is nothing to narrow to. The header is the event name alone — no face
      // stack and no host line — and the compact layout omits the faces column so the
      // title still sits flush left (an empty flex child would leave a stray gap).
      var hosts, sel = this.state.slot;
      var hostsShown = !!(this.info.hosts && this.info.hosts.length);
      if (hostsShown && (this.state.view === 'form' || this.state.view === 'confirm') && sel && sel.host_ids && this.hostMeta) {
        var hm = this.hostMeta;
        hosts = sel.host_ids.map(function (id) { return hm[id]; }).filter(Boolean);
      }
      if (!hosts || !hosts.length) hosts = (this.info.hosts && this.info.hosts.length) ? this.info.hosts : [];
      // Cap the face stack so it cannot overflow the info panel into the calendar (#166).
      // Keep in step with maxHostFaces in book.go and book.html's copy.
      var shown = hosts.slice(0, MAX_HOST_FACES);
      var faceKids = shown.map(function (host, i) {
        var z = (shown.length - i) * 10;
        var inner = host.avatar_url
          ? el('img', { class: 'avatar-img', src: host.avatar_url, alt: host.name || '' })
          : el('span', { class: 'avatar-initials', text: ((host.name || '?')[0] || '?').toUpperCase() });
        return el('span', { class: 'face', style: 'z-index:' + z }, [inner]);
      });
      if (hosts.length > shown.length) {
        faceKids.push(el('span', { class: 'face face-more', style: 'z-index:100', text: '+' + (hosts.length - shown.length) }));
      }
      // info-head = avatar + title (host name + event name). On compact widths the
      // avatar centers against this title only; meta + description sit below, indented
      // to line up under the title. On desktop these wrappers are plain blocks, so the
      // vertical column is unchanged.
      var titleKids = [];
      var label = hostsLabel(hosts, this.i18n);
      if (label) titleKids.push(el('p', { class: 'host-name', text: label }));
      titleKids.push(el('h1', { class: 'event-name', text: this.info.name }));
      var head = el('div', { class: 'info-head' }, [
        faceKids.length ? el('div', { class: 'host-faces' }, faceKids) : null,
        el('div', { class: 'titlewrap' }, titleKids),
      ]);
      var meta = el('ul', { class: 'meta' }, [
        el('li', { html: SVG_CLOCK + ' ' + esc(this.info.duration_label || (this.info.duration_minutes + ' min')) }),
        this.info.location_label ? el('li', { html: SVG_PIN + ' ' + esc(this.info.location_label) }) : null,
        this.info.price_cents > 0 ? el('li', { html: SVG_CARD + ' ' + money(this.info.price_cents, this.info.currency) }) : null,
      ]);
      var kids = [head, meta];
      if (this.info.assistant_enabled && !this.picker) {
        var self = this;
        var asstLink = el('button', { class: 'asst-link', type: 'button', html: SVG_SPARK + ' ' + t(this.i18n, 'book_by_chat') + ' ' + SVG_CHEV2 });
        asstLink.addEventListener('click', function () { self.toggleAsst(); });
        kids.push(asstLink);
      }
      if (this.info.description) {
        kids.push(el('div', { class: 'description', text: this.info.description }));
        kids.push(el('button', { class: 'desc-toggle', type: 'button', text: t(this.i18n, 'show_more') }));
      }
      return el('aside', { class: 'info' }, kids);
    }

    // Conversational booking — a drawer appended to the shadow root (so it survives
    // re-renders, which wipe .wrap), opened by the inline "Book by chat" link. No global
    // floating button, to avoid colliding with the host site's own widgets. Uses the same
    // assistant endpoint + shared .asst-* styles as the hosted booking page.
    ensureAsstDrawer() {
      // Not in picker mode: the assistant books on its own, which would bypass the host
      // form the picker is embedded in.
      if (this.picker || this.asstPanel || !this.info || !this.info.assistant_enabled) return;
      var self = this;
      var log = el('div', { class: 'asst-log' }, [
        el('div', { class: 'asst-msg bot', text: this.info.assistant_greeting || t(this.i18n, 'assistant_greeting') }),
      ]);
      var input = el('input', { class: 'asst-input', type: 'text', placeholder: t(this.i18n, 'assistant_input_placeholder'), maxlength: '500', 'aria-label': t(this.i18n, 'assistant_input_aria') });
      var sendBtn = el('button', { class: 'asst-send', type: 'submit', text: t(this.i18n, 'send') });
      var form = el('form', { class: 'asst-row', autocomplete: 'off' }, [input, sendBtn]);
      var closeBtn = el('button', { class: 'asst-close', type: 'button', 'aria-label': t(this.i18n, 'close'), html: SVG_X });
      var headRow = el('div', { class: 'asst-head-row' }, [el('span', { class: 'asst-title', html: SVG_SPARK + ' ' + t(this.i18n, 'book_by_chat') }), closeBtn]);
      // Persistent AI-disclosure notice (EU AI Act Art. 50(1)) — text must match the
      // "assistant_disclosure" key in internal/i18n/locales/en.json; keep in sync on edit.
      var disclosure = el('p', { class: 'asst-disclosure', role: 'note', text: t(this.i18n, 'assistant_disclosure') });
      var head = el('div', { class: 'asst-head' }, [headRow, disclosure]);
      var panel = el('div', { class: 'asst-panel', role: 'dialog', 'aria-label': t(this.i18n, 'book_by_chat') }, [head, log, form]);
      panel.hidden = true;
      this.root.appendChild(panel);
      this.asstPanel = panel; this.asstLog = log; this.asstInput = input; this.asstSend = sendBtn;
      this.asstMessages = []; this.asstBusy = false;
      closeBtn.addEventListener('click', function () { self.toggleAsst(false); });
      form.addEventListener('submit', function (e) { e.preventDefault(); self.asstSubmit(); });
    }

    toggleAsst(force) {
      if (!this.asstPanel) return;
      var show = (force === undefined) ? this.asstPanel.hidden : force;
      this.asstPanel.hidden = !show;
      if (show) this.asstInput.focus();
    }

    asstAdd(text, cls) {
      var d = el('div', { class: 'asst-msg ' + cls, text: text });
      this.asstLog.appendChild(d);
      this.asstLog.scrollTop = this.asstLog.scrollHeight;
      return d;
    }

    async asstSubmit() {
      var self = this;
      var text = (this.asstInput.value || '').trim();
      if (!text || this.asstBusy) return;
      this.asstMessages.push({ role: 'user', content: text });
      this.asstAdd(text, 'user');
      this.asstInput.value = ''; this.asstBusy = true; this.asstSend.disabled = true;
      var typing = this.asstAdd('…', 'asst-typing');
      var botEl = null, booking = null;
      var onEvent = function (obj) {
        if (obj.type === 'token') {
          if (!botEl) { typing.remove(); botEl = self.asstAdd('', 'bot'); }
          botEl.textContent += obj.text;
          self.asstLog.scrollTop = self.asstLog.scrollHeight;
        } else if (obj.type === 'status') {
          typing.textContent = obj.text;
        } else if (obj.type === 'fallback') {
          if (typing.parentNode) typing.remove();
          self.asstAdd(obj.text, 'note');
        } else if (obj.type === 'done') {
          booking = obj.booking || null;
        }
      };
      try {
        var res = await fetch(BASE + '/v1/event-types/' + encodeURIComponent(this.slug) + '/assistant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
          body: JSON.stringify({ messages: this.asstMessages, timezone: this.tz, language: this.locale }),
        });
        if (!res.ok || !res.body) throw new Error('http ' + res.status);
        var reader = res.body.getReader(), dec = new TextDecoder(), buf = '';
        while (true) {
          var chunk = await reader.read();
          if (chunk.done) break;
          buf += dec.decode(chunk.value, { stream: true });
          var parts = buf.split('\n\n'); buf = parts.pop();
          for (var i = 0; i < parts.length; i++) {
            var line = parts[i].trim();
            if (line.indexOf('data:') !== 0) continue;
            try { onEvent(JSON.parse(line.slice(5).trim())); } catch (e) {}
          }
        }
        if (typing.parentNode) typing.remove();
        if (botEl && botEl.textContent) {
          this.asstMessages.push({ role: 'assistant', content: botEl.textContent });
          if (booking) botEl.className = 'asst-msg ok';
        }
        if (booking) this.dispatchEvent(new CustomEvent('calnode:booked', { bubbles: true, composed: true, detail: booking }));
      } catch (e) {
        if (typing.parentNode) typing.remove();
        this.asstAdd(t(this.i18n, 'assistant_error'), 'note');
      } finally {
        this.asstBusy = false; this.asstSend.disabled = false; this.asstInput.focus();
      }
    }

    // syncDesc clamps the description to 2 lines (via the shared .clamp class) only
    // when the widget is too narrow for the 3-column layout; the toggle shows only
    // when the clamped text overflows. (Local var renamed toggle, not t — t is the
    // module-level i18n lookup function and would otherwise be shadowed here.)
    syncDesc() {
      var d = this.card && this.card.querySelector('.description');
      var toggle = this.card && this.card.querySelector('.desc-toggle');
      if (!d || !toggle) return;
      if (this.cw > 719) { d.classList.remove('clamp'); toggle.classList.remove('visible'); return; }
      if (this.descExpanded) { d.classList.remove('clamp'); toggle.textContent = t(this.i18n, 'show_less'); toggle.classList.add('visible'); return; }
      d.classList.add('clamp');
      toggle.textContent = t(this.i18n, 'show_more');
      toggle.classList.toggle('visible', d.scrollHeight > d.clientHeight + 1);
    }

    calPane() {
      var self = this, st = this.state, first = st.month;
      var grid = el('div', { class: 'cal-grid' });
      this.dow.forEach(function (d) { grid.appendChild(el('div', { class: 'ch', text: d })); });
      for (var i = 0; i < mondayIndex(first); i++) grid.appendChild(el('div', { class: 'cd', text: '' }));
      var days = endOfMonth(first).getDate(), todayKey = ymd(new Date());
      for (var d = 1; d <= days; d++) {
        var key = ymd(new Date(first.getFullYear(), first.getMonth(), d));
        var has = !!st.slotsByDay[key] && key >= todayKey;
        var cls = 'cd' + (has ? ' available' : '') + (st.day === key ? ' sel' : '') + (key === todayKey ? ' today' : '');
        var btn = el('button', { class: cls, text: String(d) });
        if (!has) btn.disabled = true;
        else btn.addEventListener('click', (function (k) { return function () { self.state.day = k; self.state.view = 'pick'; self.render(); }; })(key));
        grid.appendChild(btn);
      }
      var prev = el('button', { 'aria-label': t(this.i18n, 'prev_month_aria'), html: SVG_PREV });
      prev.disabled = !(startOfMonth(first) > startOfMonth(new Date()));
      prev.addEventListener('click', function () { self.nav(-1); });
      var next = el('button', { 'aria-label': t(this.i18n, 'next_month_aria'), html: SVG_NEXT });
      next.addEventListener('click', function () { self.nav(1); });
      var nav = el('div', { class: 'cal-nav' }, [
        el('span', { class: 'month-label', text: first.toLocaleDateString(this.locale, { month: 'long', year: 'numeric' }) }),
        prev, next,
      ]);
      return el('section', { class: 'cal-col' }, [nav, grid, this.showTz ? this.tzPane() : null]);
    }

    // tzPane: "Times shown in <zone>", where the zone is a button that opens the search.
    tzPane() {
      var self = this;
      // Only the current zone here: the full list is built when the switcher first opens.
      var gmt = tzPart(this.tz, 'shortOffset', new Date());
      var label = tzDisplay(this.tz) + (gmt ? ' (' + gmt + ')' : '');
      var btn = el('button', {
        type: 'button', class: 'tz-btn', text: label,
        'aria-expanded': String(this.tzOpen), 'aria-controls': 'tz-pop',
        'aria-label': t(this.i18n, 'change_timezone') + ': ' + label,
      });
      btn.appendChild(el('span', { 'aria-hidden': 'true', html: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>' }));
      btn.addEventListener('click', function () {
        self.tzOpen = !self.tzOpen;
        self.tzQuery = '';
        self._tzFocus = self.tzOpen ? 'search' : 'button';
        self.render();
      });
      var line = el('p', { class: 'tz-label' }, [el('span', { text: t(this.i18n, 'times_shown_in') }), btn]);
      if (this._tzFocus === 'button') { this._tzFocus = null; requestAnimationFrame(function () { btn.focus(); }); }
      if (!this.tzOpen) return line;

      var list = el('ul', { class: 'tz-list', id: 'tz-list', role: 'listbox', 'aria-label': t(this.i18n, 'timezone_aria') });
      var input = el('input', {
        type: 'text', class: 'tz-search', value: this.tzQuery, autocomplete: 'off', spellcheck: 'false',
        role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'tz-list', 'aria-autocomplete': 'list',
        placeholder: t(this.i18n, 'search_timezone'), 'aria-label': t(this.i18n, 'search_timezone'),
      });
      var shown = [], active = 0;
      function mark(i) {
        var opts = list.querySelectorAll('.tz-opt');
        if (!opts.length) { input.removeAttribute('aria-activedescendant'); return; }
        active = Math.max(0, Math.min(i, opts.length - 1));
        for (var k = 0; k < opts.length; k++) opts[k].classList.toggle('active', k === active);
        input.setAttribute('aria-activedescendant', opts[active].id);
        // Scroll the list only; scrollIntoView would also scroll the host page.
        var o = opts[active];
        if (o.offsetTop < list.scrollTop) list.scrollTop = o.offsetTop;
        else if (o.offsetTop + o.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = o.offsetTop + o.offsetHeight - list.clientHeight;
      }
      function fill() {
        shown = tzMatches(self.tzQuery);
        list.innerHTML = '';
        if (!shown.length) {
          list.appendChild(el('li', { class: 'tz-empty', role: 'presentation', text: t(self.i18n, 'no_timezone_match') }));
          input.removeAttribute('aria-activedescendant');
          return;
        }
        shown.forEach(function (z, i) {
          var li = el('li', { class: 'tz-opt', id: 'tz-opt-' + i, role: 'option', 'aria-selected': String(z.id === self.tz) }, [
            el('span', { text: tzDisplay(z.id) }),
            el('span', { class: 'tz-sub', text: z.gmt }),
          ]);
          // mousedown, not click: picking must win over the input losing focus.
          li.addEventListener('mousedown', function (e) { e.preventDefault(); self.setTimezone(z.id); });
          list.appendChild(li);
        });
        // With no query, start on the current zone so the list opens where the visitor is.
        var at = self.tzQuery ? 0 : shown.findIndex(function (z) { return z.id === self.tz; });
        mark(at < 0 ? 0 : at);
      }
      input.addEventListener('input', function () { self.tzQuery = input.value; fill(); });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); mark(active + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); mark(active - 1); }
        else if (e.key === 'PageDown') { e.preventDefault(); mark(active + 8); }
        else if (e.key === 'PageUp') { e.preventDefault(); mark(active - 8); }
        else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) self.setTimezone(shown[active].id); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); self.tzOpen = false; self._tzFocus = 'button'; self.render(); }
      });
      fill();
      // Focus, and scroll to the current zone, once the list is in the page and has a size.
      if (this._tzFocus === 'search') { this._tzFocus = null; requestAnimationFrame(function () { input.focus(); mark(active); }); }
      return el('div', { class: 'tz-pane' }, [line, el('div', { class: 'tz-pop', id: 'tz-pop' }, [input, list])]);
    }

    // setTimezone re-renders the month in another zone. The selected slot (an instant)
    // stays selected; only its day, labels and `timezone` change. Fires
    // calnode:timezone-changed, and calnode:slot-selected again when a slot is held, so a
    // host form sees the new zone.
    async setTimezone(zone) {
      zone = canonicalTz(String(zone || ''));
      this.tzOpen = false;
      this.tzQuery = '';
      this._tzFocus = 'button';
      if (!validTz(zone) || zone === this.tz) { this.render(); return; }
      this.tz = zone;
      if (this._sel) {
        this._sel = Object.assign({}, this._sel, { timezone: zone });
        this.state.day = dayKey(this._sel.start, zone);
      } else {
        this.state.day = null;
      }
      await this.loadMonth();
      this._autoDay();
      this.render();
      this.dispatchEvent(new CustomEvent('calnode:timezone-changed', { bubbles: true, composed: true, detail: { timezone: zone, event_type: this.slug } }));
      if (this._sel) {
        this.dispatchEvent(new CustomEvent('calnode:slot-selected', { bubbles: true, composed: true, detail: Object.assign({}, this._sel) }));
        this.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    // noticeHint — the minimum-notice explanation, or '' when the event type sets none.
    // The label is translated server-side and arrives on /public: the /slots call carries
    // no language of its own, and rebuilding a plural-aware duration here would duplicate
    // what the server already knows (#20).
    noticeHint() {
      var label = this.info && this.info.min_notice_label;
      return label ? fmt(t(this.i18n, 'min_notice_hint'), [label]) : '';
    }

    // emptyDayText — "Alex has no available times on Mon, 15 Jun", or the date-only form
    // when the event type has several hosts (a group label cannot be the subject of that
    // sentence in any of the shipped locales).
    emptyDayText(dayKeyStr) {
      var hosts = (this.info && this.info.hosts) || [];
      // 'T00:00:00' (not the bare date) so the browser reads it as local midnight rather
      // than UTC, which would name the previous day west of Greenwich.
      var label = new Intl.DateTimeFormat(this.locale || [], {
        weekday: 'long', month: 'long', day: 'numeric'
      }).format(new Date(dayKeyStr + 'T00:00:00'));
      if (hosts.length === 1 && hosts[0].name) {
        return fmt(t(this.i18n, 'no_available_times_host'), [hosts[0].name, label]);
      }
      return fmt(t(this.i18n, 'no_available_times'), [label]);
    }

    rightPane() {
      var self = this, st = this.state;
      var inner;
      var notice = this.noticeHint();
      if (st.view === 'form') inner = this.formView(st.slot);
      else if (st.view === 'confirm') inner = this.confirmView(st.slot);
      else if (st.day) {
        var list = (st.slotsByDay[st.day] || []).slice().sort(function (a, b) { return a.start < b.start ? -1 : 1; });
        var listEl = el('div', { class: 'slots-list' });
        var periodFor = function (slot) {
          var hour = Number(new Intl.DateTimeFormat('en-GB', {timeZone: self.tz, hour: 'numeric', hourCycle: 'h23'}).format(new Date(slot.start)));
          return hour < 12 ? 0 : hour < 17 ? 1 : 2;
        };
        var periods = Array.from(new Set(list.map(periodFor))).sort();
        if (periods.indexOf(st.period) === -1) st.period = periods[0];
        var choices = el('div', { class: 'time-periods', role: 'group', 'aria-label': t(this.i18n, 'time_period') });
        periods.forEach(function (period) {
          var button = el('button', { type: 'button', 'data-period': String(period), 'aria-pressed': String(period === st.period), text: t(self.i18n, ['time_morning', 'time_afternoon', 'time_evening'][period]) });
          button.addEventListener('click', function () {
            st.period = period;
            self.render();
            self.shadowRoot.querySelector('[data-period="' + period + '"]').focus();
          });
          choices.appendChild(button);
        });
        var grid = el('div', { class: 'time-grid' });
        if (list.length) listEl.appendChild(choices);
        listEl.appendChild(grid);
        list.filter(function (s) { return periodFor(s) === st.period; }).forEach(function (s) {
          if (s.taken) {
            // Disabled rather than click-guarded: it keeps the same box as a bookable
            // slot and is announced as unavailable instead of read out as a plain time.
            var d = el('button', {
              class: 'slot-btn taken',
              text: timeLabel(s.start, self.locale, self.tz),
              'aria-label': timeLabel(s.start, self.locale, self.tz) + ' - ' + t(self.i18n, 'slot_taken'),
            });
            d.disabled = true;
            grid.appendChild(d);
            return;
          }
          var b = el('button', { class: 'slot-btn', type: 'button', text: timeLabel(s.start, self.locale, self.tz) });
          if (self.picker) {
            // Picker mode: a click selects (or, on the selected one, keeps) the time.
            // Nothing is booked until the host page calls .book() or its backend posts.
            var on = !!(self._sel && self._sel.start === utcISO(s.start));
            if (on) b.className += ' sel';
            b.setAttribute('aria-pressed', String(on));
            b.addEventListener('click', function () { self._select(s); });
          } else {
            b.addEventListener('click', function () { self.state.slot = s; self.state.view = 'form'; self.render(); });
          }
          grid.appendChild(b);
        });
        if (!list.length) {
          // Name the day, and the host when there is one: a bare "No available times."
          // never said whether another day would help.
          listEl.appendChild(el('p', { class: 'hint', text: this.emptyDayText(st.day) }));
        }
        if (list.length && !list.some(function (s) { return !s.taken; })) {
          listEl.appendChild(el('p', { class: 'hint', text: t(self.i18n, 'all_times_taken') }));
        }
        // Only on a day the policy actually thinned - including one it emptied, and one
        // that still shows later times, which is the commonest "why can't I see those
        // times" case.
        if (notice && st.noticeDates && st.noticeDates.indexOf(st.day) !== -1) {
          listEl.appendChild(el('p', { class: 'hint notice-hint', text: notice }));
        }
        // Shown whenever an external calendar check failed: the busy data behind
        // this list is incomplete.
        if (st.degraded) {
          listEl.appendChild(el('p', { class: 'hint notice-hint', text: t(self.i18n, 'calendar_degraded_notice') }));
        }
        inner = el('div', {}, [el('p', { class: 'slots-header', text: list[0] ? shortDay(list[0].start, self.locale, self.tz) : this.dayHeader(st.day) }), listEl]);
      } else {
        // Before a day is chosen. The notice line belongs here as well as in the list: a
        // day the policy emptied completely is greyed out in the calendar, so this is the
        // only place the explanation can be reached.
        var kids = [el('p', { class: 'hint', text: t(this.i18n, 'select_day_hint') })];
        if (notice && st.noticeDates && st.noticeDates.length) {
          kids.push(el('p', { class: 'hint notice-hint', text: notice }));
        }
        inner = el('div', {}, kids);
      }
      var kids = [inner];
      if (this.picker && st.pickError) kids.push(el('p', { class: 'hint pick-error', role: 'alert', text: st.pickError }));
      if (this.picker && this._sel) kids.push(this.pickedRow());
      return el('section', { class: 'right-col' }, kids);
    }

    // pickedRow: the chosen time, kept visible even after the visitor navigates to
    // another day or month, with a button to clear it.
    pickedRow() {
      var self = this, s = this._sel;
      var clear = el('button', { class: 'picked-clear', type: 'button', 'aria-label': t(this.i18n, 'clear_selection'), title: t(this.i18n, 'clear_selection'), html: SVG_CLEAR });
      clear.addEventListener('click', function () { self._clear(true); self.render(); });
      return el('div', { class: 'picked', role: 'status' }, [
        el('span', { html: SVG_CLOCK }),
        el('span', { text: shortDay(s.start, this.locale, this.tz) + ' · ' + timeLabel(s.start, this.locale, this.tz) }),
        clear,
      ]);
    }

    // dayHeader — the selected day's short label when no slot is available to derive it
    // from, so an empty day still gets the same header as a full one.
    dayHeader(dayKeyStr) {
      if (!dayKeyStr) return '';
      return new Intl.DateTimeFormat(this.locale || [], {
        weekday: 'short', month: 'short', day: 'numeric'
      }).format(new Date(dayKeyStr + 'T00:00:00'));
    }

    formView(slot) {
      var self = this;
      var back = el('button', { class: 'back-btn', html: SVG_BACK + ' ' + t(this.i18n, 'back') });
      back.addEventListener('click', function () { self.state.view = 'pick'; self.render(); });
      var form = el('form', { novalidate: 'novalidate' });
      var hp = el('input', { type: 'text', name: 'hp_extra', tabindex: '-1', autocomplete: 'off' });
      form.appendChild(el('div', { 'aria-hidden': 'true', style: 'position:absolute;left:-5000px;height:0;width:0;overflow:hidden;' }, [hp]));
      // Pre-filled and locked when the host page supplied them. `readonly`, not
      // `disabled`: the value still submits and the field stays focusable for screen
      // readers, which disabled would remove from the tab order.
      var nameAttrs = { type: 'text', required: 'required', autocomplete: 'name', placeholder: t(this.i18n, 'name_placeholder') };
      if (self.prefillName) { nameAttrs.value = self.prefillName; nameAttrs.readonly = 'readonly'; }
      var emailAttrs = { type: 'email', required: 'required', autocomplete: 'email', placeholder: t(this.i18n, 'email_placeholder') };
      if (self.prefillEmail) { emailAttrs.value = self.prefillEmail; emailAttrs.readonly = 'readonly'; }
      var name = el('input', nameAttrs);
      var email = el('input', emailAttrs);
      form.appendChild(el('div', { class: 'field' }, [el('label', { text: t(this.i18n, 'name_label') }), name]));
      form.appendChild(el('div', { class: 'field' }, [el('label', { text: t(this.i18n, 'email_label') }), email]));
      var phone = el('input', { type: 'tel', maxlength: '40', autocomplete: 'tel', id: 'phone-call-number' });
      if (this.info.allow_phone_call) form.appendChild(el('div', { class: 'field' }, [el('label', { for: 'phone-call-number', text: t(this.i18n, 'phone_call_number') }), phone]));
      var qInputs = [];
      this.questions.forEach(function (q) {
        var inp, field;
        if (q.type === 'checkbox') {
          inp = el('input', { type: 'checkbox' });
          // Native required on a checkbox means "must be ticked" — the browser blocks
          // submit with its own prompt. This was the only branch not setting it, so a
          // required consent box relied entirely on the server to reject it.
          if (q.required) inp.required = true;
          field = el('div', { class: 'field' }, [el('div', { class: 'field-checkbox' }, [inp, el('label', { html: esc(q.label) + (q.required ? ' <span class="required-star">*</span>' : '') })])]);
        } else if (q.type === 'select') {
          inp = el('select', {}, [el('option', { value: '', text: t(self.i18n, 'choose_option') })].concat((q.options || []).map(function (o) { return el('option', { value: o, text: o }); })));
          if (q.required) inp.required = true;
          field = el('div', { class: 'field' }, [el('label', { html: esc(q.label) + (q.required ? ' <span class="required-star">*</span>' : '') }), inp]);
        } else {
          inp = el('textarea', { rows: '3' });
          if (q.required) inp.required = true;
          field = el('div', { class: 'field' }, [el('label', { html: esc(q.label) + (q.required ? ' <span class="required-star">*</span>' : '') }), inp]);
        }
        form.appendChild(field);
        qInputs.push({ q: q, inp: inp });
      });
      var errBox = el('p', { class: 'form-error' });
      var cta = el('button', { class: 'btn-primary', type: 'submit', text: t(this.i18n, 'confirm_booking') });
      form.appendChild(errBox); form.appendChild(cta);
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        errBox.textContent = '';
        cta.disabled = true; cta.textContent = t(self.i18n, 'confirming');
        var answers = [];
        qInputs.forEach(function (x) {
          // Checkboxes always send an explicit yes/no, matching book.html — this used to
          // send 'Yes' or omit the answer entirely, which both diverged from the booking
          // page's stored value and made "declined" indistinguishable from "never asked".
          if (x.inp.type === 'checkbox') {
            answers.push({ question_id: x.q.id, value: x.inp.checked ? 'yes' : 'no' });
          } else if (x.inp.value) {
            answers.push({ question_id: x.q.id, value: x.inp.value });
          }
        });
        fetch(BASE + '/v1/bookings', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event_type_slug: self.slug, start_at: slot.start, name: name.value.trim(), email: email.value.trim().toLowerCase(), phone: phone.value.trim(), timezone: self.tz, language: self.locale, hp_extra: hp.value, answers: answers }),
        }).then(function (r) {
          return r.json().then(function (data) { return { ok: r.ok, status: r.status, data: data }; });
        }).then(function (res) {
          // 409 = the slot went while the form was open. Substitute our own translated
          // copy, matching book.html/manage.html — this is the most common booking
          // failure, and it used to surface the API's raw English message here.
          if (res.status === 409) throw new Error(t(self.i18n, 'slot_taken_error'));
          // Other failures: the API's message is translated server-side from the
          // "language" field sent above (booker-reachable errors only — malformed-request
          // messages stay English for API consumers), so showing it directly is correct.
          if (!res.ok) throw new Error(res.data && res.data.error ? res.data.error : t(self.i18n, 'booking_failed_error'));
          // Paid event types: the server returns a Stripe Checkout URL. Send the visitor
          // there (top window, so it isn't trapped in the host page's frame).
          if (res.data && res.data.checkout_url) { (window.top || window).location.href = res.data.checkout_url; return; }
          self.state.view = 'confirm'; self.render();
          self.dispatchEvent(new CustomEvent('calnode:booked', { bubbles: true, composed: true, detail: res.data }));
        }).catch(function (err) {
          errBox.textContent = err.message || t(self.i18n, 'booking_failed_error');
          cta.disabled = false; cta.textContent = t(self.i18n, 'confirm_booking');
        });
      });
      return el('div', {}, [back, el('p', { class: 'slot-label', text: shortDay(slot.start, this.locale, this.tz) + ' · ' + timeLabel(slot.start, this.locale, this.tz) }), form]);
    }

    confirmView(slot) {
      return el('div', {}, [
        el('div', { class: 'confirm-icon', html: SVG_CHECK }),
        el('div', { class: 'confirm-view' }, [
          el('h3', { text: t(this.i18n, 'booking_confirmed') }),
          el('p', { class: 'when', text: shortDay(slot.start, this.locale, this.tz) + ' · ' + timeLabel(slot.start, this.locale, this.tz) }),
          el('p', { class: 'sub', text: t(this.i18n, 'confirmation_email_sent') }),
        ]),
      ]);
    }

    nav(delta) {
      this.state.month = addMonths(this.state.month, delta);
      this.state.day = null; this.state.view = 'pick';
      var self = this;
      this.loadMonth().then(function () { self._autoDay(); self.render(); });
    }

    // applyStep toggles which panes show when narrow (step-flow). Wide = all visible.
    applyStep() {
      if (!this.card) return;
      this.card.classList.remove('step', 'step-cal', 'step-right');
      // compact always stacks calendar above slots; no one-view-at-a-time step-flow.
      if (!this.narrow || this.compact) return;
      this.card.classList.add('step');
      // calendar step = day not yet chosen and not in form/confirm; else right pane.
      var onRight = this.state.view === 'form' || this.state.view === 'confirm' || (this.state.view === 'pick' && this.state.day);
      this.card.classList.add(onRight ? 'step-right' : 'step-cal');
    }

    render() {
      var self = this;
      this.wrap.innerHTML = '';
      this.card = el('div', { class: 'card' }, [this.compact ? null : this.infoPane(), this.calPane(), this.rightPane()]);
      // In step-flow, a slots/form view needs a back-to-calendar affordance.
      if (this.narrow && !this.compact && (this.state.view === 'pick' && this.state.day)) {
        var rc = this.card.querySelector('.right-col');
        var back = el('button', { class: 'back-btn', html: SVG_BACK + ' ' + t(this.i18n, 'back') });
        back.addEventListener('click', function () { self.state.day = null; self.render(); });
        rc.insertBefore(back, rc.firstChild);
      }
      var toggle = this.card.querySelector('.desc-toggle');
      if (toggle) toggle.addEventListener('click', function () { self.descExpanded = !self.descExpanded; self.syncDesc(); });
      this.wrap.appendChild(this.card);
      this.applyStep();
      this.cw = this.wrap.getBoundingClientRect().width || this.cw;
      requestAnimationFrame(function () { self.syncDesc(); });
      if (this.picker) this._syncForm();
    }

    // ── picker mode: selection, form association, JS API ─────────────────────────

    // _autoDay: compact pickers open on the first day that has a bookable time, so the
    // visitor sees times straight away instead of an extra "select a day" step.
    _autoDay() {
      if (!this.picker || !this.compact || this.state.day) return;
      var by = this.state.slotsByDay, todayKey = ymd(new Date());
      var days = Object.keys(by).sort().filter(function (k) {
        return k >= todayKey && by[k].some(function (s) { return !s.taken; });
      });
      if (days.length) this.state.day = days[0];
    }

    _detail(s) {
      return { start: utcISO(s.start), end: utcISO(s.end), timezone: this.tz, event_type: this.slug, host_ids: s.host_ids || [] };
    }

    _select(s) {
      this.state.pickError = '';
      var d = this._detail(s);
      var same = this._sel && this._sel.start === d.start;
      this._sel = d;
      this.render();
      if (!same) {
        this.dispatchEvent(new CustomEvent('calnode:slot-selected', { bubbles: true, composed: true, detail: d }));
        this.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    // _clear drops the selection; notify=false is for callers that emit their own event.
    _clear(notify) {
      if (!this._sel) return;
      this._sel = null;
      this._syncForm();
      if (notify) {
        this.dispatchEvent(new CustomEvent('calnode:slot-cleared', { bubbles: true, composed: true, detail: { event_type: this.slug } }));
        this.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    get fieldName() { return this.getAttribute('name') || DEFAULT_FIELD; }

    // _formEntries: what a native form submit carries for the current selection.
    _formEntries() {
      if (!this._sel) return [];
      var n = this.fieldName;
      return [[n, this._sel.start], [n + '_end', this._sel.end], [n + '_timezone', this._sel.timezone]];
    }

    // _syncForm pushes the selection into the owning form (ElementInternals, or the
    // light-DOM hidden inputs when attachInternals is unavailable) and sets validity.
    _syncForm() {
      var entries = this._formEntries();
      if (this._internals) {
        if (entries.length) {
          var fd = new FormData();
          entries.forEach(function (e) { fd.append(e[0], e[1]); });
          this._internals.setFormValue(fd, this._sel.start);
        } else {
          this._internals.setFormValue(null);
        }
        if (this.hasAttribute('required') && !this._sel) {
          var anchor = (this.root && (this.root.querySelector('.slot-btn:not(:disabled)') || this.root.querySelector('.cd.available') || this.root.querySelector('.cal-nav button:not(:disabled)'))) || undefined;
          // Before /public resolves there is no string table (same bootstrapping limit
          // as 'Loading…'), so the browser shows this English fallback until it does.
          var msg = this.i18n ? t(this.i18n, 'choose_time_required') : 'Please choose a time.';
          this._internals.setValidity({ valueMissing: true }, msg, anchor);
        } else {
          this._internals.setValidity({});
        }
      } else if (this._fallback) {
        var box = this._fallback;
        box.innerHTML = '';
        entries.forEach(function (e) { box.appendChild(el('input', { type: 'hidden', name: e[0], value: e[1] })); });
      }
    }

    // Fallback for browsers without ElementInternals: hidden inputs in the light DOM
    // (a custom element's children belong to the enclosing form even though the shadow
    // root does not render them), plus a submit guard standing in for `required`.
    _installFallback() {
      var self = this;
      this._fallback = el('span', { hidden: 'hidden', 'data-calnode-fallback': '' });
      this.appendChild(this._fallback);
      var form = this.closest('form');
      if (form) form.addEventListener('submit', function (e) {
        if (self.hasAttribute('required') && !self._sel) {
          e.preventDefault();
          e.stopImmediatePropagation();
          self.dispatchEvent(new Event('invalid', { cancelable: true }));
          self.scrollIntoView({ block: 'nearest' });
        }
      }, true);
    }

    formResetCallback() { this._clear(true); if (this.card) this.render(); }

    get form() { return this._internals ? this._internals.form : this.closest('form'); }
    get validity() { return this._internals ? this._internals.validity : undefined; }
    get validationMessage() { return this._internals ? this._internals.validationMessage : ''; }
    checkValidity() { return this._internals ? this._internals.checkValidity() : !(this.hasAttribute('required') && !this._sel); }
    reportValidity() { return this._internals ? this._internals.reportValidity() : this.checkValidity(); }

    // value: the selected slot's start (RFC3339 UTC), or ''. Assigning '' clears.
    get value() { return this._sel ? this._sel.start : ''; }
    set value(v) { if (!v) this.reset(); }

    get selectedSlot() { return this._sel ? Object.assign({}, this._sel, { host_ids: this._sel.host_ids.slice() }) : null; }

    reset() {
      this.state && (this.state.pickError = '');
      this._clear(true);
      if (this.card) this.render();
    }

    // refresh reloads the visible month's slots, dropping the selection if its time is
    // no longer bookable.
    refresh() {
      var self = this;
      if (!this.state || !this.info) return Promise.resolve();
      return this.loadMonth().then(function () {
        if (self._sel) {
          var start = self._sel.start;
          var still = Object.keys(self.state.slotsByDay).some(function (k) {
            return self.state.slotsByDay[k].some(function (s) { return !s.taken && utcISO(s.start) === start; });
          });
          if (!still) self._clear(true);
        }
        self._autoDay();
        self.render();
      });
    }

    // book() creates the booking for the selected slot via POST /v1/bookings, with the
    // same request shape as the widget's own form. Resolves with the booking JSON (or,
    // for a paid event type, {payment_required, booking_id, checkout_url}). Rejects with
    // an Error carrying .code: no_slot | invalid | slot_taken | rate_limited | failed |
    // network, and .status (HTTP status, when there was a response).
    book(details) {
      var self = this, d = details || {};
      function fail(code, message, status) {
        var e = new Error(message); e.code = code; if (status) e.status = status; return Promise.reject(e);
      }
      if (!this._sel) return fail('no_slot', t(this.i18n, 'choose_time_required'));
      if (this._booking) return this._booking;
      var sel = this._sel;
      var answers = Array.isArray(d.answers) ? d.answers.filter(function (a) { return a && a.question_id; })
        : d.answers && typeof d.answers === 'object' ? Object.keys(d.answers).map(function (k) { return { question_id: k, value: String(d.answers[k]) }; })
        : [];
      var body = {
        event_type_slug: this.slug, start_at: sel.start,
        name: String(d.name || '').trim(), email: String(d.email || '').trim().toLowerCase(),
        phone: String(d.phone || '').trim(), timezone: d.timezone || this.tz,
        language: d.language || this.locale || '', hp_extra: '', answers: answers,
      };
      var headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
      if (d.idempotencyKey) headers['Idempotency-Key'] = String(d.idempotencyKey);
      this._booking = fetch(BASE + '/v1/bookings', { method: 'POST', headers: headers, body: JSON.stringify(body) })
        .then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (data) { return { ok: r.ok, status: r.status, data: data }; });
        }, function () {
          return fail('network', t(self.i18n, 'booking_failed_error'));
        })
        .then(function (res) {
          if (res.status === 409) {
            var msg = t(self.i18n, 'slot_taken_error');
            self._clear(true);
            self.state.pickError = msg;
            return self.refresh().then(function () { self.state.pickError = msg; self.render(); return fail('slot_taken', msg, 409); });
          }
          if (res.status === 429) return fail('rate_limited', (res.data && res.data.error) || t(self.i18n, 'booking_failed_error'), 429);
          if (res.status === 400 || res.status === 422) return fail('invalid', (res.data && res.data.error) || t(self.i18n, 'booking_failed_error'), res.status);
          if (!res.ok) return fail('failed', (res.data && res.data.error) || t(self.i18n, 'booking_failed_error'), res.status);
          self.dispatchEvent(new CustomEvent('calnode:booked', { bubbles: true, composed: true, detail: res.data }));
          return res.data;
        });
      var done = function () { self._booking = null; };
      this._booking.then(done, done);
      return this._booking;
    }
  }

  customElements.define('calnode-booking', CalnodeBooking);

  // ── popup mode (isolated in its own Shadow DOM so host CSS can't break it) ──
  var POPUP_STYLE = '' +
    ':host{all:initial;}' +
    '*{box-sizing:border-box;}' +
    '.ovl{position:fixed;inset:0;background:rgba(15,23,42,.55);display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:5vh 16px;}' +
    '.wrap{position:relative;width:100%;max-width:860px;}' +
    '.x{position:absolute;top:14px;right:14px;z-index:2;width:32px;height:32px;border-radius:50%;border:none;background:#fff;box-shadow:0 1px 5px rgba(15,23,42,.2);cursor:pointer;color:#334155;display:flex;align-items:center;justify-content:center;}' +
    '.x:hover{background:#f1f5f9;}' +
    '@media (max-width:560px){.ovl{padding:0;}.wrap{max-width:none;min-height:100%;}}';

  // lang: optional explicit language override, same semantics as the inline
  // <calnode-booking lang=""> attribute — for popup mode there's no persistent element
  // to put it on ahead of time, so it's read off the trigger button instead (see
  // wirePopups) and forwarded here. window.Calnode.openPopup(slug, lang) also accepts
  // it directly for callers driving the popup from their own JS rather than a
  // data-calnode-popup button.
  function openPopup(slug, lang) {
    var hostEl = el('div', {});
    hostEl.setAttribute('style', 'position:fixed;inset:0;z-index:2147483647;');
    var sr = hostEl.attachShadow({ mode: 'open' });
    sr.appendChild(el('style', { text: POPUP_STYLE }));
    var widget = document.createElement('calnode-booking');
    widget.setAttribute('slug', slug);
    widget.setAttribute('data-modal', '');
    if (lang) widget.setAttribute('lang', lang);
    // This popup-chrome close button is created synchronously, before the inner
    // <calnode-booking> has fetched /public and resolved a locale, so it starts English.
    // The widget sets its own lang attribute once loaded (and has populated .i18n by
    // then — it assigns i18n first), so re-label off that mutation: a screen reader on a
    // Spanish booking then announces "Cerrar" rather than "Close". If the widget never
    // loads, the observer simply never fires and the English label stands.
    var close = el('button', { class: 'x', html: SVG_X, 'aria-label': 'Close' });
    new MutationObserver(function (_, obs) {
      if (!widget.i18n) return;
      close.setAttribute('aria-label', t(widget.i18n, 'close'));
      obs.disconnect();
    }).observe(widget, { attributes: true, attributeFilter: ['lang'] });
    var overlay = el('div', { class: 'ovl' }, [el('div', { class: 'wrap' }, [close, widget])]);
    function shut() { hostEl.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') shut(); }
    overlay.addEventListener('click', function (e) { if (e.target === overlay) shut(); });
    close.addEventListener('click', shut);
    document.addEventListener('keydown', onKey);
    sr.appendChild(overlay);
    document.body.appendChild(hostEl);
  }

  function wirePopups(scope) {
    (scope || document).querySelectorAll('[data-calnode-popup]:not([data-calnode-wired])').forEach(function (b) {
      b.setAttribute('data-calnode-wired', '1');
      b.addEventListener('click', function (e) { e.preventDefault(); openPopup(b.getAttribute('data-calnode-popup'), b.getAttribute('lang')); });
    });
  }
  if (document.readyState !== 'loading') wirePopups();
  else document.addEventListener('DOMContentLoaded', function () { wirePopups(); });
  window.Calnode = { openPopup: openPopup, wirePopups: wirePopups };
})();
