// One-time Spotify sign-in. Run it on a computer with a browser, then move
// spotify.json to the Pi. Spotify asks for this again every 180 days.
const crypto = require('crypto');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
const { getJson } = require('./lib/http');
const { receiveCode } = require('./lib/sign-in');
const { createSpotify, save, basicAuth, SCOPES, TOKEN_URL } = require('./lib/spotify');

const FILE = path.join(__dirname, 'spotify.json');
const PORT = 8898;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`; // Spotify does not accept "localhost"

async function main() {
  const client = { client_id: process.env.SPOTIFY_CLIENT_ID, client_secret: process.env.SPOTIFY_CLIENT_SECRET };
  if (!client.client_id || !client.client_secret) {
    throw new Error(`Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in .env first.
Create an app at https://developer.spotify.com/dashboard with the Web API and this redirect URI:
  ${REDIRECT}`);
  }
  const state = crypto.randomBytes(16).toString('hex');
  const { code } = await receiveCode({
    host: '127.0.0.1',
    port: PORT,
    redirect: () => REDIRECT,
    state,
    buildUrl: () => `https://accounts.spotify.com/authorize?${new URLSearchParams({
      client_id: client.client_id, response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES.join(' '), state,
    })}`,
  });
  const token = await getJson(TOKEN_URL, {
    method: 'POST',
    headers: { Authorization: basicAuth(client) },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT }),
  });
  if (!token.refresh_token) throw new Error('Spotify did not return a refresh token');
  save(FILE, { ...client, refresh_token: token.refresh_token });
  console.log('Saved spotify.json');

  const spotify = createSpotify(FILE);
  const now = await spotify.getState();
  console.log(now ? `Now playing: ${now.title} - ${now.artist} on ${now.device}` : 'Connected. Nothing is playing right now.');
}

main().catch((error) => {
  console.error('Setup failed:', error.message);
  process.exitCode = 1;
});
