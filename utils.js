/**
 * ═══════════════ MASTER GOATBOT • utils.js ═══════════════
 * Fork par Master Charbel, basé sur GoatBot V2 de NTKhang
 * Projet original : https://github.com/ntkhang03/Goat-Bot-V2
 * @author NTKhang (code d'origine)
 * @author Master Charbel (fork Master GoatBot)
 */

const axios = require("axios");
const fs = require("fs-extra");
const path = require("path");
const cheerio = require("cheerio");
const moment = require("moment-timezone");
const mimeDB = require("mime-db");
const _ = require("lodash");
const { google } = require("googleapis");
const ora = require("ora");
const log = require("./logger/log.js");
const { isHexColor, colors } = require("./func/colors.js");
const Prism = require("./func/prism.js");

const { config } = global.GoatBot;

// ═════════════ GOOGLE DRIVE (facultatif) ═════════════ //
const { clientId, clientSecret, refreshToken, apiKey: googleApiKey } = config.credentials?.gmailAccount || {};
const hasGoogle = Boolean(clientId && clientSecret && refreshToken);
let driveApi = null;

if (hasGoogle) {
	const auth = new google.auth.OAuth2(clientId, clientSecret, "https://developers.google.com/oauthplayground");
	auth.setCredentials({ refresh_token: refreshToken });
	driveApi = google.drive({ version: "v3", auth });
}
else
	log.warn("GOOGLE DRIVE", "Identifiants absents : Drive désactivé");

function requireDrive() {
	if (!driveApi)
		throw new Error("Google Drive n'est pas configuré");
	return driveApi;
}

const googleError = err => new Error(err.errors?.map(e => e.message).join("\n") || err.message);

// caractères considérés comme du texte à traduire
const wordChars = new Set("AÁÀẢÃẠaáàảãạĂẮẰẲẴẶăắằẳẵặÂẤẦẨẪẬâấầẩẫậBbCcDĐdđEÉÈẺẼẸeéèẻẽẹÊẾỀỂỄỆêếềểễệFfGgHhIÍÌỈĨỊiíìỉĩịJjKkLlMmNnOÓÒỎÕỌoóòỏõọÔỐỒỔỖỘôốồổỗộƠỚỜỞỠỢơớờởỡợPpQqRrSsTtUÚÙỦŨỤuúùủũụƯỨỪỬỮỰưứừửữựVvWwXxYÝỲỶỸỴyýỳỷỹỵZz ");

const regCheckURL = /https?:\/\/(www\.)?[-a-zA-Z0-9@:%._\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%_\+.~#?&//=]*)/;

class CustomError extends Error {
	constructor(obj) {
		if (typeof obj === "string")
			obj = { message: obj };
		if (typeof obj !== "object" || obj === null)
			throw new TypeError("Object required");
		super(obj.message);
		Object.assign(this, obj);
	}
}

const defaultStderrClearLine = process.stderr.clearLine;

function setErrorUptime() {
	global.statusAccountBot = "block spam";
	global.responseUptimeCurrent = global.responseUptimeError;
}

// ═════════════ TEMPS & AFFICHAGE ═════════════ //
function convertTime(miliSeconds, replaceSeconds = "s", replaceMinutes = "m", replaceHours = "h", replaceDays = "d", replaceMonths = "M", replaceYears = "y", notShowZero = false) {
	if (typeof replaceSeconds == "boolean") {
		notShowZero = replaceSeconds;
		replaceSeconds = "s";
	}
	const total = miliSeconds / 1000;
	const parts = [
		[Math.floor(total / 86400 / 30 / 12), replaceYears],
		[Math.floor(total / 86400 / 30 % 12), replaceMonths],
		[Math.floor(total / 86400 % 30), replaceDays],
		[Math.floor(total / 3600 % 24), replaceHours],
		[Math.floor(total / 60 % 60), replaceMinutes],
		[Math.floor(total % 60), replaceSeconds]
	];
	let result = "";
	for (const [value, unit] of parts) {
		if (value)
			result += value + unit;
		else if (result && !notShowZero)
			result += "00" + unit;
	}
	return result || "0" + replaceSeconds;
}

function createOraDots(text) {
	const spin = new ora({
		text,
		spinner: { interval: 80, frames: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] }
	});
	spin._start = () => {
		enableStderrClearLine(false);
		spin.start();
	};
	spin._stop = () => {
		enableStderrClearLine(true);
		spin.stop();
	};
	return spin;
}

