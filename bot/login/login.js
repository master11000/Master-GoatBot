/**
 * ═══════════════ MASTER GOATBOT • bot/login/login.js ═══════════════
 * Fork par Master Charbel, basé sur GoatBot V2 de NTKhang (correctifs Team Calyx)
 * Projet original : https://github.com/ntkhang03/Goat-Bot-V2
 */

process.stdout.write("\x1b]2;Master GoatBot - par Master Charbel\x1b\x5c");

const gradient = require("gradient-string");
const axios = require("axios");
const path = require("path");
const http = require("http");
const readline = require("readline");
const toptp = require("totp-generator");
const login = require(`${process.cwd()}/fb-chat-api`);
const qr = new (require("qrcode-reader"));
const Canvas = require("canvas");
const { writeFileSync, readFileSync, existsSync, statSync, watch } = require("fs-extra");
const handlerWhenListenHasError = require("./handlerWhenListenHasError.js");
const checkLiveCookie = require("./checkLiveCookie.js");

const { callbackListenTime, storage5Message } = global.GoatBot;
const { log, logColor, getPrefix, createOraDots, jsonStringifyColor, getText, convertTime, colors, randomString } = global.utils;
const { dirAccount } = global.client;
const { facebookAccount } = global.GoatBot.config;
const currentVersion = require(`${process.cwd()}/package.json`).version;
const isDev = process.env.NODE_ENV === "development";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const devFile = name => require(`./${name}${isDev ? ".dev" : ""}.js`);

const MAX_LOGIN_RETRIES = 3;
let loginRetries = 0;
let refreshCookieTimer = null;
let accountWatcher = null;
let scriptWatchersStarted = false;
let dashBoardIsRunning = false;
let changeFbStateByCode = false;
let latestChangeContentAccount = statSync(dirAccount).mtimeMs;
let spin;

// ═════════════ AFFICHAGE ═════════════ //
const width = () => process.stdout.columns || 50;

function createLine(content, isMaxWidth = false) {
	const size = isMaxWidth ? width() : Math.min(width(), 50);
	if (!content)
		return "─".repeat(size);
	content = ` ${content.trim()} `;
	const side = "─".repeat(Math.max(Math.floor((size - content.length) / 2), 0));
	return side + content + side;
}

const character = createLine();

function centerText(text, length = text.length) {
	console.log(" ".repeat(Math.max(Math.floor((width() - length) / 2), 0)) + text);
}

console.log(gradient("#f5af19", "#f12711")(createLine(null, true)));
console.log();
for (const text of ["👑 M A S T E R", "G O A T B O T 👑"])
	centerText(gradient("#FA8BFF", "#2BD2FF", "#2BFF88")(text), text.length);
for (const text of [`v${global.MasterBot?.version || currentVersion} • par Master Charbel`, "Basé sur GoatBot V2 de NTKhang"])
	centerText(gradient("#9F98E8", "#AFF6CF")(text), text.length);

function clearLines(n) {
	for (let i = 0; i < n; i++) {
		process.stdout.moveCursor(0, i === 0 ? 0 : -1);
		process.stdout.clearLine(1);
	}
	process.stdout.cursorTo(0);
}

function input(prompt, isPassword = false) {
	const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
	if (isPassword)
		rl.input.on("keypress", () => {
			const len = rl.line.length;
			readline.moveCursor(rl.output, -len, 0);
			readline.clearLine(rl.output, 1);
			rl.output.write("*".repeat(len));
		});
	return new Promise(resolve => rl.question(prompt, answer => {
		rl.close();
		resolve(answer);
	}));
}

// ═════════════ OUTILS ═════════════ //
async function getName(userID) {
	try {
		const user = await axios.post(`https://www.facebook.com/api/graphql/?q=node(${userID}){name}`);
		return user.data[userID].name;
	}
	catch (error) {
		return null;
	}
}

