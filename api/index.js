require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Deck = require('../models/Deck');

const app = express();
app.use(express.json());

// Cache the connection so serverless calls on Vercel reuse it
const cached = global._mongoose || (global._mongoose = { conn: null, promise: null });
async function connect() {
  if (cached.conn) return cached.conn;
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set');
  cached.promise = cached.promise || mongoose.connect(process.env.MONGODB_URI);
  cached.conn = await cached.promise;
  return cached.conn;
}
app.use('/api', async (req, res, next) => {
  try { await connect(); next(); }
  catch (err) { cached.promise = null; res.status(500).json({ error: 'Database connection failed: ' + err.message }); }
});

// ---------- helpers ----------
const sign = (u) => jwt.sign({ id: String(u._id), username: u.username }, process.env.JWT_SECRET, { expiresIn: '7d' });
const readToken = (req) => jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), process.env.JWT_SECRET);
const auth = (req, res, next) => {
  try { req.user = readToken(req); next(); } catch { res.status(401).json({ error: 'Please log in' }); }
};
const validId = (req, res, next) =>
  mongoose.isValidObjectId(req.params.id) ? next() : res.status(400).json({ error: 'Invalid id' });
const httpError = (status, message) => Object.assign(new Error(message), { status });
const fail = (res, err) => {
  if (err.status) return res.status(err.status).json({ error: err.message });
  if (err.name === 'ValidationError') return res.status(400).json({ error: Object.values(err.errors)[0].message });
  res.status(500).json({ error: err.message });
};

// ---------- Scryfall (the server checks every card itself) ----------
const MAX_DECKS = 20;
const MAX_CARDS = 99; // plus the commander = 100
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCRY_HEADERS = { 'User-Agent': 'CardBinder/2.0', Accept: 'application/json;q=0.9,*/*;q=0.8' };

async function scryfallCard(id) {
  if (!UUID.test(String(id || ''))) throw httpError(400, 'Invalid card id');
  const r = await fetch('https://api.scryfall.com/cards/' + id, { headers: SCRY_HEADERS });
  if (r.status === 404) throw httpError(404, 'Card not found');
  if (!r.ok) throw httpError(502, 'Scryfall is unavailable. Try again in a moment.');
  return r.json();
}
const faces = (c) => c.card_faces || [];
const typeLine = (c) => c.type_line || (faces(c)[0] && faces(c)[0].type_line) || '';
const oracle = (c) => c.oracle_text || faces(c).map((f) => f.oracle_text || '').join('\n');
const imageOf = (c) => ((c.image_uris || (faces(c)[0] && faces(c)[0].image_uris) || {}).normal);
const snapshot = (c) => ({ scryfallId: c.id, name: c.name, image: imageOf(c), typeLine: typeLine(c), colorIdentity: c.color_identity || [] });
const legalInCommander = (c) => c.legalities && c.legalities.commander === 'legal';
const canBeCommander = (c) =>
  (/Legendary/.test(typeLine(c)) && /Creature/.test(typeLine(c))) || /can be your commander/i.test(oracle(c));

// Loads a deck and checks it belongs to the logged-in user
async function ownedDeck(req) {
  const deck = await Deck.findById(req.params.id);
  if (!deck || String(deck.owner) !== req.user.id) throw httpError(404, 'Deck not found');
  return deck;
}
const cardCount = (deck) => deck.cards.reduce((n, c) => n + c.quantity, 0);

// ---------- accounts ----------
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;
    if (!password || password.length < 8) return res.status(400).json({ error: 'Password needs at least 8 characters' });
    const user = await User.create({ username, email, passwordHash: await bcrypt.hash(password, 10) });
    res.status(201).json({ token: sign(user), user: { id: user._id, username: user.username } });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'That username or email is already taken' });
    fail(res, err);
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const user = await User.findOne({ email: String(req.body.email || '').toLowerCase().trim() });
    const ok = user && (await bcrypt.compare(String(req.body.password || ''), user.passwordHash));
    if (!ok) return res.status(401).json({ error: 'Incorrect email or password' });
    res.json({ token: sign(user), user: { id: user._id, username: user.username } });
  } catch (err) { fail(res, err); }
});

