/**
 * Vietcap IQ Backend — FULL v14 (FINAL ROUTE FIX)
 * - CAFEF Insider: /api/cafef/insider + /api/cafef/:ticker
 * - Vietstock: /api/market, /api/vietstock/overview
 * - Vietcap Dashboard: /api/financial, /api/price, /api/ratio
 * - Health + Cache + Auto-refresh
 */

import express from "express";
import fs from "fs";
import path from "path";
import puppeteer from "puppeteer";
import { fileURLToPath } from "url";

const app = express();
const PORT = process.env.PORT || 8080;

// ---------------- Path helpers ----------------
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, "public");
const CACHE_FILE = path.join(__dirname, "vietstock_cache.json");

// ---------------- Middlewares ----------------
app.use(express.static(PUBLIC_DIR));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ---------------- Sector groups ----------------
const GROUPS = {
  "VN30": ["HPG","FPT","VIC","VND","SSI","MSN","MWG","PNJ","GAS","VCB","VNM","TCB","VPB","BID","CTG"],
  "Ngân hàng": ["VCB","BID","CTG","TCB","VPB","MBB","ACB","LPB","STB","HDB","SHB","VIB"],
  "BĐS dân dụng": ["VHM","NVL","KDH","DXG","NLG","PDR"],
  "Thép": ["HPG","HSG","NKG","TLH","SMC"],
  "Chứng khoán": ["SSI","VND","VCI","HCM","MBS","SHS","FTS"],
  "Bán lẻ": ["MWG","FRT","DGW","PET"],
  "Thực phẩm": ["MCH","MSN","VNM","QNS","SBT"],
  "Dầu khí": ["PLX","PVD","PVS","BSR","OIL"],
  "Tiện ích": ["POW","REE","NT2","PC1","GAS"],
  "Nước": ["BWE","TDM","DNW","VCW"],
  "VN100": [
    "ACB", "BCM", "BID", "BMP", "BSI", "BVH", "CII", "CMG", "CTG", "CTD", 
    "DBC", "DCM", "DGC", "DPM", "DIG", "DXG", "EIB", "FPT", "GAS", "GMD", 
    "HAG", "HDB", "HDC", "HDG", "HPG", "HSG", "HT1", "KBC", "KDC", "KDH", 
    "MBB", "MSN", "MWG", "NLG", "NKG", "NT2", "PAN", "PDR", "PHR", "PNJ", 
    "POW", "SHB", "SSI", "STB", "TCB", "VCB", "VCG", "VGC", "VHM", "VIB", 
    "VIC", "VIX", "VJC", "VND", "VNM", "VPB"
  ]
};

// ---------------- CAFEF Insider (Group + Single) ----------------
const CAFEF_URL = (sym, size = 10, page = 1) =>
  `https://cafef.vn/du-lieu/Ajax/PageNew/DataHistory/GDCoDong.ashx?Symbol=${encodeURIComponent(sym)}&StartDate=&EndDate=&PageIndex=${page}&PageSize=${size}`;

async function fetchCafefInsiderForSymbol(symbol, size = 10) {
  const url = CAFEF_URL(symbol, size, 1);
  const r = await fetch(url, {
    headers: {
      "Accept": "*/*",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      "Referer": "https://cafef.vn/"
    }
  });
  const text = await r.text();
  if (text.trim().startsWith("<")) throw new Error("CAFEF trả về HTML — bị chặn");
  const json = JSON.parse(text);
  if (!json?.Success || !json?.Data?.Data) return { symbol, total: 0, items: [] };
  return { symbol, total: json.Data.TotalCount ?? json.Data.Data.length, items: json.Data.Data.slice(0, size) };
}

