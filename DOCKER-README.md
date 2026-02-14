# FinTrack Docker Deployment Guide

Deploy FinTrack PWA using Docker containers with Cloudflare integration.

## Prerequisites

### System Requirements
- Docker 20.10+ (Community Edition)
- Docker Compose 2.0+
- 2GB RAM minimum, 4GB recommended
- Ports 80/443 available (or use Cloudflare Tunnel)

### Cloudflare Setup (Completed ✅)
- Domain: `fintrack.quantumheronlabs.com`
- DNS Record: A `fintrack` → `15.204.238.106` (Proxied)
- SSL/TLS Mode: Full (Strict) recommended

## Quick Start

### 1. Initial Setup

```bash
# Navigate to FinTrack directory
cd /home/debian/.openclaw/workspace/FinTrack

# Copy environment template and edit
cp .env.example .env

# Edit .env with your values
nano .env
```

### 2. Configure Environment

Add these values to your `.env` file:

```bash
# Telegram Bot (optional - get from @BotFather)
BOT_TOKEN=your_telegram_bot_token_here

# Domain Configuration
DOMAIN=fintrack.quantumheronlabs.com

# Security Keys (generate with: openssl rand -base64 32)
JWT_SECRET=your_64+_character_random_string_here
TELEGRAM_BOT_SECRET=another_random_string_here

# Deployment Settings
NODE_ENV=production
```

### 3. Build and Deploy

```bash
# Build all Docker images
docker-compose build

# Start services
docker-compose up -d

# View logs
docker-compose logs -f
```

### 4. Verify Deployment

```bash
# Check running containers
docker-compose ps

# Test backend API
curl http://localhost:3000/

# Test frontend
curl http://localhost:8080/
```

You should see:
- Backend: `{"status":"ok","name":"FinTrack API",...}`
- Frontend: HTML content of the PWA

## Cloudflare Configuration

### DNS Settings
Your current DNS is configured correctly:
- Type: A
- Name: fintrack
- Content: 15.204.238.106
- Proxy status: Proxied (Orange cloud)

### SSL/TLS Settings
In Cloudflare Dashboard:
1. Go to SSL/TLS → Overview
2. Set to **Full (Strict)** mode
3. Go to SSL/TLS → Edge Certificates
4. Enable "Always Use HTTPS"
5. Enable "Minimum TLS Version: 1.2"

### Firewall Rules (Optional)
Create firewall rules to protect your API:
- Rate limit API endpoints: 100 requests/minute per IP
- Block suspicious user agents
- Geo-block if needed

## Production Deployment Options

### Option 1: Direct Server (Current Setup)

```bash
# Start with production config
docker-compose -f docker-compose.production.yml up -d

# Scale frontend (if load increases)
docker-compose -f docker-compose.production.yml up -d --scale frontend=2
```

### Option 2: Cloudflare Tunnel (No Port Forwarding)

If you don't want to expose ports directly:

```bash
# Install cloudflared
curl -L https://pkg.cloudflare.com/cloudflared.deb -o cloudflared.deb
sudo dpkg -i cloudflared.deb

# Login to Cloudflare
cloudflared tunnel login

# Create tunnel
cloudflared tunnel create fintrack-tunnel

# Configure tunnel (create ~/.cloudflared/config.yml)
cat > ~/.cloudflared/config.yml << EOF
tunnel: <your-tunnel-id>
credentials-file: /root/.cloudflared/<your-tunnel-id>.json
ingress:
  - hostname: fintrack.quantumheronlabs.com
    service: http://localhost:8080
  - hostname: api.fintrack.quantumheronlabs.com
    service: http://localhost:3000
  - service: http_status:404
EOF

# Route domain to tunnel
cloudflared tunnel route dns fintrack-tunnel fintrack.quantumheronlabs.com

# Run tunnel
cloudflared tunnel run fintrack-tunnel
```

### Option 3: Reverse Proxy with SSL

If you want to handle SSL yourself:

