# FinTrack - Progressive Web App Accounting System

A complete accounting PWA with expense/income tracking, budget suggestions, and Telegram bot integration.

## Project Structure

```
FinTrack/
├── frontend/                 # PWA frontend
│   ├── index.html           # Main HTML file
│   ├── manifest.json        # PWA manifest
│   ├── service-worker.js    # Service worker for offline support
│   ├── styles.css           # CSS styling
│   └── app.js              # Frontend JavaScript logic
├── backend/                  # Node.js Express server
│   ├── server.js           # Express REST API server
│   ├── package.json        # Dependencies
│   └── data/               # Local JSON database
├── integrations/            # Telegram bot integration
│   ├── bot.js              # Telegram bot implementation
│   └── package.json        # Bot dependencies
└── README.md               # This file
```

## Features

### Frontend (PWA)
- **Offline-first**: Works without internet connection
- **Expense/Income tracking**: Add, view, and manage transactions
- **Budget suggestions**: Smart recommendations based on spending patterns
- **Responsive design**: Mobile-first, works on all devices
- **PWA features**: Installable, app-like experience
- **Keyboard shortcuts**: Ctrl+A (Add), Ctrl+D (Dashboard), Ctrl+B (Budget)

### Backend (REST API)
- CRUD operations for transactions
- Budget management endpoints
- Data persistence with JSON storage
- CORS enabled for frontend access
- Summary statistics endpoint

### Telegram Bot
- `/add` - Add new transaction
- `/balance` - View current balance and spending summary
- `/budget` - Set/view budget limits
- `/help` - Show help message

## Quick Start

### 1. Backend Setup

```bash
cd FinTrack/backend
npm install
npm start
```

Server runs on `http://localhost:3000`

**API Endpoints:**
- `GET  /` - API information
- `GET  /api/transactions` - Get all transactions
- `POST /api/transactions` - Add transaction
- `DELETE /api/transactions/:id` - Delete transaction
- `GET  /api/budget` - Get budget settings
- `POST /api/budget` - Set budget limits
- `GET  /api/balance` - Get current balance
- `GET  /api/summary` - Get summary statistics

### 2. Frontend Setup

**Option 1: Direct Browser Access**
```bash
# Simply open the file in your browser
# Navigate to: FinTrack/frontend/index.html
```

**Option 2: Local Server (Recommended for PWA)**
```bash
cd FinTrack/frontend

# Python HTTP server
python3 -m http.server 8000

# Or Node.js http-server
npx http-server -p 8000
```

Then visit `http://localhost:8000`

### 3. Telegram Bot Setup

```bash
cd FinTrack/integrations
npm install
```

**Get your bot token:**
1. Open Telegram and search for `@BotFather`
2. Send `/newbot` and follow instructions
3. Copy the bot token

**Run the bot:**

```bash
# Development mode (polling)
BOT_TOKEN="your-bot-token-here" node bot.js
```

**Production mode (webhook):**
```bash
export BOT_TOKEN="your-bot-token-here"
export WEBHOOK_URL="https://your-domain.com"
export PORT=8443
node bot.js
```

## Using the PWA

### Installation
1. Open `http://localhost:8000` in Chrome/Edge/Safari
2. Look for the install button in the address bar
3. Click "Install FinTrack"
4. The app will be available as a standalone application

### Adding Transactions
- Click the ➕ Add button
- Select type (expense/income)
- Choose category
- Enter amount and description
- Set date (defaults to today)

### Setting Budgets
- Click the 🎯 Budget button
- Select category and set monthly limit
- View progress bars to see spending vs budget

### Budget Suggestions
The dashboard automatically analyzes your spending and provides:
- ⚠️ Alerts when approaching budget limits
- 💸 Warnings when exceeding budgets
- 📊 Savings rate recommendations
- 💵 Large expense notifications

### Keyboard Shortcuts
- **Ctrl+A** - Go to Add Transaction
- **Ctrl+D** - Go to Dashboard
- **Ctrl+B** - Go to Budget

## Using the Telegram Bot

### Quick Examples

**Add an expense:**
```
/add expense food 50 "Lunch at restaurant"
/add expense transport 25 "Uber ride to work"
/add expense entertainment 30 "Movie tickets"
```