qr.readQrCode = async function (filePath) {
	const image = await Canvas.loadImage(filePath);
	const canvas = Canvas.createCanvas(image.width, image.height);
	const ctx = canvas.getContext("2d");
	ctx.drawImage(image, 0, 0);
	let value;
	qr.callback = (error, result) => {
		if (error)
			throw error;
		value = result;
	};
	qr.decode(ctx.getImageData(0, 0, image.width, image.height));
	return value.result;
};

async function read2FASecret(secret) {
	if ([".png", ".jpg", ".jpeg"].some(ext => secret.endsWith(ext)))
		return (await qr.readQrCode(`${process.cwd()}/${secret}`)).replace(/.*secret=(.*)&digits.*/g, "$1");
	return secret;
}

const responseUptimeSuccess = (req, res) => res.type("json").send({ status: "success", uptime: process.uptime(), unit: "seconds" });
const responseUptimeError = (req, res) => res.status(500).type("json").send({ status: "error", uptime: process.uptime(), statusAccountBot: global.statusAccountBot });

global.responseUptimeCurrent = responseUptimeSuccess;
global.responseUptimeSuccess = responseUptimeSuccess;
global.responseUptimeError = responseUptimeError;
global.statusAccountBot = "good";

const trim = value => typeof value == "string" ? value.trim() : value;
const filterKeysAppState = appState => appState.filter(item => ["c_user", "xs", "datr", "fr", "sb", "i_user"].includes(item.key));
const saveConfig = () => writeFileSync(global.client.dirConfig, JSON.stringify(global.GoatBot.config, null, 2));

function saveAppState(appState) {
	changeFbStateByCode = true;
	writeFileSync(dirAccount, JSON.stringify(filterKeysAppState(appState), null, 2));
	latestChangeContentAccount = statSync(dirAccount).mtimeMs;
	setTimeout(() => changeFbStateByCode = false, 1000);
}

function makeCookie(key, value, extra = {}) {
	const now = new Date().toISOString();
	return { key, value, domain: "facebook.com", path: "/", hostOnly: false, creation: now, lastAccessed: now, ...extra };
}

function isNetScapeCookie(cookie) {
	return /(.+)\t(1|TRUE|true)\t([\w\/.-]*)\t(1|TRUE|true)\t\d+\t([\w-]+)\t(.+)/i.test(cookie);
}

function netScapeToCookies(data) {
	return data.split("\n")
		.filter(line => !line.trim().startsWith("#"))
		.map(line => line.split("\t").map(field => field.trim()).filter(Boolean))
		.filter(fields => fields.length >= 7)
		.map(f => makeCookie(f[5], f[6], { domain: f[0], path: f[2], hostOnly: f[1] === "TRUE" }));
}

// ═════════════ CONNEXION PAR E-MAIL ═════════════ //
async function getAppStateFromEmail(spin = { _start: () => { }, _stop: () => { } }, account) {
	const { email, password, userAgent, proxy } = account;
	const getFbstate = devFile("getFbstate1");
	let code2FATemp;
	let appState;

	try {
		try {
			appState = await getFbstate(trim(email), trim(password), userAgent, proxy);
			spin._stop();
		}
		catch (err) {
			if (!err.continue)
				throw err;
			let tryNumber = 0;
			let isExit = false;

			await (async function submitCode(message) {
				if (message) {
					spin._stop();
					if (isExit) {
						log.error("LOGIN FACEBOOK", message);
						process.exit(0); // échec de connexion : ne pas relancer
					}
					log.warn("LOGIN FACEBOOK", message);
				}

				if (account["2FASecret"] && tryNumber == 0)
					code2FATemp = await read2FASecret(account["2FASecret"]);
				else {
					spin._stop();
					code2FATemp = await input("> Entre le code 2FA ou le secret : ");
					readline.moveCursor(process.stderr, 0, -1);
					readline.clearScreenDown(process.stderr);
				}

				const code2FA = isNaN(code2FATemp)
					? toptp(code2FATemp.normalize("NFD").toLowerCase()
						.replace(/[\u0300-\u036f]/g, "")
						.replace(/đ/g, "d")
						.replace(/[(), ]/g, ""))
					: code2FATemp;
				spin._start();
				try {
					appState = JSON.parse(JSON.stringify(await err.continue(code2FA)))
						.map(({ key, value, domain, path, hostOnly, creation, lastAccessed }) => ({ key, value, domain, path, hostOnly, creation, lastAccessed }))
						.filter(item => item.key);
					spin._stop();
				}
				catch (e) {
					tryNumber++;
					if (!e.continue)
						isExit = true;
					await submitCode(e.message);
				}
			})(err.message);
		}
	}
	catch (err) {
		// méthode de secours
		const loginMbasic = devFile("loginMbasic");
		if (account["2FASecret"])
			code2FATemp = await read2FASecret(account["2FASecret"]);
		appState = await loginMbasic({ email, pass: password, twoFactorSecretOrCode: code2FATemp, userAgent, proxy });
		appState = filterKeysAppState(appState.map(({ name, ...item }) => ({ ...item, key: name || item.key })));
	}

	global.GoatBot.config.facebookAccount["2FASecret"] = code2FATemp || account["2FASecret"] || "";
	saveConfig();
	return appState;
}

