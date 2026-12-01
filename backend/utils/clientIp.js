// Which client a rate limit counts against.
//
// Behind Railway's proxy, req.ip is not the visitor: it is one of a handful
// of proxy addresses, and they rotate from request to request. Keying the
// login limit on it put the whole school on a few shared counters, so one
// person's wrong passwords could lock everybody else out, while a single
// guesser was spread across several counters and barely slowed down.
//
// Railway's edge sets X-Real-IP to the client's own address ("X-Real-IP for
// identifying client's remote IP", docs.railway.com, Public Networking >
// Specs and limits). We read it only where the app is known to sit behind a
// proxy (the same condition that sets 'trust proxy' in app.js). A client
// talking to the server directly could otherwise put anything in that header
// and give itself a fresh counter on every request.
const { ipKeyGenerator } = require('express-rate-limit');

function clientIp(req) {
  const behindProxy = Boolean(req.app.get('trust proxy'));
  const realIp = behindProxy ? req.get('x-real-ip') : null;
  return (realIp && realIp.trim()) || req.ip;
}

// The rate-limit key. ipKeyGenerator groups an IPv6 address by its /56
// network, as express-rate-limit recommends, since one IPv6 user can hold
// many addresses.
function rateLimitKey(req) {
  return ipKeyGenerator(clientIp(req));
}

module.exports = { clientIp, rateLimitKey };
