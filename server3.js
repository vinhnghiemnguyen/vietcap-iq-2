// getTokenAndSave.js
import { writeFile } from 'fs/promises';
import { resolve } from 'path';

// --- Configuration ---
const TARGET_URL = 'https://finance.vietstock.vn/';
const BROWSERLESS_API_KEY = '2TPMIeVbgdyURile4d5798d1d08c8b7b97a9f71a8d2799c82';
const BROWSERLESS_FUNCTION_ENDPOINT = `https://production-sfo.browserless.io/function?token=${BROWSERLESS_API_KEY}`;
const OUTPUT_FILE = resolve(process.cwd(), 'vietstock_cache.json'); // Saves in current folder
// ---

async function fetchTokenAndSave() {
  const functionCode = `export default async function ({ page }) {
    const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    await page.goto('${TARGET_URL}', { waitUntil: 'networkidle2', timeout: 90000 });
    await delay(20000); // Wait 20s for JS to load

    const tokenInput = await page.$('input[name="__RequestVerificationToken"]');
    const token = tokenInput ? await (await tokenInput.getProperty('value')).jsonValue() : null;

    const cookies = await page.cookies();
    const cookieString = cookies.map(c => \`\${c.name}=\${c.value}\`).join('; ');

    let htmlPreview = '';
    if (!token) {
      htmlPreview = await page.evaluate(() => document.documentElement.outerHTML.substring(0, 500));
    }

    return { data: { token, cookies: cookieString, htmlPreview }, type: 'application/json' };
  };`;

  try {
    console.log('Fetching via Browserless /function API...');
    const res = await fetch(BROWSERLESS_FUNCTION_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/javascript' },
      body: functionCode,
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`HTTP ${res.status}: ${err}`);
    }

    const result = await res.json();
    const { token, cookies, htmlPreview } = result.data;

    // --- Build Cache Object ---
    const cacheData = {
      token: token || null,
      cookie: cookies || '',
      time: Date.now() // Current timestamp in milliseconds
    };

    // --- Save to vietstock_cache.json ---
    await writeFile(OUTPUT_FILE, JSON.stringify(cacheData, null, 2), 'utf-8');
    console.log(`\nSaved to ${OUTPUT_FILE}`);

    // --- Console Output ---
    if (!token) {
      console.warn('Token not found in DOM.');
      if (htmlPreview) console.warn('HTML Preview:', htmlPreview);
    } else {
      console.log('Token found:', token);
    }

    if (cookies) {
      console.log('Cookies captured (saved to file)');
    } else {
      console.log('No cookies found.');
    }

    console.log('\n--- SUMMARY ---');
    console.log('Token :', cacheData.token ? 'Found' : 'Not found');
    console.log('Cookies:', cacheData.cookie ? 'Saved' : 'None');
    console.log('Time  :', new Date(cacheData.time).toISOString());

    return cacheData;

  } catch (err) {
    console.error('Error:', err.message);
    process.exit(1);
  }
}

// --- Run ---
fetchTokenAndSave();