// ═════════════ LECTURE DE account.txt ═════════════ //
async function chooseLoginMethod() {
	log.warn("LOGIN FACEBOOK", getText("login", "cannotFindAccount"));
	const options = ["chooseAccount", "chooseToken", "chooseCookieString", "chooseCookieArray"].map(key => getText("login", key));
	options.forEach((option, i) => console.log(colors.blueBright(`  (${i + 1}) ${option}`)));

	let choice = 0;
	while (![1, 2, 3, 4].includes(choice))
		choice = Number(await input("> 1-4 : "));
	log.info("LOGIN FACEBOOK", getText("login", "loginWith", options[choice - 1]));

	if (choice == 1) {
		facebookAccount.email = await input(`${getText("login", "inputEmail")} `);
		facebookAccount.password = await input(`${getText("login", "inputPassword")} `, true);
		facebookAccount["2FASecret"] = await input(`${getText("login", "input2FA")} `);
		saveConfig();
		return getAppStateFromEmail(undefined, facebookAccount);
	}
	const keys = { 2: "inputToken", 3: "inputCookieString", 4: "inputCookieArray" };
	writeFileSync(dirAccount, await input(`${getText("login", keys[choice])} `));
	return getAppStateToLogin();
}

async function getAppStateToLogin(loginWithEmail) {
	if (loginWithEmail)
		return getAppStateFromEmail(undefined, facebookAccount);
	if (!existsSync(dirAccount)) {
		log.err("LOGIN FACEBOOK", getText("login", "notFoundDirAccount", colors.green(dirAccount)));
		process.exit(0); // échec de connexion : ne pas relancer
	}
	const accountText = readFileSync(dirAccount, "utf8").trim();
	const lines = accountText.replace(/\|/g, "\n").split("\n").map(i => i.trim()).filter(Boolean);

	try {
		// token
		if (accountText.startsWith("EAAAA")) {
			spin = createOraDots(getText("login", "loginToken"));
			spin._start();
			return await require("./getFbstate.js")(accountText);
		}
		// cookie en texte
		if (/^(?:\s*\w+\s*=\s*[^;]*;?)+/.test(accountText)) {
			spin = createOraDots(getText("login", "loginCookieString"));
			spin._start();
			return accountText.split(";")
				.map(part => {
					const [key, ...rest] = part.split("=");
					return makeCookie(key.trim(), rest.join("=").trim(), { hostOnly: true });
				})
				.filter(i => i.key && i.value && i.key != "x-referer");
		}
		// cookie Netscape
		if (isNetScapeCookie(accountText)) {
			spin = createOraDots(getText("login", "loginCookieNetscape"));
			spin._start();
			return netScapeToCookies(accountText);
		}
		// e-mail / mot de passe / 2FA (une valeur par ligne)
		if ((lines.length == 2 || lines.length == 3) && !accountText.startsWith("[") && !lines.slice(0, 2).some(i => i.includes(" "))) {
			facebookAccount.email = lines[0];
			facebookAccount.password = lines[1];
			if (lines[2])
				facebookAccount["2FASecret"] = lines[2].replace(/ /g, "");
			saveConfig();
			return await getAppStateFromEmail(undefined, facebookAccount);
		}
		// appstate JSON
		spin = createOraDots(getText("login", "loginCookieArray"));
		spin._start();
		const cookies = JSON.parse(accountText)
			.map(({ name, ...item }) => ({ ...item, key: name || item.key }))
			.filter(i => i.key && i.value && i.key != "x-referer")
			.map(i => makeCookie(i.key, i.value));
		if (!cookies.length)
			throw new Error(`${path.basename(dirAccount)} invalide`);
		return cookies;
	}
	catch (err) {
		spin?._stop();
		log.warn("LOGIN FACEBOOK", err.message);
		if (!facebookAccount.email || !facebookAccount.password)
			return chooseLoginMethod();
		log.info("LOGIN FACEBOOK", getText("login", "loginPassword"));
		try {
			return await getAppStateFromEmail(undefined, facebookAccount);
		}
		catch (e) {
			log.err("LOGIN FACEBOOK", getText("login", "loginError"), e.message);
			process.exit(0); // échec de connexion : ne pas relancer
		}
	}
}

