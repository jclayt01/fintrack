#!/bin/bash

# FinTrack Cloudflare Tunnel Setup Script

echo "🔧 Setting up Cloudflare Tunnel for FinTrack"
echo "=============================================="

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m'

# Variables
TUNNEL_ID="e000df9c-7fcf-4487-a551-177fd63c47b7"
DOMAIN="fintrack.quantumheronlabs.com"

echo -e "${YELLOW}Step 1: Configure Tunnel${NC}"
cat > /home/debian/.cloudflared/config.yml << EOF
tunnel: ${TUNNEL_ID}
credentials-file: /home/debian/.cloudflared/${TUNNEL_ID}.json

ingress:
  - hostname: ${DOMAIN}
    service: http://localhost:80
  - service: http_status:404
EOF

echo -e "${GREEN}✓ Configuration created${NC}"

echo -e "${YELLOW}Step 2: Route DNS${NC}"
echo "First, remove the existing A record for ${DOMAIN} in Cloudflare Dashboard"
echo "Then run: cloudflared tunnel route dns fintrack-tunnel ${DOMAIN}"
echo ""

read -p "Have you removed the A record? (y/n): " -n 1 -r
echo
if [[ $REPLY =~ ^[Yy]$ ]]; then
    cloudflared tunnel route dns fintrack-tunnel ${DOMAIN}
    if [ $? -eq 0 ]; then
        echo -e "${GREEN}✓ DNS routed to tunnel${NC}"
    else
        echo -e "${RED}✗ DNS routing failed${NC}"
        exit 1
    fi
else
    echo -e "${YELLOW}Please remove the A record first, then run this script again${NC}"
    exit 1
fi

echo -e "${YELLOW}Step 3: Run Tunnel${NC}"
echo "Starting tunnel in background..."
cloudflared tunnel run ${TUNNEL_ID} &
TUNNEL_PID=$!

# Wait a moment for tunnel to start
sleep 5

echo -e "${GREEN}✓ Tunnel started (PID: ${TUNNEL_PID})${NC}"

echo -e "${YELLOW}Step 4: Test${NC}"
echo "Testing connection to ${DOMAIN}..."
curl -s --connect-timeout 10 https://${DOMAIN} > /tmp/test.html

if grep -q "FinTrack" /tmp/test.html; then
    echo -e "${GREEN}✅ SUCCESS! Cloudflare Tunnel is working!${NC}"
    echo ""
    echo "🎉 Your FinTrack PWA is now live at:"
    echo "   https://${DOMAIN}"
    echo ""
else
    echo -e "${RED}❌ Test failed. Check tunnel logs.${NC}"
    echo "View logs: cloudflared tunnel run ${TUNNEL_ID}"
fi

echo -e "${YELLOW}Step 5: Create Systemd Service (Optional)${NC}"
read -p "Create systemd service for auto-start? (y/n): " -n 1 -r
echo
if [[ $REPLY =~ ^[Yy]$ ]]; then
    sudo tee /etc/systemd/system/cloudflared.service > /dev/null << SERVICEEOF
[Unit]
Description=Cloudflare Tunnel
After=network.target

[Service]
Type=simple
User=root
ExecStart=/usr/local/bin/cloudflared tunnel run ${TUNNEL_ID}
Restart=always

[Install]
WantedBy=multi-user.target
SERVICEEOF

    sudo systemctl daemon-reload
    sudo systemctl enable cloudflared
    sudo systemctl start cloudflared
    echo -e "${GREEN}✓ Systemd service created and started${NC}"
fi

echo ""
echo "=============================================="
echo -e "${GREEN}✅ Tunnel Setup Complete!${NC}"
echo "=============================================="
echo ""
echo "Your FinTrack PWA is now accessible at:"
echo "  https://${DOMAIN}"
echo ""
echo "Manage the tunnel:"
echo "  • View logs: sudo journalctl -u cloudflared -f"
echo "  • Stop: sudo systemctl stop cloudflared"
echo "  • Restart: sudo systemctl restart cloudflared"
echo ""
echo "To see tunnel info:"
echo "  cloudflared tunnel info fintrack-tunnel"
echo ""