function enableStderrClearLine(isEnable = true) {
	process.stderr.clearLine = isEnable ? defaultStderrClearLine : () => { };
}

class TaskQueue {
	constructor(callback) {
		this.queue = [];
		this.running = null;
		this.callback = callback;
	}
	push(task) {
		this.queue.push(task);
		if (this.queue.length == 1)
			this.next();
	}
	next() {
		if (this.queue.length > 0) {
			const task = this.queue[0];
			this.running = task;
			this.callback(task, async () => {
				this.running = null;
				this.queue.shift();
				this.next();
			});
		}
	}
	length() {
		return this.queue.length;
	}
}

function formatNumber(number) {
	if (isNaN(number))
		throw new Error("The first argument (number) must be a number");
	return Number(number).toLocaleString(global.GoatBot.config.language || "en-US");
}

// ═════════════ FICHIERS & TYPES ═════════════ //
function getExtFromAttachmentType(type) {
	return { photo: "png", animated_image: "gif", video: "mp4", audio: "mp3" }[type] || "txt";
}

function getExtFromMimeType(mimeType = "") {
	return mimeDB[mimeType]?.extensions?.[0] || "unknow";
}

function getExtFromUrl(url = "") {
	if (!url || typeof url !== "string")
		throw new Error("The first argument (url) must be a string");
	const clean = url.split("?")[0].replace(/\/$/, "");
	const ext = path.extname(clean.slice(clean.lastIndexOf("/") + 1)).slice(1);
	return ext || "bin";
}

function getPrefix(threadID) {
	if (!threadID || isNaN(threadID))
		throw new Error("The first argument (threadID) must be a number");
	const threadData = global.db.allThreadData.find(t => t.threadID == String(threadID));
	return threadData?.data?.prefix || global.GoatBot.config.prefix;
}

function getTime(timestamps, format) {
	if (!format && typeof timestamps == "string") {
		format = timestamps;
		timestamps = undefined;
	}
	return moment(timestamps).tz(global.GoatBot.config.timeZone).format(format);
}

function getType(value) {
	return Object.prototype.toString.call(value).slice(8, -1);
}

function isNumber(value) {
	return !isNaN(parseFloat(value));
}

function jsonStringifyColor(obj, filter, indent, level) {
	indent = indent || 0;
	level = level || 0;
	let output = "";

	if (typeof obj === "string")
		output += colors.green(`"${obj}"`);
	else if (typeof obj === "number" || typeof obj === "boolean" || obj === null)
		output += colors.yellow(obj);
	else if (obj === undefined)
		output += colors.gray("undefined");
	else if (typeof obj === "function")
		output += colors.green(obj.toString());
	else if (Array.isArray(obj)) {
		if (obj.length === 0)
			output += "[]";
		else {
			output += colors.gray("[\n");
			obj.forEach(item => {
				output += " ".repeat(indent + level * indent) + jsonStringifyColor(item, filter, indent, level + 1) + ",\n";
			});
			output = output.replace(/,\n$/, "\n");
			output += " ".repeat(level * indent) + colors.gray("]");
		}
	}
	else if (Object.keys(obj).length === 0)
		output += "{}";
	else {
		output += colors.gray("{\n");
		Object.keys(obj).forEach(key => {
			let value = obj[key];
			if (typeof filter === "function")
				value = filter(key, value);
			else if (filter?.length !== undefined && filter.indexOf(key) < 0)
				return;
			if (!isNaN(key[0]) || key.match(/[^a-zA-Z0-9_]/))
				key = colors.green(JSON.stringify(key));
			output += " ".repeat(indent + level * indent) + `${key}:${indent ? " " : ""}`;
			output += jsonStringifyColor(value, filter, indent, level + 1) + ",\n";
		});
		output = output.replace(/,\n$/, "\n");
		output += " ".repeat(level * indent) + colors.gray("}");
	}

	output = output.replace(/,$/gm, colors.gray(","));
	return indent === 0 ? output.replace(/\n/g, "") : output;
}

