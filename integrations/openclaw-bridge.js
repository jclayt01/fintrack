/**
 * OpenClaw Bridge for FinTrack
 * 
 * This module provides AI-powered natural language processing
 * for financial transactions via OpenClaw.
 */

const axios = require('axios');

const OPENCLAW_URL = process.env.OPENCLAW_URL || 'http://localhost:18789';
const OPENCLAW_TOKEN = process.env.OPENCLAW_TOKEN || '';
const API_BASE = process.env.API_BASE || 'http://localhost:3000/api';
const API_AUTH_TOKEN = process.env.API_AUTH_TOKEN || '';

/**
 * Parse natural language input and extract transaction data
 */
async function parseFinancialInput(text, context = {}) {
    const prompt = `You are a financial transaction parser. Extract structured data from this input.

INPUT: "${text}"

Respond with ONLY valid JSON (no markdown, no explanation):
{
  "success": true/false,
  "type": "expense" or "income",
  "category": "food|transport|bills|shopping|entertainment|health|salary|freelance|refund|other",
  "amount": number,
  "description": "brief description",
  "vendor": "vendor name if mentioned",
  "date": "YYYY-MM-DD",
  "recurring": true/false,
  "confidence": 0.0-1.0
}

If you cannot parse, respond:
{"success": false, "error": "reason"}

Categories:
- expense: food, transport, bills, shopping, entertainment, health, other
- income: salary, freelance, refund, other`;

    try {
        // First try OpenClaw
        if (OPENCLAW_TOKEN) {
            const response = await axios.post(`${OPENCLAW_URL}/api/parse`, {
                text,
                prompt,
                format: 'json'
            }, {
                headers: {
                    'Authorization': `Bearer ${OPENCLAW_TOKEN}`,
                    'Content-Type': 'application/json'
                },
                timeout: 10000
            });
            
            if (response.data?.success) {
                return response.data;
            }
        }
    } catch (error) {
        console.log('OpenClaw not available, using pattern matching');
    }
    
    // Fallback to pattern matching
    return patternMatch(text);
}

/**
 * Simple pattern matching fallback
 */
function patternMatch(text) {
    const lower = text.toLowerCase();
    
    // Amount patterns
    const amountMatch = text.match(/\$?(\d+(?:\.\d{2})?)/);
    if (!amountMatch) {
        return { success: false, error: 'No amount found' };
    }
    const amount = parseFloat(amountMatch[1]);
    
    // Type detection
    let type = 'expense';
    if (/(?:got|received|earned|made|paid me|paycheck|salary)/i.test(lower)) {
        type = 'income';
    }
    
    // Category detection
    const categoryMap = {
        food: ['food', 'grocery', 'groceries', 'restaurant', 'lunch', 'dinner', 'breakfast', 'coffee', 'eat', 'meal', 'publix', 'kroger', 'walmart', 'target', 'aldi'],
        transport: ['gas', 'uber', 'lyft', 'bus', 'car', 'parking', 'toll', 'fuel', 'exxon', 'shell', 'bp'],
        bills: ['electric', 'water', 'internet', 'phone', 'rent', 'insurance', 'bill', 'utility', 'cable', 'netflix', 'spotify', 'subscription'],
        shopping: ['amazon', 'clothes', 'shoes', 'mall', 'store', 'bought'],
        entertainment: ['movie', 'game', 'concert', 'show', 'ticket', 'fun'],
        health: ['doctor', 'pharmacy', 'medicine', 'gym', 'hospital', 'medical', 'cvs', 'walgreens'],
        salary: ['salary', 'paycheck', 'wage', 'pay day'],
        freelance: ['freelance', 'gig', 'contract', 'client']
    };
    
    let category = type === 'income' ? 'other' : 'other';
    for (const [cat, keywords] of Object.entries(categoryMap)) {
        if (keywords.some(kw => lower.includes(kw))) {
            category = cat;
            break;
        }
    }
    
    // Description extraction
    let description = text
        .replace(/\$?\d+(?:\.\d{2})?/g, '')
        .replace(/(?:spent|paid|bought|got|received|earned|on|for|at)/gi, '')
        .trim() || category;
    
    return {
        success: true,
        type,
        category,
        amount,
        description: description.charAt(0).toUpperCase() + description.slice(1),
        date: new Date().toISOString().split('T')[0],
        confidence: 0.7
    };
}

/**
 * Process image (receipt/bill) and extract data
 */
async function processImage(imageUrl, context = {}) {
    const prompt = `Analyze this receipt or bill image. Extract:
1. Vendor/store name
2. Total amount
3. Date (if visible)
4. Category (food, shopping, bills, etc.)
5. Line items (if visible)

Respond with JSON:
{
  "success": true,
  "vendor": "store name",
  "amount": total,
  "date": "YYYY-MM-DD",
  "category": "category",
  "items": [{"name": "item", "price": 0.00}],
  "confidence": 0.0-1.0
}`;

    try {
        if (OPENCLAW_TOKEN) {
            const response = await axios.post(`${OPENCLAW_URL}/api/vision`, {
                image: imageUrl,
                prompt
            }, {
                headers: {
                    'Authorization': `Bearer ${OPENCLAW_TOKEN}`,
                    'Content-Type': 'application/json'
                },
                timeout: 30000
            });
            
            return response.data;
        }
    } catch (error) {
        console.error('Image processing error:', error.message);
    }
    
    return { success: false, error: 'Image processing not available' };
}

/**
 * Add transaction to FinTrack API
 */
async function addTransaction(data) {
    try {
        const response = await axios.post(`${API_BASE}/transactions`, {
            type: data.type,
            category: data.category,
            amount: data.amount,
            description: data.description,
            date: data.date || new Date().toISOString()
        }, {
            headers: {
                'Authorization': `Bearer ${API_AUTH_TOKEN}`,
                'Content-Type': 'application/json'
            }
        });
        
        return { success: true, data: response.data };
    } catch (error) {
        return { success: false, error: error.response?.data?.error || error.message };
    }
}

/**
 * Get financial summary
 */
async function getSummary() {
    try {
        const response = await axios.get(`${API_BASE}/summary`, {
            headers: {
                'Authorization': `Bearer ${API_AUTH_TOKEN}`
            }
        });
        return response.data;
    } catch (error) {
        return { success: false, error: error.message };
    }
}

module.exports = {
    parseFinancialInput,
    processImage,
    addTransaction,
    getSummary,
    patternMatch
};
