const express = require('express');
const axios = require('axios');
const cors = require('cors');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 5000;

// Enable CORS for your React app's origin
app.use(cors({
  origin: process.env.FRONTEND_ORIGIN || 'http://localhost:3000'
}));

app.use(express.json());

// --- Octorate OAuth config ---
const OCTORATE_CLIENT_ID = process.env.OCTORATE_CLIENT_ID || 'public_44fe3844f7844746b61189d3912b0758';
const OCTORATE_CLIENT_SECRET = process.env.OCTORATE_CLIENT_SECRET || 'secret_4e7993d3a1b64b7da52870ed49df3f70ZCPDPDRZDE';
// IMPORTANT: Octorate requires HTTPS redirect URIs. Use an HTTPS public URL (e.g. via ngrok) in development.
const OCTORATE_REDIRECT_URI = process.env.OCTORATE_REDIRECT_URI || `http://localhost:${PORT}/api/octorate/callback`;
const OCTORATE_AUTH_URL = 'https://admin.octorate.com/octobook/identity/oauth.xhtml';
// Octorate token URLs: try versioned first then fallback
const OCTORATE_TOKEN_URLS = [
  'https://api.octorate.com/octobook/rest/2.0/identity/token',
  'https://api.octorate.com/octobook/rest/identity/token'
];
const OCTORATE_REFRESH_URLS = [
  'https://api.octorate.com/octobook/rest/2.0/identity/refresh',
  'https://api.octorate.com/octobook/rest/identity/refresh'
];
const OCTORATE_APILOGIN_URLS = [
  'https://api.octorate.com/octobook/rest/2.0/identity/apilogin',
  'https://api.octorate.com/octobook/rest/identity/apilogin'
];

// In-memory session store for demo purposes
const octorateSessions = new Map();

if (!/^https:\/\//i.test(OCTORATE_REDIRECT_URI)) {
  console.warn('[Octorate] WARNING: OCTORATE_REDIRECT_URI is not HTTPS. Octorate requires HTTPS callback URIs.');
}

// Step 1: Redirect user to Octorate login/consent
app.get('/api/octorate/login', (req, res) => {
  const state = Math.random().toString(36).slice(2);
  octorateSessions.set(state, { createdAt: Date.now() });
  const params = new URLSearchParams({
    client_id: OCTORATE_CLIENT_ID,
    redirect_uri: OCTORATE_REDIRECT_URI,
    state,
    // Not strictly documented, but typical OAuth2 servers require this
    response_type: 'code',
    'faces-redirect': 'true'
  });
  res.redirect(`${OCTORATE_AUTH_URL}?${params.toString()}`);
});

// Helper to post application/x-www-form-urlencoded trying multiple URLs
async function postFormToFirstWorking(urls, formData) {
  let lastError;
  for (const url of urls) {
    try {
      const resp = await axios.post(url, formData.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      });
      return { data: resp.data, urlUsed: url };
    } catch (err) {
      lastError = err;
      // 404 → try next variant; other statuses → rethrow
      if (err.response?.status !== 404) throw err;
    }
  }
  if (lastError) throw lastError;
  throw new Error('All URL variants failed');
}

// Step 2: Callback to exchange the code for tokens
app.get('/api/octorate/callback', async (req, res) => {
  try {
    const { code, state, error } = req.query;
    if (error) return res.status(400).send(`OAuth error: ${error}`);
    if (!code || !state || !octorateSessions.has(state)) {
      return res.status(400).send('Invalid or missing code/state');
    }

    const form = new URLSearchParams({
      client_id: OCTORATE_CLIENT_ID,
      client_secret: OCTORATE_CLIENT_SECRET,
      redirect_uri: OCTORATE_REDIRECT_URI,
      // Octorate docs specify grant_type=code (not authorization_code)
      grant_type: 'code',
      code
    });

    const { data: tokens, urlUsed } = await postFormToFirstWorking(OCTORATE_TOKEN_URLS, form);
    octorateSessions.set(state, { ...(octorateSessions.get(state) || {}), tokens });
    return res.json({ message: 'Octorate tokens acquired', state, tokens, usedTokenUrl: urlUsed });
  } catch (e) {
    const status = e.response?.status || 500;
    const text = e.response?.data || e.message;
    return res.status(status).send(`Token exchange failed: ${typeof text === 'string' ? text : JSON.stringify(text)}`);
  }
});

