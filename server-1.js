/**
 * Vietcap IQ Backend — full server.js (v10)
 * - Static server for /public
 * - CAFEF Insider API (multi-symbol, theo nhóm ngành)
 * - MarketOverview (Vietstock) với cache token/cookie ra file vietstock_cache.json
 * - Auto refresh token/cookie nếu JSON invalid
 * - Vietcap short-financial /api/price/:symbol
 * - Alias /api/market
 * - Health endpoints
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
  "Nước": ["BWE","TDM","DNW","VCW"]
};

// ===============================
// ========== CAFEF ==============
// ===============================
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

app.get("/api/cafef/insider/groups", (req, res) => res.json({ groups: GROUPS }));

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

// ===============================
// ====== VIETSTOCK (Market) =====
// ===============================
let vietstockSession = { token: null, cookie: null, time: 0 };

function loadCache() {
  if (fs.existsSync(CACHE_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(CACHE_FILE, "utf-8"));
      if (data?.token && data?.cookie && Date.now() - (data.time || 0) < 3600000) {
        vietstockSession = data;
        console.log("📂 Cache loaded OK");
      } else console.log("⚠️ Cache expired or invalid");
    } catch (e) {
      console.warn("⚠️ Cache read failed:", e.message);
    }
  } else console.log("ℹ️ No cache file found");
}

function saveCache(session) {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(session, null, 2));
    console.log("💾 Cache saved");
  } catch (e) {
    console.warn("⚠️ Cache save fail:", e.message);
  }
}

async function refreshVietstockSession(waitMs = 5000) {
  console.log("♻️ Refresh Vietstock token via Chromium...");
  const browser = await puppeteer.launch({
    headless: false,
    args: ["--no-sandbox", "--disable-setuid-sandbox"]
  });
  const page = await browser.newPage();
  await page.goto("https://finance.vietstock.vn/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await new Promise(r => setTimeout(r, waitMs));

  const token = await page.$eval('input[name="__RequestVerificationToken"]', el => el.value);
  const cookies = await page.cookies();
  const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join("; ");

  vietstockSession = { token, cookie: cookieHeader, time: Date.now() };
  saveCache(vietstockSession);
  await browser.close();
  console.log("✅ Token:", token.slice(0, 25), "...");
  return vietstockSession;
}

async function getVietstockSession(force = false) {
  const expired = Date.now() - (vietstockSession.time || 0) > 3600000;
  if (!force && vietstockSession.token && vietstockSession.cookie && !expired) {
    console.log("🟢 Using cached Vietstock session");
    return vietstockSession;
  }
  return refreshVietstockSession(5000);
}

async function debugFetch(label, url, options) {
  console.log(`\n====== 🌐 ${label} ======`);
  console.log("➡️ URL:", url);
  const resp = await fetch(url, options);
  const text = await resp.text();
  console.log("⬅️ Status:", resp.status);
  console.log("⬅️ Preview:", text.slice(0, 200));
  return { status: resp.status, text };
}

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
      console.warn("⚠️ Invalid HTML — refreshing session");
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

// ===============================
// ====== VIETCAP SHORT FIN ======
// ===============================
app.get("/api/price/:symbol", async (req, res) => {
  try {
    const symbol = req.params.symbol?.toUpperCase();
    const len = Number(req.query.lengthReport || 12);
    if (!symbol) return res.status(400).json({ error: "Missing symbol" });

    const url = `https://iq.vietcap.com.vn/api/iq-insight-service/v1/company/${symbol}/short-financial?lengthReport=${len}`;
    const headers = { "accept": "application/json, text/plain, */*", "user-agent": "Mozilla/5.0" };
    const r = await fetch(url, { headers });
    const t = await r.text();
    if (t.startsWith("<")) return res.status(502).json({ error: "Invalid HTML", raw: t.slice(0, 150) });
    res.json(JSON.parse(t));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Proxy Vietcap financial
app.get("/api/financial/:symbol", async (req, res) => {
  try {
    const { symbol } = req.params;
    const len = req.query.lengthReport || 12;
    const url = `https://iq.vietcap.com.vn/api/iq-insight-service/v1/company/${symbol}/financial?lengthReport=${len}`;
    const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } });
    const t = await r.text();
    if (t.startsWith("<")) return res.status(502).json({ error: "HTML", raw: t.slice(0, 150) });
    res.json(JSON.parse(t));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Proxy Vietcap ratio
app.get("/api/ratio/:symbol", async (req, res) => {
  try {
    const { symbol } = req.params;
    const len = req.query.lengthReport || 12;
    const url = `https://iq.vietcap.com.vn/api/iq-insight-service/v1/company/${symbol}/daily-ratio?lengthReport=${len}`;
    const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } });
    const t = await r.text();
    if (t.startsWith("<")) return res.status(502).json({ error: "HTML", raw: t.slice(0, 150) });
    res.json(JSON.parse(t));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ===============================
// ========== HEALTH =============
// ===============================
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    time: new Date().toISOString(),
    vietstockTokenCached: !!vietstockSession.token,
    vietstockCacheAgeMs: vietstockSession.time ? (Date.now() - vietstockSession.time) : null
  });
});

// ===============================
// ============ START ============
// ===============================
loadCache();
app.listen(PORT, () => console.log(`✅ Server running at http://localhost:${PORT}`));
