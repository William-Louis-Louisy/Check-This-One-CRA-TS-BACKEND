import { RequestHandler } from "express";
import { z } from "zod";
import { ApiError } from "../middlewares/api-error";
import { mediaIdentity } from "../services/media-identity";

const sqlInteger = 2147483647;
const numericId = z.number().int().min(1).max(sqlInteger);
const decimalId = z.string().regex(/^[1-9][0-9]{0,9}$/).refine(v => Number(v) <= sqlInteger);
const positiveId = z.union([decimalId, numericId]);
const text = (max = 255) => z.string().max(max);
const filled = (max = 255) => text(max).refine(v => v.trim().length > 0);
const credentials = z.object({ email: filled(), password: filled(1024) });
const optionalText = text().nullable().optional();
const tagNames = z.array(filled()).max(50);
const listFields = z.object({ title: filled(), description: filled() });

export const input = {
  register: credentials.extend({ user_name: filled() }),
  login: credentials,
  updateUser: z.object({
    username: optionalText, country: optionalText, city: optionalText,
    catchline: optionalText, introduction: optionalText,
    avatar: text(10 * 1024 * 1024).nullable().optional()
  }).refine(v => v.username !== null && v.username !== ""),
  resetRequest: z.object({ email: filled(), lang: text(16).optional() }),
  resetConfirm: z.object({ token: filled(128), password: filled(1024) }),
  contact: z.object({
    email: z.string().max(254).email(), subject: filled(), message: filled(10000)
  }),
  createList: listFields.extend({
    tags: z.array(z.object({ name: filled(), name_fr: filled() })).max(50)
  }),
  updateList: listFields.extend({ privacy: z.enum(["public", "private"]) }),
  filteredLists: z.object({ tags: tagNames.nullish() }),
  filteredListsQuery: z.object({
    title: text().optional(), creator_id: z.union([decimalId, z.literal("")]).optional(),
    type: text(32).optional()
  }),
  usernameQuery: z.object({ user_name: filled() }),
  emailQuery: z.object({ email: filled() }),
  badge: z.object({ name: filled(), name_en: filled(), description: filled(), description_en: filled(), icon: filled() }),
  media: z.object({
    provider_id: z.union([text(128), z.number().int().safe()]), title: filled(),
    poster_path: filled(), type: z.enum(["movie", "show", "youtube", "podcast"]),
    source: text(32).optional()
  }).refine(v => validMedia(v.type, v.provider_id, v.source), "Invalid media identity")
};

function validMedia(type: unknown, id: unknown, source: unknown) {
  try {
    mediaIdentity(type, id, source);
    return true;
  } catch {
    return false;
  }
}

export const validateMediaLookup: RequestHandler = (req, res, next) => {
  const { type, source } = req.query;
  if (type !== undefined || source !== undefined
    ? !validMedia(type, req.params.id, source)
    : !decimalId.safeParse(req.params.id).success) {
    return next(new ApiError(400, "Invalid media identity"));
  }
  next();
};

export const validateIds = (...names: string[]): RequestHandler => (req, res, next) => {
  if (!names.every(name => decimalId.safeParse(req.params[name]).success)) {
    return next(new ApiError(400, "Invalid resource ID"));
  }
  next();
};

export const validateBody = (schema: z.ZodTypeAny): RequestHandler => (req, res, next) => {
  const result = schema.safeParse(req.body);
  if (!result.success) return next(new ApiError(400, "Invalid request body"));
  req.body = result.data;
  next();
};

export const validateQuery = (schema: z.ZodTypeAny): RequestHandler => (req, res, next) => {
  if (!schema.safeParse(req.query).success) return next(new ApiError(400, "Invalid query parameters"));
  next();
};

export const validateBadgeUpdate: RequestHandler = (req, res, next) => {
  // The URL is authoritative; accept the old client's matching body ID.
  const result = input.badge.extend({ id: positiveId.optional() }).safeParse(req.body);
  if (!result.success || (result.data.id !== undefined && String(result.data.id) !== req.params.id)) {
    return next(new ApiError(400, "Invalid badge data"));
  }
  const { id, ...fields } = result.data;
  req.body = fields;
  next();
};

const pagination = z.object({
  page: decimalId.optional(),
  limit: decimalId.optional(),
  paginate: z.enum(["true", "false"]).optional()
});
export function readPagination(query: unknown) {
  const parsed = pagination.safeParse(query);
  if (!parsed.success) throw new ApiError(400, "Invalid pagination parameters");
  const { page = "1", limit = "10", paginate } = parsed.data;
  const enabled = paginate !== "false";
  const size = Number(limit);
  const number = Number(page);
  if (enabled && ![10, 20, 50, 100].includes(size)) {
    throw new ApiError(400, "Invalid limit value. It should be one of these values: 10, 20, 50, 100.");
  }
  return { limit: size, page: number, paginate: enabled, offset: (number - 1) * size };
}
