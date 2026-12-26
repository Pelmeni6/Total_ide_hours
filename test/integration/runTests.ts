import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";

async function fileExists(target: string): Promise<boolean> {
    try {
        await fs.access(target);
        return true;
    } catch {
        return false;
    }
}

async function findHistoryFile(directory: string): Promise<string | undefined> {
    let entries;
    try {
        entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
        return undefined;
    }
    for (const entry of entries) {
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            const nested = await findHistoryFile(fullPath);
            if (nested !== undefined) {
                return nested;
            }
        } else if (entry.name === "history.json") {
            return fullPath;
        }
    }
    return undefined;
}

async function main(): Promise<void> {
    const root = path.resolve(__dirname, "..", "..", "..");
    const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "total-ide-hours-it-"));
    const extensionsDir = path.join(userDataDir, "extensions");
    await fs.mkdir(extensionsDir, { recursive: true });

    const configured = process.env.VSCODE_EXECUTABLE
        ?? (process.platform === "win32"
            ? path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Microsoft VS Code", "Code.exe")
            : "");
    const vscodeExecutablePath = configured !== "" && await fileExists(configured) ? configured : undefined;

    try {
        await runTests({
            vscodeExecutablePath,
            extensionDevelopmentPath: root,
            extensionTestsPath: path.join(root, "out", "test", "integration", "suite.js"),
            launchArgs: [
                "--disable-extensions",
                "--disable-gpu",
                "--skip-welcome",
                "--skip-release-notes",
                "--disable-workspace-trust",
                `--user-data-dir=${userDataDir}`,
                `--extensions-dir=${extensionsDir}`
            ]
        });

        const historyFile = await findHistoryFile(path.join(userDataDir, "User"));
        if (historyFile === undefined) {
            throw new Error("history.json was not written during deactivation");
        }
        const parsed = JSON.parse(await fs.readFile(historyFile, "utf8")) as { sessions?: unknown[] };
        if (!Array.isArray(parsed.sessions) || parsed.sessions.length < 1) {
            throw new Error("deactivate() did not finalize the live session into history");
        }
        console.log(`Integration test passed. Finalized sessions after deactivate: ${parsed.sessions.length}`);
    } finally {
        await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
    }
}

main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
});
