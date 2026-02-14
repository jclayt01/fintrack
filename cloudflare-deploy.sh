#!/bin/bash

# FinTrack Cloudflare Deployment Script
# Automated deployment with Cloudflare integration

set -e

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

# Configuration
DOMAIN="fintrack.quantumheronlabs.com"
IP="15.204.238.106"
COMPOSE_FILE="docker-compose.production.yml"

echo -e "${BLUE}☁️  FinTrack Cloudflare Deployment${NC}"
echo "======================================"

# Load environment
if [ -f ".env" ]; then
    echo -e "${GREEN}✓ Loading environment from .env${NC}"
    set -a
    source .env
    set +a
else
    echo -e "${RED}❌ .env file not found. Run ./deploy.sh first.${NC}"
    exit 1
fi

# Step 1: Verify Cloudflare DNS
echo ""
echo -e "${BLUE}Step 1: Verifying Cloudflare DNS${NC}"
echo "--------------------------------------"

# Check if domain resolves (try multiple methods)
DNS_CHECK=""
if command -v dig &> /dev/null; then
    DNS_CHECK=$(dig +short $DOMAIN 2>/dev/null)
elif command -v nslookup &> /dev/null; then
    DNS_CHECK=$(nslookup $DOMAIN 2>/dev/null | grep -A1 "Name:" | tail -1 | awk '{print $2}')
elif command -v host &> /dev/null; then
    DNS_CHECK=$(host $DOMAIN 2>/dev/null | grep "has address" | head -1 | awk '{print $4}')
else
    echo -e "${YELLOW}⚠️  No DNS tools available (dig, nslookup, host)${NC}"
    echo "  Installing dnsutils for future checks..."
    if command -v apt-get &> /dev/null; then
        sudo apt-get update && sudo apt-get install -y dnsutils
        DNS_CHECK=$(dig +short $DOMAIN 2>/dev/null)
    fi
fi

if echo "$DNS_CHECK" | grep -q "$IP"; then
    echo -e "${GREEN}✓ DNS is correctly configured${NC}"
    echo "  Domain: $DOMAIN"
    echo "  Points to: $IP (Cloudflare proxied)"
else
    echo -e "${YELLOW}⚠️  DNS resolution check failed or incomplete${NC}"
    echo "  Expected: $DOMAIN → $IP"
    if [ -n "$DNS_CHECK" ]; then
        echo "  Current: $DNS_CHECK"
    else
        echo "  Current: Could not resolve (DNS tools may be installing)"
    fi
    echo ""
    echo -e "${YELLOW}  Please verify Cloudflare DNS settings:${NC}"
    echo "  1. Login to Cloudflare Dashboard"
    echo "  2. Go to DNS → Records"
    echo "  3. Ensure A record exists:"
    echo "     - Type: A"
    echo "     - Name: fintrack"
    echo "     - Content: $IP"
    echo "     - Proxy status: Proxied (Orange cloud)"
    echo ""
    read -p "  Continue anyway? (y/n): " -n 1 -r
    echo
    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        exit 1
    fi
fi

# Step 2: Check server IP
echo ""
echo -e "${BLUE}Step 2: Verifying Server Configuration${NC}"
echo "--------------------------------------"

# Get current server IPv4 address
# Try multiple methods to get IPv4
CURRENT_IPV4=$(curl -4 -s ifconfig.co 2>/dev/null || curl -4 -s ifconfig.me 2>/dev/null || curl -4 -s ipinfo.io/ip 2>/dev/null || echo "Unknown")

# Also check what the server reports
echo -e "${YELLOW}  Server network info:${NC}"
ip addr show | grep -E "inet " | head -5

if [ "$CURRENT_IPV4" = "$IP" ]; then
    echo -e "${GREEN}✓ Server IP matches DNS configuration${NC}"
    echo "  Server IPv4: $CURRENT_IPV4"
    echo "  Configured IP: $IP"
