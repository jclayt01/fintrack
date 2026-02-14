#!/bin/bash

# FinTrack Manual Setup Test Script
# Tests all services after manual setup

echo "🧪 Testing FinTrack Setup"
echo "======================================"

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m'

# Test 1: Check Docker containers
echo -e "${YELLOW}1. Checking Docker containers...${NC}"
if docker ps | grep -q fintrack-backend && docker ps | grep -q fintrack-frontend; then
    echo -e "${GREEN}  ✓ Backend and Frontend containers running${NC}"
else
    echo -e "${RED}  ❌ Containers not running${NC}"
    exit 1
fi

# Test 2: Check Nginx
echo -e "${YELLOW}2. Checking Nginx...${NC}"
if systemctl is-active --quiet nginx; then
    echo -e "${GREEN}  ✓ Nginx is running${NC}"
else
    echo -e "${RED}  ❌ Nginx not running${NC}"
    exit 1
fi

# Test 3: Test backend API directly
echo -e "${YELLOW}3. Testing Backend API (port 3000)...${NC}"
if curl -s http://localhost:3000/ | grep -q "FinTrack"; then
    echo -e "${GREEN}  ✓ Backend API responding${NC}"
else
    echo -e "${RED}  ❌ Backend API not responding${NC}"
fi

# Test 4: Test frontend directly
echo -e "${YELLOW}4. Testing Frontend (port 8080)...${NC}"
if curl -s http://localhost:8080/ | grep -q "FinTrack"; then
    echo -e "${GREEN}  ✓ Frontend responding${NC}"
else
    echo -e "${RED}  ❌ Frontend not responding${NC}"
fi

# Test 5: Test reverse proxy (localhost)
echo -e "${YELLOW}5. Testing Reverse Proxy (localhost:80)...${NC}"
if curl -s http://localhost/ | grep -q "FinTrack"; then
    echo -e "${GREEN}  ✓ Reverse proxy working (localhost)${NC}"
else
    echo -e "${RED}  ❌ Reverse proxy not working${NC}"
fi

# Test 6: Test from public IP
echo -e "${YELLOW}6. Testing from Public IP (15.204.238.106)...${NC}"
PUBLIC_IP="15.204.238.106"
if curl -s --connect-timeout 5 http://$PUBLIC_IP/ | grep -q "FinTrack"; then
    echo -e "${GREEN}  ✓ Public access working${NC}"
else
    echo -e "${RED}  ❌ Public access not working${NC}"
fi

# Test 7: Test API via proxy
echo -e "${YELLOW}7. Testing API via proxy...${NC}"
if curl -s http://localhost/api/ | grep -q "FinTrack"; then
    echo -e "${GREEN}  ✓ API proxy working${NC}"
else
    echo -e "${YELLOW}  ⚠️  API response (may be expected)${NC}"
fi

# Test 8: Check firewall
echo -e "${YELLOW}8. Checking Firewall...${NC}"
if sudo ufw status | grep -q "80/tcp.*ALLOW"; then
    echo -e "${GREEN}  ✓ Port 80 allowed${NC}"
else
    echo -e "${RED}  ❌ Port 80 not allowed${NC}"
fi

if sudo ufw status | grep -q "443/tcp.*ALLOW"; then
    echo -e "${GREEN}  ✓ Port 443 allowed${NC}"
else
    echo -e "${RED}  ❌ Port 443 not allowed${NC}"
fi

# Summary
echo ""
echo "======================================"
echo -e "${GREEN}✅ Setup Test Complete${NC}"
echo "======================================"
echo ""
echo "Services Status:"
echo "  Backend API:    http://localhost:3000"
echo "  Frontend PWA:   http://localhost:8080"
echo "  Reverse Proxy:  http://localhost (→ frontend)"
echo "  Public IP:      http://15.204.238.106"
echo ""
echo "Next Steps:"
echo "1. Cloudflare DNS should point to: 15.204.238.106"
echo "2. Test Cloudflare URL: https://fintrack.quantumheronlabs.com"
echo "3. Configure SSL/TLS in Cloudflare: Full (Strict)"
echo ""
echo "Manage Services:"
echo "  • View logs: docker compose -f docker-compose.yml logs -f"
echo "  • Stop: docker compose -f docker-compose.yml down"
echo "  • Restart: docker compose -f docker-compose.yml restart"
echo "  • Nginx logs: sudo tail -f /var/log/nginx/access.log"
echo ""
