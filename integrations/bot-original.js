const TelegramBot = require('node-telegram-bot-api');
const axios = require('axios');

// Configuration
const API_BASE = process.env.API_BASE || 'http://localhost:3000/api';
const API_AUTH_TOKEN = process.env.API_AUTH_TOKEN || '';
const BOT_TOKEN = process.env.BOT_TOKEN || 'YOUR_BOT_TOKEN_HERE';
const PORT = process.env.PORT || 8443;
const WEBHOOK_URL = process.env.WEBHOOK_URL;

// Create bot instance
const bot = BOT_TOKEN === 'YOUR_BOT_TOKEN_HERE' 
    ? null 
    : new TelegramBot(BOT_TOKEN, { polling: !WEBHOOK_URL });

// User sessions for multi-user support
const userSessions = new Map();

// API Helper functions
async function callAPI(endpoint, method = 'GET', data = null) {
    try {
        const url = `${API_BASE}${endpoint}`;
        const headers = { 'Content-Type': 'application/json' };
        
        // Add authentication header if token is available
        if (API_AUTH_TOKEN) {
            headers['Authorization'] = `Bearer ${API_AUTH_TOKEN}`;
        }
        
        const config = {
            method,
            url,
            headers
        };
        
        if (data && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
            config.data = data;
        }

        const response = await axios(config);
        return response.data;
    } catch (error) {
        console.error(`API Error: ${error.message}`);
        if (error.response) {
            return {
                success: false,
                error: error.response.data?.error || error.response.statusText
            };
        }
        return {
            success: false,
            error: 'Cannot connect to API server. Make sure the backend is running on port 3000.'
        };
    }
}

// ============ Command Handlers ============

// Start command
function handleStart(chatId, userId, userName) {
    const welcomeMessage = `
👋 *Welcome to FinTrack Bot!*

A personal finance tracker with Telegram integration.

*Available Commands:*
• /add - Add a new transaction
• /balance - View your current balance
• /budget - Set or view budget limits
• /help - Show this help message

*Quick Examples:*
/add expense food 50 "Lunch"
/add income salary 2000 "Monthly salary"
/budget food 500

Get started by adding your first transaction!
    `;

    bot.sendMessage(chatId, welcomeMessage, { parse_mode: 'Markdown' });
}

// Add transaction command
function handleAdd(chatId, args) {
    if (!args || args.length < 3) {
        const helpMessage = `
*Add Transaction - Usage:*
/add <type> <category> <amount> <description>

*Types:* expense, income
*Categories:* food, transport, entertainment, bills, shopping, health, other

*Examples:*
/add expense food 50 "Lunch at restaurant"
/add income salary 2000 "Monthly paycheck"
/add expense transport 25 "Uber ride"
        `;
        return bot.sendMessage(chatId, helpMessage, { parse_mode: 'Markdown' });
    }

    const [type, category, amountStr, ...descriptionParts] = args;
    const description = descriptionParts.join(' ') || 'Transaction';
    const amount = parseFloat(amountStr);

    // Validation
    if (!['expense', 'income'].includes(type.toLowerCase())) {
        return bot.sendMessage(chatId, '❌ Invalid type. Use "expense" or "income".');
    }

    if (isNaN(amount) || amount <= 0) {
        return bot.sendMessage(chatId, '❌ Invalid amount. Please enter a positive number.');
    }

    const validCategories = ['food', 'transport', 'entertainment', 'bills', 'shopping', 'health', 'other'];
    if (!validCategories.includes(category.toLowerCase())) {
        return bot.sendMessage(chatId, `❌ Invalid category. Use one of: ${validCategories.join(', ')}`);
    }

    // Call API to add transaction
    callAPI('/transactions', 'POST', {
        type: type.toLowerCase(),
        category: category.toLowerCase(),
        amount: amount,
        description: description,
        date: new Date().toISOString()
    }).then(response => {
        if (response.success) {
            const emoji = type.toLowerCase() === 'income' ? '💰' : '💸';
            bot.sendMessage(chatId, 
                `${emoji} *Transaction Added Successfully!*

Type: *${type}*
Category: *${category}*
Amount: *$${amount.toFixed(2)}*
Description: *${description}*

Your balance has been updated.`,
                { parse_mode: 'Markdown' }
            );
        } else {
            bot.sendMessage(chatId, `❌ Error: ${response.error}`);
        }
    });
}

