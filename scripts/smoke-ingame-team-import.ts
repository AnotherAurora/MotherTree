/**
 * In-game team import decode + name resolution smoke test.
 * Run: npm run smoke:ingame-team-import
 */
import { decodeIngameTeamCode } from "../src/lib/team-import/ingame-codec";
import {
  extractIngameCode,
  normalizeIngameCode,
} from "../src/lib/team-import/extract-ingame-code";
import { fetchSkeydbLineupCatalogs } from "../src/lib/team-import/fetch-skeydb-lineup-catalogs";
import { buildIngameTokenDictionaries } from "../src/lib/team-import/ingame-token-dictionaries";
import {
  buildMotherTreeNameMaps,
  resolveDecodedTeamToMotherTree,
} from "../src/lib/team-import/resolve-to-mothertree";

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`  ok — ${msg}`);
}

async function main(): Promise<void> {
  console.log("smoke-ingame-team-import");

  const catalogs = await fetchSkeydbLineupCatalogs();
  const dictionaries = buildIngameTokenDictionaries(catalogs);

  {
    const allowedKeys = new Set(["id", "name", "lineupToken"]);
    for (const kind of ["awakeners", "wheels", "covenants", "posses"] as const) {
      const records = catalogs[kind].records;
      assert(records.length > 0, `${kind}: bundled SKeyDB catalog non-empty`);
      assert(
        records.every((record) => {
          const keys = Object.keys(record);
          return (
            keys.every((key) => allowedKeys.has(key)) &&
            typeof record.id === "string" &&
            typeof record.name === "string"
          );
        }),
        `${kind}: bundled catalog is trimmed to id/name/lineupToken`,
      );
    }
  }

  {
    const rejected = (fn: () => unknown): boolean => {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    };
    assert(rejected(() => normalizeIngameCode("")), "rejects empty code");
    assert(
      rejected(() => normalizeIngameCode("not a code")),
      "rejects missing @@ wrapper",
    );
    assert(
      rejected(() => normalizeIngameCode("@@@@")),
      "rejects empty @@ payload",
    );
    assert(
      rejected(() => normalizeIngameCode(`@@${"a".repeat(600)}@@`)),
      "rejects oversized code before any reads",
    );
    assert(
      normalizeIngameCode("prefix @@laaIaaaaaaaaaaaaX@@ suffix") ===
        "@@laaIaaaaaaaaaaaaX@@",
      "normalizes embedded code",
    );
  }

  {
    const code = "@@laaIaaaaaaaaaaaaX@@";
    const decoded = decodeIngameTeamCode(code, dictionaries);
    assert(decoded.slots[0]?.awakenerId === "awakener-0026", "slot1 awakener-0026");
    assert(decoded.slots[1]?.awakenerId == null, "slot2 empty awakener");
    assert(decoded.slots[3]?.awakenerId === "awakener-0003", "slot4 awakener-0003");
  }

  {
    const extracted = extractIngameCode(
      "Share text before @@laaIaaaaaaaaaaaaX@@ and after",
    );
    assert(extracted === "@@laaIaaaaaaaaaaaaX@@", "extract code from share block");
  }

  {
    const fakeOptionsFromCatalog = {
      awakeners: catalogs.awakeners.records.map((row, index) => ({
        value: index + 1,
        label: row.name,
      })),
      wheels: catalogs.wheels.records.map((row, index) => ({
        value: 1000 + index + 1,
        label: row.name,
      })),
      covenants: catalogs.covenants.records.map((row, index) => ({
        value: 2000 + index + 1,
        label: row.name,
      })),
      posses: catalogs.posses.records.map((row, index) => ({
        value: 3000 + index + 1,
        label: row.name,
      })),
    };
    const nameMaps = buildMotherTreeNameMaps(fakeOptionsFromCatalog);
    const decoded = decodeIngameTeamCode("@@laaIaaaaaaaaaaaaX@@", dictionaries);
    const resolved = resolveDecodedTeamToMotherTree(decoded, catalogs, nameMaps);
    assert(resolved.slots[0]?.awakenerId != null, "resolved slot1 awakener id");
    assert(resolved.slots[3]?.awakenerId != null, "resolved slot4 awakener id");
    assert(
      resolved.slots.every((slot) => slot.covenantStatSetId == null),
      "covenantStatSetId stays null on all slots",
    );
  }

  console.log("\nAll smoke-ingame-team-import checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
