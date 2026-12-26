// Loaded into the app under test with `node --import`. Every website name resolves to a public
// address and plain http lands on a local server, so real website checks run without the internet.
// Nothing in src/ knows about this file.
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

const port = Number(process.env.FAKE_WEB_PORT);
const { request } = http;
// The local server may answer /__dns for a host with x-dns: the error its name lookup should give.
dns.resolve4 = (host) =>
  new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/__dns', headers: { host } }, (res) => {
      res.resume();
      if (res.headers['x-dns']) reject(Object.assign(new Error(res.headers['x-dns']), { code: res.headers['x-dns'] }));
      else resolve(['93.184.216.34']);
    }).on('error', reject).end();
  });
http.request = (url, options, done) => {
  if (!(url instanceof URL)) return request(url, options, done);
  const rest = { ...options, lookup: undefined };
  return request({ ...rest, host: '127.0.0.1', port, path: url.pathname + url.search, headers: { ...rest.headers, host: url.host } }, done);
};
// Nothing answers https here, so the app falls back to http as it does for a real site without it.
// With FAKE_HTTPS they do, on the same local server.
https.request = (url, options, done) => {
  if (process.env.FAKE_HTTPS && url instanceof URL) return http.request(url, options, done);
  return request({ ...options, lookup: undefined, host: '127.0.0.1', port: 1 }, done);
};
syncBuiltinESMExports();
