import { MigrationInterface, QueryRunner } from "typeorm";

export class AddSessionVersion1794441601000 implements MigrationInterface {
  name = "AddSessionVersion1794441601000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    const rows = await queryRunner.query(
      "SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT " +
      "FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() " +
      "AND TABLE_NAME = 'user' AND COLUMN_NAME = 'session_version'"
    );
    if (rows.length === 0) {
      await queryRunner.query(
        "ALTER TABLE `user` ADD COLUMN `session_version` INT UNSIGNED NOT NULL DEFAULT 0"
      );
      return;
    }
    const { COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT } = rows[0];
    // MySQL 5.7 includes the optional integer display width in COLUMN_TYPE.
    if (!/^int(?:\([0-9]+\))? unsigned$/i.test(COLUMN_TYPE) ||
        IS_NULLABLE !== "NO" ||
        (COLUMN_DEFAULT !== 0 && COLUMN_DEFAULT !== "0")) {
      throw new Error("Existing user.session_version definition is incompatible with CTO-03a");
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [result] = await queryRunner.query(
      "SELECT COUNT(*) AS count FROM `user` WHERE session_version <> 0"
    );
    if (Number(result.count) > 0) {
      throw new Error("Cannot roll back session versioning after sessions have been revoked");
    }
    await queryRunner.query("ALTER TABLE `user` DROP COLUMN `session_version`");
  }
}