1. Get SSL certificates (Let's Encrypt):
```bash
# Install certbot
sudo apt-get install certbot

# Get certificate
sudo certbot certonly --standalone -d fintrack.quantumheronlabs.com

# Copy certificates
sudo cp /etc/letsencrypt/live/fintrack.quantumheronlabs.com/fullchain.pem ./ssl/
sudo cp /etc/letsencrypt/live/fintrack.quantumheronlabs.com/privkey.pem ./ssl/
```

2. Update docker-compose.production.yml to use SSL:
```yaml
# Uncomment SSL section in nginx config
# ssl_certificate /etc/nginx/ssl/cert.pem;
# ssl_certificate_key /etc/nginx/ssl/key.pem;
```

## Monitoring & Maintenance

### View Logs
```bash
# All logs
docker-compose logs -f

# Specific service
docker-compose logs -f backend
docker-compose logs -f frontend

# Follow logs with timestamps
docker-compose logs -f --timestamps
```

### Restart Services
```bash
# Restart all
docker-compose restart

# Restart specific service
docker-compose restart backend

# Full restart
docker-compose down && docker-compose up -d
```

### Update Services
```bash
# Pull latest images
docker-compose pull

# Rebuild and restart
docker-compose up -d --build --force-recreate
```

### Backup Data
```bash
# Run backup script
./backup.sh

# Automated backup (add to crontab)
# 0 2 * * * cd /home/debian/.openclaw/workspace/FinTrack && ./backup.sh cron
```

### View System Resources
```bash
# Container stats
docker stats

# Disk usage
df -h

# Memory usage
free -h
```

## Troubleshooting

### Services Won't Start
```bash
# Check port availability
sudo netstat -tulnp | grep -E '80|443|3000|8080'

# Check for port conflicts
sudo lsof -i :80
sudo lsof -i :443

# View detailed logs
docker-compose logs --tail=100 backend
```

### SSL/Certificate Issues
- Cloudflare: Ensure SSL mode is "Full (Strict)"
- Self-signed: Add exception in browser or use Cloudflare Tunnel
- Let's Encrypt: Ensure domain resolves correctly

### API Connection Issues
```bash
# Test backend connectivity from frontend container
docker-compose exec frontend curl http://backend:3000/

# Check network connectivity
docker-compose exec backend ping frontend

# View network configuration
docker network inspect fintrack-fintrack-network
```

### Database/Data Issues
```bash
# Check data volume
docker-compose exec backend ls -la /app/data

# Fix permissions
sudo chown -R 1000:1000 ./backend/data

# View file contents
docker-compose exec backend cat /app/data/transactions.json
```

### Telegram Bot Issues
```bash
# Check bot token
echo $BOT_TOKEN

# Test bot connectivity
docker-compose exec bot node -e "console.log('Bot test')"

# View bot logs
docker-compose logs -f bot
```

## Performance Tuning

### Nginx Optimization
```nginx
# Increase worker connections
worker_connections 4096;

# Enable keepalive
keepalive_timeout 65s;
keepalive_requests 10000;

# Buffer sizes
client_body_buffer_size 128k;
client_max_body_size 10M;
```

### Docker Resource Limits
```yaml
# In docker-compose.yml
deploy:
  resources:
    limits:
      cpus: '0.5'
      memory: 512M
    reservations:
      cpus: '0.1'
      memory: 128M
```

### Database Optimization
If using PostgreSQL:
```sql
-- Increase shared_buffers
ALTER SYSTEM SET shared_buffers = '256MB';

-- Enable query logging for slow queries
ALTER SYSTEM SET log_min_duration_statement = 1000;
```

## Security Checklist

- [ ] Use strong JWT secret (32+ characters)
- [ ] Enable Cloudflare WAF rules
- [ ] Set up rate limiting
- [ ] Regular security updates
- [ ] Backup data daily
- [ ] Monitor logs for suspicious activity
- [ ] Use HTTPS only (redirect HTTP)
- [ ] Secure API keys in environment variables
- [ ] Limit exposed ports (use firewall)
- [ ] Regular security scans

## Cost Optimization

### Cloudflare Free Tier (Sufficient)
- 100,000 requests/day
- 10GB bandwidth/month
- Free SSL certificates
- DDoS protection included

### Server Requirements
- 1 vCPU, 2GB RAM (minimum)
- 20GB SSD storage
- ~$5-10/month (DigitalOcean, AWS Lightsail, etc.)

## Scaling Guide

### Current Setup (Personal Use)
- 1 frontend container
- 1 backend container
- 1 bot container (optional)
- Handles up to ~100 users

### Small Team (10-50 users)
```bash
# Scale frontend
docker-compose up -d --scale frontend=2

# Add Redis for caching
# Add PostgreSQL for better performance
```

### Production (50+ users)
- Multiple backend instances behind load balancer
- PostgreSQL instead of SQLite
- Redis for caching and sessions
- CDN for static assets
- Monitoring with Prometheus/Grafana

## Support

For issues:
1. Check logs: `docker-compose logs -f`
2. Verify Cloudflare settings
3. Test locally first
4. Review Docker stats: `docker stats`

---

**Deployment Date**: $(date)  
**Domain**: fintrack.quantumheronlabs.com  
**Server**: 15.204.238.106 (Cloudflare proxied)

*Document version: 1.0.0*  
*Last updated: 2026-02-02*