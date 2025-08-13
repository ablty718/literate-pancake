import React, { useMemo, useState, useEffect } from "react";

// ==============================================================
// ABLTY DTF & SCREEN PRINT QUOTE BUILDER (Single-file React)
// - Fixes ReferenceError: SAMPLE_CATALOG not defined
// - Adds missing PLACEMENTS constant
// - Appends S&S API results to local catalog (does NOT replace)
// - Lets you choose which S&S price field to use (e.g., "price", "salePrice")
// - Uses size-specific wholesale if provided by S&S (priceBySize)
// - Adds self-tests (math + size-price override + presence checks)
// ==============================================================

// ------------------ Helpers ------------------
const currency = (n) => `$${(Number(n || 0)).toFixed(2)}`;
const clamp = (n, min, max) => Math.min(Math.max(n, min), max);
const toNum = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

// Merge catalogs by unique brand+style key
function mergeUniqueCatalog(prev, next) {
  const key = (x) => `${(x.brand || "").toLowerCase()}|${(x.style || "").toLowerCase()}`;
  const map = new Map();
  [...prev, ...next].forEach((item) => {
    const k = key(item);
    if (!map.has(k)) map.set(k, item);
  });
  return Array.from(map.values());
}

// Attempt to normalize S&S API payload into our catalog shape
function mapSSProducts(data, priceField = "price") {
  const out = [];
  const arr = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
  for (const p of arr) {
    const brand = p.brand || p.brandName || p.Brand || "Brand";
    const style = p.style || p.styleNumber || p.Style || p.skuStyle || p.number || "STYLE";
    const name = p.name || p.productName || p.Description || p.description || "Product";

    const variants = p.variants || p.skus || p.Skus || p.colors || p.Colors || [];
    const colors = [];
    const priceBySize = {};

    if (Array.isArray(variants)) {
      for (const v of variants) {
        const colorName = v.color || v.colorName || v.Color || v.colour || v.Colour || "Default";
        const size = v.size || v.Size || v.label || v.skuSize || v.SizeName;
        const sku = v.sku || v.SKU || v.skuCode || v.itemNumber || v.ItemNumber || `${style}-${colorName}`;
        const candidate = v?.[priceField] ?? v?.price ?? v?.wholesalePrice ?? v?.piecePrice ?? v?.salePrice ?? v?.cost ?? v?.CustomerPrice;
        const price = Number.isFinite(Number(candidate)) ? Number(candidate) : null;

        // build color list (unique by color)
        if (!colors.find((c) => c.color === colorName)) colors.push({ color: colorName, sku });
        // record size price if numeric
        if (size && price != null) priceBySize[size] = price;
      }
    }

    // Choose a baseWholesale fallback if size prices missing
    let baseWholesale = null;
    const prefSizes = ["M", "L", "One Size", "OS", "OSFM", "XL", "S"];
    for (const s of prefSizes) {
      if (priceBySize[s] != null) {
        baseWholesale = priceBySize[s];
        break;
      }
    }
    if (baseWholesale == null) {
      const vals = Object.values(priceBySize).filter((v) => typeof v === "number" && isFinite(v));
      if (vals.length) baseWholesale = Math.min(...vals);
    }
    if (baseWholesale == null) {
      const pLevel = p?.[priceField] ?? p?.price ?? p?.wholesalePrice ?? p?.salePrice ?? p?.cost;
      baseWholesale = toNum(pLevel, 0);
    }

    out.push({ brand, style, name, baseWholesale, colors: colors.length ? colors : [{ color: "Default", sku: style }], priceBySize });
  }
  return out;
}

// ------------------ Default Pricing Config ------------------
const DEFAULTS = {
  margin: 0.4,
  taxRate: 0, // e.g., 0.08875 for NYC
  dtf: { pricePerSqFt: 6.0, wasteFactor: 1.08, minChargePerPlacement: 1.5 },
  screen: {
    setupPerColorPerLocation: 20,
    priceTablePerColor: [
      { minQty: 1, cost: 2.5 },
      { minQty: 12, cost: 2.0 },
      { minQty: 24, cost: 1.6 },
      { minQty: 48, cost: 1.3 },
      { minQty: 100, cost: 1.1 },
      { minQty: 250, cost: 0.9 },
      { minQty: 500, cost: 0.8 },
    ],
  },
  sizeUpcharges: { "2XL": 2.0, "3XL": 3.0, "4XL": 4.5 },
};