else
    echo -e "${YELLOW}⚠️  IP mismatch detected${NC}"
    echo "  Current server IPv4: $CURRENT_IPV4"
    echo "  Expected IP: $IP"
    echo ""
    
    # Check if port 80/443 are listening locally
    echo -e "${YELLOW}  Checking local services...${NC}"
    if sudo netstat -tulnp 2>/dev/null | grep -E ":80|:443" > /dev/null; then
        echo -e "${GREEN}  ✓ Services are listening on ports 80/443${NC}"
        sudo netstat -tulnp 2>/dev/null | grep -E ":80|:443"
    else
        echo -e "${RED}  ❌ No services listening on ports 80/443${NC}"
        echo "  This likely means services aren't started yet"
    fi
    
    echo ""
    echo "  Options:"
    echo "  1. Update Cloudflare DNS to point to current IP ($CURRENT_IPV4)"
    echo "  2. Keep current DNS (maybe it's correct but not propagated yet)"
    echo "  3. Check firewall rules"
    echo ""
    read -p "  Continue with deployment? (y/n): " -n 1 -r
    echo
    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        exit 1
    fi
fi

# Step 3: Check ports
echo ""
echo -e "${BLUE}Step 3: Verifying Port Configuration${NC}"
echo "--------------------------------------"

# Check if ports are listening locally
echo -e "${YELLOW}  Checking local port listeners...${NC}"

# Check for port 80
if sudo ss -tlnp 2>/dev/null | grep -q ":80 " || sudo netstat -tlnp 2>/dev/null | grep -q ":80 "; then
    echo -e "${GREEN}  ✓ Port 80 has a listening service${NC}"
else
    echo -e "${YELLOW}  ⚠️  No service listening on port 80${NC}"
    echo "  Services will be started by Docker Compose"
fi

# Check for port 443
if sudo ss -tlnp 2>/dev/null | grep -q ":443 " || sudo netstat -tlnp 2>/dev/null | grep -q ":443 "; then
    echo -e "${GREEN}  ✓ Port 443 has a listening service${NC}"
else
    echo -e "${YELLOW}  ⚠️  No service listening on port 443${NC}"
    echo "  Services will be started by Docker Compose"
fi

# Check firewall (ufw)
if command -v ufw &> /dev/null; then
    echo -e "${YELLOW}  Checking firewall (ufw)...${NC}"
    if sudo ufw status | grep -q "80.*ALLOW"; then
        echo -e "${GREEN}  ✓ Port 80 allowed by firewall${NC}"
    else
        echo -e "${YELLOW}  ⚠️  Port 80 not explicitly allowed (may be okay if default policy allows)${NC}"
    fi
    
    if sudo ufw status | grep -q "443.*ALLOW"; then
        echo -e "${GREEN}  ✓ Port 443 allowed by firewall${NC}"
    else
        echo -e "${YELLOW}  ⚠️  Port 443 not explicitly allowed (may be okay if default policy allows)${NC}"
    fi
fi

# Note about Docker's port management
echo -e "${YELLOW}  Note: Docker will manage port exposure${NC}"
echo "  Ports 80/443 will be mapped by docker-compose"
echo "  Ensure no other services are using these ports"

# Step 4: Build and deploy
echo ""
echo -e "${BLUE}Step 4: Building and Deploying${NC}"
echo "--------------------------------------"

# Detect Docker Compose command
if command -v docker-compose &> /dev/null; then
    COMPOSE_CMD="docker-compose"
elif docker compose version &> /dev/null; then
    COMPOSE_CMD="docker compose"
else
    echo -e "${RED}  ❌ Docker Compose not found${NC}"
    echo "  Installing docker-compose-plugin..."
    if command -v apt-get &> /dev/null; then
        sudo apt-get update
        sudo apt-get install -y docker-compose-plugin
        COMPOSE_CMD="docker compose"
    else
        echo "  Please install Docker Compose manually"
        exit 1
    fi
fi

echo -e "${GREEN}  ✓ Using: $COMPOSE_CMD${NC}"

