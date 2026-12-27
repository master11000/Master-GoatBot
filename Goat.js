/**
 * ═══════════════ MASTER GOATBOT ═══════════════
 * Fork par Master Charbel
 * Basé sur GoatBot V2 de NTKhang
 * Projet original : https://github.com/ntkhang03/Goat-Bot-V2
 * @author NTKhang (code d'origine)
 * @author Master Charbel (fork Master GoatBot)
 */

const fs = require("fs-extra");
const path = require("path");
const http = require("http");
const EventEmitter = require("events");
const axios = require("axios");
const nodemailer = require("nodemailer");
const google = require("googleapis").google;
const log = require("./logger/log.js");

process.env.BLUEBIRD_W_FORGOTTEN_RETURN = 0;

// ═════════════ IDENTITÉ & STATISTIQUES ═════════════ //
global.MasterBot = {
	name: "Master GoatBot",
	version: "1.0.0",
	author: "Master Charbel",
	events: new EventEmitter(),
	stats: { errors: 0, lastError: null, configReloads: 0 }
};

// ═════════════ GESTION DES ERREURS ═════════════ //
const dirLogs = path.join(__dirname, "logs");
const dirErrorLog = path.join(dirLogs, "errors.log");

function reportError(type, error) {
	const detail = error?.stack || (typeof error === "object" ? JSON.stringify(error) : String(error));
	global.MasterBot.stats.errors++;
	global.MasterBot.stats.lastError = { type, message: error?.message || detail, date: new Date().toISOString() };
	console.log(`[${type}]`, error);
	try {
		fs.ensureDirSync(dirLogs);
		// rotation à 5 Mo
		if (fs.existsSync(dirErrorLog) && fs.statSync(dirErrorLog).size > 5 * 1024 * 1024)
			fs.moveSync(dirErrorLog, `${dirErrorLog}.old`, { overwrite: true });
		fs.appendFileSync(dirErrorLog, `[${new Date().toISOString()}] [${type}] ${detail}\n`);
	}
	catch (e) {
		console.log("Impossible d'écrire le journal d'erreurs :", e.message);
	}
}

process.on("unhandledRejection", error => reportError("REJECTION", error));
process.on("uncaughtException", error => reportError("EXCEPTION", error));

// ═════════════ CONFIGURATION ═════════════ //
const { NODE_ENV } = process.env;
const isDevFile = ["production", "development"].includes(NODE_ENV);
const resolveFile = (name, ext) => path.join(__dirname, `${name}${isDevFile ? ".dev" : ""}.${ext}`);

const dirConfig = resolveFile("config", "json");
const dirConfigCommands = resolveFile("configCommands", "json");
const dirAccount = resolveFile("account", "txt");

function readJSON(file) {
	if (!fs.existsSync(file))
		throw new Error(`Fichier introuvable : ${file}`);
	return JSON.parse(fs.readFileSync(file, "utf-8"));
}

function normalizeConfig(config) {
	const ids = config.whiteListMode?.whiteListIds;
	if (Array.isArray(ids))
		config.whiteListMode.whiteListIds = ids.map(String);
	return config;
}

// sauvegarde locale des configs (10 dernières de chaque)
function backupFile(file) {
	try {
		const dirBackup = path.join(__dirname, "backups");
		const base = path.basename(file);
		fs.ensureDirSync(dirBackup);
		fs.copyFileSync(file, path.join(dirBackup, `${base}.${Date.now()}.bak`));
		fs.readdirSync(dirBackup)
			.filter(name => name.startsWith(`${base}.`))
			.sort()
			.slice(0, -10)
			.forEach(name => fs.removeSync(path.join(dirBackup, name)));
	}
	catch (err) {
		log.warn("BACKUP", err.message);
	}
}

let config, configCommands;
try {
	config = normalizeConfig(readJSON(dirConfig));
	configCommands = readJSON(dirConfigCommands);
}
catch (err) {
	log.error("CONFIG", `JSON invalide : ${err.message}\nCorrige le fichier puis redémarre le bot.`);
	process.exit(1);
}
backupFile(dirConfig);
backupFile(dirConfigCommands);

