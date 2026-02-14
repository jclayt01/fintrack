const TelegramBot = require('node-telegram-bot-api');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

// Configuration
const API_BASE = process.env.API_BASE || 'http://localhost:3000/api';
const API_AUTH_TOKEN = process.env.API_AUTH_TOKEN || '';
const BOT_TOKEN = process.env.BOT_TOKEN || 'YOUR_BOT_TOKEN_HERE';
const OPENCLAW_URL = process.env.OPENCLAW_URL || 'http://localhost:18789';
const OPENCLAW_TOKEN = process.env.OPENCLAW_TOKEN || '';
const PORT = process.env.PORT || 8443;
const WEBHOOK_URL = process.env.WEBHOOK_URL;

// Create bot instance
const bot = BOT_TOKEN === 'YOUR_BOT_TOKEN_HERE' 
    ? null 
    : new TelegramBot(BOT_TOKEN, { polling: !WEBHOOK_URL });

// User sessions for multi-step flows
const userSessions = new Map();

// Categories with emojis
const CATEGORIES = {
    expense: [
        { id: 'food', label: '🍔 Food', keywords: ['food', 'grocery', 'restaurant', 'lunch', 'dinner', 'breakfast', 'coffee', 'snack'] },
        { id: 'transport', label: '🚗 Transport', keywords: ['gas', 'uber', 'lyft', 'bus', 'car', 'parking', 'toll'] },
        { id: 'bills', label: '📄 Bills', keywords: ['electric', 'water', 'internet', 'phone', 'rent', 'insurance', 'subscription'] },
        { id: 'shopping', label: '🛒 Shopping', keywords: ['amazon', 'walmart', 'target', 'clothes', 'shoes'] },
        { id: 'entertainment', label: '🎬 Entertainment', keywords: ['movie', 'game', 'netflix', 'spotify', 'concert'] },
        { id: 'health', label: '💊 Health', keywords: ['doctor', 'pharmacy', 'medicine', 'gym', 'hospital'] },
        { id: 'other', label: '📦 Other', keywords: [] }
    ],
    income: [
        { id: 'salary', label: '💼 Salary', keywords: ['paycheck', 'wage', 'salary'] },
        { id: 'freelance', label: '💻 Freelance', keywords: ['gig', 'contract', 'side'] },
        { id: 'refund', label: '🔄 Refund', keywords: ['return', 'refund', 'reimbursement'] },
        { id: 'other', label: '📦 Other', keywords: [] }
    ]
};

// ============ API Helpers ============

async function callAPI(endpoint, method = 'GET', data = null) {
    try {
        const url = `${API_BASE}${endpoint}`;
        const headers = { 'Content-Type': 'application/json' };
        if (API_AUTH_TOKEN) headers['Authorization'] = `Bearer ${API_AUTH_TOKEN}`;
        
        const config = { method, url, headers };
        if (data && ['POST', 'PUT', 'PATCH'].includes(method)) config.data = data;

        const response = await axios(config);
        return response.data;
    } catch (error) {
        console.error(`API Error: ${error.message}`);
        return { success: false, error: error.response?.data?.error || error.message };
    }
}

async function callOpenClaw(message, context = {}) {
    if (!OPENCLAW_TOKEN) return null;
    try {
        const response = await axios.post(`${OPENCLAW_URL}/api/chat`, {
            message,
            context
        }, {
            headers: {
                'Authorization': `Bearer ${OPENCLAW_TOKEN}`,
                'Content-Type': 'application/json'
            }
        });
        return response.data;
    } catch (error) {
        console.error(`OpenClaw Error: ${error.message}`);
        return null;
    }
}

// ============ Button Keyboards ============

function getMainMenu() {
    return {
        inline_keyboard: [
            [
                { text: '➕ Add Transaction', callback_data: 'menu:add' },
                { text: '📊 Balance', callback_data: 'menu:balance' }
            ],
            [
                { text: '📄 Add Bill', callback_data: 'menu:bill' },
                { text: '📸 Upload Receipt', callback_data: 'menu:receipt' }
            ],
            [
                { text: '🎯 Set Budget', callback_data: 'menu:budget' },
                { text: '❓ Help', callback_data: 'menu:help' }
            ]
        ]
    };
}