// API: Lấy theo nhóm
app.get("/api/cafef/insider", async (req, res) => {
  try {
    const { group, symbols, size } = req.query;
    const pageSize = Math.min(Number(size) || 10, 50);
    let symbolList = [];

    if (group && GROUPS[group]) symbolList = GROUPS[group];
    else if (symbols) symbolList = String(symbols).split(",").map(s => s.trim().toUpperCase());
    else return res.status(400).json({ error: "Thiếu group hoặc symbols" });

    const results = await Promise.all(
      symbolList.map(sym =>
        fetchCafefInsiderForSymbol(sym, pageSize).catch(err => ({
          symbol: sym, total: 0, items: [], error: err.message
        }))
      )
    );

    const grouped = {};
    for (const r of results) grouped[r.symbol] = { symbol: r.symbol, total: r.total, items: r.items };
    res.json({ data: grouped });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Lấy từng mã (cho insider.html cũ)
app.get("/api/cafef/:ticker", async (req, res) => {
  try {
    const { ticker } = req.params;
    const size = Math.min(Number(req.query.pageSize) || 10, 50);
    const result = await fetchCafefInsiderForSymbol(ticker, size);
    res.json({ Data: { Data: result.items } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/cafef/insider/groups", (req, res) => res.json({ groups: GROUPS }));

// ---------------- Vietstock Market Overview (TRƯỚC /api/:type/:code) ----------------
let vietstockSession = { token: null, cookie: null, time: 0 };

function loadCache() {
  if (fs.existsSync(CACHE_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(CACHE_FILE, "utf-8"));
      if (data?.token && data?.cookie && Date.now() - (data.time || 0) < 3600000) {
        vietstockSession = data;
        console.log("Cache loaded OK");
      } else console.log("Cache expired or invalid");
    } catch (e) {
      console.warn("Cache read failed:", e.message);
    }
  } else console.log("No cache file found");
}

function saveCache(session) {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(session, null, 2));
    console.log("Cache saved");
  } catch (e) {
    console.warn("Cache save fail:", e.message);
  }
}

async function refreshVietstockSession(waitMs = 5000) {
  console.log("Refresh Vietstock token via Chromium...");
      const browser = await puppeteer.launch({
    headless: false,
    args: ["--no-sandbox", "--disable-setuid-sandbox"]
  });
  /*
  const BROWSERLESS_API_KEY = '2TPMIeVbgdyURile4d5798d1d08c8b7b97a9f71a8d2799c82'; // Lấy từ Browserless.io
  const browser = await puppeteer.connect({
    browserWSEndpoint: `wss://chrome.browserless.io?token=${BROWSERLESS_API_KEY}`
  });
  */
  
   
  const page = await browser.newPage();
  await page.goto("https://finance.vietstock.vn/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise(r => setTimeout(r, waitMs));

  const token = await page.$eval('input[name="__RequestVerificationToken"]', el => el.value);
  const cookies = await page.cookies();
  const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join("; ");

  vietstockSession = { token, cookie: cookieHeader, time: Date.now() };
  saveCache(vietstockSession);
  await browser.close();
  console.log("Token:", token.slice(0, 25), "...");
  return vietstockSession;
}

async function getVietstockSession(force = false) {
  const expired = Date.now() - (vietstockSession.time || 0) > 3600000;
  if (!force && vietstockSession.token && vietstockSession.cookie && !expired) {
    console.log("Using cached Vietstock session");
    return vietstockSession;
  }
  return refreshVietstockSession(5000);
}

async function debugFetch(label, url, options) {
  console.log(`\n====== ${label} ======`);
  console.log("URL:", url);
  const resp = await fetch(url, options);
  const text = await resp.text();
  console.log("Status:", resp.status);
  console.log("Preview:", text.slice(0, 200));
  return { status: resp.status, text };
}

// Vietstock Routes (PHẢI TRƯỚC /api/:type/:code)
app.get("/api/vietstock/overview", async (req, res) => {
  const url = "https://finance.vietstock.vn/Data/GeneralMarket_GetEODMarketIndexVnForChart";
  const duration = req.query.duration || "1Y";
  const params = new URLSearchParams({
    indexType: "1",
    indexId: "1",
    duration,
    __RequestVerificationToken: vietstockSession.token || ""
  });

  const callVietstock = async (session) => {
    const headers = {
      Accept: "application/json, text/javascript, */*; q=0.01",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Origin: "https://finance.vietstock.vn",
      Referer: "https://finance.vietstock.vn/",
      Cookie: session.cookie
    };
    return debugFetch("MARKET CALL", url, { method: "POST", headers, body: params });
  };

  try {
    let session = await getVietstockSession(false);
    let { text, status } = await callVietstock(session);
    if (text.includes("<!DOCTYPE") || status >= 400) {
      console.warn("Invalid HTML — refreshing session");
      session = await getVietstockSession(true);
      ({ text, status } = await callVietstock(session));
    }
    try {
      const json = JSON.parse(text);
      res.json(json);
    } catch {
      res.status(502).json({ error: "Invalid JSON", raw: text.slice(0, 500) });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ===============================================
// === THÊM API MỚI CHO DỮ LIỆU TRONG NGÀY (1D) ===
// ===============================================
app.get("/api/vietstock/intraday", async (req, res) => {
  const url = "https://finance.vietstock.vn/Data/GeneralMarket_GetTickerMarketIndexVnForChart";
  
  const params = new URLSearchParams({
    indexType: "1",
    indexId: "1",
    __RequestVerificationToken: vietstockSession.token || "" // <--- DÙNG CHUNG (từ session global)
  });

  const callVietstock = async (session) => {
    const headers = {
      Accept: "application/json, text/javascript, */*; q=0.01",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Origin: "https://finance.vietstock.vn",
      Referer: "https://finance.vietstock.vn/", 
      Cookie: session.cookie // <--- DÙNG CHUNG (từ session global)
    };
    return debugFetch("INTRADAY CALL", url, { method: "POST", headers, body: params });
  };

  try {
    // <--- DÙNG CHUNG LOGIC: Lấy session đã cache
    let session = await getVietstockSession(false);
    let { text, status } = await callVietstock(session);
    
    // <--- DÙNG CHUNG LOGIC: Kiểm tra lỗi và làm mới nếu cần
    if (text.includes("<!DOCTYPE") || status >= 400) {
      console.warn("Invalid HTML (Intraday) — refreshing session");
      // <--- DÙNG CHUNG LOGIC: Buộc làm mới session
      session = await getVietstockSession(true);
      // <--- DÙNG CHUNG LOGIC: Thử gọi lại
      ({ text, status } = await callVietstock(session));
    }
    
    try {
      const json = JSON.parse(text);
      res.json(json); 
    } catch {
      res.status(502).json({ error: "Invalid JSON (Intraday)", raw: text.slice(0, 500) });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


app.get("/api/market", (req, res) =>
  res.redirect(`/api/vietstock/overview?${new URLSearchParams(req.query)}`)
);

app.post("/api/vietstock/refresh", async (req, res) => {
  try {
    await refreshVietstockSession(5000);
    res.json({ ok: true, tokenPrefix: vietstockSession.token?.slice(0, 16) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ---------------- VIETCAP DASHBOARD APIs (SAU vietstock) ----------------
const VIETCAP_HEADERS = {
  Accept: "application/json",
  Referer: "https://iq.vietcap.com.vn/",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Node.js)"
};

app.get("/api/:type/:code", async (req, res) => {
  const { type, code } = req.params;
  if (!["financial", "price", "ratio"].includes(type)) {
    return res.status(400).json({ error: "Invalid type. Use: financial, price, ratio" });
  }

  const length = req.query.lengthReport || 10;
  let url = "";

  if (type === "financial") {
    url = `https://iq.vietcap.com.vn/api/iq-insight-service/v1/company/${code}/short-financial?lengthReport=${length}`;
  } else if (type === "price") {
    url = `https://iq.vietcap.com.vn/api/iq-insight-service/v1/company/${code}/price-chart?lengthReport=${length}&toCurrent=true`;
  } else if (type === "ratio") {
    url = `https://iq.vietcap.com.vn/api/iq-insight-service/v1/company-ratio-daily/${code}?lengthReport=1000`;
  }

  try {
    const r = await fetch(url, { headers: VIETCAP_HEADERS });
    const t = await r.text();
    if (t.startsWith("<")) return res.status(502).json({ error: "HTML blocked", raw: t.slice(0, 150) });
    res.json(JSON.parse(t));
  } catch (err) {
    console.error(`API error [${type}/${code}]:`, err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------------- Health ----------------
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    time: new Date().toISOString(),
    vietstockTokenCached: !!vietstockSession.token,
    vietstockCacheAgeMs: vietstockSession.time ? (Date.now() - vietstockSession.time) : null
  });
});

// ---------------- Start ----------------
loadCache();
app.listen(PORT, () => {
  console.log(`Server v14 (FINAL) running at http://localhost:${PORT}`);
  console.log(`Dashboard: http://localhost:${PORT}`);
  console.log(`Market:    http://localhost:${PORT}/market.html`);
  console.log(`Insider:   http://localhost:${PORT}/insider.html`);
});