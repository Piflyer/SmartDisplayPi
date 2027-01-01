// One-time Google sign-in. Run it on a computer with a browser, then copy
// token.json to the Pi. Use --force to sign in again.
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
const { getJson } = require('./lib/http');
const { createGoogle, CALENDAR_SCOPE, HEALTH_SCOPES, TOKEN_URL } = require('./lib/google');

const TOKEN_PATH = path.join(__dirname, 'token.json');
const CREDENTIALS_PATH = path.resolve(__dirname, process.env.GOOGLE_APPLICATION_CREDENTIALS || 'client_secret.json');
const SCOPES = [CALENDAR_SCOPE, ...(process.env.GOOGLE_HEALTH_ENABLED === 'true' ? HEALTH_SCOPES : [])];

function hasUsableToken() {
  if (process.argv.includes('--force') || !fs.existsSync(TOKEN_PATH)) return false;
  // Tokens from before scopes were recorded only ever had the calendar scope.
  const granted = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8')).scopes || [CALENDAR_SCOPE];
  return SCOPES.every((scope) => granted.includes(scope));
}

function openBrowser(url) {
  const command = { darwin: 'open', win32: 'explorer' }[process.platform] || 'xdg-open';
  spawn(command, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

// Waits for Google to redirect back to this machine with the code.
function receiveCode({ redirect, port, buildUrl, state }) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      if (url.searchParams.get('state') !== state) return res.writeHead(404).end();
      const code = url.searchParams.get('code');
      res.setHeader('Connection', 'close');
      res.end(code ? 'Signed in. You can close this tab.' : 'Sign-in was not completed.');
      server.close();
      if (code) resolve({ code, redirectUri: redirect(server.port) });
      else reject(new Error(`Google returned: ${url.searchParams.get('error')}`));
    });
    server.on('error', reject);
    server.listen(port, 'localhost', () => {
      server.port = server.address().port;
      const url = buildUrl(redirect(server.port));
      console.log(`Open this address if your browser does not:\n\n${url}\n`);
      openBrowser(url);
    });
  });
}

async function signIn() {
  const file = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8'));
  const key = file.installed || file.web;
  if (!key) throw new Error('The credentials file is not an OAuth client (no "installed" or "web" section)');

  // Desktop clients accept any local port; web clients need an exact match.
  let port = 0;
  let redirect = (actualPort) => `http://localhost:${actualPort}`;
  if (file.web) {
    const uri = (key.redirect_uris || []).find((u) => u.startsWith('http://localhost:'));
    if (!uri) throw new Error('Add http://localhost:3456/oauth2callback as an authorized redirect URI, then download the JSON again');
    port = Number(new URL(uri).port);
    redirect = () => uri;
  }

  const state = crypto.randomBytes(16).toString('hex');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const buildUrl = (redirectUri) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: key.client_id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  })}`;

  const { code, redirectUri } = await receiveCode({ redirect, port, buildUrl, state });
  const token = await getJson(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: key.client_id,
      client_secret: key.client_secret,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    }),
  });
  if (!token.refresh_token) throw new Error('Google did not return a refresh token');
  fs.writeFileSync(TOKEN_PATH, JSON.stringify({
    type: 'authorized_user',
    client_id: key.client_id,
    client_secret: key.client_secret,
    refresh_token: token.refresh_token,
    scopes: token.scope.split(' '),
  }), { mode: 0o600 });
  console.log('Saved token.json');
}

async function main() {
  if (!hasUsableToken()) await signIn();
  const google = createGoogle(TOKEN_PATH);
  const events = await google.calendar();
  console.log(events.length ? 'Your next 7 days:' : 'Calendar works; nothing in the next 7 days.');
  for (const e of events.slice(0, 10)) console.log(`  ${e.start.dateTime || e.start.date} - ${e.summary}`);
  if (process.env.GOOGLE_HEALTH_ENABLED === 'true') console.log('Health:', await google.health());
}

main().catch((error) => {
  console.error('Setup failed:', error.message);
  process.exitCode = 1;
});
