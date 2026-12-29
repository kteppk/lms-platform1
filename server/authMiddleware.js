import { createHmac, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

export const EDITOR_COOKIE = '__Host-lms_level_editor';
const AUDIENCE = 'kteppk-level-editor';
const DOMAIN_EMAIL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@kteppk\.ru$/;
const EXACT_EMAIL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/;
const COOKIE_TTL = 300;

function readCookie(headers, name) {
  const cookies = String(headers.cookie || '').split(';').map(part => part.trim());
  const matches = cookies.filter(part => part.startsWith(name + '='));
  return matches.length === 1 ? matches[0].slice(name.length + 1) : null;
}

function sameHash(actual, expected) {
  if (typeof actual !== 'string' || actual.length !== expected.length) return false;
  const a = Buffer.from(actual), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createAdminAuth({ pool, auth, publicURL, secret, whitelist = '', externalEmail = '' }) {
  const origin = new URL(publicURL);
  const emails = new Set(whitelist.split(/[\s,;]+/).map(email => email.toLowerCase()).filter(Boolean));
  if ([...emails].some(email => !DOMAIN_EMAIL.test(email))) throw new Error('ADMIN_WHITELIST must contain only @kteppk.ru addresses');
  const exception = externalEmail.trim().toLowerCase();
  if (exception && (!EXACT_EMAIL.test(exception) || exception.length > 254 || DOMAIN_EMAIL.test(exception))) {
    throw new Error('ADMIN_EDITOR_EXTERNAL_EMAIL must contain one external email address');
  }
  if (exception) emails.add(exception);
  const baseKey = Buffer.from(secret, 'base64');
  if (emails.size && baseKey.length < 32) throw new Error('Level editor requires a strong LMS signing key');
  const key = createHmac('sha256', baseKey).update('kteppk-level-editor:v1').digest();

  async function authorize(req, { requireToken = true } = {}) {
    if (!emails.size || req.headers.host !== origin.host) return null;
    if (req.headers.origin && req.headers.origin !== origin.origin) return null;
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    if (!isRead && (req.headers.origin !== origin.origin ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin'))) return null;

    let claims;
    if (requireToken) {
      const token = readCookie(req.headers, EDITOR_COOKIE);
      if (!token || token.length > 2048) return null;
      try {
        ({ payload: claims } = await jwtVerify(token, key, {
          algorithms: ['HS256'], issuer: origin.origin, audience: AUDIENCE,
          requiredClaims: ['sub', 'iat', 'exp', 'sid'], maxTokenAge: COOKIE_TTL,
        }));
      } catch { return null; }
    }
    const identity = await auth.streamIdentity(new Request(origin, { headers: { cookie: req.headers.cookie || '' } }));
    if (!identity) return null;
    if (requireToken && (claims.sub !== identity.uid || !sameHash(claims.sid, identity.sessionHash))) return null;
    const { rows: [account] } = await pool.query(
      'select u.email, r.role from app_auth.users u join public.account_roles r on r.user_id=u.id where u.id=$1 and not u.disabled',
      [identity.uid],
    );
    const email = account?.email?.toLowerCase();
    if (account?.role !== 'admin' || !email || !emails.has(email)) return null;
    return { uid: identity.uid, sessionHash: identity.sessionHash, email, role: 'admin' };
  }

  async function sessionCookie(admin) {
    const token = await new SignJWT({ sid: admin.sessionHash })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(admin.uid).setIssuer(origin.origin).setAudience(AUDIENCE)
      .setIssuedAt().setExpirationTime(`${COOKIE_TTL}s`).sign(key);
    return `${EDITOR_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${COOKIE_TTL}`;
  }
  return { authorize, sessionCookie };
}

// Express adapter. Mount before body parsers and any private assets.
export function adminMiddleware(access, options) {
  return async (req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      req.levelEditorAdmin = await access.authorize(req, options);
      if (!req.levelEditorAdmin) return res.status(403).json({ error: 'Forbidden' });
    } catch {
      return res.status(503).json({ error: 'Доступ временно не удалось проверить' });
    }
    return next();
  };
}
