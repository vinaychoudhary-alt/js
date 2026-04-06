const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
const DATA_FILE = path.join(__dirname, 'data.json');

function readData() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return { team: [], gaps: [] }; }
}
function writeData(data) {
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2)); } catch(e) { console.error('Write error:', e); }
}
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => { try { resolve(JSON.parse(body)); } catch { resolve({}); } });
    req.on('error', reject);
  });
}
function setCORS(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

http.createServer(async (req, res) => {
  setCORS(res);
  if (req.method === 'OPTIONS') { res.writeHead(200); res.end(); return; }

  // Health check
  if (req.method === 'GET' && req.url === '/api/status') {
    const ok = ANTHROPIC_API_KEY.length > 10;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok, keyConfigured: ok, message: ok ? 'API key configured' : 'ANTHROPIC_API_KEY env var missing — set it in Render Environment settings.' }));
    return;
  }

  // GET /api/data
  if (req.method === 'GET' && req.url === '/api/data') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(readData()));
    return;
  }

  // POST /api/data
  if (req.method === 'POST' && req.url === '/api/data') {
    const body = await parseBody(req);
    writeData({ ...readData(), ...body });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // POST /api/claude — Anthropic proxy
  if (req.method === 'POST' && req.url === '/api/claude') {
    if (!ANTHROPIC_API_KEY) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'ANTHROPIC_API_KEY not set. Add it as an Environment Variable in Render dashboard → Environment tab.' }));
      return;
    }
    let rawBody = '';
    req.on('data', chunk => rawBody += chunk);
    req.on('end', () => {
      let parsed;
      try { parsed = JSON.parse(rawBody); } catch {
        res.writeHead(400); res.end(JSON.stringify({ error: 'Invalid JSON' })); return;
      }
      parsed.model = parsed.model || 'claude-sonnet-4-20250514';
      parsed.max_tokens = Math.min(parsed.max_tokens || 2000, 4096);
      const bodyStr = JSON.stringify(parsed);
      const options = {
        hostname: 'api.anthropic.com',
        path: '/v1/messages',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
          'Content-Length': Buffer.byteLength(bodyStr)
        }
      };
      const proxyReq = https.request(options, proxyRes => {
        let data = '';
        proxyRes.on('data', chunk => data += chunk);
        proxyRes.on('end', () => {
          if (proxyRes.statusCode !== 200) console.error(`Anthropic ${proxyRes.statusCode}:`, data.slice(0, 200));
          res.writeHead(proxyRes.statusCode, { 'Content-Type': 'application/json' });
          res.end(data);
        });
      });
      proxyReq.on('error', err => {
        console.error('Proxy error:', err.message);
        res.writeHead(502); res.end(JSON.stringify({ error: err.message }));
      });
      proxyReq.write(bodyStr);
      proxyReq.end();
    });
    return;
  }

  // Static: network.js
  if (req.url === '/network.js') {
    fs.readFile(path.join(__dirname, 'network.js'), (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      res.end(data);
    });
    return;
  }

  // Catch-all: index.html
  fs.readFile(path.join(__dirname, 'index.html'), (err, data) => {
    if (err) { res.writeHead(500); res.end('Error loading app'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(data);
  });

}).listen(PORT, () => {
  console.log(`Joveo Supply Gap Agent → port ${PORT}`);
  console.log(`API key: ${ANTHROPIC_API_KEY ? 'SET (' + ANTHROPIC_API_KEY.slice(0,8) + '...)' : 'NOT SET — add ANTHROPIC_API_KEY in Render env vars!'}`);
});