// Step 3: Refresh access token using refresh_token
// Accepts: query/body: state=... to use stored refresh_token OR refresh_token=...
app.post('/api/octorate/refresh', async (req, res) => {
  try {
    const state = req.body?.state || req.query?.state;
    const providedRefreshToken = req.body?.refresh_token || req.query?.refresh_token;
    let refreshToken = providedRefreshToken;
    if (!refreshToken && state) {
      const session = octorateSessions.get(state);
      refreshToken = session && session.tokens && session.tokens.refresh_token;
    }
    if (!refreshToken) {
      return res.status(400).json({ error: 'Missing refresh_token or unknown state' });
    }

    const form = new URLSearchParams({
      client_id: OCTORATE_CLIENT_ID,
      client_secret: OCTORATE_CLIENT_SECRET,
      refresh_token: refreshToken
    });

    const { data, urlUsed } = await postFormToFirstWorking(OCTORATE_REFRESH_URLS, form);
    if (state) {
      const session = octorateSessions.get(state) || {};
      octorateSessions.set(state, { ...session, tokens: { ...(session.tokens || {}), ...data } });
    }
    return res.json({ message: 'Access token refreshed', state: state || null, tokens: data, usedRefreshUrl: urlUsed });
  } catch (e) {
    const status = e.response?.status || 500;
    const text = e.response?.data || e.message;
    return res.status(status).json({ error: 'Refresh failed', details: text });
  }
});

// Step 4: Administrative operations token (ApiLogin)
// WARNING: server-to-server only. Do NOT expose client_secret to frontend.
app.post('/api/octorate/apilogin', async (req, res) => {
  try {
    const form = new URLSearchParams({
      client_id: OCTORATE_CLIENT_ID,
      client_secret: OCTORATE_CLIENT_SECRET
    });
    const { data, urlUsed } = await postFormToFirstWorking(OCTORATE_APILOGIN_URLS, form);
    return res.json({ message: 'ApiLogin successful', tokens: data, usedApiLoginUrl: urlUsed });
  } catch (e) {
    const status = e.response?.status || 500;
    const text = e.response?.data || e.message;
    return res.status(status).json({ error: 'ApiLogin failed', details: text });
  }
});

// Example test call that uses the stored access token (pass ?state=...)
app.get('/api/octorate/test/reservations', async (req, res) => {
  try {
    const { state } = req.query;
    const session = state && octorateSessions.get(state);
    const accessToken = session && session.tokens && session.tokens.access_token;
    if (!accessToken) {
      return res.status(400).json({ error: 'Missing access token. Complete OAuth first or use /apilogin if suitable.' });
    }
    // Try versioned endpoint first, then fallback
    const urls = [
      'https://api.octorate.com/octobook/rest/2.0/reservations',
      'https://api.octorate.com/octobook/rest/reservations'
    ];
    let lastError;
    for (const url of urls) {
      try {
        const apiResp = await axios.get(url, { headers: { Authorization: `Bearer ${accessToken}` } });
        return res.json({ usedUrl: url, data: apiResp.data });
      } catch (err) {
        lastError = err;
        if (err.response?.status !== 404) throw err;
      }
    }
    if (lastError) throw lastError;
  } catch (e) {
    const status = e.response?.status || 500;
    const data = e.response?.data || { error: e.message };
    return res.status(status).json(data);
  }
});

// Endpoint to fetch Google Maps reviews (unchanged)
app.get('/api/google-reviews', async (req, res) => {
  try {
    const { placeId } = req.query;
    if (!placeId) {
      return res.status(400).json({ error: 'Place ID is required' });
    }
    const apiKey = process.env.GOOGLE_MAPS_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'API key not configured' });
    }
    const response = await axios.get(
      `https://maps.googleapis.com/maps/api/place/details/json?place_id=${placeId}&fields=name,rating,reviews,formatted_address&key=${apiKey}`
    );
    res.json(response.data);
  } catch (error) {
    console.error('Error fetching Google reviews:', error.message);
    res.status(500).json({ error: 'Failed to fetch reviews' });
  }
});

// Simple health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

