import assert from "node:assert/strict";
import mongoose from "mongoose";
import { describe, it } from "mocha";
import { createModels } from "../models/index.js";

const review = (changes = {}) => ({
  id: 3, bookingId: 7, reviewerId: "student-2", reviewedUserId: "owner-1",
  communicationRating: 5, itemCareRating: 4, overallRating: 5, comment: "  Great exchange.  ",
  createdAt: "2031-01-04", ...changes,
});

async function withModel(test) {
  const connection = mongoose.createConnection();
  try {
    await test(createModels(connection).Review);
  } finally { await connection.close(); }
}

describe("Review model (#216)", () => {
  it("is registered with the contract's indexes", () => withModel(async (Review) => {
    assert.equal(Review.collection.collectionName, "reviews");
    const indexes = Review.schema.indexes().map(([fields, options]) => [JSON.stringify(fields), Boolean(options.unique)]);
    for (const expected of [['{"id":1}', true], ['{"bookingId":1,"reviewerId":1}', true], ['{"reviewedUserId":1,"id":-1}', false]]) {
      assert.ok(indexes.some((index) => JSON.stringify(index) === JSON.stringify(expected)), expected[0]);
    }
  }));

  it("accepts a review, trims the comment and hides internal fields", () => withModel(async (Review) => {
    const document = new Review(review());
    await document.validate();
    const json = document.toJSON();
    assert.equal(json.comment, "Great exchange.");
    assert.equal(Object.hasOwn(json, "_id"), false);
    assert.equal(Object.hasOwn(json, "__v"), false);
  }));

  it("rejects bad IDs, ratings, comments, dates and self-reviews", () => withModel(async (Review) => {
    for (const changes of [
      { id: 0 }, { bookingId: 1.5 }, { reviewerId: undefined }, { reviewedUserId: "student-2" },
      { communicationRating: 0 }, { itemCareRating: 6 }, { overallRating: 4.5 }, { overallRating: undefined },
      { comment: "x".repeat(501) }, { createdAt: "2031-02-30" },
    ]) {
      await assert.rejects(new Review(review(changes)).validate(), mongoose.Error.ValidationError, JSON.stringify(changes));
    }
  }));
});