echo -e "${YELLOW}  Building Docker images...${NC}"
if $COMPOSE_CMD -f $COMPOSE_FILE build; then
    echo -e "${GREEN}  ✓ Build successful${NC}"
else
    echo -e "${RED}  ❌ Build failed${NC}"
    exit 1
fi

echo -e "${YELLOW}  Starting services...${NC}"
if $COMPOSE_CMD -f $COMPOSE_FILE up -d; then
    echo -e "${GREEN}  ✓ Services started${NC}"
else
    echo -e "${RED}  ❌ Failed to start services${NC}"
    exit 1
fi

# Step 5: Health checks
echo ""
echo -e "${BLUE}Step 5: Running Health Checks${NC}"
echo "--------------------------------------"

# Wait for services
echo -e "${YELLOW}  Waiting for services to be ready...${NC}"
sleep 15

# Check backend
echo -e "${YELLOW}  Checking backend API...${NC}"
if curl -s http://localhost:3000/ | grep -q "FinTrack"; then
    echo -e "${GREEN}  ✓ Backend API is responding${NC}"
else
    echo -e "${RED}  ❌ Backend API not responding${NC}"
    echo "  Logs:"
    $COMPOSE_CMD -f $COMPOSE_FILE logs backend | tail -10
fi

# Check frontend
echo -e "${YELLOW}  Checking frontend...${NC}"
if curl -s http://localhost:8080/ | grep -q "FinTrack"; then
    echo -e "${GREEN}  ✓ Frontend is responding${NC}"
else
    echo -e "${RED}  ❌ Frontend not responding${NC}"
    echo "  Logs:"
    $COMPOSE_CMD -f $COMPOSE_FILE logs frontend | tail -10
fi

# Step 6: Configure Cloudflare SSL
echo ""
echo -e "${BLUE}Step 6: Cloudflare SSL Configuration${NC}"
echo "--------------------------------------"

echo -e "${YELLOW}  Ensure these settings in Cloudflare:${NC}"
echo ""
echo -e "${GREEN}  DNS Settings:${NC}"
echo "    • Type: A"
echo "    • Name: fintrack"
echo "    • Content: $IP"
echo "    • Proxy status: Proxied (Orange cloud)"
echo ""
echo -e "${GREEN}  SSL/TLS Settings:${NC}"
echo "    • Overview: Full (Strict)"
echo "    • Edge Certificates: Enable 'Always Use HTTPS'"
echo "    • Edge Certificates: Minimum TLS version 1.2"
echo ""
echo -e "${GREEN}  Page Rules (optional):${NC}"
echo "    • URL: http://*${DOMAIN}/*"
echo "    • Setting: Forwarding URL (HTTPS)"
echo "    • Status Code: 301 Permanent Redirect"
echo ""
echo -e "${GREEN}  Security (optional):${NC}"
echo "    • WAF: Enable Managed Rules"
echo "    • Rate Limiting: 100 requests/min per IP"
echo "    • DDoS Protection: Automatic (enabled)"
echo ""

# Step 7: Test Cloudflare URL
echo ""
echo -e "${BLUE}Step 7: Testing Cloudflare URL${NC}"
echo "--------------------------------------"

echo -e "${YELLOW}  Testing: https://$DOMAIN${NC}"
if curl -s -I "https://$DOMAIN" 2>/dev/null | head -1 | grep -q "200"; then
    echo -e "${GREEN}  ✓ Cloudflare URL is working${NC}"
    echo "  🎉 Your FinTrack PWA is live at:"
    echo "  https://$DOMAIN"
else
    echo -e "${YELLOW}  ⚠️  Cloudflare URL not responding yet${NC}"
    echo "  This may take a few minutes to propagate"
    echo "  Check: https://$DOMAIN"
    echo ""
    echo -e "${YELLOW}  Troubleshooting:${NC}"
    echo "  1. Verify Cloudflare SSL is Full (Strict)"
    echo "  2. Check DNS has propagated (dig +short $DOMAIN)"
    echo "  3. Ensure ports 80/443 are open on server"
    echo "  4. Wait 5-10 minutes for Cloudflare propagation"