function getTypeMenu() {
    return {
        inline_keyboard: [
            [
                { text: '💸 Expense', callback_data: 'type:expense' },
                { text: '💰 Income', callback_data: 'type:income' }
            ],
            [{ text: '❌ Cancel', callback_data: 'cancel' }]
        ]
    };
}

function getCategoryMenu(type) {
    const cats = CATEGORIES[type] || CATEGORIES.expense;
    const rows = [];
    for (let i = 0; i < cats.length; i += 2) {
        const row = [{ text: cats[i].label, callback_data: `cat:${cats[i].id}` }];
        if (cats[i + 1]) {
            row.push({ text: cats[i + 1].label, callback_data: `cat:${cats[i + 1].id}` });
        }
        rows.push(row);
    }
    rows.push([{ text: '⬅️ Back', callback_data: 'menu:add' }, { text: '❌ Cancel', callback_data: 'cancel' }]);
    return { inline_keyboard: rows };
}

function getConfirmMenu() {
    return {
        inline_keyboard: [
            [
                { text: '✅ Confirm', callback_data: 'confirm:yes' },
                { text: '✏️ Edit', callback_data: 'confirm:edit' }
            ],
            [{ text: '❌ Cancel', callback_data: 'cancel' }]
        ]
    };
}

function getQuickAmountMenu() {
    return {
        inline_keyboard: [
            [
                { text: '$5', callback_data: 'amount:5' },
                { text: '$10', callback_data: 'amount:10' },
                { text: '$20', callback_data: 'amount:20' },
                { text: '$50', callback_data: 'amount:50' }
            ],
            [
                { text: '$100', callback_data: 'amount:100' },
                { text: '$200', callback_data: 'amount:200' },
                { text: '✏️ Custom', callback_data: 'amount:custom' }
            ],
            [{ text: '❌ Cancel', callback_data: 'cancel' }]
        ]
    };
}

// ============ Session Management ============

function getSession(userId) {
    if (!userSessions.has(userId)) {
        userSessions.set(userId, { step: null, data: {} });
    }
    return userSessions.get(userId);
}

function clearSession(userId) {
    userSessions.delete(userId);
}

// ============ Flow Handlers ============

async function startAddFlow(chatId, userId, messageId) {
    const session = getSession(userId);
    session.step = 'select_type';
    session.data = {};
    
    await bot.editMessageText('*Add Transaction*\n\nWhat type of transaction?', {
        chat_id: chatId,
        message_id: messageId,
        parse_mode: 'Markdown',
        reply_markup: getTypeMenu()
    });
}

async function handleTypeSelection(chatId, userId, messageId, type) {
    const session = getSession(userId);
    session.step = 'select_category';
    session.data.type = type;
    
    await bot.editMessageText(`*Add ${type.charAt(0).toUpperCase() + type.slice(1)}*\n\nSelect a category:`, {
        chat_id: chatId,
        message_id: messageId,
        parse_mode: 'Markdown',
        reply_markup: getCategoryMenu(type)
    });
}

async function handleCategorySelection(chatId, userId, messageId, category) {
    const session = getSession(userId);
    session.step = 'enter_amount';
    session.data.category = category;
    
    const catInfo = CATEGORIES[session.data.type].find(c => c.id === category);
    const catLabel = catInfo?.label || category;
    
    await bot.editMessageText(`*Add ${session.data.type}*\nCategory: ${catLabel}\n\nSelect or enter amount:`, {
        chat_id: chatId,
        message_id: messageId,
        parse_mode: 'Markdown',
        reply_markup: getQuickAmountMenu()
    });
}

