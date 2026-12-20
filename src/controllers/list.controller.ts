import { ApiError } from "../middlewares/api-error";
import { readPagination } from "../validation/requests";
import { mediaIdentity } from "../services/media-identity";
import { dataSource } from "../database/data-source";
import { Tag } from "../models/tag.model";
import { FindManyOptions } from "typeorm";
import { User } from "../models/user.model";
import { List } from "../models/list.model";
import { Content } from "../models/content.model";
import { toList, toPublicContent, toPublicUser } from "../dto/api-response.dto";
import { NextFunction, Request, Response } from "express";
import {
  addContentToListService,
  calculateCompletionPercentage,
} from "../services/list.services";
import {
  checkBuddingInfluencer,
  checkInitiationLists,
  checkLegendaryInfluencer,
  checkListArtisan,
  checkListGuru,
  checkMasterOfInfluence,
  checkNewbie,
} from "../services/badge.services";
const QRCode = require("qrcode");

function publicMediaLists(req: Request) {
  const lists = dataSource.getRepository(List).createQueryBuilder("list")
    .where("list.privacy = :privacy", { privacy: "public" });
  if (req.query.type !== undefined || req.query.source !== undefined) {
    const media = mediaIdentity(req.query.type, req.params.id, req.query.source);
    return lists.innerJoin("list.content", "matched", "matched.identity_key = :identity", { identity: media.key });
  }
  // Old clients remain compatible during a backend-first rollout.
  if (!/^[1-9][0-9]{0,9}$/.test(req.params.id) || Number(req.params.id) > 2147483647) {
    throw new ApiError(400, "Invalid media ID");
  }
  return lists.innerJoin("list.content", "matched", "matched.provider_id = :providerId",
    { providerId: Number(req.params.id) });
}

async function generateQRCodeDataURL(url: string) {
  try {
    const qrCodeDataURL = await QRCode.toDataURL(url);
    return qrCodeDataURL;
  } catch (err) {
    console.error("Erreur lors de la génération du QR Code", err);
    return null;
  }
}

