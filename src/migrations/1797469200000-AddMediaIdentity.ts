import { MigrationInterface, QueryRunner } from "typeorm";

import { identity, inspectMediaIdentities } from "../services/media-identity-migration-check";

export class AddMediaIdentity1797469200000 implements MigrationInterface {
  name = "AddMediaIdentity1797469200000";

  async up(queryRunner: QueryRunner) {
    const { unmapped, duplicateGroups } = await inspectMediaIdentities(queryRunner);
    if (unmapped || duplicateGroups) {
      throw new Error(`CTO-07 preflight blocked: unmapped=${unmapped}, duplicate groups=${duplicateGroups}`);
    }
    await queryRunner.query(`ALTER TABLE content
      ADD COLUMN identity_key VARBINARY(192) GENERATED ALWAYS AS (${identity}) STORED,
      ADD UNIQUE INDEX UQ_content_identity (identity_key)`);
  }

  async down(): Promise<void> {
    throw new Error("Keep the media identity guard; do not revert to ID-only behaviour");
  }
}