// ═════════════ MESSAGES ═════════════ //
function message(api, event) {
	async function safe(action) {
		try {
			global.statusAccountBot = "good";
			return await action();
		}
		catch (err) {
			if (JSON.stringify(err)?.includes("spam")) {
				setErrorUptime();
				throw err;
			}
			log.warn("MESSAGE", err?.message || err?.error || JSON.stringify(err));
		}
	}

	async function sendMessageError(err) {
		if (typeof err === "object" && err && !err.stack)
			err = removeHomeDir(JSON.stringify(err, null, 2));
		else
			err = removeHomeDir(`${err?.name || "Error"}: ${err?.message || err}`);
		return safe(() => api.sendMessage(utils.getText("utils", "errorOccurred", err), event.threadID, event.messageID));
	}

	const send = (form, callback) => safe(() => api.sendMessage(form, event.threadID, callback));
	const unsend = (messageID, callback) => api.unsendMessage(messageID, callback);

	return {
		send,
		reply: (form, callback) => safe(() => api.sendMessage(form, event.threadID, callback, event.messageID)),
		unsend,
		reaction: (emoji, messageID, callback) => safe(() => api.setMessageReaction(emoji, messageID, callback, true)),
		// Master : message qui s'efface tout seul
		temp: async (form, delay = 10000) => {
			const info = await send(form);
			if (info?.messageID)
				setTimeout(() => Promise.resolve(unsend(info.messageID)).catch(() => { }), delay);
			return info;
		},
		err: sendMessageError,
		error: sendMessageError
	};
}

// ═════════════ OUTILS DIVERS ═════════════ //
function randomString(max, onlyOnce = false, possible) {
	if (!max || isNaN(max))
		max = 10;
	possible = possible || "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
	if (onlyOnce)
		return _.sampleSize([...new Set(possible)], max).join("");
	let text = "";
	for (let i = 0; i < max; i++)
		text += possible[Math.floor(Math.random() * possible.length)];
	return text;
}

function randomNumber(min, max) {
	if (max === undefined || max === null) {
		max = min;
		min = 0;
	}
	if (min === null || min === undefined || isNaN(min))
		throw new Error("The first argument (min) must be a number");
	if (max === null || max === undefined || isNaN(max))
		throw new Error("The second argument (max) must be a number");
	min = Number(min);
	max = Number(max);
	return Math.floor(Math.random() * (max - min + 1)) + min;
}

function removeHomeDir(fullPath) {
	if (!fullPath || typeof fullPath !== "string")
		throw new Error("The first argument (fullPath) must be a string");
	return fullPath.split(process.cwd()).join("");
}

function splitPage(arr, limit) {
	const allPage = _.chunk(arr, limit);
	return { totalPage: allPage.length, allPage };
}

// ═════════════ OUTILS MASTER ═════════════ //
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function retry(action, times = 3, delay = 1000) {
	for (let attempt = 1; ; attempt++) {
		try {
			return await action();
		}
		catch (err) {
			if (attempt >= times)
				throw err;
			await sleep(delay * attempt);
		}
	}
}

function progressBar(value, max, size = 10) {
	const ratio = max > 0 ? Math.min(Math.max(value / max, 0), 1) : 0;
	const filled = Math.round(ratio * size);
	return "█".repeat(filled) + "░".repeat(size - filled) + ` ${Math.round(ratio * 100)}%`;
}

function compactNumber(number) {
	return new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 }).format(number);
}

function formatMoney(number, symbol = "$") {
	return `${formatNumber(number)} ${symbol}`;
}

function box(title, lines = []) {
	const content = [].concat(lines).map(line => `┃ ${line}`).join("\n");
	return `┏━━『 ${title} 』\n${content}\n┗━━━━━━━━━━━━━━`;
}

// retourne 0 si autorisé, sinon les millisecondes restantes
const cooldowns = new Map();
function cooldown(key, duration) {
	const now = Date.now();
	const end = cooldowns.get(key) || 0;
	if (end > now)
		return end - now;
	cooldowns.set(key, now + duration);
	return 0;
}

const cacheStore = new Map();
const cache = {
	set(key, value, ttl = 60000) {
		cacheStore.set(key, { value, expires: Date.now() + ttl });
		return value;
	},
	get(key) {
		const item = cacheStore.get(key);
		if (!item)
			return undefined;
		if (item.expires < Date.now()) {
			cacheStore.delete(key);
			return undefined;
		}
		return item.value;
	},
	delete: key => cacheStore.delete(key)
};