// ---------- decks (always private to their owner) ----------
// CREATE: a deck needs a name and a commander
app.post('/api/decks', auth, async (req, res) => {
  try {
    if ((await Deck.countDocuments({ owner: req.user.id })) >= MAX_DECKS) throw httpError(400, `You can have up to ${MAX_DECKS} decks`);
    const c = await scryfallCard(req.body.commanderId);
    if (!legalInCommander(c) || !canBeCommander(c)) throw httpError(400, `${c.name} can't be used as a commander`);
    res.status(201).json(await Deck.create({ name: req.body.name, commander: snapshot(c), owner: req.user.id, ownerName: req.user.username }));
  } catch (err) { fail(res, err); }
});

// READ many: the logged-in user's decks, with a card count
app.get('/api/decks', auth, async (req, res) => {
  try {
    const list = await Deck.find({ owner: req.user.id }).sort({ updatedAt: -1 });
    res.json(list.map((d) => ({ _id: d._id, name: d.name, commander: d.commander, cardCount: cardCount(d), updatedAt: d.updatedAt })));
  } catch (err) { fail(res, err); }
});

// READ one
app.get('/api/decks/:id', auth, validId, async (req, res) => {
  try { res.json(await ownedDeck(req)); } catch (err) { fail(res, err); }
});

// UPDATE: rename
app.put('/api/decks/:id', auth, validId, async (req, res) => {
  try {
    const deck = await ownedDeck(req);
    deck.name = req.body.name;
    res.json(await deck.save());
  } catch (err) { fail(res, err); }
});

// DELETE
app.delete('/api/decks/:id', auth, validId, async (req, res) => {
  try {
    await (await ownedDeck(req)).deleteOne();
    res.json({ deleted: true });
  } catch (err) { fail(res, err); }
});

// ADD a card. The browser sends only the Scryfall id; the rules are checked here.
app.post('/api/decks/:id/cards', auth, validId, async (req, res) => {
  try {
    const deck = await ownedDeck(req);
    const c = await scryfallCard(req.body.scryfallId);
    if (!legalInCommander(c)) throw httpError(400, `${c.name} isn't legal in Commander`);
    if (c.name === deck.commander.name) throw httpError(400, 'That card is your commander');
    const outside = (c.color_identity || []).filter((x) => !deck.commander.colorIdentity.includes(x));
    if (outside.length) throw httpError(400, `${c.name} is outside your commander's colour identity`);
    if (cardCount(deck) >= MAX_CARDS) throw httpError(400, 'The deck is full: 99 cards plus your commander');

    // Singleton rule: one copy per card name, except basic lands and "any number of cards named" cards
    const anyNumber = /^Basic /.test(typeLine(c)) || /any number of cards named/i.test(oracle(c));
    const have = deck.cards.find((x) => x.name === c.name);
    if (have) {
      if (!anyNumber) throw httpError(409, `${c.name} is already in this deck (Commander allows one copy)`);
      have.quantity += 1;
    } else deck.cards.push({ ...snapshot(c), quantity: 1 });
    res.status(201).json(await deck.save());
  } catch (err) { fail(res, err); }
});

// REMOVE one copy of a card
app.delete('/api/decks/:id/cards/:cardId', auth, validId, async (req, res) => {
  try {
    const deck = await ownedDeck(req);
    const i = deck.cards.findIndex((x) => x.scryfallId === req.params.cardId);
    if (i < 0) throw httpError(404, 'That card isn’t in this deck');
    if (deck.cards[i].quantity > 1) deck.cards[i].quantity -= 1; else deck.cards.splice(i, 1);
    res.json(await deck.save());
  } catch (err) { fail(res, err); }
});

module.exports = app;
