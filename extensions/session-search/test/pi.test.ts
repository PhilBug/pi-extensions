import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	createAgentSession,
	DefaultResourceLoader,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { getRoot, searchSessions } from "../index.ts";

it("searches the default Pi store from both persisted and in-memory sessions", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "pi-session-search-default-"));
	const env = {
		PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR,
		PI_SESSION_SEARCH_ROOT: process.env.PI_SESSION_SEARCH_ROOT,
	};
	process.env.PI_CODING_AGENT_DIR = agentDir;
	delete process.env.PI_SESSION_SEARCH_ROOT;
	try {
		const cwd = join(agentDir, "work-area");
		const other = SessionManager.create(join(agentDir, "other-project"));
		other.appendMessage({ role: "user", content: "other-project fixture", timestamp: Date.now() });
		for (const sessionManager of [SessionManager.create(cwd), SessionManager.inMemory(cwd)]) {
			const root = getRoot({ sessionManager });
			assert.equal(root, join(agentDir, "sessions"));
			const result = await searchSessions({ root, query: "other-project fixture" });
			assert.deepEqual(
				result.hits.map((hit) => hit.sessionId),
				[other.getSessionId()],
			);
		}
	} finally {
		for (const [key, value] of Object.entries(env)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
});

it("loads the extension in Pi, keeps the command out of model context, and gates history tools", async () => {
	const cwd = mkdtempSync(join(tmpdir(), "pi-session-search-sdk-"));
	const store = join(cwd, "store");
	const agentDir = join(cwd, "agent");
	const marker = "session-search-sdk-fixture";
	const history = SessionManager.create(cwd, store);
	history.appendMessage({ role: "user", content: `older ${marker}`, timestamp: Date.now() });
	const replacedId = history.appendMessage({
		role: "user",
		content: "synthetic original to replace",
		timestamp: Date.now(),
	});
	const omittedId = history.appendMessage({ role: "user", content: "synthetic text to omit", timestamp: Date.now() });
	history.appendContextEdit(replacedId, { content: "synthetic replacement" });
	history.appendContextEdit(omittedId, null);
	const historyFile = history.getSessionFile();
	assert.ok(historyFile);
	const originalHistory = readFileSync(historyFile, "utf8");
	const sessionManager = SessionManager.create(cwd, store);
	sessionManager.appendMessage({ role: "user", content: `current ${marker}`, timestamp: Date.now() });

	const previousRoot = process.env.PI_SESSION_SEARCH_ROOT;
	const previousTools = process.env.PI_SESSION_SEARCH_ENABLE_TOOLS;
	delete process.env.PI_SESSION_SEARCH_ROOT;
	try {
		for (const enabled of [false, true]) {
			if (enabled) process.env.PI_SESSION_SEARCH_ENABLE_TOOLS = "1";
			else delete process.env.PI_SESSION_SEARCH_ENABLE_TOOLS;
			const settingsManager = SettingsManager.inMemory();
			const loader = new DefaultResourceLoader({
				cwd,
				agentDir,
				settingsManager,
				noExtensions: true,
				additionalExtensionPaths: [fileURLToPath(new URL("../index.ts", import.meta.url))],
			});
			await loader.reload();
			const { session } = await createAgentSession({
				cwd,
				agentDir,
				settingsManager,
				sessionManager,
				resourceLoader: loader,
			});
			try {
				await session.bindExtensions({ mode: "rpc" });
				assert.ok(session.extensionRunner.getCommand("find-sessions"));
				assert.ok(session.extensionRunner.getEntryRenderer("session-search-results"));
				const search = session.state.tools.find((tool) => tool.name === "search_sessions");
				const read = session.state.tools.find((tool) => tool.name === "read_session");
				if (!enabled) {
					assert.equal(search, undefined);
					assert.equal(read, undefined);
					const before = sessionManager.buildSessionContext().messages;
					await session.prompt(`/find-sessions --role=user ${marker}`);
					const entry = sessionManager.getEntries().at(-1);
					assert.equal(entry?.type, "custom");
					assert.match(String(entry.data), /1 hit.*older session-search-sdk-fixture/s);
					assert.deepEqual(sessionManager.buildSessionContext().messages, before);
				} else {
					assert.ok(search);
					assert.ok(read);
					const find = async (query: string) => {
						const result = await search.execute("lookup", { query });
						const block = result.content[0];
						assert.equal(block.type, "text");
						return JSON.parse(block.text).hits;
					};
					const hits = await find(marker);
					assert.equal(hits.length, 1);
					assert.equal(hits[0].sessionId, history.getSessionId());
					assert.deepEqual(await find(`/${marker}/`), []);
					assert.deepEqual(await find("synthetic original to replace"), []);
					assert.deepEqual(await find("synthetic text to omit"), []);
					const [replacement] = await find("synthetic replacement");
					assert.equal(replacement.entryId, replacedId);
					const window = await read.execute("read", {
						sessionFile: hits[0].sessionFile,
						aroundTimestamp: hits[0].timestamp,
					});
					const output = JSON.stringify(window.content);
					assert.match(output, /older session-search-sdk-fixture/);
					assert.match(output, /synthetic replacement/);
					assert.doesNotMatch(output, /synthetic original to replace|synthetic text to omit/);
					const omitted = await read.execute("omitted", { sessionFile: hits[0].sessionFile, aroundEntryId: omittedId });
					assert.equal(omitted.isError, true);
					assert.doesNotMatch(JSON.stringify(omitted.content), /synthetic text to omit/);
				}
			} finally {
				session.dispose();
			}
		}
		assert.equal(readFileSync(historyFile, "utf8"), originalHistory);
	} finally {
		if (previousRoot === undefined) delete process.env.PI_SESSION_SEARCH_ROOT;
		else process.env.PI_SESSION_SEARCH_ROOT = previousRoot;
		if (previousTools === undefined) delete process.env.PI_SESSION_SEARCH_ENABLE_TOOLS;
		else process.env.PI_SESSION_SEARCH_ENABLE_TOOLS = previousTools;
	}
});
