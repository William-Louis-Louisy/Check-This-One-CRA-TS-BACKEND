import { input, validateIds, validateBody, validateBadgeUpdate } from "../validation/requests";
import BadgeController from "../controllers/badge.controller";
import { authenticate, requireAdmin } from "../middlewares/authorization";

const express = require("express");
const badgeRouter = express.Router();

// CREATE BADGE
badgeRouter.post("/badge", authenticate, requireAdmin, validateBody(input.badge), BadgeController.createBadge);

// GET ALL BADGES
badgeRouter.get("/badges", BadgeController.getAllBadges);

// DELETE BADGE
badgeRouter.delete("/badge/:id", authenticate, requireAdmin, validateIds("id"), BadgeController.deleteBadge);

// UPDATE BADGE
badgeRouter.put("/badge/:id", authenticate, requireAdmin, validateIds("id"), validateBadgeUpdate, BadgeController.updateBadge);

// CHECK BADGES FOR ALL USERS
badgeRouter.post("/check-badges", authenticate, requireAdmin, BadgeController.badgesVerification);

// DROP BADGE TABLE
// badgeRouter.get("/drop-badge-table", BadgeController.dropBadgeTable);

export default badgeRouter;
