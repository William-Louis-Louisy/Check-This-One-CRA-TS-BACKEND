import { NextFunction, Request, Response } from "express";
import { Badge } from "../models/badge.model";
import { dataSource } from "../database/data-source";
import { checkAllBadgesForAllUsers } from "../services/badge.services";

const BadgeController = {
  // CREATE BADGE
  createBadge: async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Get badge data from request body
      const { name, name_en, description, description_en, icon } = req.body;
      if (!name || !name_en || !description || !description_en || !icon) {
        return res.status(400).json({ message: "Missing badge data" });
      }

      // Create badge
      const badge = new Badge();
      badge.name = name;
      badge.name_en = name_en;
      badge.description = description;
      badge.description_en = description_en;
      badge.icon = icon;

      // Save badge
      const badgeRepository = dataSource.getRepository(Badge);
      const savedBadge = await badgeRepository.save(badge);

      return res.status(200).json({ badge: savedBadge });
    } catch (error) {
      return next(error);
    }
  },

  // GET ALL BADGES
  getAllBadges: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const badgeRepository = dataSource.getRepository(Badge);
      const badges = await badgeRepository.find();

      return res.status(200).json({ badges });
    } catch (error) {
      return next(error);
    }
  },

  // DELETE BADGE
  deleteBadge: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const badge_id = req.params.id;
      if (!badge_id) {
        return res.status(400).json({ message: "Missing badge id" });
      }

      const badgeRepository = dataSource.getRepository(Badge);
      const badge = await badgeRepository.findOne({
        where: { id: parseInt(badge_id) },
      });
      if (!badge) {
        return res.status(404).json({ message: "Badge not found" });
      }

      await badgeRepository.remove(badge);

      return res.status(200).json({ message: "Badge deleted" });
    } catch (error) {
      return next(error);
    }
  },

  // UPDATE BADGE
  updateBadge: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const badge_id = req.params.id;
      if (!badge_id) {
        return res.status(400).json({ message: "Missing badge id" });
      }

      const badgeRepository = dataSource.getRepository(Badge);
      const badge = await badgeRepository.findOne({
        where: { id: parseInt(badge_id) },
      });
      if (!badge) {
        return res.status(404).json({ message: "Badge not found" });
      }

      const { name, name_en, description, description_en, icon } = req.body;
      badge.name = name;
      badge.name_en = name_en;
      badge.description = description;
      badge.description_en = description_en;
      badge.icon = icon;

      const savedBadge = await badgeRepository.save(badge);

      return res.status(200).json({ badge: savedBadge });
    } catch (error) {
      return next(error);
    }
  },

  // CHECK BADGES FOR ALL USERS
  badgesVerification: async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    try {
      void checkAllBadgesForAllUsers().catch(() => {
        console.error("[api] Background badge verification failed");
      });

      return res.status(200).json({ message: "Badges verification started" });
    } catch (error) {
      return next(error);
    }
  },

  // DROP TABLE IF EXISTS `badge`;
  // dropBadgeTable: async (req: Request, res: Response, next: NextFunction) => {
  //   try {
  //     const badgeRepository = dataSource.getRepository(Badge);
  //     const connection = badgeRepository.manager.connection;

  //     // Obtenez la liste des contraintes de clé étrangère de la table `badge`
  //     const foreignKeyConstraints = await connection.query(`
  //       SELECT constraint_name, table_name
  //       FROM information_schema.referential_constraints
  //       WHERE referenced_table_name = 'badge'
  //     `);

  //     // Supprimez les contraintes de clé étrangère des autres tables
  //     for (const constraint of foreignKeyConstraints) {
  //       await connection.query(`
  //         ALTER TABLE ${constraint.table_name}
  //         DROP FOREIGN KEY ${constraint.constraint_name}
  //       `);
  //     }

  //     // Supprimez la table `badge`
  //     await badgeRepository.query("DROP TABLE IF EXISTS `badge`");

  //     return res.status(200).json({ message: "Badge table dropped" });
  //   } catch (error) {
  //     return next(error);
  //   }
  // },
};

export default BadgeController;
