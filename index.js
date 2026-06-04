const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { createObjectCsvWriter } = require('csv-writer');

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
    console.log('馃攧 Trying NSE session API...');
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

    symbols = data.map(item => item.symbol);
    console.log(`鉁� NSE API: fetched ${symbols.length} symbols`);

  } catch (err) {
    console.warn(`鈿狅笍  NSE API failed (${err.message}). Falling back to NSE archives...`);
  }

  // --- Attempt 2: NSE public archives CSV (IP-unrestricted) ---
  if (!symbols) {
    try {
      console.log('馃攧 Trying NSE archives CSV...');
      const resp = await axios.get(archiveUrl, {
        headers: { 'User-Agent': browserHeaders['User-Agent'] },
        timeout: 15000,
        responseType: 'text',
      });

      // fo_mktlots.csv format:
      //   First row: headers (SYMBOL, ...)
      //   Data rows: symbol name in column 1
      //   Skip non-data rows (totals, blank, separators)
      const lines = resp.data.split('\n');
      const header = lines[0];
      const symbolCol = header.split(',').findIndex(h =>
        h.trim().toUpperCase() === 'SYMBOL'
      );

      if (symbolCol === -1) throw new Error('SYMBOL column not found in CSV');

      const seen = new Set();
      symbols = [];
      for (const line of lines.slice(1)) {
        const cols = line.split(',');
        const sym = cols[symbolCol]?.trim();
        if (sym && sym.length > 0 && sym !== 'Symbol' && !seen.has(sym)) {
          // Skip index/summary rows
          if (/^[A-Z0-9&-]+$/.test(sym)) {
            seen.add(sym);
            symbols.push(sym);
          }
        }
      }

      if (symbols.length === 0) throw new Error('No symbols parsed from CSV');
      console.log(`鉁� Archives CSV: fetched ${symbols.length} symbols`);

    } catch (err) {
      console.error(`鉂� Archives CSV also failed: ${err.message}`);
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
  console.log(`鉁� CSV saved: ${csvFileName}`);

  // TXT for TradingView
  const tvSymbols = sorted.map(sym => `NSE:${sym}`);
  fs.writeFileSync(txtFileName, tvSymbols.join('\n'));
  console.log(`鉁� TradingView list saved: ${txtFileName}`);

  // GitHub Actions outputs
  const githubOutputPath = process.env.GITHUB_OUTPUT;
  if (githubOutputPath) {
    fs.appendFileSync(githubOutputPath, `csv_file=${csvFileName}\n`);
    fs.appendFileSync(githubOutputPath, `txt_file=${txtFileName}\n`);
  }
}

fetchSymbols();

