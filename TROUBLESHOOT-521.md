# Troubleshooting Cloudflare 521 Error

## Error Code: 521
**Meaning**: Cloudflare cannot connect to your origin server.

## Current Status
- ✅ DNS correctly points to Cloudflare (172.67.194.216, 104.21.36.139)
- ✅ Nginx listening on port 80 (0.0.0.0:80)
- ✅ Services running (Backend: 3000, Frontend: 8080)
- ✅ Local firewall (UFW) configured with Cloudflare IP ranges
- ✅ Public IP accessible: http://15.204.238.106

## Most Likely Cause: Cloud Provider Firewall

### Check Your Cloud Provider Console

**If using AWS (EC2):**
1. Go to EC2 → Security Groups
2. Find the security group attached to your instance
3. Add Inbound Rules:
   - Type: Custom TCP
   - Port Range: 80
   - Source: 0.0.0.0/0 (or Cloudflare IPs: 172.67.0.0/16, 104.21.0.0/16)
4. Add Inbound Rules for HTTPS (443) as well

**If using DigitalOcean:**
1. Go to Networking → Firewalls
2. Create or edit firewall rules
3. Add Inbound Rules:
   - Type: HTTP
   - Ports: 80
   - Sources: All IPv4, All IPv6
4. Add HTTPS (443) as well

**If using Google Cloud:**
1. Go to VPC Network → Firewall
2. Create firewall rule:
   - Targets: All instances in network
   - Source filter: 0.0.0.0/0
   - Protocols/ports: tcp:80, tcp:443

**If using Azure:**
1. Go to Networking → Network Security Group
2. Add inbound security rule:
   - Destination port ranges: 80, 443
   - Source: Any
   - Action: Allow

### Quick Test: Bypass Cloudflare

To confirm it's a cloud provider firewall issue:
```bash
# Test direct access to your server
curl -v http://15.204.238.106

# If this works but Cloudflare fails → Cloud provider firewall issue
# If this also fails → Server configuration issue
```

### Alternative: Use Cloudflare Tunnel (No Firewall Changes Needed)

If you can't modify cloud provider firewall, use Cloudflare Tunnel:

1. **Install cloudflared:**
   ```bash
   sudo curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o /usr/local/bin/cloudflared
   sudo chmod +x /usr/local/bin/cloudflared
   ```

2. **Authenticate with Cloudflare:**
   ```bash
   cloudflared tunnel login
   ```

3. **Create tunnel:**
   ```bash
   cloudflared tunnel create fintrack-tunnel
   ```

4. **Configure tunnel:**
   ```bash
   cat > ~/.cloudflared/config.yml << EOF
   tunnel: <your-tunnel-id>
   credentials-file: /root/.cloudflared/<your-tunnel-id>.json
   ingress:
     - hostname: fintrack.quantumheronlabs.com
       service: http://localhost:80
     - service: http_status:404
   EOF
   ```

5. **Route DNS to tunnel:**
   ```bash
   cloudflared tunnel route dns fintrack-tunnel fintrack.quantumheronlabs.com
   ```

6. **Run tunnel:**
   ```bash
   cloudflared tunnel run fintrack-tunnel
   ```

### Firewall Rules to Add (if you have access)

Add these Cloudflare IP ranges to your cloud provider firewall:

**IPv4 Ranges:**
- 173.245.48.0/20
- 103.21.244.0/22
- 103.22.200.0/22
- 103.31.4.0/22
- 141.101.64.0/18
- 190.93.240.0/20
- 188.114.96.0/20
- 197.234.240.0/22
- 198.41.128.0/17
- 104.16.0.0/13
- 104.21.0.0/16
- 172.67.0.0/16

**IPv6 Ranges:**
- 2400:cb00::/32
- 2606:4700::/32
- 2803:f800::/32
- 2405:b500::/32
- 2405:8100::/32
- 2a06:98c0::/29
- 2c0f:2b80::/32

### Cloudflare SSL/TLS Settings

Also verify in Cloudflare Dashboard:
- **SSL/TLS → Overview**: Full (Strict)
- **Edge Certificates**: Always Use HTTPS enabled
- **Origin Certificates**: Optional, but can help with SSL verification

### Nginx Configuration Check

Your Nginx config should have:
```nginx
server {
    listen 80;
    server_name fintrack.quantumheronlabs.com;
    
    location / {
        proxy_pass http://localhost:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
    
    location /api/ {
        proxy_pass http://localhost:3000/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

### Log Analysis

Check if Cloudflare is even reaching your server:
```bash
# Watch access logs in real-time
sudo tail -f /var/log/nginx/access.log

# Try accessing via Cloudflare URL in another terminal
# If no logs appear, Cloudflare isn't reaching your server
```

### Emergency Fix: Switch to "DNS Only" (No Proxy)

If you need immediate access:
1. In Cloudflare, change the proxy status to "DNS only" (gray cloud)
2. Update your firewall to allow all traffic on port 80/443
3. Wait 5 minutes for propagation
4. Test: `http://fintrack.quantumheronlabs.com` (note: no SSL)

**Warning**: This exposes your origin IP and doesn't use Cloudflare's security features.

### Common Issues

1. **Cloud Provider Firewall**: Most common cause - check security groups
2. **Rate Limiting**: Cloudflare might be rate-limited if too many requests
3. **DNS Propagation**: Wait 5-10 minutes after changes
4. **Multiple Proxies**: Ensure only one proxy (Cloudflare) is between client and server

### Get Help

If these steps don't work:
1. Check cloud provider logs (AWS CloudWatch, DigitalOcean Logs, etc.)
2. Contact cloud provider support with your IP: 15.204.238.106
3. Provide error code: 521
4. Mention you've added all Cloudflare IP ranges to firewall

### Quick Status Check

```bash
# Check if services are running
docker compose -f docker-compose.yml ps

# Check Nginx status
sudo systemctl status nginx

# Check firewall
sudo ufw status

# Test direct access
curl -s http://15.204.238.106 | head -5

# Check DNS resolution
dig +short fintrack.quantumheronlabs.com
```

---

**Summary**: The 521 error almost always means Cloudflare can't reach your origin server due to a firewall blocking Cloudflare's IPs. Check your cloud provider's security group/firewall settings and add the Cloudflare IP ranges listed above.