async function handleAmountSelection(chatId, userId, messageId, amount) {
    const session = getSession(userId);
    
    if (amount === 'custom') {
        session.step = 'enter_custom_amount';
        await bot.editMessageText('*Enter Amount*\n\nType the amount (e.g., 42.50):', {
            chat_id: chatId,
            message_id: messageId,
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'cancel' }]] }
        });
        return;
    }
    
    session.data.amount = parseFloat(amount);
    session.step = 'enter_description';
    
    await bot.sendMessage(chatId, '*Enter Description*\n\nType a brief description (or send /skip):', {
        parse_mode: 'Markdown',
        reply_markup: { inline_keyboard: [[{ text: '⏭️ Skip', callback_data: 'desc:skip' }]] }
    });
}

async function showConfirmation(chatId, userId) {
    const session = getSession(userId);
    const { type, category, amount, description } = session.data;
    const catInfo = CATEGORIES[type]?.find(c => c.id === category);
    const catLabel = catInfo?.label || category;
    const emoji = type === 'income' ? '💰' : '💸';
    
    session.step = 'confirm';
    
    const message = `${emoji} *Confirm Transaction*

*Type:* ${type}
*Category:* ${catLabel}
*Amount:* $${amount.toFixed(2)}
*Description:* ${description || 'None'}
*Date:* ${new Date().toLocaleDateString()}`;

    await bot.sendMessage(chatId, message, {
        parse_mode: 'Markdown',
        reply_markup: getConfirmMenu()
    });
}

async function confirmTransaction(chatId, userId, messageId) {
    const session = getSession(userId);
    const { type, category, amount, description } = session.data;
    
    const response = await callAPI('/transactions', 'POST', {
        type,
        category,
        amount,
        description: description || `${category} transaction`,
        date: new Date().toISOString(),
        source: 'telegram-snugglebot'
    });
    
    clearSession(userId);
    
    if (response.success) {
        const emoji = type === 'income' ? '💰' : '💸';
        await bot.editMessageText(`${emoji} *Transaction Added!*\n\n$${amount.toFixed(2)} - ${description || category}\n\nUse /menu to add more.`, {
            chat_id: chatId,
            message_id: messageId,
            parse_mode: 'Markdown'
        });
    } else {
        await bot.editMessageText(`❌ *Error:* ${response.error}`, {
            chat_id: chatId,
            message_id: messageId,
            parse_mode: 'Markdown'
        });
    }
}

// ============ Plain Language Processing ============

async function processPlainLanguage(chatId, userId, text) {
    // Simple pattern matching for common phrases
    const patterns = [
        { regex: /(?:spent|paid|bought|cost)\s*\$?(\d+(?:\.\d{2})?)\s*(?:on|for|at)?\s*(.+)/i, type: 'expense' },
        { regex: /\$?(\d+(?:\.\d{2})?)\s*(?:for|on|at)\s*(.+)/i, type: 'expense' },
        { regex: /(?:got|received|earned|made)\s*\$?(\d+(?:\.\d{2})?)\s*(?:from|for)?\s*(.+)?/i, type: 'income' },
        { regex: /(.+?)\s*(?:bill|payment)\s*(?:is|was|came in at)?\s*\$?(\d+(?:\.\d{2})?)/i, type: 'expense', categoryHint: 'bills' }
    ];
    
    for (const pattern of patterns) {
        const match = text.match(pattern.regex);
        if (match) {
            let amount, description;
            if (pattern.categoryHint === 'bills') {
                description = match[1].trim();
                amount = parseFloat(match[2]);
            } else {
                amount = parseFloat(match[1]);
                description = match[2]?.trim() || 'Transaction';
            }
            
            // Detect category from keywords
            let category = pattern.categoryHint || 'other';
            const categories = CATEGORIES[pattern.type];
            for (const cat of categories) {
                if (cat.keywords.some(kw => description.toLowerCase().includes(kw))) {
                    category = cat.id;
                    break;
                }
            }
            
            const session = getSession(userId);
            session.data = {
                type: pattern.type,
                category,
                amount,
                description
            };
            
            await showConfirmation(chatId, userId);
            return true;
        }
    }
    
    return false;
}

// ============ Image/Document Processing ============

