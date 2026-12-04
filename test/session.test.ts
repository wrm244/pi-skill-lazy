import { describe, expect, it } from "vitest";
import { hasCustomEntry } from "../src/session.ts";

describe("hasCustomEntry", () => {
	it("finds an entry of that custom type", () => {
		const entries = [
			{ type: "message", role: "user" },
			{ type: "custom", customType: "skill-lazy-startup", data: { text: "[skill-lazy] …" } },
		];
		expect(hasCustomEntry(entries, "skill-lazy-startup")).toBe(true);
	});

	it("ignores custom entries of other extensions", () => {
		const entries = [{ type: "custom", customType: "someone-else" }];
		expect(hasCustomEntry(entries, "skill-lazy-startup")).toBe(false);
	});

	it("is false for a fresh session", () => {
		expect(hasCustomEntry([], "skill-lazy-startup")).toBe(false);
	});

	it("survives entries that are not objects", () => {
		expect(hasCustomEntry([null, undefined, "text", 7], "skill-lazy-startup")).toBe(false);
	});
});
