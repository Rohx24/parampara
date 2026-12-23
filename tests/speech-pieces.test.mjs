import assert from "node:assert/strict";
import { test } from "node:test";
import { speechPieces } from "../src/lib/speechPieces.js";

test("the first sentence is on its own and later ones are grouped", () => {
  const text = "Meenu went to the garden early. A mango was gone! Paati laughed. They looked up.";
  assert.deepEqual(speechPieces(text), [
    "Meenu went to the garden early.",
    "A mango was gone! Paati laughed. They looked up.",
  ]);
});

test("a very short opening is joined to the next sentence", () => {
  assert.deepEqual(speechPieces("Yes! It was the little monkey."), ["Yes! It was the little monkey."]);
});

test("Hindi full stops and new lines end a sentence, and no words are lost", () => {
  const sentence = "मीनू सुबह जल्दी बगीचे में गई और उसने पेड़ को देखा।";
  const text = Array(12).fill(sentence).join(" ") + "\nअंत";
  const pieces = speechPieces(text);
  assert.equal(pieces[0], sentence);
  assert.ok(pieces.every((p) => p.length <= 221));
  assert.equal(pieces.join(" "), text.replace("\n", " "));
});

test("text with no full stop stays whole, and empty text gives nothing", () => {
  assert.deepEqual(speechPieces("வணக்கம்"), ["வணக்கம்"]);
  assert.deepEqual(speechPieces("  "), []);
});
