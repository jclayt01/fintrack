#!/bin/bash

# FinTrack Deployment Script
# This script builds and deploys the FinTrack PWA to Cloudflare

set -e  # Exit on error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

echo -e "${BLUE}🚀 FinTrack Deployment Script${NC}"
echo "======================================"

# Check if .env file exists
if [ ! -f ".env" ]; then
    echo -e "${YELLOW}⚠️  .env file not found. Creating template...${NC}"
    cat > .env << EOF
# FinTrack Environment Variables

# Telegram Bot (optional)
BOT_TOKEN=your_telegram_bot_token_here

# API Configuration
API_BASE_URL=http://localhost:3000/api

# Domain Configuration
DOMAIN=fintrack.quantumheronlabs.com

# Security
JWT_SECRET=your_jwt_secret_key_here
TELEGRAM_BOT_SECRET=your_telegram_bot_secret_here

# Database (for future PostgreSQL support)
DATABASE_URL=postgresql://user:password@localhost:5432/fintrack
EOF
    echo -e "${GREEN}✓ Created .env template. Please edit with your values.${NC}"
    echo ""
fi

# Load environment variables
if [ -f ".env" ]; then
    echo -e "${BLUE}📝 Loading environment variables...${NC}"
    set -a
    source .env
    set +a
fi

# Check for Docker
if ! command -v docker &> /dev/null; then
    echo -e "${RED}❌ Docker is not installed or not in PATH${NC}"
    echo "Please install Docker: https://docs.docker.com/get-docker/"
    exit 1
fi

# Check for docker-compose or docker compose
COMPOSE_CMD=""
if command -v docker-compose &> /dev/null; then
    COMPOSE_CMD="docker-compose"
elif docker compose version &> /dev/null; then
    COMPOSE_CMD="docker compose"
else
    echo -e "${RED}❌ Docker Compose not found${NC}"
    echo "Please install docker-compose:"
    echo "  - Ubuntu/Debian: sudo apt-get install docker-compose-plugin"
    echo "  - Or install docker-compose standalone: https://docs.docker.com/compose/install/"
    exit 1
fi

# Build step
echo ""
echo -e "${BLUE}📦 Building Docker images...${NC}"
echo "======================================"

# Build all services
$COMPOSE_CMD build --no-cache

# Check build success
if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Docker images built successfully${NC}"
else
    echo -e "${RED}❌ Docker build failed${NC}"
    exit 1
fi

# Tag images for Cloudflare
echo ""
echo -e "${BLUE}🏷️  Tagging images for Cloudflare...${NC}"
echo "======================================"

# Get image IDs
BACKEND_IMAGE=$(docker images fintrack-backend:latest -q)
FRONTEND_IMAGE=$(docker images fintrack-frontend:latest -q)
BOT_IMAGE=$(docker images fintrack-bot:latest -q)

if [ -n "$BACKEND_IMAGE" ]; then
    echo "Backend image: $BACKEND_IMAGE"
fi
if [ -n "$FRONTEND_IMAGE" ]; then
    echo "Frontend image: $FRONTEND_IMAGE"
fi
if [ -n "$BOT_IMAGE" ]; then
    echo "Bot image: $BOT_IMAGE"
fi

# Optional: Push to registry (if configured)
if [ -n "$REGISTRY_URL" ]; then
    echo -e "${BLUE}📤 Pushing images to registry...${NC}"
    
    # Tag and push backend
    if [ -n "$BACKEND_IMAGE" ]; then
        docker tag fintrack-backend:latest ${REGISTRY_URL}/fintrack-backend:latest
        docker push ${REGISTRY_URL}/fintrack-backend:latest
    fi
    
    # Tag and push frontend
    if [ -n "$FRONTEND_IMAGE" ]; then
        docker tag fintrack-frontend:latest ${REGISTRY_URL}/fintrack-frontend:latest
        docker push ${REGISTRY_URL}/fintrack-frontend:latest
    fi
    
    # Tag and push bot
    if [ -n "$BOT_IMAGE" ]; then
        docker tag fintrack-bot:latest ${REGISTRY_URL}/fintrack-bot:latest
        docker push ${REGISTRY_URL}/fintrack-bot:latest
    fi
fi

# Deploy step
echo ""
echo -e "${BLUE}🚀 Deploying to server...${NC}"
echo "======================================"