**Add income:**
```
/add income salary 2000 "Monthly paycheck"
/add income freelance 500 "Project payment"
```

**Check balance:**
```
/balance
```

**Set budget limits:**
```
/budget food 500
/budget transport 300
/budget entertainment 200
```

**View current budgets:**
```
/budget
```

### Bot Commands Reference

| Command | Description | Example |
|---------|-------------|---------|
| `/add` | Add transaction | `/add expense food 50 "Lunch"` |
| `/balance` | Show balance | `/balance` |
| `/budget` | Set/view budget | `/budget food 500` or `/budget` |
| `/help` | Show help | `/help` |

## API Examples

### Add Transaction (cURL)
```bash
curl -X POST http://localhost:3000/api/transactions \
  -H "Content-Type: application/json" \
  -d '{
    "type": "expense",
    "category": "food",
    "amount": 50,
    "description": "Dinner at restaurant",
    "date": "2024-01-15T18:30:00.000Z"
  }'
```

### Get Summary (cURL)
```bash
curl http://localhost:3000/api/summary
```

### Set Budget (cURL)
```bash
curl -X POST http://localhost:3000/api/budget \
  -H "Content-Type: application/json" \
  -d '{
    "food": 500,
    "transport": 300,
    "entertainment": 200
  }'
```

## Data Storage

### Local Storage (Frontend)
- Data stored in browser localStorage
- Persistent across sessions
- Easy to clear/restart
- Not synced across devices

### Backend Files (API)
- `backend/data/transactions.json` - All transactions
- `backend/data/budget.json` - Budget settings
- Simple JSON format for easy backup/restore

### Exporting Data
1. **Frontend**: Copy from browser DevTools > Application > Local Storage
2. **Backend**: Copy JSON files directly from `backend/data/`

## Troubleshooting

### Frontend not connecting to API
- Make sure backend server is running: `npm start` in `backend/` folder
- Check browser console for CORS errors
- Verify API is accessible at `http://localhost:3000`

### Telegram bot not responding
- Check bot token is correct
- Ensure backend API is running
- Verify bot has been started with proper permissions
- Check bot logs for errors

### PWA won't install
- Must be served over HTTPS (or localhost)
- Ensure browser supports PWA installation
- Check manifest.json is valid

### Data not saving
- Check browser console for localStorage errors
- Ensure you have enough browser storage space
- Try clearing localStorage and refreshing

## Development Tips

### Frontend Development
- No build process required - pure HTML/CSS/JS
- Changes reflect immediately after refresh
- Use browser DevTools for debugging
- Test PWA features in Incognito mode

### Backend Development
- Use `npm run dev` for auto-restart (requires nodemon)
- Check logs for API errors
- Test endpoints with Postman or curl

### Telegram Bot Development
- Use polling mode for development
- Test commands in a private chat with your bot
- Monitor bot logs for message handling

## Customization

### Frontend Styles
Edit `frontend/styles.css` to change colors, fonts, and layout.

### Budget Categories
Modify categories in `frontend/app.js` and `backend/server.js`:
```javascript
const validCategories = ['food', 'transport', 'entertainment', 'bills', 'shopping', 'health', 'other'];
```

### API Configuration
Change default port in `backend/server.js`:
```javascript
const PORT = process.env.PORT || 3000;
```

### Bot Token Management
For security, use environment variables:
```bash
# .env file
BOT_TOKEN=your-token-here
API_BASE=http://localhost:3000/api
```

## Mobile Installation Guide

### Android (Chrome)
1. Visit the PWA URL
2. Tap menu (3 dots) > "Add to Home screen"
3. App icon will appear on home screen

### iOS (Safari)
1. Visit the PWA URL
2. Tap share button (square with arrow)
3. Scroll and tap "Add to Home Screen"
4. App will be added to your home screen

## Security Notes

- **Local Storage**: Data stored in browser - clear cache to reset
- **API Server**: No authentication by default - runs locally
- **Telegram Bot**: Use private chats only, not public groups
- **Data Privacy**: All data stays on your local machine/network

## License

MIT License - Free to use and modify.

## Contributing

Suggestions for improvements welcome! Feel free to:
- Add more categories
- Implement charts/graphs
- Add data export/import
- Create mobile app version
- Add more budgeting features

---

**Happy tracking! 📊💰**