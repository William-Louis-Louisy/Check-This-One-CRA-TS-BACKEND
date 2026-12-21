import { Entity, PrimaryGeneratedColumn, Column, ManyToOne } from "typeorm";
import { User } from "./user.model";

@Entity()
export class Notification {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  message!: string;

  @Column()
  message_en!: string;

  @Column()
  seen!: boolean;

  @Column({ type: "datetime", nullable: true, default: null })
  updated_at!: Date | null;

  @Column({ type: "varchar", nullable: true, default: null })
  type!: string | null;

  @ManyToOne(() => User, (user) => user.notifications)
  user!: User;
}
