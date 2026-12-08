import mongoose from "mongoose";
import { counterSchema } from "../../models/counter.js";
import { seedDefinitions } from "../../seed/prepare.js";

// Test schemas only. Production seeding requires the actual feature schemas;
// these deliberately small models exercise Mongoose validation and real unique
// indexes without taking over any feature owner's model implementation.
export function seedTestModels(connection, prefix) {
  const schemas = {
    User: { id: String, kind: String, name: String, displayName: String, campusArea: String, emailVerified: Boolean, authVersion: Number },
    Listing: { id: Number, ownerId: String, title: { type: String, validate: (value) => value !== "reject-by-model" }, category: String, description: String, price: Number, image: String, rentalTerms: String, status: String },
    Booking: { id: Number, listingId: Number, ownerId: String, borrowerId: String, startDate: String, endDate: String, status: String, totalPrice: Number, terms: Object, extensionRequest: Object, extensionSequence: Number, pickupCheck: Object, returnCheck: Object, createdAt: String, sourceOfferId: Number },
    Conversation: { id: Number, listingId: Number, participantIds: [String], participantKey: String, createdAt: Date, updatedAt: Date },
    Message: { reference: Object, id: Number, conversationId: Number, senderId: String, type: String, text: String, sentAt: Date, totalPrice: Number, startDate: String, endDate: String, status: String, bookingId: Number },
    ItemRequest: { id: Number, requesterId: String, itemName: String, neededBy: String, neededUntil: String, approximateArea: String, targetPrice: Number, details: String, status: String, createdAt: Date, responses: [Object] },
    QuickBorrowRequest: { id: Number, requesterId: String, itemName: String, neededBy: String, neededTime: String, borrowDuration: String, approximateArea: String, details: String, status: String, createdAt: Date },
    Review: { id: Number, bookingId: Number, reviewerId: String, reviewedUserId: String, communicationRating: Number, itemCareRating: Number, overallRating: Number, comment: String, createdAt: String },
    SavedItem: { userId: String, listingId: Number, createdAt: Date },
    NotificationRead: { userId: String, notificationId: String, readAt: Date },
    Report: { id: String, reporterId: String, rentalId: Number, conversationId: Number, listingId: Number, reason: String, description: String, imageName: String, status: String, createdAt: Date },
  };
  const models = { Counter: connection.model("SeedCounter", counterSchema, `${prefix}_counters`) };
  for (const definition of seedDefinitions) {
    const schema = new mongoose.Schema({ ...schemas[definition.model], updatedAt: Date }, {
      strict: "throw", autoCreate: false, bufferCommands: false,
    });
    schema.index(Object.fromEntries(definition.key.map((key) => [key, 1])), { unique: true });
    if (definition.model === "Review") schema.index({ bookingId: 1, reviewerId: 1 }, { unique: true });
    if (definition.model === "Conversation") schema.index({ listingId: 1, participantKey: 1 }, { unique: true });
    models[definition.model] = connection.model(definition.model, schema, `${prefix}_${definition.collection}`);
  }
  return models;
}
