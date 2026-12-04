import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchLatestVersion } from "../src/latest.ts";

function jsonResponse(body: unknown): Response {
	return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

describe("fetchLatestVersion", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("asks npm once per package", async () => {
		const fetchMock = vi.fn(async () => jsonResponse({ version: "9.9.9" }));
		vi.stubGlobal("fetch", fetchMock);

		expect(await fetchLatestVersion("pi-skill-lazy")).toBe("9.9.9");
		expect(await fetchLatestVersion("pi-skill-lazy")).toBe("9.9.9");

		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("asks npm again for a different package", async () => {
		const fetchMock = vi.fn(async () => jsonResponse({ version: "1.2.3" }));
		vi.stubGlobal("fetch", fetchMock);

		await fetchLatestVersion("package-one");
		await fetchLatestVersion("package-two");

		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("tries again after a failure instead of remembering it", async () => {
		let calls = 0;
		vi.stubGlobal("fetch", async () => {
			calls += 1;
			if (calls === 1) throw new Error("offline");
			return jsonResponse({ version: "2.0.0" });
		});

		expect(await fetchLatestVersion("flaky-package")).toBeUndefined();
		expect(await fetchLatestVersion("flaky-package")).toBe("2.0.0");
	});
});
