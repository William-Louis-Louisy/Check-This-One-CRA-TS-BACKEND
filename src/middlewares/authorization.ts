import { Request, RequestHandler } from "express";
import { getSessionJwt, hasValidCsrfToken, isSafeMethod } from "./session";
import jwt, { JwtPayload } from "jsonwebtoken";
import { dataSource } from "../database/data-source";
import { List } from "../models/list.model";
import { User } from "../models/user.model";
import {
  AuthPrincipal,
  isAdmin,
  mayManageList,
  mayManageUser,
  mayReadList,
} from "./authorization.policy";

declare global {
  namespace Express {
    interface Request {
      auth?: AuthPrincipal;
      authenticatedUser?: User;
    }
  }
}


const resolvePrincipal = async (
  req: Request
): Promise<AuthPrincipal | undefined> => {
  const token = getSessionJwt(req);
  if (!token) return undefined;

  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not configured");

  let decoded: JwtPayload;
  try {
    const payload = jwt.verify(token, secret, { algorithms: ["HS256"] });
    if (typeof payload === "string" || typeof payload.id !== "number") {
      return undefined;
    }
    decoded = payload;
  } catch {
    return undefined;
  }

  if (!Number.isSafeInteger(decoded.id) || decoded.id <= 0) {
    return undefined;
  }

  // Always resolve the role from the database, never trust a client-supplied role.
  const user = await dataSource.getRepository(User).findOne({
    where: { id: decoded.id },
  });
  if (!user) return undefined;

  // A signed but revoked JWT must never authenticate again.
  if (typeof decoded.sv !== "number" || decoded.sv !== user.session_version) {
    return undefined;
  }

  // Request-scoped only: session restoration can reuse the already verified row.
  req.authenticatedUser = user;
  return {
    userId: user.id,
    role: user.role === "admin" ? "admin" : "user",
  };
};

export const authenticate: RequestHandler = async (req, res, next) => {
  // Rejected or revoked sessions, as well as successful sessions, must not be cached.
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const auth = await resolvePrincipal(req);
    if (!auth) {
      return res.status(401).json({ message: "Authentication required" });
    }
    // Mutations backed by a browser cookie require the session-bound CSRF token.
    if (!isSafeMethod(req.method) && !hasValidCsrfToken(req)) {
      return res.status(403).json({ message: "Invalid CSRF token" });
    }
    req.auth = auth;
    next();
  } catch (error) {
    next(error);
  }
};

// Optional identity for public endpoints with owner-specific data.
export const optionalAuthenticate: RequestHandler = async (req, res, next) => {
  try {
    req.auth = await resolvePrincipal(req);
    // Public routes with owner-specific responses must not be cached either.
    res.setHeader("Cache-Control", "private, no-store");
    next();
  } catch (error) {
    next(error);
  }
};

export const requireAdmin: RequestHandler = (req, res, next) => {
  if (!req.auth) return res.status(401).json({ message: "Authentication required" });
  if (!isAdmin(req.auth)) return res.status(403).json({ message: "Forbidden" });
  next();
};

const parseId = (value: string): number | undefined => {
  if (!/^[1-9]\d*$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) && id <= 2147483647 ? id : undefined;
};

export const requireSelf = (param = "id"): RequestHandler => (req, res, next) => {
  if (!req.auth) return res.status(401).json({ message: "Authentication required" });
  const userId = parseId(req.params[param]);
  if (!userId) return res.status(400).json({ message: "Invalid user ID" });
  if (req.auth.userId !== userId) {
    return res.status(403).json({ message: "Forbidden" });
  }
  next();
};

export const requireSelfOrAdmin = (param = "id"): RequestHandler => (req, res, next) => {
  if (!req.auth) return res.status(401).json({ message: "Authentication required" });
  const userId = parseId(req.params[param]);
  if (!userId) return res.status(400).json({ message: "Invalid user ID" });
  if (!mayManageUser(req.auth, userId)) {
    return res.status(403).json({ message: "Forbidden" });
  }
  next();
};

export const requireListOwner = (param = "id"): RequestHandler =>
  async (req, res, next) => {
    if (!req.auth) return res.status(401).json({ message: "Authentication required" });
    const id = parseId(req.params[param]);
    if (!id) return res.status(400).json({ message: "Invalid list ID" });

    try {
      const list = await dataSource.getRepository(List).findOne({ where: { id } });
      if (!list) return res.status(404).json({ message: "List not found" });
      if (!mayManageList(req.auth, list.creator_id)) {
        return res.status(403).json({ message: "Forbidden" });
      }
      next();
    } catch (error) {
      next(error);
    }
  };

export const allowListRead = (param = "id"): RequestHandler =>
  async (req, res, next) => {
    const id = parseId(req.params[param]);
    if (!id) return res.status(400).json({ message: "Invalid list ID" });
    try {
      const list = await dataSource.getRepository(List).findOne({ where: { id } });
      if (!list || !mayReadList(req.auth, list.creator_id, list.privacy)) {
        return res.status(404).json({ message: "List not found" });
      }
      next();
    } catch (error) {
      next(error);
    }
  };
