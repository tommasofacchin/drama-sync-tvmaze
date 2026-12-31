// Checks for the alternative titles we keep. Run: npm run test:aliases

import assert from "node:assert";
import { aliasNames } from "./aliases";

assert.deepStrictEqual(
  aliasNames(
    [{ name: "Family Plan", country: null }, { name: "가족계획", country: null }, { name: "Family Matters", country: null }],
    ["Family Planning", "가족계획"]
  ),
  ["Family Plan", "Family Matters"]
);

assert.deepStrictEqual(
  aliasNames(
    [
      { name: "Round Six", country: null },
      { name: "Ojingeo Game", country: { code: "KR" } },
      { name: "Игра в кальмара", country: { code: "RU" } },
      { name: "Nyerd meg az életed", country: { code: "HU" } },
      { name: "Гоблин", country: null },
      { name: "Squid Game 2 - (S2)", country: null },
      { name: "squid game", country: null },
    ],
    ["Squid Game", "오징어 게임"]
  ),
  ["Round Six", "Ojingeo Game"]
);

console.log("aliases: ok");
