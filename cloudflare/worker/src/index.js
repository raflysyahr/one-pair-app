const encoder = new TextEncoder()
const OAUTH_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const JWT_GRANT = 'urn:ietf:params:oauth:grant-type:jwt-bearer'

let tokenCache = {value: '', expiresAt: 0}
let signingKeyCache = {fingerprint: '', key: null}

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers}
  })

const base64Url = bytes => {
  const data = typeof bytes === 'string' ? encoder.encode(bytes) : bytes
  let binary = ''
  for (let i = 0; i < data.length; i++) binary += String.fromCharCode(data[i])
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

const bytesToBase64 = bytes => {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

const toHex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')

const isCleanId = value =>
  typeof value === 'string' &&
  value.length >= 1 &&
  value.length <= 128 &&
  !/[\u0000-\u001f\u007f]/.test(value)

const decodePairSecret = value => {
  if (typeof value !== 'string' || value.length > 128 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error('invalid_request')
  }
  let binary
  try {
    binary = atob(value)
  } catch {
    throw new Error('invalid_request')
  }
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0))
  if (bytes.length !== 32 || bytesToBase64(bytes) !== value) throw new Error('invalid_request')
  return bytes
}

const deriveTopic = async (pairSecret, recipientDevice) => {
  const key = await crypto.subtle.importKey('raw', pairSecret, 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: encoder.encode('onepair/v1'),
    info: encoder.encode(`fcm-topic:${recipientDevice}`)
  }, key, 256)
  return `onepair_${toHex(new Uint8Array(bits))}`
}

const getSigningKey = async serviceAccount => {
  const fingerprint = serviceAccount.private_key
  if (signingKeyCache.key && signingKeyCache.fingerprint === fingerprint) return signingKeyCache.key
  const pem = fingerprint
    .replace('-----BEGIN PRIVATE KEY-----', '')
    .replace('-----END PRIVATE KEY-----', '')
    .replace(/\s/g, '')
  const der = Uint8Array.from(atob(pem), char => char.charCodeAt(0))
  const key = await crypto.subtle.importKey(
    'pkcs8',
    der,
    {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'},
    false,
    ['sign']
  )
  signingKeyCache = {fingerprint, key}
  return key
}

const getAccessToken = async serviceAccount => {
  if (tokenCache.value && tokenCache.expiresAt > Date.now() + 60_000) return tokenCache.value
  if (!serviceAccount.client_email || !serviceAccount.private_key || !serviceAccount.token_uri) {
    throw new Error('firebase_configuration')
  }

  const now = Math.floor(Date.now() / 1000)
  const header = base64Url(JSON.stringify({alg: 'RS256', typ: 'JWT'}))
  const claims = base64Url(JSON.stringify({
    iss: serviceAccount.client_email,
    scope: OAUTH_SCOPE,
    aud: serviceAccount.token_uri,
    iat: now,
    exp: now + 3600
  }))
  const unsigned = `${header}.${claims}`
  const key = await getSigningKey(serviceAccount)
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(unsigned))
  const assertion = `${unsigned}.${base64Url(new Uint8Array(signature))}`

  const response = await fetch(serviceAccount.token_uri, {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({grant_type: JWT_GRANT, assertion})
  })
  if (!response.ok) throw new Error('oauth_exchange_failed')
  const result = await response.json()
  if (typeof result.access_token !== 'string' || !result.access_token) throw new Error('oauth_exchange_failed')
  tokenCache = {
    value: result.access_token,
    expiresAt: Date.now() + Math.max(60, Number(result.expires_in) || 3600) * 1000
  }
  return tokenCache.value
}

const getCorsHeaders = (request, env) => {
  const origin = request.headers.get('Origin')
  const allowed = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean)
  if (origin && !allowed.includes(origin)) return null
  const headers = {
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  }
  if (origin) headers['Access-Control-Allow-Origin'] = origin
  return headers
}

const sendCall = async (request, env) => {
  const raw = await request.text()
  if (encoder.encode(raw).length > 8192) return json({ok: false, error: 'invalid_request'}, 413)
  let body
  try {
    body = JSON.parse(raw)
  } catch {
    return json({ok: false, error: 'invalid_request'}, 400)
  }

  const allowedKeys = ['pairId', 'callId', 'type', 'pairSecret', 'recipientDevice', 'callerName', 'video']
  const hasOptionalType = body && typeof body === 'object' && !Array.isArray(body) &&
    Object.prototype.hasOwnProperty.call(body, 'type')
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== (hasOptionalType ? allowedKeys.length : allowedKeys.length - 1) ||
      Object.keys(body).some(key => !allowedKeys.includes(key)) ||
      !isCleanId(body.pairId) ||
      !isCleanId(body.callId) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(body.callId) ||
      (hasOptionalType && !['call', 'cancel'].includes(body.type)) ||
      !isCleanId(body.recipientDevice) ||
      typeof body.callerName !== 'string' || body.callerName.length > 80 ||
      typeof body.video !== 'boolean') {
    return json({ok: false, error: 'invalid_request'}, 400)
  }

  let pairSecret
  try {
    pairSecret = decodePairSecret(body.pairSecret)
  } catch {
    return json({ok: false, error: 'invalid_request'}, 400)
  }

  const callerName = body.callerName.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 80) || 'Your pair'
  try {
    const topic = await deriveTopic(pairSecret, body.recipientDevice)
    const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON || '{}')
    const projectId = env.FIREBASE_PROJECT_ID || serviceAccount.project_id
    if (!projectId) return json({ok: false, error: 'firebase_configuration'}, 500)
    const accessToken = await getAccessToken(serviceAccount)
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        message: {
          topic,
          data: {
            type: body.type || 'call',
            pairId: body.pairId,
            callId: body.callId,
            callerName,
            video: String(body.video),
            sentAt: String(Date.now())
          },
          android: {priority: 'HIGH', ttl: '30s'}
        }
      })
    })
    if (!response.ok) {
      // Do not return Google response bodies or credential-related details to the caller.
      return json({ok: false, error: 'fcm_send_failed'}, 502)
    }
    return json({ok: true})
  } catch {
    return json({ok: false, error: 'push_unavailable'}, 502)
  }
}

export default {
  async fetch(request, env) {
    const cors = getCorsHeaders(request, env)
    if (!cors) return json({ok: false, error: 'origin_not_allowed'}, 403)
    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors})

    const url = new URL(request.url)
    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ok: true, service: 'onepair-fcm'}, 200, cors)
    }
    if (request.method !== 'POST' || url.pathname !== '/call') {
      return json({ok: false, error: 'not_found'}, 404, cors)
    }

    const result = await sendCall(request, env)
    const headers = new Headers(result.headers)
    for (const [key, value] of Object.entries(cors)) headers.set(key, value)
    return new Response(result.body, {status: result.status, headers})
  }
}
