import esbuild from "esbuild";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const banned = [
	"(?<=",
	"(?<!",
	'from "fs"',
	"from 'fs'",
	'from "node:fs"',
	'from "path"',
	"from 'path'",
	'from "node:path"',
	'from "electron"',
	"from 'electron'",
	"require(",
	"process.platform",
	"FileSystemAdapter",
];

function walk(dir, out = []) {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) walk(path, out);
		else if (entry.name.endsWith(".ts")) out.push(path);
	}
	return out;
}

let failed = false;
for (const file of walk("src")) {
	const text = readFileSync(file, "utf8");
	for (const token of banned) {
		if (text.includes(token)) {
			console.error(`${file} contains banned token ${token}`);
			failed = true;
		}
	}
}
if (failed) process.exit(1);

rmSync("tests-dist", { recursive: true, force: true });
await esbuild.build({
	entryPoints: ["tests/**/*.test.ts"],
	bundle: true,
	format: "cjs",
	platform: "node",
	outdir: "tests-dist",
	outExtension: { ".js": ".cjs" },
	external: ["node:test", "node:assert", "node:assert/strict"],
});

// Pass the files by name: newer Node versions don't search a folder given to --test.
const testFiles = readdirSync("tests-dist")
	.filter((name) => name.endsWith(".test.cjs"))
	.map((name) => join("tests-dist", name));
const result = spawnSync(process.execPath, ["--test", ...testFiles], {
	stdio: "inherit",
});
process.exit(result.status ?? 1);