// ------------------ Placement Presets (ADDED) ------------------
const PLACEMENTS = [
  { key: "front", label: "Front (Center Chest)", w: 10, h: 12 },
  { key: "back", label: "Back (Center)", w: 12, h: 14 },
  { key: "left_chest", label: "Left Chest", w: 4, h: 4 },
  { key: "right_chest", label: "Right Chest", w: 4, h: 4 },
  { key: "left_sleeve", label: "Left Sleeve", w: 3.5, h: 3.5 },
  { key: "right_sleeve", label: "Right Sleeve", w: 3.5, h: 3.5 },
  { key: "yoke", label: "Back Yoke (Neck)", w: 3.5, h: 2 },
  { key: "hood", label: "Hood", w: 6, h: 4 },
];

// ------------------ Sizes ------------------
const ALL_SIZES = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL"];

// ------------------ Utilities ------------------
const getScreenPerColorRate = (qty) => {
  const table = DEFAULTS.screen.priceTablePerColor;
  let rate = table[0].cost;
  for (const row of table) if (qty >= row.minQty) rate = row.cost;
  return rate;
};

// Compute garment cost using priceBySize if available; otherwise baseWholesale + size upcharge
function computeGarmentCost(sizes, garment) {
  return ALL_SIZES.reduce((sum, s) => {
    const q = toNum(sizes[s], 0);
    if (!q) return sum;
    const sizePrice = garment?.priceBySize?.[s];
    if (Number.isFinite(sizePrice)) {
      return sum + sizePrice * q; // use S&S size price directly
    }
    const up = DEFAULTS.sizeUpcharges[s] || 0;
    return sum + (toNum(garment.baseWholesale, 0) + up) * q;
  }, 0);
}

// ------------------ Sample S&S-like Catalog (ADDED) ------------------
const SAMPLE_CATALOG = [
  {
    brand: "Gildan",
    style: "5000",
    name: "Heavy Cotton Tee",
    baseWholesale: 2.25,
    colors: [
      { color: "Black", sku: "5000-Black" },
      { color: "White", sku: "5000-White" },
      { color: "Sport Grey", sku: "5000-SportGrey" },
    ],
  },
  {
    brand: "Bella+Canvas",
    style: "3001",
    name: "Unisex Jersey Tee",
    baseWholesale: 4.25,
    colors: [
      { color: "Black", sku: "3001-Black" },
      { color: "White", sku: "3001-White" },
      { color: "Pink", sku: "3001-Pink" },
    ],
  },
  {
    brand: "Independent Trading Co.",
    style: "SS4500",
    name: "Midweight Hooded Sweatshirt",
    baseWholesale: 18.0,
    colors: [
      { color: "Black", sku: "SS4500-Black" },
      { color: "Heather Grey", sku: "SS4500-HthrGrey" },
      { color: "Navy", sku: "SS4500-Navy" },
    ],
  },
];

