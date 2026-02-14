// FinTrack PWA - Main Application Logic
// Handles authentication, finance tracking UI, and receipt intake queueing.

const DB_KEY = 'fintrack_data';
const RECEIPT_QUEUE_KEY = 'fintrack_receipt_queue';
const API_BASE = '/api';
const MAX_RECEIPT_QUEUE_ITEMS = 30;
const MAX_RECEIPT_FILE_SIZE_BYTES = 10 * 1024 * 1024;

let deferredPrompt;
let authToken = localStorage.getItem('auth_token');
let currentUser = null;
let latestBackendTransactions = [];
let latestBackendBudget = {};
let latestBackendSummary = null;

const CATEGORY_LABELS = {
    food: 'Food',
    transport: 'Transport',
    entertainment: 'Entertainment',
    bills: 'Bills',
    shopping: 'Shopping',
    health: 'Health',
    other: 'Other'
};

const SEVERITY_SCORE = {
    high: 3,
    medium: 2,
    low: 1
};

// ============ Local Data Management ============

function getData() {
    const data = localStorage.getItem(DB_KEY);
    if (data) {
        return JSON.parse(data);
    }

    return {
        transactions: [],
        budget: {
            food: 0,
            transport: 0,
            entertainment: 0,
            bills: 0,
            shopping: 0,
            health: 0,
            other: 0
        }
    };
}

function saveData(data) {
    localStorage.setItem(DB_KEY, JSON.stringify(data));
}

function getReceiptQueue() {
    const raw = localStorage.getItem(RECEIPT_QUEUE_KEY);
    if (!raw) return [];

    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        return [];
    }
}

function saveReceiptQueue(queue) {
    const normalized = queue.slice(0, MAX_RECEIPT_QUEUE_ITEMS);
    localStorage.setItem(RECEIPT_QUEUE_KEY, JSON.stringify(normalized));
}

function addReceiptQueueItem(item) {
    const existing = getReceiptQueue();
    const updated = [item, ...existing];
    saveReceiptQueue(updated);
}

function setReceiptQueue(queue) {
    saveReceiptQueue(queue);
}

function getSummary() {
    const data = getData();
    const income = data.transactions
        .filter((t) => t.type === 'income')
        .reduce((sum, t) => sum + Number(t.amount || 0), 0);
    const expenses = data.transactions
        .filter((t) => t.type === 'expense')
        .reduce((sum, t) => sum + Number(t.amount || 0), 0);

    return { income, expenses, balance: income - expenses };
}

function getCategorySpending() {
    const data = getData();
    const spending = {};

    data.transactions
        .filter((t) => t.type === 'expense')
        .forEach((t) => {
            const key = normalizeCategoryKey(t.category || 'other');
            if (!spending[key]) spending[key] = 0;
            spending[key] += Number(t.amount || 0);
        });

    return spending;
}

// ============ Utility Functions ============

function showToast(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    document.body.appendChild(toast);

    setTimeout(() => toast.classList.add('show'), 10);
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

function formatCurrency(amount) {
    const num = Number(amount || 0);
    const formatted = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        signDisplay: 'always'
    }).format(num);
    // Format negative amounts with red indicator
    if (num < 0) {
        return formatted.replace('-', '❌ -$');
    }
    return formatted;
}

function formatDate(dateStr) {
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return 'Unknown date';

    return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
    }).format(date);
}

function formatTime(dateValue) {
    const date = new Date(dateValue);
    if (Number.isNaN(date.getTime())) return 'Unknown time';

    return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
    }).format(date);
}

