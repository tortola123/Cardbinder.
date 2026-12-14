# Card Binder

Search every Magic: The Gathering card with the Scryfall API, log in, and build your own Commander decks. Decks are saved in MongoDB under your account.

Built the same way as ChordBook: Express routes in `api/index.js` (run as a Vercel serverless function), Mongoose models in `models/`, passwords hashed with bcryptjs, logins kept with a JWT, and a plain HTML/CSS/JS frontend in `public/`.

## Run it locally

1. `npm install`
2. Copy `.env.example` to `.env` and fill in `MONGODB_URI` (your MongoDB Atlas connection string) and `JWT_SECRET` (any long random string).
3. `npm start`, then open http://localhost:3000

## Deploy on Vercel

1. Push this folder to a GitHub repo and import it in Vercel.
2. In Project Settings > Environment Variables, add `MONGODB_URI` and `JWT_SECRET`.
3. In MongoDB Atlas > Network Access, allow access from anywhere (0.0.0.0/0) so Vercel can connect.

## API

| Method | Route | What it does | Login needed |
|---|---|---|---|
| POST | `/api/auth/register` | Create an account, returns a token | No |
| POST | `/api/auth/login` | Log in, returns a token | No |
| POST | `/api/decks` | Create a deck from a name and a commander id | Yes |
| GET | `/api/decks` | List your decks | Yes |
| GET | `/api/decks/:id` | One of your decks | Yes |
| PUT | `/api/decks/:id` | Rename a deck | Yes |
| DELETE | `/api/decks/:id` | Delete a deck | Yes |
| POST | `/api/decks/:id/cards` | Add a card by Scryfall id | Yes |
| DELETE | `/api/decks/:id/cards/:cardId` | Remove one copy of a card | Yes |

The browser only sends a Scryfall card id. The server looks the card up on Scryfall itself and checks the Commander rules: legal in Commander, inside the commander's colour identity, one copy per name (basic lands excepted), and at most 99 cards plus the commander.

## Data model

- **User**: username, email, passwordHash
- **Deck**: name, commander (snapshot of the card), cards (list of card snapshots with a quantity), owner (User), ownerName
