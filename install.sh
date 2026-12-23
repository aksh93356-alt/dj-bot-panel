#!/bin/bash

PANEL_DIR="/opt/dj-bot-panel"
SERVICE_NAME="dj-bot-panel"
PORT=6767

RED='\033[0;31m'
GREEN='\033[0;32m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
NC='\033[0m'

show_banner() {
    clear
    echo -e "${CYAN}==========================================${NC}"
    echo -e "${GREEN}          DJ BOT HOSTING PANEL            ${NC}"
    echo -e "${CYAN}             Port: ${PORT} | Key: CJH         ${NC}"
    echo -e "${CYAN}==========================================${NC}"
}

check_status() {
    echo -e "\n${YELLOW}--- Panel Status ---${NC}"
    if systemctl is-active --quiet $SERVICE_NAME; then
        IP=$(hostname -I | awk '{print $1}')
        echo -e "Status : ${GREEN}RUNNING (Active)${NC}"
        echo -e "URL    : ${CYAN}http://${IP}:${PORT}${NC}"
        echo -e "Port   : ${GREEN}${PORT}${NC}"
    else
        echo -e "Status : ${RED}STOPPED (Inactive)${NC}"
    fi
    echo -e "${YELLOW}--------------------${NC}\n"
}

install_panel() {
    show_banner
    echo -e "${GREEN}[+] Installing DJ Bot Panel...${NC}\n"

    # Admin Setup
    read -p "Enter Admin Username: " ADMIN_USER
    while [ -z "$ADMIN_USER" ]; do
        echo -e "${RED}Username khali nahi ho sakta!${NC}"
        read -p "Enter Admin Username: " ADMIN_USER
    done

    while true; do
        read -s -p "Enter Admin Password: " ADMIN_PASS
        echo ""
        read -s -p "Confirm Admin Password: " ADMIN_PASS_CONFIRM
        echo ""
        if [ "$ADMIN_PASS" == "$ADMIN_PASS_CONFIRM" ] && [ -n "$ADMIN_PASS" ]; then
            break
        else
            echo -e "${RED}Passwords match nahi kar rahe ya khali hai! Dobara try karo.${NC}"
        fi
    done

    echo -e "\n${CYAN}[*] Updating system & installing Node.js, Python3, Git...${NC}"
    apt-get update -y && apt-get install -y curl git python3 python3-pip

    if ! command -v node &> /dev/null; then
        curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
        apt-get install -y nodejs
    fi

    echo -e "${CYAN}[*] Setting up panel files in ${PANEL_DIR}...${NC}"
    rm -rf "$PANEL_DIR"
    mkdir -p "$PANEL_DIR/bots" "$PANEL_DIR/public"

    SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    cp "$SCRIPT_DIR/package.json" "$PANEL_DIR/"
    cp "$SCRIPT_DIR/server.js" "$PANEL_DIR/"
    cp "$SCRIPT_DIR/public/index.html" "$PANEL_DIR/public/"

    cd "$PANEL_DIR" || exit
    npm install --production

    # Save initial config
    cat <<EOF > "$PANEL_DIR/config.json"
{
  "port": ${PORT},
  "licenseKey": "CJH",
  "adminUser": "${ADMIN_USER}",
  "adminPass": "${ADMIN_PASS}"
}
EOF

    # Allow port 6767 in UFW if active
    if command -v ufw &> /dev/null; then
        ufw allow ${PORT}/tcp >/dev/null 2>&1
    fi

    # Create systemd service
    cat <<EOF > /etc/systemd/system/${SERVICE_NAME}.service
[Unit]
Description=DJ Bot Hosting Panel
After=network.target

[Service]
Type=simple
WorkingDirectory=${PANEL_DIR}
ExecStart=/usr/bin/node ${PANEL_DIR}/server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

    systemctl daemon-reload
    systemctl enable $SERVICE_NAME
    systemctl restart $SERVICE_NAME

    echo -e "\n${GREEN}[✓] DJ Bot Panel successfully installed!${NC}"
    check_status
    read -p "Press Enter to return to menu..."
}

uninstall_panel() {
    echo -e "\n${RED}[!] Uninstalling DJ Bot Panel...${NC}"
    systemctl stop $SERVICE_NAME 2>/dev/null
    systemctl disable $SERVICE_NAME 2>/dev/null
    rm -f /etc/systemd/system/${SERVICE_NAME}.service
    systemctl daemon-reload
    rm -rf "$PANEL_DIR"
    echo -e "${GREEN}[✓] Panel completely uninstalled.${NC}\n"
    read -p "Press Enter to return to menu..."
}

start_stop_panel() {
    if systemctl is-active --quiet $SERVICE_NAME; then
        systemctl stop $SERVICE_NAME
        echo -e "\n${RED}[!] DJ Bot Panel STOPPED.${NC}"
    else
        systemctl start $SERVICE_NAME
        echo -e "\n${GREEN}[✓] DJ Bot Panel STARTED.${NC}"
    fi
    check_status
    read -p "Press Enter to return to menu..."
}

while true; do
    show_banner
    echo "1) Install DJ Bot Panel"
    echo "2) Uninstall DJ Bot Panel"
    echo "3) Status"
    echo "4) Start & Stop Panel"
    echo "5) Exit"
    echo -e "${CYAN}------------------------------------------${NC}"
    read -p "Select option [1-5]: " OPT

    case $OPT in
        1) install_panel ;;
        2) uninstall_panel ;;
        3) check_status; read -p "Press Enter to return to menu..." ;;
        4) start_stop_panel ;;
        5) echo -e "${GREEN}Bye!${NC}"; exit 0 ;;
        *) echo -e "${RED}Invalid option!${NC}"; sleep 1 ;;
    esac
done