setInterval(() => {
	const now = Date.now();
	for (const [key, end] of cooldowns)
		if (end <= now)
			cooldowns.delete(key);
	for (const [key, item] of cacheStore)
		if (item.expires <= now)
			cacheStore.delete(key);
}, 60000).unref();

// ═════════════ RÉSEAU ═════════════ //
async function translateAPI(text, lang) {
	try {
		const res = await axios.get("https://translate.googleapis.com/translate_a/single", {
			params: { client: "gtx", sl: "auto", tl: lang, dt: "t", q: text },
			timeout: 15000
		});
		return res.data[0].map(part => part[0]).join("");
	}
	catch (err) {
		throw new CustomError(err.response ? err.response.data : err);
	}
}

async function downloadFile(url = "", filePath = "") {
	if (!url || typeof url !== "string")
		throw new Error("The first argument (url) must be a string");
	if (!filePath || typeof filePath !== "string")
		throw new Error("The second argument (path) must be a string");
	let response;
	try {
		response = await axios.get(url, { responseType: "arraybuffer", timeout: 60000 });
	}
	catch (err) {
		throw new CustomError(err.response ? err.response.data : err);
	}
	await fs.outputFile(filePath, Buffer.from(response.data));
	return filePath;
}

async function findUid(link) {
	const direct = String(link).match(/^(\d{5,})$|profile\.php\?id=(\d+)/);
	if (direct)
		return direct[1] || direct[2];
	try {
		const { data } = await axios.get(link, { timeout: 15000 });
		const meta = cheerio.load(data)('meta[property="al:android:url"]').attr("content");
		const id = meta?.split("/").pop();
		if (id && /^\d+$/.test(id))
			return id;
	}
	catch (err) { }
	try {
		const { data } = await axios.post(
			"https://seomagnifier.com/fbid",
			new URLSearchParams({ facebook: "1", sitelink: link }),
			{ timeout: 15000 }
		);
		if (/^\d+$/.test(String(data).trim()))
			return String(data).trim();
	}
	catch (err) { }
	throw new Error("UID introuvable");
}

async function getStreamFromURL(url = "", pathName = "", options = {}) {
	if (typeof pathName === "object") {
		options = pathName;
		pathName = "";
	}
	if (!url || typeof url !== "string")
		throw new Error("The first argument (url) must be a string");
	const response = await axios({ url, method: "GET", responseType: "stream", timeout: 60000, ...options });
	if (!pathName) {
		const type = response.headers["content-type"]?.split(";")[0];
		pathName = `${randomString(10)}.${type ? getExtFromMimeType(type) : "noext"}`;
	}
	response.data.path = pathName;
	return response.data;
}

async function getStreamsFromAttachment(attachments) {
	return Promise.all(attachments.map(({ url }) =>
		getStreamFromURL(url, `${randomString(10)}.${getExtFromUrl(url)}`)
	));
}

async function translate(text, lang = "en") {
	if (typeof text !== "string")
		throw new Error("The first argument (text) must be a string");
	if (typeof lang !== "string")
		throw new Error("The second argument (lang) must be a string");

	const wordTranslate = [""];
	const wordNoTranslate = [""];
	let lastPosition = "wordTranslate";

	if (!wordChars.has(text.charAt(0)))
		wordTranslate.push("");
	else
		wordNoTranslate.splice(0, 1);

	for (const char of text.split("")) {
		const last = wordNoTranslate.length - 1;
		if (wordChars.has(char)) {
			// à l'intérieur d'une variable {…} : on ne traduit pas
			if (wordNoTranslate[last]?.includes("{") && !wordNoTranslate[last].includes("}")) {
				wordNoTranslate[last] += char;
				continue;
			}
			if (lastPosition == "wordTranslate")
				wordTranslate[wordTranslate.length - 1] += char;
			else {
				wordTranslate.push(char);
				lastPosition = "wordTranslate";
			}
		}
		else if (lastPosition == "wordNoTranslate") {
			if (wordNoTranslate[last]?.slice(-2) == "}}") {
				wordTranslate.push("");
				wordNoTranslate.push(char);
			}
			else
				wordNoTranslate[last] += char;
		}
		else {
			wordNoTranslate.push(char);
			lastPosition = "wordNoTranslate";
		}
	}

	const translated = await Promise.all(wordTranslate.map(part =>
		part.trim() ? translateAPI(part, lang) : part
	));

	return translated.map((result, i) => {
		let value = result;
		if (value.trim()) {
			const start = wordTranslate[i].match(/^ */)[0];
			const end = wordTranslate[i].match(/ *$/)[0];
			value = start + value.trim() + end;
		}
		return value + (wordNoTranslate[i] ?? "");
	}).join("");
}

