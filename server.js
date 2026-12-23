const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const crypto = require('crypto');

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const DATA_FILE = path.join(__dirname, 'data.json');
const CONFIG_FILE = path.join(__dirname, 'config.json');
const BOTS_DIR = path.join(__dirname, 'bots');

if (!fs.existsSync(BOTS_DIR)) fs.mkdirSync(BOTS_DIR, { recursive: true });

// Load Config
let config = { port: 6767, licenseKey: 'CJH', adminUser: 'admin', adminPass: 'admin123' };
if (fs.existsSync(CONFIG_FILE)) {
    config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
}

// Hash helper
const hash = (str) => crypto.createHash('sha256').update(str).digest('hex');

// Load/Init DB
let db = {
    users: [{ username: config.adminUser, password: hash(config.adminPass), role: 'admin' }],
    bots: []
};

if (fs.existsSync(DATA_FILE)) {
    db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
} else {
    fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

const saveDB = () => fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));

// In-memory running processes & sessions
const sessions = {};
const processes = {};
const logs = {};

function addLog(botId, text) {
    if (!logs[botId]) logs[botId] = [];
    const ts = new Date().toLocaleTimeString();
    logs[botId].push(`[${ts}] ${text.trim()}`);
    if (logs[botId].length > 200) logs[botId].shift();
}

// Auth middleware
function auth(req, res, next) {
    const token = req.headers['authorization'];
    if (!token || !sessions[token]) return res.status(401).json({ error: 'Unauthorized' });
    req.user = sessions[token];
    next();
}

// 1. License Key Verification
app.post('/api/verify-license', (req, res) => {
    const { key } = req.body;
    if (key === config.licenseKey) {
        return res.json({ valid: true });
    }
    res.status(403).json({ valid: false, error: 'Invalid License Key!' });
});

// 2. Register
app.post('/api/register', (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Username & password required' });
    if (db.users.find(u => u.username === username)) {
        return res.status(400).json({ error: 'Username already exists' });
    }
    db.users.push({ username, password: hash(password), role: 'user' });
    saveDB();
    res.json({ success: true });
});

// 3. Login
app.post('/api/login', (req, res) => {
    const { username, password } = req.body;
    const user = db.users.find(u => u.username === username && u.password === hash(password));
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    const token = crypto.randomBytes(24).toString('hex');
    sessions[token] = { username: user.username, role: user.role };
    res.json({ token, username: user.username, role: user.role });
});

// 4. System Stats
app.get('/api/stats', auth, (req, res) => {
    const totalMem = (os.totalmem() / (1024 ** 3)).toFixed(2);
    const freeMem = (os.freemem() / (1024 ** 3)).toFixed(2);
    const usedMem = (totalMem - freeMem).toFixed(2);
    res.json({
        totalMem, usedMem,
        cpuLoad: os.loadavg()[0].toFixed(2),
        uptime: Math.floor(os.uptime() / 60) + ' min',
        runningBots: Object.keys(processes).length,
        totalBots: db.bots.length
    });
});

// 5. List Bots
app.get('/api/bots', auth, (req, res) => {
    const list = db.bots
        .filter(b => req.user.role === 'admin' || b.owner === req.user.username)
        .map(b => ({
            ...b,
            status: processes[b.id] ? 'online' : 'offline'
        }));
    res.json(list);
});

// 6. Create Bot
app.post('/api/bots', auth, (req, res) => {
    const { name, runtime, mainFile, code } = req.body;
    const id = 'bot_' + Date.now();
    const botPath = path.join(BOTS_DIR, id);
    fs.mkdirSync(botPath, { recursive: true });

    const entry = mainFile || (runtime === 'python' ? 'bot.py' : 'index.js');
    const defaultCode = code || (runtime === 'python'
        ? 'print("DJ Bot Panel: Python bot started!")\n'
        : 'console.log("DJ Bot Panel: Node.js bot started!");\n');

    fs.writeFileSync(path.join(botPath, entry), defaultCode);

    const bot = { id, name, runtime, mainFile: entry, owner: req.user.username };
    db.bots.push(bot);
    saveDB();
    addLog(id, `Bot "${name}" created (${runtime}).`);
    res.json(bot);
});

// 7. Get/Save Bot File
app.get('/api/bots/:id/file', auth, (req, res) => {
    const bot = db.bots.find(b => b.id === req.params.id);
    if (!bot) return res.status(404).json({ error: 'Bot not found' });
    const filePath = path.join(BOTS_DIR, bot.id, bot.mainFile);
    const content = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
    res.json({ filename: bot.mainFile, content });
});

app.post('/api/bots/:id/file', auth, (req, res) => {
    const bot = db.bots.find(b => b.id === req.params.id);
    if (!bot) return res.status(404).json({ error: 'Bot not found' });
    fs.writeFileSync(path.join(BOTS_DIR, bot.id, bot.mainFile), req.body.content || '');
    addLog(bot.id, `Saved ${bot.mainFile}`);
    res.json({ success: true });
});

// 8. Start / Stop / Restart Bot
app.post('/api/bots/:id/start', auth, (req, res) => {
    const bot = db.bots.find(b => b.id === req.params.id);
    if (!bot) return res.status(404).json({ error: 'Bot not found' });
    if (processes[bot.id]) return res.json({ status: 'already running' });

    const cmd = bot.runtime === 'python' ? 'python3' : 'node';
    const cwd = path.join(BOTS_DIR, bot.id);
    const child = spawn(cmd, [bot.mainFile], { cwd });

    processes[bot.id] = child;
    addLog(bot.id, `Starting ${bot.name} with ${cmd} ${bot.mainFile}...`);

    child.stdout.on('data', d => addLog(bot.id, d.toString()));
    child.stderr.on('data', d => addLog(bot.id, 'ERR: ' + d.toString()));
    child.on('close', code => {
        delete processes[bot.id];
        addLog(bot.id, `Process exited with code ${code}`);
    });

    res.json({ status: 'online' });
});

app.post('/api/bots/:id/stop', auth, (req, res) => {
    const child = processes[req.params.id];
    if (child) {
        child.kill('SIGTERM');
        delete processes[req.params.id];
        addLog(req.params.id, 'Bot stopped by user.');
    }
    res.json({ status: 'offline' });
});

// 9. Console Logs
app.get('/api/bots/:id/logs', auth, (req, res) => {
    res.json({ logs: logs[req.params.id] || [] });
});

// 10. Delete Bot
app.delete('/api/bots/:id', auth, (req, res) => {
    if (processes[req.params.id]) {
        processes[req.params.id].kill('SIGTERM');
        delete processes[req.params.id];
    }
    db.bots = db.bots.filter(b => b.id !== req.params.id);
    saveDB();
    fs.rmSync(path.join(BOTS_DIR, req.params.id), { recursive: true, force: true });
    res.json({ success: true });
});

app.listen(config.port, '0.0.0.0', () => {
    console.log(`DJ Bot Panel running on http://0.0.0.0:${config.port}`);
});
