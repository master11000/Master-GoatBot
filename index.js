/**
 * ═══════════════ MASTER GOATBOT ═══════════════
 * Fork par Master Charbel
 * Basé sur GoatBot V2 de NTKhang
 * Projet original : https://github.com/ntkhang03/Goat-Bot-V2
 * @author NTKhang (code d'origine)
 * @author Master Charbel (fork Master GoatBot)
 */

const { spawn } = require("child_process");
const log = require("./logger/log.js");

const RESTART_CODE = 2;
const MAX_CRASHES = 5;               // crashs tolérés...
const CRASH_WINDOW = 10 * 60 * 1000; // ...sur 10 minutes

let child = null;
let retryTimer = null;
let stopping = false;
let crashes = [];
let restarts = 0;

function startProject() {
	retryTimer = null;
	child = spawn(process.execPath, ["Goat.js"], {
		cwd: __dirname,
		stdio: "inherit",
		env: { ...process.env, MASTER_RESTARTS: String(restarts) }
	});

	child.on("error", err => log.error("MASTER GOATBOT", `Lancement impossible : ${err.message}`));

	child.on("close", (code, signal) => {
		child = null;
		if (stopping)
			return process.exit(0);

		// redémarrage demandé par le bot
		if (code === RESTART_CODE) {
			restarts++;
			log.info("MASTER GOATBOT", "Redémarrage...");
			return startProject();
		}

		// arrêt volontaire
		if (code === 0)
			return log.info("MASTER GOATBOT", "Bot arrêté.");

		// crash
		const now = Date.now();
		crashes = crashes.filter(time => now - time < CRASH_WINDOW);
		crashes.push(now);

		if (crashes.length > MAX_CRASHES) {
			log.error("MASTER GOATBOT", "Trop de crashs d'affilée. Arrêt : consulte la console et logs/errors.log.");
			return process.exit(1);
		}

		const delay = Math.min(5000 * 2 ** (crashes.length - 1), 60000);
		restarts++;
		log.error("MASTER GOATBOT", `Crash (${signal || `code ${code}`}). Relance dans ${delay / 1000} s (${crashes.length}/${MAX_CRASHES}).`);
		retryTimer = setTimeout(startProject, delay);
	});
}

for (const signal of ["SIGINT", "SIGTERM"]) {
	process.on(signal, () => {
		stopping = true;
		if (retryTimer)
			clearTimeout(retryTimer);
		if (!child)
			return process.exit(0);
		child.kill(signal);
		// sécurité si le bot ne répond pas
		setTimeout(() => process.exit(0), 5000).unref();
	});
}

startProject();
