import { QueryRunner } from "typeorm";

// Source is inferred only for existing types with an established source.
// Never guess a title/type that may have been lost at the time of insertion.
export const identity = `CASE
 WHEN BINARY type = 'movie' AND provider_id > 0 AND provider_id_string IS NULL
   THEN CONCAT('tmdb:movie:', provider_id)
 WHEN BINARY type = 'show' AND provider_id > 0 AND provider_id_string IS NULL
   THEN CONCAT('tmdb:show:', provider_id)
 WHEN BINARY type = 'youtube' AND provider_id IS NULL AND (CONVERT(provider_id_string USING utf8mb4) COLLATE utf8mb4_bin) REGEXP '^[A-Za-z0-9_-]{1,128}$'
   THEN CONCAT('youtube:youtube:', provider_id_string)
 WHEN BINARY type = 'podcast' AND provider_id IS NULL AND (CONVERT(provider_id_string USING utf8mb4) COLLATE utf8mb4_bin) REGEXP '^[1-9][0-9]{0,127}$'
   THEN CONCAT('apple-podcasts:podcast:', provider_id_string)
 ELSE NULL END`;

// Checks are strictly read-only and report counts, not content or user data.
export async function inspectMediaIdentities(queryRunner: QueryRunner) {
  const [unmapped] = await queryRunner.query(
    `SELECT COUNT(*) AS n FROM content WHERE (${identity}) IS NULL`
  );
  const [duplicates] = await queryRunner.query(
    `SELECT COUNT(*) AS n FROM (
       SELECT CAST((${identity}) AS BINARY) AS identity_group
       FROM content GROUP BY identity_group
       HAVING identity_group IS NOT NULL AND COUNT(*) > 1
     ) AS duplicate_groups`
  );
  return { unmapped: Number(unmapped.n), duplicateGroups: Number(duplicates.n) };
}