function categoryLabel(key) {
    return CATEGORY_LABELS[key] || (key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Other');
}

function normalizeCategoryKey(rawValue) {
    if (!rawValue) return 'other';
    const normalized = String(rawValue).toLowerCase().replace(/[^a-z]/g, '');

    const aliases = {
        groceries: 'food',
        dining: 'food',
        transportation: 'transport',
        utilities: 'bills',
        healthcare: 'health',
        uncategorized: 'other'
    };

    return aliases[normalized] || normalized || 'other';
}

function updateInsightMeta(insightCount) {
    const insightCounter = document.getElementById('insightCounter');
    if (!insightCounter) return;

    if (insightCount <= 0) {
        insightCounter.textContent = 'No active alerts';
        return;
    }

    const label = insightCount === 1 ? 'insight' : 'insights';
    insightCounter.textContent = `${insightCount} ${label}`;
}

function updateSyncStatus(text) {
    const status = document.getElementById('syncStatusText');
    if (status) {
        status.textContent = text;
    }
}

// ============ Insight Engine ============

function buildInsights(summary, transactions, budgetMap) {
    const insights = [];
    const income = Number(summary?.income || 0);
    const expenses = Number(summary?.expenses || 0);
    const spendingByCategory = summary?.spendingByCategory || {};

    if (income > 0) {
        const savingsRate = ((income - expenses) / income) * 100;

        if (savingsRate < 0) {
            insights.push({
                severity: 'high',
                title: 'Spending exceeds income',
                message: `This period is running at a deficit of ${formatCurrency(Math.abs(income - expenses))}.`
            });
        } else if (savingsRate < 15) {
            insights.push({
                severity: 'medium',
                title: 'Savings rate is below target',
                message: `Current savings rate is ${savingsRate.toFixed(1)}%. Aim for at least 20%.`
            });
        } else {
            insights.push({
                severity: 'low',
                title: 'Savings rate is healthy',
                message: `Current savings rate is ${savingsRate.toFixed(1)}%.`
            });
        }
    }

    Object.entries(spendingByCategory).forEach(([rawCategory, amountValue]) => {
        const category = normalizeCategoryKey(rawCategory);
        const spent = Number(amountValue || 0);
        const budget = Number(budgetMap?.[category] || 0);
        if (!budget || spent <= 0) return;

        const ratio = spent / budget;
        if (ratio >= 1) {
            insights.push({
                severity: 'high',
                title: `${categoryLabel(category)} budget exceeded`,
                message: `${formatCurrency(spent)} spent on a ${formatCurrency(budget)} limit.`
            });
        } else if (ratio >= 0.8) {
            insights.push({
                severity: 'medium',
                title: `${categoryLabel(category)} budget at ${Math.round(ratio * 100)}%`,
                message: `Only ${formatCurrency(budget - spent)} remaining in this category.`
            });
        }
    });

    const expenseTransactions = (transactions || [])
        .map((transaction) => ({
            ...transaction,
            amount: Math.abs(Number(transaction.amount || 0)),
            txDate: new Date(transaction.date || transaction.created_at)
        }))
        .filter((transaction) => transaction.amount > 0 && !Number.isNaN(transaction.txDate.getTime()));

    if (expenseTransactions.length >= 4) {
        const sortedByDate = expenseTransactions.sort((a, b) => b.txDate - a.txDate);
        const latest = sortedByDate[0];
        const historical = sortedByDate.slice(1, 9);
        const historicalAverage = historical.reduce((sum, t) => sum + t.amount, 0) / historical.length;

        if (historicalAverage > 0 && latest.amount >= historicalAverage * 2.2) {
            insights.push({
                severity: 'medium',
                title: 'Potential spending spike detected',
                message: `Latest expense ${formatCurrency(latest.amount)} is well above your recent average of ${formatCurrency(historicalAverage)}.`
            });
        }
    }

    const recurringMap = new Map();
    expenseTransactions.forEach((transaction) => {
        const merchantKey = (transaction.payee || transaction.description || '')
            .toLowerCase()
            .replace(/[^a-z0-9 ]/g, '')
            .trim();
        if (!merchantKey) return;
        if (!recurringMap.has(merchantKey)) recurringMap.set(merchantKey, []);
        recurringMap.get(merchantKey).push(transaction);
    });

    recurringMap.forEach((list, merchantKey) => {
        if (list.length < 3) return;
        const amounts = list.map((item) => item.amount);
        const min = Math.min(...amounts);
        const max = Math.max(...amounts);
        if (min <= 0 || max / min > 1.25) return;

        const sorted = list.sort((a, b) => a.txDate - b.txDate);
        const diffs = [];
        for (let i = 1; i < sorted.length; i += 1) {
            const days = Math.round((sorted[i].txDate - sorted[i - 1].txDate) / (1000 * 60 * 60 * 24));
            diffs.push(days);
        }

        const avgDiff = diffs.reduce((sum, value) => sum + value, 0) / diffs.length;
        if (avgDiff >= 24 && avgDiff <= 37) {
            insights.push({
                severity: 'low',
                title: 'Recurring charge pattern detected',
                message: `"${merchantKey}" appears monthly around ${formatCurrency(sorted[sorted.length - 1].amount)}. Consider tagging as subscription.`
            });
        }
    });

    if (insights.length === 0) {
        insights.push({
            severity: 'low',
            title: 'All systems stable',
            message: 'No immediate budget risk signals were detected for this period.'
        });
    }

    const deduped = [];
    const seen = new Set();
    insights.forEach((insight) => {
        const key = `${insight.severity}:${insight.title}`;
        if (seen.has(key)) return;
        seen.add(key);
        deduped.push(insight);
    });

    return deduped
        .sort((a, b) => (SEVERITY_SCORE[b.severity] || 0) - (SEVERITY_SCORE[a.severity] || 0))
        .slice(0, 7);
}

function renderInsights(insights) {
    const container = document.getElementById('suggestionsList');
    if (!container) return;

    if (!insights || insights.length === 0) {
        container.innerHTML = '<div class="empty-state">No insights yet. Add some transactions to get intelligent signals.</div>';
        updateInsightMeta(0);
        return;
    }

    container.innerHTML = insights.map((insight) => `
        <div class="suggestion-item">
            <div class="signal-head">
                <span class="signal-title">${insight.title}</span>
                <span class="signal-tag ${insight.severity}">${insight.severity}</span>
            </div>
            <div class="signal-body">${insight.message}</div>
        </div>
    `).join('');

    updateInsightMeta(insights.length);
}

function renderSuggestions() {
    if (isLoggedIn()) {
        return;
    }

    const localData = getData();
    const localSummary = getSummary();
    localSummary.spendingByCategory = getCategorySpending();
    const insights = buildInsights(localSummary, localData.transactions, localData.budget);
    renderInsights(insights);
}

// ============ Renderers ============

function renderSummary() {
    if (isLoggedIn()) {
        loadBackendData();
        return;
    }

    const { income, expenses, balance } = getSummary();
    const balanceElement = document.getElementById('balance');
    
    document.getElementById('totalIncome').textContent = formatCurrency(income);
    document.getElementById('totalExpenses').textContent = formatCurrency(expenses);
    
    // Add visual indicators for negative balance
    if (balance < 0) {
        balanceElement.textContent = formatCurrency(balance);
        balanceElement.style.color = '#e74c3c';
        balanceElement.style.fontWeight = 'bold';
        balanceElement.classList.add('deficit');
        balanceElement.title = 'Account is in deficit';
    } else {
        balanceElement.textContent = formatCurrency(balance);
        balanceElement.style.color = '';
        balanceElement.style.fontWeight = '';
        balanceElement.classList.remove('deficit');
        balanceElement.title = '';
    }
    
    updateSyncStatus('Local-only mode');
}

function renderTransactions() {
    if (isLoggedIn()) {
        return;
    }

    const container = document.getElementById('transactionList');
    const data = getData();
    if (!container) return;

    if (!data.transactions.length) {
        container.innerHTML = '<div class="empty-state">No transactions yet. Add your first transaction to begin tracking.</div>';
        return;
    }

    const recent = data.transactions.slice(0, 10);
    container.innerHTML = recent.map((t) => `
        <div class="transaction-item">
            <div class="transaction-info">
                <div class="transaction-category">${categoryLabel(normalizeCategoryKey(t.category))}</div>
                <div class="transaction-desc">${t.description || 'Transaction'}</div>
                <div class="transaction-date">${formatDate(t.date)}</div>
            </div>
            <div class="transaction-amount ${t.type}">
                ${t.type === 'income' ? '+' : '-'}${formatCurrency(t.amount)}
            </div>
        </div>
    `).join('');
}

function renderTransactionsFromData(transactions) {
    const container = document.getElementById('transactionList');
    if (!container) return;

    if (!transactions || !transactions.length) {
        container.innerHTML = '<div class="empty-state">No transactions yet. Add your first transaction.</div>';
        return;
    }

    const recent = transactions.slice(0, 10);
    container.innerHTML = recent.map((transaction) => {
        const amount = Number(transaction.amount || 0);
        const isIncome = amount > 0;
        const category = transaction.entries?.[1]?.description || transaction.payee || transaction.description || 'Transaction';
        const source = transaction.source || 'manual';
        const sourceLabel = source === 'telegram-snugglebot' ? '🐾 via Telegram' : 
                           source === 'import' ? '📥 imported' :
                           source === 'frontend-sync' ? '🌐 web' : '';
        return `
            <div class="transaction-item">
                <div class="transaction-info">
                    <div class="transaction-category">${category}</div>
                    <div class="transaction-desc">${transaction.description || transaction.payee || 'Entry'}${sourceLabel ? ` <span class="source-badge">${sourceLabel}</span>` : ''}</div>
                    <div class="transaction-date">${formatDate(transaction.date)}</div>
                </div>
                <div class="transaction-amount ${isIncome ? 'income' : 'expense'}">
                    ${isIncome ? '+' : '-'}${formatCurrency(Math.abs(amount))}
                </div>
            </div>
        `;
    }).join('');
}

function renderBudget() {
    if (isLoggedIn()) {
        return;
    }

    const container = document.getElementById('budgetList');
    const data = getData();
    const spending = getCategorySpending();
    if (!container) return;

    if (Object.values(data.budget).every((value) => Number(value) === 0)) {
        container.innerHTML = '<div class="empty-state">No budget limits set yet.</div>';
        return;
    }

    container.innerHTML = Object.entries(data.budget)
        .filter(([, limit]) => Number(limit) > 0)
        .map(([category, limit]) => {
            const spent = Number(spending[normalizeCategoryKey(category)] || 0);
            const percent = limit > 0 ? (spent / Number(limit)) * 100 : 0;
            const progressClass = percent >= 100 ? 'danger' : percent >= 80 ? 'warning' : '';

            return `
                <div class="budget-item">
                    <div class="budget-item-header">
                        <span class="budget-item-name">${categoryLabel(normalizeCategoryKey(category))}</span>
                        <span class="budget-item-amount">${formatCurrency(spent)} / ${formatCurrency(limit)}</span>
                    </div>
                    <div class="budget-progress">
                        <div class="budget-progress-bar ${progressClass}" style="width: ${Math.min(percent, 100)}%"></div>
                    </div>
                </div>
            `;
        }).join('');
}

function renderBudgetFromData(budgetData, spendingByCategory = {}) {
    const container = document.getElementById('budgetList');
    if (!container) return;

    if (!budgetData || Object.keys(budgetData).length === 0) {
        container.innerHTML = '<div class="empty-state">No budget limits set yet.</div>';
        return;
    }

    container.innerHTML = Object.entries(budgetData)
        .filter(([, limit]) => Number(limit) > 0)
        .map(([category, limit]) => {
            const normalizedCategory = normalizeCategoryKey(category);
            const spent = Number(spendingByCategory?.[normalizedCategory] || 0);
            const percent = Number(limit) > 0 ? (spent / Number(limit)) * 100 : 0;
            const progressClass = percent >= 100 ? 'danger' : percent >= 80 ? 'warning' : '';

            return `
                <div class="budget-item">
                    <div class="budget-item-header">
                        <span class="budget-item-name">${categoryLabel(normalizedCategory)}</span>
                        <span class="budget-item-amount">${formatCurrency(spent)} / ${formatCurrency(limit)}</span>
                    </div>
                    <div class="budget-progress">
                        <div class="budget-progress-bar ${progressClass}" style="width: ${Math.min(percent, 100)}%"></div>
                    </div>
                </div>
            `;
        }).join('');
}

function renderSuggestionsFromData(summary, transactions, budgetData) {
    const normalizedSpending = {};
    Object.entries(summary?.spendingByCategory || {}).forEach(([category, amount]) => {
        normalizedSpending[normalizeCategoryKey(category)] = Number(amount || 0);
    });

    const normalizedSummary = {
        income: Number(summary?.income || 0),
        expenses: Number(summary?.expenses || 0),
        balance: Number(summary?.balance || 0),
        spendingByCategory: normalizedSpending
    };

    const normalizedBudget = {};
    Object.entries(budgetData || {}).forEach(([category, value]) => {
        normalizedBudget[normalizeCategoryKey(category)] = Number(value || 0);
    });

    const insights = buildInsights(normalizedSummary, transactions, normalizedBudget);
    renderInsights(insights);
}

function renderReceiptQueue(queue) {
    const container = document.getElementById('intakeQueueList');
    const status = document.getElementById('intakeStatus');
    if (!container || !status) return;

    if (!queue || queue.length === 0) {
        container.innerHTML = '';
        status.textContent = 'No receipts queued yet.';
        return;
    }

    status.textContent = `${queue.length} receipt item(s) in queue`;
    container.innerHTML = queue.slice(0, 8).map((item) => `
        <div class="intake-item">
            <div class="intake-item-name">${item.file_name || item.fileName || 'Receipt file'}</div>
            <div class="intake-item-meta">${item.status || 'queued_for_ocr'} • ${formatTime(item.uploaded_at || item.uploadedAt || Date.now())}</div>
        </div>
    `).join('');
}

// ============ Navigation ============

function showSection(sectionId) {
    if (['dashboard', 'addTransaction', 'budget'].includes(sectionId) && !isLoggedIn()) {
        showToast('Please login first', 'error');
        showAuthSection();
        return;
    }

    document.querySelectorAll('.section').forEach((section) => section.classList.remove('active'));
    document.getElementById(sectionId).classList.add('active');

    document.querySelectorAll('.nav-btn').forEach((button) => {
        button.classList.toggle('active', button.dataset.section === sectionId);
    });

    if (sectionId === 'dashboard') {
        renderSummary();
        renderSuggestions();
        renderTransactions();
        renderReceiptQueue(getReceiptQueue());
    } else if (sectionId === 'budget') {
        renderBudget();
    }
}

// ============ Event Handlers ============

async function handleTransactionSubmit(event) {
    event.preventDefault();

    if (!isLoggedIn()) {
        showToast('Please login first', 'error');
        showAuthSection();
        return;
    }

    const type = document.getElementById('type').value;
    const category = document.getElementById('category').value;
    const amount = Number(document.getElementById('amount').value);
    const description = document.getElementById('description').value;
    const date = document.getElementById('date').value;

    if (!amount || amount <= 0) {
        showToast('Please enter a valid amount', 'error');
        return;
    }

    try {
        const response = await fetch(`${API_BASE}/transactions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${authToken}`
            },
            body: JSON.stringify({ type, category, amount, description, date })
        });
        const result = await response.json();

        if (!result.success) {
            showToast(`Error: ${result.error}`, 'error');
            return;
        }

        showToast('Transaction added successfully');
        await loadBackendData();
    } catch (error) {
        showToast(`Error: ${error.message}`, 'error');
    }

    event.target.reset();
    document.getElementById('date').value = new Date().toISOString().split('T')[0];
}

