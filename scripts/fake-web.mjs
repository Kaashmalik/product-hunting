// Loaded into the app under test with `node --import`. Every website name resolves to a public
// address and plain http lands on a local server, so real website checks run without the internet.
// Nothing in src/ knows about this file.
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

const port = Number(process.env.FAKE_WEB_PORT);
const { request } = http;
dns.resolve4 = async () => ['93.184.216.34'];
http.request = (url, options, done) => {
  if (!(url instanceof URL)) return request(url, options, done);
  const rest = { ...options, lookup: undefined };
  return request({ ...rest, host: '127.0.0.1', port, path: url.pathname + url.search, headers: { ...rest.headers, host: url.host } }, done);
};
// Nothing answers https here, so the app falls back to http as it does for a real site without it.
https.request = (_url, options, done) => request({ ...options, lookup: undefined, host: '127.0.0.1', port: 1 }, done);
syncBuiltinESMExports();
