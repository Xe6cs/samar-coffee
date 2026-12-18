'use strict';

function encodePath(value) {
  return String(value).split('/').map(encodeURIComponent).join('/');
}

function decodePath(value) {
  try { return decodeURIComponent(value); }
  catch { return null; }
}

function normalizeSignedUploadTarget(rawUrl, baseUrl, opts = {}) {
  let base;
  try { base = new URL(String(baseUrl)); }
  catch { return { ok:false, reason:'invalid_base_url' }; }

  let target;
  try { target = new URL(String(rawUrl), base.href.replace(/\/?$/, '/') + 'storage/v1/'); }
  catch { return { ok:false, reason:'invalid_url' }; }

  // Userinfo in a capability URL is always suspicious, even when the origin matches.
  if (target.username || target.password) return { ok:false, reason:'userinfo_not_allowed' };

  const allowInsecureLoopback = !!opts.allowInsecureLoopback;
  const isLoopback = target.hostname === '127.0.0.1' || target.hostname === 'localhost';
  if (target.protocol !== 'https:' && !(allowInsecureLoopback && target.protocol === 'http:' && isLoopback)) {
    return { ok:false, reason:'insecure_protocol' };
  }
  if (target.origin !== base.origin) return { ok:false, reason:'origin_mismatch' };
  if (decodePath(target.pathname) === null || decodePath(target.search) === null) {
    return { ok:false, reason:'malformed_encoding' };
  }

  if (target.pathname.startsWith('/object/')) target.pathname = '/storage/v1' + target.pathname;

  const bucket = opts.bucket ? String(opts.bucket) : null;
  const key = opts.key ? String(opts.key) : null;
  if (bucket) {
    const prefix = '/storage/v1/object/upload/sign/' + encodeURIComponent(bucket) + '/';
    if (!target.pathname.startsWith(prefix)) return { ok:false, reason:'bucket_or_path_mismatch' };
    if (key) {
      const gotKey = decodePath(target.pathname.slice(prefix.length));
      if (gotKey !== key) return { ok:false, reason:'key_mismatch', gotKey };
    }
  } else if (!target.pathname.startsWith('/storage/v1/object/upload/sign/')) {
    return { ok:false, reason:'path_mismatch' };
  }

  const tokens = target.searchParams.getAll('token');
  if (tokens.length !== 1) return { ok:false, reason: tokens.length ? 'duplicate_token' : 'missing_token' };
  const token = tokens[0].trim();
  if (!token) return { ok:false, reason:'empty_token' };

  return {
    ok:true,
    url:target.href,
    tokenPresent:true,
    origin:target.origin,
    pathname:target.pathname,
    key: key || null,
    bucket: bucket || null
  };
}

module.exports = { encodePath, normalizeSignedUploadTarget };