async function handleBudgetSubmit(event) {
    event.preventDefault();

    if (!isLoggedIn()) {
        showToast('Please login first', 'error');
        showAuthSection();
        return;
    }

    const category = document.getElementById('budgetCategory').value;
    const amount = Number(document.getElementById('budgetAmount').value);

    if (!amount || amount <= 0) {
        showToast('Please enter a valid budget amount', 'error');
        return;
    }

    try {
        const response = await fetch(`${API_BASE}/budget`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${authToken}`
            },
            body: JSON.stringify({ [category]: amount })
        });
        const result = await response.json();

        if (!result.success) {
            showToast(`Error: ${result.error}`, 'error');
            return;
        }

        showToast(`Budget updated for ${categoryLabel(category)}`);
        await loadBackendData();
    } catch (error) {
        showToast(`Error: ${error.message}`, 'error');
    }

    event.target.reset();
}

async function handleReceiptIntakeSubmit(event) {
    event.preventDefault();

    if (!isLoggedIn()) {
        showToast('Please login first', 'error');
        showAuthSection();
        return;
    }

    const fileInput = document.getElementById('receiptUploadInput');
    const merchantHintInput = document.getElementById('receiptMerchantHint');
    const file = fileInput?.files?.[0];

    if (!file) {
        showToast('Select a receipt file first', 'error');
        return;
    }

    if (file.size > MAX_RECEIPT_FILE_SIZE_BYTES) {
        showToast('Receipt file too large (max 10MB)', 'error');
        return;
    }

    const formData = new FormData();
    formData.append('receipt', file);
    formData.append('merchant_hint', merchantHintInput?.value || '');
    formData.append('source', 'dashboard_upload');

    try {
        const response = await fetch(`${API_BASE}/intake/receipts`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${authToken}`
            },
            body: formData
        });
        const result = await response.json();

        if (!result.success) {
            throw new Error(result.error || 'Failed to queue receipt');
        }

        addReceiptQueueItem(result.data);
        renderReceiptQueue(getReceiptQueue());
        showToast('Receipt queued for OCR', 'success');

        event.target.reset();
        await loadReceiptQueueFromBackend();
    } catch (error) {
        // Fallback for temporary API/network issues.
        addReceiptQueueItem({
            id: `local-${Date.now()}`,
            file_name: file.name,
            status: 'pending_upload',
            uploaded_at: new Date().toISOString()
        });
        renderReceiptQueue(getReceiptQueue());
        showToast(`Queued locally: ${error.message}`, 'info');
    }
}

