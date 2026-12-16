const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const envPath = path.join(root, ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)\s*=\s*(.+)$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].trim();
    }
  }
}

const pyWin = path.join(root, ".venv-nemo", "Scripts", "python.exe");
const pyUnix = path.join(root, ".venv-nemo", "bin", "python");
const pythonBin = fs.existsSync(pyWin) ? pyWin : fs.existsSync(pyUnix) ? pyUnix : "python";
const port = process.env.NEMO_GUARDRAILS_PORT || "8000";

const env = {
  ...process.env,
  NEMO_GUARDRAILS_PORT: port,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY || "local-guardrails",
};

const child = spawn(pythonBin, [path.join(root, "guardrails", "server.py")], {
  stdio: "inherit",
  env,
});

child.on("exit", (code) => process.exit(code ?? 0));