// Balance command
function handleBalance(chatId) {
    callAPI('/summary').then(response => {
        if (response.success) {
            const data = response.data;
            const balanceEmoji = parseFloat(data.balance) >= 0 ? '✅' : '❌';
            
            let message = `
*📊 Your Financial Summary*

${balanceEmoji} *Balance:* $${parseFloat(data.balance).toFixed(2)}
💰 *Income:* $${parseFloat(data.income).toFixed(2)}
💸 *Expenses:* $${parseFloat(data.expenses).toFixed(2)}
📋 *Transactions:* ${data.transactionCount}

*Spending by Category:*
            `;

            // Add category breakdown
            const categories = Object.entries(data.spendingByCategory)
                .filter(([_, amount]) => amount > 0)
                .map(([cat, amount]) => `• ${cat}: $${parseFloat(amount).toFixed(2)}`)
                .join('\n');

            if (categories) {
                message += `\n${categories}`;
            } else {
                message += `\nNo expenses yet.`;
            }

            bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
        } else {
            bot.sendMessage(chatId, `❌ Error: ${response.error}`);
        }
    });
}

// Budget command
function handleBudget(chatId, args) {
    if (!args || args.length === 0) {
        // Show current budget
        callAPI('/budget').then(response => {
            if (response.success) {
                const budget = response.data;
                const message = `
*🎯 Current Budget Limits*

${Object.entries(budget)
    .filter(([_, amount]) => amount > 0)
    .map(([cat, amount]) => `• ${cat}: $${amount.toFixed(2)}/month`)
    .join('\n') || 'No budget limits set yet.'}

*Usage:*
/budget <category> <amount>

*Example:*
/budget food 500
                `;
                bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
            } else {
                bot.sendMessage(chatId, `❌ Error: ${response.error}`);
            }
        });
        return;
    }

    // Set budget
    if (args.length < 2) {
        return bot.sendMessage(chatId, 'Usage: /budget <category> <amount>');
    }

    const [category, amountStr] = args;
    const amount = parseFloat(amountStr);

    if (isNaN(amount) || amount <= 0) {
        return bot.sendMessage(chatId, '❌ Invalid amount. Please enter a positive number.');
    }

    const validCategories = ['food', 'transport', 'entertainment', 'bills', 'shopping', 'health', 'other'];
    if (!validCategories.includes(category.toLowerCase())) {
        return bot.sendMessage(chatId, `❌ Invalid category. Use one of: ${validCategories.join(', ')}`);
    }

    // Set budget via API
    callAPI('/budget', 'POST', {
        [category.toLowerCase()]: amount
    }).then(response => {
        if (response.success) {
            bot.sendMessage(chatId, 
                `✅ *Budget Updated!*

Category: *${category}*
Limit: *$${amount.toFixed(2)}/month*

You'll receive alerts when spending approaches this limit.`,
                { parse_mode: 'Markdown' }
            );
        } else {
            bot.sendMessage(chatId, `❌ Error: ${response.error}`);
        }
    });
}

// Help command
function handleHelp(chatId) {
    const helpMessage = `
*FinTrack Bot - Help Guide*

*Available Commands:*

/add <type> <category> <amount> <description>
  Add a new transaction
  Example: /add expense food 50 "Lunch"

/balance
  View your current balance and spending summary

/budget <category> <amount>
  Set budget limit for a category
  Example: /budget food 500

/budget
  View current budget limits

/help
  Show this help message

/test
  Test authorization (show user ID)

*Categories:*
food, transport, entertainment, bills, shopping, health, other

*Types:*
expense, income

*Tips:*
• Set budgets to track spending limits
• Check balance regularly to stay on top of finances
• Use descriptive notes to remember transactions
    `;
    bot.sendMessage(chatId, helpMessage, { parse_mode: 'Markdown' });
}

// Test command (shows user ID and authorization status)
function handleTest(chatId, userId, userName) {
    const allowedUserIds = process.env.ALLOWED_TELEGRAM_USER_IDS ? 
        process.env.ALLOWED_TELEGRAM_USER_IDS.split(',').map(id => id.trim()) : [];
    
    const isAuthorized = allowedUserIds.includes(userId.toString());
    
    const message = `Authorization Test

User: ${userName}
User ID: ${userId}
Authorized: ${isAuthorized ? 'Yes' : 'No'}

Allowed IDs:
${allowedUserIds.map(id => `• ${id}`).join('\n') || 'None configured (all users allowed)'}

Current Environment:
ALLOWED_TELEGRAM_USER_IDS: ${process.env.ALLOWED_TELEGRAM_USER_IDS || 'Not set'}`;
    
    bot.sendMessage(chatId, message);
}