// ═════════════ GLOBALS (compatibles GoatBot V2) ═════════════ //
global.GoatBot = {
	startTime: Date.now() - process.uptime() * 1000,
	commands: new Map(),
	eventCommands: new Map(),
	commandFilesPath: [],
	eventCommandsFilesPath: [],
	aliases: new Map(),
	onFirstChat: [],
	onChat: [],
	onEvent: [],
	onReply: new Map(),
	onReaction: new Map(),
	onAnyEvent: [],
	config,
	configCommands,
	envCommands: configCommands.envCommands,
	envEvents: configCommands.envEvents,
	envGlobal: configCommands.envGlobal,
	reLoginBot: function () { },
	Listening: null,
	oldListening: [],
	callbackListenTime: {},
	storage5Message: [],
	fcaApi: null,
	botID: null
};

global.db = {
	allThreadData: [],
	allUserData: [],
	allDashBoardData: [],
	allGlobalData: [],
	threadModel: null,
	userModel: null,
	dashboardModel: null,
	globalModel: null,
	threadsData: null,
	usersData: null,
	dashBoardData: null,
	globalData: null,
	receivedTheFirstMessage: {}
};

global.client = {
	dirConfig,
	dirConfigCommands,
	dirAccount,
	countDown: {},
	cache: {},
	database: {
		creatingThreadData: [],
		creatingUserData: [],
		creatingDashBoardData: [],
		creatingGlobalData: []
	},
	commandBanned: configCommands.commandBanned
};

const utils = require("./utils.js");
global.utils = utils;
const { colors, getText } = utils;

global.temp = {
	createThreadData: [],
	createUserData: [],
	createThreadDataError: [],
	filesOfGoogleDrive: { arraybuffer: {}, stream: {}, fileNames: {} },
	contentScripts: { cmds: {}, events: {} }
};

// ═════════════ RECHARGEMENT À CHAUD ═════════════ //
function watchConfig(file, prop, label) {
	fs.watchFile(file, { interval: 1000 }, (current, previous) => {
		if (current.mtimeMs === previous.mtimeMs)
			return;
		try {
			let data = readJSON(file);
			if (prop === "config")
				data = normalizeConfig(data);
			global.GoatBot[prop] = data;
			if (prop === "configCommands") {
				global.GoatBot.envGlobal = data.envGlobal;
				global.GoatBot.envCommands = data.envCommands;
				global.GoatBot.envEvents = data.envEvents;
				global.client.commandBanned = data.commandBanned;
			}
			global.MasterBot.stats.configReloads++;
			global.MasterBot.events.emit("configReload", prop);
			log.success(label, `Rechargé : ${path.basename(file)}`);
		}
		catch (err) {
			log.warn(label, `Rechargement impossible, ancienne version conservée : ${err.message}`);
		}
	});
}

watchConfig(dirConfigCommands, "configCommands", "CONFIG COMMANDS");
watchConfig(dirConfig, "config", "CONFIG");

// ═════════════ REDÉMARRAGE & SURVEILLANCE ═════════════ //
function restart(reason) {
	log.info("RESTART", reason);
	process.exit(2); // index.js relance le bot
}

function setupAutoRestart() {
	const time = config.autoRestart?.time;
	if (!time)
		return;
	if (!isNaN(time)) {
		if (Number(time) > 0) {
			log.info("AUTO RESTART", getText("Goat", "autoRestart1", utils.convertTime(Number(time), true)));
			setTimeout(() => restart("Redémarrage programmé"), Number(time));
		}
		return;
	}
	const cron = require("node-cron");
	if (cron.validate(time)) {
		log.info("AUTO RESTART", getText("Goat", "autoRestart2", time));
		cron.schedule(time, () => restart("Redémarrage programmé"));
	}
	else
		log.warn("AUTO RESTART", `Expression cron invalide : ${time}`);
}

