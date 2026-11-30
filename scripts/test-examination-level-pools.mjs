import assert from "node:assert/strict";
import { generateAttemptQuestions, isPriceEligibleForLevel } from "../lib/examination.ts";

function row(id, productKey, productName, payload, sourceSheet = "", eligibleLevels = []) {
  return {
    id,
    productKey,
    productName,
    payloadJson: JSON.stringify(payload),
    sourceSheet,
    eligibleLevelsJson: JSON.stringify(eligibleLevels),
  };
}

const price = Array.from({ length: 498 }, (_, index) => {
  const junior = index < 95;
  return row(
    index + 1,
    `price-${index + 1}`,
    `Price Product ${index + 1}`,
    { code: `P${index + 1}`, purchasePrice: 1000 + index, sellingPrice: 1500 + index },
    junior ? "500,100" : "500",
    junior ? ["senior", "junior"] : ["senior"],
  );
});
const supplier = Array.from({ length: 25 }, (_, index) => row(1000 + index, `supplier-${index}`, `Supplier Product ${index}`, { code: `S${index}`, supplier: `Supplier ${index % 4}`, purchaseDate: "28/11/2026" }));
const inventory = Array.from({ length: 30 }, (_, index) => row(2000 + index, `inventory-${index}`, `Inventory Product ${index}`, { statuses: ["low_sale"], expiry: "" }));
const pools = { price, supplier, inventory };

const junior = await generateAttemptQuestions("junior", pools);
const juniorPrice = junior.questions.filter((question) => question.section === "price");
assert.equal(juniorPrice.length, 10);
assert.ok(juniorPrice.every((question) => Number(question.productKey.replace("price-", "")) <= 95));

const senior = await generateAttemptQuestions("senior", pools);
const seniorPrice = senior.questions.filter((question) => question.section === "price");
assert.equal(seniorPrice.length, 50);
assert.ok(seniorPrice.every((question) => Number(question.productKey.replace("price-", "")) <= 498));

assert.equal(isPriceEligibleForLevel(price[0], "junior"), true);
assert.equal(isPriceEligibleForLevel(price[96], "junior"), false);
assert.equal(isPriceEligibleForLevel(price[96], "senior"), true);

const legacy = row(9999, "legacy", "Legacy Product", { purchasePrice: 1000, sellingPrice: 1500 });
assert.equal(isPriceEligibleForLevel(legacy, "junior"), true);
assert.equal(isPriceEligibleForLevel(legacy, "senior"), true);

console.log("Examination level pool tests passed");