// ============ PWA ============

function setupPWA() {
    window.addEventListener('beforeinstallprompt', (event) => {
        event.preventDefault();
        deferredPrompt = event;

        const installBtn = document.getElementById('installBtn');
        if (installBtn) installBtn.classList.remove('hidden');
    });

    const installBtn = document.getElementById('installBtn');
    if (installBtn) {
        installBtn.addEventListener('click', async () => {
            if (!deferredPrompt) return;

            deferredPrompt.prompt();
            const { outcome } = await deferredPrompt.userChoice;
            if (outcome === 'accepted') {
                showToast('App installed');
            } else {
                showToast('Install dismissed', 'info');
            }

            deferredPrompt = null;
            installBtn.classList.add('hidden');
        });
    }

    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('./service-worker.js').catch((error) => {
                console.error('Service worker registration failed:', error);
            });
        });
    }

    window.addEventListener('appinstalled', () => {
        showToast('FinTrack installed');
        document.getElementById('installBtn')?.classList.add('hidden');
    });
}

function setupKeyboardShortcuts() {
    document.addEventListener('keydown', (event) => {
        if (!(event.ctrlKey || event.metaKey)) return;

        if (event.key === 'a') {
            event.preventDefault();
            showSection('addTransaction');
        } else if (event.key === 'd') {
            event.preventDefault();
            showSection('dashboard');
        } else if (event.key === 'b') {
            event.preventDefault();
            showSection('budget');
        }
    });
}

