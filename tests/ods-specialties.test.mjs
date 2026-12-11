import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("les domaines ODS COA et CTA sont distincts et pilotés par la voie", async () => {
    const source = await readFile(new URL("../app.js", import.meta.url), "utf8");

    const coa = [
        "COMBO", "AER", "ART", "BLD", "BLD LEG", "GEN", "GEN LEG",
        "INF", "INF LEG", "RGE", "MAI", "MMA", "MVT", "NBC", "SEC", "SIC"
    ];
    const cta = ["EPS", "GRH", "PBF", "RGE", "RHL", "SIC", "TOI", "COM"];

    for (const code of coa) assert.match(source, new RegExp('\\["' + code.replace(/[.*+?^${}()|[\]\\]/g, "\\\\$&") + '"'));
    for (const code of cta) assert.match(source, new RegExp('\\["' + code + '"'));

    assert.match(source, /specialtyOptions\.ODS\[voieSelect\.value\]/);
    assert.match(source, /voieSelect\.addEventListener\("change", updateContestFields\)/);
});
