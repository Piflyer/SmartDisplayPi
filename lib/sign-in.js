// Shared by the one-time sign-in scripts: opens the browser and waits for the
// service to redirect back to this computer with a code.
const http = require('http');
const { spawn } = require('child_process');

function openBrowser(url) {
  const command = { darwin: 'open', win32: 'explorer' }[process.platform] || 'xdg-open';
  spawn(command, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

function receiveCode({ host = 'localhost', redirect, port, buildUrl, state }) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      if (url.searchParams.get('state') !== state) return res.writeHead(404).end();
      const code = url.searchParams.get('code');
      res.setHeader('Connection', 'close');
      res.end(code ? 'Signed in. You can close this tab.' : 'Sign-in was not completed.');
      server.close();
      if (code) resolve({ code, redirectUri: redirect(server.port) });
      else reject(new Error(`Sign-in returned: ${url.searchParams.get('error')}`));
    });
    server.on('error', reject);
    server.listen(port, host, () => {
      server.port = server.address().port;
      const url = buildUrl(redirect(server.port));
      console.log(`Open this address if your browser does not:\n\n${url}\n`);
      openBrowser(url);
    });
  });
}

module.exports = { receiveCode };
