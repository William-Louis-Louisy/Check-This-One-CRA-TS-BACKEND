import { asyncRoute } from "../middlewares/api-error";
import { input, validateIds, validateBody, validateQuery } from "../validation/requests";
import UserController from "../controllers/user.controller";
import { authenticate, optionalAuthenticate, requireAdmin, requireSelfOrAdmin } from "../middlewares/authorization";

const express = require("express");
const userRouter = express.Router();

// CREATE USER
userRouter.post("/register", validateBody(input.register), UserController.createUser);

// LOGIN USER
userRouter.post("/login", validateBody(input.login), UserController.loginUser);

// LOGOUT USER
userRouter.post("/logout", authenticate, UserController.logoutUser);

// RESTORE AUTHENTICATED SESSION
userRouter.get("/session", authenticate, asyncRoute(UserController.getSession));

// UPDATE A USER BY ID
userRouter.put("/update/:id", authenticate, requireSelfOrAdmin("id"), validateIds("id"), validateBody(input.updateUser), UserController.updateUser);

// GET A USER BY ID
userRouter.get("/user/:id", optionalAuthenticate, validateIds("id"), UserController.getUser);

// GET LISTS LIKED BY A USER
userRouter.get("/user/:id/lists", optionalAuthenticate, validateIds("id"), UserController.getListsLikedByUser);

// GET ALL USERS
userRouter.get("/users/getAll", authenticate, requireAdmin, UserController.getAllUsers);

// CHECK USERNAME AVAILABILITY
userRouter.get(
  "/users/check-username-availability",
  validateQuery(input.usernameQuery), UserController.checkUsernameAvailability
);

// CHECK EMAIL AVAILABILITY
userRouter.get(
  "/users/check-email-availability",
  validateQuery(input.emailQuery), UserController.checkEmailAvailability
);

// GET ALL BADGES OF A USER
userRouter.get("/user/:id/badges", validateIds("id"), UserController.getAllBadgesOfUser);

// GET USER STATS
userRouter.get("/user/:id/stats", optionalAuthenticate, validateIds("id"), UserController.getUserStats);

// RESET USER PASSWORD
userRouter.post("/reset-password", validateBody(input.resetRequest), UserController.requestResetPassword);

// RESET USER PASSWORD
userRouter.post("/reset-password/confirm", validateBody(input.resetConfirm), UserController.resetPassword);

export default userRouter;