fi

# Step 8: Create deployment summary
echo ""
echo -e "${BLUE}Step 8: Deployment Summary${NC}"
echo "--------------------------------------"

cat > deployment-summary.md << EOF
# FinTrack Deployment Summary
**Date**: $(date)
**Domain**: $DOMAIN
**Server IPv4**: $CURRENT_IPV4
**Cloudflare IP**: $IP

## Status
- Backend: $($COMPOSE_CMD -f $COMPOSE_FILE ps backend 2>/dev/null | grep Up | wc -l) container(s)
- Frontend: $($COMPOSE_CMD -f $COMPOSE_FILE ps frontend 2>/dev/null | grep Up | wc -l) container(s)
- Bot: $($COMPOSE_CMD -f $COMPOSE_FILE ps bot 2>/dev/null | grep Up | wc -l) container(s)

## Access URLs
- Frontend: http://localhost:8080
- Backend API: http://localhost:3000
- Cloudflare: https://$DOMAIN

## Cloudflare Configuration
- DNS: A record $DOMAIN → $IP (Proxied)
- SSL: Full (Strict)
- WAF: Enabled

## Next Steps
1. Verify Cloudflare SSL certificate is active
2. Test all endpoints
3. Set up monitoring
4. Configure backups
5. Enable Telegram bot (optional)

## Commands
- View logs: \`$COMPOSE_CMD -f $COMPOSE_FILE logs -f\`
- Stop services: \`$COMPOSE_CMD -f $COMPOSE_FILE down\`
- Restart: \`$COMPOSE_CMD -f $COMPOSE_FILE restart\`
- Backup: \`./backup.sh\`

## Support
- Documentation: DOCKER-README.md
- Logs: ./logs/
- Data: ./backend/data/
EOF

echo -e "${GREEN}✓ Deployment summary saved to: deployment-summary.md${NC}"

# Final output
echo ""
echo "======================================"
echo -e "${GREEN}✅ Cloudflare Deployment Complete!${NC}"
echo "======================================"
echo ""
echo -e "${BLUE}🌐 Your FinTrack PWA:${NC}"
echo -e "  Local: ${GREEN}http://localhost:8080${NC}"
echo -e "  Cloudflare: ${GREEN}https://$DOMAIN${NC}"
echo ""
echo -e "${BLUE}🔧 Manage Services:${NC}"
echo -e "  Logs: ${YELLOW}$COMPOSE_CMD -f $COMPOSE_FILE logs -f${NC}"
echo -e "  Stop: ${YELLOW}$COMPOSE_CMD -f $COMPOSE_FILE down${NC}"
echo -e "  Restart: ${YELLOW}$COMPOSE_CMD -f $COMPOSE_FILE restart${NC}"
echo -e "  Backup: ${YELLOW}./backup.sh${NC}"
echo ""
echo -e "${BLUE}📊 Monitoring:${NC}"
echo -e "  Status: ${YELLOW}$COMPOSE_CMD -f $COMPOSE_FILE ps${NC}"
echo -e "  Stats: ${YELLOW}docker stats${NC}"
echo -e "  Logs: ${YELLOW}tail -f ./logs/backend/*.log${NC}"
echo ""
echo -e "${BLUE}📋 Important Files:${NC}"
echo -e "  • ${GREEN}DOCKER-README.md${NC} - Complete Docker guide"
echo -e "  • ${GREEN}deployment-summary.md${NC} - This deployment"
echo -e "  • ${GREEN}.env${NC} - Environment variables"
echo -e "  • ${GREEN}backup.sh${NC} - Backup script"
echo ""
echo -e "${YELLOW}Next:${NC}"
echo "  1. Set up SSL certificates in Cloudflare"
echo "  2. Configure WAF rules if needed"
echo "  3. Test all endpoints"
echo "  4. Set up automated backups (crontab)"
echo ""