// option : "masterBot": { "maxMemoryMB": 450 }
function setupMemoryGuard() {
	setInterval(() => {
		const limit = global.GoatBot.config.masterBot?.maxMemoryMB;
		const used = process.memoryUsage().rss / 1024 / 1024;
		if (limit > 0 && used > limit)
			restart(`Mémoire trop élevée (${used.toFixed(0)} Mo)`);
	}, 60000).unref();
}

// option : "masterBot": { "statusPort": 3002 }
function setupStatusServer() {
	const port = config.masterBot?.statusPort;
	if (!port)
		return;
	http.createServer((req, res) => {
		res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
		res.end(JSON.stringify({
			name: global.MasterBot.name,
			version: global.MasterBot.version,
			online: Boolean(global.GoatBot.botID),
			uptimeSeconds: Math.floor(process.uptime()),
			memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
			commands: global.GoatBot.commands.size,
			events: global.GoatBot.eventCommands.size,
			errors: global.MasterBot.stats.errors
		}));
	})
		.on("error", err => log.warn("STATUS", err.message))
		.listen(port, () => log.info("STATUS", `Page d'état sur le port ${port}`));
}

for (const signal of ["SIGINT", "SIGTERM"]) {
	process.once(signal, () => {
		log.info("MASTER GOATBOT", `Arrêt demandé (${signal})`);
		global.MasterBot.events.emit("shutdown");
		setTimeout(() => process.exit(0), 1000);
	});
}

// ═════════════ SERVICES GOOGLE (facultatifs) ═════════════ //
async function setupMail() {
	const { email, clientId, clientSecret, refreshToken } = config.credentials?.gmailAccount || {};
	global.utils.sendMail = async () => {
		throw new Error("Envoi d'e-mail non configuré");
	};
	if (!email || !clientId || !clientSecret || !refreshToken)
		return log.warn("MAIL", "Gmail non configuré : fonction désactivée");
	try {
		const client = new google.auth.OAuth2(clientId, clientSecret);
		client.setCredentials({ refresh_token: refreshToken });
		const { token } = await client.getAccessToken();
		const transporter = nodemailer.createTransport({
			service: "Gmail",
			auth: { type: "OAuth2", user: email, clientId, clientSecret, refreshToken, accessToken: token }
		});
		global.utils.transporter = transporter;
		global.utils.sendMail = ({ to, subject, text, html, attachments }) =>
			transporter.sendMail({ from: email, to, subject, text, html, attachments });
		log.success("MAIL", "Gmail prêt");
	}
	catch (err) {
		log.warn("MAIL", getText("Goat", "googleApiTokenExpired"));
	}
}

async function setupDrive() {
	try {
		utils.drive.parentID = await utils.drive.checkAndCreateParentFolder("MasterGoatBot");
	}
	catch (err) {
		log.warn("DRIVE", `Google Drive désactivé : ${err.message}`);
	}
}

// option : "masterBot": { "updateUrl": "URL brute du package.json de ton dépôt" }
async function checkUpdate() {
	const url = config.masterBot?.updateUrl;
	if (!url)
		return;
	try {
		const { data } = await axios.get(url, { timeout: 8000 });
		const current = require("./package.json").version;
		if (String(data.version).localeCompare(current, undefined, { numeric: true }) > 0)
			log.master("MISE À JOUR", `Version ${data.version} disponible (actuelle : ${current})`);
	}
	catch (err) {
		log.warn("MISE À JOUR", "Vérification impossible");
	}
}

function showBanner() {
	const line = "═".repeat(44);
	console.log(colors.hex("#f5b700", `\n${line}\n        👑  M A S T E R   G O A T B O T  👑\n        v${global.MasterBot.version} • par ${global.MasterBot.author}\n        basé sur GoatBot V2 de NTKhang\n${line}\n`));
}

// ═════════════ DÉMARRAGE ═════════════ //
(async () => {
	showBanner();
	setupAutoRestart();
	setupMemoryGuard();
	setupStatusServer();
	await Promise.all([setupMail(), setupDrive(), checkUpdate()]);
	require(`./bot/login/login${NODE_ENV === "development" ? ".dev.js" : ".js"}`);
})().catch(err => {
	reportError("DÉMARRAGE", err);
	process.exit(1);
});