// ============ Message Handler ============

function handleMessage(msg) {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const userName = msg.from.username || msg.from.first_name;
    const text = msg.text.trim();

    // Check if user is authorized
    const allowedUserIds = process.env.ALLOWED_TELEGRAM_USER_IDS ? 
        process.env.ALLOWED_TELEGRAM_USER_IDS.split(',').map(id => id.trim()) : [];
    
    if (allowedUserIds.length > 0 && !allowedUserIds.includes(userId.toString())) {
        console.log(`Unauthorized access attempt from user ${userName} (${userId})`);
        bot.sendMessage(chatId, '❌ You are not authorized to use this bot. Please contact the administrator.');
        return;
    }

    // Ignore messages that don't start with /
    if (!text.startsWith('/')) {
        return;
    }

    // Parse command and arguments
    const parts = text.split(' ');
    const command = parts[0].toLowerCase().replace(/@.*$/, ''); // Remove bot username mention
    const args = parts.slice(1);

    console.log(`User ${userName} (${userId}) executed ${command} with args:`, args);

    // Route to appropriate handler
    switch (command) {
        case '/start':
            handleStart(chatId, userId, userName);
            break;
        case '/add':
            handleAdd(chatId, args);
            break;
        case '/balance':
            handleBalance(chatId);
            break;
        case '/budget':
            handleBudget(chatId, args);
            break;
        case '/help':
            handleHelp(chatId);
            break;
        case '/test':
            handleTest(chatId, userId, userName);
            break;
        default:
            bot.sendMessage(chatId, `Unknown command: ${command}. Type /help for available commands.`);
    }
}

// ============ Webhook Setup (for production) ============

if (WEBHOOK_URL && bot) {
    // Set up webhook
    bot.setWebHook(`${WEBHOOK_URL}/bot${BOT_TOKEN}`);
    
    const expressApp = require('express')();
    expressApp.use(express.json());
    
    // Telegram webhook endpoint
    expressApp.post(`/bot${BOT_TOKEN}`, (req, res) => {
        bot.processUpdate(req.body);
        res.sendStatus(200);
    });
    
    // Health check
    expressApp.get('/health', (req, res) => {
        res.json({ status: 'ok', service: 'FinTrack Telegram Bot' });
    });
    
    expressApp.listen(PORT, () => {
        console.log(`
==========================================
  FinTrack Telegram Bot (Webhook Mode)
==========================================
Server running on port: ${PORT}
Webhook URL: ${WEBHOOK_URL}
API Base: ${API_BASE}
==========================================
        `);
        console.log('Webhook configured successfully!');
        console.log('Make sure to set the webhook URL in Telegram: https://api.telegram.org/bot<token>/setWebhook');
    });
    
} else if (bot) {
    // Polling mode (development)
    console.log(`
==========================================
  FinTrack Telegram Bot (Polling Mode)
==========================================
Bot Token: ${BOT_TOKEN ? '✓ Configured' : '❌ Missing'}
API Base: ${API_BASE}
==========================================
    `);
    
    console.log('Bot is listening for messages...');
    console.log('Make sure your backend server is running on port 3000');
    
    bot.on('message', handleMessage);
    
    // Error handling
    bot.on('polling_error', (error) => {
        console.error('Polling error:', error.message);
    });
    
} else {
    // Bot token not configured
    console.log(`
==========================================
  ⚠️  Bot Token Not Configured
==========================================
To use this bot:

1. Create a Telegram bot with @BotFather
2. Get your bot token
3. Set the BOT_TOKEN environment variable:
   export BOT_TOKEN="your-bot-token-here"

Or run with:
BOT_TOKEN="your-token" node bot.js

==========================================
    `);
}

// Graceful shutdown
process.on('SIGINT', () => {
    console.log('\nShutting down bot...');
    if (bot) {
        bot.stopPolling();
    }
    process.exit(0);
});

process.on('SIGTERM', () => {
    console.log('\nReceived SIGTERM, shutting down...');
    if (bot) {
        bot.stopPolling();
    }
    process.exit(0);
});
