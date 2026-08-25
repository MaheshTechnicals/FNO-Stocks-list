const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { createObjectCsvWriter } = require('csv-writer');

const KNOWN_INDICES = new Set([
  'NIFTY',
  'BANKNIFTY',
  'FINNIFTY',
  'MIDCPNIFTY',
  'NIFTYNXT50',
  'NIFTYFPI',
  'NIFTYIT',
  'BANKEX',
  'SENSEX',
]);

function sanitizeSymbol(rawSymbol) {
  if (!rawSymbol) return null;
  const sym = rawSymbol.trim().toUpperCase();
  if (!sym || sym === 'SYMBOL') return null;

  // Filter out known index symbols
  if (KNOWN_INDICES.has(sym)) return null;

  // Replace '-' and '&' with '_' for TradingView compatibility (e.g., BAJAJ-AUTO -> BAJAJ_AUTO, M&M -> M_M)
  const cleaned = sym.replace(/[-&]/g, '_');

  if (KNOWN_INDICES.has(cleaned)) return null;
  if (!/^[A-Z0-9_]+$/.test(cleaned)) return null;

  return cleaned;
}

async function fetchSymbols() {
  const baseUrl = 'https://www.nseindia.com';
  const pageUrl = `${baseUrl}/products-services/equity-derivatives-list-underlyings-information`;
  const apiUrl = `${baseUrl}/api/equity-stockIndices?index=SECURITIES%20IN%20F%26O`;

  // Fallback: NSE public archives (no cookie/IP restriction)
  const archiveUrl = 'https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv';

  const browserHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
                  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-IN,en-US;q=0.9,en;q=0.8',
    'Accept-Encoding': 'gzip, deflate, br',
    'Connection': 'keep-alive',
    'Referer': baseUrl,
  };

  let symbols = null;

  // --- Attempt 1: NSE session-cookie API ---
  try {
    console.log('🔍 Trying NSE session API...');
    const pageResp = await axios.get(pageUrl, { headers: browserHeaders, timeout: 15000 });
    const cookies = pageResp.headers['set-cookie']?.map(c => c.split(';')[0]).join('; ');

    if (!cookies) throw new Error('No session cookies returned');

    const apiResp = await axios.get(apiUrl, {
      headers: {
        ...browserHeaders,
        'Accept': 'application/json,text/plain,*/*',
        'Cookie': cookies,
      },
      timeout: 15000,
    });

    const data = apiResp.data?.data;
    if (!data || data.length === 0) throw new Error('Empty data from API');

    const seen = new Set();
    const parsedSymbols = [];
    for (const item of data) {
      const clean = sanitizeSymbol(item.symbol);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        parsedSymbols.push(clean);
      }
    }

    if (parsedSymbols.length === 0) throw new Error('No valid stock symbols parsed from API');
    symbols = parsedSymbols;
    console.log(`✅ NSE API: fetched ${symbols.length} stock symbols`);

  } catch (err) {
    console.warn(`⚠️  NSE API failed (${err.message}). Falling back to NSE archives...`);
  }

  // --- Attempt 2: NSE public archives CSV (IP-unrestricted) ---
  if (!symbols) {
    try {
      console.log('🔍 Trying NSE archives CSV...');
      const resp = await axios.get(archiveUrl, {
        headers: { 'User-Agent': browserHeaders['User-Agent'] },
        timeout: 15000,
        responseType: 'text',
      });

      const lines = resp.data.split('\n');
      let isIndividualSecurities = false;
      const seen = new Set();
      symbols = [];

      for (const line of lines) {
        const trimmedLine = line.trim();
        if (!trimmedLine) continue;

        // Skip index section at top; only parse rows under 'Derivatives on Individual Securities'
        if (trimmedLine.toLowerCase().includes('derivatives on individual securities')) {
          isIndividualSecurities = true;
          continue;
        }

        if (!isIndividualSecurities) continue;

        const cols = trimmedLine.split(',');
        const rawSym = cols[1]?.trim();
        const clean = sanitizeSymbol(rawSym);

        if (clean && !seen.has(clean)) {
          seen.add(clean);
          symbols.push(clean);
        }
      }

      if (symbols.length === 0) throw new Error('No symbols parsed from CSV');
      console.log(`✅ Archives CSV: fetched ${symbols.length} stock symbols`);

    } catch (err) {
      console.error(`❌ Archives CSV also failed: ${err.message}`);
      process.exit(1);
    }
  }

  // --- Write outputs ---
  const sorted = symbols.sort((a, b) => a.localeCompare(b));
  const count = sorted.length;

  const csvFileName = path.join(process.cwd(), `derivatives_symbols(${count}).csv`);
  const txtFileName = path.join(process.cwd(), `tradingview_symbols(${count}).txt`);

  // CSV with Sr. No.
  const csvRecords = sorted.map((sym, i) => ({ SrNo: i + 1, symbol: sym }));
  const csvWriter = createObjectCsvWriter({
    path: csvFileName,
    header: [
      { id: 'SrNo', title: 'Sr. No.' },
      { id: 'symbol', title: 'Symbol' },
    ],
  });
  await csvWriter.writeRecords(csvRecords);
  console.log(`✅ CSV saved: ${csvFileName}`);

  // TXT for TradingView
  const tvSymbols = sorted.map(sym => `NSE:${sym}`);
  fs.writeFileSync(txtFileName, tvSymbols.join('\n'));
  console.log(`✅ TradingView list saved: ${txtFileName}`);

  // GitHub Actions outputs
  const githubOutputPath = process.env.GITHUB_OUTPUT;
  if (githubOutputPath) {
    fs.appendFileSync(githubOutputPath, `csv_file=${csvFileName}\n`);
    fs.appendFileSync(githubOutputPath, `txt_file=${txtFileName}\n`);
  }
}

fetchSymbols().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
