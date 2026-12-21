import { ApiError } from "../middlewares/api-error";
import { mediaIdentity } from "./media-identity";
import { dataSource } from "../database/data-source";
import { Content } from "../models/content.model";
import { List } from "../models/list.model";
import { User } from "../models/user.model";
import {
  checkMovieBuff,
  checkPodcastAddict,
  checkSupremeBingeWatcher,
  checkYoutuber,
} from "./badge.services";

// ADD CONTENT TO LIST
export const addContentToListService = async (listId: number, data: any) => {
  const identity = mediaIdentity(data.type, data.provider_id, data.source);
  const updated = await dataSource.transaction("READ COMMITTED", async manager => {
    const lists = manager.getRepository(List);
    const locked = await lists.createQueryBuilder("list").select("list.id")
      .where("list.id = :listId", { listId }).setLock("pessimistic_write").getOne();
    if (!locked) throw new ApiError(404, "List not found");

    // The unique generated key arbitrates concurrent insertions across different lists.
    // Reusing an identity must not overwrite metadata or seen counters.
    await manager.query(
      "INSERT INTO content (provider_id, provider_id_string, title, poster_path, type, seen) " +
      "VALUES (?, ?, ?, ?, ?, 0) ON DUPLICATE KEY UPDATE id = id",
      [identity.provider_id, identity.provider_id_string, data.title, data.poster_path, identity.type]
    );
    const content = await manager.getRepository(Content).createQueryBuilder("media")
      .where("media.identity_key = :identity", { identity: identity.key }).getOneOrFail();
    const list = await lists.findOneByOrFail({ id: listId });
    if (list.content.some(item => item.id === content.id)) return null;

    await manager.createQueryBuilder().relation(List, "content").of(listId).add(content.id);
    const types = new Set([...list.content.map(item => item.type), content.type]);
    const type = types.size === 1 ? content.type : "mixed";
    await lists.update({ id: listId }, { type });
    return { type, creatorId: list.creator_id };
  });

  if (!updated) return; // An identical retry is a successful no-op.
  try {
    if (updated.type === "podcast") await checkPodcastAddict(updated.creatorId);
    if (updated.type === "movie") await checkMovieBuff(updated.creatorId);
    if (updated.type === "show") await checkSupremeBingeWatcher(updated.creatorId);
    if (updated.type === "youtube") await checkYoutuber(updated.creatorId);
  } catch {
    console.error("[api] Badge check failed after content was added");
  }
};

export const calculateCompletionPercentage = (
  list: List,
  user?: User | null
): number => {
  if (!user) {
    return 0;
  }

  const totalContent = list.content.length;
  const seenContent = list.content.filter((content) =>
    user.seen_content.some((seen) => seen.id === content.id)
  ).length;

  return totalContent ? Math.round((seenContent / totalContent) * 100) : 0;
};
