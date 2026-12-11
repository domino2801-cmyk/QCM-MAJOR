import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("les spécialités EMIA dépendent de la voie d'admission", async () => {
    const source = await readFile(new URL("../app.js", import.meta.url), "utf8");

    assert.match(source, /EMIA:\s*\{/);
    assert.match(source, /EPREUVES:\s*\[\s*\["SI", "Sciences \(SI\)"\],\s*\["SES", "Sciences économiques et sociales \(SES\)"\],\s*\["L", "Lettres \(L\)"\]/);
    assert.match(source, /TITRES:\s*\[\["OTHER", "Autre \(à préciser\)"\]\]/);
    assert.match(source, /specialtyOptions\[concours\]\[voieSelect\.value\]/);
});
