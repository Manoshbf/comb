const express = require('express');
const fetch = require('node-fetch');
const cors = require('cors');
const bodyParser = require('body-parser');

const app = express();
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

const OCTORATE_CLIENT_ID = process.env.OCTORATE_CLIENT_ID || 'public_44fe3844f7844746b61189d3912b0758';
const OCTORATE_CLIENT_SECRET = process.env.OCTORATE_CLIENT_SECRET || 'secret_4e7993d3a1b64b7da52870ed49df3f70ZCPDPDRZDE';
const OCTORATE_REDIRECT_URI = process.env.OCTORATE_REDIRECT_URI || 'https://localhost/';

const OCTORATE_AUTH_URL = 'https://admin.octorate.com/octobook/identity/oauth.xhtml';
const OCTORATE_TOKEN_URL = 'https://api.octorate.com/octobook/rest/identity/token';

const sessions = new Map();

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

app.get('/api/octorate/callback', async (req, res) => {
  try {
    const { code, state, error } = req.query;
    if (error) return res.status(400).send(`OAuth error: ${error}`);
    if (!code || !state || !sessions.has(state)) return res.status(400).send('Invalid or missing code/state');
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
    const text = await tokenResp.text();
    if (tokenResp.ok) {
      let tokens;
      try { tokens = JSON.parse(text); } catch { tokens = { raw: text }; }
      sessions.set(state, { ...(sessions.get(state) || {}), tokens });
      res.status(200).json({ message: 'Octorate tokens acquired', state, tokens });
    } else {
      res.status(tokenResp.status).send(text);
    }
  } catch (e) {
    res.status(500).send(`Callback error: ${e.message}`);
  }
});

app.get('/api/octorate/test/reservations', async (req, res) => {
  try {
    const { state } = req.query;
    const session = state && sessions.get(state);
    const accessToken = session && session.tokens && session.tokens.access_token;
    if (!accessToken) return res.status(400).json({ error: 'Missing access token. Complete OAuth first.' });
    const url = 'https://api.octorate.com/octobook/rest/reservations';
    const apiResp = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    const data = await apiResp.text();
    res.status(apiResp.ok ? 200 : apiResp.status).send(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`OAuth server running at http://localhost:${PORT}`));