const listController = {
  // CREATE A LIST
  createList: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = Number(req.params.id);
      const { title, description, tags } = req.body;
      await dataSource.transaction(async manager => {
        const tagRepository = manager.getRepository(Tag);
        const user = await manager.getRepository(User).findOneBy({ id: userId });
        if (!user) throw new ApiError(404, "User not found");

        const tagsArray: Tag[] = [];
        const seen = new Set<string>();
        for (const tag of tags) {
          if (seen.has(tag.name)) continue;
          seen.add(tag.name);
          const existing = await tagRepository.findOneBy({ name: tag.name });
          tagsArray.push(existing ?? await tagRepository.save(
            tagRepository.create({ name: tag.name, name_fr: tag.name_fr })
          ));
        }

        const lists = manager.getRepository(List);
        await lists.save(lists.create({ title, description, tags: tagsArray,
          privacy: "public", creation_date: new Date(), creator_id: userId, creator: user, likes: 0 }));
      });

      try {
        await checkNewbie(userId);
        await checkInitiationLists(userId);
        await checkListArtisan(userId);
        await checkListGuru(userId);
      } catch {
        console.error("[api] Badge check failed after a list was created");
      }

      return res.status(200).json({ message: "List created" });
    } catch (error) {
      return next(error);
    }
  },

  // GET ALL LISTS
  getAllLists: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const lists = await dataSource.getRepository(List).find({
        relations: ["liked_by", "tags"],
        select: { liked_by: { id: true, user_name: true, avatar: true } },
      });
      return res.status(200).json({ lists: lists.map(toList) });
    } catch (error) {
      return next(error);
    }
  },

  // GET ALL LIST WHERE PRIVACY IS PUBLIC WITH SEARCH BY TITLE
  getAllPublicLists: async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const lists = await dataSource.getRepository(List).find({
        where: { privacy: "public" },
        relations: ["liked_by", "tags"],
        select: { liked_by: { id: true, user_name: true, avatar: true } },
      });
      return res.status(200).json({ lists: lists.map(toList) });
    } catch (error) {
      return next(error);
    }
  },

  // GET LISTS BY USER ID
  getListsByUserId: async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Get user id from url
      const id = parseInt(req.params.id);

      // Get pagination options from query parameters
      const { limit, page, paginate, offset } = readPagination(req.query);

      const lists: FindManyOptions<List> = {
        where:
          req.auth?.role === "admin" || req.auth?.userId === id
            ? { creator_id: id }
            : { creator_id: id, privacy: "public" },
        relations: ["liked_by", "tags", "content"],
        select: { liked_by: { id: true, user_name: true, avatar: true } },
        take: paginate ? limit : undefined,
        skip: paginate ? offset : undefined,
        order: { creation_date: "DESC", id: "DESC" },
      };

      const [results, total] = await dataSource
        .getRepository(List)
        .findAndCount(lists);

      const totalPages = paginate ? Math.ceil(total / limit) : 1;

      // Generate qrcodes for each list
      const listsWithQRCodes = await Promise.all(
        results.map(async (list) => {
          const url = `https://checkthisone.vercel.app/listDetails/${list.id}`;
          const qrCodeDataURL = await generateQRCodeDataURL(url);
          return { ...toList(list), qrCodeDataURL };
        })
      );

      return res
        .status(200)
        .json(
          paginate
            ? { results: listsWithQRCodes, total, page, totalPages }
            : { results: listsWithQRCodes }
        );
    } catch (error) {
      return next(error);
    }
  },

  // GET LIST BY ID
  getListById: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = parseInt(req.params.id);
      const userId = req.auth?.userId;

      const user = userId
        ? await dataSource.getRepository(User).findOne({
            where: { id: userId },
            relations: ["liked_lists", "seen_content"],
          })
        : null;

      const list = await dataSource.getRepository(List).findOne({
        where: { id: id },
        relations: ["liked_by", "tags", "content"],
        select: { liked_by: { id: true, user_name: true, avatar: true } },
      });

      if (!list) return res.status(404).json({ message: "List not found" });

      // Generate qrcode for the list
      const url = `https://checkthisone.vercel.app/listDetails/${list.id}`;
      const qrCodeDataURL = await generateQRCodeDataURL(url);

      const completionPercentage = userId
        ? calculateCompletionPercentage(list, user)
        : undefined;

      const listWithQRCodes = { ...toList(list), qrCodeDataURL, completionPercentage };

      return res.status(200).json({ list: listWithQRCodes });
    } catch (error) {
      return next(error);
    }
  },

  // ADD CONTENT TO LIST
  addContentToList: async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Get list id from url
      const listId = parseInt(req.params.id);

      // Get the content data from the request body
      const { provider_id, title, poster_path, type } = req.body;
      if (!provider_id || typeof title !== "string" || !title.trim() ||
          typeof poster_path !== "string" || !poster_path.trim() || !type) {
        return res.status(400).json({ message: "Please fill all fields" });
      }

      // Add content to list
      await addContentToListService(listId, req.body);

      return res.status(200).json({ message: "Content added to list" });
    } catch (error) {
      return next(error);
    }
  },

  // GET ALL CONTENT FROM LIST
  getAllContentFromList: async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const id = parseInt(req.params.id);
      const list = await dataSource
        .getRepository(List)
        .findOne({ where: { id: id } });
      if (!list) return res.status(404).json({ message: "List not found" });
      return res.status(200).json({ content: list.content.map(toPublicContent) });
    } catch (error) {
      return next(error);
    }
  },

  // DELETE CONTENT BY ID
  deleteContentById: async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const contentId = parseInt(req.params.id);
      const contentRepository = dataSource.getRepository(Content);
      const content = await contentRepository.findOne({
        where: { id: contentId },
      });
      if (!content) return res.status(404).json({ message: "Content not found" });
      await contentRepository.remove(content);
      return res.status(200).json({ message: "Content deleted" });
    } catch (error) {
      return next(error);
    }
  },

  // DELETE LIST BY ID
  deleteListById: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const listId = parseInt(req.params.id);
      const listRepository = dataSource.getRepository(List);
      const list = await listRepository.findOne({ where: { id: listId } });
      if (!list) return res.status(404).json({ message: "List not found" });
      await listRepository.remove(list);
      return res.status(200).json({ message: "List deleted" });
    } catch (error) {
      return next(error);
    }
  },

  // DELETE A CONTENT FROM LIST BY ID
  deleteContentFromListById: async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const listId = parseInt(req.params.id);
      const contentId = parseInt(req.params.contentId);
      const listRepository = dataSource.getRepository(List);
      const list = await listRepository.findOne({ where: { id: listId } });
      const contentRepository = dataSource.getRepository(Content);
      const content = await contentRepository.findOne({
        where: { id: contentId },
      });

      if (!list) return res.status(404).json({ message: "List not found" });
      if (!content || !list.content.some(item => item.id === contentId)) {
        return res.status(404).json({ message: "Content not found in list" });
      }

      // Remove content from list
      list.content = list.content.filter((c) => c.id !== content.id);

      // Update list type
      const contentTypes = list.content.map((c) => c.type);
      const uniqueContentTypes = Array.from(new Set(contentTypes));

      if (uniqueContentTypes.length === 0) {
        list.type = "empty";
      } else if (uniqueContentTypes.length === 1) {
        list.type = uniqueContentTypes[0];
      } else {
        list.type = "mixed";
      }

      // Save updated list to database
      await listRepository.save(list);

      return res.status(200).json({ message: "Content deleted from list" });
    } catch (error) {
      return next(error);
    }
  },

  // GET ALL LISTS THAT CONTAIN A PROVIDER ID
  getAllListsByProviderId: async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const lists = await publicMediaLists(req).leftJoinAndSelect("list.content", "content")
        .leftJoinAndSelect("list.tags", "tags").leftJoin("list.liked_by", "liked_by")
        .addSelect(["liked_by.id", "liked_by.user_name", "liked_by.avatar"]).getMany();
      return res.status(200).json({ lists: lists.map(toList) });
    } catch (error) {
      return next(error);
    }
  },

  // GET ALL LISTS COUNT THAT CONTAIN A PROVIDER ID
  getAllListsCountByProviderId: async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const count = await publicMediaLists(req).getCount();
      return res.status(200).json({ count });
    } catch (error) {
      return next(error);
    }
  },

  // GET ALL LISTS FILTERED BY TITLE, CREATOR ID OR TAGS
  getAllListsFiltered: async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const { limit, paginate, offset } = readPagination(req.query);
      const { title, creator_id, type } = req.query;
      const tags: string[] = [...new Set<string>(req.body.tags ?? [])];

      // Filter and paginate in MySQL before loading the lists and their relations.
      const lists = dataSource.getRepository(List).createQueryBuilder("list")
        .leftJoinAndSelect("list.tags", "tags")
        .leftJoinAndSelect("list.content", "content")
        .leftJoin("list.liked_by", "liked")
        .addSelect(["liked.id", "liked.user_name", "liked.avatar"])
        .where("list.privacy = :privacy", { privacy: "public" })
        .orderBy("list.creation_date", "DESC")
        .addOrderBy("list.id", "DESC");
      // Compare both operands in the same character encoding. MySQL 5.7
      // can store list titles in latin1 while the client uses UTF-8.
      if (title) {
        lists.andWhere("LOCATE(CAST(LOWER(CONVERT(:title USING utf8mb4)) AS BINARY), CAST(LOWER(CONVERT(list.title USING utf8mb4)) AS BINARY)) > 0", { title });
      }
      if (creator_id) lists.andWhere("list.creator_id = :creatorId", { creatorId: Number(creator_id) });
      if (type) lists.andWhere("CAST(CONVERT(list.type USING utf8mb4) AS BINARY) = CAST(CONVERT(:listType USING utf8mb4) AS BINARY)", { listType: type });
      tags.forEach((name, index) => {
        const param = `tagName${index}`;
        const matched = lists.subQuery().select("1").from(List, "tagged")
          .innerJoin("tagged.tags", "tagFilter")
          .where("tagged.id = list.id")
          .andWhere(`CAST(CONVERT(tagFilter.name USING utf8mb4) AS BINARY) = CAST(CONVERT(:${param} USING utf8mb4) AS BINARY)`);
        lists.andWhere(`EXISTS ${matched.getQuery()}`, { [param]: name });
      });
      if (paginate) lists.skip(offset).take(limit);
      const [paginatedLists, total] = await lists.getManyAndCount();
      const totalPages = paginate ? Math.ceil(total / limit) : 1;

      // Generate qrcodes for each list
      const listsWithQRCodes = await Promise.all(
        paginatedLists.map(async (list) => {
          const url = `https://checkthisone.vercel.app/listDetails/${list.id}`;
          const qrCodeDataURL = await generateQRCodeDataURL(url);
          return { ...toList(list), qrCodeDataURL };
        })
      );

      return res
        .status(200)
        .json({ lists: listsWithQRCodes, totalPages: totalPages });
    } catch (error) {
      return next(error);
    }
  },

  // UPDATE LIST BY ID
  updateListById: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const listId = parseInt(req.params.id);
      const listRepository = dataSource.getRepository(List);
      const list = await listRepository.findOne({ where: { id: listId } });
      if (!list) return res.status(404).json({ message: "List not found" });
      const { title, description, privacy } = req.body;
      if (!title || !description || !privacy) {
        return res.status(400).json({ message: "Please fill all fields" });
      }

      // Get user from creator_id
      const userRepository = dataSource.getRepository(User);
      const user = await userRepository.findOne({
        where: { id: list.creator_id },
      });

      list.title = title;
      list.description = description;
      list.privacy = privacy;
      list.creator = user;

      await listRepository.save(list);
      return res.status(200).json({ message: "List updated" });
    } catch (error) {
      return next(error);
    }
  },

  // ADD A LIKE TO A LIST
  addLikeToList: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const listId = parseInt(req.params.listId);
      const userId = parseInt(req.params.userId);

      const result = await dataSource.transaction(
        async (transactionalEntityManager) => {
          const userRepository = transactionalEntityManager.getRepository(User);
          const listRepository = transactionalEntityManager.getRepository(List);

          const [user, list] = await Promise.all([
            userRepository.findOne({
              where: { id: userId },
              relations: ["liked_lists"],
            }),
            listRepository.findOne({
              where: { id: listId },
              relations: ["liked_by"],
            }),
          ]);

          if (!user || !list) throw new ApiError(404, "User or list not found");
          if (user?.liked_lists?.filter((l) => l.id === list.id).length > 0) {
            list.likes -= 1;
            user.liked_lists = user.liked_lists.filter((l) => l.id !== list.id);

            await Promise.all([
              listRepository.save(list),
              userRepository.save(user),
            ]);

            return { message: "Like removed", creatorId: undefined };
          }

          list.likes += 1;
          user.liked_lists.push(list);

          await Promise.all([
            listRepository.save(list),
            userRepository.save(user),
          ]);

          return { message: "Like added", creatorId: list.creator_id };
        }
      );
      // A badge failure must not make a committed toggle look unsuccessful.
      if (result.creatorId !== undefined) {
        try {
          await checkBuddingInfluencer(result.creatorId);
          await checkMasterOfInfluence(result.creatorId);
          await checkLegendaryInfluencer(result.creatorId);
        } catch {
          console.error("[api] Badge check failed after a committed like");
        }
      }
      return res.status(200).json({ message: result.message });
    } catch (error) {
      return next(error);
    }
  },

  // GET USERS THAT LIKED A LIST
  getUsersThatLikedList: async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const listId = parseInt(req.params.id);
      const listRepository = dataSource.getRepository(List);
      const list = await listRepository.findOne({
        where: { id: listId },
        relations: ["liked_by"],
        select: { liked_by: { id: true, user_name: true, avatar: true } },
      });
      if (!list) return res.status(404).json({ message: "List not found" });
      return res.status(200).json({ users: list.liked_by.map(toPublicUser) });
    } catch (error) {
      return next(error);
    }
  },

  // GET USERS WITH MOST LIKES ON THEIR LISTS
  getMostLikedLists: async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const query = await dataSource
        .createQueryBuilder()
        .select([
          "user.avatar",
          "user.id",
          "user.user_name",
          "SUM(lists.likes) as total_likes",
        ])
        .from(User, "user")
        .leftJoin("user.lists", "lists")
        .where("lists.privacy = 'public'")
        .groupBy("user.id")
        .orderBy("SUM(lists.likes)", "DESC")
        .take(20)
        .getRawMany();

      return res.status(200).json(query);
    } catch (error) {
      return next(error);
    }
  },

  // GET TOTAL LIKES
  getTotalLikes: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const queryBuilder = dataSource
        .createQueryBuilder()
        .select(["SUM(lists.likes) as total_likes"])
        .from(List, "lists");
      if (req.auth?.role !== "admin") {
        queryBuilder.where("lists.privacy = :privacy", { privacy: "public" });
      }
      const query = await queryBuilder.getRawOne();

      return res.status(200).json(query);
    } catch (error) {
      return next(error);
    }
  },
};
export default listController;