// ============ Authentication ============

function isLoggedIn() {
    return authToken !== null;
}

function showAuthSection() {
    document.getElementById('auth').classList.add('active');
    document.getElementById('dashboard').classList.remove('active');
    document.getElementById('addTransaction').classList.remove('active');
    document.getElementById('budget').classList.remove('active');

    document.querySelector('.bottom-nav').style.display = 'none';
    document.getElementById('logoutBtn').classList.add('hidden');
    document.getElementById('userDisplay').classList.add('hidden');
}

function showMainSection() {
    document.getElementById('dashboard').classList.add('active');
    document.getElementById('auth').classList.remove('active');
    document.querySelector('.bottom-nav').style.display = 'grid';
    document.getElementById('logoutBtn').classList.remove('hidden');

    const userDisplay = document.getElementById('userDisplay');
    if (currentUser && userDisplay) {
        userDisplay.textContent = currentUser.username;
        userDisplay.classList.remove('hidden');
    }

    renderSummary();
    renderSuggestions();
    renderTransactions();
    renderReceiptQueue(getReceiptQueue());
}

async function login(username, password) {
    try {
        const response = await fetch(`${API_BASE}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        const result = await response.json();

        if (!result.success) {
            showToast(`Login failed: ${result.error}`, 'error');
            return false;
        }

        authToken = result.data.token;
        currentUser = result.data.user;
        localStorage.setItem('auth_token', authToken);
        localStorage.setItem('user', JSON.stringify(currentUser));
        showToast('Login successful');
        showMainSection();
        return true;
    } catch (error) {
        showToast(`Login error: ${error.message}`, 'error');
        return false;
    }
}

async function register(username, password, email) {
    try {
        const response = await fetch(`${API_BASE}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password, email })
        });
        const result = await response.json();

        if (!result.success) {
            showToast(`Registration failed: ${result.error}`, 'error');
            return false;
        }

        authToken = result.data.token;
        currentUser = result.data.user;
        localStorage.setItem('auth_token', authToken);
        localStorage.setItem('user', JSON.stringify(currentUser));
        showToast('Registration successful');
        showMainSection();
        return true;
    } catch (error) {
        showToast(`Registration error: ${error.message}`, 'error');
        return false;
    }
}