async function shortenURL(url) {
	try {
		const { data } = await axios.get("https://tinyurl.com/api-create.php", { params: { url }, timeout: 15000 });
		return data;
	}
	catch (err) {
		throw new CustomError(err.message);
	}
}

async function uploadImgbb(file /* stream ou URL d'image */) {
	try {
		if (!file)
			throw new Error("The first argument (file) must be a stream or a image url");
		const type = typeof file === "string" && regCheckURL.test(file) ? "url" : "file";
		if (type === "file" && !(typeof file._read === "function" && typeof file._readableState === "object"))
			throw new Error("The first argument (file) must be a stream or an image URL");

		const page = await axios.get("https://imgbb.com");
		const auth_token = page.data.match(/auth_token="([^"]+)"/)[1];

		const res = await axios({
			method: "POST",
			url: "https://imgbb.com/json",
			headers: { "content-type": "multipart/form-data" },
			data: { source: file, type, action: "upload", timestamp: Date.now(), auth_token }
		});
		return res.data; // URL de l'image : res.data.image.url
	}
	catch (err) {
		throw new CustomError(err.response ? err.response.data : err);
	}
}

async function uploadZippyshare(stream) {
	const res = await axios({
		method: "POST",
		url: "https://api.zippysha.re/upload",
		headers: { "Content-Type": "multipart/form-data" },
		data: { file: stream }
	});
	const page = await axios.get(res.data.data.file.url.full, {
		headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" }
	});
	res.data.data.file.url.download = page.data.match(/id="download-url"(?:.|\n)*?href="(.+?)"/)[1];
	return res.data;
}

// ═════════════ API DRIVE ═════════════ //
const publicPermission = { role: "reader", type: "anyone" };

const drive = {
	default: driveApi,
	parentID: "",

	async uploadFile(fileName, mimeType, file) {
		if (!file && typeof fileName === "string") {
			file = mimeType;
			mimeType = undefined;
		}
		const api = requireDrive();
		let response;
		try {
			response = (await api.files.create({
				resource: { name: fileName, parents: [this.parentID] },
				media: { mimeType, body: file },
				fields: "*"
			})).data;
		}
		catch (err) {
			throw googleError(err);
		}
		await this.makePublic(response.id);
		return response;
	},

	async deleteFile(id) {
		if (!id || typeof id !== "string")
			throw new Error("The first argument (id) must be a string");
		try {
			await requireDrive().files.delete({ fileId: id });
			return true;
		}
		catch (err) {
			throw googleError(err);
		}
	},

	getUrlDownload(id = "") {
		if (!id || typeof id !== "string")
			throw new Error("The first argument (id) must be a string");
		return `https://docs.google.com/uc?id=${id}&export=download&confirm=t${googleApiKey ? `&key=${googleApiKey}` : ""}`;
	},

	async getFile(id, responseType = "arraybuffer") {
		if (!id || typeof id !== "string")
			throw new Error("The first argument (id) must be a string");
		if (typeof responseType !== "string")
			throw new Error("The second argument (responseType) must be a string");

		const response = await requireDrive().files.get({ fileId: id, alt: "media" }, { responseType });
		if (responseType == "arraybuffer")
			return Buffer.from(response.data);
		if (responseType == "stream") {
			const headers = response.headers;
			response.data.path = headers["content-disposition"]?.split('filename="')[1]?.split('"')[0]
				|| `${randomString(10)}.${getExtFromMimeType(headers["content-type"])}`;
		}
		return response.data;
	},

	async getFileName(id) {
		if (!id || typeof id !== "string")
			throw new Error("The first argument (id) must be a string");
		const { fileNames } = global.temp.filesOfGoogleDrive;
		if (fileNames[id])
			return fileNames[id];
		try {
			const { data } = await requireDrive().files.get({ fileId: id, fields: "name" });
			return fileNames[id] = data.name;
		}
		catch (err) {
			throw googleError(err);
		}
	},

	async makePublic(id) {
		if (!id || typeof id !== "string")
			throw new Error("The first argument (id) must be a string");
		try {
			await requireDrive().permissions.create({ fileId: id, requestBody: publicPermission });
			return id;
		}
		catch (err) {
			const error = googleError(err);
			error.name = "CAN'T_MAKE_PUBLIC";
			throw error;
		}
	},

	async checkAndCreateParentFolder(folderName) {
		if (!folderName || typeof folderName !== "string")
			throw new Error("The first argument (folderName) must be a string");
		const api = requireDrive();
		const { data: found } = await api.files.list({
			q: `name="${folderName}" and mimeType="application/vnd.google-apps.folder" and trashed=false`,
			fields: "*"
		});
		let folder = found.files.find(item => item.ownedByMe);
		if (!folder) {
			folder = (await api.files.create({
				requestBody: { name: folderName, mimeType: "application/vnd.google-apps.folder" }
			})).data;
			await this.makePublic(folder.id);
		}
		else if (!folder.shared)
			await this.makePublic(folder.id);
		return folder.id;
	}
};