# Check if we have SSH access (optional - for manual deployment)
if [ -n "$DEPLOY_HOST" ]; then
    echo "Deploying to: $DEPLOY_HOST"
    
    # Copy docker-compose and .env to server (simplified - adjust as needed)
    # scp docker-compose.yml .env $DEPLOY_HOST:/opt/fintrack/
    
    # SSH and deploy (example - adjust based on your setup)
    # ssh $DEPLOY_HOST "cd /opt/fintrack && docker-compose pull && docker-compose up -d"
    
    echo -e "${YELLOW}⚠️  SSH deployment requires manual configuration${NC}"
    echo "Add DEPLOY_HOST to .env to enable SSH deployment"
fi

# Local deployment
echo ""
echo -e "${BLUE}🔄 Starting local services...${NC}"
echo "======================================"

# Stop existing containers
$COMPOSE_CMD down

# Start services
$COMPOSE_CMD up -d

# Wait for services to be ready
echo -e "${BLUE}⏳ Waiting for services to start...${NC}"
sleep 10

# Health checks
echo -e "${BLUE}🔍 Running health checks...${NC}"
echo "======================================"

# Check backend
if $COMPOSE_CMD ps backend 2>/dev/null | grep -q Up; then
    echo -e "${GREEN}✓ Backend container running${NC}"
    
    # Test backend API
    if curl -s http://localhost:3000/ > /dev/null; then
        echo -e "${GREEN}✓ Backend API responding${NC}"
    else
        echo -e "${YELLOW}⚠️  Backend API not responding (may still be starting)${NC}"
    fi
else
    echo -e "${RED}❌ Backend container not running${NC}"
fi

# Check frontend
if $COMPOSE_CMD ps frontend 2>/dev/null | grep -q Up; then
    echo -e "${GREEN}✓ Frontend container running${NC}"
    
    # Test frontend
    if curl -s http://localhost:8080/ > /dev/null; then
        echo -e "${GREEN}✓ Frontend responding${NC}"
    else
        echo -e "${YELLOW}⚠️  Frontend not responding (may still be starting)${NC}"
    fi
else
    echo -e "${RED}❌ Frontend container not running${NC}"
fi

# Check bot (if token provided)
if [ -n "$BOT_TOKEN" ] && [ "$BOT_TOKEN" != "your_telegram_bot_token_here" ]; then
    if $COMPOSE_CMD ps bot 2>/dev/null | grep -q Up; then
        echo -e "${GREEN}✓ Bot container running${NC}"
    else
        echo -e "${YELLOW}⚠️  Bot container not running (check .env for BOT_TOKEN)${NC}"
    fi
else
    echo -e "${YELLOW}⚠️  Bot token not configured - skipping bot service${NC}"
fi

# Summary
echo ""
echo "======================================"
echo -e "${GREEN}✅ Deployment Complete!${NC}"
echo "======================================"
echo ""
echo -e "${BLUE}Access Points:${NC}"
echo -e "  • Frontend:    ${GREEN}http://localhost:8080${NC}"
echo -e "  • Backend API: ${GREEN}http://localhost:3000${NC}"
echo -e "  • Documentation: ${GREEN}http://localhost:8080 (see README)${NC}"
echo ""
echo -e "${BLUE}Domain (Cloudflare):${NC}"
echo -e "  • fintrack.quantumheronlabs.com (proxied to 15.204.238.106)"
echo ""
echo -e "${YELLOW}Next Steps:${NC}"
echo "1. Configure Cloudflare SSL/TLS settings"
echo "2. Update DNS records if needed"
echo "3. Configure SSL certificates for production"
echo "4. Set up monitoring and logging"
echo ""
echo -e "${BLUE}Useful Commands:${NC}"
echo "  • View logs:      $COMPOSE_CMD logs -f"
echo "  • Stop services:  $COMPOSE_CMD down"
echo "  • Restart:        $COMPOSE_CMD restart"
echo "  • View status:    $COMPOSE_CMD ps"
echo ""

# Create a deployment info file
cat > deployment-info.txt << EOF
FinTrack Deployment Info
========================
Date: $(date)
Domain: fintrack.quantumheronlabs.com
Cloudflare IP: 15.204.238.106 (Proxied)

Services:
- Backend: localhost:3000
- Frontend: localhost:8080

Status: $($COMPOSE_CMD ps 2>/dev/null | grep -E "Up|running" | wc -l) services running

Next: Configure Cloudflare SSL and DNS settings
EOF

echo -e "${BLUE}📋 Deployment info saved to: deployment-info.txt${NC}"
echo ""