async function handlePhoto(chatId, userId, photo) {
    const fileId = photo[photo.length - 1].file_id;  // Highest resolution
    
    await bot.sendMessage(chatId, '📸 *Processing receipt...*\n\nI\'ll extract the transaction details.', {
        parse_mode: 'Markdown'
    });
    
    try {
        // Download file info
        const file = await bot.getFile(fileId);
        const fileUrl = `https://api.telegram.org/file/bot${BOT_TOKEN}/${file.file_path}`;
        
        // For now, prompt user to describe
        // TODO: Integrate with OpenClaw for image analysis
        const session = getSession(userId);
        session.step = 'describe_receipt';
        session.data = { photoUrl: fileUrl };
        
        await bot.sendMessage(chatId, '📝 *Describe the receipt:*\n\nTell me what this is for and how much (e.g., "Walmart groceries $45.67")', {
            parse_mode: 'Markdown'
        });
    } catch (error) {
        console.error('Photo processing error:', error);
        await bot.sendMessage(chatId, '❌ Failed to process image. Please try again or use /add.');
    }
}

async function handleDocument(chatId, userId, document) {
    const fileName = document.file_name || 'document';
    const mimeType = document.mime_type || '';
    
    await bot.sendMessage(chatId, `📄 *Received:* ${fileName}\n\nWhat would you like to do with this document?`, {
        parse_mode: 'Markdown',
        reply_markup: {
            inline_keyboard: [
                [
                    { text: '📄 Add as Bill', callback_data: 'doc:bill' },
                    { text: '📊 Extract Data', callback_data: 'doc:extract' }
                ],
                [
                    { text: '💾 Save to Records', callback_data: 'doc:save' },
                    { text: '❌ Cancel', callback_data: 'cancel' }
                ]
            ]
        }
    });
    
    // Store document info in session
    const session = getSession(userId);
    session.data.document = {
        fileId: document.file_id,
        fileName,
        mimeType
    };
}

// ============ Command Handlers ============

function handleStart(chatId, userId, userName) {
    bot.sendMessage(chatId, `👋 *Welcome to FinTrack, ${userName}!*\n\nI'm your personal finance assistant. You can:\n\n• *Tap buttons* to add transactions step by step\n• *Send text* like "spent $50 on groceries"\n• *Send photos* of receipts\n• *Upload documents* (bills, statements)\n\nTap a button below to get started!`, {
        parse_mode: 'Markdown',
        reply_markup: getMainMenu()
    });
}

function handleMenu(chatId) {
    bot.sendMessage(chatId, '*📱 Main Menu*\n\nWhat would you like to do?', {
        parse_mode: 'Markdown',
        reply_markup: getMainMenu()
    });
}

// ============ Callback Query Handler ============

