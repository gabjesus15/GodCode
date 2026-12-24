import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GET /api/system/og detrás del proxy: `req.url` trae la dirección interna del contenedor.
 * El logo sale del disco, así que la tarjeta se dibuja sin pedir nada por red y sin
 * depender del dominio; si el logo no se puede leer, sale sin él.
 */
const fs = vi.hoisted(() => ({ failLogo: false }));

vi.mock("fs/promises", async (importOriginal) => {
	const actual = await importOriginal<typeof import("fs/promises")>();
	const readFile = (async (...args: Parameters<typeof actual.readFile>) => {
		if (fs.failLogo && String(args[0]).endsWith("logo.png")) throw new Error("ENOENT");
		return actual.readFile(...args);
	}) as typeof actual.readFile;
	return { ...actual, default: { ...actual, readFile }, readFile };
});

import { GET } from "@/app/api/system/og/route";

const INTERNAL_ORIGIN = "https://0.0.0.0:3000";
const PNG_SIGNATURE = "89504e470d0a1a0a";

async function renderCard(query = ""): Promise<Buffer> {
	const res = await GET(new Request(`${INTERNAL_ORIGIN}/api/system/og${query}`));
	expect(res.status).toBe(200);
	expect(res.headers.get("content-type")).toBe("image/png");
	return Buffer.from(await res.arrayBuffer());
}

function expectCard(png: Buffer) {
	expect(png.subarray(0, 8).toString("hex")).toBe(PNG_SIGNATURE);
	expect(png.readUInt32BE(16)).toBe(1200);
	expect(png.readUInt32BE(20)).toBe(630);
}

describe("GET /api/system/og", () => {
	const realFetch = globalThis.fetch;
	let networkRequests: string[] = [];

	beforeEach(() => {
		fs.failLogo = false;
		networkRequests = [];
		// `next/og` carga su propio WebAssembly con un `data:` URL: eso no sale a la red.
		vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = input instanceof Request ? input.url : String(input);
			if (url.startsWith("data:")) return realFetch(input, init);
			networkRequests.push(url);
			throw new Error(`La tarjeta no debe pedir nada por red: ${url}`);
		});
	});
	afterEach(() => vi.unstubAllGlobals());

	it.each([
		["Gcode POS", ""],
		["Gcode Labs", "?v=labs"],
	])("dibuja la tarjeta de %s con la dirección interna del proxy", async (_name, query) => {
		expectCard(await renderCard(query));
		expect(networkRequests).toEqual([]);
	});

	it("sin el logo, la tarjeta sale igual pero sin él", async () => {
		const withLogo = await renderCard();
		fs.failLogo = true;
		const withoutLogo = await renderCard();

		expectCard(withoutLogo);
		expect(withoutLogo.equals(withLogo)).toBe(false);
	});
});