function logout() {
    authToken = null;
    currentUser = null;
    latestBackendTransactions = [];
    latestBackendBudget = {};
    latestBackendSummary = null;
    localStorage.removeItem('auth_token');
    localStorage.removeItem('user');
    showToast('Logged out', 'info');
    showAuthSection();
}

function checkAuth() {
    if (!isLoggedIn()) {
        showAuthSection();
        renderReceiptQueue(getReceiptQueue());
        return;
    }

    fetch(`${API_BASE}/auth/me`, {
        headers: { 'Authorization': `Bearer ${authToken}` }
    })
        .then((response) => {
            if (!response.ok) throw new Error('Invalid token');
            return response.json();
        })
        .then((result) => {
            currentUser = result.data;
            showMainSection();
        })
        .catch(() => {
            logout();
        });
}

// ============ Backend Loading ============

async function loadReceiptQueueFromBackend() {
    if (!isLoggedIn()) return;

    try {
        const response = await fetch(`${API_BASE}/intake/receipts?limit=8`, {
            headers: { 'Authorization': `Bearer ${authToken}` }
        });
        const result = await response.json();
        if (!result.success) return;

        setReceiptQueue(result.data || []);
        renderReceiptQueue(getReceiptQueue());
    } catch (error) {
        // Keep local queue on network failures.
    }
}