async function handleCallbackQuery(query) {
    const chatId = query.message.chat.id;
    const userId = query.from.id;
    const messageId = query.message.message_id;
    const data = query.data;
    
    // Acknowledge the callback
    await bot.answerCallbackQuery(query.id);
    
    const [action, value] = data.split(':');
    
    switch (action) {
        case 'menu':
            switch (value) {
                case 'add':
                    await startAddFlow(chatId, userId, messageId);
                    break;
                case 'balance':
                    // Show balance inline
                    const btnSummary = await callAPI('/summary');
                    if (btnSummary.success && btnSummary.data) {
                        const d = btnSummary.data;
                        const bal = parseFloat(d.balance || 0);
                        const income = parseFloat(d.income || 0);
                        const expenses = parseFloat(d.expenses || 0);
                        const balanceSign = bal < 0 ? '❌ ' : '💰 ';
                        const balDisplay = bal.toFixed(2);
                        await bot.editMessageText(`📊 *Balance*\n\n${balanceSign}Balance: $${balDisplay}\n📈 Income: $${income.toFixed(2)}\n📉 Expenses: $${expenses.toFixed(2)}`, {
                            chat_id: chatId,
                            message_id: messageId,
                            parse_mode: 'Markdown',
                            reply_markup: { inline_keyboard: [[{ text: '⬅️ Back to Menu', callback_data: 'back:menu' }]] }
                        });
                    } else {
                        await bot.editMessageText(`❌ Error: ${btnSummary.error || 'Could not fetch balance'}`, {
                            chat_id: chatId,
                            message_id: messageId,
                            reply_markup: { inline_keyboard: [[{ text: '⬅️ Back to Menu', callback_data: 'back:menu' }]] }
                        });
                    }
                    break;
                case 'bill':
                    const session = getSession(userId);
                    session.step = 'add_bill';
                    session.data = { type: 'expense', category: 'bills' };
                    await bot.editMessageText('*Add Bill*\n\nEnter bill name and amount:\n\n_Example: "Electric $142.50" or "Rent 1200"_', {
                        chat_id: chatId,
                        message_id: messageId,
                        parse_mode: 'Markdown',
                        reply_markup: { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'cancel' }]] }
                    });
                    break;
                case 'receipt':
                    await bot.editMessageText('*Upload Receipt*\n\n📸 Send a photo of your receipt and I\'ll extract the details.', {
                        chat_id: chatId,
                        message_id: messageId,
                        parse_mode: 'Markdown',
                        reply_markup: { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'cancel' }]] }
                    });
                    break;
                case 'budget':
                    const budgetInfo = await callAPI('/budget');
                    if (budgetInfo.success && budgetInfo.data) {
                        const entries = Object.entries(budgetInfo.data).filter(([_, v]) => v > 0);
                        const budgetList = entries.length > 0 
                            ? entries.map(([cat, amt]) => `• ${cat}: $${amt}/month`).join('\n')
                            : 'No budgets set yet.';
                        await bot.editMessageText(`🎯 *Budget Limits*\n\n${budgetList}\n\n*Set budget:* /budget food 500`, {
                            chat_id: chatId,
                            message_id: messageId,
                            parse_mode: 'Markdown',
                            reply_markup: { inline_keyboard: [[{ text: '⬅️ Back to Menu', callback_data: 'back:menu' }]] }
                        });
                    } else {
                        await bot.editMessageText(`🎯 No budgets set yet.\n\n*Set one:* /budget food 500`, {
                            chat_id: chatId,
                            message_id: messageId,
                            parse_mode: 'Markdown',
                            reply_markup: { inline_keyboard: [[{ text: '⬅️ Back to Menu', callback_data: 'back:menu' }]] }
                        });
                    }
                    break;
                case 'help':
                    await bot.editMessageText(`*Help Guide*\n\n*Commands:*\n/menu - Main menu\n/add - Add transaction\n/balance - View balance\n/budget - Set budgets\n\n*Plain Language:*\nJust type naturally!\n• "spent 45 on groceries"\n• "got 2000 from salary"\n• "electric bill 142"\n\n*Images:*\nSend receipt photos!\n\n*Documents:*\nUpload bills/statements!`, {
                        chat_id: chatId,
                        message_id: messageId,
                        parse_mode: 'Markdown',
                        reply_markup: { inline_keyboard: [[{ text: '⬅️ Back to Menu', callback_data: 'back:menu' }]] }
                    });
                    break;
            }
            break;
            
        case 'type':
            await handleTypeSelection(chatId, userId, messageId, value);
            break;
            
        case 'cat':
            await handleCategorySelection(chatId, userId, messageId, value);
            break;
            
        case 'amount':
            await handleAmountSelection(chatId, userId, messageId, value);
            break;
            
        case 'desc':
            if (value === 'skip') {
                const session = getSession(userId);
                session.data.description = '';
                await showConfirmation(chatId, userId);
            }
            break;
            
        case 'confirm':
            if (value === 'yes') {
                await confirmTransaction(chatId, userId, messageId);
            } else if (value === 'edit') {
                await startAddFlow(chatId, userId, messageId);
            }
            break;
            
        case 'back':
            if (value === 'menu') {
                clearSession(userId);
                await bot.editMessageText('*📱 Main Menu*\n\nWhat would you like to do?', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'Markdown',
                    reply_markup: getMainMenu()
                });
            }
            break;
            
        case 'cancel':
            clearSession(userId);
            await bot.editMessageText('❌ *Cancelled*\n\nUse /menu to start again.', {
                chat_id: chatId,
                message_id: messageId,
                parse_mode: 'Markdown'
            });
            break;
    }
}

