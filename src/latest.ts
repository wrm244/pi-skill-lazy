/**
 * Ask npm for the newest published version. `/skills doctor` only — nothing on the hot path
 * may touch the network, and a failure here just means the line is skipped.
 */
export async function fetchLatestVersion(packageName: string, timeoutMs = 2000): Promise<string | undefined> {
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