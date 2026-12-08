import { Router } from "express";
import { reportReasons } from "../../shared/options.mjs";
import { chatStore } from "../services/conversations.js";
import { isImageName, maxDescriptionLength, reportJSON } from "../models/report.js";

export { maxDescriptionLength };

export const reportsRouter = Router();
export const communityRulesRouter = Router();

export const communityRules = [
  {
    id: "suitable-items",
    title: "Suitable items",
    body: "Electronics, supplies, tools, sports gear, games and appropriate household items.",
  },
  {
    id: "prohibited-items",
    title: "Prohibited items",
    body: "Unsafe, illegal, age-restricted, controlled, medical, stolen or inappropriate goods.",
  },
  {
    id: "sharing-rules",
    title: "Simple sharing rules",
    body: "Meet in shared spaces. Agree on terms. Return items on time in the agreed condition. Report problems through DormShare.",
  },
];

const text = (value) => (typeof value === "string" ? value.trim() : "");
const sameId = (first, second) => first === second || String(first) === String(second);

const hasId = (value) => value !== undefined && value !== null && value !== "";

const isIdInput = (value) => !hasId(value) ||
  ((typeof value === "number" || typeof value === "string") &&
    /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)));

reportsRouter.post("/", async (request, response) => {
  const { reason, description, imageName = "", rentalId, listingId, conversationId } = request.body ?? {};
  const trimmed = text(description);
  if (!reportReasons.includes(reason) || !trimmed || trimmed.length > maxDescriptionLength ||
      typeof imageName !== "string" || !isImageName(imageName.trim()) ||
      ![rentalId, listingId, conversationId].every(isIdInput)) {
    return response.status(400).json({ error: "Invalid report details." });
  }

  const { database, mockDataStore } = request.app.locals;
  const Report = database?.models?.Report;
  const data = Report ? null : await mockDataStore.load();
  const { currentUserId } = request;

  const rental = !hasId(rentalId) ? undefined : Report
    ? await database.models.Booking.findOne({
        id: Number(rentalId),
        $or: [{ ownerId: currentUserId }, { borrowerId: currentUserId }],
      }).select("id listingId -_id").lean()
    : data.rentals.find((item) => sameId(item.id, rentalId) &&
        (sameId(item.ownerId, currentUserId) || sameId(item.borrowerId, currentUserId)));

  const found = !hasId(conversationId) ? null : Report
    ? await database.models.Conversation.findOne({
        id: Number(conversationId), participantIds: currentUserId,
      }).select("id listingId participantIds -_id").lean()
    : await chatStore(request.app).find(Number(conversationId));

  const conversation = found?.participantIds.some((id) => sameId(id, currentUserId))
    ? found : undefined;
  if ((hasId(rentalId) && !rental) || (hasId(conversationId) && !conversation)) {
    return response.status(400).json({ error: "Invalid report details." });
  }

  // Every reference must agree on one listing, so a moderator sees a consistent report.
  const linkedListingIds = [rental?.listingId, conversation?.listingId, hasId(listingId) ? listingId : undefined]
    .filter((id) => id != null);
  if (!linkedListingIds.every((id) => sameId(id, linkedListingIds[0]))) {
    return response.status(400).json({ error: "Invalid report details." });
  }

  // A listing reached through the reporter's own rental or conversation is always
  // allowed. One reported directly must be published or the reporter's own.
  const viaRecord = rental?.listingId ?? conversation?.listingId ?? undefined;
  const targetId = viaRecord ?? (hasId(listingId) ? listingId : undefined);
  const listing = targetId === undefined ? undefined : Report
    ? await database.models.Listing.findOne({
        id: Number(targetId),
        ...(viaRecord === undefined ? {
          $or: [{ status: "published" }, { ownerId: currentUserId }],
        } : {}),
      }).select("id -_id").lean()
    : data.listings.find((item) => sameId(item.id, targetId) &&
        (viaRecord !== undefined || item.status === "published" ||
          sameId(item.ownerId, currentUserId)));
  if (viaRecord === undefined && hasId(listingId) && !listing) {
    return response.status(400).json({ error: "Invalid report details." });
  }

  const report = {
    id: `DS-${Report ? await database.allocateId("report") : (data.reports ??= []).length + 101}`,
    reporterId: currentUserId,
    rentalId: rental?.id,
    conversationId: conversation?.id,
    listingId: listing?.id,
    reason,
    description: trimmed,
    imageName: imageName.trim(),
    status: "awaiting moderator review",
    createdAt: new Date().toISOString(),
  };
  if (Report) return response.status(201).json(await Report.create(report));
  data.reports.push(reportJSON(null, report));
  response.status(201).json(report);
});

reportsRouter.get("/:id", async (request, response) => {
  const Report = request.app.locals.database?.models?.Report;
  const report = Report
    ? await Report.findOne({ id: request.params.id, reporterId: request.currentUserId })
    : ((await request.app.locals.mockDataStore.load()).reports ?? [])
        .find((item) => item.id === request.params.id);
  // Other users get the same 404, so report ids can't be probed.
  if (!report || report.reporterId !== request.currentUserId) {
    return response.status(404).json({ error: "Report not found." });
  }
  response.json(report);
});

communityRulesRouter.get("/", (_request, response) => {
  response.json(communityRules);
});