// ═════════════ API GOATBOT (compatibilité) ═════════════ //
class GoatBotApis {
	constructor(apiKey) {
		this.apiKey = apiKey;
		this.api = axios.create({
			baseURL: "https://goatbot.tk/api",
			headers: { "x-api-key": apiKey }
		});
		const quotas = headers => ({
			"x-remaining-requests": parseInt(headers?.["x-remaining-requests"]),
			"x-free-remaining-requests": parseInt(headers?.["x-free-remaining-requests"]),
			"x-used-requests": parseInt(headers?.["x-used-requests"])
		});

		this.api.interceptors.response.use(
			response => ({
				status: response.status,
				statusText: response.statusText,
				responseHeaders: quotas(response.headers),
				data: response.data
			}),
			async error => {
				const { response } = error;
				if (!response)
					return Promise.reject(error);
				let data = response.data;
				if (response.config.responseType === "arraybuffer")
					data = Buffer.from(data).toString("utf8");
				else if (response.config.responseType === "stream") {
					const chunks = [];
					for await (const chunk of data)
						chunks.push(chunk);
					data = Buffer.concat(chunks).toString("utf8");
				}
				try {
					data = JSON.parse(data);
				}
				catch (err) { }
				return Promise.reject({
					status: response.status,
					statusText: response.statusText,
					responseHeaders: quotas(response.headers),
					data
				});
			}
		);
	}

	isSetApiKey() {
		return this.apiKey && typeof this.apiKey === "string";
	}

	getApiKey() {
		return this.apiKey;
	}

	async getAccountInfo() {
		const { data } = await this.api.get("/info");
		return data;
	}
}

const utils = {
	CustomError,
	TaskQueue,

	colors,
	convertTime,
	createOraDots,
	defaultStderrClearLine,
	enableStderrClearLine,
	formatNumber,
	getExtFromAttachmentType,
	getExtFromMimeType,
	getExtFromUrl,
	getPrefix,
	getText: require("./languages/makeFuncGetLangs.js"),
	getTime,
	getType,
	isHexColor,
	isNumber,
	jsonStringifyColor,
	loading: require("./logger/loading.js"),
	log,
	logColor: require("./logger/logColor.js"),
	message,
	randomString,
	randomNumber,
	removeHomeDir,
	splitPage,
	translateAPI,
	// fonctions asynchrones
	downloadFile,
	findUid,
	getStreamsFromAttachment,
	getStreamFromURL,
	getStreamFromUrl: getStreamFromURL,
	Prism,
	translate,
	shortenURL,
	uploadZippyshare,
	uploadImgbb,
	drive,
	GoatBotApis,

	// nouveautés Master
	sleep,
	retry,
	progressBar,
	compactNumber,
	formatMoney,
	box,
	cooldown,
	cache
};

module.exports = utils;