async function loadBackendData() {
    if (!isLoggedIn()) return;

    try {
        const [summaryResponse, budgetResponse, txResponse] = await Promise.all([
            fetch(`${API_BASE}/summary`, { headers: { 'Authorization': `Bearer ${authToken}` } }),
            fetch(`${API_BASE}/budget`, { headers: { 'Authorization': `Bearer ${authToken}` } }),
            fetch(`${API_BASE}/transactions`, { headers: { 'Authorization': `Bearer ${authToken}` } })
        ]);

        if (summaryResponse.status === 401 || budgetResponse.status === 401 || txResponse.status === 401) {
            logout();
            return;
        }

        const summary = await summaryResponse.json();
        const budget = await budgetResponse.json();
        const transactions = await txResponse.json();

        if (!summary.success || !budget.success || !transactions.success) {
            throw new Error('Failed to load dashboard data');
        }

        latestBackendSummary = summary.data;
        latestBackendBudget = budget.data || {};
        latestBackendTransactions = transactions.data || [];

        document.getElementById('totalIncome').textContent = formatCurrency(summary.data.income);
        document.getElementById('totalExpenses').textContent = formatCurrency(summary.data.expenses);
        const backendBalanceElement = document.getElementById('balance');
        const backendBalance = summary.data.balance;
        backendBalanceElement.textContent = formatCurrency(backendBalance);
        
        // Add visual indicators for negative balance
        if (backendBalance < 0) {
            backendBalanceElement.style.color = '#e74c3c';
            backendBalanceElement.style.fontWeight = 'bold';
            backendBalanceElement.classList.add('deficit');
            backendBalanceElement.title = 'Account is in deficit';
        } else {
            backendBalanceElement.style.color = '';
            backendBalanceElement.style.fontWeight = '';
            backendBalanceElement.classList.remove('deficit');
            backendBalanceElement.title = '';
        }

        renderSuggestionsFromData(latestBackendSummary, latestBackendTransactions, latestBackendBudget);
        renderTransactionsFromData(latestBackendTransactions);
        renderBudgetFromData(latestBackendBudget, latestBackendSummary.spendingByCategory || {});

        updateSyncStatus(`Synced ${new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date())}`);
        await loadReceiptQueueFromBackend();
    } catch (error) {
        console.error('Failed to load backend data:', error);
        updateSyncStatus('Sync delayed');
    }
}

