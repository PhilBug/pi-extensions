import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import piHint, { parseHint } from "../index.ts";

const TAB = "\t";
const ESC = "\x1b";
const TAB_RELEASE = "\x1b[9;1:3u";
const TAB_REPEAT = "\x1b[9;1:2u";
const EDITOR = { getText() {}, setText() {} };

const user = (text: string) => ({ type: "message", message: { role: "user", content: text } });
const assistant = (text: string, stopReason = "stop") => ({
	type: "message",
	message: { role: "assistant", content: [{ type: "text", text }], stopReason },
});
const answer = (text: string, stopReason = "stop") => ({ stopReason, content: [{ type: "text", text }] });
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function setup(mode = "tui") {
	const handlers = new Map<string, (event: unknown, ctx: unknown) => void>();
	const calls: {
		context: { messages: { content: string }[] };
		options: { signal: AbortSignal; reasoning?: string };
	}[] = [];
	const state = {
		editor: "",
		idle: true,
		focus: EDITOR as object,
		branch: [user("add a retry"), assistant("Added it. Tests not run yet.")] as unknown[],
		reply: async (): Promise<unknown> => answer("Run the tests"),
		modelFound: true,
		requested: "",
	};
	let key: ((data: string) => { consume?: boolean } | undefined) | undefined;
	let widget: { render(width: number): string[] } | undefined;
	const ctx = {
		mode,
		isIdle: () => state.idle,
		hasPendingMessages: () => false,
		sessionManager: { getBranch: () => state.branch },
		modelRegistry: {
			find: (provider: string, id: string) => {
				state.requested = `${provider}/${id}`;
				return state.modelFound ? {} : undefined;
			},
			streamSimple: (_model: unknown, context: never, options: never) => {
				calls.push({ context, options });
				return { result: () => state.reply() };
			},
		},
		ui: {
			getEditorText: () => state.editor,
			setEditorText: (text: string) => {
				state.editor = text;
			},
			setWidget: (_id: string, factory: (tui: unknown, theme: unknown) => typeof widget) => {
				widget = factory(
					{ requestRender() {}, getFocusedComponent: () => state.focus },
					{ fg: (_color: string, text: string) => text },
				);
			},
			onTerminalInput: (handler: typeof key) => {
				key = handler;
				return () => {
					key = undefined;
				};
			},
			notify() {},
		},
	};
	piHint({
		on: (name: string, handler: (event: unknown, ctx: unknown) => void) => handlers.set(name, handler),
		registerCommand() {},
	} as unknown as ExtensionAPI);
	const emit = (name: string, event: object = {}) => handlers.get(name)?.(event, ctx);
	emit("session_start");
	return {
		state,
		calls,
		emit,
		press: (data: string) => key?.(data),
		shown: () => (widget?.render(200) ?? []).join("\n").trim(),
		listening: () => key !== undefined,
	};
}

const env = { ...process.env };
const writeConfig = (text: string) => writeFileSync(join(process.env.PI_CODING_AGENT_DIR ?? "", "pi-hint.json"), text);
beforeEach(() => {
	process.env.PI_CODING_AGENT_DIR = mkdtempSync(join(tmpdir(), "pi-hint-test-"));
	delete process.env.PI_HINT_MODEL;
	delete process.env.PI_HINT_THINKING;
	delete process.env.PI_HINT_AUTO_MS;
});
afterEach(() => {
	process.env = { ...env };
});

test("first Tab asks, second Tab inserts", async () => {
	const t = setup();
	expect(t.press(TAB)).toEqual({ consume: true });
	expect(t.shown()).toBe("Thinking…");
	await settle();
	expect(t.shown()).toBe("Tab  Run the tests");
	expect(t.state.editor).toBe("");
	expect(t.press(TAB)).toEqual({ consume: true });
	expect(t.state.editor).toBe("Run the tests");
	expect(t.shown()).toBe("");
	expect(t.calls).toHaveLength(1);
});

test("sends the last exchange and earlier prompts, without tool results", async () => {
	const t = setup();
	t.state.branch = [
		user("first"),
		assistant("ok"),
		user("second"),
		assistant("calling", "toolUse"),
		{ type: "message", message: { role: "toolResult", content: [{ type: "text", text: "SECRET" }] } },
		assistant("done"),
	];
	t.press(TAB);
	await settle();
	expect(JSON.parse(t.calls[0]?.context.messages[0]?.content ?? "")).toEqual({
		user: "second",
		assistant: "done",
		earlier_prompts: ["first"],
	});
});

test("takes model and thinking from pi-hint.json, and lets the environment override them", async () => {
	const ask = async () => {
		const t = setup();
		t.press(TAB);
		await settle();
		return [t.state.requested, t.calls[0]?.options.reasoning];
	};
	expect(await ask()).toEqual(["github-copilot/claude-sonnet-5.6", "low"]);
	writeConfig('{ "thinking": "high" }');
	expect(await ask()).toEqual(["github-copilot/claude-sonnet-5.6", "high"]);
	writeConfig('{ "model": "openrouter/vendor/small", "thinking": "off" }');
	expect(await ask()).toEqual(["openrouter/vendor/small", undefined]);
	process.env.PI_HINT_MODEL = "a/b";
	process.env.PI_HINT_THINKING = "medium";
	expect(await ask()).toEqual(["a/b", "medium"]);
});