// ------------------ Quote HTML Renderer ------------------
function renderQuoteHTML({ job, garment, sizes, placements, method, pricing, notes, totals }) {
  const date = new Date().toLocaleString();
  const sizeRows = Object.entries(sizes)
    .filter(([, q]) => q > 0)
    .map(
      ([s, q]) =>
        `<tr><td style="padding:6px;border-bottom:1px solid #eee">${s}</td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">${q}</td></tr>`
    )
    .join("");
  const placeRows = placements
    .filter((p) => p.enabled)
    .map((p) => {
      const dim = method === "DTF" ? `${p.w}\" x ${p.h}\"` : `${p.colors} color${p.colors > 1 ? "s" : ""}`;
      return `<tr><td style=\"padding:6px;border-bottom:1px solid #eee\">${p.label}</td><td style=\"padding:6px;border-bottom:1px solid #eee\">${dim}</td></tr>`;
    })
    .join("");

  return `<!DOCTYPE html>
  <html><head><meta charset='utf-8'/>
  <title>Quote - ${job.customer || "Customer"}</title>
  <style>
    body{font-family:ui-sans-serif,system-ui,Segoe UI,Roboto,Helvetica,Arial,sans-serif;background:#0f172a;color:#0b1220;margin:0}
    .wrap{max-width:960px;margin:40px auto;background:white;border-radius:16px;overflow:hidden;box-shadow:0 10px 30px rgba(0,0,0,.15)}
    .hero{background:linear-gradient(135deg,#0ea5e9,#8b5cf6);color:white;padding:24px 28px}
    h1{margin:0 0 6px;font-size:24px}
    .sub{opacity:.9}
    .section{padding:22px 28px}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}
    table{width:100%;border-collapse:collapse;font-size:14px}
    .pill{display:inline-block;padding:2px 8px;border-radius:999px;background:#eef2ff;color:#3730a3;font-weight:600;font-size:12px}
    .totals{font-size:16px}
  </style></head>
  <body>
    <div class='wrap'>
      <div class='hero'>
        <h1>ABLTY – Quote</h1>
        <div class='sub'>Generated ${date}</div>
      </div>
      <div class='section grid'>
        <div>
          <h3>Customer</h3>
          <div><strong>${job.customer || ""}</strong></div>
          <div>${job.email || ""}</div>
          <div>${job.phone || ""}</div>
          <div>Due: ${job.dueDate || "TBD"}</div>
        </div>
        <div>
          <h3>Job</h3>
          <div><span class='pill'>${method}</span></div>
          <div>${job.name || "Custom Apparel"}</div>
          <div>${garment.brand} ${garment.style} – ${garment.name}</div>
          <div>Color: ${garment.color} • SKU: ${garment.sku}</div>
        </div>
      </div>

      <div class='section grid'>
        <div>
          <h3>Sizes</h3>
          <table>${sizeRows}</table>
        </div>
        <div>
          <h3>Placements</h3>
          <table>${placeRows}</table>
        </div>
      </div>

      <div class='section'>
        <h3>Pricing</h3>
        <table>
          <tr><td style='padding:6px'>Garment Cost</td><td style='padding:6px;text-align:right'>${currency(pricing.garmentCost)}</td></tr>
          <tr><td style='padding:6px'>Decoration (variable)</td><td style='padding:6px;text-align:right'>${currency(pricing.decorationVariable)}</td></tr>
          ${pricing.setupFees>0?`<tr><td style='padding:6px'>Setup Fees</td><td style='padding:6px;text-align:right'>${currency(pricing.setupFees)}</td></tr>`:""}
          ${pricing.addedFees>0?`<tr><td style='padding:6px'>Additional Fees</td><td style='padding:6px;text-align:right'>${currency(pricing.addedFees)}</td></tr>`:""}
          <tr><td style='padding:6px;font-weight:700'>Estimated Cost</td><td style='padding:6px;text-align:right;font-weight:700'>${currency(pricing.totalCost)}</td></tr>
        </table>
      </div>

      <div class='section'>
        <h3>Total</h3>
        <table class='totals'>
          <tr><td style='padding:6px'>Subtotal (at ${Math.round(DEFAULTS.margin*100)}% margin)</td><td style='padding:6px;text-align:right'>${currency(totals.subtotal)}</td></tr>
          ${DEFAULTS.taxRate>0?`<tr><td style='padding:6px'>Sales Tax (${(DEFAULTS.taxRate*100).toFixed(2)}%)</td><td style='padding:6px;text-align:right'>${currency(totals.tax)}</td></tr>`:""}
          <tr><td style='padding:6px;font-weight:800'>Grand Total</td><td style='padding:6px;text-align:right;font-weight:800'>${currency(totals.grand)}</td></tr>
          <tr><td style='padding:6px'>Per Piece</td><td style='padding:6px;text-align:right'>${currency(totals.perPiece)}</td></tr>
        </table>
      </div>

      <div class='section'>
        <h3>Notes</h3>
        <div>${(notes||"").replace(/</g, "&lt;")}</div>
        <div style='margin-top:14px;font-size:12px;color:#64748b'>
          Valid for 14 days. Pricing assumes standard production timelines and stock availability. Subject to change upon final art approval.
        </div>
      </div>
    </div>
    <script>window.print()</script>
  </body></html>`;
}

// ------------------ Lightweight Self Tests ------------------
function runSelfTests() {
  const tests = [];
  const add = (name, got, expect) => {
    const pass = Object.is(got, expect);
    tests.push({ name, pass, expect, got });
  };

  // currency
  add("currency formats number", currency(12), "$12.00");

  // screen rate table
  add("screen rate @ qty 10", getScreenPerColorRate(10), 2.5);
  add("screen rate @ qty 24", getScreenPerColorRate(24), 1.6);
  add("screen rate @ qty 300", getScreenPerColorRate(300), 0.9);

  // DTF calc sanity: 10x12 in area @ waste 1.08 => 0.9 ft² effective; * $6 = $5.40 per piece
  const dtfPerPiece = (() => {
    const sqft = (10 * 12) / 144;
    const effective = Math.max(
      sqft * DEFAULTS.dtf.wasteFactor,
      DEFAULTS.dtf.minChargePerPlacement / DEFAULTS.dtf.pricePerSqFt
    );
    return effective * DEFAULTS.dtf.pricePerSqFt;
  })();
  add("DTF per-piece for 10x12", Number(dtfPerPiece.toFixed(2)), 5.4);

  // Garment cost calc tests
  const sizesA = { XS: 0, S: 0, M: 1, L: 0, XL: 0, "2XL": 1, "3XL": 0, "4XL": 0 };
  const garmentA = { baseWholesale: 5, priceBySize: undefined };
  // Expected: M=5, 2XL=5+2 upcharge => 7; total=12
  add("Garment cost w/ upcharges", computeGarmentCost(sizesA, garmentA), 12);

  const garmentB = { baseWholesale: 5, priceBySize: { M: 5, "2XL": 8 } };
  // Expected: use size prices directly -> 5 + 8 = 13 (no upcharge)
  add("Garment cost w/ priceBySize override", computeGarmentCost(sizesA, garmentB), 13);

  // --- NEW presence tests ---
  add("SAMPLE_CATALOG present", Array.isArray(SAMPLE_CATALOG) && SAMPLE_CATALOG.length > 0, true);
  add("PLACEMENTS present", Array.isArray(PLACEMENTS) && PLACEMENTS.length > 0, true);

  return tests;
}

