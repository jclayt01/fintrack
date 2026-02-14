#!/bin/bash

# FinTrack Backup Script
# Creates regular backups of database and receipts

set -e  # Exit on error

# Configuration
BACKUP_DIR="./backups"
DATA_DIR="./backend/data"
RECEIPTS_DIR="./receipts"
RETENTION_DAYS=30
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_NAME="fintrack_backup_${TIMESTAMP}"

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m'

echo -e "${GREEN}🔒 FinTrack Backup Script${NC}"
echo "======================================"

# Create backup directory
mkdir -p "$BACKUP_DIR"
echo -e "${GREEN}✓ Backup directory ready${NC}"

# Function to create backup
create_backup() {
    local backup_file="${BACKUP_DIR}/${BACKUP_NAME}.tar.gz"
    
    echo -e "${YELLOW}📦 Creating backup: ${BACKUP_NAME}...${NC}"
    
    # Create temporary directory for backup
    local temp_dir=$(mktemp -d)
    
    # Copy data files
    if [ -d "$DATA_DIR" ]; then
        cp -r "$DATA_DIR" "$temp_dir/data"
        echo -e "${GREEN}  ✓ Data files copied${NC}"
    fi
    
    # Copy receipts if they exist
    if [ -d "$RECEIPTS_DIR" ]; then
        cp -r "$RECEIPTS_DIR" "$temp_dir/receipts"
        echo -e "${GREEN}  ✓ Receipts copied${NC}"
    fi
    
    # Create metadata file
    cat > "$temp_dir/backup.info" << EOF
FinTrack Backup
================
Date: $(date)
Timestamp: $TIMESTAMP
Version: 1.0.0
Data Size: $(du -sh "$temp_dir/data" 2>/dev/null || echo "0")
Receipts Size: $(du -sh "$temp_dir/receipts" 2>/dev/null || echo "0")
EOF
    
    # Create tar.gz archive
    tar -czf "$backup_file" -C "$temp_dir" .
    
    # Clean up temp directory
    rm -rf "$temp_dir"
    
    # Check backup file size
    local backup_size=$(du -h "$backup_file" | cut -f1)
    
    echo -e "${GREEN}✓ Backup created: ${backup_file}${NC}"
    echo -e "${GREEN}  Size: ${backup_size}${NC}"
    echo -e "${GREEN}  Timestamp: ${TIMESTAMP}${NC}"
    
    return 0
}

# Function to cleanup old backups
cleanup_old_backups() {
    echo -e "${YELLOW}🧹 Cleaning up old backups (older than ${RETENTION_DAYS} days)...${NC}"
    
    local deleted_count=0
    find "$BACKUP_DIR" -name "fintrack_backup_*.tar.gz" -type f -mtime +$RETENTION_DAYS | while read file; do
        rm -f "$file"
        deleted_count=$((deleted_count + 1))
        echo "  Deleted: $(basename "$file")"
    done
    
    if [ $deleted_count -eq 0 ]; then
        echo -e "${GREEN}  No old backups to clean up${NC}"
    else
        echo -e "${GREEN}  Cleaned up ${deleted_count} old backup(s)${NC}"
    fi
}

# Function to create SQLite backup (if using SQLite)
backup_sqlite() {
    if command -v sqlite3 >/dev/null 2>&1; then
        local db_file="$DATA_DIR/transactions.db"
        if [ -f "$db_file" ]; then
            local backup_sqlite="${BACKUP_DIR}/fintrack_db_${TIMESTAMP}.sqlite3"
            sqlite3 "$db_file" ".backup '$backup_sqlite'"
            echo -e "${GREEN}✓ SQLite database backed up${NC}"
        fi
    fi
}

# Function to create CSV export (for tax purposes)
create_csv_export() {
    local csv_file="${BACKUP_DIR}/fintrack_export_${TIMESTAMP}.csv"
    
    # This would require database queries
    # For now, create a basic CSV from JSON data
    if [ -f "$DATA_DIR/transactions.json" ]; then
        # Simple CSV creation (basic - you'd want proper CSV conversion)
        echo "date,type,category,amount,merchant,memo" > "$csv_file"
        # This is a placeholder - actual JSON to CSV conversion would be more complex
        echo -e "${YELLOW}⚠️  CSV export created (basic format)${NC}"
    fi
}

# Main backup process
main() {
    echo -e "${GREEN}Starting backup process...${NC}"
    
    # Check if backup directory is writable
    if [ ! -w "$BACKUP_DIR" ]; then
        echo -e "${RED}❌ Error: Backup directory is not writable${NC}"
        exit 1
    fi
    
    # Create backup
    if create_backup; then
        echo -e "${GREEN}✓ Backup completed successfully${NC}"
    else
        echo -e "${RED}❌ Backup failed${NC}"
        exit 1
    fi
    
    # SQLite backup (if available)
    backup_sqlite
    
    # CSV export
    create_csv_export
    
    # Cleanup old backups
    cleanup_old_backups
    
    # Show backup summary
    echo ""
    echo -e "${GREEN}======================================${NC}"
    echo -e "${GREEN}✅ Backup Summary${NC}"
    echo -e "${GREEN}======================================${NC}"
    echo -e "Backup Location: ${BACKUP_DIR}"
    echo -e "Backup File: ${BACKUP_NAME}.tar.gz"
    echo -e "Total Backups: $(ls -1 "$BACKUP_DIR"/fintrack_backup_*.tar.gz 2>/dev/null | wc -l)"
    echo -e "Total Size: $(du -sh "$BACKUP_DIR" 2>/dev/null | cut -f1)"
    echo ""
    
    # List recent backups
    echo -e "${YELLOW}Recent Backups:${NC}"
    ls -lh "$BACKUP_DIR"/fintrack_backup_*.tar.gz 2>/dev/null | tail -5 | awk '{print "  " $9 " (" $5 ")"}' || echo "  No backups found"
    echo ""
}

# Script entry point
if [ "$1" = "cron" ]; then
    # Cron mode - less verbose
    main > /var/log/fintrack-backup.log 2>&1
    if [ $? -eq 0 ]; then
        echo "Backup successful: $(date)" >> /var/log/fintrack-backup.log
    else
        echo "Backup failed: $(date)" >> /var/log/fintrack-backup.log
    fi
else
    # Interactive mode
    main
fi
