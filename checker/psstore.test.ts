import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProduct, parseStoreLink } from "./psstore.ts";

const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}.html`, import.meta.url), "utf8");

const DELUXE = "UP9000-PPSA03016_00-MSM2DDE000000000";
const BASE = "UP9000-PPSA03016_00-MARVELSPIDERMAN2";
const SYNTHETIC = "UP0000-PPSA00000_00-PSPLUSSYNTHETIC0";

test("reads a regular discount with its end time", () => {
  assert.deepEqual(parseProduct(fixture("discounted"), DELUXE), {
    name: "Marvel’s Spider-Man 2 Digital Deluxe Edition",
    image: "https://image.api.playstation.com/vulcan/ap/rnd/202306/1301/bf9002aa05ee78610179d978eb5f1cb877cfd81828507f33.png",
    base: 7999,
    price: 3999,
    currency: "USD",
    psPlus: false,
    endTime: 1797926340000,
  });
});

// The base game page also lists the deluxe edition on sale (3999) and a free
// "Game Catalog" entry (0, PS Plus Extra). Neither is a discount on this product.
test("reports full price, ignoring other editions and the PS Plus Game Catalog", () => {
  assert.deepEqual(parseProduct(fixture("full-price-in-catalog"), BASE), {
    name: "Marvel’s Spider-Man 2",
    image: "https://image.api.playstation.com/vulcan/ap/rnd/202306/1219/1c7b75d8ed9271516546560d219ad0b22ee0a263b4537bd8.png",
    base: 6999,
    price: 6999,
    currency: "USD",
    psPlus: false,
    endTime: null,
  });
});

test("picks the deeper PS Plus price over a regular discount and flags it", () => {
  const product = parseProduct(fixture("psplus-synthetic"), SYNTHETIC);
  assert.equal(product.price, 2999);
  assert.equal(product.base, 5999);
  assert.equal(product.psPlus, true);
});

test("throws naming the product when the page has no data for it", () => {
  assert.throws(() => parseProduct("<html></html>", DELUXE), new RegExp(DELUXE));
  assert.throws(() => parseProduct(fixture("discounted"), BASE.replace("MARVEL", "OTHERX")), /OTHERX/);
});

test("throws when the product has a name but no price", () => {
  const noPrices = fixture("discounted").replaceAll('"price":{', '"gone":{');
  assert.throws(() => parseProduct(noPrices, DELUXE), /price/);
});

test("throws on a price that is not whole cents", () => {
  const badPrice = fixture("discounted").replaceAll('"discountedValue":3999', '"discountedValue":"3999"');
  assert.throws(() => parseProduct(badPrice, DELUXE), /price/);
});

test("throws on an end time that is not a timestamp", () => {
  const badEnd = fixture("discounted").replaceAll('"endTime":"1797926340000"', '"endTime":"soon"');
  assert.throws(() => parseProduct(badEnd, DELUXE), /endTime/);
});

test("parseStoreLink reads the product id from a PS Store product link", () => {
  assert.equal(parseStoreLink(`https://store.playstation.com/en-us/product/${DELUXE}`), DELUXE);
  assert.equal(parseStoreLink(` https://store.playstation.com/es-ar/product/${DELUXE}/?smcid=share `), DELUXE);
});

test("parseStoreLink asks for a specific edition when given a concept link", () => {
  assert.throws(() => parseStoreLink("https://store.playstation.com/en-us/concept/10002456"), /edition/);
});

test("parseStoreLink rejects anything that is not a PS Store product link", () => {
  const links = ["", "spider-man", `https://store.playstation.com.evil.example/en-us/product/${DELUXE}`, "https://store.playstation.com/en-us/product/not-an-id"];
  for (const link of links) assert.throws(() => parseStoreLink(link), /product link/, link);
});