// ============ Message Handler ============

async function handleMessage(msg) {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const userName = msg.from.username || msg.from.first_name;

    // Check authorization
    const allowedUserIds = process.env.ALLOWED_TELEGRAM_USER_IDS?.split(',').map(id => id.trim()) || [];
    if (allowedUserIds.length > 0 && !allowedUserIds.includes(userId.toString())) {
        return bot.sendMessage(chatId, '❌ Unauthorized');
    }

    // Handle photos
    if (msg.photo) {
        return handlePhoto(chatId, userId, msg.photo);
    }
    
    // Handle documents
    if (msg.document) {
        return handleDocument(chatId, userId, msg.document);
    }

    const text = msg.text?.trim();
    if (!text) return;
    
    const session = getSession(userId);

    // Handle session-based input
    if (session.step === 'enter_custom_amount') {
        const amount = parseFloat(text.replace(/[$,]/g, ''));
        if (!isNaN(amount) && amount > 0) {
            session.data.amount = amount;
            session.step = 'enter_description';
            await bot.sendMessage(chatId, '*Enter Description*\n\nType a brief description (or tap Skip):', {
                parse_mode: 'Markdown',
                reply_markup: { inline_keyboard: [[{ text: '⏭️ Skip', callback_data: 'desc:skip' }]] }
            });
        } else {
            await bot.sendMessage(chatId, '❌ Invalid amount. Please enter a number like 42.50');
        }
        return;
    }
    
    if (session.step === 'enter_description') {
        session.data.description = text === '/skip' ? '' : text;
        await showConfirmation(chatId, userId);
        return;
    }
    
    if (session.step === 'add_bill') {
        // Parse bill input like "Electric 142.50" or "Rent $1200"
        const match = text.match(/(.+?)\s*\$?(\d+(?:\.\d{2})?)/);
        if (match) {
            session.data.description = match[1].trim();
            session.data.amount = parseFloat(match[2]);
            await showConfirmation(chatId, userId);
        } else {
            await bot.sendMessage(chatId, '❌ Please enter like: "Electric $142.50" or "Rent 1200"');
        }
        return;
    }
    
    if (session.step === 'describe_receipt') {
        // Process receipt description
        const processed = await processPlainLanguage(chatId, userId, text);
        if (!processed) {
            await bot.sendMessage(chatId, '❌ Couldn\'t understand. Try: "Groceries $45.67"');
        }
        return;
    }

    // Handle commands
    if (text.startsWith('/')) {
        const parts = text.split(' ');
        const command = parts[0].toLowerCase().replace(/@.*$/, '');
        const args = parts.slice(1);

        switch (command) {
            case '/start':
                handleStart(chatId, userId, userName);
                break;
            case '/menu':
            case '/m':
                handleMenu(chatId);
                break;
            case '/add':
            case '/a':
                if (args.length >= 3) {
                    // Legacy: /add expense food 50 description
                    const [type, category, amountStr, ...desc] = args;
                    const amount = parseFloat(amountStr);
                    if (['expense', 'income'].includes(type) && !isNaN(amount)) {
                        session.data = { type, category, amount, description: desc.join(' ') || category };
                        await showConfirmation(chatId, userId);
                    } else {
                        handleMenu(chatId);
                    }
                } else {
                    handleMenu(chatId);
                }
                break;
            case '/balance':
            case '/b':
                const balanceSummary = await callAPI('/summary');
                if (balanceSummary.success) {
                    const d = balanceSummary.data;
                    const bal = parseFloat(d.balance || 0);
                    const income = parseFloat(d.income || 0);
                    const expenses = parseFloat(d.expenses || 0);
                    const balanceSign = bal < 0 ? '❌ ' : '💰 ';
                    await bot.sendMessage(chatId, `📊 *Your Balance*\n\n${balanceSign}Balance: $${bal.toFixed(2)}\n📈 Income: $${income.toFixed(2)}\n📉 Expenses: $${expenses.toFixed(2)}`, {
                        parse_mode: 'Markdown',
                        reply_markup: getMainMenu()
                    });
                } else {
                    await bot.sendMessage(chatId, `❌ Error: ${balanceSummary.error || 'Could not fetch balance'}`);
                }
                break;
            case '/budget':
                if (args.length === 0) {
                    // Show budget
                    const budgetData = await callAPI('/budget');
                    if (budgetData.success && budgetData.data) {
                        const entries = Object.entries(budgetData.data).filter(([_, v]) => v > 0);
                        const budgetList = entries.length > 0 
                            ? entries.map(([cat, amt]) => `• ${cat}: $${amt}/month`).join('\n')
                            : 'No budgets set yet.';
                        await bot.sendMessage(chatId, `🎯 *Budget Limits*\n\n${budgetList}\n\n*Set budget:* /budget food 500`, {
                            parse_mode: 'Markdown'
                        });
                    } else {
                        await bot.sendMessage(chatId, '🎯 No budgets set yet.\n\n*Set one:* /budget food 500', { parse_mode: 'Markdown' });
                    }
                } else if (args.length >= 2) {
                    const [budgetCat, budgetAmt] = args;
                    const budgetAmount = parseFloat(budgetAmt);
                    if (!isNaN(budgetAmount) && budgetAmount > 0) {
                        const setBudget = await callAPI('/budget', 'POST', { [budgetCat]: budgetAmount });
                        if (setBudget.success) {
                            await bot.sendMessage(chatId, `✅ Budget set: *${budgetCat}* → $${budgetAmount}/month`, { parse_mode: 'Markdown' });
                        } else {
                            await bot.sendMessage(chatId, `❌ Error: ${setBudget.error}`);
                        }
                    } else {
                        await bot.sendMessage(chatId, '❌ Usage: /budget category amount\nExample: /budget food 500');
                    }
                } else {
                    await bot.sendMessage(chatId, '❌ Usage: /budget category amount\nExample: /budget food 500');
                }
                break;
            case '/help':
            case '/h':
                await bot.sendMessage(chatId, `*FinTrack Help*\n\n*Buttons:* Tap /menu for button interface\n\n*Plain Text:*\n• "spent 50 on food"\n• "got 2000 salary"\n• "electric bill 142"\n\n*Photos:* Send receipt pics\n*Documents:* Upload bills\n\n*Commands:*\n/menu /add /balance /budget /help`, {
                    parse_mode: 'Markdown'
                });
                break;
            default:
                await bot.sendMessage(chatId, 'Unknown command. Try /menu');
        }
        return;
    }

    // Try plain language processing
    const processed = await processPlainLanguage(chatId, userId, text);
    if (!processed) {
        // Didn't understand - show menu
        await bot.sendMessage(chatId, `🤔 I didn't catch that.\n\nTry saying things like:\n• "spent 45 on groceries"\n• "got paid 2000"\n• "electric bill came in at 142"\n\nOr tap a button below:`, {
            reply_markup: getMainMenu()
        });
    }
}

// ============ Initialize Bot ============

if (bot) {
    console.log(`
==========================================
  FinTrack Bot (Enhanced) - Starting
==========================================
API Base: ${API_BASE}
OpenClaw: ${OPENCLAW_URL}
==========================================
    `);
    
    bot.on('message', handleMessage);
    bot.on('callback_query', handleCallbackQuery);
    
    bot.on('polling_error', (error) => {
        console.error('Polling error:', error.message);
    });
    
    console.log('Bot is running with button menus and plain language support!');
} else {
    console.log('Bot token not configured. Set BOT_TOKEN environment variable.');
}

// Graceful shutdown
process.on('SIGINT', () => {
    console.log('\nShutting down...');
    if (bot) bot.stopPolling();
    process.exit(0);
});

module.exports = { bot, processPlainLanguage };