function stopListening() {
	return new Promise(resolve => {
		const api = global.GoatBot.fcaApi;
		if (!api?.stopListening)
			return resolve();
		const key = Object.keys(callbackListenTime).pop();
		const done = () => {
			if (callbackListenTime[key])
				callbackListenTime[key] = () => { };
			resolve();
		};
		api.stopListening(done);
		setTimeout(done, 5000);
	});
}

// liste noire locale : "masterBot": { "bannedIds": ["123"] }
const isBanned = id => Boolean(id) && (global.GoatBot.config.masterBot?.bannedIds || []).map(String).includes(String(id));

function isAllowed(event) {
	const { adminBot, whiteListMode, whiteListModeThread } = global.GoatBot.config;
	if (adminBot.includes(event.senderID))
		return true;
	const userOn = whiteListMode?.enable == true;
	const threadOn = whiteListModeThread?.enable == true;
	const userOk = userOn && whiteListMode.whiteListIds.includes(event.senderID);
	const threadOk = threadOn && whiteListModeThread.whiteListThreadIds.includes(event.threadID);
	return (!userOn && !threadOn) || userOk || threadOk;
}

// ═════════════ RECHARGEMENT DES SCRIPTS ═════════════ //
function watchScripts(type, ignored, args) {
	const dir = `${process.cwd()}/scripts/${type}`;
	watch(dir, (eventName, filename) => {
		if (!filename?.endsWith(".js") || filename.endsWith(".eg.js") || ignored.includes(filename))
			return;
		if (!existsSync(`${dir}/${filename}`))
			return;
		try {
			const content = readFileSync(`${dir}/${filename}`, "utf-8");
			if (global.temp.contentScripts[type][filename] == content)
				return;
			global.temp.contentScripts[type][filename] = content;
			const name = filename.replace(/\.js$/, "");
			const { api, data } = args();
			const info = global.utils.loadScripts(type, name, log, global.GoatBot.configCommands, api, ...data);
			if (info.status == "success")
				log.master("AUTO LOAD SCRIPTS", `${filename} (${info.command.config.name}) rechargé`);
			else
				log.err("AUTO LOAD SCRIPTS", `Erreur avec ${filename}`, info.error);
		}
		catch (err) {
			log.err("AUTO LOAD SCRIPTS", `Erreur avec ${filename}`, err);
		}
	});
}

let currentContext = null;

