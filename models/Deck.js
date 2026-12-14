const mongoose = require('mongoose');

const IDENT = ['W', 'U', 'B', 'R', 'G'];

// Fields saved for every card. The server fills these from Scryfall, never from the browser.
const cardFields = {
  scryfallId: { type: String, required: true, match: [/^[0-9a-f-]{36}$/i, 'Bad card id'] },
  name: { type: String, required: true, maxlength: 200 },
  image: { type: String, match: [/^https:\/\/cards\.scryfall\.io\//, 'Bad image URL'] },
  typeLine: { type: String, maxlength: 200, default: '' },
  colorIdentity: { type: [{ type: String, enum: IDENT }], default: [] }
};

const commanderSchema = new mongoose.Schema(cardFields, { _id: false });
const deckCardSchema = new mongoose.Schema(
  { ...cardFields, quantity: { type: Number, min: 1, max: 99, default: 1 } },
  { _id: false }
);

const deckSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Give your deck a name'], trim: true, maxlength: 80 },
    commander: { type: commanderSchema, required: true },
    cards: { type: [deckCardSchema], default: [] },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    ownerName: { type: String, required: true }
  },
  { timestamps: true }
);

module.exports = mongoose.models.Deck || mongoose.model('Deck', deckSchema);