test("reports a broken pi-hint.json instead of using the defaults", async () => {
	for (const text of ["{ model: ", "null", '"text"']) {
		writeConfig(text);
		const t = setup();
		t.press(TAB);
		await settle();
		expect(t.shown()).toContain("pi-hint.json, check its JSON");
		expect(t.calls).toHaveLength(0);
	}
});

test("thinks at low unless PI_HINT_THINKING says otherwise", async () => {
	for (const [value, expected] of [
		["", "low"],
		["medium", "medium"],
		["off", undefined],
	] as const) {
		process.env.PI_HINT_THINKING = value;
		const t = setup();
		t.press(TAB);
		await settle();
		expect(t.calls[0]?.options.reasoning).toBe(expected);
	}
	process.env.PI_HINT_THINKING = "hgih";
	const t = setup();
	t.press(TAB);
	await settle();
	expect(t.shown()).toBe("Unknown thinking level hgih");
	expect(t.calls).toHaveLength(0);
});

test("waiting and held Tabs do not ask again or insert early", async () => {
	const t = setup();
	t.press(TAB);
	expect(t.press(TAB)).toEqual({ consume: true });
	await settle();
	expect(t.press(TAB_REPEAT)).toEqual({ consume: true });
	expect(t.press(TAB_RELEASE)).toBeUndefined();
	expect(t.state.editor).toBe("");
	expect(t.shown()).toBe("Tab  Run the tests");
	expect(t.calls).toHaveLength(1);
});

test("typing aborts the request and drops a late reply", async () => {
	const t = setup();
	let resolve: (value: unknown) => void = () => {};
	t.state.reply = () => new Promise((r) => (resolve = r));
	t.press(TAB);
	expect(t.press("x")).toBeUndefined();
	expect(t.calls[0]?.options.signal.aborted).toBe(true);
	resolve(answer("Run the tests"));
	await settle();
	expect(t.shown()).toBe("");
});

test("Escape hides the hint and is otherwise left to Pi", async () => {
	const t = setup();
	expect(t.press(ESC)).toBeUndefined();
	t.press(TAB);
	await settle();
	expect(t.press(ESC)).toEqual({ consume: true });
	expect(t.shown()).toBe("");
});

test("leaves Tab to Pi with text, a running agent, a focused menu or no finished reply", () => {
	const t = setup();
	t.state.editor = "src/";
	expect(t.press(TAB)).toBeUndefined();
	t.state.editor = "";
	t.state.idle = false;
	expect(t.press(TAB)).toBeUndefined();
	t.state.idle = true;
	t.state.focus = { handleInput() {} };
	expect(t.press(TAB)).toBeUndefined();
	t.state.focus = EDITOR;
	t.state.branch = [user("hi"), assistant("partial", "aborted")];
	expect(t.press(TAB)).toBeUndefined();
	t.state.branch = [];
	expect(t.press(TAB)).toBeUndefined();
	expect(t.calls).toHaveLength(0);
});

test("a requested hint says why there is none, and the next key clears it", async () => {
	const t = setup();
	const cases: [() => Promise<unknown>, string][] = [
		[async () => answer("SKIP"), "No clear next step"],
		[async () => answer("", "length"), "Hint failed (length)"],
		[() => Promise.reject(new Error("token=abc")), "Hint failed, check the model and login"],
	];
	for (const [reply, message] of cases) {
		t.state.reply = reply;
		t.press(TAB);
		await settle();
		expect(t.shown()).toBe(message);
	}
	t.press("x");
	expect(t.shown()).toBe("");
	t.state.modelFound = false;
	t.press(TAB);
	await settle();
	expect(t.shown()).toContain("not found");
});

test("asks on its own only with PI_HINT_AUTO_MS, and stays silent on failure", async () => {
	const manual = setup();
	manual.emit("agent_settled", { aborted: false });
	await settle();
	expect(manual.calls).toHaveLength(0);

	process.env.PI_HINT_AUTO_MS = "1";
	const auto = setup();
	auto.emit("agent_settled", { aborted: true });
	await settle();
	expect(auto.calls).toHaveLength(0);
	auto.emit("agent_settled", { aborted: false });
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(auto.shown()).toBe("Tab  Run the tests");
	auto.press("x");
	auto.state.reply = async () => answer("SKIP");
	auto.emit("agent_settled", { aborted: false });
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(auto.calls).toHaveLength(2);
	expect(auto.shown()).toBe("");
});

test("stays out of non-TUI modes and stops listening on shutdown", () => {
	expect(setup("print").listening()).toBe(false);
	const t = setup();
	t.emit("session_shutdown");
	expect(t.listening()).toBe(false);
});

test("parseHint rejects unusable output", () => {
	expect(parseHint(" Uruchom testy. ")).toBe("Uruchom testy.");
	for (const raw of ["", "SKIP", "tak", '{"next":"x"}', "/clear", "a\nb", "User: hi", "a".repeat(121)]) {
		expect(parseHint(raw)).toBeUndefined();
	}
});