// ═════════════ DÉMARRAGE DU BOT ═════════════ //
async function startBot(loginWithEmail) {
	console.log(colors.hex("#f5ab00")(createLine("CONNEXION", true)));
	clearTimeout(refreshCookieTimer);
	clearInterval(global.intervalRestartListenMqtt);
	delete global.intervalRestartListenMqtt;

	if (global.GoatBot.Listening)
		await stopListening();

	log.info("LOGIN FACEBOOK", getText("login", "currentlyLogged"));
	const appState = filterKeysAppState(await getAppStateToLogin(loginWithEmail));
	spin?._stop();
	saveAppState(appState);

	global.GoatBot.commands = new Map();
	global.GoatBot.eventCommands = new Map();
	global.GoatBot.aliases = new Map();
	global.GoatBot.onChat = [];
	global.GoatBot.onEvent = [];
	global.GoatBot.onReply = new Map();
	global.GoatBot.onReaction = new Map();

	if (facebookAccount.i_user && !appState.some(i => i.key == "i_user"))
		appState.push(makeCookie("i_user", facebookAccount.i_user));

	let errorNotified = false;

	login({ appState }, global.GoatBot.config.optionsFca, async function (error, api) {
		if (error) {
			log.err("LOGIN FACEBOOK", getText("login", "loginError"), error);
			global.statusAccountBot = "can't login";
			// nombre d'essais limité pour ne pas faire bloquer le compte
			if (facebookAccount.email && facebookAccount.password && loginRetries < MAX_LOGIN_RETRIES) {
				loginRetries++;
				await sleep(15000 * loginRetries);
				return startBot(true);
			}
			if (global.GoatBot.config.dashBoard?.enable == true) {
				try {
					await require("../../dashboard/app.js")(null);
					log.info("DASHBOARD", getText("login", "openDashboardSuccess"));
				}
				catch (err) {
					log.err("DASHBOARD", getText("login", "openDashboardError"), err);
				}
				return;
			}
			process.exit(0); // échec de connexion : ne pas relancer
		}

		loginRetries = 0;
		const minutes = Number(facebookAccount.intervalGetNewCookie);
		if (minutes > 0) {
			if (facebookAccount.email && facebookAccount.password) {
				const delay = minutes * 60 * 1000;
				log.info("REFRESH COOKIE", getText("login", "refreshCookieAfter", convertTime(delay, true)));
				refreshCookieTimer = setTimeout(async function refresh() {
					try {
						saveAppState(await getAppStateFromEmail(undefined, facebookAccount));
						log.info("REFRESH COOKIE", getText("login", "refreshCookieSuccess"));
						return startBot();
					}
					catch (err) {
						log.err("REFRESH COOKIE", getText("login", "refreshCookieError"), err.message);
						refreshCookieTimer = setTimeout(refresh, delay);
					}
				}, delay);
			}
			else
				log.warn("REFRESH COOKIE", getText("login", "refreshCookieWarning"));
		}

		global.GoatBot.fcaApi = api;
		global.GoatBot.botID = global.botID = api.getCurrentUserID();
		log.info("LOGIN FACEBOOK", getText("login", "loginSuccess"));
		logColor("#f5ab00", createLine("BOT INFO"));
		log.info("NODE VERSION", process.version);
		log.info("PROJECT VERSION", currentVersion);
		log.info("BOT ID", `${global.botID} - ${await getName(global.botID)}`);
		log.info("PREFIX", global.GoatBot.config.prefix);
		log.info("LANGUAGE", global.GoatBot.config.language);
		log.info("BOT NICK NAME", global.GoatBot.config.nickNameBot || "MASTER GOATBOT");

		if (global.GoatBot.config.autoRefreshFbstate == true) {
			try {
				saveAppState(api.getAppState());
				log.info("REFRESH FBSTATE", getText("login", "refreshFbstateSuccess", path.basename(dirAccount)));
			}
			catch (err) {
				log.warn("REFRESH FBSTATE", getText("login", "refreshFbstateError", path.basename(dirAccount)), err);
			}
		}

		// données, scripts personnalisés, commandes
		const { threadModel, userModel, dashBoardModel, globalModel, threadsData, usersData, dashBoardData, globalData } = await devFile("loadData")(api, createLine);
		await require("../custom.js")({ api, threadModel, userModel, dashBoardModel, globalModel, threadsData, usersData, dashBoardData, globalData, getText });
		await devFile("loadScripts")(api, threadModel, userModel, dashBoardModel, globalModel, threadsData, usersData, dashBoardData, globalData, createLine);

		const data = [threadModel, userModel, dashBoardModel, globalModel, threadsData, usersData, dashBoardData, globalData];
		currentContext = { api, data };
		const autoLoad = global.GoatBot.config.autoLoadScripts;
		if (autoLoad?.enable == true && !scriptWatchersStarted) {
			scriptWatchersStarted = true;
			const list = text => (text || "").split(/[ ,]+/).filter(Boolean);
			watchScripts("cmds", list(autoLoad.ignoreCmds), () => currentContext);
			watchScripts("events", list(autoLoad.ignoreEvents), () => currentContext);
		}

		if (global.GoatBot.config.dashBoard?.enable == true && !dashBoardIsRunning) {
			logColor("#f5ab00", createLine("DASHBOARD"));
			try {
				await require("../../dashboard/app.js")(api);
				log.info("DASHBOARD", getText("login", "openDashboardSuccess"));
				dashBoardIsRunning = true;
			}
			catch (err) {
				log.err("DASHBOARD", getText("login", "openDashboardError"), err);
			}
		}

		logColor("#f5ab00", character);
		const adminBot = global.GoatBot.config.adminBot.filter(id => !isNaN(id)).map(String);
		for (const [i, uid] of adminBot.entries()) {
			const name = await Promise.resolve(usersData.getName(uid)).catch(() => "");
			log.master("ADMINBOT", `[${i + 1}] ${uid} | ${name}`);
		}
		log.master("SUCCESS", getText("login", "runBot"));
		log.master("LOAD TIME", convertTime(Date.now() - global.GoatBot.startTime));
		logColor("#f5ab00", createLine("CRÉDITS"));
		log.master("MASTER GOATBOT", "Par Master Charbel, basé sur GoatBot V2 de NTKhang (github.com/ntkhang03)");
		logColor("#f5ab00", character);
		global.GoatBot.config.adminBot = adminBot;
		saveConfig();
		writeFileSync(global.client.dirConfigCommands, JSON.stringify(global.GoatBot.configCommands, null, 2));

		// ═════════════ ÉCOUTE DES MESSAGES ═════════════ //
		let checkingCookie = false;

		async function callBackListen(error, event) {
			const context = { api, threadModel, userModel, dashBoardModel, globalModel, threadsData, usersData, dashBoardData, globalData, error };
			if (error) {
				global.responseUptimeCurrent = responseUptimeError;
				if (["Not logged in", "Not logged in.", "Connection refused: Server unavailable"].includes(error.error)) {
					log.err("LOGIN", getText("login", "notLoggedIn"), error);
					global.statusAccountBot = "can't login";
					if (!errorNotified) {
						errorNotified = true;
						await handlerWhenListenHasError(context);
					}
					if (global.GoatBot.config.autoRestartWhenListenMqttError)
						process.exit(2);
					if (checkingCookie)
						return;
					checkingCookie = true;
					await stopListening();
					const cookie = appState.map(i => `${i.key}=${i.value}`).join("; ");
					const interval = setInterval(async () => {
						if (!await checkLiveCookie(cookie, facebookAccount.userAgent) || !checkingCookie)
							return;
						clearInterval(interval);
						checkingCookie = false;
						errorNotified = false;
						global.GoatBot.Listening = api.listenMqtt(createCallBackListen());
					}, 30000);
					return;
				}
				if (error == "Connection closed." || error == "Connection closed by user.")
					return;
				await handlerWhenListenHasError(context);
				return log.err("LISTEN_MQTT", getText("login", "callBackError"), error);
			}

			global.responseUptimeCurrent = responseUptimeSuccess;
			global.statusAccountBot = "good";
			errorNotified = false;

			if (!isAllowed(event))
				return;

			// évite de traiter deux fois le même message
			if (event.messageID && event.type == "message") {
				if (storage5Message.includes(event.messageID))
					Object.keys(callbackListenTime).slice(0, -1).forEach(key => callbackListenTime[key] = () => { });
				else
					storage5Message.push(event.messageID);
				if (storage5Message.length > 5)
					storage5Message.shift();
			}

			const configLog = global.GoatBot.config.logEvents || {};
			if (configLog.disableAll === false && configLog[event.type] !== false) {
				const shown = { ...event };
				if (shown.participantIDs)
					shown.participantIDs = `Array(${shown.participantIDs.length})`;
				console.log(colors.green((event.type || "").toUpperCase() + ":"), jsonStringifyColor(shown, null, 2));
			}

			if (isBanned(event.senderID) || isBanned(event.userID)) {
				if (event.body && event.threadID && event.body.startsWith(getPrefix(event.threadID)))
					api.sendMessage(getText("login", "userBanned"), event.threadID);
				return;
			}

			const handlerAction = require("../handler/handlerAction.js")(api, threadModel, userModel, dashBoardModel, globalModel, usersData, threadsData, dashBoardData, globalData);
			handlerAction(event);
		}

		function createCallBackListen() {
			const key = randomString(10) + Date.now();
			callbackListenTime[key] = callBackListen;
			return (error, event) => callbackListenTime[key](error, event);
		}

		await stopListening();
		global.GoatBot.Listening = api.listenMqtt(createCallBackListen());
		global.GoatBot.callBackListen = callBackListen;

		// ═════════════ PAGE UPTIME (locale) ═════════════ //
		const { serverUptime, dashBoard, restartListenMqtt } = global.GoatBot.config;
		if (serverUptime?.enable == true && !dashBoard?.enable && !global.serverUptimeRunning) {
			const app = require("express")();
			const server = http.createServer(app);
			const port = (!isNaN(serverUptime.port) && serverUptime.port) || 3001;
			app.get("/", (req, res) => res.send("<meta charset=\"utf-8\"><h1>👑 Master GoatBot en ligne</h1>"));
			app.get("/uptime", (req, res) => global.responseUptimeCurrent(req, res));
			server.on("error", err => log.err("UPTIME", getText("login", "openServerUptimeError"), err));
			server.listen(port, () => {
				global.serverUptimeRunning = true;
				log.info("UPTIME", getText("login", "openServerUptimeSuccess", `http://localhost:${port}`));
				if (serverUptime.socket?.enable == true)
					require("./socketIO.js")(server);
			});
		}

		// ═════════════ RELANCE PÉRIODIQUE DE L'ÉCOUTE ═════════════ //
		if (restartListenMqtt?.enable == true) {
			if (restartListenMqtt.logNoti == true)
				log.info("LISTEN_MQTT", getText("login", "restartListenMessage", convertTime(restartListenMqtt.timeRestart, true)));
			clearInterval(global.intervalRestartListenMqtt);
			global.intervalRestartListenMqtt = setInterval(async () => {
				try {
					await stopListening();
					await sleep(1000);
					global.GoatBot.Listening = api.listenMqtt(createCallBackListen());
					log.info("LISTEN_MQTT", getText("login", "restartListenMessage2"));
				}
				catch (err) {
					log.err("LISTEN_MQTT", getText("login", "restartListenMessageError"), err);
				}
			}, restartListenMqtt.timeRestart);
		}
		require("../autoUptime.js");
	});

	if (global.GoatBot.config.autoReloginWhenChangeAccount && !accountWatcher) {
		accountWatcher = setTimeout(() => {
			watch(dirAccount, type => {
				if (type == "change" && !changeFbStateByCode && latestChangeContentAccount != statSync(dirAccount).mtimeMs) {
					latestChangeContentAccount = statSync(dirAccount).mtimeMs;
					global.compulsoryStopLisening = true;
					startBot();
				}
			});
		}, 10000);
	}
}

global.GoatBot.reLoginBot = startBot;
startBot();
