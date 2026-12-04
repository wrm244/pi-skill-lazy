/**
 * Ask npm for the newest published version. `/skills doctor` only — nothing on the hot path
 * may touch the network, and a failure here just means the line is skipped.
 *
 * The answer is kept per package for the rest of the process: doctor can be run several times in
 * one session, and a registry round trip per run is latency nobody asked for. A failure is not
 * kept, so the next run still gets to try again.
 */
const answers = new Map<string, Promise<string | undefined>>();

export function fetchLatestVersion(packageName: string, timeoutMs = 2000): Promise<string | undefined> {
	const known = answers.get(packageName);
	if (known) return known;

	const request = requestLatest(packageName, timeoutMs);
	answers.set(packageName, request);
	// `requestLatest` never rejects, so this cannot produce an unhandled rejection.
	void request.then((version) => {
		if (version === undefined) answers.delete(packageName);
	});
	return request;
}

async function requestLatest(packageName: string, timeoutMs: number): Promise<string | undefined> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetch(`https://registry.npmjs.org/${packageName}/latest`, {
			signal: controller.signal,
		});
		if (!response.ok) return undefined;
		const body = (await response.json()) as { version?: unknown };
		return typeof body.version === "string" ? body.version : undefined;
	} catch {
		return undefined;
	} finally {
		clearTimeout(timer);
	}
}