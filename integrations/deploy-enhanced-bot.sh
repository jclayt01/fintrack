#!/bin/bash
# Deploy Enhanced FinTrack Bot
# Run from: ~/FinTrack/integrations/

set -e

echo "🚀 Deploying Enhanced FinTrack Bot..."

# Backup current bot
cp bot.js bot-original.js 2>/dev/null || true
echo "✅ Backed up original bot"

# Switch to enhanced bot
cp bot-enhanced.js bot.js
echo "✅ Switched to enhanced bot"

# Update Dockerfile
cp Dockerfile Dockerfile.backup 2>/dev/null || true
cp Dockerfile.enhanced Dockerfile
echo "✅ Updated Dockerfile"

# Rebuild container
cd ~/FinTrack
docker-compose -f docker-compose.unified.yml build fintrack-bot
echo "✅ Rebuilt container"

# Restart bot
docker-compose -f docker-compose.unified.yml up -d fintrack-bot
echo "✅ Restarted bot"

# Show logs
echo ""
echo "📋 Bot logs:"
docker logs fintrack-bot --tail 20

echo ""
echo "✨ Enhanced bot deployed!"
echo ""
echo "New features:"
echo "  • /menu - Button-based main menu"
echo "  • Stepwise transaction flow with inline keyboards"
echo "  • Plain language: 'spent 50 on groceries'"
echo "  • Photo uploads for receipts"
echo "  • Document handling for bills"
