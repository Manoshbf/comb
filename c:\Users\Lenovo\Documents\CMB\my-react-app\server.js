// Minimal Express backend to handle Octorate OAuth2 authorization code flow
// DO NOT expose client_secret in frontend. Configure via environment variables.

const express = require('express');
const fetch = require('node-fetch');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');

const app = express();
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// Config via env vars
const OCTORATE_CLIENT_ID = process.env.OCTORATE_CLIENT_ID || 'public_44fe3844f7844746b61189d3912b0758';
const OCTORATE_CLIENT_SECRET = process.env.OCTORATE_CLIENT_SECRET || 'secret_4e7993d3a1b64b7da52870ed49df3f70ZCPDPDRZDE';
const OCTORATE_REDIRECT_URI = process.env.OCTORATE_REDIRECT_URI || 'https://localhost/';

// OAuth endpoints
const OCTORATE_AUTH_URL = 'https://admin.octorate.com/octobook/identity/oauth.xhtml';
const OCTORATE_TOKEN_URL = 'https://api.octorate.com/octobook/rest/identity/token';

// In-memory token store for demo purposes (replace with persistent storage)
const sessions = new Map();

// Step 1: Redirect user to Octorate login/consent
app.get('/api/octorate/login', (req, res) => {
  const state = Math.random().toString(36).slice(2);
  sessions.set(state, { createdAt: Date.now() });

  const params = new URLSearchParams({
    client_id: OCTORATE_CLIENT_ID,
    redirect_uri: OCTORATE_REDIRECT_URI,
    state,
  });
  res.redirect(`${OCTORATE_AUTH_URL}?${params.toString()}`);
});

// Step 2: Callback to exchange code for tokens
app.get('/api/octorate/callback', async (req, res) => {
  try {
    const { code, state, error } = req.query;
    if (error) {
      return res.status(400).send(`OAuth error: ${error}`);
    }
    if (!code || !state || !sessions.has(state)) {
      return res.status(400).send('Invalid or missing code/state');
    }

    const form = new URLSearchParams({
      client_id: OCTORATE_CLIENT_ID,
      client_secret: OCTORATE_CLIENT_SECRET,
      redirect_uri: OCTORATE_REDIRECT_URI,
      grant_type: 'authorization_code',
      code,
    });

    const tokenResp = await fetch(OCTORATE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });

    if (!tokenResp.ok) {
      const text = await tokenResp.text();
      return res.status(502).send(`Token exchange failed: ${tokenResp.status} ${text}`);
    }

    const tokens = await tokenResp.json();
    sessions.set(state, { ...sessions.get(state), tokens });

    // For demo, display tokens. In production, store and redirect to app page.
    res.status(200).json({ message: 'Octorate tokens acquired', tokens });
  } catch (e) {
    res.status(500).send(`Callback error: ${e.message}`);
  }
});

// Step 3: Simple test call using an access token (pass ?state=... obtained during login)
app.get('/api/octorate/test/reservations', async (req, res) => {
  try {
    const { state } = req.query;
    const session = state && sessions.get(state);
    const accessToken = session && session.tokens && session.tokens.access_token;
    if (!accessToken) {
      return res.status(400).json({ error: 'Missing access token. Complete OAuth first.' });
    }

    // Example API: list reservations (adjust query as needed)
    const url = 'https://api.octorate.com/octobook/rest/reservations';
    const apiResp = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    const data = await apiResp.text();
    res.status(apiResp.ok ? 200 : apiResp.status).send(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`OAuth server listening on http://localhost:${PORT}`);
});