// ------------------ Main Component ------------------
export default function QuoteBuilderApp() {
  // Theme accent hue (just for fun)
  const [hue, setHue] = useState(260);

  // Job Details
  const [job, setJob] = useState({ customer: "", email: "", phone: "", name: "", dueDate: "" });

  // Method: DTF or Screen
  const [method, setMethod] = useState("DTF");

  // Garment selection
  const [catalog, setCatalog] = useState(SAMPLE_CATALOG);
  const [query, setQuery] = useState("");
  const [garment, setGarment] = useState({
    brand: SAMPLE_CATALOG[0].brand,
    style: SAMPLE_CATALOG[0].style,
    name: SAMPLE_CATALOG[0].name,
    color: SAMPLE_CATALOG[0].colors[0].color,
    sku: SAMPLE_CATALOG[0].colors[0].sku,
    baseWholesale: SAMPLE_CATALOG[0].baseWholesale,
    priceBySize: undefined,
  });

  // Sizes
  const [sizes, setSizes] = useState(() => {
    const base = {};
    ALL_SIZES.forEach((s) => (base[s] = s === "M" ? 12 : 0));
    return base;
  });

  // Fees & Margin
  const [addedFees, setAddedFees] = useState(0);
  the const [rushPct, setRushPct] = useState(0);
  const [margin, setMargin] = useState(DEFAULTS.margin);

  // Placements
  const [placements, setPlacements] = useState(
    PLACEMENTS.map((p, i) => ({ ...p, enabled: i < 1, w: p.w, h: p.h, colors: 1, underbase: false }))
  );

  // S&S API (Basic Auth: username = account #, password = API key)
  // In production, call S&S from your server to avoid CORS & exposing keys
  const [ssAccount, setSsAccount] = useState("");
  const [ssApiKey, setSsApiKey] = useState("");
  const [ssStatus, setSsStatus] = useState("");
  const [ssPriceField, setSsPriceField] = useState("price");

  // Derived
  const totalQty = useMemo(() => Object.values(sizes).reduce((a, b) => a + toNum(b, 0), 0), [sizes]);

  const filteredCatalog = useMemo(() => {
    if (!query) return catalog;
    const q = query.toLowerCase();
    return catalog.filter(
      (c) =>
        c.brand.toLowerCase().includes(q) ||
        c.style.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.colors.some((col) => col.color.toLowerCase().includes(q))
    );
  }, [query, catalog]);

  const garmentCost = useMemo(() => computeGarmentCost(sizes, garment), [sizes, garment]);

  // Decoration calcs
  const dtfVariable = useMemo(() => {
    if (method !== "DTF") return 0;
    const areaCostPerPiece = placements
      .filter((p) => p.enabled)
      .reduce((acc, p) => {
        const sqft = (toNum(p.w, 0) * toNum(p.h, 0)) / 144;
        const effective = Math.max(
          sqft * DEFAULTS.dtf.wasteFactor,
          DEFAULTS.dtf.minChargePerPlacement / DEFAULTS.dtf.pricePerSqFt
        );
        return acc + effective * DEFAULTS.dtf.pricePerSqFt;
      }, 0);
    return areaCostPerPiece * totalQty;
  }, [placements, method, totalQty]);

  const screenCalc = useMemo(() => {
    if (method !== "Screen") return { variable: 0, setup: 0 };
    const colorsByLoc = placements.filter((p) => p.enabled).map((p) => p.colors + (p.underbase ? 1 : 0));
    const totalColors = colorsByLoc.reduce((a, b) => a + b, 0);
    const ratePerColor = getScreenPerColorRate(totalQty);
    const variable = totalQty * ratePerColor * totalColors;
    const setup = DEFAULTS.screen.setupPerColorPerLocation * colorsByLoc.reduce((a, b) => a + b, 0);
    return { variable, setup };
  }, [placements, totalQty, method]);

  const decorationVariable = method === "DTF" ? dtfVariable : screenCalc.variable;
  const setupFees = method === "DTF" ? 0 : screenCalc.setup;

  const baseCost = garmentCost + decorationVariable + setupFees + toNum(addedFees, 0);
  const rushFee = useMemo(() => (toNum(rushPct, 0) > 0 ? baseCost * toNum(rushPct, 0) : 0), [baseCost, rushPct]);
  const totalCost = baseCost + rushFee;

  const subtotal = totalCost / (1 - clamp(margin, 0, 0.95));
  const tax = DEFAULTS.taxRate > 0 ? subtotal * DEFAULTS.taxRate : 0;
  const grand = subtotal + tax;
  const perPiece = totalQty > 0 ? grand / totalQty : 0;
  const profit = subtotal - totalCost;

  // Notes
  const [notes, setNotes] = useState("Net 7. Includes 1 mockup proof and standard turnaround. Rush available.");

  // Persist state
  useEffect(() => {
    const saved = localStorage.getItem("ablty_quote_builder_state");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setHue(parsed.hue ?? 260);
        setJob(parsed.job ?? { customer: "", email: "", phone: "", name: "", dueDate: "" });
        setMethod(parsed.method ?? "DTF");
        setGarment(parsed.garment ?? garment);
        setSizes(parsed.sizes ?? sizes);
        setAddedFees(parsed.addedFees ?? 0);
        setRushPct(parsed.rushPct ?? 0);
        setMargin(parsed.margin ?? DEFAULTS.margin);
        setPlacements(parsed.placements ?? placements);
        setNotes(parsed.notes ?? notes);
      } catch {}
    }
    // eslint-disable-next-line
  }, []);

  useEffect(() => {
    const state = { hue, job, method, garment, sizes, addedFees, rushPct, margin, placements, notes };
    localStorage.setItem("ablty_quote_builder_state", JSON.stringify(state));
  }, [hue, job, method, garment, sizes, addedFees, rushPct, margin, placements, notes]);

  const handleGenerateQuote = () => {
    const html = renderQuoteHTML({
      job,
      garment,
      sizes,
      placements,
      method,
      pricing: { garmentCost, decorationVariable, setupFees, addedFees: toNum(addedFees, 0) + rushFee, totalCost },
      notes,
      totals: { subtotal, tax, grand, perPiece },
    });
    const w = window.open("", "_blank");
    if (w) {
      w.document.write(html);
      w.document.close();
    }
  };

  const handleEmail = () => {
    const subject = encodeURIComponent(`Quote: ${job.name || "Custom Apparel"} – ${method}`);
    const body = encodeURIComponent(
      `Hi ${job.customer || "there"},\n\n` +
        `Here is your estimate from ABLTY.\n\n` +
        `Garment: ${garment.brand} ${garment.style} – ${garment.name} (${garment.color}) [${garment.sku}]\n` +
        `Method: ${method}\n` +
        `Quantity: ${totalQty}\n` +
        `Per Piece: ${currency(perPiece)}\n` +
        `Grand Total: ${currency(grand)}\n\n` +
        `Notes: ${notes}\n\n` +
        `If everything looks good, reply to approve and we'll send an invoice.\n\n` +
        `— ABLTY`
    );
    window.location.href = `mailto:${encodeURIComponent(job.email || "")}?subject=${subject}&body=${body}`;
  };

  const tryFetchSS = async () => {
    if (!ssAccount || !ssApiKey) {
      setSsStatus("Enter your S&S Account # and API Key.");
      return;
    }
    setSsStatus("Attempting fetch… (note: browser calls may be blocked by CORS)");
    try {
      const url = "https://api.ssactivewear.com/v2/products?keyword=tee";
      const basic = btoa(`${ssAccount}:${ssApiKey}`);
      const res = await fetch(url, { headers: { Authorization: `Basic ${basic}`, Accept: "application/json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const mapped = mapSSProducts(data, ssPriceField);
      setCatalog((prev) => mergeUniqueCatalog(prev, mapped)); // APPEND
      setSsStatus(`Fetched ${mapped.length} product(s) and appended to catalog. Using price field "${ssPriceField}".`);
    } catch (e) {
      setSsStatus(`Fetch failed (likely CORS). In production, call the S&S API from your server and return JSON to the browser. Error: ${e.message}`);
    }
  };

  // Self-tests (shown optionally)
  const selfTests = useMemo(() => runSelfTests(), []);
  const [showTests, setShowTests] = useState(false);

  // ------------------ UI Components ------------------
  const Header = () => (
    <div
      className="sticky top-0 z-30 backdrop-blur supports-[backdrop-filter]:bg-white/70 bg-white/90 border-b border-slate-200"
      style={{ background: `linear-gradient(135deg, hsl(${hue} 90% 95%/.85), white)` }}
    >
      <div className="max-w-7xl mx-auto px-4 py-3 flex items-center gap-3">
        <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-sky-400 to-violet-500 shadow-inner" />
        <div className="font-semibold text-slate-900 text-lg">ABLTY Quote Builder</div>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <label className="hidden sm:block">Accent</label>
          <input type="range" min={180} max={330} value={hue} onChange={(e) => setHue(Number(e.target.value))} />
          <button className="px-3 py-1.5 rounded-xl bg-slate-900 text-white hover:bg-slate-800" onClick={handleGenerateQuote}>Generate Quote</button>
          <button className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200" onClick={handleEmail}>Email</button>
        </div>
      </div>
    </div>
  );

  const Panel = ({ title, children, actions }) => (
    <div className="rounded-2xl bg-white shadow-sm ring-1 ring-black/5 overflow-hidden">
      <div className="px-4 py-3 font-semibold text-slate-900 flex items-center justify-between" style={{ background: `linear-gradient(135deg, hsl(${hue} 80% 97%), #fff)` }}>
        <div>{title}</div>
        <div className="flex gap-2">{actions}</div>
      </div>
      <div className="p-4">{children}</div>
    </div>
  );

  const Stat = ({ label, value, big }) => (
    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
      <div className="text-slate-500 text-xs">{label}</div>
      <div className={`font-semibold ${big ? "text-2xl" : "text-lg"}`}>{value}</div>
    </div>
  );

  return (
    <div className="min-h-screen" style={{ background: `linear-gradient(180deg, hsl(${hue} 90% 98%), #fff)` }}>
      <Header />

      <div className="max-w-7xl mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* LEFT: Config Panels */}
        <div className="lg:col-span-2 space-y-6">
          {/* Job Details */}
          <Panel title="Customer & Job Details">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input className="input" placeholder="Customer name" value={job.customer} onChange={(e) => setJob({ ...job, customer: e.target.value })} />
              <input className="input" placeholder="Customer email" value={job.email} onChange={(e) => setJob({ ...job, email: e.target.value })} />
              <input className="input" placeholder="Customer phone" value={job.phone} onChange={(e) => setJob({ ...job, phone: e.target.value })} />
              <input className="input" placeholder="Job name (e.g., Team Tees)" value={job.name} onChange={(e) => setJob({ ...job, name: e.target.value })} />
              <input className="input" placeholder="Due date" type="date" value={job.dueDate} onChange={(e) => setJob({ ...job, dueDate: e.target.value })} />
              <div className="flex items-center gap-3">
                <label className="text-sm font-medium">Method:</label>
                <select className="select" value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option>DTF</option>
                  <option>Screen</option>
                </select>
              </div>
            </div>
          </Panel>

          {/* Garment */}
          <Panel
            title="Garment Selection (Sample + S&S Appended)"
            actions={
              <div className="flex items-center gap-2">
                <input className="input !w-36" placeholder="S&S Account #" value={ssAccount} onChange={(e) => setSsAccount(e.target.value)} />
                <input className="input !w-40" type="password" placeholder="S&S API Key" value={ssApiKey} onChange={(e) => setSsApiKey(e.target.value)} />
                <input className="input !w-44" placeholder="Price field (e.g., price, salePrice)" value={ssPriceField} onChange={(e) => setSsPriceField(e.target.value.trim())} />
                <button className="btn" onClick={tryFetchSS}>Try Fetch</button>
              </div>
            }
          >
            <div className="text-xs text-slate-500 mb-2">Search, click to select a style, then choose a color. If S&S size prices exist, they override manual upcharges automatically.</div>
            <input className="input mb-3" placeholder="Search catalog…" value={query} onChange={(e) => setQuery(e.target.value)} />
            {ssStatus && <div className="mb-3 text-[13px] text-slate-600">{ssStatus}</div>}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {filteredCatalog.map((item, idx) => (
                <div
                  key={idx}
                  className={`p-3 rounded-xl border ${garment.style === item.style ? "border-slate-900" : "border-slate-200"} hover:border-slate-400 cursor-pointer`}
                  onClick={() => {
                    setGarment({
                      brand: item.brand,
                      style: item.style,
                      name: item.name,
                      color: item.colors[0].color,
                      sku: item.colors[0].sku,
                      baseWholesale: item.baseWholesale,
                      priceBySize: item.priceBySize,
                    });
                  }}
                >
                  <div className="font-semibold">{item.brand} {item.style}</div>
                  <div className="text-sm text-slate-600">{item.name}</div>
                  <div className="text-sm mt-2">Base wholesale: <span className="font-semibold">{currency(item.baseWholesale)}</span>{item.priceBySize ? <span className="ml-1 text-[11px] text-slate-500">(size-specific available)</span> : null}</div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {item.colors.map((c, i) => (
                      <button
                        key={i}
                        className={`px-2 py-1 rounded-lg text-sm border ${garment.sku === c.sku ? "border-slate-900" : "border-slate-200"}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setGarment((g) => ({ ...g, color: c.color, sku: c.sku }));
                        }}
                      >
                        {c.color}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="label">Brand / Style</label>
                <div className="text-sm font-medium">{garment.brand} {garment.style}</div>
                <div className="text-xs text-slate-600">{garment.name}</div>
              </div>
              <div>
                <label className="label">Color</label>
                <input className="input" value={garment.color} onChange={(e) => setGarment({ ...garment, color: e.target.value })} />
              </div>
              <div>
                <label className="label">SKU</label>
                <input className="input" value={garment.sku} onChange={(e) => setGarment({ ...garment, sku: e.target.value })} />
              </div>
              <div>
                <label className="label">Base Wholesale</label>
                <input type="number" min="0" step="0.01" className="input" value={garment.baseWholesale} onChange={(e) => setGarment({ ...garment, baseWholesale: toNum(e.target.value, garment.baseWholesale) })} />
                {garment?.priceBySize && <div className="text-[11px] text-slate-500 mt-1">Using S&S size prices when available (overrides upcharges).</div>}
              </div>
            </div>
          </Panel>

          {/* Sizes */}
          <Panel title="Size Breakdown">
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
              {ALL_SIZES.map((s) => (
                <div key={s} className="p-2 rounded-lg border border-slate-200 bg-slate-50">
                  <div className="text-xs text-slate-500">{s}</div>
                  <input
                    type="number"
                    min="0"
                    className="input !mt-1 !px-2"
                    value={sizes[s]}
                    onChange={(e) => setSizes({ ...sizes, [s]: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                  />
                  {(!garment?.priceBySize || garment?.priceBySize?.[s] == null) && DEFAULTS.sizeUpcharges[s] && (
                    <div className="text-[11px] text-slate-500 mt-1">+{currency(DEFAULTS.sizeUpcharges[s])}</div>
                  )}
                  {garment?.priceBySize?.[s] != null && (
                    <div className="text-[11px] text-slate-500 mt-1">S&S: {currency(garment.priceBySize[s])}</div>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-3 text-sm">Total Qty: <span className="font-semibold">{totalQty}</span></div>
          </Panel>

          {/* Placements */}
          <Panel title="Placements & Decoration Details">
            <div className="flex items-center gap-3 mb-3">
              <div className="text-sm">Method:</div>
              <div className="flex gap-2">
                {["DTF", "Screen"].map((m) => (
                  <button key={m} className={`px-3 py-1.5 rounded-xl border ${method === m ? "bg-slate-900 text-white border-slate-900" : "border-slate-200"}`} onClick={() => setMethod(m)}>
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {placements.map((p, idx) => (
                <div key={p.key} className={`p-3 rounded-xl border ${p.enabled ? "border-slate-900" : "border-slate-200"} bg-white`}>
                  <div className="flex items-center justify-between">
                    <label className="font-medium">{p.label}</label>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={p.enabled} onChange={(e) => { const next = [...placements]; next[idx] = { ...p, enabled: e.target.checked }; setPlacements(next); }} />
                      Enable
                    </label>
                  </div>

                  {method === "DTF" ? (
                    <div className="grid grid-cols-2 gap-2 mt-2">
                      <div>
                        <label className="label">Width (in)</label>
                        <input type="number" step="0.1" min="0" className="input" value={p.w} onChange={(e) => { const next = [...placements]; next[idx] = { ...p, w: toNum(e.target.value, p.w) }; setPlacements(next); }} />
                      </div>
                      <div>
                        <label className="label">Height (in)</label>
                        <input type="number" step="0.1" min="0" className="input" value={p.h} onChange={(e) => { const next = [...placements]; next[idx] = { ...p, h: toNum(e.target.value, p.h) }; setPlacements(next); }} />
                      </div>
                      <div className="col-span-2 text-xs text-slate-500">Priced by square footage. Waste factor and minimum per-placement apply.</div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-2 mt-2">
                      <div>
                        <label className="label">Ink Colors</label>
                        <input type="number" min="1" className="input" value={p.colors} onChange={(e) => { const next = [...placements]; next[idx] = { ...p, colors: Math.max(1, Math.floor(Number(e.target.value) || 1)) }; setPlacements(next); }} />
                      </div>
                      <div className="col-span-2 flex items-center gap-2 mt-6">
                        <input type="checkbox" checked={p.underbase} onChange={(e) => { const next = [...placements]; next[idx] = { ...p, underbase: e.target.checked }; setPlacements(next); }} />
                        <span className="text-sm">Underbase (dark garment adds +1 color)</span>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Panel>

          {/* Fees & Margin */}
          <Panel title="Fees, Rush & Margin">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="label">Added Fees ($)</label>
                <input type="number" min="0" step="0.01" className="input" value={addedFees} onChange={(e) => setAddedFees(toNum(e.target.value, 0))} />
              </div>
              <div>
                <label className="label">Rush (%)</label>
                <input type="number" min="0" max="1" step="0.01" className="input" value={rushPct} onChange={(e) => setRushPct(clamp(Number(e.target.value) || 0, 0, 1))} />
                <div className="text-[11px] text-slate-500 mt-1">Enter as decimal (e.g., 0.15 = 15%)</div>
              </div>
              <div>
                <label className="label">Desired Margin</label>
                <input type="number" min="0" max="0.95" step="0.01" className="input" value={margin} onChange={(e) => setMargin(clamp(Number(e.target.value) || 0, 0, 0.95))} />
                <div className="text-[11px] text-slate-500 mt-1">Price = Cost / (1 - Margin)</div>
              </div>
            </div>
            <div className="mt-3">
              <label className="label">Notes (shown on quote)</label>
              <textarea className="input min-h-[88px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </Panel>
        </div>

        {/* RIGHT: Summary */}
        <div className="space-y-6">
          <div className="rounded-2xl p-4 ring-1 ring-black/5 bg-white sticky top-20">
            <div className="text-sm font-semibold text-slate-900">Live Summary</div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Stat label="Qty" value={totalQty} />
              <Stat label="Method" value={method} />
              <Stat label="Garment Cost" value={currency(garmentCost)} />
              <Stat label="Decoration Var." value={currency(decorationVariable)} />
              {setupFees > 0 && <Stat label="Setup Fees" value={currency(setupFees)} />}
              {rushFee > 0 && <Stat label="Rush Fee" value={currency(rushFee)} />}
              {addedFees > 0 && <Stat label="Added Fees" value={currency(addedFees)} />}
              <Stat label="Total Cost" value={currency(totalCost)} />
              <Stat label={`Subtotal @ ${Math.round(margin * 100)}%`} value={currency(subtotal)} />
              {DEFAULTS.taxRate > 0 && <Stat label={`Tax ${(DEFAULTS.taxRate * 100).toFixed(2)}%`} value={currency(tax)} />}
              <Stat big label="Grand Total" value={currency(grand)} />
              <Stat label="Per Piece" value={currency(perPiece)} />
              <Stat label="Est. Profit" value={currency(profit)} />
            </div>
            <div className="mt-4 flex gap-2">
              <button className="btn" onClick={handleGenerateQuote}>Generate Quote</button>
              <button className="btn !bg-white !text-slate-900 !border !border-slate-200" onClick={handleEmail}>Email</button>
            </div>
          </div>

          {/* Self-test panel */}
          <Panel
            title="Developer Self-Tests"
            actions={<button className="btn !bg-white !text-slate-900 !border !border-slate-200" onClick={() => setShowTests((s) => !s)}>{showTests ? "Hide" : "Show"}</button>}
          >
            {showTests ? (
              <ul className="text-sm text-slate-700 space-y-1 list-disc list-inside">
                {selfTests.map((t, i) => (
                  <li key={i} className={t.pass ? "" : "text-red-600"}>
                    {t.pass ? "✔" : "✖"} {t.name} — expected <code>{String(t.expect)}</code>, got <code>{String(t.got)}</code>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="text-sm text-slate-600">Checks currency, table tiers, DTF math, size-price overrides, and catalog/placement presence.</div>
            )}
          </Panel>

          <Panel title="Quick Tips">
            <ul className="list-disc list-inside text-sm text-slate-600 space-y-1">
              <li>DTF: enter width/height in inches per placement; priced by ft² with a small minimum.</li>
              <li>Screen: set ink colors per placement; toggle underbase for dark garments.</li>
              <li>If S&S provides size-level prices, those override manual size upcharges automatically.</li>
              <li>Use the S&S API from a server in production (avoid exposing creds/CORS).</li>
            </ul>
          </Panel>
        </div>
      </div>

      {/* Inline styles (Tailwind utilities + minimal custom) */}
      <style>{`
        .input{ @apply w-full px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/10; }
        .select{ @apply w-full px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/10; }
        .label{ @apply block text-xs font-medium text-slate-600 mb-1; }
        .btn{ @apply inline-flex items-center justify-center px-3 py-2 rounded-xl bg-slate-900 text-white hover:bg-slate-800 active:scale-[.99]; }
      `}</style>
    </div>
  );
}