// ============ Export / Import ============

function exportData() {
    const data = getData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `fintrack-backup-${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    showToast('Data exported');
}

function importData(file) {
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
        try {
            const importedData = JSON.parse(event.target.result);
            if (!importedData.transactions || !Array.isArray(importedData.transactions)) {
                showToast('Invalid import file format', 'error');
                return;
            }

            const currentData = getData();
            const existingIds = new Set(currentData.transactions.map((transaction) => transaction.id));
            const newTransactions = importedData.transactions.filter((transaction) => !existingIds.has(transaction.id));
            currentData.transactions = [...newTransactions, ...currentData.transactions];

            if (importedData.budget) {
                currentData.budget = { ...currentData.budget, ...importedData.budget };
            }

            saveData(currentData);
            renderSummary();
            renderTransactions();
            renderBudget();
            renderSuggestions();
            showToast(`Imported ${newTransactions.length} transactions`);
        } catch (error) {
            showToast(`Import failed: ${error.message}`, 'error');
        }
    };

    reader.readAsText(file);
}

async function syncToBackend() {
    if (!isLoggedIn()) {
        showToast('Please login first', 'error');
        showAuthSection();
        return;
    }

    const data = getData();
    if (!data.transactions.length) {
        showToast('No local transactions to sync', 'info');
        return;
    }

    const transactions = data.transactions.map((transaction) => ({
        external_id: `local-${transaction.id}`,
        date: (transaction.date || '').split('T')[0] || transaction.date,
        description: transaction.description,
        amount: transaction.type === 'income' ? Math.abs(Number(transaction.amount || 0)) : -Math.abs(Number(transaction.amount || 0)),
        source: 'frontend-sync',
        needs_review: false
    }));

    try {
        const response = await fetch(`${API_BASE}/import/transactions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${authToken}`
            },
            body: JSON.stringify(transactions)
        });
        const result = await response.json();

        if (!result.success) {
            showToast(`Sync failed: ${result.error}`, 'error');
            return;
        }

        showToast(`Synced: ${result.summary.imported} imported, ${result.summary.duplicates} duplicates`);
        localStorage.removeItem(DB_KEY);
        await loadBackendData();
    } catch (error) {
        showToast(`Sync error: ${error.message}`, 'error');
    }
}

// ============ Init ============

function init() {
    const dateInput = document.getElementById('date');
    if (dateInput) {
        dateInput.value = new Date().toISOString().split('T')[0];
    }

    document.querySelectorAll('.nav-btn').forEach((button) => {
        button.addEventListener('click', () => {
            if (!isLoggedIn()) {
                showToast('Please login first', 'error');
                showAuthSection();
                return;
            }
            showSection(button.dataset.section);
        });
    });

    document.getElementById('transactionForm')?.addEventListener('submit', handleTransactionSubmit);
    document.getElementById('budgetForm')?.addEventListener('submit', handleBudgetSubmit);
    document.getElementById('receiptIntakeForm')?.addEventListener('submit', handleReceiptIntakeSubmit);

    document.getElementById('loginForm')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const username = document.getElementById('loginUsername').value;
        const password = document.getElementById('loginPassword').value;
        await login(username, password);
    });

    document.getElementById('registerForm')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const username = document.getElementById('registerUsername').value;
        const email = document.getElementById('registerEmail').value;
        const password = document.getElementById('registerPassword').value;
        await register(username, password, email);
    });

    document.getElementById('showLogin')?.addEventListener('click', () => {
        document.getElementById('loginForm').classList.remove('hidden');
        document.getElementById('registerForm').classList.add('hidden');
        document.getElementById('showLogin').classList.add('active');
        document.getElementById('showRegister').classList.remove('active');
    });

    document.getElementById('showRegister')?.addEventListener('click', () => {
        document.getElementById('loginForm').classList.add('hidden');
        document.getElementById('registerForm').classList.remove('hidden');
        document.getElementById('showLogin').classList.remove('active');
        document.getElementById('showRegister').classList.add('active');
    });

    document.getElementById('logoutBtn')?.addEventListener('click', logout);

    setupPWA();
    setupKeyboardShortcuts();
    checkAuth();
    renderReceiptQueue(getReceiptQueue());

    showToast('FinTrack ready');
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
